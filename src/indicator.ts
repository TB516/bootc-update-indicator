import Atk from "gi://Atk";
import Clutter from "gi://Clutter";
import GObject from "gi://GObject";
import St from "gi://St";
import * as SystemActions from "resource:///org/gnome/shell/misc/systemActions.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import type * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as QuickSettings from "resource:///org/gnome/shell/ui/quickSettings.js";
import { formatStagedSubtitle } from "./state.js";
import type { UpdateState } from "./state.js";

const UPDATE_ICON_NAME = "software-update-available-symbolic";

// Non-reactive airy status card (r24 matching .quick-toggle-menu) with a mirrored neutral icon
// chip and single Restart CTA so the update reads as a status container, not an on/off toggle.
const UpdateActionCard = GObject.registerClass(
  { GTypeName: "BootcUpdateActionCard" },
  class UpdateActionCard extends QuickSettings.QuickSettingsItem {
    readonly #systemActions = SystemActions.getDefault();
    readonly #subtitleLabel: St.Label;
    readonly #restartButton: St.Button;
    #stagedAt: Temporal.Instant | null = null;

    constructor() {
      super({
        style_class: "bootc-update-item",
        accessible_role: Atk.Role.PANEL,
        reactive: false,
        can_focus: false,
        track_hover: false,
        visible: false,
      });

      const box = new St.BoxLayout({
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
      });

      const iconChip = new St.Bin({
        style_class: "bootc-update-item-chip",
        x_expand: false,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({
          icon_name: UPDATE_ICON_NAME,
          style_class: "bootc-update-item-icon",
        }),
      });

      const textBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        style_class: "bootc-update-item-text",
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
      });

      const titleLabel = new St.Label({
        text: "System Update Ready",
        style_class: "bootc-update-item-title",
        x_align: Clutter.ActorAlign.START,
        x_expand: true,
      });

      this.#subtitleLabel = new St.Label({
        text: formatStagedSubtitle(null),
        style_class: "bootc-update-item-subtitle",
        x_align: Clutter.ActorAlign.START,
        x_expand: true,
      });

      textBox.add_child(titleLabel);
      textBox.add_child(this.#subtitleLabel);

      this.#restartButton = new St.Button({
        label: "Restart",
        style_class: "button default bootc-update-restart",
        can_focus: true,
        x_expand: false,
        y_align: Clutter.ActorAlign.CENTER,
        accessible_name: "Restart to apply system update",
      });
      this.#restartButton.connectObject(
        "clicked",
        () => {
          if (!this.#systemActions.canRestart) {
            return;
          }
          Main.panel.statusArea.quickSettings?.menu.close();
          this.#systemActions.activateRestart();
        },
        this,
      );

      box.add_child(iconChip);
      box.add_child(textBox);
      box.add_child(this.#restartButton);
      this.set_child(box);

      this.#systemActions.connectObject(
        "notify::can-restart",
        () => {
          this.#syncState();
        },
        this,
      );

      this.#syncState();
    }

    setState(state: UpdateState): void {
      this.#stagedAt = state.stagedAt;
      this.visible = state.ready;
      if (state.ready) {
        this.#syncState();
      }
    }

    refreshSubtitle(): void {
      if (this.visible) {
        this.#syncState();
      }
    }

    #syncState(): void {
      const canRestart = this.#systemActions.canRestart;
      this.#restartButton.visible = canRestart;
      this.#subtitleLabel.text = canRestart
        ? formatStagedSubtitle(this.#stagedAt)
        : "Applies on next restart";
    }
  },
);

export const UpdateIndicator = GObject.registerClass(
  { GTypeName: "BootcUpdateIndicator" },
  class UpdateIndicator extends QuickSettings.SystemIndicator {
    readonly #icon;
    readonly #card;

    constructor() {
      super();

      this.#icon = this._addIndicator();
      this.#icon.iconName = UPDATE_ICON_NAME;
      this.#icon.add_style_class_name("bootc-update-cluster-icon");
      this.#icon.visible = false;

      this.#card = new UpdateActionCard();
      this.quickSettingsItems.push(this.#card);

      const quickSettings = Main.panel.statusArea.quickSettings;
      if (quickSettings !== undefined) {
        quickSettings.addExternalIndicator(this, 2);
        quickSettings.menu.connectObject(
          "open-state-changed",
          (_menu: PopupMenu.PopupMenu, isOpen: boolean) => {
            if (isOpen) {
              this.#card.refreshSubtitle();
            }
          },
          this,
        );
      }
    }

    setState(state: UpdateState): void {
      this.#icon.visible = state.ready;
      this.#card.setState(state);
    }

    override destroy(): void {
      this.quickSettingsItems.forEach((item) => {
        item.destroy();
      });
      super.destroy();
    }
  },
);
