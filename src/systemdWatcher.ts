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
import type { FinalizeUnitStatus, UpdateState } from "./state.js";

const SYSTEMD_BUS_NAME = "org.freedesktop.systemd1";
const SYSTEMD_PATH = "/org/freedesktop/systemd1";
const MANAGER_INTERFACE = "org.freedesktop.systemd1.Manager";
const UNIT_INTERFACE = "org.freedesktop.systemd1.Unit";
const PROPERTIES_INTERFACE = "org.freedesktop.DBus.Properties";
const NO_SUCH_UNIT_ERROR = "org.freedesktop.systemd1.NoSuchUnit";

const BOOTC_FINALIZE = "bootc-finalize-staged.service";
const OSTREE_FINALIZE = "ostree-finalize-staged.service";
const BOOTC_FETCH = "bootc-fetch-apply-updates.service";

const WATCHED_UNITS = [BOOTC_FINALIZE, OSTREE_FINALIZE, BOOTC_FETCH] as const;

const INACTIVE_UNIT: FinalizeUnitStatus = {
  activeState: "inactive",
  activeEnterTimestamp: null,
};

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

async function readFinalizeUnit(
  bus: Gio.DBusConnection,
  unit: string,
  cancellable: Gio.Cancellable,
): Promise<FinalizeUnitStatus> {
  const unitPath = await getUnitPath(bus, unit, cancellable);
  if (unitPath === null) {
    return INACTIVE_UNIT;
  }

  const stateVariant = await getUnitProperty(bus, unitPath, "ActiveState", cancellable);
  const activeState = stateVariant === null ? "inactive" : stateVariant.get_string()[0];
  if (activeState !== "active") {
    return { activeState, activeEnterTimestamp: null };
  }

  const tsVariant = await getUnitProperty(bus, unitPath, "ActiveEnterTimestamp", cancellable);
  const activeEnterTimestamp =
    tsVariant === null ? null : instantFromMicroseconds(tsVariant.get_uint64());
  return { activeState, activeEnterTimestamp };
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
        const [bootcFinalize, ostreeFinalize, bootcFetchActiveState] = await Promise.all([
          readFinalizeUnit(bus, BOOTC_FINALIZE, scope.cancellable),
          readFinalizeUnit(bus, OSTREE_FINALIZE, scope.cancellable),
          readActiveState(bus, BOOTC_FETCH, scope.cancellable),
        ]);

        if (scope.disposed || seq !== refreshSeq) {
          return;
        }

        const isInitial = !initialized;
        initialized = true;

        const nextState = evaluateUpdateState({
          bootcFinalize,
          ostreeFinalize,
          bootcFetchActiveState,
        });

        if (!updateStatesEqual(lastState, nextState)) {
          lastState = nextState;
          onChange(nextState, isInitial);
        }
      };

      const scheduleRefresh = scope.idle(() => {
        scope.spawn(refresh());
      });

      for (const unit of WATCHED_UNITS) {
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
