import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";

const rootDir = resolve(import.meta.dirname, "..");
const distDir = resolve(rootDir, "dist", "extension");
const devShellDir = resolve(rootDir, ".cache", "dev-shell");
const dataHome = resolve(devShellDir, "data");
const configHome = resolve(devShellDir, "config");
const cacheHome = resolve(devShellDir, "cache");
const stateHome = resolve(devShellDir, "state");
const extensionsDir = resolve(dataHome, "gnome-shell", "extensions");

function readExtensionUuid(metadataPath: string): string {
  const parsed: unknown = JSON.parse(readFileSync(metadataPath, "utf8"));
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("uuid" in parsed) ||
    typeof parsed.uuid !== "string" ||
    parsed.uuid.length === 0
  ) {
    throw new Error(`Expected non-empty "uuid" string in ${metadataPath}`);
  }
  return parsed.uuid;
}

// Build fresh extension output and compile its GSettings schema for the dev sandbox.
// Release zips (pnpm pack:ext) intentionally omit gschemas.compiled because GNOME 44+ compiles
// schemas on install.
execFileSync("pnpm", ["build"], { cwd: rootDir, stdio: "inherit" });
execFileSync("glib-compile-schemas", ["--strict", resolve(distDir, "schemas")], {
  cwd: rootDir,
  stdio: "inherit",
});

const uuid = readExtensionUuid(resolve(rootDir, "metadata.json"));
const linkPath = resolve(extensionsDir, uuid);

for (const dir of [extensionsDir, configHome, cacheHome, stateHome]) {
  mkdirSync(dir, { recursive: true });
}
rmSync(linkPath, { recursive: true, force: true });
symlinkSync(distDir, linkPath, "dir");

// Run an isolated nested GNOME Shell with its own session D-Bus and XDG directories, while still
// reading the host's system D-Bus (org.freedesktop.systemd1) read-only.
const shellCmd = [
  "gsettings set org.gnome.shell disable-user-extensions false",
  `gsettings set org.gnome.shell enabled-extensions "['${uuid}']"`,
  "exec gnome-shell --devkit --wayland",
].join(" && ");

const result = spawnSync("dbus-run-session", ["--", "sh", "-c", shellCmd], {
  cwd: rootDir,
  stdio: "inherit",
  env: {
    ...process.env,
    XDG_DATA_HOME: dataHome,
    XDG_CONFIG_HOME: configHome,
    XDG_CACHE_HOME: cacheHome,
    XDG_STATE_HOME: stateHome,
  },
});

if (result.error !== undefined) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
