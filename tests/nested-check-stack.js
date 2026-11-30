// Stacking across monitors: a focused window carried to the other monitor must
// land on top of that monitor's windows. Stock mutter raises a window only above
// the windows of its own workspace; with per-monitor workspaces the other
// monitor's windows (another workspace) stayed above it in the shared stack.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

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

const byTitle = t => global.display.list_all_windows().find(w => w.get_title() === t);

let failures = 0;
function check(ok, what) {
    print(`${ok ? 'ok ' : 'FAIL'} ${what}`);
    if (!ok)
        failures++;
}

export async function run() {
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const manager = global.workspace_manager;
    const now = () => global.display.get_current_time_roundtrip();

    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const clickAt = async (x, y) => {
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
            const [px, py] = global.get_pointer();
            return px === x && py === y;
        }, `pointer at ${x},${y}`, 5000);
        await sleep(150);
        const t = GLib.get_monotonic_time();
        vptr.notify_button(t, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        vptr.notify_button(t + 20000, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await sleep(300);
    };
    const settle = async () => {
        if (Main.overview.visible)
            Main.overview.hide();
        await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress &&
            !global.stage.get_grab_actor(), 'overview hidden, no grab');
        await sleep(300);
    };
    const place = (w, m, dx, dy) => {
        w.move_to_monitor(m);
        const g = global.display.get_monitor_geometry(m);
        w.move_resize_frame(true, g.x + dx, g.y + dy, 400, 300);
    };
    // Window actors bottom to top, as drawn.
    const order = () => global.get_window_actors().map(a => a.meta_window.get_title());
    const isAbove = (a, b) => order().indexOf(a.get_title()) > order().indexOf(b.get_title());

    const procs = [];
    for (const t of ['stack-mover', 'stack-there-1', 'stack-there-2'])
        procs.push(Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, t], Gio.SubprocessFlags.NONE));
    const mover = await waitFor(() => byTitle('stack-mover'), 'mover');
    const there1 = await waitFor(() => byTitle('stack-there-1'), 'there-1');
    const there2 = await waitFor(() => byTitle('stack-there-2'), 'there-2');
    await waitFor(() => [mover, there1, there2].every(w => w.get_compositor_private()?.visible), 'windows shown');

    // Separate workspaces per monitor, so the two monitors show different ones.
    place(mover, pri, 80, 80);
    place(there1, sec, 80, 80);
    place(there2, sec, 160, 120);
    await sleep(800);
    await settle();
    const wsP = manager.get_active_workspace_for_monitor_index(pri);
    const wsS = manager.get_active_workspace_for_monitor_index(sec);
    print(`INFO  workspaces: primary ${wsP?.index()} secondary ${wsS?.index()}; ` +
        `mover ws ${mover.get_workspace()?.index()} there ws ${there1.get_workspace()?.index()}`);
    check(wsP !== wsS, 'the monitors show different workspaces');

    // 1. The other monitor's windows were raised last; then a real click focuses
    //    and raises the mover on its own monitor (what a drag starts with); then
    //    it is carried over.
    const clickWindow = async (w, fx, fy) => {
        const f = w.get_frame_rect();
        await clickAt(f.x + Math.round(f.width * fx), f.y + Math.round(f.height * fy));
    };
    // No programmatic focus before the click: a roundtrip timestamp is newer than
    // the virtual pointer's event times, and mutter would refuse the click's focus.
    there1.raise();
    there2.raise();
    await sleep(300);
    check(isAbove(there2, mover) && isAbove(there1, mover),
        'setup: the other monitor\'s windows are above the mover');
    // A single virtual click right after the pointer arrives sometimes does not
    // focus (no "pmw-click" line, so it is delivered): click until it takes.
    for (let i = 0; i < 3 && global.display.focus_window !== mover; i++)
        // eslint-disable-next-line no-await-in-loop
        await clickWindow(mover, 0.5, 0.5);
    check(global.display.focus_window === mover, 'a click focuses the mover');
    mover.move_to_monitor(sec);
    await sleep(500);
    print(`INFO  order after a click and a move: ${order().join(' < ')}`);
    check(mover.get_monitor() === sec && mover.get_workspace() === wsS,
        'the mover is on the other monitor and its workspace');
    check(isAbove(mover, there1) && isAbove(mover, there2),
        'clicked, then carried over: on top of that monitor\'s windows');

    // 2. Focus without a raise, then carried over (keyboard move of the focus window).
    mover.move_to_monitor(pri);
    await sleep(500);
    Main.activateWindow(there2, now());
    await sleep(300);
    mover.focus(now());
    await sleep(300);
    check(global.display.focus_window === mover && isAbove(there2, mover),
        'setup: mover focused but below there-2');
    mover.move_to_monitor(sec);
    await sleep(500);
    print(`INFO  order after focus without raise and a move: ${order().join(' < ')}`);
    check(isAbove(mover, there1) && isAbove(mover, there2),
        'focused, carried over without a click: on top of that monitor\'s windows');

    // 3. A window that is not focused keeps its place when moved (no stray raise).
    Main.activateWindow(there1, now());
    await sleep(300);
    mover.move_to_monitor(pri);
    await sleep(500);
    check(global.display.focus_window === there1, 'moving an unfocused window does not steal focus');

    for (const p of procs)
        p.force_exit();
    if (failures) {
        print(`FAIL: ${failures} problem(s)`);
        return;
    }
    print('PMW_NESTED_CHECK_PASS');
}
