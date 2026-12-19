import Gio from "gi://Gio";
import GLib from "gi://GLib";

export function isCancelledError(error: unknown): boolean {
  return (
    error instanceof GLib.Error && error.matches(Gio.io_error_quark(), Gio.IOErrorEnum.CANCELLED)
  );
}

function runCleanup(cleanup: () => void): void {
  try {
    cleanup();
  } catch (error) {
    console.error(error);
  }
}

// LIFO cleanup scope paired with a Gio.Cancellable so disable() is a single dispose() call.
export class Scope {
  readonly cancellable = new Gio.Cancellable();
  readonly #cleanups: Array<() => void> = [];
  #disposed = false;

  get disposed(): boolean {
    return this.#disposed;
  }

  add(cleanup: () => void): void {
    if (this.#disposed) {
      runCleanup(cleanup);
      return;
    }
    this.#cleanups.push(cleanup);
  }

  acquire<T>(resource: T, release: (resource: T) => void): T {
    this.add(() => {
      release(resource);
    });
    return resource;
  }

  idle(callback: () => void): () => void {
    let idleId = 0;

    this.add(() => {
      if (idleId !== 0) {
        GLib.source_remove(idleId);
        idleId = 0;
      }
    });

    return () => {
      if (this.#disposed || idleId !== 0) {
        return;
      }
      idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        idleId = 0;
        if (!this.#disposed) {
          callback();
        }
        return GLib.SOURCE_REMOVE;
      });
    };
  }

  dbusSignal(
    bus: Gio.DBusConnection,
    sender: string,
    interfaceName: string,
    member: string,
    objectPath: string,
    arg0: string,
    callback: () => void,
  ): void {
    if (this.#disposed) {
      return;
    }

    const signalId = bus.signal_subscribe(
      sender,
      interfaceName,
      member,
      objectPath,
      arg0,
      Gio.DBusSignalFlags.NONE,
      callback,
    );
    this.add(() => {
      if (!bus.is_closed()) {
        bus.signal_unsubscribe(signalId);
      }
    });
  }

  // Calls back on any change to the file at path, including creation and deletion. The parent
  // directory doesn't need to exist yet.
  fileMonitor(path: string, callback: () => void): void {
    if (this.#disposed) {
      return;
    }

    const monitor = Gio.File.new_for_path(path).monitor_file(
      Gio.FileMonitorFlags.NONE,
      this.cancellable,
    );
    const handlerId = monitor.connect("changed", () => {
      callback();
    });
    this.add(() => {
      monitor.disconnect(handlerId);
      monitor.cancel();
    });
  }

  spawn(task: Promise<unknown>): void {
    void task.catch((error: unknown) => {
      if (!isCancelledError(error)) {
        console.error(error);
      }
    });
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.cancellable.cancel();

    while (this.#cleanups.length > 0) {
      const cleanup = this.#cleanups.pop();
      if (cleanup !== undefined) {
        runCleanup(cleanup);
      }
    }
  }
}
