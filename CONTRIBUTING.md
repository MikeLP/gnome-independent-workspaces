# Contributing

Bug reports, fixes and ports are welcome. This is a small project maintained in spare time, so
please be patient with reviews.

## Reporting bugs

Use the [bug report form](https://github.com/MikeLP/gnome-independent-workspaces/issues/new/choose).
The most useful things in a report: whether the stock GNOME session has the same problem, the
system and GNOME versions, the monitor setup, and the journal
(`journalctl --user -b -u org.gnome.Shell.PMW`). For a window that ignores the mouse or looks
wrong, see Troubleshooting in the README for the `pmw-click` log and the Super+Shift+F12 dump.

## How the repository is laid out

- `patches/mutter`, `patches/gnome-shell`: the work itself, as `git format-patch` series on top
  of the GNOME release named in `scripts/fetch-sources.sh` (51.1). One logical change per patch.
- `scripts/fetch-sources.sh`: clones that release into `src/<project>` and applies the series as
  commits on a branch. `src/` is not tracked.
- `build.sh`, `scripts/build-steps.sh`, `Containerfile.<distro>`, `scripts/install-build-deps.sh`:
  the build (container or `--native`), installing into `~/.local/opt/pmw/usr` only.
- `install.sh`, `uninstall.sh`, `session/`: the login session.
- `tests/`: headless checks (`run-nested-check.sh`) and visual snapshots.

## Changing the patches

    scripts/fetch-sources.sh                 # once
    # edit in src/mutter or src/gnome-shell, then commit there
    git -C src/mutter commit -a              # a message that says why, not only what
    ./build.sh && tests/run-nested-check.sh
    scripts/export-patches.sh                # writes the series back to patches/
    git add patches && git commit

To change an existing patch, amend or fixup the matching commit in `src/<project>` (interactive
rebase) and export again. `export-patches.sh` rewrites the whole series; only the patches whose
commits changed differ afterwards.

Guidelines:

- **Without per-monitor workspaces nothing changes.** Every mutter change must keep stock
  behaviour when `MUTTER_PER_MONITOR_WORKSPACES` is not set (check
  `meta_prefs_get_per_monitor_workspaces()`), and the shell side the same with ownership off.
- Follow upstream style: mutter's C style, gnome-shell's ESLint configuration.
- Explain the bug or the reason in the commit message, the way the existing patches do.
- Debugging aids stay off by default (see `MUTTER_DEBUG_LOST_CLICKS`).

## Tests

`tests/run-nested-check.sh [suite...]` runs each suite in a throwaway headless GNOME Shell with
two virtual monitors: own D-Bus bus, own dconf database, own `XDG_*_HOME`, nothing on screen.
`PMW_PREFIX=` points it at another build, `PMW_KEEP=1` keeps the log directory of a passing run.

A suite is `tests/nested-check-<name>.js`, an `--automation-script` that exports `async run()`,
drives the shell with a virtual pointer and keyboard and spawns GTK windows with
`tests/client.js`; it prints `ok ...` / `FAIL ...` lines and `PMW_NESTED_CHECK_PASS` at the end.
Add new suites to the default list in `run-nested-check.sh`. For a bug fix, the new check should
fail without the fix and pass with it; please say so in the pull request.

### Ubuntu from a Fedora machine (or the other way round)

Build for the other system with `DISTRO=ubuntu-26.10 PREFIX=/some/tmp/pmw/usr ./build.sh`. The
build links against Ubuntu's libraries, so run the tests in an Ubuntu container that has the
GNOME runtime and systemd (the shell needs logind and the system bus), with the repository and
the prefix mounted at the same paths:

    podman run -d --name giw-ubuntu --systemd=always --security-opt label=disable \
        -v "$PWD:$PWD" -v /some/tmp/pmw:/some/tmp/pmw --device /dev/dri \
        <ubuntu-26.10 image with gnome-shell, gnome-session, gjs, dbus-daemon, systemd> \
        /usr/lib/systemd/systemd
    podman exec -e PMW_PREFIX=/some/tmp/pmw/usr -e XDG_RUNTIME_DIR=/tmp/xdg giw-ubuntu \
        bash -c "mkdir -m700 -p /tmp/xdg && cd $PWD && tests/run-nested-check.sh"

## Porting to a new GNOME release

1. `rm -rf src && GNOME_VERSION=<new> scripts/fetch-sources.sh`. Where `git am` stops, resolve
   the conflict in `src/<project>` and `git am --continue`; run the script again for the other
   project (it skips the ones already in `src/`).
2. Build, run the tests, fix what broke, then `GNOME_VERSION=<new> scripts/export-patches.sh`.
3. Update the version in `scripts/fetch-sources.sh` and `scripts/export-patches.sh`,
   `TARGET_MAJOR` in `install.sh`, `Containerfile.<distro>` for the distributions that ship that
   GNOME, and the Supported systems table in the README.

## Releases

Tags are `v<GNOME version>-<revision>`, e.g. `v51.1-1`: the GNOME release the patches are for and
a counter of this project's releases on top of it.

## License

By contributing you agree that your contribution is licensed under GPL-2.0-or-later, the license
of this repository (see the README for the parts that come from other projects).
