import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { isCancelledError } from "./scope.js";
import type { Scope } from "./scope.js";
import {
  evaluateUpdateState,
  INITIAL_UPDATE_STATE,
  instantFromMicroseconds,
  updateStatesEqual,
} from "./state.js";
import type { BackendStatus, StagedDeploymentFile, UpdateState } from "./state.js";

const SYSTEMD_BUS_NAME = "org.freedesktop.systemd1";
const SYSTEMD_PATH = "/org/freedesktop/systemd1";
const MANAGER_INTERFACE = "org.freedesktop.systemd1.Manager";
const UNIT_INTERFACE = "org.freedesktop.systemd1.Unit";
const PROPERTIES_INTERFACE = "org.freedesktop.DBus.Properties";
const NO_SUCH_UNIT_ERROR = "org.freedesktop.systemd1.NoSuchUnit";

// Each backend starts its finalize unit while staging and writes its staged-deployment file
// (world-readable under /run) once staging finishes.
const COMPOSEFS_BACKEND = {
  finalizeUnit: "bootc-finalize-staged.service",
  stagedFile: "/run/composefs/staged-deployment",
} as const;
const OSTREE_BACKEND = {
  finalizeUnit: "ostree-finalize-staged.service",
  stagedFile: "/run/ostree/staged-deployment",
} as const;

const BACKENDS = [COMPOSEFS_BACKEND, OSTREE_BACKEND] as const;

function escapeUnitObjectPath(unit: string): string {
  const escaped = unit.replaceAll(/[^A-Za-z0-9]/g, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return `_${code.toString(16).padStart(2, "0")}`;
  });
  return `/org/freedesktop/systemd1/unit/${escaped}`;
}

function isNoSuchUnitError(error: unknown): boolean {
  return (
    error instanceof GLib.Error &&
    Gio.DBusError.is_remote_error(error) &&
    Gio.DBusError.get_remote_error(error) === NO_SUCH_UNIT_ERROR
  );
}

// Use a private system bus connection so systemd's per-client Manager.Subscribe state never
// interferes with GNOME Shell or other extensions sharing Gio.DBus.system.
function openPrivateSystemBus(cancellable: Gio.Cancellable): Promise<Gio.DBusConnection> {
  return new Promise((resolve, reject) => {
    const address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SYSTEM, cancellable);
    Gio.DBusConnection.new_for_address(
      address,
      Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT |
        Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
      null,
      cancellable,
      (_source, result) => {
        try {
          resolve(Gio.DBusConnection.new_for_address_finish(result));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
}

function callDBus(
  bus: Gio.DBusConnection,
  objectPath: string,
  interfaceName: string,
  methodName: string,
  parameters: GLib.Variant | null,
  replyType: GLib.VariantType | null,
  cancellable: Gio.Cancellable | null,
): Promise<GLib.Variant> {
  return new Promise((resolve, reject) => {
    bus.call(
      SYSTEMD_BUS_NAME,
      objectPath,
      interfaceName,
      methodName,
      parameters,
      replyType,
      Gio.DBusCallFlags.NONE,
      -1,
      cancellable,
      (_connection, result) => {
        try {
          resolve(bus.call_finish(result));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
}

async function tryDBus<T>(label: string, task: Promise<T>): Promise<T | null> {
  try {
    return await task;
  } catch (error) {
    if (!isCancelledError(error) && !isNoSuchUnitError(error)) {
      console.warn(`bootc-update-indicator: ${label} failed:`, error);
    }
    return null;
  }
}

async function getUnitPath(
  bus: Gio.DBusConnection,
  unit: string,
  cancellable: Gio.Cancellable,
): Promise<string | null> {
  // Use GetUnit rather than querying hard-coded paths directly so unloaded units aren't forced
  // to load (which emits UnitNew and can loop refreshes).
  const reply = await tryDBus(
    `GetUnit(${unit})`,
    callDBus(
      bus,
      SYSTEMD_PATH,
      MANAGER_INTERFACE,
      "GetUnit",
      new GLib.Variant("(s)", [unit]),
      new GLib.VariantType("(o)"),
      cancellable,
    ),
  );
  return reply === null ? null : reply.get_child_value(0).get_string()[0];
}

async function getUnitProperty(
  bus: Gio.DBusConnection,
  unitPath: string,
  propertyName: string,
  cancellable: Gio.Cancellable,
): Promise<GLib.Variant | null> {
  const reply = await tryDBus(
    `Get(${propertyName})`,
    callDBus(
      bus,
      unitPath,
      PROPERTIES_INTERFACE,
      "Get",
      new GLib.Variant("(ss)", [UNIT_INTERFACE, propertyName]),
      new GLib.VariantType("(v)"),
      cancellable,
    ),
  );
  return reply === null ? null : reply.get_child_value(0).get_variant();
}

function queryFileInfo(
  file: Gio.File,
  attributes: string,
  cancellable: Gio.Cancellable,
): Promise<Gio.FileInfo> {
  return new Promise((resolve, reject) => {
    file.query_info_async(
      attributes,
      Gio.FileQueryInfoFlags.NONE,
      GLib.PRIORITY_DEFAULT,
      cancellable,
      (_source, result) => {
        try {
          resolve(file.query_info_finish(result));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
}

async function readStagedFile(
  path: string,
  cancellable: Gio.Cancellable,
): Promise<StagedDeploymentFile | null> {
  let info: Gio.FileInfo;
  try {
    info = await queryFileInfo(
      Gio.File.new_for_path(path),
      "time::modified,time::modified-usec",
      cancellable,
    );
  } catch (error) {
    const notFound =
      error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND);
    if (!notFound && !isCancelledError(error)) {
      console.warn(`bootc-update-indicator: reading ${path} failed:`, error);
    }
    return null;
  }

  const modified = info.get_modification_date_time();
  return {
    modifiedAt: modified === null ? null : instantFromMicroseconds(modified.to_unix_usec()),
  };
}

async function readBackend(
  bus: Gio.DBusConnection,
  backend: (typeof BACKENDS)[number],
  cancellable: Gio.Cancellable,
): Promise<BackendStatus> {
  const [finalizeActiveState, stagedFile] = await Promise.all([
    readActiveState(bus, backend.finalizeUnit, cancellable),
    readStagedFile(backend.stagedFile, cancellable),
  ]);
  return { finalizeActiveState, stagedFile };
}

async function readActiveState(
  bus: Gio.DBusConnection,
  unit: string,
  cancellable: Gio.Cancellable,
): Promise<string> {
  const unitPath = await getUnitPath(bus, unit, cancellable);
  if (unitPath === null) {
    return "inactive";
  }
  const stateVariant = await getUnitProperty(bus, unitPath, "ActiveState", cancellable);
  return stateVariant === null ? "inactive" : stateVariant.get_string()[0];
}

// isInitial is true for the first committed snapshot (fallback when stagedAt is unavailable).
export function watchSystemdUpdates(
  scope: Scope,
  onChange: (state: UpdateState, isInitial: boolean) => void,
): void {
  scope.spawn(
    (async () => {
      const bus = await tryDBus("connect to system D-Bus", openPrivateSystemBus(scope.cancellable));
      if (bus === null) {
        return;
      }

      scope.acquire(bus, (connection) => {
        if (!connection.is_closed()) {
          connection.close(null, null);
        }
      });

      if (scope.disposed) {
        return;
      }

      let lastState: UpdateState = INITIAL_UPDATE_STATE;
      let initialized = false;
      let refreshSeq = 0;

      const refresh = async (): Promise<void> => {
        if (scope.disposed) {
          return;
        }

        const seq = ++refreshSeq;
        const [composefs, ostree] = await Promise.all([
          readBackend(bus, COMPOSEFS_BACKEND, scope.cancellable),
          readBackend(bus, OSTREE_BACKEND, scope.cancellable),
        ]);

        if (scope.disposed || seq !== refreshSeq) {
          return;
        }

        const isInitial = !initialized;
        initialized = true;

        const nextState = evaluateUpdateState({ composefs, ostree });

        if (!updateStatesEqual(lastState, nextState)) {
          lastState = nextState;
          onChange(nextState, isInitial);
        }
      };

      const scheduleRefresh = scope.idle(() => {
        scope.spawn(refresh());
      });

      for (const { finalizeUnit: unit, stagedFile } of BACKENDS) {
        scope.fileMonitor(stagedFile, scheduleRefresh);

        const objectPath = escapeUnitObjectPath(unit);
        scope.dbusSignal(
          bus,
          SYSTEMD_BUS_NAME,
          PROPERTIES_INTERFACE,
          "PropertiesChanged",
          objectPath,
          UNIT_INTERFACE,
          scheduleRefresh,
        );
        scope.dbusSignal(
          bus,
          SYSTEMD_BUS_NAME,
          MANAGER_INTERFACE,
          "UnitNew",
          SYSTEMD_PATH,
          unit,
          scheduleRefresh,
        );
        scope.dbusSignal(
          bus,
          SYSTEMD_BUS_NAME,
          MANAGER_INTERFACE,
          "UnitRemoved",
          SYSTEMD_PATH,
          unit,
          scheduleRefresh,
        );
      }

      await tryDBus(
        "systemd Subscribe",
        callDBus(bus, SYSTEMD_PATH, MANAGER_INTERFACE, "Subscribe", null, null, scope.cancellable),
      );

      scheduleRefresh();
    })(),
  );
}
