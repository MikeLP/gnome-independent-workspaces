// Minimal Wayland window for the nested check:
//   gjs -m client.js <title>                  one window
//   gjs -m client.js <title> <dialog-title>   plus a modal dialog transient for it
//   PMW_CLIENT_DIALOG_MODAL=0                 make that dialog non-modal, like a tool window
//   PMW_CLIENT_TRANSPARENT=1                  the window draws (almost) nothing: 1% opaque
//   PMW_CLIENT_STATE_LOG=<file>               append "<ms> suspended=0|1 active=0|1" on each toplevel state change
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const title = ARGV[0] ?? 'pmw-client';
const dialogTitle = ARGV[1];
const app = new Gtk.Application({flags: 0});
app.connect('activate', () => {
    const win = new Gtk.ApplicationWindow({application: app, title, default_width: 400, default_height: 300});
    if (GLib.getenv('PMW_CLIENT_TRANSPARENT')) {
        // A window that draws (almost) nothing: undecorated, 1% opaque background,
        // the shape of the "ghost window" bug. Fully transparent would be skipped by
        // GTK: no buffer is ever committed and the window never maps.
        const css = new Gtk.CssProvider();
        css.load_from_string('window.pmw-ghost, window.pmw-ghost.background { background: rgba(0,0,0,0.01); box-shadow: none; }');
        Gtk.StyleContext.add_provider_for_display(win.get_display(), css, Gtk.STYLE_PROVIDER_PRIORITY_USER);
        win.add_css_class('pmw-ghost');
        win.set_decorated(false);
    }
    win.present();
    const stateLog = GLib.getenv('PMW_CLIENT_STATE_LOG');
    if (stateLog) {
        // What the compositor told us, as the app sees it (xdg_toplevel states).
        const surface = win.get_surface();
        const log = () => {
            const state = surface.get_state();
            const suspended = (state & Gdk.ToplevelState.SUSPENDED) ? 1 : 0;
            // FOCUSED is xdg_toplevel "activated": what Electron/Chromium treat as the active window.
            const active = (state & Gdk.ToplevelState.FOCUSED) ? 1 : 0;
            const f = Gio.File.new_for_path(stateLog);
            const out = f.append_to(Gio.FileCreateFlags.NONE, null);
            out.write_all(new TextEncoder().encode(`${Date.now()} suspended=${suspended} active=${active}\n`), null);
            out.close(null);
        };
        surface.connect('notify::state', log);
        log();
    }
    if (dialogTitle) {
        // Once the parent is mapped, so the compositor knows it as the dialog's parent.
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            new Gtk.Window({
                application: app, title: dialogTitle, transient_for: win,
                modal: GLib.getenv('PMW_CLIENT_DIALOG_MODAL') !== '0',
                default_width: 200, default_height: 120,
            }).present();
            return GLib.SOURCE_REMOVE;
        });
    }
});
app.run([]);
