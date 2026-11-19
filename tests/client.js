// Minimal Wayland window for the nested check: gjs -m client.js <title>
import Gtk from 'gi://Gtk?version=4.0';

const title = ARGV[0] ?? 'pmw-client';
const app = new Gtk.Application({flags: 0});
app.connect('activate', () => {
    new Gtk.ApplicationWindow({application: app, title, default_width: 400, default_height: 300}).present();
});
app.run([]);
