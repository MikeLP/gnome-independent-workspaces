// Per-monitor workspace OWNERSHIP (the default mode): every monitor has its own
// list of workspaces, like macOS Spaces. Runs in a disposable headless shell
// with two virtual monitors (see run-nested-check.sh). Dynamic workspaces on.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WorkspaceOwners from 'resource:///org/gnome/shell/ui/workspaceOwners.js';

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
    const owners = WorkspaceOwners.get();
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const wsOn = m => manager.get_active_workspace_for_monitor_index(m);
    const list = m => owners.listFor(m);
    const local = m => list(m).indexOf(wsOn(m));
    const state = () => `pri ${local(pri)}/${list(pri).length} sec ${local(sec)}/${list(sec).length} n=${manager.n_workspaces}`;
    const settle = () => sleep(500);

    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const vkbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const pointerTo = async m => {
        const g = global.display.get_monitor_geometry(m);
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), g.x + g.width / 2, g.y + g.height / 2);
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
    };
    const popupGone = () => sleep(1500);

    // 1. Mode and startup invariants
    check(Meta.prefs_get_per_monitor_workspaces() && WorkspaceOwners.enabled(), 'per-monitor mode with ownership');
    await settle();
    check(owners.ownerOf(wsOn(pri)) === pri && owners.ownerOf(wsOn(sec)) === sec,
        `startup: each monitor shows a workspace it owns (${state()})`);
    check(list(pri).every(ws => !list(sec).includes(ws)), 'the two lists are disjoint');

    // 2. Windows create workspaces only for their own monitor
    for (const title of ['own-A', 'own-B'])
        Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, title], Gio.SubprocessFlags.NONE);
    const a = await waitFor(() => windowByTitle('own-A'), 'window A');
    const b = await waitFor(() => windowByTitle('own-B'), 'window B');
    // Move only once they are shown: a move before the first map is undone by the initial
    // placement. Repeat until it sticks.
    await waitFor(() => [a, b].every(w => w.get_compositor_private()?.visible), 'A and B shown');
    await waitFor(() => {
        if (a.get_monitor() !== pri)
            a.move_to_monitor(pri);
        if (b.get_monitor() !== sec)
            b.move_to_monitor(sec);
        return a.get_monitor() === pri && b.get_monitor() === sec;
    }, 'windows on their monitors');
    await settle();
    check(owners.ownerOf(a.get_workspace()) === pri && owners.ownerOf(b.get_workspace()) === sec,
        `A sits on a primary-owned workspace, B on a secondary-owned one (${state()})`);
    check(list(pri).length === 2 && list(sec).length === 2,
        `each monitor: its workspace + its own empty trailing one (${state()})`);
    const n0 = manager.n_workspaces;

    // 3. Keys walk only the monitor's own list; no endless workspaces
    await pointerTo(sec);
    for (let i = 0; i < 5; i++)
        await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await popupGone();
    check(local(sec) === list(sec).length - 1 && manager.n_workspaces === n0,
        `5x Super+PgDn on sec: stops at its own last, count unchanged (${state()})`);
    check(!shown(b) && shown(a) && local(pri) === 0, 'B hidden, A untouched on primary');
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await popupGone();
    check(wsOn(sec) === b.get_workspace() && shown(b), `Super+PgUp on sec: back to B (${state()})`);

    // 4. Indicators count the monitor's own workspaces
    const bar = Main.secondaryMonitorBars.bars[0];
    const barAdj = bar.indicators._workspacesAdjustment;
    const panelAdj = Main.panel.statusArea.activities.get_children().find(c => c._workspacesAdjustment)._workspacesAdjustment;
    await settle();
    check(barAdj.upper === list(sec).length && Math.round(barAdj.value) === local(sec),
        `secondary bar: ${barAdj.upper} dots, active ${barAdj.value} (${state()})`);
    check(panelAdj.upper === list(pri).length && Math.round(panelAdj.value) === local(pri),
        `top bar: ${panelAdj.upper} dots, active ${panelAdj.value} (${state()})`);

    // 5. The switcher popup shows the monitor's own dots
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    const popup = Main.wm._workspaceSwitcherPopup;
    const dots = popup?.get_children()[0]?._list?.get_n_children();
    check(dots === list(sec).length, `popup on sec shows ${dots} dots = its own list (${list(sec).length})`);
    await popupGone();

    // 6. Moving a window right on sec gives sec a new workspace, not the primary
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await popupGone();
    Main.activateWindow(b, global.display.get_current_time_roundtrip());
    await sleep(300);
    const priCount = list(pri).length;
    await press(Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_Page_Down);
    await popupGone();
    check(owners.ownerOf(b.get_workspace()) === sec && wsOn(sec) === b.get_workspace() && shown(b),
        `Super+Shift+PgDn: B moved within sec and sec followed (${state()})`);
    // B's old workspace emptied and was dropped, a fresh empty one trails it
    // (stock dynamic-workspace behaviour, applied to sec's own list only).
    check(list(pri).length === priCount && list(sec).length === 2 && local(sec) === 0,
        `sec reshuffled only its own list (B first, empty trailing), primary still ${priCount} (${state()})`);

    // 7. Super+Home / Super+End: first / last of the monitor's own list
    await press(Clutter.KEY_Super_L, Clutter.KEY_Home);
    await popupGone();
    check(local(sec) === 0, `Super+Home on sec: its first workspace (${state()})`);
    await press(Clutter.KEY_Super_L, Clutter.KEY_End);
    await popupGone();
    check(local(sec) === list(sec).length - 1, `Super+End on sec: its last workspace (${state()})`);

    // 8. A window carried to the other monitor joins that monitor's list
    await press(Clutter.KEY_Super_L, Clutter.KEY_Home);
    await popupGone();
    a.move_to_monitor(sec);
    await waitFor(() => a.get_monitor() === sec, 'A on sec');
    await settle();
    check(owners.ownerOf(a.get_workspace()) === sec && wsOn(sec) === a.get_workspace() && shown(a),
        `A carried to sec: on sec's current workspace, visible (${state()})`);
    check(owners.ownerOf(wsOn(pri)) === pri, 'primary still shows its own workspace');

    // 9. Self-healing: force sec onto a primary-owned workspace that the
    //    primary is showing; the next check gives sec its own back.
    manager.activate_workspace_for_monitor_index(wsOn(pri), sec, global.get_current_time());
    owners.reconcile();
    await settle();
    check(owners.ownerOf(wsOn(sec)) === sec && owners.ownerOf(wsOn(pri)) === pri,
        `invariant restored after a cross-monitor activation (${state()})`);

    // 10. Nothing lost: every window is on a workspace owned by its monitor
    const bad = global.get_window_actors().map(x => x.meta_window)
        .filter(w => !w.on_all_workspaces && w.get_workspace() && owners.ownerOf(w.get_workspace()) !== w.get_monitor());
    check(bad.length === 0, `every window on a workspace owned by its monitor (${bad.map(w => w.get_title())})`);

    // 11. Overview: every monitor's strip and thumbnails hold its own list only
    Main.overview.show();
    await waitFor(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview shown');
    await sleep(400);
    const controls = Main.overview._overview._controls;
    const display = controls._workspacesDisplay;
    const ids = wss => JSON.stringify(wss.map(w => w.index()));
    const priStrip = display._workspacesViews[pri]._workspaces.map(w => w.metaWorkspace);
    const secStrip = display._workspacesViews[sec]._workspacesView._workspaces.map(w => w.metaWorkspace);
    check(ids(priStrip) === ids(list(pri)), `overview strip on primary = its list ${ids(priStrip)}`);
    check(ids(secStrip) === ids(list(sec)), `overview strip on sec = its list ${ids(secStrip)}`);
    const priThumbs = controls._thumbnailsBox._thumbnails.map(t => t.metaWorkspace);
    const secThumbs = display._workspacesViews[sec]._thumbnails._thumbnails.map(t => t.metaWorkspace);
    check(ids(priThumbs) === ids(list(pri)) && ids(secThumbs) === ids(list(sec)),
        `thumbnails per monitor: primary ${ids(priThumbs)}, sec ${ids(secThumbs)}`);

    const secBefore = local(sec);
    const priBefore = wsOn(pri);
    const forward = secBefore < list(sec).length - 1;
    await pointerTo(sec);
    vptr.notify_discrete_scroll(GLib.get_monotonic_time(),
        forward ? Clutter.ScrollDirection.DOWN : Clutter.ScrollDirection.UP, Clutter.ScrollSource.WHEEL);
    await sleep(700);
    check(local(sec) === secBefore + (forward ? 1 : -1) && wsOn(pri) === priBefore,
        `overview wheel on sec: moved within its own list ${secBefore} -> ${local(sec)}, primary untouched (${state()})`);
    const secAdj = display._workspacesViews[sec].scrollAdjustment;
    check(Math.round(secAdj.value) === local(sec) && secAdj.upper === list(sec).length,
        `sec overview scroll is in its own list (${secAdj.value}/${secAdj.upper})`);

    await press(Clutter.KEY_Home);
    await sleep(700);
    check(local(sec) === 0 && wsOn(pri) === priBefore, `Home in the overview on sec: its first workspace (${state()})`);
    await press(Clutter.KEY_End);
    await sleep(700);
    check(local(sec) === list(sec).length - 1 && wsOn(pri) === priBefore,
        `End: its last one (${state()})`);

    const beforeHide = state();
    Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    await sleep(500);
    check(state() === beforeHide, `leaving the overview switched nothing (${beforeHide} -> ${state()})`);

    // 12. An app started while the pointer is on sec lands on sec's own workspace
    await pointerTo(sec);
    Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, 'own-C'], Gio.SubprocessFlags.NONE);
    const c = await waitFor(() => windowByTitle('own-C'), 'window C');
    await settle();
    check(owners.ownerOf(c.get_workspace()) === c.get_monitor() && shown(c),
        `new window C: on a workspace of its monitor ${c.get_monitor()}, visible (${state()})`);

    // 13. A modal dialog on sec: focusing its parent (a click, an activation)
    //     redirects focus to the dialog and must keep the pair where it is.
    //     It used to move them to the global (primary's) workspace: the dialog
    //     hid, and focus bounced between dialog and parent until the shell's
    //     stack overflowed (TablePlus "Open database", 2026-11-21).
    await pointerTo(sec);
    Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, 'modal-P', 'modal-D'], Gio.SubprocessFlags.NONE);
    const p = await waitFor(() => windowByTitle('modal-P'), 'parent window');
    const d = await waitFor(() => windowByTitle('modal-D'), 'modal dialog');
    await waitFor(() => d.get_transient_for() === p && shown(d), 'dialog mapped as a transient of the parent');
    check(d.get_window_type() === Meta.WindowType.MODAL_DIALOG, `dialog is a modal dialog (type ${d.get_window_type()})`);
    for (const w of [p, d]) {
        if (w.get_monitor() !== sec)
            w.move_to_monitor(sec);
    }
    await waitFor(() => p.get_monitor() === sec && d.get_monitor() === sec && shown(p) && shown(d),
        'parent and dialog visible on sec');
    await settle();
    const pairWs = wsOn(sec);
    const priWs = wsOn(pri);
    check(p.get_workspace() === pairWs && d.get_workspace() === pairWs && manager.get_active_workspace() !== pairWs,
        `parent and dialog on sec's workspace, not the global one (${state()})`);
    Main.activateWindow(d, global.display.get_current_time_roundtrip());
    await waitFor(() => global.display.focus_window === d, 'dialog focused');

    const pairOk = () => p.get_workspace() === pairWs && d.get_workspace() === pairWs &&
        shown(p) && shown(d) && wsOn(sec) === pairWs && wsOn(pri) === priWs;
    const r = p.get_frame_rect();
    const clickX = r.x + 15, clickY = r.y + r.height - 15;
    const dr = d.get_frame_rect();
    check(!(clickX >= dr.x && clickX < dr.x + dr.width && clickY >= dr.y && clickY < dr.y + dr.height),
        'click point is on the parent, clear of the dialog');
    vptr.notify_absolute_motion(GLib.get_monotonic_time(), clickX, clickY);
    await sleep(200);
    vptr.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    vptr.notify_button(GLib.get_monotonic_time() + 1000, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    await settle();
    check(pairOk(), `click on the parent: the pair stays on sec's workspace, visible, nothing switched (${state()})`);
    check(global.display.focus_window === d, 'click on the parent: focus is on the modal dialog');

    // Activation (Alt+Tab, dash) while focus is on the primary. The helper
    // window is closed before 14, which expects no windows on the primary.
    await pointerTo(pri);
    Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, 'modal-Q'], Gio.SubprocessFlags.NONE);
    const q = await waitFor(() => windowByTitle('modal-Q'), 'helper window on primary');
    if (q.get_monitor() !== pri)
        q.move_to_monitor(pri);
    await waitFor(() => q.get_monitor() === pri && shown(q), 'helper visible on primary');
    Main.activateWindow(q, global.display.get_current_time_roundtrip());
    await waitFor(() => global.display.focus_window === q, 'helper focused on primary');
    Main.activateWindow(p, global.display.get_current_time_roundtrip());
    await settle();
    check(pairOk() && global.display.focus_window === d,
        `activating the parent from the primary: the dialog gets focus, the pair stays (${state()})`);

    p.kill();
    q.kill();
    await waitFor(() => !windowByTitle('modal-P') && !windowByTitle('modal-D') && !windowByTitle('modal-Q'),
        'modal and helper clients gone');
    await settle();

    // 14. Monitor reconfiguration through DisplayConfig, like DisplayPort
    //     monitors dropping out on sleep: make the second monitor primary
    //     (the real setup), drop the other one, bring it back.
    // DisplayConfig is served by this very process: calls must be async, or
    // they block the main loop that has to answer them.
    Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');
    const dc = (method, params, replyType) => Gio.DBus.session.call(
        'org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
        'org.gnome.Mutter.DisplayConfig', method, params,
        replyType ? new GLib.VariantType(replyType) : null, Gio.DBusCallFlags.NONE, -1, null);
    const getState = async () => {
        const [serial, monitors, logical] = (await dc('GetCurrentState', null,
            '(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})')).deepUnpack();
        const currentMode = {};
        for (const [[connector], modes] of monitors) {
            const mode = modes.find(m => m[6]['is-current']?.unpack()) ?? modes[0];
            currentMode[connector] = mode[0];
        }
        return {serial, currentMode, logical};
    };
    const apply = async layout => {
        const st = await getState();
        const configs = layout.map(({x, y, primary, connector}) =>
            [x, y, 1.0, 0, primary, [[connector, st.currentMode[connector], {}]]]);
        await dc('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})',
            [st.serial, 1, configs, {}]), null);
    };
    const allWindowsOk = () => global.get_window_actors().map(x => x.meta_window)
        .filter(w => !w.on_all_workspaces && w.get_workspace() && ['own-C', 'own-A', 'own-B', 'own-L'].includes(w.get_title()))
        // on a workspace of its own monitor, and visible exactly when that
        // monitor shows that workspace
        .every(w => owners.ownerOf(w.get_workspace()) === w.get_monitor() &&
            shown(w) === (wsOn(w.get_monitor()) === w.get_workspace()));
    const detail = () => {
        const n = global.display.get_n_monitors();
        const mons = [...Array(n).keys()].map(m =>
            `m${m}:ws${wsOn(m)?.index()}(own m${wsOn(m) ? owners.ownerOf(wsOn(m)) : '-'})`).join(' ');
        const wins = global.get_window_actors().map(x => x.meta_window)
            .filter(w => ['own-A', 'own-B', 'own-C', 'own-L'].includes(w.get_title()))
            .map(w => `${w.get_title()}@m${w.get_monitor()}:ws${w.get_workspace()?.index()}(own m${owners.ownerOf(w.get_workspace())})${shown(w) ? '' : ' HIDDEN'}`).join(' ');
        return `primary=${global.display.get_primary_monitor()} ${mons} | ${wins}`;
    };
    const monitorsOk = () => {
        const n = global.display.get_n_monitors();
        for (let m = 0; m < n; m++) {
            if (!wsOn(m) || owners.ownerOf(wsOn(m)) !== m)
                return false;
        }
        return true;
    };

    let reconfigured = true;
    const st0 = await getState();
    const layout0 = st0.logical.map(([x, y,,, primary, [[connector]]]) => ({x, y, primary, connector}))
        .sort((p, q) => p.x - q.x);
    try {
        await apply(layout0.map((l, i) => ({...l, primary: i === layout0.length - 1}))); // right one primary
    } catch (e) {
        reconfigured = false;
        print(`skip  monitor reconfiguration not supported here: ${e.message}`);
    }
    if (reconfigured) {
        await waitFor(() => Main.layoutManager.primaryIndex === global.display.get_primary_monitor() &&
            global.display.get_primary_monitor() === layout0.length - 1, 'primary moved to the right monitor');
        await sleep(800);
        check(monitorsOk() && allWindowsOk(), `primary switched to monitor ${global.display.get_primary_monitor()}: rules hold [${detail()}]`);

        // A window on the left (now non-primary) monitor, followed through
        // the unplug: its workspace joins the remaining monitor while it is
        // away, and both come back with the monitor.
        const left = 0, right = layout0.length - 1;
        await pointerTo(left);
        Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, 'own-L'], Gio.SubprocessFlags.NONE);
        const l = await waitFor(() => windowByTitle('own-L'), 'window L');
        if (l.get_monitor() !== left)
            l.move_to_monitor(left);
        await waitFor(() => l.get_monitor() === left && shown(l), 'L visible on the left monitor');
        await settle();
        const lWs = l.get_workspace();
        check(wsOn(left) === lWs && owners.ownerOf(lWs) === left, `L on the left monitor's workspace [${detail()}]`);

        // drop the left monitor: indices shift
        const rightShows = wsOn(right);
        const rightVisible = [a, b, c].filter(w => w.get_monitor() === right && shown(w)).map(w => w.get_title());
        await apply([{...layout0[right], x: 0, y: 0, primary: true}]);
        await waitFor(() => global.display.get_n_monitors() === 1, 'one monitor left');
        await sleep(1000);
        check(wsOn(0) === rightShows && rightVisible.every(t => shown(windowByTitle(t))),
            `left monitor gone: the right one keeps its workspace, [${rightVisible}] stay visible [${detail()}]`);
        check(l.get_workspace() === lWs && owners.ownerOf(lWs) === 0,
            `left monitor gone: L keeps its workspace, which joins the remaining monitor's list [${detail()}]`);
        check(monitorsOk() && allWindowsOk(),
            `left monitor gone: windows evacuated to the remaining monitor, consistent [${detail()}]`);

        // bring it back
        await apply(layout0.map((x, i) => ({...x, primary: i === right})));
        await waitFor(() => global.display.get_n_monitors() === 2, 'two monitors again');
        await sleep(1000);
        check(wsOn(right) === rightShows && rightVisible.every(t => shown(windowByTitle(t))),
            `left monitor back: the right one still on its workspace, [${rightVisible}] visible [${detail()}]`);
        check(l.get_monitor() === left && l.get_workspace() === lWs && wsOn(left) === lWs && shown(l),
            `left monitor back: L back on it, on its workspace, visible [${detail()}]`);
        check(monitorsOk() && allWindowsOk(),
            `left monitor back: each monitor shows its own workspace, windows fine [${detail()}]`);
        for (let m = 0; m < 2; m++)
            check(owners.listFor(m).length >= 1, `monitor ${m} has its own list (${owners.listFor(m).length})`);

        // Drop the right (primary, higher-numbered) monitor. mutter used to
        // move its windows onto the left monitor's current workspace (only
        // for the monitor whose logical monitor object went away), so its
        // workspaces emptied and on return its windows sat hidden on the
        // left monitor's workspace.
        const rWins = [a, b, c].filter(w => w.get_monitor() === right);
        const rWs = new Map(rWins.map(w => [w, w.get_workspace()]));
        await apply([{...layout0[left], x: 0, y: 0, primary: true}]);
        await waitFor(() => global.display.get_n_monitors() === 1, 'only the left monitor');
        await sleep(1000);
        check(rWins.every(w => w.get_workspace() === rWs.get(w)) && wsOn(0) === lWs && shown(l),
            `right monitor gone: its windows keep their workspaces, the left one still shows L [${detail()}]`);
        check(monitorsOk() && allWindowsOk(), `right monitor gone: consistent [${detail()}]`);
        // while it is away, look at its workspace on the remaining monitor
        manager.activate_workspace_for_monitor_index(rightShows, 0, global.get_current_time());
        await settle();
        check(rightVisible.every(t => shown(windowByTitle(t))),
            `remaining monitor switched to the right one's workspace: [${rightVisible}] visible there [${detail()}]`);

        await apply(layout0.map((x, i) => ({...x, primary: i === right})));
        await waitFor(() => global.display.get_n_monitors() === 2, 'two monitors again');
        await sleep(1000);
        check(wsOn(right) === rightShows && rightVisible.every(t => shown(windowByTitle(t))) &&
              rWins.every(w => w.get_monitor() === right && w.get_workspace() === rWs.get(w)),
            `right monitor back: its windows back on it, on their workspaces, [${rightVisible}] visible [${detail()}]`);
        check(wsOn(left) === lWs && shown(l), `left monitor back on its own workspace with L [${detail()}]`);
        check(monitorsOk() && allWindowsOk(), `right monitor back: rules hold [${detail()}]`);

        await apply(layout0); // original layout
        await waitFor(() => global.display.get_primary_monitor() === layout0.findIndex(l => l.primary), 'original layout');
        await sleep(800);
        check(monitorsOk() && allWindowsOk(), `original layout restored, rules hold [${detail()}]`);
    }
    c.kill();
    windowByTitle('own-L')?.kill();

    a.kill();
    b.kill();
    await settle();
    check(list(pri).length >= 1 && list(sec).length >= 1 &&
          owners.ownerOf(wsOn(pri)) === pri && owners.ownerOf(wsOn(sec)) === sec,
        `after closing everything each monitor still has its own workspace (${state()})`);
    print('PMW_NESTED_CHECK_PASS');
}
