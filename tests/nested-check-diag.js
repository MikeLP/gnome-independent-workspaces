// The Super+Shift+F12 diagnostic dump (js/ui/pmwDiag.js): the hotkey works through
// a real key press, state.json describes the windows, and the client-buffer check
// tells a window that draws normally from one that draws nothing (the "ghost").
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const OUT = GLib.getenv('PMW_DIAG_DIR');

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

function listDumps() {
    const dir = Gio.File.new_for_path(OUT);
    if (!dir.query_exists(null))
        return [];
    const names = [];
    const en = dir.enumerate_children('standard::name', 0, null);
    for (let info; (info = en.next_file(null));)
        names.push(info.get_name());
    return names.sort();
}

const readJson = path => JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1]));
const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS);

function spawn(title, env = {}) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    for (const [k, v] of Object.entries(env))
        launcher.setenv(k, v, true);
    launcher.spawnv(['gjs', '-m', `${HERE}/client.js`, title]);
}

export async function run() {
    St.Settings.get().inhibit_animations();
    check(OUT, 'PMW_DIAG_DIR is set for the test');
    check(Main.pmwDiag?._action > 0, 'Super+Shift+F12 is grabbed');

    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const vkbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const press = async (...keys) => {
        const t = GLib.get_monotonic_time();
        for (const k of keys)
            vkbd.notify_keyval(t, k, Clutter.KeyState.PRESSED);
        for (const k of [...keys].reverse())
            vkbd.notify_keyval(t + 2000, k, Clutter.KeyState.RELEASED);
        await sleep(250);
    };
    const pointAt = async w => {
        const f = w.get_frame_rect();
        const [x, y] = [f.x + Math.floor(f.width / 2), f.y + Math.floor(f.height / 2)];
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
            const [px, py] = global.get_pointer();
            return px === x && py === y;
        }, 'pointer over the window', 5000);
    };
    // Press the hotkey and return the parsed state of the new dump.
    const dumpViaHotkey = async () => {
        const before = listDumps().length;
        await press(Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_F12);
        const name = await waitFor(() => {
            const all = listDumps();
            const last = all.length > before ? all[all.length - 1] : null;
            return last && exists(`${OUT}/${last}/state.json`) ? last : null;
        }, 'a new dump with state.json');
        return {dir: `${OUT}/${name}`, state: readJson(`${OUT}/${name}/state.json`)};
    };

    // 1. A normal window under the pointer
    spawn('diag-normal');
    const normal = await waitFor(() => windowByTitle('diag-normal'), 'normal window');
    await waitFor(() => normal.get_compositor_private()?.visible, 'normal window shown');
    await sleep(1000);
    await pointAt(normal);
    let {dir, state} = await dumpViaHotkey();
    let e = state.windows.find(x => x.title === 'diag-normal');
    check(e, 'state.json lists the window');
    check(e.underPointer, 'it is marked as under the pointer');
    check(e.suspend === 'active', `suspend state is readable from JS (${e.suspend})`);
    check(Array.isArray(e.actor.effects) && e.actor.tree?.type, 'actor details are present');
    check(state.monitors.length === 2 && state.monitors.every(m => Number.isInteger(m.activeWorkspace)),
        'per-monitor active workspaces are recorded');
    check(exists(`${dir}/${e.screenImage}`) && exists(`${dir}/${e.clientImage}`),
        'screen and client images are saved');
    check(e.content?.painted > 0.9, `client buffer of a normal window is painted (${e.content?.painted})`);
    check(!e.flags.includes('client-buffer-empty'), `no ghost flag on a normal window (flags: ${e.flags})`);

    // 2. A window that draws nothing: the ghost
    spawn('diag-ghost', {PMW_CLIENT_TRANSPARENT: '1'});
    const ghost = await waitFor(() => windowByTitle('diag-ghost'), 'ghost window');
    await waitFor(() => ghost.get_compositor_private()?.visible, 'ghost window shown').catch(err => {
        const st = Main.pmwDiag._collect();
        st.windows.forEach(x => delete x._actor);
        print(JSON.stringify(st.windows.find(x => x.title === 'diag-ghost') ?? st.windows));
        throw err;
    });
    await sleep(1000);
    await pointAt(ghost);
    ({dir, state} = await dumpViaHotkey());
    e = state.windows.find(x => x.title === 'diag-ghost');
    check(e?.underPointer, 'the ghost is under the pointer');
    check(e.content?.painted < 0.05, `its client buffer is empty (${e.content?.painted})`);
    check(e.flags.includes('client-buffer-empty'), `it gets the client-buffer-empty flag (flags: ${e.flags})`);
    check(!e.hidden && !e.flags.some(f => f.startsWith('mutter-') || f.includes('workspace')),
        'mutter state agrees with the screen for it: the empty buffer is the client\'s doing');

    // 3. A second press while one is running does not break anything
    await press(Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_F12);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_F12);
    await sleep(1500);
    check(listDumps().every(n => exists(`${OUT}/${n}/state.json`)), 'every dump is complete');

    print('PMW_NESTED_CHECK_PASS');
}
