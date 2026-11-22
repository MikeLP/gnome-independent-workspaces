// Minimal Wayland window for the nested check:
//   gjs -m client.js <title>                  one window
//   gjs -m client.js <title> <dialog-title>   plus a modal dialog transient for it
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const title = ARGV[0] ?? 'pmw-client';
const dialogTitle = ARGV[1];
const app = new Gtk.Application({flags: 0});
app.connect('activate', () => {
    const win = new Gtk.ApplicationWindow({application: app, title, default_width: 400, default_height: 300});
    win.present();
    if (dialogTitle) {
        // Once the parent is mapped, so the compositor knows it as the dialog's parent.
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            new Gtk.Window({
                application: app, title: dialogTitle, transient_for: win, modal: true,
                default_width: 200, default_height: 120,
            }).present();
            return GLib.SOURCE_REMOVE;
        });
    }
});
app.run([]);
