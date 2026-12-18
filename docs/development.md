# Development

## Requirements

- [mise](https://mise.jdx.dev/) (manages `node` and `pnpm`, locked in `mise.lock`)
- GNOME Shell 51 (`gnome-shell --devkit`) and `glib-compile-schemas` for local `pnpm dev` preview

## Commands

- `pnpm install` — install TypeScript, `@girs/gnome-shell`, and linter/formatter dev dependencies.
- `pnpm check` — run type-aware `oxlint --type-check`, Node script type-check (`scripts/tsconfig.json`), and `oxfmt --check`.
- `pnpm fix` — auto-fix lint and formatting issues.
- `pnpm build` — clean `dist/extension/`, compile `src/*.ts` directly into clean ESM JS via `tsc`, and copy `metadata.json`, `stylesheet*.css`, and `schemas/` (without `gschemas.compiled`, which GNOME 44+ compiles on install).
- `pnpm pack:ext` — build and package `dist/bootc-update-indicator@tb516.github.io.shell-extension.zip` for extensions.gnome.org or local install.
- `pnpm dev` — build `dist/extension/`, compile its GSettings schema for the sandbox, symlink it into a gitignored `.cache/dev-shell/` sandbox (redirecting all `XDG_*_HOME` dirs), and launch an isolated nested `gnome-shell --devkit --wayland` session with the extension enabled. Never modifies `~/.local/share/gnome-shell/extensions/` or your desktop settings.

## Architecture

- `src/extension.ts` — GNOME Shell `Extension` lifecycle (`enable()` / `disable()`), creating and disposing a single `Scope` (including rollback if `enable()` throws) and wiring settings, indicator, notifier, and watcher.
- `src/scope.ts` — small LIFO resource scope paired with a `Gio.Cancellable`, providing `acquire()`, `idle()`, `dbusSignal()`, and `spawn()`. Raw `GLib.idle_add`, `timeout_add`, `source_remove`, `signal_subscribe`, and `connect` are banned outside `src/scope.ts` via `oxlint`.
- `src/systemdWatcher.ts` — event-driven, read-only `org.freedesktop.systemd1` watcher over a private system D-Bus connection (so `Manager.Subscribe` never interferes with GNOME Shell or other extensions on the shared bus).
- `src/state.ts` — pure state evaluation and `Temporal`-based relative timestamp formatting.
- `src/indicator.ts` — `QuickSettings.SystemIndicator` cluster icon and 2-column `QuickSettingsItem` status card (`System Update Ready`) with a neutral icon chip and `Restart` button (`SystemActions.getDefault().activateRestart()`, hidden when `canRestart` is false).
- `src/notifier.ts` — one-shot `MessageTray` notification per staged deployment (deduplicated by `ActiveEnterTimestamp` in GSettings, without a Restart button), owning its `MessageTray.Source` so `disable()` leaves no lingering notifications.
- `src/prefs.ts` — minimal GTK4/Libadwaita `ExtensionPreferences` window toggling the `notify-on-update` GSettings key.
