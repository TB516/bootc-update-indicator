import Adw from "gi://Adw";
import Gio from "gi://Gio";
import { ExtensionPreferences } from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

const NOTIFY_ON_UPDATE_KEY = "notify-on-update";

export default class BootcUpdateIndicatorPreferences extends ExtensionPreferences {
  override fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    window.set_default_size(520, 260);
    const settings = this.getSettings();

    const page = new Adw.PreferencesPage();
    const group = new Adw.PreferencesGroup();

    const notifyRow = new Adw.SwitchRow({
      title: "Update Notifications",
      subtitle: "Notify once when an update is ready to install.",
    });

    settings.bind(NOTIFY_ON_UPDATE_KEY, notifyRow, "active", Gio.SettingsBindFlags.DEFAULT);

    group.add(notifyRow);
    page.add(group);
    window.add(page);

    return Promise.resolve();
  }
}
