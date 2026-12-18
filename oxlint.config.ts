import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, "dist/**"],
  options: {
    typeAware: true,
    denyWarnings: true,
    reportUnusedDisableDirectives: "error",
  },
  rules: {
    curly: ["error", "multi-line"],
    "no-nested-ternary": "error",
    "max-depth": ["error", 3],
    "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],

    // Force every GLib source, D-Bus subscription, and GObject signal through Scope or
    // GNOME Shell's actor-scoped connectObject() so disable() cannot leak resources.
    "no-restricted-properties": [
      "error",
      {
        object: "GLib",
        property: "idle_add",
        message: "Use scope.idle() from src/scope.ts so idle sources clean up on disable().",
      },
      {
        object: "GLib",
        property: "timeout_add",
        message: "Add a Scope helper in src/scope.ts instead of raw GLib.timeout_add.",
      },
      {
        object: "GLib",
        property: "timeout_add_seconds",
        message: "Add a Scope helper in src/scope.ts instead of raw GLib.timeout_add_seconds.",
      },
      {
        object: "GLib",
        property: "source_remove",
        message: "Let Scope manage GLib source removal automatically.",
      },
      {
        property: "signal_subscribe",
        message: "Use scope.dbusSignal() from src/scope.ts so D-Bus signals unsubscribe cleanly.",
      },
      {
        property: "connect",
        message:
          "Use GNOME Shell's connectObject(..., this) or add a Scope helper so signals disconnect cleanly.",
      },
    ],

    // GNOME Shell logs extension diagnostics to the journal via console.warn / console.error.
    "no-console": ["error", { allow: ["warn", "error"] }],
    // GNOME Shell core modules (Main, QuickSettings, PopupMenu, SystemActions) use namespace exports.
    "import/no-namespace": "off",
    // GLib/GObject error checks and D-Bus guards legitimately use instanceof.
    "@nkzw/no-instanceof": "off",
  },
  overrides: [
    {
      files: ["src/scope.ts"],
      rules: {
        "no-restricted-properties": "off",
      },
    },
    {
      files: ["scripts/**"],
      rules: {
        "no-console": "off",
      },
    },
  ],
});
