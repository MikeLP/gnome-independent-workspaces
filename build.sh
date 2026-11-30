#!/usr/bin/env bash
# Build patched mutter + gnome-shell into $PREFIX inside a rootless podman container.
# Root is not needed: the build runs in a container, the result goes to $HOME.
#
#   scripts/fetch-sources.sh   once: clone sources, apply patches/
#   ./build.sh                 build (incremental)
#   ./build.sh clean           wipe build dirs and the prefix, then build
#
# The container is the same distribution and release as the host (Containerfile.<distro>),
# so the binaries link against the host's own libraries. Supported: fedora-45, ubuntu-26.10.
# DISTRO=<id>-<version> overrides the detection. PREFIX defaults to ~/.local/opt/pmw/usr,
# which session/pmw-gnome-shell expects.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
JOBS=${JOBS:-$(nproc)}
if [ -z "${DISTRO:-}" ]; then
    # shellcheck source=/dev/null
    DISTRO=$(. /etc/os-release && echo "${ID}-${VERSION_ID}")
fi
CONTAINERFILE="$HERE/Containerfile.$DISTRO"
if [ ! -f "$CONTAINERFILE" ]; then
    echo "unsupported system: $DISTRO (supported: $(cd "$HERE" && ls Containerfile.* | sed 's/^Containerfile\.//' | paste -sd' '))" >&2
    exit 1
fi
IMAGE=${IMAGE:-localhost/gnome-independent-workspaces-build:$DISTRO}
BUILD_DIR=build-$DISTRO

if [ ! -d "$HERE/src/mutter" ] || [ ! -d "$HERE/src/gnome-shell" ]; then
    echo "no sources: run scripts/fetch-sources.sh first" >&2
    exit 1
fi

# Images built before the per-distribution names: reuse instead of rebuilding.
if [ "$DISTRO" = fedora-45 ] && ! podman image exists "$IMAGE" &&
    podman image exists localhost/gnome-independent-workspaces-build:f45; then
    podman tag localhost/gnome-independent-workspaces-build:f45 "$IMAGE"
fi
if ! podman image exists "$IMAGE"; then
    echo "== building the build image $IMAGE (one time)"
    podman build -t "$IMAGE" -f "$CONTAINERFILE" "$HERE"
fi

if [ "${1:-}" = clean ]; then
    # Empty the prefix but keep the directory: it is bind-mounted into the container.
    # Only a directory of our own (.../pmw/usr): never wipe a parent like ~/.local.
    if [ "$(basename "$(dirname "$PREFIX")")" != pmw ]; then
        echo "clean: PREFIX must look like <dir>/pmw/usr; not wiping $(dirname "$PREFIX")" >&2
        exit 1
    fi
    rm -rf "$HERE/src/mutter/$BUILD_DIR" "$HERE/src/gnome-shell/$BUILD_DIR"
    mkdir -p "$(dirname "$PREFIX")"
    find "$(dirname "$PREFIX")" -mindepth 1 -delete 2>/dev/null || true
fi
mkdir -p "$PREFIX"

# Same paths inside and outside, so every path baked into the binaries is right on the host.
podman run --rm -i --security-opt label=disable \
    -v "$HERE:$HERE" -v "$(dirname "$PREFIX"):$(dirname "$PREFIX")" \
    -e PREFIX="$PREFIX" -e HERE="$HERE" -e JOBS="$JOBS" -e BUILD_DIR="$BUILD_DIR" \
    "$IMAGE" bash -euo pipefail <<'EOF'
export PKG_CONFIG_PATH="$PREFIX/lib64/pkgconfig:$PREFIX/share/pkgconfig"
export LD_LIBRARY_PATH="$PREFIX/lib64"
# RUNPATH to $PREFIX/lib64 so the shell loads our libmutter without LD_LIBRARY_PATH,
# which would otherwise leak into every app the shell launches.
export LDFLAGS="-Wl,-rpath,$PREFIX/lib64"

fail() { grep -E 'error' "$1" | head -20; exit 1; }

echo "== mutter ($BUILD_DIR)"
cd "$HERE/src/mutter"
[ -f $BUILD_DIR/build.ninja ] || meson setup $BUILD_DIR --prefix="$PREFIX" --libdir=lib64 \
    --sysconfdir="$PREFIX/etc" -Dtests=disabled -Dprofiler=false >/tmp/mutter-setup.log \
    || { tail -20 /tmp/mutter-setup.log; exit 1; }
ninja -C $BUILD_DIR -j"$JOBS" >/tmp/mutter-build.log || fail /tmp/mutter-build.log
ninja -C $BUILD_DIR install >/tmp/mutter-install.log

echo "== gnome-shell"
export GI_TYPELIB_PATH="$(ls -d "$PREFIX"/lib64/mutter-*/ | head -1)"
cd "$HERE/src/gnome-shell"
[ -f $BUILD_DIR/build.ninja ] || meson setup $BUILD_DIR --prefix="$PREFIX" --libdir=lib64 \
    --sysconfdir="$PREFIX/etc" -Dtests=false -Dman=false -Dgtk_doc=false >/tmp/shell-setup.log \
    || { tail -20 /tmp/shell-setup.log; exit 1; }
ninja -C $BUILD_DIR -j"$JOBS" >/tmp/shell-build.log || fail /tmp/shell-build.log
ninja -C $BUILD_DIR install >/tmp/shell-install.log
echo "== done: $PREFIX"
EOF
