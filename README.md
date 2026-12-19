# bootc Update Indicator

A minimal GNOME Shell 51 extension that lets you know when a `bootc` or OSTree OS update has been staged for your next reboot.

## What it does

- **Quiet until needed:** Completely hidden while no update is staged and silent while background downloads are in progress.
- **Native GNOME integration:** Displays an accent-tinted update icon inside the top-right Quick Settings cluster and a **System Update Ready** card at the bottom of Quick Settings showing when the update was downloaded alongside a **Restart** button.
- **One click to restart:** Clicking **Restart** opens GNOME's built-in Restart confirmation dialog (and the button hides cleanly in sessions that can't restart).
- **Optional one-time notification:** Shows a single desktop notification for each staged update (toggleable in the extension's preferences).
- **Generic and read-only:** Works on any `bootc` or OSTree GNOME desktop (composefs `bootc`, Fedora Silverblue, Bluefin, Bazzite, etc.) by listening to systemd's D-Bus signals and the staged-deployment file under `/run`, so it only appears once the update has fully downloaded and staged—no polling, no root/polkit prompts, and no `rpm-ostree` requirement.

## Installing

Once published, install from [extensions.gnome.org](https://extensions.gnome.org/).

To build and install a release zip manually:

```bash
pnpm install
pnpm pack:ext
gnome-extensions install --force dist/bootc-update-indicator@tb516.github.io.shell-extension.zip
```

Log out and back in, then enable **bootc Update Indicator** in GNOME Extensions.

## Contributing

See [docs/development.md](docs/development.md) for local testing (`pnpm dev`), linting, and architecture notes.

## License

[MIT](LICENSE)
