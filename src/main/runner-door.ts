import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isString } from "@openbot/contracts/runtime-values";
import { RUNNER_CODECS, type RunnerDoorAnswer } from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect } from "effect";
import { runCauseEffect } from "../backend/effect-boundary";
import type { RunnerHost } from "../backend/runners/runner-process-host";
import type { RunnerStore } from "../backend/runners/runner-store";
import { readBodyWithin } from "./http-body";
import { listenLoopback } from "./listen-loopback";
import { HttpError } from "./team-api/http-error";
import { JSON_LIMIT } from "./team-api/request-helpers";
import { type RunnerDoors, routeRunner } from "./team-api/route-runner";

const logger = createOpenBotLogger("runner-door");
const TRIAL_MS = 2 * 60_000;
const NONCES_KEPT = 50_000;
const NONCE = /^[a-f0-9]{32}$/u;

export const RUNNER_HELLO_PATH = "/hello";
export const RUNNER_HOME_HEADER = "x-openbot-home";
export const RUNNER_NONCE_HEADER = "x-openbot-nonce";
export const RUNNER_PROOF_HEADER = "x-openbot-proof";

export function runnerDoorKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newToken(): string {
  return randomBytes(32).toString("hex");
}

export interface DoorPlace {
  readonly port: number;
  readonly challenge: string;
}

export function doorHelloProof(key: string, { port, challenge }: DoorPlace, nonce: string): string {
  return createHmac("sha256", key).update(`hello\n${port}\n${challenge}\n${nonce}`).digest("hex");
}

export interface DoorRequest {
  readonly path: string;
  readonly nonce: string;
  readonly body: string | Buffer;
}

export function doorRequestProof(key: string, { port, challenge }: DoorPlace, request: DoorRequest): string {
  const { path, nonce, body } = request;
  return createHmac("sha256", key)
    .update(`request\n${port}\n${challenge}\n${path}\n${nonce}\n`)
    .update(body)
    .digest("hex");
}

export interface DoorAnswer {
  readonly path: string;
  readonly nonce: string;
  readonly status: number;
  readonly text: string;
}

export function doorAnswerProof(key: string, { port, challenge }: DoorPlace, answer: DoorAnswer): string {
  const { path, nonce, status, text } = answer;
  return createHmac("sha256", key)
    .update(`answer\n${port}\n${challenge}\n${path}\n${nonce}\n${status}\n${text}`)
    .digest("hex");
}

export function sameText(left: string, right: string): boolean {
  const [one, two] = [Buffer.from(left), Buffer.from(right)];
  return one.length === two.length && timingSafeEqual(one, two);
}

interface RunnerDoorOptions {
  readonly host: RunnerHost;
  readonly store: RunnerStore;
  readonly ownerId: () => string | null;
  readonly hostKeys: () => Promise<string[]>;
}

export class RunnerDoor implements RunnerDoors {
  readonly #options: RunnerDoorOptions;
  #server: Server | null = null;
  #port: Promise<number> | null = null;
  #challenge = "";
  readonly #usedNonces = new Set<string>();
  readonly #trials = new Map<string, { readonly key: string; readonly timer: ReturnType<typeof setTimeout> }>();
  #stopWatching: (() => void) | null = null;

  constructor(options: RunnerDoorOptions) {
    this.#options = options;
  }

  async restore(): Promise<void> {
    this.#stopWatching ??= this.#options.store.onChanged(() => this.#closeUnused());
    if (this.#options.store.hasDoors) await this.#listen();
  }

  async use(homeId: string, inUse: boolean): Promise<void> {
    await runCauseEffect(this.#options.store.setUsedBy(homeId, inUse));
    if (!inUse) await Effect.runPromise(this.#options.host.endHome(homeId));
  }

  async open(homeId: string): Promise<RunnerDoorAnswer> {
    const ownerId = this.#options.ownerId();
    if (ownerId === null) throw new HttpError(403, sourceText("error.runner.ownerOnly"));
    if (!this.#options.store.isUsedBy(homeId)) throw new HttpError(409, sourceText("error.runner.off"));
    const port = await this.#listen();
    const token = newToken();
    await runCauseEffect(this.#options.store.setDoor(homeId, { key: runnerDoorKey(token), ownerId }));
    return { port, token, hostKeys: await this.#options.hostKeys() };
  }

  async openTrial(homeId: string): Promise<RunnerDoorAnswer> {
    const port = await this.#listen();
    const token = newToken();
    this.#endTrial(homeId);
    const timer = setTimeout(() => {
      this.#endTrial(homeId);
      this.#closeUnused();
    }, TRIAL_MS);
    timer.unref();
    this.#trials.set(homeId, { key: runnerDoorKey(token), timer });
    return { port, token, hostKeys: await this.#options.hostKeys() };
  }

  close(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
    for (const homeId of [...this.#trials.keys()]) this.#endTrial(homeId);
    this.#stopListening();
  }

  #endTrial(homeId: string): void {
    clearTimeout(this.#trials.get(homeId)?.timer);
    this.#trials.delete(homeId);
  }

  #closeUnused(): void {
    if (this.#trials.size === 0 && !this.#options.store.hasDoors) this.#stopListening();
  }

  #stopListening(): void {
    this.#server?.close();
    this.#server?.closeAllConnections();
    this.#server = null;
    this.#port = null;
  }

  #listen(): Promise<number> {
    this.#port ??= this.#start().catch((error: unknown) => {
      this.#port = null;
      throw error;
    });
    return this.#port;
  }

  async #start(): Promise<number> {
    const { store } = this.#options;
    const server = createServer((request, response) => void this.#handle(request, response));
    const port = await listenLoopback(
      server,
      () => new Error(sourceText("error.team.bindFailed")),
      store.doorPort ?? undefined,
    );
    this.#server = server;
    this.#renewChallenge();
    await runCauseEffect(store.setDoorPort(port));
    return port;
  }

  #renewChallenge(): void {
    this.#challenge = newToken();
    this.#usedNonces.clear();
  }

  #useNonce(nonce: string): boolean {
    if (this.#usedNonces.has(nonce)) return false;
    this.#usedNonces.add(nonce);
    if (this.#usedNonces.size >= NONCES_KEPT) this.#renewChallenge();
    return true;
  }

  async #place(): Promise<DoorPlace> {
    return { port: await this.#listen(), challenge: this.#challenge };
  }

  #keyOf(homeId: string | null): string | null {
    const door = homeId === null ? null : this.#options.store.door(homeId);
    return door !== null && door.ownerId === this.#options.ownerId() ? door.key : null;
  }

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = URL.parse(request.url ?? "/", "http://127.0.0.1");
    let proofOf: ((status: number, text: string) => string) | null = null;
    const json = (status: number, value: unknown) => {
      if (!response.headersSent && !response.destroyed) {
        const text = JSON.stringify(value);
        response.writeHead(status, {
          "content-type": "application/json",
          "cache-control": "no-store",
          ...(proofOf ? { [RUNNER_PROOF_HEADER]: proofOf(status, text) } : {}),
        });
        response.end(text);
      }
      return "handled" as const;
    };
    try {
      if (!url) throw new HttpError(400, sourceText("error.team.requestFailed"));
      if (request.method === "GET" && url.pathname === RUNNER_HELLO_PATH) {
        const homeId = url.searchParams.get("home");
        const keys = [this.#keyOf(homeId), this.#trials.get(homeId ?? "")?.key].filter(isString);
        const nonce = url.searchParams.get("nonce") ?? "";
        if (keys.length === 0 || !NONCE.test(nonce)) throw new HttpError(401, sourceText("error.runner.ownerOnly"));
        const place = await this.#place();
        json(200, { challenge: place.challenge, proofs: keys.map((key) => doorHelloProof(key, place, nonce)) });
        return;
      }
      const header = request.headers[RUNNER_HOME_HEADER];
      const homeId = typeof header === "string" ? header : null;
      const key = this.#keyOf(homeId);
      const proof = request.headers.authorization ?? "";
      const nonce = request.headers[RUNNER_NONCE_HEADER];
      if (homeId === null || key === null || typeof nonce !== "string" || !NONCE.test(nonce))
        throw new HttpError(401, sourceText("error.runner.ownerOnly"));
      const path = url.pathname;
      const body = await readBodyWithin(request, JSON_LIMIT);
      if (body === null) throw new HttpError(413, sourceText("error.team.requestTooLarge"));
      const place = await this.#place();
      if (!sameText(proof, doorRequestProof(key, place, { path, nonce, body })) || !this.#useNonce(nonce))
        throw new HttpError(401, sourceText("error.runner.ownerOnly"));
      proofOf = (status, text) => doorAnswerProof(key, place, { path, nonce, status, text });
      const outcome = await routeRunner(
        {
          request,
          response,
          url,
          method: request.method ?? "",
          member: { role: "owner" },
          json: (status, value) => json(status, RUNNER_CODECS.get(url.pathname)?.response(status, value) ?? value),
        },
        this.#options.host,
        this,
        { homeId, body },
      );
      if (outcome !== "handled") throw new HttpError(404, sourceText("error.team.requestFailed"));
    } catch (error) {
      if (!(error instanceof HttpError)) logger.warn("A runner request failed.", { error: toLogValue(error) });
      const status = error instanceof HttpError ? error.status : 500;
      json(status, { error: error instanceof HttpError ? error.message : sourceText("error.team.requestFailed") });
    }
  }
}
