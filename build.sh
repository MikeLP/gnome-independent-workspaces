#!/usr/bin/env bash
# Build patched mutter + gnome-shell into $PREFIX. Root is not needed; the result goes to $HOME.
#
#   scripts/fetch-sources.sh   once: clone sources, apply patches/
#   ./build.sh                 build in a container (incremental): podman, or docker if
#                              podman is not installed (CONTAINER_ENGINE=docker to choose)
#   ./build.sh --native        build on this system instead, no container; needs the build
#                              dependencies installed: scripts/install-build-deps.sh
#   ./build.sh clean           wipe build dirs and the prefix, then build (also with --native)
#
# The container is the same distribution and release as the host (Containerfile.<distro>),
# so the binaries link against the host's own libraries. Supported: those with a Containerfile.
# DISTRO=<id>-<version> overrides the detection, SRC= builds sources in another directory. PREFIX defaults to ~/.local/opt/pmw/usr,
# which session/pmw-gnome-shell expects.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
JOBS=${JOBS:-$(nproc)}
native=
clean=
for arg in "$@"; do
    case "$arg" in
    --native) native=1 ;;
    clean) clean=1 ;;
    *) echo "usage: $0 [--native] [clean]" >&2; exit 2 ;;
    esac
done
if [ -z "${DISTRO:-}" ]; then
    # shellcheck source=/dev/null
    DISTRO=$(. /etc/os-release && echo "${ID}-${VERSION_ID}")
fi
SRC=$(realpath -m "${SRC:-$HERE/src}")
CONTAINERFILE="$HERE/Containerfile.$DISTRO"
supported=$(cd "$HERE" && ls Containerfile.* | sed 's/^Containerfile\.//' | paste -sd' ')
if [ ! -f "$CONTAINERFILE" ]; then
    if [ -z "$native" ]; then
        echo "unsupported system: $DISTRO (supported: $supported)" >&2
        exit 1
    fi
    echo "warning: $DISTRO is not a tested system (tested: $supported); building anyway" >&2
fi
IMAGE=${IMAGE:-localhost/gnome-independent-workspaces-build:$DISTRO}
BUILD_DIR=build-$DISTRO${native:+-native}

ENGINE=${CONTAINER_ENGINE:-}
if [ -z "$native" ] && [ -z "$ENGINE" ]; then
    if command -v podman >/dev/null; then
        ENGINE=podman
    elif command -v docker >/dev/null; then
        ENGINE=docker
    else
        echo "need podman or docker for the container build, or build with --native" >&2
        exit 1
    fi
fi
run_opts=(--rm --security-opt label=disable)
if [ "$ENGINE" = docker ] &&
    ! docker info --format '{{.SecurityOptions}}' 2>/dev/null | grep -q rootless; then
    # Rootful Docker runs containers as root: build as you, so that the build directories in
    # src/ and the files in $PREFIX stay yours. (Rootless podman/docker map root to you.)
    run_opts+=(--user "$(id -u):$(id -g)" -e HOME=/tmp)
fi

if [ ! -d "$SRC/mutter" ] || [ ! -d "$SRC/gnome-shell" ]; then
    echo "no sources in $SRC: run scripts/fetch-sources.sh first" >&2
    exit 1
fi

if [ -n "$native" ]; then
    if [ "$(id -u)" = 0 ] && [ -z "${PMW_ALLOW_ROOT:-}" ]; then
        echo "--native: build as your user, not as root (sudo is only for scripts/install-build-deps.sh)" >&2
        exit 1
    fi
    missing=
    for tool in git meson ninja gcc sassc pkg-config; do
        command -v "$tool" >/dev/null || missing="$missing $tool"
    done
    if [ -n "$missing" ]; then
        echo "missing:$missing; install the build dependencies: scripts/install-build-deps.sh" >&2
        exit 1
    fi
else
    image_exists() { "$ENGINE" image inspect "$1" >/dev/null 2>&1; }
    # Images built before the per-distribution names: reuse instead of rebuilding.
    if [ "$DISTRO" = fedora-45 ] && ! image_exists "$IMAGE" &&
        image_exists localhost/gnome-independent-workspaces-build:f45; then
        "$ENGINE" tag localhost/gnome-independent-workspaces-build:f45 "$IMAGE"
    fi
    if ! image_exists "$IMAGE"; then
        echo "== building the build image $IMAGE with $ENGINE (one time)"
        "$ENGINE" build -t "$IMAGE" -f "$CONTAINERFILE" "$HERE"
    fi
fi

if [ -n "$clean" ]; then
    # Empty the prefix but keep the directory: it is bind-mounted into the container.
    # Only a directory of our own (.../pmw/usr): never wipe a parent like ~/.local.
    if [ "$(basename "$(dirname "$PREFIX")")" != pmw ]; then
        echo "clean: PREFIX must look like <dir>/pmw/usr; not wiping $(dirname "$PREFIX")" >&2
        exit 1
    fi
    rm -rf "$SRC/mutter/$BUILD_DIR" "$SRC/gnome-shell/$BUILD_DIR"
    mkdir -p "$(dirname "$PREFIX")"
    find "$(dirname "$PREFIX")" -mindepth 1 -delete 2>/dev/null || true
fi
mkdir -p "$PREFIX"

export PREFIX HERE SRC JOBS BUILD_DIR
if [ -n "$native" ]; then
    "$HERE/scripts/build-steps.sh" ||
        { echo "missing dependencies? scripts/install-build-deps.sh installs them" >&2; exit 1; }
    exit 0
fi

# Same paths inside and outside, so every path baked into the binaries is right on the host.
"$ENGINE" run "${run_opts[@]}" \
    -v "$HERE:$HERE" -v "$SRC:$SRC" -v "$(dirname "$PREFIX"):$(dirname "$PREFIX")" \
    -e PREFIX -e HERE -e SRC -e JOBS -e BUILD_DIR \
    "$IMAGE" bash "$HERE/scripts/build-steps.sh"
