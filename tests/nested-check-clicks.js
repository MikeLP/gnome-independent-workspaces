// The "pmw-click" detector in mutter (src/core/events.c): clicks that do not reach
// the window shown under the pointer get one journal line saying why, after three
// in a row; clicks that do reach their window say nothing. The shell's own log is
// the test's stdout/stderr file, read back from disk.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const LOG = GLib.build_filenamev([GLib.path_get_dirname(GLib.getenv('PMW_DIAG_DIR')), 'log']);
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
const clickLines = () => new TextDecoder().decode(GLib.file_get_contents(LOG)[1])
    .split('\n').filter(l => /^libmutter-Message: .*pmw-click: /.test(l));

let failures = 0;
function check(ok, what) {
    print(`${ok ? 'ok ' : 'FAIL'} ${what}`);
    if (!ok)
        failures++;
}

export async function run() {
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;

    if (Main.overview.visible) {
        Main.overview.hide();
        await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    }

    const seat = global.stage.context.get_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const clickAt = async (x, y, n = 1) => {
        await waitFor(() => {
            vptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
            const [px, py] = global.get_pointer();
            return px === x && py === y;
        }, `pointer at ${x},${y}`, 5000);
        await sleep(150);
        for (let i = 0; i < n; i++) {
            const t = GLib.get_monotonic_time();
            vptr.notify_button(t, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
            vptr.notify_button(t + 20000, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
            // eslint-disable-next-line no-await-in-loop
            await sleep(250);
        }
    };
    const inside = (w, fx, fy) => {
        const r = w.get_frame_rect();
        return [r.x + Math.round(r.width * fx), r.y + Math.round(r.height * fy)];
    };
    const place = (w, m, dx, dy) => {
        w.move_to_monitor(m);
        const g = global.display.get_monitor_geometry(m);
        w.move_resize_frame(true, g.x + dx, g.y + dy, 400, 300);
    };

    const procs = [];
    const spawn = (...args) => procs.push(Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, ...args],
        Gio.SubprocessFlags.NONE));

    spawn('click-plain');
    const plain = await waitFor(() => byTitle('click-plain'), 'plain window');
    spawn('click-parent', 'click-modal');
    const parent = await waitFor(() => byTitle('click-parent'), 'parent window');
    const modal = await waitFor(() => byTitle('click-modal'), 'modal dialog');
    await waitFor(() => [plain, parent, modal].every(w => w.get_compositor_private()?.visible), 'windows shown');
    place(plain, pri, 80, 80);
    place(parent, sec, 80, 80);
    await sleep(1500);
    // The shell opens the overview on startup, possibly after the windows came up.
    // Clicks there go to the overview (a shell grab, no window drawn): not what is tested.
    const settle = async () => {
        if (Main.overview.visible)
            Main.overview.hide();
        await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress &&
            !global.stage.get_grab_actor(), 'overview hidden, no grab');
        await sleep(300);
    };
    const rect = w => {
        const r = w.get_frame_rect();
        return `${r.x},${r.y} ${r.width}x${r.height}`;
    };
    await settle();
    print(`DEBUG plain ${rect(plain)} parent ${rect(parent)} modal ${rect(modal)} ` +
        `type=${modal.get_window_type()} transient-for=${modal.get_transient_for()?.get_title()}`);

    // 1. Ordinary clicks reach their window (it gets focus): nothing is logged.
    await clickAt(...inside(plain, 0.5, 0.5), 4);
    check(global.display.focus_window === plain, 'a click focuses the plain window');
    check(clickLines().length === 0, `ordinary clicks log nothing (${clickLines().length} lines)`);

    // 2. A window with a modal dialog: mutter gives it no pointer focus by design.
    //    Click beside the dialog, on the parent itself.
    await settle();
    await clickAt(...inside(parent, 0.08, 0.5), 3);
    let lines = clickLines();
    const modalLine = lines.find(l => l.includes('click-parent'));
    print(`INFO  ${modalLine ?? '(no line)'}`);
    check(lines.length === 1, `one line for three dropped clicks (${lines.length})`);
    check(modalLine?.includes('3 clicks in a row') && modalLine.includes('modal-transient=[') &&
        modalLine.includes('click-modal'), 'the line names the modal transient');
    check(modalLine?.includes('pointer-focus=none'), 'the line says the window had no pointer focus');

    // 3. A shell grab: clicks never get to Wayland.
    await settle();
    const grabber = new St.Widget({reactive: true});
    Main.uiGroup.add_child(grabber);
    const grab = Main.pushModal(grabber);
    await clickAt(...inside(plain, 0.5, 0.5), 3);
    Main.popModal(grab);
    grabber.destroy();
    lines = clickLines();
    const grabLine = lines.find(l => l.includes('click-plain') && l.includes('did not reach'));
    print(`INFO  ${grabLine ?? '(no line)'}`);
    check(grabLine?.includes('not passed to Wayland') && grabLine.includes('; grab=StWidget'),
        'a shell grab is reported with the grabbing actor');

    // 4. Once clicks get through again, that is logged too.
    await clickAt(...inside(plain, 0.5, 0.5), 1);
    check(clickLines().some(l => l.includes('reach') && l.includes('again after 3 dropped')),
        'clicks reaching the window again are logged');
    check(clickLines().length === 3, `three lines in total (${clickLines().length})`);

    for (const p of procs)
        p.force_exit();
    if (failures) {
        print(`FAIL: ${failures} problem(s)`);
        return;
    }
    print('PMW_NESTED_CHECK_PASS');
}
