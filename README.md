# GNOME independent workspaces

Separate workspaces on every monitor for GNOME 50 and 51 on Wayland, like macOS Spaces: switch the
workspace on one screen and the other screens stay where they are. Fedora 44 and 45, Ubuntu
26.04 LTS and 26.10.

It ships as an **extra login session**, *GNOME (independent workspaces)*, which runs a patched
mutter and gnome-shell installed in your home directory. The stock **GNOME** session and the
system packages are not touched: pick the stock session at the login screen whenever you want
upstream behaviour.

> [!IMPORTANT]
> **Built on the work of others.** This is a port and extension of
> [Rob-Keys/per-monitor-workspaces](https://github.com/Rob-Keys/per-monitor-workspaces), the
> GNOME 46 patch set that did the hard part: the per-monitor workspace core in mutter and the
> per-monitor switch animation. That work in turn builds on Chris Willingham's mutter merge
> request [!4855](https://gitlab.gnome.org/GNOME/mutter/-/merge_requests/4855), "core: Add
> per-monitor workspace support", which introduced the per-monitor workspace API. And of course
> on GNOME's mutter and gnome-shell themselves. Thank you. See [Credits](#credits).

> [!WARNING]
> **Use at your own risk.** These are unofficial patches to the compositor and the shell, used
> daily by one person on one machine. Expect bugs: a window on the wrong workspace or monitor, a
> window that stops taking clicks, or the shell crashing, which ends the session and takes you
> back to the login screen (unsaved work in open apps can be lost). There is no warranty (see
> [License](#license)). Not affiliated with or endorsed by GNOME, Fedora or Canonical. The stock
> GNOME session stays installed as your way back.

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
  vanishes, and lands on top of that monitor's windows. An explicit drop on a workspace in the
  overview wins.
- Dynamic workspaces work as usual and never delete a workspace that some monitor is showing.
- Monitor sleep/hotplug: each output keeps its workspace (tracked by connector). If a monitor drops
  out, its workspaces join the remaining monitor's list with their windows on them (switch there to
  reach them). When it comes back, its windows return to it and it shows the workspace it showed
  before. A window moved to another workspace in the meantime returns too, onto the workspace that
  monitor shows.
- *Settings → Multitasking* shows this mode as the one in use. The workspace modes of stock GNOME
  are not offered there, and changing them elsewhere (they are shared with the stock session) does
  not turn this one off: workspaces are always dynamic here.
- Alt+Tab limited to the current workspace, the screenshot window picker and "show desktop" cover
  what every monitor shows. A dialog or tool window on another monitor than its parent stays there.
- Overview: each monitor shows its own workspace and thumbnails. Wheel, keys and swipes switch
  only the monitor they happen on, and leaving the overview switches nothing.
- Indicators: the top-bar dots show the primary monitor. Every other monitor gets a thin bar
  in top-bar style with its own dots (click: overview, scroll: switch that monitor). The bar
  reserves its height so maximized windows sit below it, and it hides for fullscreen windows.
  The Super+PgUp/PgDn popup appears only on the monitor that switched.

Under the hood mutter still has one global list of workspaces (so X11 apps and everything else keep
working). gnome-shell gives every workspace an owner monitor and makes each monitor work only with
its own. To go back to one shared list that every monitor picks from, set
`PMW_SHARED_WORKSPACES=1` in `~/.config/pmw/env` (see [Settings](#settings)).

## Supported systems

| System | System GNOME | The session runs | Status |
|---|---|---|---|
| Fedora 45 | 51.1–51.2 | mutter/gnome-shell 51.2 + patches | used daily (two 4K monitors, scale 2) |
| Fedora 44 | 50.7 | mutter/gnome-shell 50.7 + patches | built and passes the headless checks; not used daily by anyone yet |
| Ubuntu 26.10 | 51.0 | mutter/gnome-shell 51.2 + patches | built and passes the headless checks; little real-world use |
| Ubuntu 26.04 LTS | 50.1 | mutter/gnome-shell 50.7 + patches | built and passes the headless checks; not used daily by anyone yet |

Both series have the same features; `install.sh` picks the one for your system. Other releases are
refused: the patches are for GNOME 50 and 51, and the build must match the system's libraries.

On Ubuntu the session is upstream GNOME, like Ubuntu's own vanilla "GNOME" session: the Adwaita
shell theme instead of Yaru, and Ubuntu's built-in extensions (Ubuntu Dock, AppIndicators,
Desktop Icons, Tiling Assistant) are not switched on automatically, because Ubuntu enables them through its own
session mode. Turn them on in the *Extensions* app if you want them. The session's mutter
and gnome-shell are newer than Ubuntu's own (51.2 against 51.0, 50.7 against 50.1); the settings
schemas are the same and the D-Bus interfaces compatible, so they work with Ubuntu's system files.

## Install

You need `git`, a container engine — `podman` or `docker` — and about 3 GB of disk for the build
container, plus `sudo` once for the login-screen entry:

    sudo dnf install git podman       # Fedora
    sudo apt install git podman       # Ubuntu

Docker works too: if it is installed and you can use it (you are in the `docker` group), and
podman is not, the build uses it; with both installed, `CONTAINER_ENGINE=docker ./install.sh`
picks Docker. Rootful Docker builds as your user, so every file stays yours. No container at all:
see [Build without containers](#build-without-containers).

Then:

    git clone https://github.com/MikeLP/gnome-independent-workspaces.git
    cd gnome-independent-workspaces
    ./install.sh            # or ./install.sh --test to run the headless checks first

`install.sh` checks the system, clones mutter and gnome-shell (51.2, or 50.7 on Fedora 44 and Ubuntu
26.04) from gitlab.gnome.org, applies `patches/`, builds them in a container
(`Containerfile.<distro>`, the first run takes several minutes), installs the per-user session files
and, with `sudo`, the login-screen entry.
**Keep this directory**: the session starts `session/pmw-gnome-shell` from it.

### Build without containers

    ./install.sh --native

builds on your system directly. The build needs the development packages that the distribution's
own mutter and gnome-shell are built with; `scripts/install-build-deps.sh` installs them
system-wide with `sudo`, after showing what it will do and asking (`install.sh --native` runs it
when the tools are missing). That is a few hundred `-devel`/`-dev` packages, about 1-2 GB. On
Ubuntu it also adds `deb-src` entries in a file of its own,
`/etc/apt/sources.list.d/gnome-independent-workspaces-src.sources`, which `uninstall.sh`
removes. The build itself runs as your user (it refuses to run as root) and installs only into
`~/.local/opt/pmw`: a dry run checks every install path first and stops if one would leave it.

The packages the script added are listed in
`~/.local/share/gnome-independent-workspaces/build-deps-installed.txt`. They stay installed after
`uninstall.sh`, which prints how to remove them:

    sudo dnf mark dependency $(cat ~/.local/share/gnome-independent-workspaces/build-deps-installed.txt) && sudo dnf autoremove        # Fedora
    sudo apt-mark auto $(cat ~/.local/share/gnome-independent-workspaces/build-deps-installed.txt) && sudo apt-get autoremove --purge  # Ubuntu

(Marked as automatically installed, `autoremove` drops only the ones nothing else needs. Look at
the list it proposes before you confirm.)

Log out, click your user name, then the gear icon (bottom right), and choose
**GNOME (independent workspaces)**. GDM remembers the choice; switch back the same way.

### What the install changes

Exactly these, all removed by `./uninstall.sh`:

- `~/.local/opt/pmw/` — the patched mutter and gnome-shell. To put them elsewhere:
  `PREFIX=<dir>/pmw/usr ./install.sh`.
- `~/.config/systemd/user/org.gnome.Shell.PMW.service`,
  `~/.config/systemd/user/gnome-session@gnome-pmw.target.d/` and
  `~/.config/gnome-session/sessions/gnome-pmw.session` — the session definition.
- `/usr/share/wayland-sessions/gnome-pmw.desktop` — the login-screen entry (the only file
  outside your home, installed with `sudo`).
- The build container image `localhost/gnome-independent-workspaces-build:<distro>` (podman or
  docker) and the build directories under `src/`.
- With `--native` only: the build dependencies (system packages, see above) and, on Ubuntu, the
  `deb-src` file. Their list stays in `~/.local/share/gnome-independent-workspaces/`.

Nothing else: no system packages are replaced (with `--native`, build dependencies are added), and
the patches write no settings. While the session runs, a few files in `$XDG_RUNTIME_DIR` (in
memory) make GNOME Settings start with this session's Multitasking panel; they are removed when it
ends. Your GNOME settings (dconf) are shared between the two sessions, exactly as when you switch
between any two GNOME sessions.

## Uninstall

From the **stock** GNOME session (the script refuses to run inside the session it removes):

    ./uninstall.sh                # everything listed above, then delete this directory
    ./uninstall.sh --keep-images  # same, but keep the build container for a faster reinstall
    ./uninstall.sh --keep-build   # only the session files and the login-screen entry

It also resets the session GDM remembers for you, and removes `~/.cache/pmw-diag` (diagnostic
dumps) and `~/.config/pmw` (your settings for this session).

## Keeping up with GNOME updates

The patched session should match the system's GNOME release. After a system update brings a new
point release, the launcher logs a warning (`journalctl --user -b -u org.gnome.Shell.PMW`). Get
the current patches and rebuild; sources made from older patches are fetched again:

    git pull
    ./install.sh

If the patches here are not updated yet, a newer point release often works as it is:

    rm -rf src
    GNOME_VERSION=51.3 ./install.sh   # if a patch no longer applies, it needs a rebase

Until then, use the stock GNOME session if anything misbehaves. A new major GNOME (GNOME 52 in Fedora 46
and Ubuntu 27.04) needs a port of the patches.

## Settings

`~/.config/pmw/env`, one `VAR=value` per line, read when the session starts (create it if you
need it; nothing is required):

- `PMW_SHARED_WORKSPACES=1` — one shared workspace list that every monitor picks from, instead
  of a list per monitor. The number of workspaces is then up to *Settings → Multitasking*, dynamic
  or fixed.
- `MUTTER_DEBUG_LOST_CLICKS=1` — a debugging aid, see [Troubleshooting](#troubleshooting).
- `MUTTER_NO_CLIENT_SUSPEND=0` — tell apps in hidden windows that they are suspended, as stock
  GNOME does (see How it works).

## Status and tests

`tests/run-nested-check.sh` starts a throwaway **headless** shell with two virtual monitors and
real windows, then drives it with a virtual keyboard and pointer. It is isolated from your session
(own D-Bus bus, own dconf database, nothing on screen). Suites:

- `owned` — per-monitor lists, the overview, indicators, self-healing, modal dialogs on the
  secondary monitor, monitor reconfiguration through DisplayConfig (moving the primary, dropping
  a monitor, bringing it back).
- `shared` — one shared list: switching, visibility, dynamic workspaces, window activation,
  cross-monitor moves, overview, popup.
- `diag` — the Super+Shift+F12 dump.
- `suspend` — no window on screen is left suspended after workspace switches, focus changes, the
  overview, maximize or minimize; apps are never told they are suspended.
- `clicks` — the lost-clicks debugging log.
- `stack` — a focused window carried to the other monitor lands on top of its windows.
- `focus` — on every monitor only the focused window looks focused and is told it is activated
  (apps such as VS Code act as inactive, and look frozen, otherwise).
- `secondary` — everyday actions on a monitor other than the primary: focus after switching and
  minimizing, window switchers, the screenshot picker, tiling, dragging a window while switching,
  dialogs on another monitor than their parent, "show desktop", the lock screen.
- `settings` — GNOME Settings shows this session's mode, and changing the workspace settings does
  not turn it off.
- `chrome` (opt-in, needs Google Chrome) — a real Chrome window across suspend and resume.

Not covered: touchpad swipes (no virtual touchpad), more than two monitors. Shell extensions that
manage workspaces themselves may not expect per-monitor workspaces.

`tests/run-visual-snapshots.sh [dir]` (and `SCALE=2` for HiDPI) saves screenshots of the key
states (desktop, switcher popup, overview, moving a window) from the same throwaway session, for
looking at changes by eye.

## How it works

**mutter** (`patches/<GNOME series>/mutter`)
- Keeps a per-monitor active workspace and decides window visibility per monitor.
  `Workspace.activate()` acts on the monitor under the pointer.
- Window activation switches only the window's monitor. A window that changes monitor takes
  that monitor's workspace.
- Enabled only by the environment variable `MUTTER_PER_MONITOR_WORKSPACES=1`, not by GSettings:
  dconf is shared with the stock session, whose mutter does not know such a key. In this mode
  `workspaces-only-on-primary` is forced off and `dynamic-workspaces` on.
- "The active workspace" is still the primary monitor's. Code that means the workspace a window is
  seen on (focus, stacking, tiling, dragging, "show desktop") asks for the one its monitor shows.
- Stacking: there is one window stack for all monitors. Stock mutter raises a window only above
  the windows of its own workspace (the others are hidden anyway); here the other monitors show
  other workspaces, so a raise goes above every window, and a focused window that changes monitor
  is raised on arrival.
- `MUTTER_NO_CLIENT_SUSPEND=1` (set by the session): mutter still tracks the suspend state of
  hidden windows but never sends the xdg_toplevel `suspended` state. Chrome drops its window
  content while suspended, and unfocused Chrome windows sometimes stayed transparent after being
  shown again, until they got focus. Cost: apps in hidden windows are not told to pause (frame
  callbacks are still throttled for them).
- `MUTTER_DEBUG_LOST_CLICKS=1` (off by default): the lost-clicks log, see Troubleshooting.

**gnome-shell** (`patches/<GNOME series>/gnome-shell`)
- `workspaceOwners.js` assigns every workspace an owner monitor and keeps three rules: each
  monitor owns at least one workspace, each monitor shows only its own, and windows sit on their
  monitor's workspaces. A window carried across monitors takes that monitor's workspace.
- Dynamic-workspace tracking, keybindings and scrolling, the overview (one scroll position per
  monitor), thumbnails, the top-bar indicator, the secondary-monitor bar and the switcher popup
  all work per monitor.
- `pmwDiag.js`: the Super+Shift+F12 diagnostic dump.

**Session** (`session/`)
- `pmw-gnome-shell` sets the variables, reads `~/.config/pmw/env` and starts the patched shell.
  Library paths are baked in as RUNPATH, so no `LD_LIBRARY_PATH` leaks into apps launched from
  the shell.
- The shell runs as its own systemd user unit, `org.gnome.Shell.PMW.service`, a copy of the
  stock unit with one difference: the stock unit disables user extensions in dconf when the shell
  crashes, which would also affect the stock session.
- `pmw-settings` makes *Settings → Multitasking* show this session's mode: GLib reads
  `settings/cc-multitasking-panel.ui` in place of the panel's built-in template
  (`G_RESOURCE_OVERLAYS`), in Settings only and only while this session runs. Settings itself is not
  patched. With a Settings release it was not made for it does nothing.
- `gnome-session --session gnome-pmw` pulls that unit in through a drop-in for
  `gnome-session@gnome-pmw.target`.

## Troubleshooting

- Session does not start: GDM returns to the login screen; pick **GNOME**. Logs:
  `journalctl --user -b -u org.gnome.Shell.PMW`.
- *Settings → Multitasking* shows the stock workspace modes: Settings was started from a terminal,
  or its release is newer than this project knows. The modes are ignored in this session; changing
  them affects only the stock one.
- A window looks wrong (invisible but takes clicks, missing, on the wrong workspace): point at it
  and press **Super+Shift+F12** (on keyboards where F12 is a media key, with Fn). The shell writes
  `~/.cache/pmw-diag/<time>/state.json` (every window: workspace, monitor, what mutter thinks is
  shown or hidden, focus, suspend state, what the actor actually draws, quick `flags`) and, for
  the windows under the pointer, two images: the screen there and the client's own buffer.
  `client-buffer-empty` with no `mutter-*` or `*workspace*` flag means the app drew nothing; a
  `mutter-*` or `*workspace*` flag points at this patch set. A summary line goes to the journal
  (`journalctl --user -b | grep pmw-diag`). The images show your windows: look before sharing.
- A window is shown but ignores the mouse (no hover, no clicks, no scrolling): put
  `MUTTER_DEBUG_LOST_CLICKS=1` in `~/.config/pmw/env`, log in again, and when it happens click the
  window three times, then `journalctl --user -b | grep pmw-click`. Mutter logs one line when
  three clicks in a row do not reach the window drawn under the pointer, with the reason: what
  picking found there instead, who has the pointer focus, the client's input region
  (`point … OUTSIDE` means the app left that spot out of its own input region), a modal
  transient, `alive=0`, a shell grab or a window drag; and another line when clicks reach the
  window again. No line at all means the clicks did reach the app.
- Windows (Chrome) transparent until focused: check that the session exports
  `MUTTER_NO_CLIENT_SUSPEND=1` (`session/pmw-gnome-shell`).
- Read and write GNOME settings with the system tools (`/usr/bin/gsettings`): a `gsettings` from
  another GLib earlier in `PATH` (e.g. Homebrew) does not talk to dconf.

Questions and ideas: [Discussions](https://github.com/MikeLP/gnome-independent-workspaces/discussions).
Bug reports are welcome through the
[issue form](https://github.com/MikeLP/gnome-independent-workspaces/issues/new/choose): it asks
for the system and GNOME version, the monitor setup and the journal lines above. Check dumps and
screenshots for anything private before attaching them.

## Contributing

Fixes, tests and ports to newer GNOME releases are welcome. [CONTRIBUTING.md](CONTRIBUTING.md)
explains how the patch series is kept, how to change it and how the tests work.

## Credits

- [Rob-Keys/per-monitor-workspaces](https://github.com/Rob-Keys/per-monitor-workspaces) (GPL-2.0):
  the GNOME 46 patch set this port started from, including the mutter core and the per-monitor
  swipe animation.
- Chris Willingham, mutter merge request
  [!4855](https://gitlab.gnome.org/GNOME/mutter/-/merge_requests/4855), "core: Add per-monitor
  workspace support" (draft): the original per-monitor workspace API.
- The GNOME [mutter](https://gitlab.gnome.org/GNOME/mutter) and
  [gnome-shell](https://gitlab.gnome.org/GNOME/gnome-shell) developers.

## License

GPL-2.0-or-later, like the mutter and gnome-shell code the patches modify. See `LICENSE`. As the
license says, this comes with **no warranty**.

Two patches in each series carry Rob Keys' work: `mutter/0001-*` and `gnome-shell/0001-*`, ported
from [Rob-Keys/per-monitor-workspaces](https://github.com/Rob-Keys/per-monitor-workspaces), which
publishes them under GPL-2.0 (its `LICENSE`). Those parts are under the terms given there; they
modify files of mutter and gnome-shell, which are licensed GPL-2.0-or-later.
