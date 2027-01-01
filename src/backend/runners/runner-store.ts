import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { HOME_COMPUTER, type SaveRunnerLookInput } from "@openbot/contracts/ipc";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { decodeSaveRunnerLook } from "@openbot/contracts/team-protocol/runner-choices-v1";
import { Effect, Semaphore } from "effect";
import { writeJsonFileAtomically } from "../atomic-json-file";
import { storedIO, toStoredStateFailure } from "../stored-state-effects";
import { readVersionedJsonFile, type VersionedJsonFormat } from "../versioned-json-store";

export const RUNNERS_FILE = "openbot-runners-v1.json";
const SESSIONS_KEPT = 5_000;

interface RunnerRecords {
  homeId: string;
  homes: Set<string>;
  agents: Map<string, string>;
  threads: Map<string, string>;
  sessions: Map<string, string>;
  forgottenSessions: Map<string, string>;
  doorPort: number | null;
  doors: Map<string, RunnerDoorKey>;
  looks: Map<string, SaveRunnerLookInput>;
  added: Map<string, boolean>;
}

export interface RunnerDoorKey {
  readonly key: string;
  readonly ownerId: string;
}

const RUNNERS_FORMAT: VersionedJsonFormat<RunnerRecords> = {
  current: 1,
  releases: { 1: decodeRecords },
  keepLastGood: true,
};

function decodeRecords(file: DynamicRecord): RunnerRecords {
  if (!isString(file.homeId)) throw new Error("Invalid runner settings.");
  return {
    homeId: file.homeId,
    homes: new Set(Array.isArray(file.homes) ? file.homes.filter(isString) : []),
    agents: decodeChoices(file.agents),
    threads: decodeChoices(file.threads),
    sessions: decodeChoices(file.sessions),
    forgottenSessions: decodeChoices(file.forgottenSessions ?? {}),
    doorPort: isNumber(file.doorPort) ? file.doorPort : null,
    doors: decodeDoors(file.doors),
    looks: decodeLooks(file.looks),
    added: decodeAdded(file.added),
  };
}

function decodeAdded(value: unknown): Map<string, boolean> {
  return new Map(
    Object.entries(isDynamicRecord(value) ? value : {}).flatMap(([id, added]) =>
      isBoolean(added) ? [[id, added]] : [],
    ),
  );
}

function decodeLooks(value: unknown): Map<string, SaveRunnerLookInput> {
  return new Map(
    (Array.isArray(value) ? value : []).flatMap((entry: unknown) => {
      try {
        const look = decodeSaveRunnerLook(entry);
        return [[look.id, look] as const];
      } catch {
        return [];
      }
    }),
  );
}

function decodeDoors(value: unknown): Map<string, RunnerDoorKey> {
  return new Map(
    Object.entries(isDynamicRecord(value) ? value : {}).flatMap(([homeId, door]) =>
      isDynamicRecord(door) && isString(door.key) && isString(door.ownerId)
        ? [[homeId, { key: door.key, ownerId: door.ownerId }]]
        : [],
    ),
  );
}

function decodeChoices(value: unknown): Map<string, string> {
  if (!isDynamicRecord(value)) throw new Error("Invalid runner settings.");
  return new Map(
    Object.entries(value).map(([key, choice]) => {
      if (!isString(choice)) throw new Error("Invalid runner settings.");
      return [key, choice];
    }),
  );
}

export class RunnerStore {
  readonly #path: string;
  #writePath: string;
  #records: RunnerRecords = {
    homeId: randomUUID(),
    homes: new Set(),
    agents: new Map(),
    threads: new Map(),
    sessions: new Map(),
    forgottenSessions: new Map(),
    doorPort: null,
    doors: new Map(),
    looks: new Map(),
    added: new Map(),
  };
  readonly #writes = Semaphore.makeUnsafe(1);
  readonly #listeners = new Set<() => void>();

  constructor(path: string) {
    this.#path = path;
    this.#writePath = path;
  }

  readonly initialize = Effect.fn("RunnerStore.initialize")(function* (this: RunnerStore) {
    yield* storedIO(() => mkdir(dirname(this.#path), { recursive: true, mode: 0o700 }));
    const loaded = yield* readVersionedJsonFile(this.#path, RUNNERS_FORMAT);
    this.#writePath = loaded.writePath;
    if (loaded.value) this.#records = loaded.value;
    else yield* this.#save();
  }).bind(this);

  get homeId(): string {
    return this.#records.homeId;
  }

  isUsedBy(homeId: string): boolean {
    return this.#records.homes.has(homeId);
  }

  setUsedBy(homeId: string, inUse: boolean) {
    const { homes, doors } = this.#records;
    if (inUse) homes.add(homeId);
    else {
      homes.delete(homeId);
      doors.delete(homeId);
    }
    return this.#changed();
  }

  get doorPort(): number | null {
    return this.#records.doorPort;
  }

  get hasDoors(): boolean {
    return this.#records.doors.size > 0;
  }

  door(homeId: string): RunnerDoorKey | null {
    return this.#records.doors.get(homeId) ?? null;
  }

  setDoor(homeId: string, door: RunnerDoorKey) {
    this.#records.doors.set(homeId, door);
    return this.#save();
  }

  setDoorPort(port: number) {
    if (this.#records.doorPort === port) return Effect.void;
    this.#records.doorPort = port;
    return this.#save();
  }

  agentRunner(agentId: string): string | null {
    return this.#records.agents.get(agentId) ?? null;
  }

  #threadChoice(threadId: string): string | null {
    return this.#records.threads.get(threadId) ?? null;
  }

  runnerFor(agentId: string, threadId: string | null): string | null {
    const own = threadId === null ? null : this.#threadChoice(threadId);
    return own === HOME_COMPUTER ? null : (own ?? this.agentRunner(agentId));
  }

  isAdded(computerId: string): boolean | null {
    return this.#records.added.get(computerId) ?? null;
  }

  addComputer(computerId: string) {
    if (this.#records.added.get(computerId) === true) return Effect.void;
    this.#records.added.set(computerId, true);
    return this.#changed();
  }

  removeComputer(computerId: string) {
    const { added, looks, agents, threads } = this.#records;
    added.set(computerId, false);
    looks.delete(computerId);
    for (const choices of [agents, threads])
      for (const [key, runnerId] of choices) if (runnerId === computerId) choices.delete(key);
    return this.#changed();
  }

  look(computerId: string): SaveRunnerLookInput {
    return this.#records.looks.get(computerId) ?? { id: computerId, name: null, icon: null };
  }

  setLook(look: SaveRunnerLookInput) {
    if (look.name === null && look.icon === null) this.#records.looks.delete(look.id);
    else this.#records.looks.set(look.id, look);
    return this.#changed();
  }

  setAgent(agentId: string, runnerId: string | null) {
    if (runnerId === null) this.#records.agents.delete(agentId);
    else this.#records.agents.set(agentId, runnerId);
    return this.#changed();
  }

  setThread(threadId: string, runnerId: string | null) {
    if (runnerId === null) this.#records.threads.delete(threadId);
    else this.#records.threads.set(threadId, runnerId);
    return this.#changed();
  }

  forgetThread(threadId: string) {
    return this.#records.threads.delete(threadId) ? this.#changed() : Effect.void;
  }

  forgetAgent(agentId: string, threadId: string | null) {
    const hadChoice = this.#records.agents.delete(agentId);
    const hadThread = threadId !== null && this.#records.threads.delete(threadId);
    return hadChoice || hadThread ? this.#changed() : Effect.void;
  }

  sessionRunner(sessionId: string): string | null {
    return this.#records.sessions.get(sessionId) ?? null;
  }

  sessionRunners(): ReadonlySet<string> {
    return new Set(this.#records.sessions.values());
  }

  rememberSession(sessionId: string, runnerId: string | null) {
    const { sessions } = this.#records;
    if ((sessions.get(sessionId) ?? null) === runnerId) return Effect.void;
    sessions.delete(sessionId);
    if (runnerId !== null) sessions.set(sessionId, runnerId);
    for (const oldest of sessions.keys()) {
      if (sessions.size <= SESSIONS_KEPT) break;
      sessions.delete(oldest);
    }
    return this.#save();
  }

  forgottenSessions(runnerId: string): string[] {
    return [...this.#records.forgottenSessions].flatMap(([sessionId, id]) => (id === runnerId ? [sessionId] : []));
  }

  forgetSessions(sessionIds: readonly string[]) {
    const { sessions, forgottenSessions } = this.#records;
    for (const sessionId of sessionIds) {
      const runnerId = sessions.get(sessionId);
      if (runnerId === undefined) continue;
      sessions.delete(sessionId);
      forgottenSessions.set(sessionId, runnerId);
    }
    return this.#save();
  }

  sessionsForgotten(sessionIds: readonly string[]) {
    for (const sessionId of sessionIds) this.#records.forgottenSessions.delete(sessionId);
    return this.#save();
  }

  onChanged(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed() {
    return this.#save().pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          for (const listener of this.#listeners) listener();
        }),
      ),
    );
  }

  #save() {
    return this.#writes
      .withPermit(
        Effect.suspend(() => {
          const { homeId, homes, agents, threads, sessions, forgottenSessions, doorPort, doors, looks, added } =
            this.#records;
          return writeJsonFileAtomically(this.#writePath, {
            version: 1,
            homeId,
            homes: [...homes],
            agents: Object.fromEntries(agents),
            threads: Object.fromEntries(threads),
            sessions: Object.fromEntries(sessions),
            forgottenSessions: Object.fromEntries(forgottenSessions),
            doorPort,
            doors: Object.fromEntries(doors),
            looks: [...looks.values()],
            added: Object.fromEntries(added),
          });
        }),
      )
      .pipe(toStoredStateFailure);
  }
}
