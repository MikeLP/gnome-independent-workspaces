#!/usr/bin/env bash
# Start a throwaway headless GNOME Shell (patched) with two virtual monitors and run
# nested-check.js in it. Isolated from the real session: private D-Bus bus,
# separate dconf database, its own Wayland socket, no X11. Nothing is shown on screen.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
export PMW_PREFIX=${PMW_PREFIX:-$HOME/.local/opt/pmw/usr}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP" "$HOME/.config/dconf/pmw-test"' EXIT
printf 'user-db:pmw-test\n' > "$TMP/dconf-profile"

/usr/bin/dbus-run-session -- env -u DISPLAY -u WAYLAND_DISPLAY \
    DCONF_PROFILE="$TMP/dconf-profile" \
    MUTTER_PER_MONITOR_WORKSPACES=1 \
    XDG_SESSION_TYPE=wayland \
    timeout 120 "$PMW_PREFIX/bin/gnome-shell" \
        --headless --wayland --no-x11 --wayland-display=pmw-test-0 \
        --virtual-monitor 1280x720 --virtual-monitor 1280x720 \
        --automation-script="$HERE/nested-check.js" 2>&1 \
    | tee "$TMP/log" | grep -E '^(ok |FAIL|PMW_NESTED)|JS ERROR|Error:|CRITICAL'
grep -q PMW_NESTED_CHECK_PASS "$TMP/log" && { echo "RESULT: PASS"; exit 0; }
echo "RESULT: FAIL (last lines):"; tail -15 "$TMP/log"; exit 1
