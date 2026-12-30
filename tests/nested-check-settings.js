// GNOME Settings in the session: its Multitasking panel shows the session's own workspace mode
// (session/pmw-settings), however it is started, and changing the workspace settings does not
// turn that mode off.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as WorkspaceOwners from 'resource:///org/gnome/shell/ui/workspaceOwners.js';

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
const settingsWindow = () => global.display.list_all_windows().find(w =>
    w.get_wm_class() === 'org.gnome.Settings' && w.get_compositor_private()?.visible);

let failures = 0;
function check(ok, what) {
    print(`${ok ? 'ok ' : 'FAIL'} ${what}`);
    if (!ok)
        failures++;
}

async function screenshot(name) {
    const dir = GLib.getenv('PMW_SCREENSHOT_DIR');
    if (!dir)
        return;
    const file = Gio.File.new_for_path(`${dir}/${name}.png`);
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Promise((resolve, reject) => {
        const shooter = new Shell.Screenshot();
        shooter.screenshot(false, stream, (o, res) => {
            try {
                o.screenshot_finish(res);
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    });
    stream.close(null);
}

export async function run() {
    const manager = global.workspace_manager;
    const pri = Main.layoutManager.primaryIndex;
    const sec = 1 - pri;
    const mutter = new Gio.Settings({schema_id: 'org.gnome.mutter'});
    const wm = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});

    Main.overview.hide();
    await waitFor(() => !Main.overview.visible && !Main.overview.animationInProgress, 'overview hidden');

    // --- the panel -------------------------------------------------------------------------
    const environOf = win => {
        const [, bytes] = GLib.file_get_contents(`/proc/${win.get_pid()}/environ`);
        return new TextDecoder().decode(bytes).split('\0');
    };
    const overlaid = win => environOf(win).some(v =>
        v.startsWith('G_RESOURCE_OVERLAYS=') && v.includes('/pmw-settings/cc-multitasking-panel.ui'));
    const closeSettings = async () => {
        const win = settingsWindow();
        const pid = win.get_pid();
        win.delete(global.get_current_time());
        await waitFor(() => !settingsWindow() && !GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS),
            'Settings closed');
    };
    if (GLib.find_program_in_path('gnome-control-center')) {
        // Started by D-Bus, as from the app grid and quick settings.
        Gio.DBus.session.call('org.gnome.Settings', '/org/gnome/Settings',
            'org.freedesktop.Application', 'ActivateAction',
            new GLib.Variant('(sava{sv})', ['launch-panel',
                [new GLib.Variant('(sav)', ['multitasking', []])], {}]),
            null, Gio.DBusCallFlags.NONE, -1, null, null);
        await waitFor(settingsWindow, 'Settings started by D-Bus');
        await sleep(1500);
        check(overlaid(settingsWindow()), 'Settings started by D-Bus uses the panel of this session');
        settingsWindow().make_fullscreen();
        await sleep(1000);
        await screenshot('settings-dbus');
        await closeSettings();

        // Started from a panel's own desktop file, as from the desktop menu.
        const panel = Shell.AppSystem.get_default().lookup_app('gnome-multitasking-panel.desktop');
        panel.activate();
        await waitFor(settingsWindow, 'Settings started from a desktop file');
        await sleep(1500);
        check(overlaid(settingsWindow()), 'Settings started from a panel\'s desktop file does too');
        await screenshot('settings-desktop-file');
        await closeSettings();
        check(mutter.get_user_value('dynamic-workspaces') === null &&
            mutter.get_user_value('workspaces-only-on-primary') === null,
        'opening the panel changes no workspace setting');
    } else {
        print('NOTE gnome-control-center is not installed: panel not checked');
    }

    // --- the settings ----------------------------------------------------------------------
    const owners = WorkspaceOwners.get();
    const procs = ['set-A', 'set-B'].map(t =>
        Gio.Subprocess.new(['gjs', '-m', `${HERE}/client.js`, t], Gio.SubprocessFlags.NONE));
    const a = await waitFor(() => byTitle('set-A'), 'window A');
    const b = await waitFor(() => byTitle('set-B'), 'window B');
    await waitFor(() => a.get_compositor_private()?.visible && b.get_compositor_private()?.visible, 'windows shown');
    a.move_to_monitor(pri);
    b.move_to_monitor(sec);
    await waitFor(() => a.get_monitor() === pri && b.get_monitor() === sec, 'a window on each monitor');
    await sleep(700);

    const holds = () => WorkspaceOwners.enabled() &&
        [pri, sec].every(m => owners.ownerOf(owners.activeFor(m)) === m && owners.listFor(m).length === 2) &&
        owners.activeFor(pri) !== owners.activeFor(sec) &&
        [a, b].every(w => w.get_compositor_private().visible);
    const lists = () => [pri, sec].map(m => owners.listFor(m).length).join('+');
    check(holds(), `before: each monitor has its own workspaces (${lists()})`);

    wm.set_int('num-workspaces', 3);
    mutter.set_boolean('dynamic-workspaces', false);
    await sleep(1000);
    check(holds(), `"Fixed Number of Workspaces" (3) does not turn that off (${lists()}, ${manager.n_workspaces} in all)`);
    mutter.set_boolean('workspaces-only-on-primary', true);
    await sleep(1000);
    check(holds() && !b.is_on_all_workspaces(),
        `"Workspaces on primary display only" neither (${lists()})`);
    mutter.set_boolean('workspaces-only-on-primary', false);
    await sleep(1000);
    check(holds(), `"Workspaces on all displays" neither (${lists()})`);
    mutter.set_boolean('dynamic-workspaces', true);
    await sleep(1000);
    check(holds(), `"Dynamic Workspaces" neither (${lists()})`);

    for (const p of procs)
        p.force_exit();
    await sleep(300);
    print(failures ? `PMW_NESTED_CHECK_FAIL (${failures})` : 'PMW_NESTED_CHECK_PASS');
}
