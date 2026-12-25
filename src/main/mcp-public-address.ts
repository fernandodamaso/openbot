import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { WEBHOOK_ROUTE_ID_PATTERN } from "@openbot/contracts/signal-protocol/webhook-route";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Semaphore } from "effect";
import { z } from "zod";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { type McpOperationError, mcpCall, mcpFailure, toMcpOperationError } from "../backend/mcp-effects";
import { WebhookRouteConflict } from "./host-events-api";

const logger = createOpenBotLogger("openbot-mcp");
const READY_TIMEOUT_MS = 15_000;
const READY_CHECK_MS = 100;
const addressSchema = z.strictObject({ routeId: z.string().regex(WEBHOOK_ROUTE_ID_PATTERN), url: z.url() });

type Address = z.output<typeof addressSchema>;

export const CLOUD_SERVER_OWNER = "cloud-server";

export interface McpPublicAddressOptions {
  owner(): string | null;
  register(routeId: string): Effect.Effect<string, { readonly cause: unknown } | WebhookRouteConflict>;
  revoke(routeId: string): Effect.Effect<void, { readonly cause: unknown }>;
  acquire(): () => void;
  reconnect(): void;
  ready(): boolean;
}

export class McpPublicAddress {
  readonly #root: string;
  readonly #options: McpPublicAddressOptions;
  readonly #changes = Semaphore.makeUnsafe(1);
  #address: Address | null = null;
  #addressOwner: string | null = null;
  #release: (() => void) | null = null;

  constructor(root: string, options: McpPublicAddressOptions) {
    this.#root = root;
    this.#options = options;
  }

  available(): boolean {
    return this.owner() !== null;
  }

  owner(): string | null {
    const owner = this.#options.owner();
    if (owner === null || owner === CLOUD_SERVER_OWNER) return owner;
    return createHash("sha256").update(owner).digest("hex").slice(0, 32);
  }

  url(): string | null {
    return this.#addressOwner === this.owner() ? (this.#address?.url ?? null) : null;
  }

  serves(routeId: string): boolean {
    return this.#release !== null && this.#addressOwner === this.owner() && this.#address?.routeId === routeId;
  }

  readonly open = Effect.fn("McpPublicAddress.open")(
    function* (this: McpPublicAddress) {
      const owner = this.#followOwner();
      if (owner === null) return yield* unavailable();
      const address = yield* this.#register(owner);
      this.#hold();
      yield* this.#awaitReady();
      return address.url;
    },
    (operation) => this.#changes.withPermit(operation),
  ).bind(this);

  readonly resume = Effect.fn("McpPublicAddress.resume")(
    function* (this: McpPublicAddress) {
      const owner = this.#followOwner();
      if (owner === null) return;
      const held = this.#release !== null;
      this.#address ??= yield* this.#read(owner);
      if (this.#address) this.#hold();
      yield* this.#register(owner).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            this.#hold();
            if (held && !this.#options.ready()) this.#options.reconnect();
          }),
        ),
        Effect.ignore,
      );
    },
    (operation) => this.#changes.withPermit(operation),
  ).bind(this);

  readonly close = Effect.fn("McpPublicAddress.close")(
    function* (this: McpPublicAddress) {
      this.stop();
      const owner = this.#followOwner();
      if (owner === null) return;
      const address = this.#address ?? (yield* this.#read(owner));
      this.#address = null;
      if (!address) return;
      yield* this.#options.revoke(address.routeId).pipe(
        Effect.andThen(mcpCall(() => unlink(this.#file(owner)))),
        Effect.catch((failure) =>
          Effect.sync(() => logger.warn("The public MCP address was not removed yet.", toLogValue(failure.cause))),
        ),
      );
    },
    (operation) => this.#changes.withPermit(operation),
  ).bind(this);

  stop(): void {
    this.#release?.();
    this.#release = null;
  }

  #followOwner(): string | null {
    const owner = this.owner();
    if (owner !== this.#addressOwner) {
      this.stop();
      this.#address = null;
      this.#addressOwner = owner;
    }
    return owner;
  }

  #file(owner: string): string {
    return join(this.#root, owner === CLOUD_SERVER_OWNER ? "public-address.json" : `public-address-${owner}.json`);
  }

  #read(owner: string): Effect.Effect<Address | null> {
    return mcpCall(async () => addressSchema.parse(JSON.parse(await readFile(this.#file(owner), "utf8")))).pipe(
      Effect.orElseSucceed(() => null),
    );
  }

  readonly #register = Effect.fn("McpPublicAddress.register")(function* (
    this: McpPublicAddress,
    owner: string,
  ): Effect.fn.Return<Address, McpOperationError> {
    const saved = this.#address ?? (yield* this.#read(owner));
    const registered = yield* this.#registerRoute(saved?.routeId ?? newRouteId()).pipe(
      Effect.catch((failure) =>
        failure instanceof WebhookRouteConflict ? this.#registerRoute(newRouteId()) : Effect.fail(failure),
      ),
      Effect.tapError((failure) =>
        Effect.sync(() => logger.warn("The public MCP address was not registered.", toLogValue(failure))),
      ),
      Effect.mapError(unavailable),
    );
    if (this.owner() !== owner) return yield* unavailable();
    if (saved?.routeId !== registered.routeId || saved.url !== registered.url) {
      yield* mcpCall(() => mkdir(this.#root, { recursive: true, mode: 0o700 }));
      yield* writeFileAtomically(this.#file(owner), JSON.stringify(registered)).pipe(toMcpOperationError);
    }
    if (this.#release && this.#address?.routeId !== registered.routeId) this.#options.reconnect();
    this.#address = registered;
    return registered;
  });

  #registerRoute(routeId: string) {
    return this.#options.register(routeId).pipe(Effect.map((url): Address => ({ routeId, url })));
  }

  #hold(): void {
    if (this.#release) return;
    this.#release = this.#options.acquire();
  }

  #awaitReady(): Effect.Effect<void, McpOperationError> {
    return Effect.gen({ self: this }, function* () {
      while (!this.#options.ready()) yield* Effect.sleep(READY_CHECK_MS);
    }).pipe(Effect.timeout(READY_TIMEOUT_MS), Effect.mapError(unavailable));
  }
}

function unavailable(): McpOperationError {
  return mcpFailure(new Error(sourceText("error.mcp.publicAddressUnavailable")));
}

function newRouteId(): string {
  return `mcp-${randomBytes(24).toString("base64url")}`;
}
