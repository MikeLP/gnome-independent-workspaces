#!/usr/bin/env bash
# Start a throwaway headless GNOME Shell (patched) with two virtual monitors and run
# the checks in it. Isolated from the real session: private D-Bus bus, separate dconf
# database, its own Wayland socket, no X11. Nothing is shown on screen.
#   tests/run-nested-check.sh            both suites
#   tests/run-nested-check.sh owned      per-monitor workspace ownership (default mode)
#   tests/run-nested-check.sh shared     one shared workspace list (PMW_SHARED_WORKSPACES=1)
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
export PMW_PREFIX=${PMW_PREFIX:-$HOME/.local/opt/pmw/usr}
SUITES=${1:-all}
[ "$SUITES" = all ] && SUITES="owned shared"

run_suite() {
    local suite=$1 shared=""
    [ "$suite" = shared ] && shared=1
    local tmp
    tmp=$(mktemp -d)
    printf 'user-db:pmw_test\n' > "$tmp/dconf-profile"
    /usr/bin/dbus-run-session -- env -u DISPLAY -u WAYLAND_DISPLAY \
        DCONF_PROFILE="$tmp/dconf-profile" \
        MUTTER_PER_MONITOR_WORKSPACES=1 \
        PMW_SHARED_WORKSPACES="$shared" \
        XDG_SESSION_TYPE=wayland \
        timeout 150 "$PMW_PREFIX/bin/gnome-shell" \
            --headless --wayland --no-x11 --wayland-display="pmw-test-$suite" \
            --virtual-monitor 1280x720 --virtual-monitor 1280x720 \
            --automation-script="$HERE/nested-check-$suite.js" > "$tmp/log" 2>&1
    rm -rf "$HOME/.config/dconf/pmw_test"
    grep -E '^(ok |FAIL)|JS ERROR|Script failed' "$tmp/log" | sed "s/^/[$suite] /"
    if grep -q PMW_NESTED_CHECK_PASS "$tmp/log"; then
        echo "[$suite] RESULT: PASS"; rm -rf "$tmp"; return 0
    fi
    echo "[$suite] RESULT: FAIL (log: $tmp/log)"; tail -15 "$tmp/log"; return 1
}

rc=0
for s in $SUITES; do run_suite "$s" || rc=1; done
exit $rc
