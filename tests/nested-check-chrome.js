// Experiment: does a real Chrome window (native Wayland) draw its content again
// after mutter suspends and resumes it, without getting focus? Needs
// /opt/google/chrome/chrome; uses a throwaway profile. Not in the default suites.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const STATES = {1: 'active', 2: 'hidden', 3: 'suspended'};
const SUSPEND_WAIT_MS = 4500;
const OUT = GLib.getenv('PMW_DIAG_DIR');
const TMP = GLib.path_get_dirname(OUT);
const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);

const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    r();
    return GLib.SOURCE_REMOVE;
}));

async function waitFor(fn, what, ms = 20000) {
    for (let t = 0; t < ms; t += 100) {
        const v = fn();
        if (v)
            return v;
        await sleep(100);
    }
    throw new Error(`FAIL: timed out waiting for ${what}`);
}

const byTitle = prefix => global.display.list_all_windows().find(w => w.get_title()?.startsWith(prefix));

export async function run() {
    const manager = global.workspace_manager;
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const wsOn = m => manager.get_active_workspace_for_monitor_index(m);
    const now = () => global.display.get_current_time_roundtrip();
    GLib.mkdir_with_parents(OUT, 0o700);

    if (Main.overview.visible) {
        Main.overview.hide();
        await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    }

    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const vkbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const pointerTo = async m => {
        const g = global.display.get_monitor_geometry(m);
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), g.x + g.width - 20, g.y + g.height - 20);
            return global.display.get_current_monitor() === m;
        }, `pointer on monitor ${m}`, 5000);
    };
    const press = async (...keys) => {
        const t = GLib.get_monotonic_time();
        for (const k of keys)
            vkbd.notify_keyval(t, k, Clutter.KeyState.PRESSED);
        for (const k of [...keys].reverse())
            vkbd.notify_keyval(t + 2000, k, Clutter.KeyState.RELEASED);
        await sleep(250);
        if (Main.overview.visible) {
            Main.overview.hide();
            await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
        }
    };

    const chromeArgs = [
        '/opt/google/chrome/chrome', '--ozone-platform=wayland', `--user-data-dir=${TMP}/chrome`,
        '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
        '--disable-component-update', '--disable-sync', '--password-store=basic',
        '--disable-crash-reporter', '--disable-breakpad',
    ];
    const page = (title, color) =>
        `data:text/html,<title>${title}</title><body style="background:${color};margin:0"><h1>${title}</h1>`;
    const procs = [];
    procs.push(Gio.Subprocess.new([...chromeArgs, '--new-window', page('CHROME-ONE', '%23c33')], Gio.SubprocessFlags.NONE));
    const c1 = await waitFor(() => byTitle('CHROME-ONE'), 'chrome window one');
    procs.push(Gio.Subprocess.new([...chromeArgs, '--new-window', page('CHROME-TWO', '%2333c')], Gio.SubprocessFlags.NONE));
    const c2 = await waitFor(() => byTitle('CHROME-TWO'), 'chrome window two');
    procs.push(Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, 'gtk-cover'], Gio.SubprocessFlags.NONE));
    const cover = await waitFor(() => byTitle('gtk-cover'), 'gtk window');
    await waitFor(() => [c1, c2, cover].every(w => w.get_compositor_private()?.visible), 'windows shown');

    const place = (w, m, dx, dy) => {
        w.move_to_monitor(m);
        const g = global.display.get_monitor_geometry(m);
        w.move_resize_frame(true, g.x + dx, g.y + dy, 700, 450);
    };
    place(c1, pri, 40, 40);
    place(cover, pri, 500, 200);
    place(c2, sec, 40, 40);
    Main.activateWindow(cover, now());
    await sleep(3000);

    let n = 0;
    const results = [];
    const probe = async (w, label) => {
        const entry = {id: `${++n}-${w.get_title().slice(0, 10)}`, flags: [], hidden: false, minimized: false};
        await Main.pmwDiag._capture(w.get_compositor_private(), entry, OUT);
        const m = w.get_monitor();
        const line = `${label}: ${w.get_title()} painted=${entry.content?.painted} meanAlpha=${entry.content?.meanAlpha} ` +
            `suspend=${STATES[w.suspend_state]} focus=${w.has_focus()} ws=${w.get_workspace()?.index()} monWs=${wsOn(m)?.index()} ` +
            `img=${entry.clientImage}`;
        print(`PROBE ${line}`);
        results.push({label, w, painted: entry.content?.painted ?? 0});
        return entry.content?.painted ?? 0;
    };

    await probe(c1, '0 start');
    await probe(c2, '0 start');

    // A. Secondary switches away long enough for Chrome-two to be suspended, then back.
    //    Focus stays on the GTK window on the primary.
    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(SUSPEND_WAIT_MS);
    print(`INFO  A away: two suspend=${STATES[c2.suspend_state]}`);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await sleep(1500);
    await probe(c2, 'A back on secondary, unfocused, +1.5s');
    await sleep(3000);
    await probe(c2, 'A back on secondary, unfocused, +4.5s');

    // B. Chrome-one fully covered by a maximized window, then uncovered, unfocused.
    Main.activateWindow(cover, now());
    cover.maximize();
    await sleep(SUSPEND_WAIT_MS);
    print(`INFO  B covered: one suspend=${STATES[c1.suspend_state]}`);
    cover.unmaximize();
    await sleep(1500);
    await probe(c1, 'B uncovered, unfocused, +1.5s');

    // C. Primary switches away and back while focus is on the secondary.
    Main.activateWindow(c2, now());
    await pointerTo(pri);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(SUSPEND_WAIT_MS);
    print(`INFO  C away: one suspend=${STATES[c1.suspend_state]}`);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await sleep(1500);
    await probe(c1, 'C primary back, unfocused, +1.5s');

    // D. Overview: windows shown as clones, then back.
    Main.overview.show();
    await waitFor(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview shown');
    await sleep(SUSPEND_WAIT_MS);
    Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    await sleep(1500);
    await probe(c1, 'D after overview');
    await probe(c2, 'D after overview');

    // E. Focus it: does that bring content back?
    for (const r of results.filter(x => x.painted < 0.5)) {
        Main.activateWindow(r.w, now());
        await sleep(1500);
        await probe(r.w, `E after focusing (was blank at "${r.label}")`);
    }

    for (const p of procs)
        p.force_exit();
    print(`RESULT_DIR ${OUT}`);
    print('PMW_NESTED_CHECK_PASS');
}
