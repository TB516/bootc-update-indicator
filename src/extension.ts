import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import { UpdateIndicator } from "./indicator.js";
import { UpdateNotifier } from "./notifier.js";
import { Scope } from "./scope.js";
import { watchSystemdUpdates } from "./systemdWatcher.js";

const NOTIFY_ON_UPDATE_KEY = "notify-on-update";
const LAST_NOTIFIED_KEY = "last-notified-staged-at";

export default class BootcUpdateIndicatorExtension extends Extension {
  #scope: Scope | null = null;

  override enable(): void {
    const scope = new Scope();
    this.#scope = scope;

    try {
      const settings = this.getSettings();
      const indicator = scope.acquire(new UpdateIndicator(), (item) => {
        item.destroy();
      });
      const notifier = scope.acquire(new UpdateNotifier(), (item) => {
        item.dismiss();
      });

      settings.connectObject(
        `changed::${NOTIFY_ON_UPDATE_KEY}`,
        () => {
          if (!settings.get_boolean(NOTIFY_ON_UPDATE_KEY)) {
            notifier.dismiss();
          }
        },
        notifier,
      );
      scope.add(() => {
        settings.disconnectObject(notifier);
      });

      let wasReady = false;

      watchSystemdUpdates(scope, (state, isInitial) => {
        indicator.setState(state);

        if (!state.ready) {
          notifier.dismiss();
        } else if (settings.get_boolean(NOTIFY_ON_UPDATE_KEY)) {
          const stagedKey = state.stagedAt?.toString() ?? null;
          const shouldNotify =
            stagedKey !== null
              ? settings.get_string(LAST_NOTIFIED_KEY) !== stagedKey
              : !isInitial && !wasReady;

          if (shouldNotify) {
            if (stagedKey !== null) {
              settings.set_string(LAST_NOTIFIED_KEY, stagedKey);
            }
            notifier.notifyUpdateReady();
          }
        }

        wasReady = state.ready;
      });
    } catch (error) {
      scope.dispose();
      this.#scope = null;
      throw error;
    }
  }

  override disable(): void {
    this.#scope?.dispose();
    this.#scope = null;
  }
}
