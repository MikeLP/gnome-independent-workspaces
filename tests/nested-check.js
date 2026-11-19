// Runs inside a disposable headless GNOME Shell with two virtual monitors
// (see run-nested-check.sh), via the hidden --automation-script option.
// It never touches the real session: own D-Bus bus, own dconf database.
// Dynamic workspaces are on (GNOME default), as in the real session.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import St from 'gi://St';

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
        .filter(l => /libmutter-51\.so|libshell-51\.so|libst-51\.so|libmutter-clutter-51/.test(l))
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
    seat.warp_pointer(g1.x + g1.width / 2, g1.y + g1.height / 2);
    await sleep(200);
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

    a.kill();
    print('PMW_NESTED_CHECK_PASS');
}
