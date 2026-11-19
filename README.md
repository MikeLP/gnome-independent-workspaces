# Independent workspaces per monitor (GNOME 51, Fedora 45)

A separate login session, **GNOME (independent workspaces)**, runs a patched mutter +
gnome-shell. Each monitor switches its workspace on its own, like macOS Spaces. The
stock **GNOME** session is untouched: pick it at the login screen whenever you want stability.

## Layout
- `src/mutter`, `src/gnome-shell`: upstream git, branch `rk-51.1`, commits on top of tag `51.1`.
  The base is [Rob-Keys/per-monitor-workspaces](https://github.com/Rob-Keys/per-monitor-workspaces)
  (GNOME 46), which builds on mutter MR !4855. Copies are in `patches/`.
- `build.sh`: builds both in a rootless podman container (`localhost/pmw-build:f45`) into
  `~/.local/opt/pmw/usr`. Needs no root.
- `tests/run-nested-check.sh`: headless shell with 2 virtual monitors and real windows, checking
  independent switching, visibility and dynamic workspaces. Isolated (own D-Bus, own dconf).
- `session/`: launcher, user systemd/gnome-session files, and the login-screen entry.

## How it is switched on
Only by `MUTTER_PER_MONITOR_WORKSPACES=1`, which `session/pmw-gnome-shell` sets. Nothing is
written to dconf, which both sessions share. In this mode mutter forces
`workspaces-only-on-primary` off. The shell runs as its own unit `org.gnome.Shell.PMW.service`
without the stock "disable extensions on crash" hook, which would hit both sessions.

## Install / uninstall
    ./build.sh && tests/run-nested-check.sh
    session/install-user-session.sh
    sudo install -m 644 session/gnome-pmw.desktop /usr/share/wayland-sessions/gnome-pmw.desktop
    # uninstall: session/install-user-session.sh uninstall; sudo rm /usr/share/wayland-sessions/gnome-pmw.desktop

## After a GNOME update (mutter/gnome-shell 51.x → 51.y)
The patched session must match the system's GNOME version. Otherwise use the normal session until rebuilt.

    cd src/mutter && git fetch origin tag 51.y && git rebase --onto 51.y 51.1 rk-51.1   # same for src/gnome-shell
    ./build.sh clean && tests/run-nested-check.sh

## Status
Done (covered by `tests/run-nested-check.sh`):
- each monitor switches its workspace independently: keys and gestures act on the monitor under the pointer;
- dynamic workspaces keep any workspace that some monitor is showing;
- activating a window (Alt+Tab, dock, notification) switches only that window's monitor;
- a window carried to another monitor adopts the workspace that monitor shows; an explicit
  overview drop on a workspace still wins.

- each monitor has its own workspace indicator: the top-bar dots show the primary monitor, and a
  panel-styled bar on every other monitor shows its own (click = overview, scroll = switch it);
- the overview is per monitor: each monitor shows its own workspace; wheel, keys and swipes in the
  overview switch only the monitor under the pointer or gesture; leaving the overview switches nothing.

Not covered by the test: touchpad swipes (no virtual touchpad in headless mode). The code path is
the same as for the wheel, with the monitor taken from the gesture.
