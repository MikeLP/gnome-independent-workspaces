// Window suspension (xdg_toplevel "suspended"): mutter suspends a window 3 s after
// its actor stops being effectively visible, and clients such as Chrome stop
// rendering then. A window that is on screen must never stay suspended. Walks
// through workspace switches per monitor (with animations), focus changes across
// monitors, the overview, monitor moves, maximize and minimize, and after each step
// checks every window that is on screen and not covered.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const STATES = {1: 'active', 2: 'hidden', 3: 'suspended'};
const SUSPEND_TIMEOUT_MS = 3000;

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

function surfaceActors(actor, out = []) {
    for (const c of actor.get_children()) {
        if (c.constructor.$gtype.name.startsWith('MetaSurfaceActor'))
            out.push(c);
        surfaceActors(c, out);
    }
    return out;
}

// Is any part of w's frame not covered by a mapped window stacked above it?
function uncovered(w, all) {
    const f = w.get_frame_rect();
    const above = global.display.sort_windows_by_stacking(all)
        .filter(o => o !== w && o.get_compositor_private()?.mapped);
    const idx = above.indexOf(w);
    let region = [[f.x, f.y, f.x + f.width, f.y + f.height]];
    const stack = global.display.sort_windows_by_stacking(all);
    for (const o of stack.slice(stack.indexOf(w) + 1)) {
        if (!o.get_compositor_private()?.mapped)
            continue;
        const r = o.get_frame_rect();
        const [ox1, oy1, ox2, oy2] = [r.x, r.y, r.x + r.width, r.y + r.height];
        // Subtract the rectangle from every piece of the region.
        region = region.flatMap(([x1, y1, x2, y2]) => {
            if (ox2 <= x1 || ox1 >= x2 || oy2 <= y1 || oy1 >= y2)
                return [[x1, y1, x2, y2]];
            const pieces = [];
            if (oy1 > y1) pieces.push([x1, y1, x2, oy1]);
            if (oy2 < y2) pieces.push([x1, oy2, x2, y2]);
            const my1 = Math.max(y1, oy1), my2 = Math.min(y2, oy2);
            if (ox1 > x1) pieces.push([x1, my1, ox1, my2]);
            if (ox2 < x2) pieces.push([ox2, my1, x2, my2]);
            return pieces;
        });
    }
    void idx;
    return region.length > 0;
}

export async function run() {
    const manager = global.workspace_manager;
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const wsOn = m => manager.get_active_workspace_for_monitor_index(m);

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
        if (Main.overview.visible && !overviewWanted) {
            print(`NOTE  overview opened by ${keys.join('+')}, closing it`);
            Main.overview.hide();
            await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
        }
    };
    let overviewWanted = false;
    const now = () => global.display.get_current_time_roundtrip();

    // The shell starts in the overview; the audits need it closed.
    if (Main.overview.visible) {
        Main.overview.hide();
        await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    }

    // S1 records the toplevel states it receives, to see what the app is told.
    const stateLog = `${GLib.path_get_dirname(GLib.getenv('PMW_DIAG_DIR'))}/s1-states.log`;
    const clientSawSuspended = () => GLib.file_test(stateLog, GLib.FileTest.EXISTS) &&
        new TextDecoder().decode(GLib.file_get_contents(stateLog)[1]).includes('suspended=1');
    const noClientSuspend = GLib.getenv('MUTTER_NO_CLIENT_SUSPEND') === '1';
    const titles = ['P1', 'P2', 'S1', 'S2'];
    for (const t of titles) {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        if (t === 'S1')
            launcher.setenv('PMW_CLIENT_STATE_LOG', stateLog, true);
        launcher.spawnv(['gjs', '-m', `${HERE}/client.js`, `susp-${t}`]);
    }
    const win = {};
    for (const t of titles)
        win[t] = await waitFor(() => windowByTitle(`susp-${t}`), `window ${t}`);
    const all = () => Object.values(win);
    await waitFor(() => all().every(w => w.get_compositor_private()?.visible), 'windows shown');

    // Two partly overlapping windows per monitor.
    const place = (w, m, dx, dy) => {
        w.move_to_monitor(m);
        const g = global.display.get_monitor_geometry(m);
        w.move_frame(true, g.x + dx, g.y + dy);
    };
    place(win.P1, pri, 60, 60);
    place(win.P2, pri, 360, 220);
    place(win.S1, sec, 60, 60);
    place(win.S2, sec, 360, 220);
    await sleep(500);

    const violations = [];
    const sanityFails = [];
    const sanity = (cond, msg) => {
        print(`${cond ? 'ok   ' : 'NOTE '} ${msg}`);
        if (!cond)
            sanityFails.push(msg);
    };
    const describe = w => {
        const a = w.get_compositor_private();
        const m = w.get_monitor();
        return `${w.get_title()} suspend=${STATES[w.suspend_state] ?? w.suspend_state} ` +
            `mon=${m} ws=${w.get_workspace()?.index()} monWs=${wsOn(m)?.index()} ` +
            `actor{visible=${a?.visible} mapped=${a?.mapped} opacity=${a?.opacity}} ` +
            `surfaces=[${a ? surfaceActors(a).map(s => `mapped=${s.mapped},obscured=${s.is_obscured}`).join(' ') : ''}] ` +
            `minimized=${w.minimized} focus=${w.has_focus()}`;
    };
    // Past the suspend timeout, every window on screen and not covered must be active.
    const audit = async label => {
        await sleep(SUSPEND_TIMEOUT_MS + 800);
        if (Main.overview.visible || Main.modalCount)
            violations.push(`${label}: audit blind, overview=${Main.overview.visible} modalCount=${Main.modalCount}`);
        const bad = [];
        for (const w of all()) {
            const a = w.get_compositor_private();
            const onScreen = a?.mapped && !w.minimized && wsOn(w.get_monitor()) === w.get_workspace();
            if (onScreen && uncovered(w, all()) && w.suspend_state !== 1)
                bad.push(describe(w));
        }
        if (bad.length) {
            violations.push(`${label}: ${bad.join(' | ')}`);
            print(`BAD   ${label}`);
            for (const w of all())
                print(`        ${describe(w)}`);
        } else {
            print(`ok    ${label}: every window on screen is active`);
        }
    };
    const switchAwayAndBack = async (m, keys = [Clutter.KEY_Page_Down, Clutter.KEY_Page_Up]) => {
        await pointerTo(m);
        await press(Clutter.KEY_Super_L, keys[0]);
        await sleep(1200);
        await press(Clutter.KEY_Super_L, keys[1]);
        await sleep(1200);
    };

    await audit('1. start');

    Main.activateWindow(win.P1, now());
    await sleep(300);
    Main.activateWindow(win.S1, now());
    await sleep(300);
    Main.activateWindow(win.P2, now());
    await audit('2. focus moves across monitors');

    await switchAwayAndBack(sec);
    await audit('3. secondary: workspace away and back (animated)');

    await switchAwayAndBack(pri);
    await audit('4. primary: workspace away and back (animated)');

    // Away long enough to get suspended, then back.
    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(SUSPEND_TIMEOUT_MS + 800);
    sanity(win.S1.suspend_state === 3 && win.S2.suspend_state === 3 && win.P1.suspend_state === 1,
        `the test can see suspension: hidden S1/S2 suspended, P1 active (${describe(win.S1)} | ${describe(win.P1)})`);
    // MUTTER_NO_CLIENT_SUSPEND=1 (the gnome-pmw session): mutter keeps the state to
    // itself, the app is never told and so never drops its window content.
    if (noClientSuspend) {
        if (clientSawSuspended())
            violations.push(`MUTTER_NO_CLIENT_SUSPEND=1 but the client was told it is suspended`);
        print(`${clientSawSuspended() ? 'BAD  ' : 'ok   '} MUTTER_NO_CLIENT_SUSPEND=1: the hidden client is not told it is suspended`);
    } else {
        sanity(clientSawSuspended(), 'stock behaviour: the hidden client is told it is suspended');
    }
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await audit('5. secondary: away until suspended, then back');

    await pointerTo(pri);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(SUSPEND_TIMEOUT_MS + 800);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await audit('6. primary: away until suspended, then back');

    // Away on one monitor, focus changes on the other meanwhile.
    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(SUSPEND_TIMEOUT_MS + 800);
    Main.activateWindow(win.P1, now());
    await sleep(300);
    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
    await audit('7. secondary back after focusing on primary meanwhile');

    // Activating a window whose workspace the monitor doesn't show.
    await pointerTo(sec);
    await press(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
    await sleep(SUSPEND_TIMEOUT_MS + 800);
    Main.activateWindow(win.S2, now());
    await audit('8. secondary brought back by activating its window');

    overviewWanted = true;
    Main.overview.show();
    await waitFor(() => Main.overview.visible && !Main.overview.animationInProgress, 'overview shown');
    await sleep(SUSPEND_TIMEOUT_MS + 800);
    Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');
    overviewWanted = false;
    await audit('9. overview shown and hidden');

    win.S2.move_to_monitor(pri);
    await sleep(500);
    win.S2.move_to_monitor(sec);
    await sleep(300);
    place(win.S2, sec, 360, 220);
    await audit('10. window moved to the other monitor and back');

    Main.activateWindow(win.P1, now());
    win.P1.maximize();
    await sleep(SUSPEND_TIMEOUT_MS + 800);
    sanity(win.P2.suspend_state === 3,
        `a fully covered window gets suspended too (${describe(win.P2)})`);
    win.P1.unmaximize();
    await audit('11. maximized over its neighbour, then unmaximized');

    win.S1.minimize();
    await sleep(SUSPEND_TIMEOUT_MS + 800);
    win.S1.unminimize();
    await audit('12. minimized and restored');

    // Quick flips: back before the suspend timeout.
    await pointerTo(sec);
    for (let i = 0; i < 3; i++)
        await switchAwayAndBack(sec);
    await audit('13. quick flips on secondary');

    if (sanityFails.length)
        print(`NOTE: ${sanityFails.length} sanity check(s) failed, the audit may be blind there`);
    if (violations.length) {
        print(`FAIL: ${violations.length} problem(s)`);
        for (const v of violations)
            print(`  ${v}`);
        return;
    }
    print('PMW_NESTED_CHECK_PASS');
}
