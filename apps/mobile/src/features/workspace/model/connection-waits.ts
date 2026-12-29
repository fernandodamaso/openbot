import { sourceText } from "@openbot/i18n/source";
import type { RemoteRecoveryStatus } from "@openbot/team-client/remote-recovery";

const CONNECTION_STOPS = new Set([
  sourceText("error.remote.appInBackground"),
  sourceText("error.remote.serverDisconnected"),
  sourceText("error.remote.selectedServerOffline"),
  sourceText("error.remote.connectionDropped"),
  sourceText("error.remote.attachmentConnectionChanged"),
]);

export function isConnectionStop(error: Error | null): boolean {
  return error !== null && CONNECTION_STOPS.has(error.message);
}

export function stoppedInBackground(error: unknown): error is Error {
  return error instanceof Error && error.message === sourceText("error.remote.appInBackground");
}

export function stoppedBeforeSend(error: unknown): boolean {
  return error instanceof Error && error.message === sourceText("error.remote.selectedServerOffline");
}

export function* retryEvery(delayMs: number): Generator<number> {
  for (;;) yield delayMs;
}

export async function retryNotSent<T>(
  operation: () => Promise<T>,
  delaysMs: Iterable<number>,
  keepTrying: () => boolean = () => true,
): Promise<T> {
  for (const delay of delaysMs) {
    try {
      return await operation();
    } catch (error) {
      if (!stoppedBeforeSend(error) || !keepTrying()) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (!keepTrying()) throw error;
    }
  }
  return operation();
}

interface ConnectionWait {
  resolve: () => void;
  reject: (error: Error) => void;
}

export class ConnectionUnavailableError extends Error {}

export class ConnectionWaits {
  readonly #resuming = new Set<string>();
  readonly #phases = new Map<string, RemoteRecoveryStatus["phase"]>();
  readonly #waits = new Map<string, Set<ConnectionWait>>();

  whenConnected = (serverId: string): Promise<void> =>
    this.#resuming.has(serverId) ? this.whenOnlineAgain(serverId) : Promise.resolve();

  whenReady = (serverId: string): Promise<void> =>
    this.#phases.get(serverId) === "connecting" ? this.whenOnlineAgain(serverId) : this.whenConnected(serverId);

  whenReadyInApp = async (
    serverId: string,
    app: { untilActive: () => Promise<void>; checkServer: () => void },
  ): Promise<void> => {
    let ready = this.whenReady(serverId);
    for (;;) {
      try {
        return await ready;
      } catch (error) {
        if (!stoppedInBackground(error)) throw error;
        await app.untilActive();
        app.checkServer();
        const phase = this.#phases.get(serverId);
        if (phase === "suspended")
          throw new ConnectionUnavailableError(sourceText("error.remote.selectedServerOffline"));
        ready = phase === "online" ? this.whenConnected(serverId) : this.whenOnlineAgain(serverId);
      }
    }
  };

  whenOnlineAgain = (serverId: string): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const waits = this.#waits.get(serverId) ?? new Set();
      waits.add({ resolve, reject });
      this.#waits.set(serverId, waits);
    });

  setResuming(serverId: string, resuming: boolean): void {
    if (resuming) this.#resuming.add(serverId);
    else this.#resuming.delete(serverId);
  }

  setPhase(serverId: string, phase: RemoteRecoveryStatus["phase"]): void {
    this.#phases.set(serverId, phase);
  }

  settle = (serverId: string, error: Error | null): void => {
    const waits = this.#waits.get(serverId);
    if (!waits) return;
    this.#waits.delete(serverId);
    for (const wait of waits) {
      if (error) wait.reject(error);
      else wait.resolve();
    }
  };

  drop(serverId: string, error: Error): void {
    this.#resuming.delete(serverId);
    this.#phases.delete(serverId);
    this.settle(serverId, error);
  }

  dropAll(error: Error): void {
    for (const serverId of [...this.#waits.keys()]) this.settle(serverId, error);
    this.#resuming.clear();
    for (const [serverId, phase] of this.#phases) if (phase === "connecting") this.#phases.delete(serverId);
  }
}
