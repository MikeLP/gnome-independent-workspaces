# shellcheck shell=bash
# Sourced by the other scripts: which GNOME to build. Sets
#   GNOME_VERSION  the mutter/gnome-shell release the sources are fetched at, e.g. 51.2
#   GNOME_SERIES   its major version, e.g. 51; the patches are in patches/$GNOME_SERIES
#   SRC            where the sources are: src/, or SRC= from the environment
# GNOME_VERSION= from the environment wins; otherwise it follows the distribution (DISTRO=, or
# this system) the build is for.
gnome_release() {
    local distro=${DISTRO:-}
    # shellcheck source=/dev/null
    [ -n "$distro" ] || distro=$(. /etc/os-release && echo "${ID}-${VERSION_ID}")
    if [ -n "${GNOME_VERSION:-}" ]; then
        GNOME_SERIES=${GNOME_VERSION%%.*}
    else
        case "$distro" in
        fedora-44 | ubuntu-26.04) GNOME_SERIES=50 ;;
        fedora-45 | ubuntu-26.10) GNOME_SERIES=51 ;;
        *) GNOME_SERIES=$(/usr/bin/gnome-shell --version 2>/dev/null | awk '{split($NF, v, "."); print v[1]}') ;;
        esac
        # The point release each series of patches is based on.
        case "$GNOME_SERIES" in
        50) GNOME_VERSION=50.7 ;;
        51 | '') GNOME_SERIES=51 GNOME_VERSION=51.2 ;;
        *) echo "there are no patches for GNOME $GNOME_SERIES" >&2; return 1 ;;
        esac
    fi
    SRC=${SRC:-$HERE/src}
    export GNOME_VERSION GNOME_SERIES SRC
}
gnome_release || exit 1
