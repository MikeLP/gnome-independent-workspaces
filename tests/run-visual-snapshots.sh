#!/usr/bin/env bash
# Screenshots of the patched shell in a throwaway headless session with two
# virtual monitors (isolated like run-nested-check.sh). Output: PNGs in $1
# (default ./shots). Look at them; nothing is asserted.
#   SCALE=2 tests/run-visual-snapshots.sh shots-hidpi   # HiDPI: 2560x1440 monitors at scale 2
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
export PMW_PREFIX=${PMW_PREFIX:-$HOME/.local/opt/pmw/usr}
OUT=$(realpath -m "${1:-shots}")
mkdir -p "$OUT"
SIZE=1280x720
[ "${SCALE:-1}" = 2 ] && SIZE=2560x1440
TMP=$(mktemp -d)
trap 'rm -rf "$TMP" "$HOME/.config/dconf/pmw_test"' EXIT
printf 'user-db:pmw_test\n' > "$TMP/dconf-profile"
/usr/bin/dbus-run-session -- env -u DISPLAY -u WAYLAND_DISPLAY \
    DCONF_PROFILE="$TMP/dconf-profile" MUTTER_PER_MONITOR_WORKSPACES=1 \
    XDG_SESSION_TYPE=wayland PMW_SHOTS="$OUT" PMW_SCALE="${SCALE:-1}" \
    timeout 150 "$PMW_PREFIX/bin/gnome-shell" \
        --headless --wayland --no-x11 --wayland-display=pmw-visual \
        --virtual-monitor "$SIZE" --virtual-monitor "$SIZE" \
        --automation-script="$HERE/visual-snapshots.js" > "$TMP/log" 2>&1
grep -E '^(shot|state)|PMW_VISUAL_DONE|JS ERROR|Script failed' "$TMP/log"
ls -1 "$OUT"
