import { randomBytes } from "node:crypto";
import { connect, createServer } from "node:net";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { RUNNER_ROUTES } from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Deferred, Effect, Fiber, Schema } from "effect";
import { type RunnerFailure, runnerIO } from "../../backend/runners/runner-failure";
import {
  doorAnswerProof,
  doorHelloProof,
  doorRequestProof,
  RUNNER_HELLO_PATH,
  RUNNER_HOME_HEADER,
  RUNNER_NONCE_HEADER,
  RUNNER_PROOF_HEADER,
  runnerDoorKey,
  sameText,
} from "../runner-door";
import {
  endSsh,
  refusalIn,
  refusesHostKey,
  type SshLaunch,
  type SshRefusal,
  type SshTarget,
  sshAddress,
  sshArguments,
  sshFailed,
  sshStopped,
} from "./ssh-command";

const logger = createOpenBotLogger("runner-ssh");

const READY_LIMIT_MS = 20_000;
const FORWARD_LIMIT_MS = 60_000;
const READY_POLL_MS = 150;
const HELLO_TIMEOUT_MS = 5_000;
const QUIET_CHECK_MS = 500;
const QUIET_IDLE_MS = 10_000;
const QUIET_READ_MS = 3_000;
const QUIET_REQUEST_MS = 1_000;
const SILENT_LIMIT_MS = 2_000;
const SILENT_LIMIT_MAX_MS = 15_000;
const SILENT_LIMIT_HELLOS = 5;
const SLOW_UPLOAD_BYTES_PER_MS = 256;
const PROOF_KEPT_MS = 1_000;
const RETRY_FIRST_MS = 250;
const RETRY_MAX_MS = 5 * 60_000;
const STABLE_MS = 5_000;
const HOLD_COMMAND = "cat || findstr x";
const ERRORS_KEPT = 16_000;

export interface SshDoor {
  readonly port: number;
  readonly token: string;
  readonly hostKeys: readonly string[];
}

export interface SshTunnelOptions {
  readonly target: SshTarget;
  readonly homeId: string;
  readonly launch: SshLaunch;
  readonly launchOnlyFor: (hostKeys: readonly string[]) => Effect.Effect<SshLaunch, RunnerFailure>;
  readonly door: () => SshDoor;
  readonly doorRefused: () => Effect.Effect<boolean>;
  readonly changed: () => void;
  readonly readyLimitMs?: number;
}

export class SshRequestFailed extends Schema.TaggedError<SshRequestFailed>()("SshRequestFailed", {
  message: Schema.String,
  status: Schema.NullOr(Schema.Number),
}) {}

function requestFailed(message: string, status: number | null): SshRequestFailed {
  return new SshRequestFailed({ message, status });
}

interface OpenDoor {
  readonly port: number;
  readonly door: SshDoor;
  readonly challenge: string;
  readonly provenAt: number;
  readonly lost: AbortController;
}

type Hello = { readonly state: "ready"; readonly challenge: string } | { readonly state: "refused" | "silent" };

function reservePort(): Effect.Effect<number, RunnerFailure> {
  return runnerIO(
    () =>
      new Promise<number>((resolve, reject) => {
        const server = createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          server.close(() =>
            address && typeof address !== "string" ? resolve(address.port) : reject(new Error("No free port.")),
          );
        });
      }),
  );
}

function lostPort(errors: string, port: number): boolean {
  return new RegExp(`(?:\\]:|port:? )${port}\\b`, "u").test(errors);
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    const answer = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => answer(true));
    socket.once("error", () => answer(false));
  });
}

function newNonce(): string {
  return randomBytes(16).toString("hex");
}

async function textOf(response: Response, heard: () => void): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const piece of response.body ?? []) {
    heard();
    text += decoder.decode(piece, { stream: true });
  }
  return text + decoder.decode();
}

async function sayHello(port: number, homeId: string, door: SshDoor, limitMs = HELLO_TIMEOUT_MS): Promise<Hello> {
  const nonce = newNonce();
  try {
    const response = await fetch(`http://127.0.0.1:${port}${RUNNER_HELLO_PATH}?home=${homeId}&nonce=${nonce}`, {
      signal: AbortSignal.timeout(limitMs),
      redirect: "error",
    });
    const answer = await response.json().catch(() => null);
    const proofs = isDynamicRecord(answer) && Array.isArray(answer.proofs) ? answer.proofs.filter(isString) : [];
    const challenge = isDynamicRecord(answer) && isString(answer.challenge) ? answer.challenge : "";
    const expected = doorHelloProof(runnerDoorKey(door.token), { port: door.port, challenge }, nonce);
    return proofs.some((proof) => sameText(proof, expected)) ? { state: "ready", challenge } : { state: "refused" };
  } catch {
    return { state: "silent" };
  }
}

export class SshTunnel {
  readonly target: SshTarget;
  readonly #options: SshTunnelOptions;
  #running: Fiber.Fiber<void> | null = null;
  #open: OpenDoor | null = null;
  #problem: string | null = null;
  #renewed = false;
  #refused: { readonly refusal: SshRefusal; readonly again: Deferred.Deferred<void> } | null = null;
  #checksRunnerKeys = false;
  #askedForKeys = false;
  #wake = Deferred.makeUnsafe<void>();
  readonly #inFlight = { reads: 0, requests: 0, uploadBytes: 0 };
  #openedAt: number | null = null;
  #heardAt = 0;
  #helloMs = 0;

  constructor(options: SshTunnelOptions) {
    this.#options = options;
    this.target = options.target;
  }

  get up(): boolean {
    return this.#open !== null;
  }

  get problem(): string | null {
    return this.#open === null ? this.#problem : null;
  }

  get refused(): boolean {
    return this.#refused !== null;
  }

  retry(): void {
    const refused = this.#refused;
    if (!refused) return;
    this.#refused = null;
    this.#problem = null;
    this.#checksRunnerKeys = false;
    this.#askedForKeys = false;
    Deferred.doneUnsafe(refused.again, Effect.void);
    this.#options.changed();
  }

  start(): void {
    this.#running ??= Effect.runFork(this.#keepOpen());
  }

  stop(): Effect.Effect<void> {
    const running = this.#running;
    this.#running = null;
    return running ? Fiber.interrupt(running).pipe(Effect.asVoid) : Effect.void;
  }

  wake(): void {
    if (refusesHostKey(this.#refused?.refusal ?? null)) this.retry();
    const waiting = this.#wake;
    this.#wake = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(waiting, Effect.void);
  }

  request(path: string, body: string, timeoutMs: number): Effect.Effect<string, SshRequestFailed> {
    return Effect.tryPromise({
      try: async (signal) => {
        const open = await this.#proven();
        if (!open) throw this.#noAnswer();
        const { status, text } = await this.#exchange(open, path, body, [signal, AbortSignal.timeout(timeoutMs)]).catch(
          (error: unknown) => {
            if (!signal.aborted) this.#doubt(open);
            throw error;
          },
        );
        this.#prove(open, open.challenge);
        if (status >= 200 && status < 300) return text;
        const answer = JSON.parse(text);
        throw requestFailed(
          isDynamicRecord(answer) && isString(answer.error) ? answer.error : `HTTP ${status}`,
          status,
        );
      },
      catch: (cause) => {
        if (cause instanceof SshRequestFailed) return cause;
        logger.info("A request over SSH to a runner did not get an answer.", { error: toLogValue(cause) });
        return this.#noAnswer();
      },
    });
  }

  async #exchange(open: OpenDoor, path: string, body: string, signals: readonly AbortSignal[]) {
    const kind = path === RUNNER_ROUTES.read ? "reads" : "requests";
    this.#inFlight[kind] += 1;
    this.#inFlight.uploadBytes += body.length;
    try {
      return await this.#post(open, path, body, signals);
    } finally {
      this.#inFlight[kind] -= 1;
      this.#inFlight.uploadBytes -= body.length;
    }
  }

  #quietLimit(): number {
    if (this.#inFlight.requests > 0) return QUIET_REQUEST_MS;
    return this.#inFlight.reads > 0 ? QUIET_READ_MS : QUIET_IDLE_MS;
  }

  #silentLimit(): number {
    const usual = Math.max(SILENT_LIMIT_MS, this.#helloMs * SILENT_LIMIT_HELLOS);
    return Math.min(SILENT_LIMIT_MAX_MS, usual + this.#inFlight.uploadBytes / SLOW_UPLOAD_BYTES_PER_MS);
  }

  async #post(open: OpenDoor, path: string, body: string, signals: readonly AbortSignal[]) {
    const key = runnerDoorKey(open.door.token);
    const place = { port: open.door.port, challenge: open.challenge };
    const nonce = newNonce();
    const response = await fetch(`http://127.0.0.1:${open.port}${path}`, {
      method: "POST",
      body,
      redirect: "error",
      headers: {
        "content-type": "application/json",
        authorization: doorRequestProof(key, place, { path, nonce, body }),
        [RUNNER_HOME_HEADER]: this.#options.homeId,
        [RUNNER_NONCE_HEADER]: nonce,
      },
      signal: AbortSignal.any([...signals, open.lost.signal]),
    });
    const { status } = response;
    const text = await textOf(response, () => {
      this.#heardAt = Date.now();
    });
    const proof = response.headers.get(RUNNER_PROOF_HEADER) ?? "";
    if (!sameText(proof, doorAnswerProof(key, place, { path, nonce, status, text })))
      throw new Error("The answer has no valid proof.");
    return { status, text };
  }

  async #proven(): Promise<OpenDoor | null> {
    const open = this.#open;
    if (!open || Date.now() - open.provenAt < PROOF_KEPT_MS) return open;
    const hello = await sayHello(open.port, this.#options.homeId, open.door, this.#silentLimit());
    if (hello.state === "ready") return this.#prove(open, hello.challenge);
    this.#doubt(open);
    return null;
  }

  #prove(open: OpenDoor, challenge: string): OpenDoor {
    const proven = { ...open, challenge, provenAt: Date.now() };
    if (this.#open?.lost === open.lost) this.#open = proven;
    this.#heardAt = proven.provenAt;
    return proven;
  }

  #doubt(open: OpenDoor): void {
    if (this.#open?.lost !== open.lost) return;
    this.#open = null;
    this.wake();
  }

  #noAnswer(): SshRequestFailed {
    return requestFailed(sourceText("error.runner.sshNoAnswer", { address: sshAddress(this.target) }), null);
  }

  readonly #keepOpen = Effect.fn("SshTunnel.keepOpen")(function* (this: SshTunnel) {
    for (let wait = RETRY_FIRST_MS; ; wait = Math.min(wait * 2, RETRY_MAX_MS)) {
      this.#openedAt = null;
      const renewedBefore = this.#renewed;
      this.#renewed = false;
      const failure = yield* this.#once().pipe(Effect.as(null), Effect.catch(Effect.succeed), Effect.scoped);
      const refusal = failure && refusalIn(failure);
      if (refusesHostKey(refusal) && (yield* this.#useRunnerKeys())) {
        wait = RETRY_FIRST_MS / 2;
        continue;
      }
      if (refusal) this.#refused = { refusal, again: Deferred.makeUnsafe<void>() };
      if (failure) this.#failed(failure);
      if (this.#refused) {
        yield* Deferred.await(this.#refused.again);
        wait = RETRY_FIRST_MS / 2;
        continue;
      }
      const wasStable = this.#openedAt !== null && Date.now() - this.#openedAt >= STABLE_MS;
      if (wasStable || (this.#renewed && !renewedBefore)) wait = RETRY_FIRST_MS;
      const woken = yield* Effect.raceFirst(
        Effect.sleep(wait * (0.5 + Math.random() / 2)).pipe(Effect.as(false)),
        this.#woken().pipe(Effect.as(true)),
      );
      if (woken) wait = RETRY_FIRST_MS;
    }
  });

  readonly #useRunnerKeys = Effect.fn("SshTunnel.useRunnerKeys")(function* (this: SshTunnel) {
    const known = this.#options.door().hostKeys;
    if (known.length > 0 && !this.#checksRunnerKeys) {
      this.#checksRunnerKeys = true;
      return true;
    }
    if (this.#askedForKeys) return false;
    this.#askedForKeys = true;
    if (!(yield* this.#options.doorRefused())) return false;
    const { hostKeys } = this.#options.door();
    if (hostKeys.length === 0 || hostKeys.join() === known.join()) return false;
    this.#checksRunnerKeys = true;
    return true;
  });

  #woken(): Effect.Effect<void> {
    return Effect.suspend(() => Deferred.await(this.#wake));
  }

  #failed({ cause }: RunnerFailure): void {
    const problem = cause instanceof Error ? cause.message : String(cause);
    if (problem === this.#problem && !this.#refused) return;
    this.#problem = problem;
    logger.warn("An SSH connection to a runner did not open.", { problem });
    this.#options.changed();
  }

  readonly #once = Effect.fn("SshTunnel.once")(function* (this: SshTunnel) {
    const { target, homeId } = this.#options;
    const door = this.#options.door();
    const launch = this.#checksRunnerKeys ? yield* this.#options.launchOnlyFor(door.hostKeys) : this.#options.launch;
    const port = yield* reservePort();
    let errors = "";
    let opened = false;
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        launch(
          sshArguments(
            target,
            ["Compression=yes", `LocalForward=127.0.0.1:${port} 127.0.0.1:${door.port}`],
            [HOLD_COMMAND],
          ),
        ),
      ),
      (started) => Effect.sync(() => endSsh(started)),
    );
    child.stdout?.resume();
    child.stdin?.on("error", () => undefined);
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      errors = (errors + chunk).slice(-ERRORS_KEPT);
    });
    const ended = Effect.callback<never, RunnerFailure>((resume) => {
      const done = () => resume(sshStopped(target, errors, opened));
      const missing = () => resume(sshFailed(sourceText("error.runner.sshMissing")));
      child.once("error", missing);
      child.once("close", done);
      if (child.exitCode !== null || child.signalCode !== null) done();
      return Effect.sync(() => {
        child.off("error", missing);
        child.off("close", done);
      });
    });
    const serve = Effect.gen({ self: this }, function* () {
      const hello = Effect.promise(() => sayHello(port, homeId, door));
      const forwardBy = Date.now() + FORWARD_LIMIT_MS;
      while (!(yield* Effect.promise(() => accepts(port))) && Date.now() < forwardBy) {
        if (lostPort(errors, port)) return yield* sshStopped(target, errors);
        yield* Effect.sleep(READY_POLL_MS);
      }
      const readyBy = Date.now() + (this.#options.readyLimitMs ?? READY_LIMIT_MS);
      let askedAt = Date.now();
      let answer = yield* hello;
      while (answer.state === "silent" && Date.now() < readyBy) {
        yield* Effect.sleep(READY_POLL_MS);
        askedAt = Date.now();
        answer = yield* hello;
      }
      if (answer.state !== "ready") {
        this.#renewed = yield* this.#options.doorRefused();
        return yield* sshFailed(sourceText("error.runner.sshNoAnswer", { address: sshAddress(target) }));
      }
      const { challenge } = answer;
      const lost = new AbortController();
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const provenAt = Date.now();
          opened = true;
          this.#openedAt = provenAt;
          this.#askedForKeys = false;
          this.#open = { port, door, challenge, provenAt, lost };
          this.#heardAt = provenAt;
          this.#helloMs = provenAt - askedAt;
          this.#problem = null;
          logger.info("Opened an SSH connection to a runner.");
          this.#options.changed();
        }),
        () =>
          Effect.sync(() => {
            this.#open = null;
            lost.abort(new Error("The SSH connection closed."));
            this.#options.changed();
          }),
      );
      for (;;) {
        const woken = yield* Effect.raceFirst(
          Effect.sleep(QUIET_CHECK_MS).pipe(Effect.as(false)),
          this.#woken().pipe(Effect.as(true)),
        );
        if (!woken && Date.now() - this.#heardAt < this.#quietLimit()) continue;
        const checkedAt = Date.now();
        const beat = yield* Effect.promise(() => sayHello(port, homeId, door, this.#silentLimit()));
        if (beat.state === "refused") {
          this.#renewed = yield* this.#options.doorRefused();
          break;
        }
        if (beat.state !== "ready") {
          if (this.#heardAt > checkedAt) continue;
          break;
        }
        this.#heardAt = Date.now();
        this.#open = { port, door, challenge: beat.challenge, provenAt: this.#heardAt, lost };
      }
      logger.info("An SSH connection to a runner stopped answering. OpenBot opens it again.");
    });
    yield* Effect.raceFirst(serve, ended);
  });
}
