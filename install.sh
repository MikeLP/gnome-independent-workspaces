#!/usr/bin/env bash
# Install the "GNOME (independent workspaces)" login session: fetch mutter/gnome-shell,
# apply patches/, build them in a container, install the per-user session files and,
# with sudo, the login-screen entry. The stock GNOME session and system packages are not
# touched. Run again after a system GNOME update to rebuild. Undo with ./uninstall.sh.
#
#   ./install.sh            build and install
#   ./install.sh --test     also run the headless checks before installing (a few minutes)
#
# Keep this directory: the session starts session/pmw-gnome-shell from here.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
DESKTOP_FILE=/usr/share/wayland-sessions/gnome-pmw.desktop
TARGET_MAJOR=51

die() { echo "install: $*" >&2; exit 1; }

# shellcheck source=/dev/null
distro=$(. /etc/os-release && echo "${ID}-${VERSION_ID}")
[ -n "${DISTRO:-}" ] && distro=$DISTRO
[ -f "$HERE/Containerfile.$distro" ] ||
    die "unsupported system $distro; supported: Fedora 45, Ubuntu 26.10 (GNOME $TARGET_MAJOR)"

system=$(/usr/bin/gnome-shell --version 2>/dev/null | awk '{print $NF}') ||
    die "gnome-shell is not installed"
[ "${system%%.*}" = "$TARGET_MAJOR" ] ||
    die "system gnome-shell is $system; these patches are for GNOME $TARGET_MAJOR"
for tool in podman git; do
    command -v "$tool" >/dev/null || die "$tool is needed (Fedora: sudo dnf install $tool; Ubuntu: sudo apt install $tool)"
done

if [ ! -d "$HERE/src/mutter" ] || [ ! -d "$HERE/src/gnome-shell" ]; then
    "$HERE/scripts/fetch-sources.sh"
fi
PREFIX="$PREFIX" "$HERE/build.sh"

if [ "${1:-}" = --test ]; then
    PMW_PREFIX="$PREFIX" "$HERE/tests/run-nested-check.sh" ||
        die "the headless checks failed; not installing the session (see the log above)"
fi

"$HERE/session/install-user-session.sh"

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
