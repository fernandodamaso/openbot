import type { HostStatus, ServerSummary } from "@openbot/contracts/ipc";
import { Effect, Semaphore } from "effect";
import type { PhonePublishNoticeStore } from "./phone-publish-notice-store";
import { type RemoteWorkflowError, toRemoteWorkflowError } from "./remote-service-effects";

const MINUTE_MS = 60_000;
const CHECK_DELAYS_MS = [MINUTE_MS, 5 * MINUTE_MS, 15 * MINUTE_MS, 60 * MINUTE_MS, 120 * MINUTE_MS] as const;

type AccountServer = Pick<ServerSummary, "kind">;

interface WaitingPhoneHostOptions {
  accountId: () => string | null;
  host: {
    getStatus(): Pick<HostStatus, "configured" | "phase">;
    anyHostSaved(): boolean;
    publishFirstTime(): Effect.Effect<unknown, RemoteWorkflowError>;
  };
  savedServers: () => readonly AccountServer[];
  refreshServers: () => Effect.Effect<readonly AccountServer[], RemoteWorkflowError>;
  hasPhone: () => Effect.Effect<boolean, RemoteWorkflowError>;
  notices: PhonePublishNoticeStore;
  announce: () => void;
  now?: () => number;
}

export class WaitingPhoneHost {
  readonly #options: WaitingPhoneHostOptions;
  readonly #now: () => number;
  #accountId: string | null = null;
  #checks = 0;
  #nextCheckAt = 0;
  #unannounced: Set<string> | null = null;
  readonly #noticeAccess = Semaphore.makeUnsafe(1);

  constructor(options: WaitingPhoneHostOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  signedOut(): void {
    this.#accountId = null;
  }

  readonly check = Effect.fn("WaitingPhoneHost.check")(function* (
    this: WaitingPhoneHost,
  ): Effect.fn.Return<void, RemoteWorkflowError> {
    const accountId = this.#options.accountId();
    yield* this.announceWhenOnline();
    if (!accountId || this.#options.host.anyHostSaved() || hasRemoteServer(this.#options.savedServers())) return;
    yield* this.#changeUnannounced((unannounced) => unannounced.delete(accountId));
    if (!this.#isDue(accountId)) return;
    if (!(yield* this.#options.hasPhone())) return;
    if (hasRemoteServer(yield* this.#options.refreshServers())) return;
    if (accountId !== this.#options.accountId() || this.#options.host.anyHostSaved()) return;
    yield* this.#changeUnannounced((unannounced) => unannounced.add(accountId));
    yield* this.#options.host.publishFirstTime();
    if (this.#options.host.getStatus().configured) yield* this.announceWhenOnline();
    else yield* this.#changeUnannounced((unannounced) => unannounced.delete(accountId));
  }).bind(this);

  readonly announceWhenOnline = Effect.fn("WaitingPhoneHost.announceWhenOnline")(function* (this: WaitingPhoneHost) {
    yield* this.#changeUnannounced((unannounced) => {
      const accountId = this.#options.accountId();
      if (accountId === null || this.#options.host.getStatus().phase !== "online") return;
      if (unannounced.delete(accountId)) this.#options.announce();
    });
  }).bind(this);

  readonly #changeUnannounced = Effect.fn("WaitingPhoneHost.changeUnannounced")(function* (
    this: WaitingPhoneHost,
    change: (unannounced: Set<string>) => void,
  ) {
    yield* this.#noticeAccess.withPermit(
      Effect.gen({ self: this }, function* () {
        const { notices } = this.#options;
        if (this.#unannounced === null) {
          yield* notices.load();
          this.#unannounced = new Set(notices.get().accountIds);
        }
        const before = [...this.#unannounced];
        change(this.#unannounced);
        const accountIds = [...this.#unannounced];
        if (accountIds.join() !== before.join()) yield* notices.set({ accountIds });
      }).pipe(toRemoteWorkflowError),
    );
  }).bind(this);

  #isDue(accountId: string): boolean {
    if (accountId !== this.#accountId) {
      this.#accountId = accountId;
      this.#checks = 0;
      this.#nextCheckAt = 0;
    }
    const now = this.#now();
    if (now < this.#nextCheckAt) return false;
    this.#nextCheckAt = now + (CHECK_DELAYS_MS[Math.min(this.#checks, CHECK_DELAYS_MS.length - 1)] ?? 0);
    this.#checks += 1;
    return true;
  }
}

function hasRemoteServer(servers: readonly AccountServer[]): boolean {
  return servers.some((server) => server.kind === "remote");
}
