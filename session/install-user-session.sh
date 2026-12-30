#!/usr/bin/env bash
# Install the per-user parts of the "gnome-pmw" login session (no root needed).
# The one root-owned file, the login-screen entry, is printed at the end.
#   ./install-user-session.sh            install
#   ./install-user-session.sh uninstall  remove everything this script installed
# PREFIX is where build.sh installed to, ~/.local/opt/pmw/usr unless it was changed.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PREFIX=${PREFIX:-$HOME/.local/opt/pmw/usr}
CFG=${XDG_CONFIG_HOME:-$HOME/.config}
TARGET_D="$CFG/systemd/user/gnome-session@gnome-pmw.target.d"
SHELL_UNIT="$CFG/systemd/user/org.gnome.Shell.PMW.service"
OLD_SHELL_D="$CFG/systemd/user/org.gnome.Shell@pmw.service.d"   # earlier attempt
SESSION="$CFG/gnome-session/sessions/gnome-pmw.session"

if [ "${1:-}" = uninstall ]; then
    "$HERE/pmw-settings" stop
    rm -rf "$TARGET_D" "$SHELL_UNIT" "$OLD_SHELL_D" "$SESSION"
    # Directories that are empty now; the install may have made them.
    for dir in "$CFG/systemd/user" "$CFG/systemd" "$CFG/gnome-session/sessions" "$CFG/gnome-session"; do
        rmdir "$dir" 2>/dev/null || true
    done
    systemctl --user daemon-reload || echo "warning: systemctl --user daemon-reload failed; the next login picks the change up" >&2
    echo "removed user parts; also run: sudo rm /usr/share/wayland-sessions/gnome-pmw.desktop"
    exit 0
fi

# A word for a unit file, in double quotes.
unit_quote() {
    local s=$1
    s=${s//\\/\\\\}
    s=${s//\"/\\\"}
    s=${s//%/%%}
    printf '"%s"' "$s"
}
# In commands $ is special too. Started through bash because systemd refuses some characters in
# the path of a program, but not in its arguments.
unit_script() {
    local s
    s=$(unit_quote "$1")
    printf '/usr/bin/bash %s' "${s//\$/\$\$}"
}
LAUNCHER=$(unit_script "$HERE/pmw-gnome-shell")
SETTINGS=$(unit_script "$HERE/pmw-settings")

rm -rf "$OLD_SHELL_D"
mkdir -p "$TARGET_D" "$(dirname "$SESSION")"

cat > "$SESSION" <<'END'
[GNOME Session]
Name=GNOME (independent workspaces)
END

# Same as the stock gnome-session@gnome.target drop-in, but with our own Shell unit.
cat > "$TARGET_D/pmw.conf" <<'END'
[Unit]
Requires=gnome-session-services.target
Requires=org.gnome.Shell.PMW.service
END

# Own unit, a copy of the stock org.gnome.Shell@.service (GNOME 50 and 51) that starts our
# launcher, with one more difference: the stock one runs org.gnome.Shell-disable-extensions.service on failure, which turns
# user extensions off in the dconf shared by BOTH sessions. systemd cannot drop an
# OnFailure= dependency from a drop-in, hence a separate unit.
cat > "$SHELL_UNIT" <<END
[Unit]
Description=GNOME Shell (independent per-monitor workspaces)
OnFailure=gnome-session-shutdown.target
OnFailureJobMode=replace-irreversibly
CollectMode=inactive-or-failed
RefuseManualStart=on
RefuseManualStop=on
After=gnome-session-manager.target
Requisite=gnome-session-initialized.target
PartOf=gnome-session-initialized.target
Before=gnome-session-initialized.target
AssertEnvironment=XDG_SESSION_TYPE=wayland

[Service]
Slice=session.slice
Type=notify
Environment=$(unit_quote "PMW_PREFIX=$PREFIX")
ExecStart=$LAUNCHER --mode=user
SuccessExitStatus=1
ExecStopPost=-systemctl --user unset-environment GNOME_SETUP_DISPLAY WAYLAND_DISPLAY DISPLAY XAUTHORITY
ExecStopPost=-$SETTINGS stop
Restart=no
TimeoutStopSec=5
OOMScoreAdjust=-1000
END

chmod +x "$HERE/pmw-gnome-shell" "$HERE/pmw-settings"
systemctl --user daemon-reload || echo "warning: systemctl --user daemon-reload failed; the next login picks the change up" >&2
echo "user parts installed."
echo "login-screen entry (root): sudo install -m 644 '$HERE/gnome-pmw.desktop' /usr/share/wayland-sessions/gnome-pmw.desktop"
