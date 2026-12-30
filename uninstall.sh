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
UNIT=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/org.gnome.Shell.PMW.service
if [ -z "${PREFIX:-}" ]; then
    # Where the session was installed to (PREFIX= of install.sh).
    PREFIX=$(sed -n 's/^Environment="PMW_PREFIX=\(.*\)"$/\1/p' "$UNIT" 2>/dev/null | sed 's/%%/%/g')
    PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
fi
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

# Ubuntu, native builds: the deb-src entries scripts/install-build-deps.sh added.
UBUNTU_SRC=/etc/apt/sources.list.d/gnome-independent-workspaces-src.sources
if [ -e "$UBUNTU_SRC" ]; then
    if [ -n "${PMW_SKIP_SYSTEM:-}" ]; then
        echo "skipped (PMW_SKIP_SYSTEM): sudo rm -f $UBUNTU_SRC"
    else
        echo "== deb-src entries added for the build (needs sudo): $UBUNTU_SRC"
        sudo rm -f "$UBUNTU_SRC"
    fi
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
        echo "== removing the build: $(dirname "$PREFIX") and the build directories in src/"
        rm -rf "$(dirname "$PREFIX")"
        rmdir "$(dirname "$(dirname "$PREFIX")")" 2>/dev/null || true   # ~/.local/opt, if empty
    else
        echo "PREFIX $PREFIX is not <dir>/pmw/usr; remove it yourself if it holds only this build" >&2
    fi
    native_build=$(ls -d "$HERE"/src*/mutter/build-*-native 2>/dev/null || true)
    # Only meson build directories: gnome-shell's sources have a build-aux/ of their own.
    for dir in "$HERE"/src*/mutter/build-* "$HERE"/src*/gnome-shell/build-*; do
        if [ -d "$dir/meson-private" ]; then
            rm -rf "$dir"
        fi
    done
    record="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-independent-workspaces/build-deps-installed.txt"
    if [ -s "$record" ]; then
        # System packages are left alone: other software may use them by now. The commands
        # mark them as automatically installed, so autoremove drops only those nothing needs.
        echo "note: scripts/install-build-deps.sh installed $(wc -l <"$record") packages, listed in $record."
        echo "      They stay installed. To remove the ones nothing else needs:"
        if command -v dnf >/dev/null; then
            echo "        sudo dnf mark dependency \$(cat $record) && sudo dnf autoremove"
        else
            echo "        sudo apt-mark auto \$(cat $record) && sudo apt-get autoremove --purge"
        fi
    elif [ -n "$native_build" ]; then
        echo "note: the build dependencies of the --native build stay installed (see README.md)"
    fi
    if [ "${1:-}" != --keep-images ]; then
        for engine in podman docker; do
            command -v "$engine" >/dev/null || continue
            for image in $("$engine" images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null |
                grep '^localhost/gnome-independent-workspaces-build:' || true); do
                "$engine" rmi "$image" >/dev/null && echo "removed $engine image $image"
            done
        done
    fi
fi
echo "uninstalled."
