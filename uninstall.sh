#!/usr/bin/env bash
# Remove everything install.sh set up: the login-screen entry (sudo), the per-user session
# files, the built mutter/gnome-shell in ~/.local/opt/pmw, the build directories, the build
# container images, diagnostic dumps (~/.cache/pmw-diag) and personal settings
# (~/.config/pmw). Your GNOME settings (dconf) are shared with the stock session and are left
# alone. Afterwards this directory can be deleted.
#
#   ./uninstall.sh               everything above
#   ./uninstall.sh --keep-images everything but the build container images (faster reinstall)
#   ./uninstall.sh --keep-build  only the session files and the login-screen entry
#
# Run it from the stock GNOME session, not from the session it removes.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
DESKTOP_FILE=/usr/share/wayland-sessions/gnome-pmw.desktop

if pgrep -u "$(id -u)" -f "^$PREFIX/bin/gnome-shell" >/dev/null && [ -z "${PMW_FORCE:-}" ]; then
    echo "uninstall: the independent-workspaces session is running; log in to the stock GNOME" >&2
    echo "session first (or PMW_FORCE=1 to remove it anyway; it breaks on the next login)." >&2
    exit 1
fi

"$HERE/session/install-user-session.sh" uninstall

if [ -n "${PMW_SKIP_SYSTEM:-}" ]; then
    echo "skipped (PMW_SKIP_SYSTEM): sudo rm -f $DESKTOP_FILE"
elif [ -e "$DESKTOP_FILE" ]; then
    echo "== login-screen entry (needs sudo): $DESKTOP_FILE"
    sudo rm -f "$DESKTOP_FILE"
fi

# GDM remembers the last session per user (AccountsService). Point it back at the default
# so the next login does not look for the removed one.
user_path=/org/freedesktop/Accounts/User$(id -u)
if [ -z "${PMW_SKIP_SYSTEM:-}" ] && busctl --system get-property org.freedesktop.Accounts "$user_path" \
        org.freedesktop.Accounts.User Session 2>/dev/null | grep -q '"gnome-pmw"'; then
    busctl --system call org.freedesktop.Accounts "$user_path" \
        org.freedesktop.Accounts.User SetSession s "" 2>/dev/null &&
        echo "login screen: back to the default session" ||
        echo "login screen: pick \"GNOME\" at the next login (the gear icon)"
fi

if [ "${1:-}" != --keep-build ]; then
    # Diagnostic dumps (window images) and personal session settings.
    rm -rf "${XDG_CACHE_HOME:-$HOME/.cache}/pmw-diag" "${XDG_CONFIG_HOME:-$HOME/.config}/pmw"
    # Only a directory of our own (.../pmw/usr): never remove a parent like ~/.local.
    if [ "$(basename "$(dirname "$PREFIX")")" = pmw ]; then
        echo "== removing the build: $(dirname "$PREFIX"), src/*/build-*"
        rm -rf "$(dirname "$PREFIX")"
    else
        echo "PREFIX $PREFIX is not <dir>/pmw/usr; remove it yourself if it holds only this build" >&2
    fi
    rm -rf "$HERE"/src/mutter/build-* "$HERE"/src/gnome-shell/build-*
    if [ "${1:-}" != --keep-images ] && command -v podman >/dev/null; then
        for image in $(podman images --format '{{.Repository}}:{{.Tag}}' |
            grep '^localhost/gnome-independent-workspaces-build:' || true); do
            podman rmi "$image" >/dev/null && echo "removed image $image"
        done
    fi
fi
echo "uninstalled."
