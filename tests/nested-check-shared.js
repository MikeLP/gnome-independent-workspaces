// Runs inside a disposable headless GNOME Shell with two virtual monitors
// (see run-nested-check.sh), via the hidden --automation-script option.
// It never touches the real session: own D-Bus bus, own dconf database.
// Dynamic workspaces are on (GNOME default), as in the real session.
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const PREFIX = GLib.getenv('PMW_PREFIX');
const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);

function check(condition, message) {
    if (!condition)
        throw new Error(`FAIL: ${message}`);
    print(`ok    ${message}`);
}

const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    r();
    return GLib.SOURCE_REMOVE;
}));

async function waitFor(fn, what, ms = 10000) {
    for (let t = 0; t < ms; t += 100) {
        const v = fn();
        if (v)
            return v;
        await sleep(100);
    }
    throw new Error(`FAIL: timed out waiting for ${what}`);
}

const windowByTitle = title => global.display.list_all_windows().find(w => w.get_title() === title);
const shown = w => w.get_compositor_private()?.visible === true;

export async function run() {
    St.Settings.get().inhibit_animations();
    const manager = global.workspace_manager;
    const now = () => global.get_current_time();
    const wsOn = m => manager.get_active_workspace_for_monitor_index(m);
    const idx = ws => (ws ? ws.index() : null);
    const state = () => `m0=${idx(wsOn(0))} m1=${idx(wsOn(1))} n=${manager.n_workspaces}`;
    const trailing = () => manager.get_workspace_by_index(manager.n_workspaces - 1);
    const activate = async (ws, m) => {
        manager.activate_workspace_for_monitor_index(ws, m, now());
        await sleep(400); // let the shell's dynamic-workspace tracker run
    };

    // 1. The process really runs the patched libraries, not the system ones.
    const [, maps] = GLib.file_get_contents('/proc/self/maps');
    const libs = [...new Set(new TextDecoder().decode(maps).split('\n')
        .filter(l => /libmutter-\d+\.so|libshell-\d+\.so|libst-\d+\.so|libmutter-clutter-\d+/.test(l))
        .map(l => l.trim().split(/\s+/).at(-1)))];
    check(libs.length >= 4 && libs.every(p => p.startsWith(PREFIX)), `${libs.length} core libraries loaded from ${PREFIX}`);
    check(Meta.prefs_get_per_monitor_workspaces() === true, 'per-monitor mode on (MUTTER_PER_MONITOR_WORKSPACES=1)');
    check(Meta.prefs_get_workspaces_only_on_primary() === false, 'workspaces-only-on-primary forced off');
    check(global.display.get_n_monitors() === 2, 'two virtual monitors');

    // 2. Real windows, A on monitor 0 and B on monitor 1, both on workspace 0.
    for (const title of ['pmw-A', 'pmw-B'])
        Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, title], Gio.SubprocessFlags.NONE);
    const a = await waitFor(() => windowByTitle('pmw-A'), 'window A');
    const b = await waitFor(() => windowByTitle('pmw-B'), 'window B');
    const ws0 = manager.get_workspace_by_index(0);
    await activate(ws0, 0);
    await activate(ws0, 1);
    a.change_workspace(ws0);
    b.change_workspace(ws0);
    a.move_to_monitor(0);
    b.move_to_monitor(1);
    await waitFor(() => a.get_monitor() === 0 && b.get_monitor() === 1, 'windows on their monitors');
    await waitFor(() => shown(a) && shown(b), 'both windows shown');
    check(true, `start: A on m0, B on m1, both visible (${state()})`);

    // 3. The point of the whole thing.
    const t1 = trailing();
    await activate(t1, 0);
    check(wsOn(0) === t1 && wsOn(1) === ws0, `m0 -> empty trailing ws, m1 stays (${state()})`);
    check(!shown(a), 'A hidden: monitor 0 left its workspace');
    check(shown(b), 'B STILL visible: monitor 1 did not switch');

    // Put A on monitor 0's new workspace (like Super+Shift+PgDn): t1 is no longer
    // empty, so the tracker appends a fresh trailing workspace.
    a.change_workspace(t1);
    await sleep(400);
    check(shown(a) && wsOn(0) === t1, `A moved to m0's workspace and visible (${state()})`);
    const t2 = trailing();
    check(t2 !== t1, `tracker appended a new trailing workspace (${state()})`);

    await activate(t2, 1);
    check(wsOn(1) === t2 && wsOn(0) === t1, `m1 -> new trailing ws, m0 untouched (${state()})`);
    check(shown(a) && !shown(b), 'A still visible on m0, B hidden with m1');

    await activate(ws0, 0);
    check(wsOn(0) === ws0 && wsOn(1) === t2, `m0 -> ws0, m1 untouched (${state()})`);
    check(!shown(a) && !shown(b), 'A hidden (on t1), B hidden (m1 shows t2)');
    check(t1.index() >= 0, 't1 kept: it still has window A');

    // 4. Keyboard-style switch (Workspace.activate) acts on the monitor under the pointer.
    const seat = global.stage.context.get_backend().get_default_seat();
    const g1 = global.display.get_monitor_geometry(1);
    // A virtual pointer produces real motion events; a bare warp is not always
    // registered as the current monitor in headless mode.
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    await waitFor(() => {
        vptr.notify_absolute_motion(GLib.get_monotonic_time(), g1.x + g1.width / 2, g1.y + g1.height / 2);
        return global.display.get_current_monitor() === 1;
    }, 'mutter sees the pointer on monitor 1', 5000);
    ws0.activate(now());
    await sleep(400);
    check(wsOn(1) === ws0 && wsOn(0) === ws0, `Workspace.activate with pointer on m1 switched only m1 (${state()})`);
    check(shown(b) && !shown(a), 'B visible again on m1; A stays hidden on t1');

    // 5. Closing the last window of the workspace a secondary monitor shows keeps that workspace.
    const t3 = trailing();
    await activate(t3, 1);
    b.change_workspace(t3);
    await sleep(400);
    check(wsOn(1) === t3 && shown(b), `B moved with m1 to its own workspace (${state()})`);
    b.kill();
    await sleep(1600); // > LAST_WINDOW_GRACE_TIME
    check(wsOn(1) === t3 && t3.index() >= 0, `m1 kept its now-empty workspace after B closed (${state()})`);

    // 6. A removed workspace cannot be activated (stale handle from JS).
    await activate(ws0, 1);
    await sleep(400);
    const dead = t3.index() < 0 ? t3 : null;
    if (dead) {
        const before = wsOn(0);
        manager.activate_workspace_for_monitor_index(dead, 0, now());
        check(wsOn(0) === before && idx(wsOn(0)) >= 0, `activating a removed workspace is refused (${state()})`);
    } else {
        check(true, `t3 still alive at index ${t3.index()} (nothing removed to test) (${state()})`);
    }
    check([0, 1].every(m => idx(wsOn(m)) >= 0 && idx(wsOn(m)) < manager.n_workspaces),
        `every monitor on a live workspace (${state()})`);

    // 7. Activating a window (Alt+Tab, dock, notification -> Main.activateWindow)
    //    switches only the monitor that holds it.
    const focused = w => global.display.focus_window === w;
    await activate(ws0, 0);
    await activate(ws0, 1);
    check(a.get_workspace() === t1 && !shown(a), `A sits on t1 (hidden), both monitors on ws0 (${state()})`);
    Main.activateWindow(a, global.display.get_current_time_roundtrip()); // real event time, as from Alt+Tab or a click
    await sleep(500);
    check(wsOn(0) === t1 && wsOn(1) === ws0, `activateWindow(A): only m0 switched to A's workspace (${state()})`);
    check(shown(a) && focused(a), 'A visible and focused');

    // Secondary monitor, the trickier path: C is on ws0, which IS the global
    // (primary) active workspace after the next step, but m1 shows something else.
    Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, 'pmw-C'], Gio.SubprocessFlags.NONE);
    const c = await waitFor(() => windowByTitle('pmw-C'), 'window C');
    c.move_to_monitor(1);
    await waitFor(() => c.get_monitor() === 1, 'C on monitor 1');
    await sleep(300);
    check(c.get_workspace() === wsOn(1) && shown(c), `C moved to m1 adopted m1's workspace and is visible (${state()})`);
    await activate(ws0, 0);
    const tc = trailing();
    await activate(tc, 1);
    check(c.get_workspace() === ws0 && !shown(c) && wsOn(0) === ws0 && wsOn(1) === tc,
        `C on ws0 hidden: m0 shows ws0 (global), m1 shows another (${state()})`);
    Main.activateWindow(c, global.display.get_current_time_roundtrip()); // real event time, as from Alt+Tab or a click
    await sleep(500);
    check(wsOn(1) === ws0 && wsOn(0) === ws0, `activateWindow(C): m1 switched back to C's workspace (${state()})`);
    check(shown(c) && focused(c), 'C visible and focused');

    // 8. Carrying a window to a monitor that shows another workspace: it follows.
    Main.activateWindow(a, global.display.get_current_time_roundtrip()); // real event time, as from Alt+Tab or a click // m0 -> t1 again, A visible on m0
    await sleep(500);
    check(wsOn(0) === t1 && shown(a), `A visible on m0 at t1 (${state()})`);
    a.move_to_monitor(1);
    await waitFor(() => a.get_monitor() === 1, 'A on monitor 1');
    await sleep(300);
    check(a.get_workspace() === wsOn(1) && shown(a), `A carried to m1 took m1's workspace and stayed visible (${state()})`);
    check(wsOn(0) === t1, 'm0 did not move');

    // ...but an explicit target workspace (overview drop) wins over that rule.
    Main.moveWindowToMonitorAndWorkspace(a, 0, ws0.index());
    await waitFor(() => a.get_monitor() === 0, 'A back on monitor 0');
    await sleep(400);
    check(a.get_workspace() === ws0, `explicit move to (m0, ws0) kept ws0 (${state()})`);
    check(!shown(a) && wsOn(0) === t1, 'A hidden: m0 still shows t1');

    // 9. Real keypresses (the user's actual bug: Super+PgDn on the second
    //    monitor kept creating workspaces).
    const vkbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const press = async (...keys) => {
        const t = GLib.get_monotonic_time();
        for (const k of keys)
            vkbd.notify_keyval(t, k, Clutter.KeyState.PRESSED);
        for (const k of [...keys].reverse())
            vkbd.notify_keyval(t + 2000, k, Clutter.KeyState.RELEASED);
        await sleep(250);
    };
    const pointerTo = async m => {
        const g = global.display.get_monitor_geometry(m);
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), g.x + g.width / 2, g.y + g.height / 2);
            return global.display.get_current_monitor() === m;
        }, `pointer on monitor ${m}`, 5000);
    };
    const popupGone = () => sleep(1500); // switcher popup pauses the dynamic-workspace tracker

    await activate(ws0, 0);
    await activate(ws0, 1);
    await popupGone();
    const n0 = manager.n_workspaces;
    await pointerTo(1);
    for (let i = 0; i < 6; i++)
        await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await popupGone();
    check(manager.n_workspaces <= n0 + 1, `6x Super+PgDn on m1: workspaces bounded, ${n0} -> ${manager.n_workspaces} (${state()})`);
    check(wsOn(0) === ws0, 'm0 did not move');
    check(idx(wsOn(1)) === manager.n_workspaces - 1, `m1 went to the last workspace (${state()})`);

    for (let i = 0; i < 6; i++)
        await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await popupGone();
    check(wsOn(1) === ws0 && wsOn(0) === ws0, `6x Super+PgUp on m1: back to ws0 even though m0 shows it (${state()})`);

    await pointerTo(0);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await popupGone();
    check(idx(wsOn(0)) === 1 && wsOn(1) === ws0, `Super+PgDn with pointer on m0 moves only m0 (${state()})`);

    // Super+Shift+PgDn moves the focused window on m1 one step right on m1.
    await activate(ws0, 1);
    Main.activateWindow(c, global.display.get_current_time_roundtrip());
    await sleep(400);
    await pointerTo(1);
    const m0Before = wsOn(0);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_Page_Down);
    await popupGone();
    check(idx(c.get_workspace()) === 1 && wsOn(1) === c.get_workspace() && shown(c),
        `Super+Shift+PgDn: C moved to m1's next workspace and m1 followed (${state()})`);
    check(wsOn(0) === m0Before, 'm0 untouched by moving C');
    check(manager.n_workspaces <= 4, `workspace count still sane (${state()})`);

    // 10. Indicators and the overview are per monitor.
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const bars = Main.secondaryMonitorBars?.bars ?? [];
    check(bars.length === 1 && bars[0].monitorIndex === sec, `one indicator bar, on the non-primary monitor ${sec}`);
    const bar = bars[0];
    const barAdj = bar.indicators._workspacesAdjustment;
    const panelInd = Main.panel.statusArea.activities.get_children().find(ch => ch._workspacesAdjustment);
    const panelAdj = panelInd._workspacesAdjustment;
    const secGeo = global.display.get_monitor_geometry(sec);
    const secWork = Main.layoutManager.getWorkAreaForMonitor(sec);
    check(secWork.y >= secGeo.y + bar.height && bar.height > 0,
        `bar reserves its height on monitor ${sec} (work area y=${secWork.y}, bar h=${bar.height})`);

    await activate(ws0, pri);
    const last = manager.get_workspace_by_index(manager.n_workspaces - 1);
    await activate(last, sec);
    await sleep(400);
    check(Math.round(barAdj.value) === idx(wsOn(sec)) && Math.round(panelAdj.value) === idx(wsOn(pri)),
        `bar dots = monitor ${sec} (${barAdj.value}), panel dots = primary (${panelAdj.value}) (${state()})`);

    const vscroll = async (m, dir) => {
        await pointerTo(m);
        vptr.notify_discrete_scroll(GLib.get_monotonic_time(), dir, Clutter.ScrollSource.WHEEL);
        await sleep(600);
    };

    // overview
    Main.overview.show();
    await waitFor(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview shown');
    await sleep(300);
    const display = Main.overview._overview._controls._workspacesDisplay;
    const secView = display._workspacesViews[sec];
    check(Math.round(secView.scrollAdjustment.value) === idx(wsOn(sec)) &&
          Math.round(display._scrollAdjustment.value) === idx(wsOn(pri)),
        `overview: monitor ${sec} view at its ws ${secView.scrollAdjustment.value}, primary at ${display._scrollAdjustment.value} (${state()})`);

    const priBefore = wsOn(pri);
    await vscroll(sec, Clutter.ScrollDirection.UP);
    check(wsOn(pri) === priBefore && idx(wsOn(sec)) === manager.n_workspaces - 2,
        `overview: wheel on monitor ${sec} switched only it (${state()})`);
    check(Math.round(secView.scrollAdjustment.value) === idx(wsOn(sec)) &&
          Math.round(display._scrollAdjustment.value) === idx(wsOn(pri)),
        'overview views followed their own monitors');

    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(600);
    check(wsOn(pri) === priBefore && idx(wsOn(sec)) === manager.n_workspaces - 1,
        `overview: Super+PgDn with pointer on monitor ${sec} switched only it (${state()})`);

    const beforeHide = state();
    Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    await sleep(500);
    check(state() === beforeHide, `leaving the overview switched nothing (${beforeHide} -> ${state()})`);

    // scroll on the secondary bar switches that monitor
    const barY = secGeo.y + Math.floor(bar.height / 2);
    await waitFor(() => {
        vptr.notify_absolute_motion(GLib.get_monotonic_time(), secGeo.x + secGeo.width / 2, barY);
        return global.display.get_current_monitor() === sec;
    }, 'pointer over the bar', 5000);
    vptr.notify_discrete_scroll(GLib.get_monotonic_time(), Clutter.ScrollDirection.UP, Clutter.ScrollSource.WHEEL);
    await sleep(600);
    check(wsOn(pri) === priBefore && idx(wsOn(sec)) === manager.n_workspaces - 2,
        `wheel over the bar switched monitor ${sec} only (${state()})`);
    check(Math.round(barAdj.value) === idx(wsOn(sec)), `bar dots followed (${barAdj.value})`);

    // 11. The Super+PgUp/PgDn popup (dots at the bottom) appears only on the
    //     monitor that switched.
    const popupMonitors = () => {
        const popup = Main.wm._workspaceSwitcherPopup;
        if (!popup)
            return null;
        return popup.get_children().map(ch => ch.get_constraints()[0]?.index);
    };
    await popupGone();
    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    check(JSON.stringify(popupMonitors()) === JSON.stringify([sec]),
        `switch on monitor ${sec}: popup only there ${JSON.stringify(popupMonitors())}`);
    await pointerTo(pri);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    check(JSON.stringify(popupMonitors()) === JSON.stringify([pri]),
        `then on monitor ${pri} right away: popup moved there ${JSON.stringify(popupMonitors())}`);
    await popupGone();

    a.kill();
    c.kill();
    print('PMW_NESTED_CHECK_PASS');
}
