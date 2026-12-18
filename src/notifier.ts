import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

const NOTIFICATION_ICON = "software-update-available-symbolic";

// MessageTray.Source auto-destroys when its last notification is dismissed; clear #source on
// destroy so disable() never touches a disposed GObject.
export class UpdateNotifier {
  #source: MessageTray.Source | null = null;

  notifyUpdateReady(): void {
    this.dismiss();
    const source = this.#ensureSource();
    const notification = new MessageTray.Notification({
      source,
      title: "Update Ready",
      body: "Restart to apply the update.",
      privacyScope: MessageTray.PrivacyScope.SYSTEM,
      isTransient: false,
    });
    source.addNotification(notification);
  }

  dismiss(): void {
    const source = this.#source;
    this.#source = null;
    if (source !== null) {
      source.disconnectObject(this);
      source.destroy(MessageTray.NotificationDestroyedReason.SOURCE_CLOSED);
    }
  }

  #ensureSource(): MessageTray.Source {
    if (this.#source !== null) {
      return this.#source;
    }

    const source = new MessageTray.Source({
      title: "System Update",
      iconName: NOTIFICATION_ICON,
    });
    this.#source = source;
    source.connectObject(
      "destroy",
      () => {
        if (this.#source === source) {
          this.#source = null;
        }
      },
      this,
    );

    Main.messageTray.add(source);
    return source;
  }
}
