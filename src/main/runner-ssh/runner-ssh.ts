import { dirname, join } from "node:path";
import type {
  AddRunnerSshInput,
  RunnerSshAdded,
  RunnerSshProgress,
  RunnerSshRoute,
  RunnerUnknownHost,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { decodeRunnerDoorAnswer, isRunnerHostKey, RUNNER_ROUTES } from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Fiber, Result, Semaphore } from "effect";
import { writeJsonFileAtomically } from "../../backend/atomic-json-file";
import { type RunnerFailure, runnerSync, toRunnerFailure } from "../../backend/runners/runner-failure";
import { readVersionedJsonFile, type VersionedJsonFormat } from "../../backend/versioned-json-store";
import type { SecretStorageCipher } from "../secret-storage-cipher";
import {
  launchSsh,
  parseSshAddress,
  refusalIn,
  refusesHostKey,
  type SshLaunch,
  type SshTarget,
  sshAddress,
  sshFailed,
} from "./ssh-command";
import { hostKeyFingerprint, SshHostKeys } from "./ssh-host-keys";
import { installOpenBot, probeComputer, type SshComputer } from "./ssh-install";
import { type SshDoor, SshTunnel } from "./ssh-tunnel";

export const RUNNER_SSH_FILE = "openbot-runner-ssh-v1.json";
const HOST_KEYS_FOLDER = "runner-ssh-host-keys";

const logger = createOpenBotLogger("runner-ssh");
const TRIAL_MS = 75_000;
const TRIAL_READY_MS = 4_000;
const TRIAL_POLL_MS = 100;
const ONLINE_LIMIT_MS = 4 * 60_000;
const ONLINE_POLL_MS = 3_000;
const KNOWN_SERVER_LIMIT_MS = 45_000;
const DIRECTORY_REFRESH_MS = 8_000;

interface ReachedComputer {
  readonly computer: SshComputer;
  readonly launch: SshLaunch;
  readonly hostKeys: readonly string[];
}

interface SavedRoute {
  readonly address: string;
  readonly door: string;
}

const ROUTES_FORMAT: VersionedJsonFormat<Map<string, SavedRoute>> = {
  current: 1,
  releases: { 1: decodeRoutes },
  keepLastGood: true,
};

function decodeRoutes(file: DynamicRecord): Map<string, SavedRoute> {
  if (!isDynamicRecord(file.routes)) throw new Error("Invalid SSH settings.");
  return new Map(
    Object.entries(file.routes).flatMap(([serverId, route]) =>
      isDynamicRecord(route) && isString(route.address) && isString(route.door)
        ? [[serverId, { address: route.address, door: route.door }]]
        : [],
    ),
  );
}

interface RunnerSshServer {
  readonly id: string;
  readonly online: boolean;
  readonly supported: boolean;
}

export interface RunnerSshOptions {
  readonly path: string;
  readonly cipher: SecretStorageCipher;
  readonly homeId: () => string;
  readonly launch?: SshLaunch;
  readonly servers: () => readonly RunnerSshServer[];
  readonly request: <Answer>(
    serverId: string,
    path: string,
    body: unknown,
    decode: (value: unknown) => Answer,
  ) => Effect.Effect<Answer, RunnerFailure>;
  readonly refreshServers: () => void;
  readonly createClaim: () => Effect.Effect<string, RunnerFailure>;
  readonly installScript: () => Effect.Effect<string, RunnerFailure>;
}

interface TrustedDoor {
  readonly door: SshDoor;
  readonly trusted: readonly string[];
}

function withTrusted(door: SshDoor, trusted: readonly string[]): SshDoor {
  return { ...door, hostKeys: [...new Set([...door.hostKeys, ...trusted])] };
}

interface Route {
  readonly tunnel: SshTunnel;
  readonly trusted: readonly string[];
  door: SshDoor;
}

export class RunnerSsh {
  readonly #options: RunnerSshOptions;
  readonly #launch: SshLaunch;
  readonly #hostKeys: SshHostKeys;
  readonly #routes = new Map<string, Route>();
  readonly #listeners = new Set<() => void>();
  readonly #progressListeners = new Set<(progress: RunnerSshProgress) => void>();
  readonly #writes = Semaphore.makeUnsafe(1);
  readonly #adds = Semaphore.makeUnsafe(1);
  readonly #connecting = new Set<string>();
  #online: ReadonlySet<string> = new Set();
  #saved = new Map<string, SavedRoute>();
  #writePath: string;
  #adding: Fiber.Fiber<RunnerSshAdded, RunnerFailure> | null = null;

  constructor(options: RunnerSshOptions) {
    this.#options = options;
    this.#launch = options.launch ?? launchSsh;
    this.#hostKeys = new SshHostKeys(join(dirname(options.path), HOST_KEYS_FOLDER), this.#launch);
    this.#writePath = options.path;
  }

  readonly initialize = Effect.fn("RunnerSsh.initialize")(function* (this: RunnerSsh) {
    const loaded = yield* readVersionedJsonFile(this.#options.path, ROUTES_FORMAT);
    this.#writePath = loaded.writePath;
    if (loaded.value) this.#saved = loaded.value;
  }).bind(this);

  serversChanged(): void {
    const owned = new Set(this.#options.servers().map(({ id }) => id));
    for (const [serverId, route] of this.#routes)
      if (!owned.has(serverId)) {
        this.#routes.delete(serverId);
        Effect.runFork(route.tunnel.stop());
      }
    for (const [serverId, saved] of this.#saved) {
      if (!owned.has(serverId) || this.#routes.has(serverId)) continue;
      const read = this.#readDoor(saved);
      const target = parseSshAddress(saved.address);
      if (read && target) this.#keep(serverId, target, read);
    }
    const before = this.#online;
    this.#online = new Set(this.#options.servers().flatMap(({ id, online }) => (online ? [id] : [])));
    for (const id of this.#online) if (!before.has(id)) this.#routes.get(id)?.tunnel.wake();
  }

  wake(): void {
    for (const { tunnel } of this.#routes.values()) tunnel.wake();
  }

  retry(serverId: string): void {
    this.#routes.get(serverId)?.tunnel.retry();
  }

  isUp(serverId: string): boolean {
    return this.#routes.get(serverId)?.tunnel.up === true;
  }

  tunnel(serverId: string): SshTunnel | null {
    const tunnel = this.#routes.get(serverId)?.tunnel;
    return tunnel?.up ? tunnel : null;
  }

  list(): RunnerSshRoute[] {
    return [...this.#routes].map(([serverId, { tunnel }]) => ({
      serverId,
      address: sshAddress(tunnel.target),
      connected: tunnel.up,
      problem: tunnel.problem,
      refused: tunnel.refused,
    }));
  }

  onChanged(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  onProgress(listener: (progress: RunnerSshProgress) => void): () => void {
    this.#progressListeners.add(listener);
    return () => this.#progressListeners.delete(listener);
  }

  readonly disconnect = Effect.fn("RunnerSsh.disconnect")(function* (this: RunnerSsh, serverId: string) {
    const route = this.#routes.get(serverId);
    this.#routes.delete(serverId);
    this.#saved.delete(serverId);
    if (route) yield* route.tunnel.stop();
    yield* this.#save();
    this.#changed();
  }).bind(this);

  add(input: AddRunnerSshInput): Effect.Effect<RunnerSshAdded, RunnerFailure> {
    return this.#adds.withPermit(
      Effect.gen({ self: this }, function* () {
        const adding = Effect.runFork(this.#add(input));
        this.#adding = adding;
        return yield* Fiber.join(adding).pipe(Effect.onInterrupt(() => Fiber.interrupt(adding)));
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.#adding = null;
          }),
        ),
      ),
    );
  }

  cancelAdd(): void {
    if (this.#adding) Effect.runFork(Fiber.interrupt(this.#adding));
  }

  readonly dispose = Effect.fn("RunnerSsh.dispose")(function* (this: RunnerSsh) {
    this.cancelAdd();
    yield* Effect.forEach([...this.#routes.values()], ({ tunnel }) => tunnel.stop(), {
      concurrency: "unbounded",
      discard: true,
    });
    this.#routes.clear();
  }).bind(this);

  readonly #add = Effect.fn("RunnerSsh.add")(function* (
    this: RunnerSsh,
    { address, install, trust }: AddRunnerSshInput,
  ): Effect.fn.Return<RunnerSshAdded, RunnerFailure> {
    const target = yield* readTarget(address);
    this.#progress("checking");
    const reached = yield* this.#reach(target, trust);
    if ("fingerprint" in reached) return { state: "unknownHost", ...reached };
    const { computer, launch, hostKeys } = reached;
    let onlineBy = Date.now() + KNOWN_SERVER_LIMIT_MS;
    const known = new Set(this.#options.servers().map(({ id }) => id));
    const tried = new Set<string>();
    const existing = yield* this.#identify(target, known, tried, hostKeys);
    if (existing) return yield* this.#adopt(existing, target, hostKeys);
    if (!install && !computer.installed) return { state: "notInstalled" };
    if (!install && computer.system === "linux" && computer.signedIn === false) return { state: "signedOut" };
    if (install && !computer.signedIn && (computer.system === "linux" || !computer.installed)) {
      this.#progress("installing");
      yield* installOpenBot({
        launch,
        target,
        computer,
        name: target.host,
        script: this.#options.installScript(),
        claim: this.#options.createClaim(),
        onLine: (line) => this.#progress("installing", line.slice(0, 200)),
      });
      onlineBy = Date.now() + ONLINE_LIMIT_MS;
    }
    this.#progress("waiting");
    const refreshedBy = Date.now() + DIRECTORY_REFRESH_MS;
    for (;;) {
      this.#options.refreshServers();
      const found = yield* this.#identify(target, known, tried, hostKeys);
      if (found) return yield* this.#adopt(found, target, hostKeys);
      const connecting = this.#options.servers().some(({ online }) => !online);
      const notMine = computer.signedIn !== false && !connecting && Date.now() >= refreshedBy;
      if (notMine || Date.now() >= onlineBy)
        return yield* sshFailed(
          sourceText(notMine ? "error.runner.sshOtherAccount" : "error.runner.sshNotOnline", {
            address: sshAddress(target),
          }),
        );
      yield* Effect.sleep(ONLINE_POLL_MS);
    }
  });

  readonly #reach = Effect.fn("RunnerSsh.reach")(function* (
    this: RunnerSsh,
    target: SshTarget,
    trust: string | null,
  ): Effect.fn.Return<ReachedComputer | RunnerUnknownHost, RunnerFailure> {
    const probe = (launch: SshLaunch) => probeComputer(launch, target);
    const usual = yield* Effect.result(probe(this.#launch));
    if (Result.isSuccess(usual)) return { computer: usual.success, launch: this.#launch, hostKeys: [] };
    const refusal = refusalIn(usual.failure);
    if (!refusesHostKey(refusal)) return yield* usual.failure;
    const ready = this.#options.servers().filter(({ online, supported }) => online && supported);
    const doors = yield* Effect.forEach(ready, ({ id }) => Effect.result(this.#openTrialDoor(id)), {
      concurrency: "unbounded",
    });
    const reported = doors.flatMap((door) => (Result.isSuccess(door) ? door.success.hostKeys : []));
    if (reported.length > 0) {
      const launch = yield* this.#hostKeys.only(reported);
      const known = yield* Effect.result(probe(launch));
      if (Result.isSuccess(known)) return { computer: known.success, launch, hostKeys: [] };
      if (!refusesHostKey(refusalIn(known.failure))) return yield* known.failure;
    }
    const { answer: computer, key } = yield* this.#hostKeys.seenBy(probe);
    if (key === null) return yield* usual.failure;
    const fingerprint = hostKeyFingerprint(key);
    if (trust !== fingerprint) return { fingerprint, changed: refusal === "changedHostKey" };
    return { computer, launch: yield* this.#hostKeys.only([key]), hostKeys: [key] };
  });

  readonly #adopt = Effect.fn("RunnerSsh.adopt")(function* (
    this: RunnerSsh,
    serverId: string,
    target: SshTarget,
    hostKeys: readonly string[],
  ) {
    this.#progress("connecting");
    const use = { homeId: this.#options.homeId(), inUse: true };
    yield* this.#options.request(serverId, RUNNER_ROUTES.use, use, () => undefined);
    yield* this.#changing(
      serverId,
      this.#openDoor(serverId).pipe(
        Effect.flatMap((door) =>
          this.#replace(serverId, target, { door: withTrusted(door, hostKeys), trusted: hostKeys }),
        ),
      ),
    );
    return { state: "added", serverId } satisfies RunnerSshAdded;
  });

  #changing(serverId: string, change: Effect.Effect<void, RunnerFailure>): Effect.Effect<void, RunnerFailure> {
    return Effect.suspend(() => {
      this.#connecting.add(serverId);
      return change.pipe(Effect.ensuring(Effect.sync(() => this.#connecting.delete(serverId))));
    });
  }

  readonly #identify = Effect.fn("RunnerSsh.identify")(function* (
    this: RunnerSsh,
    target: SshTarget,
    known: ReadonlySet<string>,
    tried: Set<string>,
    hostKeys: readonly string[],
  ) {
    for (const { id, online, supported } of this.#options.servers()) {
      if (!online || !supported || tried.has(id)) continue;
      const door = yield* Effect.result(this.#openTrialDoor(id));
      if (Result.isFailure(door)) continue;
      if (known.has(id)) tried.add(id);
      const answered = yield* Effect.result(this.#try(target, withTrusted(door.success, hostKeys)));
      if (Result.isSuccess(answered)) return id;
    }
    return null;
  });

  #openDoor(serverId: string): Effect.Effect<SshDoor, RunnerFailure> {
    return this.#requestDoor(serverId, false);
  }

  #openTrialDoor(serverId: string): Effect.Effect<SshDoor, RunnerFailure> {
    return this.#requestDoor(serverId, true);
  }

  #requestDoor(serverId: string, trial: boolean): Effect.Effect<SshDoor, RunnerFailure> {
    return this.#options.request(
      serverId,
      RUNNER_ROUTES.door,
      { homeId: this.#options.homeId(), trial },
      decodeRunnerDoorAnswer,
    );
  }

  readonly #try = Effect.fn("RunnerSsh.try")(function* (this: RunnerSsh, target: SshTarget, door: SshDoor) {
    const tunnel = new SshTunnel({
      target,
      homeId: this.#options.homeId(),
      launch: this.#launch,
      launchOnlyFor: (keys) => this.#hostKeys.only(keys),
      door: () => door,
      doorRefused: () => Effect.succeed(false),
      changed: () => undefined,
      readyLimitMs: TRIAL_READY_MS,
    });
    yield* Effect.acquireUseRelease(
      Effect.sync(() => tunnel.start()),
      () =>
        Effect.gen(function* () {
          for (const until = Date.now() + TRIAL_MS; Date.now() < until; ) {
            if (tunnel.up) return;
            if (tunnel.problem !== null) return yield* sshFailed(tunnel.problem);
            yield* Effect.sleep(TRIAL_POLL_MS);
          }
          return yield* sshFailed(sourceText("error.runner.sshUnreachable", { address: sshAddress(target) }));
        }),
      () => tunnel.stop(),
    );
  });

  readonly #replace = Effect.fn("RunnerSsh.replace")(function* (
    this: RunnerSsh,
    serverId: string,
    target: SshTarget,
    trustedDoor: TrustedDoor,
  ) {
    yield* this.#saveDoor(serverId, sshAddress(target), trustedDoor);
    this.#keep(serverId, target, trustedDoor);
    this.#changed();
  });

  #keep(serverId: string, target: SshTarget, { door, trusted }: TrustedDoor): void {
    const route: Route = {
      door,
      trusted,
      tunnel: new SshTunnel({
        target,
        homeId: this.#options.homeId(),
        launch: this.#launch,
        launchOnlyFor: (keys) => this.#hostKeys.only(keys),
        door: () => route.door,
        doorRefused: () => this.#renewDoor(serverId, route),
        changed: () => this.#changed(),
      }),
    };
    const replaced = this.#routes.get(serverId);
    if (replaced) Effect.runFork(replaced.tunnel.stop());
    this.#routes.set(serverId, route);
    route.tunnel.start();
  }

  #renewDoor(serverId: string, route: Route): Effect.Effect<boolean> {
    const server = this.#options.servers().find(({ id }) => id === serverId);
    if (!server?.online || !server.supported || this.#connecting.has(serverId)) return Effect.succeed(false);
    const { trusted } = route;
    return this.#openDoor(serverId).pipe(
      Effect.map((door) => withTrusted(door, trusted)),
      Effect.tap((door) =>
        Effect.sync(() => {
          route.door = door;
        }),
      ),
      Effect.tap((door) => this.#saveDoor(serverId, sshAddress(route.tunnel.target), { door, trusted })),
      Effect.as(true),
      Effect.catch((failure) =>
        Effect.sync(() => {
          logger.warn("A runner did not renew its SSH connection.", { error: toLogValue(failure.cause) });
          return false;
        }),
      ),
    );
  }

  #readDoor({ door }: SavedRoute): TrustedDoor | null {
    const keysIn = (keys: unknown) => (Array.isArray(keys) ? keys.filter(isRunnerHostKey) : []);
    try {
      const value = JSON.parse(this.#options.cipher.decrypt(Buffer.from(door, "base64")));
      return isDynamicRecord(value) && isNumber(value.port) && isString(value.token)
        ? {
            door: { port: value.port, token: value.token, hostKeys: keysIn(value.hostKeys) },
            trusted: keysIn(value.trusted),
          }
        : null;
    } catch {
      return null;
    }
  }

  readonly #saveDoor = Effect.fn("RunnerSsh.saveDoor")(function* (
    this: RunnerSsh,
    serverId: string,
    address: string,
    { door: { port, token, hostKeys }, trusted }: TrustedDoor,
  ) {
    const door = yield* runnerSync(() =>
      this.#options.cipher.encrypt(JSON.stringify({ port, token, hostKeys, trusted })).toString("base64"),
    );
    this.#saved.set(serverId, { address, door });
    yield* this.#save();
  });

  #save() {
    return this.#writes
      .withPermit(
        Effect.suspend(() =>
          writeJsonFileAtomically(this.#writePath, { version: 1, routes: Object.fromEntries(this.#saved) }),
        ),
      )
      .pipe(toRunnerFailure);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  #progress(stage: RunnerSshProgress["stage"], detail: string | null = null): void {
    for (const listener of this.#progressListeners) listener({ stage, detail });
  }
}

function readTarget(address: string): Effect.Effect<SshTarget, RunnerFailure> {
  const target = parseSshAddress(address);
  return target ? Effect.succeed(target) : sshFailed(sourceText("error.runner.sshAddress"));
}
