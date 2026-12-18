import "@girs/adw-1/ambient";
import "@girs/atk-1.0/ambient";
import "@girs/clutter-51/ambient";
import "@girs/gio-2.0/ambient";
import "@girs/gjs/ambient";
import "@girs/gjs/dom";
import "@girs/glib-2.0/ambient";
import "@girs/gnome-shell/ambient";
import "@girs/gnome-shell/extensions/global";
import "@girs/gobject-2.0/ambient";
import "@girs/gtk-4.0/ambient";
import "@girs/st-51/ambient";

// @girs/gnome-shell leaves SystemActions action methods as `// Other methods...`.
declare module "@girs/gnome-shell/misc/systemActions" {
  interface SystemActions {
    activateRestart(): void;
  }
}
