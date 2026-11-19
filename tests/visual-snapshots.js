// Visual check: puts the headless two-monitor shell into the states people
// actually see and saves full-stage PNGs to $PMW_SHOTS for a human (or model)
// to look at. Not pass/fail; run with tests/run-visual-snapshots.sh.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WorkspaceOwners from 'resource:///org/gnome/shell/ui/workspaceOwners.js';

const OUT = GLib.getenv('PMW_SHOTS');
const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
Gio._promisify(Shell.Screenshot.prototype, 'screenshot', 'screenshot_finish');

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
    throw new Error(`timed out waiting for ${what}`);
}

async function shot(name) {
    await sleep(350);
    const stream = Gio.MemoryOutputStream.new_resizable();
    await new Shell.Screenshot().screenshot(false, stream);
    stream.close(null);
    GLib.file_set_contents(`${OUT}/${name}.png`, stream.steal_as_bytes().toArray());
    print(`shot  ${name}`);
}

export async function run() {
    St.Settings.get().inhibit_animations();
    const manager = global.workspace_manager;
    const owners = WorkspaceOwners.get();
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const wsOn = m => manager.get_active_workspace_for_monitor_index(m);
    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const vkbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const pointerTo = async m => {
        const g = global.display.get_monitor_geometry(m);
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), g.x + g.width / 2, g.y + g.height * 0.6);
            return global.display.get_current_monitor() === m;
        }, `pointer on ${m}`);
    };
    const press = async (...keys) => {
        const t = GLib.get_monotonic_time();
        for (const k of keys)
            vkbd.notify_keyval(t, k, Clutter.KeyState.PRESSED);
        for (const k of [...keys].reverse())
            vkbd.notify_keyval(t + 2000, k, Clutter.KeyState.RELEASED);
        await sleep(200);
    };
    const open = async (title, monitor) => {
        Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, title], Gio.SubprocessFlags.NONE);
        const w = await waitFor(() => global.display.list_all_windows().find(x => x.get_title() === title), title);
        await waitFor(() => w.get_compositor_private()?.visible, `${title} mapped`);
        await waitFor(() => {
            if (w.get_monitor() !== monitor)
                w.move_to_monitor(monitor);
            return w.get_monitor() === monitor;
        }, `${title} on ${monitor}`);
        await sleep(300);
        return w;
    };

    if (GLib.getenv('PMW_SCALE') === '2') {
        // HiDPI like the real 4K monitors: logical scale 2 (async D-Bus: the
        // service lives in this very process)
        Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');
        const dc = (method, params, type) => Gio.DBus.session.call('org.gnome.Mutter.DisplayConfig',
            '/org/gnome/Mutter/DisplayConfig', 'org.gnome.Mutter.DisplayConfig', method, params,
            type ? new GLib.VariantType(type) : null, Gio.DBusCallFlags.NONE, -1, null);
        const [serial, monitors, logical] = (await dc('GetCurrentState', null,
            '(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})')).deepUnpack();
        const mode = {};
        for (const [[connector], modes] of monitors)
            mode[connector] = (modes.find(m => m[6]['is-current']?.unpack()) ?? modes[0])[0];
        const sorted = logical.slice().sort((p, q) => p[0] - q[0]);
        let x = 0;
        const configs = sorted.map(([, , , , primary, [[connector]]]) => {
            const cfg = [x, 0, 2.0, 0, primary, [[connector, mode[connector], {}]]];
            x += 1280;
            return cfg;
        });
        await dc('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})',
            [serial, 1, configs, {}]), null);
        await waitFor(() => global.display.get_monitor_scale(0) === 2, 'scale 2');
        await sleep(800);
    }
    await sleep(500);
    // primary: two windows on two of its workspaces; secondary: one, plus one more workspace
    const a1 = await open('Primary A', pri);
    a1.move_frame(true, global.display.get_monitor_geometry(pri).x + 80, 80);
    await pointerTo(pri);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(1500);
    const a2 = await open('Primary B', pri);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await sleep(1500);
    const b1 = await open('Secondary A', sec);
    b1.maximize();
    await sleep(400);
    await shot('01-desktop-both-monitors');

    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await shot('02-popup-on-secondary-after-switch');
    await sleep(1500);
    await shot('03-secondary-on-its-empty-workspace');

    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await sleep(1500);
    Main.overview.show();
    await waitFor(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview');
    await shot('04-overview');

    vptr.notify_discrete_scroll(GLib.get_monotonic_time(), Clutter.ScrollDirection.DOWN, Clutter.ScrollSource.WHEEL);
    await sleep(700);
    await shot('05-overview-after-wheel-on-secondary');
    Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');

    await pointerTo(pri);
    Main.activateWindow(a1, global.display.get_current_time_roundtrip());
    await sleep(300);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_Page_Down);
    await shot('06-move-window-popup-on-primary');
    await sleep(1500);
    await shot('07-after-moving-window');

    print(`state: pri ${owners.listFor(pri).map(w => w.index())} shows ${wsOn(pri).index()}; ` +
        `sec ${owners.listFor(sec).map(w => w.index())} shows ${wsOn(sec).index()}`);
    for (const w of [a1, a2, b1])
        w.kill();
    print('PMW_VISUAL_DONE');
}
