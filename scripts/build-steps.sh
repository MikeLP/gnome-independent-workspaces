#!/usr/bin/env bash
# The meson/ninja steps of the build: patched mutter, then gnome-shell against it, both
# installed into $PREFIX. Run by build.sh, inside the build container or (--native) on the
# host. Needs PREFIX, HERE (repository), SRC (sources), JOBS and BUILD_DIR in the environment.
set -euo pipefail
: "${PREFIX:?}" "${HERE:?}" "${SRC:?}" "${JOBS:?}" "${BUILD_DIR:?}"

export PKG_CONFIG_PATH="$PREFIX/lib64/pkgconfig:$PREFIX/share/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
export LD_LIBRARY_PATH="$PREFIX/lib64"
# RUNPATH to $PREFIX/lib64 so the shell loads our libmutter without LD_LIBRARY_PATH,
# which would otherwise leak into every app the shell launches.
export LDFLAGS="-Wl,-rpath,$PREFIX/lib64"

# A build directory set up for another prefix would install there: start it over.
for project in mutter gnome-shell; do
    dir="$SRC/$project/$BUILD_DIR"
    [ -f "$dir/build.ninja" ] || continue
    configured=$(meson introspect --buildoptions "$dir" 2>/dev/null | python3 -c \
        'import json, sys; print(next(o["value"] for o in json.load(sys.stdin) if o["name"] == "prefix"))' \
        2>/dev/null || true)
    if [ "$configured" != "$PREFIX" ]; then
        echo "== $project: $BUILD_DIR was set up for ${configured:-another prefix}; starting it over"
        rm -rf "$dir"
    fi
done

logs=$(mktemp -d "${TMPDIR:-/tmp}/giw-build.XXXXXX")
fail() {
    grep -E 'error' "$1" | head -20
    echo "build failed; logs in $logs" >&2
    exit 1
}

# Everything goes into $PREFIX and nowhere else; with a native build, an install path outside
# it would touch the system. Check with a dry run before installing anything.
install_into_prefix() {
    local outside
    outside=$(meson install -C "$1" --dry-run --no-rebuild 2>/dev/null |
        sed -n 's/^Installing .* to \(.*\)$/\1/p' | grep -v "^$PREFIX\(/\|$\)" | sort -u || true)
    if [ -n "$outside" ]; then
        echo "refusing to install: these paths are outside $PREFIX:" >&2
        echo "$outside" >&2
        exit 1
    fi
    ninja -C "$1" install >"$2" || fail "$2"
}

echo "== mutter ($BUILD_DIR)"
cd "$SRC/mutter"
# udev_dir: mutter installs a udev rule there, by default into the system's /usr/lib/udev.
[ -f "$BUILD_DIR/build.ninja" ] || meson setup "$BUILD_DIR" --prefix="$PREFIX" --libdir=lib64 \
    --sysconfdir="$PREFIX/etc" -Dudev_dir="$PREFIX/lib/udev" -Dtests=disabled -Dprofiler=false \
    >"$logs/mutter-setup.log" || { tail -20 "$logs/mutter-setup.log"; echo "logs in $logs" >&2; exit 1; }
# Build directories set up before udev_dir was passed.
udev_dir=$(meson introspect --buildoptions "$BUILD_DIR" | python3 -c \
    'import json, sys; print(next(o["value"] for o in json.load(sys.stdin) if o["name"] == "udev_dir"))')
[ "$udev_dir" = "$PREFIX/lib/udev" ] ||
    meson configure "$BUILD_DIR" -Dudev_dir="$PREFIX/lib/udev" >"$logs/mutter-configure.log"
ninja -C "$BUILD_DIR" -j"$JOBS" >"$logs/mutter-build.log" || fail "$logs/mutter-build.log"
install_into_prefix "$BUILD_DIR" "$logs/mutter-install.log"

echo "== gnome-shell ($BUILD_DIR)"
GI_TYPELIB_PATH="$(ls -d "$PREFIX"/lib64/mutter-*/ | head -1)"
export GI_TYPELIB_PATH
cd "$SRC/gnome-shell"
[ -f "$BUILD_DIR/build.ninja" ] || meson setup "$BUILD_DIR" --prefix="$PREFIX" --libdir=lib64 \
    --sysconfdir="$PREFIX/etc" -Dtests=false -Dman=false -Dgtk_doc=false >"$logs/shell-setup.log" \
    || { tail -20 "$logs/shell-setup.log"; echo "logs in $logs" >&2; exit 1; }
ninja -C "$BUILD_DIR" -j"$JOBS" >"$logs/shell-build.log" || fail "$logs/shell-build.log"
install_into_prefix "$BUILD_DIR" "$logs/shell-install.log"

rm -rf "$logs"
echo "== done: $PREFIX"
