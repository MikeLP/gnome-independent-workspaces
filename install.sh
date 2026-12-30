#!/usr/bin/env bash
# Install the "GNOME (independent workspaces)" login session: fetch mutter/gnome-shell,
# apply patches/, build them (in a container, or natively with --native), install the
# per-user session files and, with sudo, the login-screen entry. The stock GNOME session is
# not touched, and neither are system packages unless --native installs build dependencies.
# Run again after a system GNOME update to rebuild. Undo with ./uninstall.sh.
#
#   ./install.sh            build in a container (podman, or docker) and install
#   ./install.sh --test     also run the headless checks before installing (a few minutes)
#   ./install.sh --native   build on this system without a container; installs the build
#                           dependencies system-wide first, asking (scripts/install-build-deps.sh)
#   PREFIX=<dir>/pmw/usr ./install.sh   install the build there instead of ~/.local/opt/pmw/usr
#
# Keep this directory: the session starts session/pmw-gnome-shell from here.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
DESKTOP_FILE=/usr/share/wayland-sessions/gnome-pmw.desktop

die() { echo "install: $*" >&2; exit 1; }

run_tests=
native=
for arg in "$@"; do
    case "$arg" in
    --test) run_tests=1 ;;
    --native) native=1 ;;
    *) die "unknown option $arg (--test, --native)" ;;
    esac
done

# shellcheck source=/dev/null
distro=$(. /etc/os-release && echo "${ID}-${VERSION_ID}")
[ -n "${DISTRO:-}" ] && distro=$DISTRO
[ -f "$HERE/Containerfile.$distro" ] ||
    die "unsupported system $distro; supported: Fedora 44 and 45, Ubuntu 26.04 LTS and 26.10 (GNOME 50 and 51)"
# shellcheck source=scripts/gnome-release.sh
. "$HERE/scripts/gnome-release.sh"

system=$(/usr/bin/gnome-shell --version 2>/dev/null | awk '{print $NF}') ||
    die "gnome-shell is not installed"
[ "${system%%.*}" = "$GNOME_SERIES" ] ||
    die "system gnome-shell is $system, but the build for $distro is GNOME $GNOME_VERSION"
if [ -n "$native" ]; then
    for tool in git meson ninja gcc sassc pkg-config; do
        if ! command -v "$tool" >/dev/null; then
            "$HERE/scripts/install-build-deps.sh" || die "no build dependencies, nothing built"
            break
        fi
    done
else
    command -v git >/dev/null || die "git is needed (Fedora: sudo dnf install git; Ubuntu: sudo apt install git)"
    command -v podman >/dev/null || command -v docker >/dev/null ||
        die "podman or docker is needed for the container build (Fedora: sudo dnf install podman;" \
            "Ubuntu: sudo apt install podman), or use --native"
    if [ "${CONTAINER_ENGINE:-}" = docker ] || ! command -v podman >/dev/null; then
        docker info >/dev/null 2>&1 ||
            die "docker is installed but not usable by you (is the daemon running, are you in the docker group?)"
    fi
fi

"$HERE/scripts/fetch-sources.sh"
PREFIX="$PREFIX" "$HERE/build.sh" ${native:+--native}

if [ -n "$run_tests" ]; then
    PMW_PREFIX="$PREFIX" "$HERE/tests/run-nested-check.sh" ||
        die "the headless checks failed; not installing the session (see the log above)"
fi

PREFIX="$PREFIX" "$HERE/session/install-user-session.sh"

if [ -n "${PMW_SKIP_SYSTEM:-}" ]; then
    echo "skipped (PMW_SKIP_SYSTEM): sudo install -m 644 $HERE/session/gnome-pmw.desktop $DESKTOP_FILE"
elif cmp -s "$HERE/session/gnome-pmw.desktop" "$DESKTOP_FILE" 2>/dev/null; then
    echo "login-screen entry already installed: $DESKTOP_FILE"
else
    echo "== login-screen entry (needs sudo): $DESKTOP_FILE"
    sudo install -m 644 "$HERE/session/gnome-pmw.desktop" "$DESKTOP_FILE"
fi

cat <<END

Installed. Log out, click your user name, then the gear icon (bottom right), and choose
"GNOME (independent workspaces)". The stock "GNOME" session stays available the same way.
END
