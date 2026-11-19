#!/usr/bin/env bash
# Build patched mutter + gnome-shell into $PREFIX inside a Fedora build container.
# Root is not needed: the container is rootless podman, and the prefix lives in $HOME.
#
#   ./build.sh            build both (incremental)
#   ./build.sh clean      wipe build dirs and the prefix, then build
#
# The source trees are src/mutter and src/gnome-shell (git, branch rk-51.1).
# Bump to a new GNOME point release: rebase both branches onto the new tag, then run this.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
IMAGE=${IMAGE:-localhost/pmw-build:f45}
NAME=pmw-build
JOBS=${JOBS:-$(nproc)}

if [ "${1:-}" = clean ]; then
    rm -rf "$HERE/src/mutter/build-pmw" "$HERE/src/gnome-shell/build-pmw"
    # Empty the prefix but keep the directory: it is bind-mounted into the container.
    find "$(dirname "$PREFIX")" -mindepth 1 -delete 2>/dev/null || true
fi
mkdir -p "$PREFIX"

# Same paths inside and outside, so everything baked into the binaries is right on the host.
if ! podman container exists "$NAME"; then
    podman run -d --name "$NAME" --security-opt label=disable \
        -v "$HERE:$HERE" -v "$(dirname "$PREFIX"):$(dirname "$PREFIX")" \
        "$IMAGE" sleep infinity >/dev/null
fi
podman start "$NAME" >/dev/null

podman exec -i -e PREFIX="$PREFIX" -e HERE="$HERE" -e JOBS="$JOBS" "$NAME" bash -euo pipefail <<'EOF'
export PKG_CONFIG_PATH="$PREFIX/lib64/pkgconfig:$PREFIX/share/pkgconfig"
export LD_LIBRARY_PATH="$PREFIX/lib64"
export GI_TYPELIB_PATH="$(ls -d $PREFIX/lib64/mutter-*/ 2>/dev/null | head -1)"

# RUNPATH to $PREFIX/lib64 so libmutter-51 resolves to ours without LD_LIBRARY_PATH,
# which would leak into every app the shell launches.
export LDFLAGS="-Wl,-rpath,$PREFIX/lib64"

echo "== mutter"
cd "$HERE/src/mutter"
[ -f build-pmw/build.ninja ] || meson setup build-pmw --prefix="$PREFIX" --libdir=lib64 \
    --sysconfdir="$PREFIX/etc" -Dtests=disabled -Dprofiler=false >/tmp/mutter-setup.log
ninja -C build-pmw -j"$JOBS" >/tmp/mutter-build.log || { grep -E 'error' /tmp/mutter-build.log | head -20; exit 1; }
ninja -C build-pmw install >/tmp/mutter-install.log

echo "== gnome-shell"
if [ ! -f /var/tmp/.shell-builddep-done ]; then
    dnf -y -q builddep --enablerepo=fedora-source --enablerepo=updates-source gnome-shell >/dev/null 2>&1
    dnf -y -q install sassc >/dev/null 2>&1   # git checkouts ship SCSS, release tarballs ship CSS
    touch /var/tmp/.shell-builddep-done
fi
if ! command -v sassc >/dev/null; then
    dnf -y -q install sassc >/dev/null 2>&1
fi
export GI_TYPELIB_PATH="$(ls -d $PREFIX/lib64/mutter-*/ | head -1)"
cd "$HERE/src/gnome-shell"
[ -f build-pmw/build.ninja ] || meson setup build-pmw --prefix="$PREFIX" --libdir=lib64 \
    --sysconfdir="$PREFIX/etc" -Dtests=false -Dman=false -Dgtk_doc=false >/tmp/shell-setup.log \
    || { tail -20 /tmp/shell-setup.log; exit 1; }
ninja -C build-pmw -j"$JOBS" >/tmp/shell-build.log || { grep -E 'error' /tmp/shell-build.log | head -20; exit 1; }
ninja -C build-pmw install >/tmp/shell-install.log
echo "== done: $PREFIX"
EOF
