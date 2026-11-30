# GNOME independent workspaces

Separate workspaces on every monitor for GNOME 51 (Fedora 45, Wayland), like macOS Spaces:
switch the workspace on one screen and the other screens stay where they are.

It ships as an **extra login session**, *GNOME (independent workspaces)*, which runs a patched
mutter and gnome-shell installed in your home directory. The stock **GNOME** session and the
system packages are not touched: pick the stock session at the login screen whenever you want
upstream behaviour.

> Personal project, not affiliated with GNOME. Upstream has no such mode; this is a patch set on
> top of mutter/gnome-shell 51.1.

## What you get

- **Each monitor has its own list of workspaces**, like macOS Spaces: its own count, its own
  empty workspace at the end (dynamic workspaces per monitor), its own dots. Opening windows on
  one monitor never adds workspaces to another.
- Each monitor has its own current workspace. Super+PgUp/PgDn, Ctrl+Alt+←/→, Super+scroll and
  touchpad swipes act on the monitor under the pointer.
- Super+Shift+PgUp/PgDn moves the focused window within its own monitor.
- Activating a window from Alt+Tab, the dock or a notification switches only the monitor that
  window is on.
- A window dragged to another monitor takes the workspace that monitor shows, so it never
  vanishes. An explicit drop on a workspace in the overview wins.
- Dynamic workspaces work as usual and never delete a workspace that some monitor is showing.
- Monitor sleep/hotplug: each output keeps its workspace (tracked by connector). If a monitor drops
  out, its workspaces join the remaining monitor's list with their windows on them (switch there to
  reach them). When it comes back, its windows return to it and it shows the workspace it showed
  before. A window moved to another workspace in the meantime returns too, onto the workspace that
  monitor shows.
- With dynamic workspaces turned off (static count), the session uses one shared list.
- Overview: each monitor shows its own workspace and thumbnails. Wheel, keys and swipes switch
  only the monitor they happen on, and leaving the overview switches nothing.
- Indicators: the top-bar dots show the primary monitor. Every other monitor gets a thin bar
  in top-bar style with its own dots (click: overview, scroll: switch that monitor). The bar
  reserves its height so maximized windows sit below it, and it hides for fullscreen windows.
  The Super+PgUp/PgDn popup appears only on the monitor that switched.

Under the hood mutter still has one global list of workspaces (so X11 apps and everything else keep
working). gnome-shell gives every workspace an owner monitor and makes each monitor work only with
its own. To go back to one shared list that every monitor picks from, set
`PMW_SHARED_WORKSPACES=1` in `session/pmw-gnome-shell`.

## Status

- Target: Fedora 45 with mutter / gnome-shell **51.1**, Wayland.
- Used daily on two 4K monitors at scale 2.
- `tests/run-nested-check.sh` starts a throwaway **headless** shell with two virtual monitors and
  real windows, then drives it with a virtual keyboard and pointer. Suites: `owned` (default:
  per-monitor lists, the overview, indicators, self-healing, modal dialogs on the secondary
  monitor), `shared` (one shared list: switching,
  visibility, dynamic workspaces, window activation, cross-monitor moves, overview, popup) and
  `diag` (the Super+Shift+F12 dump, see Troubleshooting) and `suspend` (no window on screen is left
  suspended after workspace switches, focus changes, the overview, maximize or minimize; with
  `MUTTER_NO_CLIENT_SUSPEND=1` apps are never told they are suspended) and `clicks` (clicks that
  miss the window shown under the pointer are logged with the reason) and `stack` (a focused window
  carried to the other monitor lands on top of that monitor's windows). `chrome` is an opt-in
  experiment with a real Chrome window (throwaway profile, `PMW_KEEP=1` keeps its images). It is isolated from your session (own D-Bus bus, own dconf database, nothing on screen).
- The `owned` suite also reconfigures monitors through DisplayConfig (moves the primary, drops a
  monitor, brings it back). Not covered: touchpad swipes (no virtual touchpad), more than two monitors.
- Shell extensions that manage workspaces themselves may not expect per-monitor workspaces.

- `tests/run-visual-snapshots.sh [dir]` (and `SCALE=2` for HiDPI) saves screenshots of the key states
  (desktop, switcher popup, overview, moving a window) from the same throwaway headless session,
  for looking at changes by eye; it was compared against stock gnome-shell 51.1.

## Install

Requirements: Fedora 45 with GNOME 51.1, `podman`, `git`, about 3 GB for the build image, and
`sudo` once for the login-screen entry.

    git clone https://github.com/MikeLP/gnome-independent-workspaces.git
    cd gnome-independent-workspaces
    scripts/fetch-sources.sh          # mutter + gnome-shell 51.1 from gitlab.gnome.org, patches applied
    ./build.sh                        # first run builds the container image (several minutes)
    tests/run-nested-check.sh         # optional; prints "RESULT: PASS"
    session/install-user-session.sh   # per-user session files, no root
    sudo install -m 644 session/gnome-pmw.desktop /usr/share/wayland-sessions/gnome-pmw.desktop

Log out, click your user name, then the gear icon (bottom right), and choose
**GNOME (independent workspaces)**. GDM remembers the choice; switch back the same way.

The build runs in a rootless container from `Containerfile`. The result goes to
`~/.local/opt/pmw/usr` (override with `PREFIX=`). Nothing is installed system-wide except the
`.desktop` entry above.

## Keeping up with GNOME updates

The patched session should match the system's mutter/gnome-shell version. When `dnf` brings a new
51.x point release, the launcher logs a warning and you should rebuild:

    rm -rf src
    GNOME_VERSION=51.2 scripts/fetch-sources.sh   # if a patch no longer applies, it needs a rebase
    ./build.sh clean && tests/run-nested-check.sh

Until then, use the stock GNOME session if anything misbehaves. A new major GNOME (Fedora 47,
GNOME 53) needs a port of the patches.

## How it works

**mutter** (`patches/mutter`)
- Keeps a per-monitor active workspace and decides window visibility per monitor.
  `Workspace.activate()` acts on the monitor under the pointer.
- Window activation switches only the window's monitor. A window that changes monitor takes
  that monitor's workspace.
- Enabled only by the environment variable `MUTTER_PER_MONITOR_WORKSPACES=1`, not by GSettings:
  dconf is shared with the stock session, whose mutter does not know such a key. In this mode
  `workspaces-only-on-primary` is forced off.
- Stacking: there is one window stack for all monitors. Stock mutter raises a window only above
  the windows of its own workspace (the others are hidden anyway); here the other monitors show
  other workspaces, so a raise goes above every window, and a focused window that changes monitor
  is raised on arrival. Otherwise a window dragged to the other monitor slid under its windows.
- `MUTTER_NO_CLIENT_SUSPEND=1` (set by the session): mutter still tracks the suspend state of
  hidden windows but never sends the xdg_toplevel `suspended` state. Chrome drops its window
  content while suspended, and unfocused Chrome windows sometimes stayed transparent after being
  shown again, until they got focus. Cost: apps in hidden windows are not told to pause (frame
  callbacks are still throttled for them).

**gnome-shell** (`patches/gnome-shell`)
- `workspaceOwners.js` assigns every workspace an owner monitor and keeps three rules: each
  monitor owns at least one workspace, each monitor shows only its own, and windows sit on their
  monitor's workspaces. A window carried across monitors takes that monitor's workspace.
- Dynamic-workspace tracking, keybindings and scrolling, the overview (one scroll position per
  monitor), thumbnails, the top-bar indicator, the secondary-monitor bar and the switcher popup
  all work per monitor.

**Session** (`session/`)
- `pmw-gnome-shell` sets the variables and starts the patched shell. Library paths are baked in as
  RUNPATH, so no `LD_LIBRARY_PATH` leaks into apps launched from the shell.
- The shell runs as its own systemd user unit, `org.gnome.Shell.PMW.service`, a copy of the
  stock unit with one difference. The stock unit disables user extensions in dconf when the shell
  crashes, which would also affect the stock session.
- `gnome-session --session gnome-pmw` pulls that unit in through a drop-in for
  `gnome-session@gnome-pmw.target`.

## Uninstall

    session/install-user-session.sh uninstall
    sudo rm /usr/share/wayland-sessions/gnome-pmw.desktop
    rm -rf ~/.local/opt/pmw
    podman rmi localhost/gnome-independent-workspaces-build:f45

## Troubleshooting

- Session does not start: GDM returns to the login screen; pick **GNOME**. Logs:
  `journalctl --user -b -u org.gnome.Shell.PMW`.
- *Settings → Multitasking → Workspaces on primary display only* is ignored in this session.
  Changing it there affects only the stock session.
- A window looks wrong (invisible but takes clicks, missing, on the wrong workspace): point at it
  and press **Super+Shift+F12**. The shell writes `~/.cache/pmw-diag/<time>/state.json` (every
  window: workspace, monitor, what mutter thinks is shown or hidden, focus, suspend state, what the
  actor actually draws, quick `flags`) and, for the windows under the pointer, two images: the
  screen there and the client's own buffer. `client-buffer-empty` with no `mutter-*` or
  `*workspace*` flag means the app drew nothing; a `mutter-*` or `*workspace*` flag points at this
  patch set. A summary line goes to the journal (`journalctl --user -b | grep pmw-diag`). Built-in
  code, no Looking Glass or `unsafe_mode` needed.
- A window is shown but ignores the mouse (no hover, no clicks, no scrolling): click it three times,
  then `journalctl --user -b | grep pmw-click`. Mutter logs one line when three clicks in a row do
  not reach the window drawn under the pointer, with the reason: what picking found there instead,
  who has the pointer focus, the client's input region (`point … OUTSIDE` means the app left that
  spot out of its own input region), a modal transient, `alive=0`, a shell grab or a window drag.
  It logs another line when clicks reach the window again. Nothing to press, no dump to collect.
- Windows (Chrome) transparent until focused: check that the session exports
  `MUTTER_NO_CLIENT_SUSPEND=1` (`session/pmw-gnome-shell`); remove it there to get the stock
  behaviour back.
- Read and write GNOME settings with the system tools (`/usr/bin/gsettings`): a `gsettings` from
  another GLib earlier in `PATH` (e.g. Homebrew) does not talk to dconf.

## Credits

- [Rob-Keys/per-monitor-workspaces](https://github.com/Rob-Keys/per-monitor-workspaces) (GPL-2.0):
  the GNOME 46 patch set this port started from, including the mutter core and the per-monitor
  swipe animation.
- mutter merge request !4855, "core: Add per-monitor workspace support" by Chris Willingham
  (draft): the original per-monitor workspace API.
- GNOME mutter and gnome-shell.

## License

GPL-2.0-or-later, like the mutter and gnome-shell code the patches modify. See `LICENSE`.
