// Everyday actions on a monitor other than the primary. mutter and gnome-shell have one "active
// workspace"; with per-monitor workspaces that is the primary monitor's, so code that asks for it
// goes wrong for windows on any other monitor.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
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
const shown = w => w.get_compositor_private()?.visible === true;
const titleOf = w => w?.get_title() ?? 'none';
const focused = () => titleOf(global.display.focus_window);

let failures = 0;
function check(ok, what) {
    print(`${ok ? 'ok ' : 'FAIL'} ${what}`);
    if (!ok)
        failures++;
}

export async function run() {
    const manager = global.workspace_manager;
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const now = () => global.display.get_current_time_roundtrip();
    const shownOn = m => manager.get_active_workspace_for_monitor_index(m);

    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const vkbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const key = (sym, down) => vkbd.notify_keyval(GLib.get_monotonic_time(), sym,
        down ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
    const button = down => vptr.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY,
        down ? Clutter.ButtonState.PRESSED : Clutter.ButtonState.RELEASED);
    const press = async (...syms) => {
        for (const s of syms) {
            key(s, true);
            await sleep(20);
        }
        for (const s of [...syms].reverse()) {
            key(s, false);
            await sleep(20);
        }
        await sleep(300);
    };
    const pointAt = (x, y) => waitFor(() => {
        vptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
        const [px, py] = global.get_pointer();
        return Math.abs(px - x) < 2 && Math.abs(py - y) < 2;
    }, `pointer at ${x},${y}`, 5000);
    const pointOn = m => {
        const g = global.display.get_monitor_geometry(m);
        return pointAt(g.x + g.width - 20, g.y + g.height - 20);
    };
    // Super+PgDn/PgUp on the monitor under the pointer; waits for the switch.
    const switchOn = async (m, sym) => {
        await pointOn(m);
        const before = shownOn(m);
        await press(Clutter.KEY_Super_L, sym);
        await waitFor(() => shownOn(m) !== before, `monitor ${m} to switch`, 5000);
        await sleep(700);
    };
    const place = async (w, m, dx, dy) => {
        await waitFor(() => {
            if (w.get_monitor() !== m)
                w.move_to_monitor(m);
            return w.get_monitor() === m;
        }, `${titleOf(w)} on monitor ${m}`);
        const g = global.display.get_monitor_geometry(m);
        w.move_resize_frame(true, g.x + dx, g.y + dy, 400, 300);
        await waitFor(() => w.get_frame_rect().x === g.x + dx, `${titleOf(w)} in place`, 5000);
        await sleep(200);
    };
    const activate = async w => {
        Main.activateWindow(w, now());
        await waitFor(() => global.display.focus_window === w, `${titleOf(w)} focused`, 5000);
        await sleep(200);
    };
    const procs = [];
    const spawn = (args, env = {}) => {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        for (const [k, v] of Object.entries(env))
            launcher.setenv(k, v, true);
        procs.push(launcher.spawnv(['gjs', '-m', `${HERE}/client.js`, ...args]));
    };

    Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');

    // P on the primary monitor; X and Y side by side on the other one.
    spawn(['P']);
    spawn(['X']);
    spawn(['Y']);
    const [P, X, Y] = [
        await waitFor(() => byTitle('P'), 'window P'),
        await waitFor(() => byTitle('X'), 'window X'),
        await waitFor(() => byTitle('Y'), 'window Y'),
    ];
    await waitFor(() => [P, X, Y].every(shown), 'windows shown');
    await place(P, pri, 50, 80);
    await place(X, sec, 50, 80);
    await place(Y, sec, 600, 80);
    await sleep(500);

    // --- focus -----------------------------------------------------------------------------
    await activate(Y);
    await activate(X);
    await switchOn(sec, Clutter.KEY_Page_Down);
    check(!shown(X), 'switched the other monitor away');
    await switchOn(sec, Clutter.KEY_Page_Up);
    check(focused() === 'X', `and back: the window used last there has the focus (${focused()}, expected X)`);

    await activate(P);
    await activate(Y);
    await activate(X);
    X.minimize();
    await sleep(500);
    check(focused() === 'Y', `minimizing X gives the focus to Y below it, not to the primary monitor (${focused()})`);
    X.unminimize();
    await sleep(300);

    await activate(P);
    X.set_demands_attention();
    check(!X.demands_attention, 'a window in plain view there is not marked as asking for attention');
    X.unset_demands_attention?.();

    P.stick();
    await activate(X);
    await switchOn(sec, Clutter.KEY_Page_Down);
    check(focused() === 'none', `an empty workspace there does not focus a window that is on all workspaces on the primary monitor (${focused()})`);
    await switchOn(sec, Clutter.KEY_Page_Up);
    P.unstick();
    X.stick();
    await sleep(300);
    check(X.get_workspace() === shownOn(sec), 'a window on all workspaces reports the workspace its own monitor shows');
    X.unstick();
    await sleep(300);

    // --- switchers, screenshots, apps ------------------------------------------------------
    await activate(P);
    await activate(X);
    const listOf = Popup => {
        const popup = new Popup();
        const titles = popup._items.map(i => titleOf(i.window ?? i));
        popup.destroy();
        return titles;
    };
    for (const [name, Popup] of [['switch-windows', AltTab.WindowSwitcherPopup], ['cycle-windows', AltTab.WindowCyclerPopup]]) {
        const titles = listOf(Popup);
        check(titles[0] === 'X' && titles[1] === 'P' && titles.includes('Y'),
            `${name} lists the windows on every monitor, last used first (${titles})`);
    }
    await switchOn(sec, Clutter.KEY_Page_Down);
    const away = listOf(AltTab.WindowSwitcherPopup);
    check(away.length === 1 && away[0] === 'P', `and not those of hidden workspaces (${away})`);
    await switchOn(sec, Clutter.KEY_Page_Up);

    await Main.screenshotUI.open(2);
    await sleep(300);
    const offered = Main.screenshotUI._windowSelectors.map(s => s.windows().length);
    check(offered[pri] === 1 && offered[sec] === 2,
        `the screenshot window picker offers the windows of each monitor (${offered[pri]}+${offered[sec]})`);
    Main.screenshotUI.close(true);
    await sleep(500);

    // --- tiling ----------------------------------------------------------------------------
    await activate(X);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Left);
    await activate(Y);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Right);
    await sleep(500);
    check(X.get_tile_match() === Y && Y.get_tile_match() === X,
        `two windows tiled side by side are linked (${titleOf(X.get_tile_match())}/${titleOf(Y.get_tile_match())})`);
    // The same shortcut again ends the tiling.
    await press(Clutter.KEY_Super_L, Clutter.KEY_Right);
    await activate(X);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Left);
    await sleep(300);
    await place(X, sec, 50, 80);
    await place(Y, sec, 600, 80);

    // --- dragging --------------------------------------------------------------------------
    // Hold Super and drag, the pointer 150,150 into the window.
    const grab = async w => {
        await activate(w);
        const f = w.get_frame_rect();
        await pointAt(f.x + 150, f.y + 150);
        key(Clutter.KEY_Super_L, true);
        await sleep(100);
        button(true);
        await sleep(100);
        await pointAt(f.x + 154, f.y + 150);
        await waitFor(() => w.get_frame_rect().x !== f.x, `${titleOf(w)} to be dragged`, 5000);
    };
    const drop = async () => {
        button(false);
        await sleep(50);
        key(Clutter.KEY_Super_L, false);
        await sleep(700);
        if (Main.overview.visible) {
            Main.overview.hide();
            await waitFor(() => !Main.overview.visible, 'overview hidden');
        }
    };
    // With Ctrl held windows stick a little to the edges of others: a few pixels past the left
    // edge of Y, X stops at it.
    await grab(X);
    key(Clutter.KEY_Control_L, true);
    await sleep(100);
    const from = X.get_frame_rect(), edge = Y.get_frame_rect().x;
    const [px, py] = global.get_pointer();
    const gap = edge - (from.x + from.width);
    for (let d = 5; d < gap + 5; d += 5)
        // eslint-disable-next-line no-await-in-loop
        await pointAt(px + d, py);
    await pointAt(px + gap + 5, py);
    await sleep(300);
    const right = X.get_frame_rect().x + X.get_frame_rect().width;
    check(right === edge, `a dragged window sticks to the edge of the one next to it (${right - edge} px off)`);
    key(Clutter.KEY_Control_L, false);
    await drop();
    await place(X, sec, 50, 80);

    const start = shownOn(sec);
    const next = [...Array(manager.n_workspaces).keys()].map(i => manager.get_workspace_by_index(i))
        .find(ws => ws !== start && ws !== shownOn(pri) && ws.n_windows === 0 && ws.index() > start.index());
    await grab(X);
    next.activate(now());
    await sleep(800);
    check(shownOn(sec) === next && X.get_workspace() === next && shown(X),
        'a window dragged while its monitor switches comes along');
    await drop();
    check(shown(X), 'and stays there when dropped');
    start.activate(now());
    await sleep(700);
    X.change_workspace(start);
    await sleep(500);

    // --- windows that belong together ------------------------------------------------------
    // GNOME attaches modal dialogs to their parent; here one has to be on the other monitor.
    new Gio.Settings({schema_id: 'org.gnome.mutter'}).set_boolean('attach-modal-dialogs', false);
    await sleep(300);
    for (const modal of [false, true]) {
        const kind = modal ? 'modal dialog' : 'tool window';
        const parentTitle = modal ? 'M-parent' : 'T-parent', childTitle = modal ? 'M-dialog' : 'T-tool';
        await pointOn(pri);
        spawn([parentTitle, childTitle], {PMW_CLIENT_DIALOG_MODAL: modal ? '1' : '0'});
        const parent = await waitFor(() => byTitle(parentTitle), parentTitle);
        const child = await waitFor(() => byTitle(childTitle), childTitle);
        await waitFor(() => shown(parent) && shown(child), `${kind} shown`);
        const both = () => shown(parent) && shown(child);
        const where = () => `parent on ${parent.get_monitor()} ${shown(parent) ? 'shown' : 'HIDDEN'}, ` +
            `child on ${child.get_monitor()} ${shown(child) ? 'shown' : 'HIDDEN'}`;
        parent.move_to_monitor(pri);
        child.move_to_monitor(pri);
        await waitFor(() => parent.get_monitor() === pri && child.get_monitor() === pri, `${kind} on the primary`);
        await sleep(300);
        child.move_to_monitor(sec);
        await waitFor(() => child.get_monitor() === sec, `${kind} moved`);
        await sleep(700);
        check(both(), `${kind} moved to the other monitor: both windows stay on screen (${where()})`);
        Main.activateWindow(parent, now());
        await sleep(500);
        check(both(), `then the parent is activated: both stay (${where()})`);
        Main.activateWindow(child, now());
        await sleep(500);
        check(both() && focused() === childTitle, `then the ${kind}: both stay, it has the focus (${where()}, ${focused()})`);
        if (!modal) {
            const app = Shell.WindowTracker.get_default().get_window_app(parent);
            const order = app.get_windows().map(titleOf);
            check(order[0] === childTitle, `clicking the app picks its window used last, on the other monitor (${order})`);
        }
        await switchOn(sec, Clutter.KEY_Page_Down);
        check(shown(parent) && !shown(child), `the other monitor switches away: only the ${kind} goes (${where()})`);
        if (modal) {
            Main.activateWindow(parent, now());
            await sleep(700);
            check(both() && focused() === childTitle, `activating the parent brings its ${kind} into view on its own monitor (${where()}, ${focused()})`);
        } else {
            await switchOn(sec, Clutter.KEY_Page_Up);
            check(both(), `and comes back with it (${where()})`);
        }
        procs.at(-1).force_exit();
        await waitFor(() => !byTitle(parentTitle) && !byTitle(childTitle), `${kind} closed`);
        await sleep(300);
        Main.activateWindow(X, now());
        await sleep(700);
    }

    // --- show desktop ----------------------------------------------------------------------
    new Gio.Settings({schema_id: 'org.gnome.desktop.wm.keybindings'}).set_strv('show-desktop', ['<Super>d']);
    await sleep(300);
    const visible = () => [P, X, Y].filter(shown).map(titleOf);
    check(visible().length === 3, `three windows on screen (${visible()})`);
    await pointOn(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_d);
    await sleep(500);
    check(visible().length === 0, `"show desktop" hides the windows of every monitor (left: ${visible()})`);
    await press(Clutter.KEY_Super_L, Clutter.KEY_d);
    await sleep(500);
    check(visible().length === 3, `and brings all of them back (${visible()})`);
    await press(Clutter.KEY_Super_L, Clutter.KEY_d);
    await sleep(500);
    await activate(X);
    await sleep(500);
    check(visible().join() === 'X' && !P.minimized && Y.minimized,
        `activating a window then ends it on that monitor only (${visible()})`);
    await press(Clutter.KEY_Super_L, Clutter.KEY_d);
    await press(Clutter.KEY_Super_L, Clutter.KEY_d);
    await sleep(500);
    check(visible().join() === 'P,X', `twice more: back on both monitors (${visible()})`);

    // --- lock screen -----------------------------------------------------------------------
    const [bar] = Main.secondaryMonitorBars.bars;
    const workArea = () => {
        const r = Main.layoutManager.getWorkAreaForMonitor(sec);
        return `${r.y},${r.height}`;
    };
    const areaBefore = workArea();
    const seen = () => bar.mapped && bar.opacity > 0;
    check(seen(), 'the workspace bar of the other monitor is there');
    Main.sessionMode.pushMode('unlock-dialog');
    await sleep(300);
    check(!seen() && !bar.reactive, 'not on the lock screen');
    check(workArea() === areaBefore, 'which leaves the work area as it was');
    Main.sessionMode.popMode('unlock-dialog');
    await sleep(300);
    check(seen() && bar.reactive, 'and back after unlocking');

    for (const p of procs)
        p.force_exit();
    await sleep(300);
    print(failures ? `PMW_NESTED_CHECK_FAIL (${failures})` : 'PMW_NESTED_CHECK_PASS');
}
