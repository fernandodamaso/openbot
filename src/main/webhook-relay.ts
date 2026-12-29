import { MCP_RELAY_PATH } from "@openbot/contracts/signal-protocol/mcp-relay";
import { WEBHOOK_EVENTS_PATH } from "@openbot/contracts/signal-protocol/webhook-route";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Semaphore } from "effect";
import { type CentralAuthOperationError, hasAuthCode } from "./central-auth-effects";
import { HostEventsFailure, WebhookRouteConflict } from "./host-events-api";
import type { HostWebhookRelay } from "./host-events-service";
import type { SignalIngress } from "./signal-ingress";
import { webhookDomainUrl } from "./webhook-domain";

interface WebhookRelayAccount {
  registerWebhookRoute(hostId: string, routeId: string): Effect.Effect<void, CentralAuthOperationError>;
  revokeWebhookRoute(hostId: string, routeId: string): Effect.Effect<void, CentralAuthOperationError>;
  issueRemoteHostTicket(hostId: string): Effect.Effect<{ signalUrl: string }, CentralAuthOperationError>;
}

type WebhookHostRegistration = "registered" | "removed" | "unchanged";

export interface WebhookRelayOptions {
  account: WebhookRelayAccount;
  ingress: SignalIngress;
  hostId(): string | null;
  ensureHost(replaceCredential: boolean): Effect.Effect<WebhookHostRegistration>;
  connectAgain(): Effect.Effect<void, { readonly cause: unknown }>;
  domain(): string | null;
}

export class WebhookRelay implements HostWebhookRelay {
  readonly #options: WebhookRelayOptions;
  #release: (() => void) | null = null;
  #publicOrigin: { hostId: string; url: string } | null = null;
  #removed = false;
  #credentialReplaced = false;
  #refused = false;
  readonly #registration = Semaphore.makeUnsafe(1);

  constructor(options: WebhookRelayOptions) {
    this.#options = options;
  }

  connected(): boolean {
    return this.#options.ingress.webhookReady();
  }

  removed(): boolean {
    return this.#removed && !this.connected();
  }

  refused(): boolean {
    return this.#refused && !this.connected();
  }

  ensureHost(): Effect.Effect<void> {
    return this.#registration.withPermit(Effect.asVoid(this.#ensureHost(false)));
  }

  repairHost(refused: boolean): Effect.Effect<boolean> {
    return this.#registration.withPermit(
      Effect.suspend(() => {
        if (refused) this.#refused = this.#credentialReplaced;
        if (this.#removed || (refused && this.#refused)) return Effect.succeed(false);
        return this.#ensureHost(refused).pipe(
          Effect.tap((registered) =>
            Effect.sync(() => {
              if (refused) this.#credentialReplaced = registered;
            }),
          ),
        );
      }),
    );
  }

  hostConnected(): void {
    this.#removed = false;
    this.#refused = false;
  }

  credentialChanged(): void {
    if (!this.#removed) return;
    this.#forgetRefusal();
    this.#options.ingress.reconnect();
  }

  #forgetRefusal(): void {
    this.hostConnected();
    this.#credentialReplaced = false;
  }

  connectAgain(): Effect.Effect<void, { readonly cause: unknown }> {
    return this.#options.connectAgain().pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          this.#forgetRefusal();
          this.#options.ingress.reconnect();
        }),
      ),
    );
  }

  #ensureHost(replaceCredential: boolean): Effect.Effect<boolean> {
    return Effect.suspend(() => this.#options.ensureHost(replaceCredential)).pipe(
      Effect.map((registration) => {
        if (registration !== "unchanged") this.#removed = registration === "removed";
        return registration === "registered";
      }),
    );
  }

  setEnabled(enabled: boolean): void {
    if (enabled && !this.#release) this.#release = this.#options.ingress.acquireWebhooks();
    else if (!enabled && this.#release) {
      this.#release();
      this.#release = null;
    }
  }

  setAccountActive(active: boolean): void {
    this.#forgetRefusal();
    if (this.#release) this.#options.ingress.reconnect();
    if (!active) this.setEnabled(false);
  }

  refresh(): void {
    if (this.#release) this.#options.ingress.reconnect();
  }

  stop(): void {
    this.setEnabled(false);
    this.#options.ingress.handleWebhooks(null);
  }

  readonly registerRoute = Effect.fn("WebhookRelay.registerRoute")(function* (this: WebhookRelay, routeId: string) {
    const hostId = yield* this.#register(routeId);
    const domain = this.#options.domain();
    if (domain !== null) return webhookDomainUrl(domain, routeId);
    return `${yield* this.#origin(hostId)}${WEBHOOK_EVENTS_PATH}/${encodeURIComponent(routeId)}`;
  }).bind(this);

  readonly registerMcpRoute = Effect.fn("WebhookRelay.registerMcpRoute")(function* (
    this: WebhookRelay,
    routeId: string,
  ) {
    yield* this.ensureHost();
    const hostId = yield* this.#register(routeId);
    return `${yield* this.#origin(hostId)}${MCP_RELAY_PATH}/${encodeURIComponent(routeId)}`;
  }).bind(this);

  readonly #register = Effect.fn("WebhookRelay.register")(function* (this: WebhookRelay, routeId: string) {
    const hostId = yield* this.#host();
    const register = this.#options.account.registerWebhookRoute(hostId, routeId);
    yield* register.pipe(
      Effect.catch((failure) => {
        if (!hasAuthCode(failure, "host_unauthorized") || this.#removed) return Effect.fail(failure);
        return this.repairHost(true).pipe(Effect.andThen(register));
      }),
      Effect.mapError((failure) =>
        hasAuthCode(failure, "webhook_route_conflict") ? new WebhookRouteConflict() : failure,
      ),
    );
    this.#forgetRefusal();
    return hostId;
  });

  readonly #origin = Effect.fn("WebhookRelay.origin")(function* (this: WebhookRelay, hostId: string) {
    if (this.#publicOrigin?.hostId !== hostId) {
      const ticket = yield* this.#options.account.issueRemoteHostTicket(hostId);
      const url = new URL(ticket.signalUrl);
      url.protocol = url.protocol === "ws:" ? "http:" : "https:";
      this.#publicOrigin = { hostId, url: url.origin };
    }
    return this.#publicOrigin.url;
  });

  readonly revokeRoute = Effect.fn("WebhookRelay.revokeRoute")(function* (this: WebhookRelay, routeId: string) {
    const hostId = yield* this.#host();
    yield* this.#options.account.revokeWebhookRoute(hostId, routeId);
  }).bind(this);

  readonly #host = Effect.fn("WebhookRelay.host")(function* (this: WebhookRelay) {
    const hostId = this.#options.hostId();
    if (!hostId)
      return yield* new HostEventsFailure({ cause: new Error(sourceText("error.backend.webhookRouteUnavailable")) });
    return hostId;
  });
}
