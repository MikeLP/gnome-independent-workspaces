#!/usr/bin/env bash
# Start a throwaway headless GNOME Shell (patched) with two virtual monitors and run
# the checks in it. Isolated from the real session: private D-Bus bus, separate dconf
# database, its own Wayland socket, no X11. Nothing is shown on screen.
#   tests/run-nested-check.sh            all suites below
#   tests/run-nested-check.sh owned      per-monitor workspace ownership (default mode)
#   tests/run-nested-check.sh shared     one shared workspace list (PMW_SHARED_WORKSPACES=1)
#   tests/run-nested-check.sh diag       the Super+Shift+F12 window-state dump (pmwDiag.js)
#   tests/run-nested-check.sh suspend    no window on screen stays suspended (stops rendering)
#   tests/run-nested-check.sh clicks     clicks that miss their window are logged ("pmw-click")
#   tests/run-nested-check.sh stack      a focused window carried to the other monitor lands on top
#   tests/run-nested-check.sh focus      only the focused window looks focused (xdg "activated") on every monitor
#   tests/run-nested-check.sh secondary  everyday actions on a monitor other than the primary
#   tests/run-nested-check.sh settings   GNOME Settings shows this mode and cannot turn it off
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
export PMW_PREFIX=${PMW_PREFIX:-$HOME/.local/opt/pmw/usr}
SUITES=${1:-all}
[ "$SUITES" = all ] && SUITES="owned shared diag suspend clicks stack focus secondary settings"

run_suite() {
    local suite=$1 shared=""
    [ "$suite" = shared ] && shared=1
    local tmp
    tmp=$(mktemp -d)
    printf 'user-db:pmw_test\n' > "$tmp/dconf-profile"
    # XDG_CURRENT_DESKTOP=GNOME: the GNOME defaults (dynamic workspaces) come from a
    # desktop-specific schema override. GIO_USE_VFS=local: without a working GVfs daemon on
    # the private bus (containers, minimal systems) every GTK test window waits for its timeout.
    # GDK_DEBUG=no-portals: the same, for the desktop portals.
    # XDG_*_HOME and XDG_RUNTIME_DIR in the throwaway directory: nothing the test session writes
    # (dconf, caches, ibus, evolution, D-Bus services) lands in your home or your running
    # session, and your own extensions are not loaded. All of it is set for the bus, too: it
    # starts the services, dconf's among them.
    mkdir -m 700 "$tmp/run"
    env -u DISPLAY -u WAYLAND_DISPLAY \
        DCONF_PROFILE="$tmp/dconf-profile" \
        MUTTER_PER_MONITOR_WORKSPACES=1 \
        MUTTER_NO_CLIENT_SUSPEND="${MUTTER_NO_CLIENT_SUSPEND-1}" \
        MUTTER_DEBUG_LOST_CLICKS=1 \
        PMW_SHARED_WORKSPACES="$shared" \
        PMW_DIAG_DIR="$tmp/diag" \
        XDG_SESSION_TYPE=wayland \
        XDG_CURRENT_DESKTOP=GNOME \
        GIO_USE_VFS=local \
        GDK_DEBUG=no-portals \
        XDG_CONFIG_HOME="$tmp/config" XDG_CACHE_HOME="$tmp/cache" \
        XDG_DATA_HOME="$tmp/data" XDG_STATE_HOME="$tmp/state" \
        XDG_RUNTIME_DIR="$tmp/run" \
        /usr/bin/dbus-run-session -- \
        bash -c 'PMW_SETTINGS_OVERLAY=$("$0" start) exec "$@"' "$HERE/../session/pmw-settings" \
        timeout -k 10 180 "$PMW_PREFIX/bin/gnome-shell" \
            --headless --wayland --no-x11 --wayland-display="pmw-test-$suite" \
            --virtual-monitor 1280x720 --virtual-monitor 1280x720 \
            --automation-script="$HERE/nested-check-$suite.js" > "$tmp/log" 2>&1
    grep -E '^(ok |FAIL|BAD|NOTE|DEBUG|PROBE|INFO|RESULT_DIR|  )|JS ERROR|Script failed' "$tmp/log" | sed "s/^/[$suite] /"
    # GTK's message when the panel template (session/settings/) lacks a part Settings looks for.
    if grep -m1 'from class template' "$tmp/log"; then
        echo "[$suite] RESULT: FAIL (the Settings panel does not fit this release, log: $tmp/log)"; return 1
    fi
    if grep -q PMW_NESTED_CHECK_PASS "$tmp/log"; then
        echo "[$suite] RESULT: PASS"; [ -n "${PMW_KEEP:-}" ] || rm -rf "$tmp"; return 0
    fi
    echo "[$suite] RESULT: FAIL (log: $tmp/log)"; grep -vE "^$|WARNING" "$tmp/log" | tail -15; return 1
}

rc=0
for s in $SUITES; do run_suite "$s" || rc=1; done
exit $rc
