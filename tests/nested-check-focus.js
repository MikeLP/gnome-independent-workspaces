// Focused look ("appears-focused", xdg_toplevel "activated") with per-monitor workspaces.
// Stock mutter decides it by comparing a window's workspace with the global active
// workspace, which here is the primary monitor's. On the other monitor that made the
// focused window "not activated" and an unfocused one below it "activated" (seen live
// with VS Code over Chrome on the secondary monitor: VS Code looked frozen).
// Invariant checked after every step: on a workspace that a monitor shows, a window
// looks focused exactly when it has the focus, in mutter and as the client sees it.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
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
    St.Settings.get().inhibit_animations();
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const manager = global.workspace_manager;
    const nMonitors = global.display.get_n_monitors();
    const wsOn = m => manager.get_active_workspace_for_monitor_index(m);
    const shown = ws => [...Array(nMonitors).keys()].some(m => wsOn(m) === ws);

    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const vkbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const pointerAt = async (x, y) => {
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
            const [px, py] = global.get_pointer();
            return px === x && py === y;
        }, `pointer at ${x},${y}`, 5000);
        await sleep(150);
    };
    const clickAt = async (x, y) => {
        await pointerAt(x, y);
        const t = GLib.get_monotonic_time();
        vptr.notify_button(t, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        vptr.notify_button(t + 20000, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await sleep(300);
    };
    const press = async (...keys) => {
        const t = GLib.get_monotonic_time();
        for (const k of keys)
            vkbd.notify_keyval(t, k, Clutter.KeyState.PRESSED);
        for (const k of [...keys].reverse())
            vkbd.notify_keyval(t + 2000, k, Clutter.KeyState.RELEASED);
        await sleep(800);
    };

    if (Main.overview.visible)
        Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress &&
        !global.stage.get_grab_actor(), 'overview hidden, no grab');

    // Each client logs the toplevel states it receives ("active=1" = activated).
    const logDir = GLib.path_get_dirname(GLib.getenv('PMW_DIAG_DIR'));
    const titles = ['S1', 'S2', 'P1'];
    const procs = [];
    const logOf = {};
    for (const t of titles) {
        logOf[t] = `${logDir}/focus-${t}-states.log`;
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        launcher.setenv('PMW_CLIENT_STATE_LOG', logOf[t], true);
        procs.push(launcher.spawnv(['gjs', '-m', `${HERE}/client.js`, `focus-${t}`]));
    }
    const win = {};
    for (const t of titles)
        win[t] = await waitFor(() => byTitle(`focus-${t}`), `window ${t}`);
    await waitFor(() => titles.every(t => win[t].get_compositor_private()?.visible), 'windows shown');
    const clientActive = t => {
        if (!GLib.file_test(logOf[t], GLib.FileTest.EXISTS))
            return null;
        const lines = new TextDecoder().decode(GLib.file_get_contents(logOf[t])[1]).trim().split('\n');
        const m = lines.at(-1).match(/active=(\d)/);
        return m ? m[1] === '1' : null;
    };

    // Two overlapping windows on the secondary monitor (VS Code over Chrome), one on
    // the primary. In per-monitor mode the monitors show different workspaces.
    const place = (w, m, dx, dy) => {
        w.move_to_monitor(m);
        const g = global.display.get_monitor_geometry(m);
        w.move_resize_frame(true, g.x + dx, g.y + dy, 400, 300);
    };
    place(win.S1, sec, 80, 80);
    place(win.S2, sec, 200, 160);
    place(win.P1, pri, 120, 120);
    await sleep(800);
    print(`INFO  workspaces: primary ${wsOn(pri)?.index()} secondary ${wsOn(sec)?.index()} ` +
        `global ${manager.get_active_workspace()?.index()}`);
    check(wsOn(pri) !== wsOn(sec), 'the monitors show different workspaces');
    check(manager.get_active_workspace() === wsOn(pri), 'the global workspace is the primary\'s');

    const audit = async label => {
        const focus = global.display.focus_window;
        // mutter's own state, right away
        const bad = titles.filter(t => {
            const w = win[t];
            return shown(w.get_workspace()) && w.appears_focused !== w.has_focus();
        });
        check(bad.length === 0, `${label}: focus ${focus?.get_title() ?? 'none'}; ` +
            (bad.length ? `appears-focused wrong for ${bad.map(t => `${t}(${win[t].appears_focused})`).join(', ')}`
                : 'appears-focused matches the focus on shown workspaces'));
        // what the clients were told (Wayland roundtrip: give them a moment)
        const want = t => win[t].has_focus();
        const visible = titles.filter(t => shown(win[t].get_workspace()));
        let ok = true;
        try {
            await waitFor(() => visible.every(t => clientActive(t) === want(t)), 'clients', 3000);
        } catch {
            ok = false;
        }
        check(ok, `${label}: clients see activated = ${visible.map(t => `${t}:${clientActive(t) ? 1 : 0}`).join(' ')}` +
            ` (want ${visible.map(t => `${t}:${want(t) ? 1 : 0}`).join(' ')})`);
    };
    // Real clicks only before the keyboard steps: a roundtrip timestamp would be newer
    // than the virtual devices' event times, and mutter would refuse later clicks' focus.
    const clickWindow = async (w, fx, fy) => {
        for (let i = 0; i < 3 && global.display.focus_window !== w; i++) {
            const f = w.get_frame_rect();
            // eslint-disable-next-line no-await-in-loop
            await clickAt(f.x + Math.round(f.width * fx), f.y + Math.round(f.height * fy));
        }
        check(global.display.focus_window === w, `a click focuses ${w.get_title()}`);
    };

    // S2 overlaps S1's lower right: click each in the corner the other never covers.
    await clickWindow(win.S1, 0.15, 0.2);
    await audit('1. click S1 (secondary)');
    await clickWindow(win.S2, 0.85, 0.85);
    await audit('2. click S2 (secondary, from S1)');
    await clickWindow(win.S1, 0.15, 0.2);
    await audit('3. click S1 again');
    await clickWindow(win.P1, 0.5, 0.6);
    await audit('4. click P1 (primary)');
    await clickWindow(win.S2, 0.85, 0.85);
    await audit('5. click S2 (from the primary)');

    // 6. The secondary monitor switches away and back (keyboard, monitor under the pointer).
    const before = wsOn(sec);
    const g = global.display.get_monitor_geometry(sec);
    await pointerAt(g.x + g.width - 40, g.y + g.height - 40);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    check(wsOn(sec) !== before && wsOn(pri) !== before, 'Super+PgDn: the secondary shows another workspace');
    await audit('6a. secondary switched away');
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    check(wsOn(sec) === before, 'Super+PgUp: the secondary is back');
    await audit('6b. secondary switched back');

    for (const p of procs)
        p.force_exit();
    if (failures) {
        print(`FAIL: ${failures} problem(s)`);
        return;
    }
    print('PMW_NESTED_CHECK_PASS');
}
