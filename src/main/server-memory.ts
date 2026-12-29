import { constants, readFileSync } from "node:fs";
import { access, readdir, readFile, readlink, writeFile } from "node:fs/promises";
import { getPriority, setPriority } from "node:os";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { Deferred, Effect, Schema } from "effect";
import { causeHelpers } from "../backend/effect-boundary";
import type { HostMemory, HostMemoryKind, HostMemoryLevel, HostProcessLimit } from "../backend/host-memory";

const SAMPLE_INTERVAL_MS = 5_000;
const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const TURN_RESERVE_BYTES = 300 * MIB;
const TURN_RESERVE_MS = 60_000;
const RECOVER_MARGIN_BYTES = 256 * MIB;
const SMALL_HOSTED_SERVER_BYTES = 7 * GIB;
const SMALL_HOSTED_SERVER_BROWSER_TABS = 5;
const CHILD_OOM_SCORE_ADJ = 500;
const PROC_READ_CONCURRENCY = 16;
export const AGENT_PROCESS_VARIABLE = "OPENBOT_AGENT_PROCESS";
const AGENT_PROCESS_ENTRY = `\0${AGENT_PROCESS_VARIABLE}=1\0`;
const AGENT_PROCESS_NICE = 10;
const STOP_GRACE_MS = 5_000;
const PROGRAM_READ_TIMEOUT_MS = 1_000;
const TCP_LISTEN = "0A";
const STOP_MIN_AGE_MS = 5_000;
const SERVICE_CGROUP = "/openbot.service";
const MAIN_CGROUP = "/main";
const AGENT_CGROUP = "/agents";
const SHORTAGE_WINDOW_MS = 60_000;
const OOM_KILLS = /^oom_kill (\d+)$/mu;
const HOST_VM_STAT = "/proc/vmstat";
const PROCESS_LIMIT_MARGIN = 8;
const PROCESS_LIMIT_MARGIN_SHARE = 0.02;

export interface ServerMemoryOptions {
  hostedPlan: boolean;
  onError: (message: string, error: unknown) => void;
  onAgentProcessStopped?: (process: StoppedAgentProcess, program: LeftProgram | null) => void;
  now?: () => number;
}

interface StoppedAgentProcess {
  pid: number;
  name: string;
  rssBytes: number;
  signal: "SIGTERM" | "SIGKILL";
}

export interface LeftProgram {
  name: string;
  folder: string;
  ports: number[];
}

export interface RunningLeftProgram extends LeftProgram {
  pid: number;
  start: string;
}

export function agentProcessEnvironment(cpuLimitModule: string | null): Readonly<Record<string, string>> {
  const preload = cpuLimitModule ? `--require=${JSON.stringify(cpuLimitModule)}` : null;
  return {
    [AGENT_PROCESS_VARIABLE]: "1",
    ...(preload ? { NODE_OPTIONS: process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ${preload}` : preload } : {}),
  };
}

interface MemorySample {
  total: number;
  available: number;
}

interface TurnReservation {
  at: number;
  turnEnded: () => boolean;
}

export class ServerMemory implements HostMemory {
  readonly #options: ServerMemoryOptions;
  readonly #listeners = new Set<() => void>();
  readonly #reservations = new Set<TurnReservation>();
  readonly #agentProcesses = new AgentProcesses();
  #timer: ReturnType<typeof setInterval> | null = null;
  #pending: Deferred.Deferred<void> | null = null;
  #sample: MemorySample | null = null;
  #level: HostMemoryLevel = "ok";
  #readErrorLogged = false;
  #noCgroupLogged = false;
  #oomKillsFile: string | null = null;
  #oomKills: number | null = null;
  #shortAt: number | null = null;

  readonly host: Exclude<HostMemoryKind, "computer">;

  constructor(options: ServerMemoryOptions) {
    this.#options = options;
    this.host = options.hostedPlan ? "hosted" : "server";
  }

  start(): void {
    if (this.#timer) return;
    void Effect.runPromise(this.tick());
    this.#timer = setInterval(() => void Effect.runPromise(this.tick()), SAMPLE_INTERVAL_MS);
    this.#timer.unref();
  }

  stop(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#timer) clearInterval(this.#timer);
      this.#timer = null;
      return this.#pending ? Deferred.await(this.#pending) : Effect.void;
    });
  }

  level(): HostMemoryLevel {
    return this.#level;
  }

  sample(): MemorySample | null {
    return this.#sample;
  }

  recentShortage(): boolean {
    this.#countOomKills();
    return this.#shortAt !== null && this.#now() - this.#shortAt <= SHORTAGE_WINDOW_MS;
  }

  leftPrograms(): RunningLeftProgram[] {
    return this.#agentProcesses.leftPrograms();
  }

  turnLimit(): 2 | 8 | 16 {
    const total = this.#sample?.total ?? 0;
    if (total <= 5 * GIB) return 2;
    if (total <= 10 * GIB) return 8;
    return 16;
  }

  browserTabLimit(): typeof SMALL_HOSTED_SERVER_BROWSER_TABS | typeof INPUT_LIMITS.browserTabs {
    const total = this.#sample?.total;
    return this.host === "hosted" && total !== undefined && total < SMALL_HOSTED_SERVER_BYTES
      ? SMALL_HOSTED_SERVER_BROWSER_TABS
      : INPUT_LIMITS.browserTabs;
  }

  reserveTurn(turnEnded: () => boolean): () => void {
    const reservation = { at: this.#now(), turnEnded };
    this.#reservations.add(reservation);
    this.#level = this.#nextLevel();
    return () => {
      if (this.#reservations.delete(reservation)) this.#level = this.#nextLevel();
    };
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  tick(): Effect.Effect<void> {
    return Effect.suspend(() => {
      if (this.#pending) return Deferred.await(this.#pending);
      const pending = Deferred.makeUnsafe<void>();
      this.#pending = pending;
      return this.#tick().pipe(
        Effect.onExit((exit) =>
          Effect.gen({ self: this }, function* () {
            this.#pending = null;
            yield* Deferred.done(pending, exit);
          }),
        ),
      );
    }).pipe(Effect.uninterruptible);
  }

  #tick = Effect.fn("ServerMemory.tick")(function* (this: ServerMemory) {
    const endedBeforeRead = [...this.#reservations].filter((reservation) => reservation.turnEnded());
    this.#sample = yield* this.#read();
    for (const reservation of endedBeforeRead) this.#reservations.delete(reservation);
    if (!this.#oomKillsFile) this.#oomKillsFile = yield* findOomKillsFile();
    const sample = this.#sample;
    if (sample && isMemoryLow(sample)) this.#shortAt = this.#now();
    this.#countOomKills();
    this.#level = this.#nextLevel();
    const stopped = yield* this.#agentProcesses.update(this.#bytesToFree(), this.#now());
    for (const { program, ...agentProcess } of stopped) this.#options.onAgentProcessStopped?.(agentProcess, program);
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        this.#options.onError("A server memory listener failed.", error);
      }
    }
  });

  #read = Effect.fn("ServerMemory.read")(function* (this: ServerMemory) {
    const result = yield* Effect.result(readLinuxMemory());
    if (result._tag === "Success") {
      if (result.success.unit === "unknown" && !this.#noCgroupLogged) {
        this.#noCgroupLogged = true;
        this.#options.onError(
          "The server has no cgroup v2 memory limit to read. The memory guard uses the machine memory.",
          null,
        );
      }
      return result.success.sample;
    }
    if (!this.#readErrorLogged) {
      this.#readErrorLogged = true;
      this.#options.onError("The server could not read its memory use.", result.failure.cause);
    }
    return null;
  });

  #nextLevel(): HostMemoryLevel {
    const sample = this.#sample;
    if (!sample) return "ok";
    const now = this.#now();
    for (const reservation of this.#reservations) {
      if (now - reservation.at >= TURN_RESERVE_MS) this.#reservations.delete(reservation);
    }
    if (sample.available < criticalBytes(sample)) return "critical";
    const free = sample.available - this.#reservations.size * TURN_RESERVE_BYTES;
    const low = lowBytes(sample);
    if (free < low) return "low";
    if (this.#level !== "ok" && free < low + Math.min(RECOVER_MARGIN_BYTES, sample.total * 0.1)) return "low";
    return "ok";
  }

  #countOomKills(): void {
    const kills = this.#oomKillsFile ? readOomKills(this.#oomKillsFile) : null;
    if (kills === null) return;
    if (this.#oomKills !== null && kills > this.#oomKills) this.#shortAt = this.#now();
    this.#oomKills = kills;
  }

  #bytesToFree(): number {
    const sample = this.#sample;
    if (this.#level !== "critical" || !sample) return 0;
    return criticalBytes(sample) + RECOVER_MARGIN_BYTES - sample.available;
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }
}

const findOomKillsFile = Effect.fn("ServerMemory.findOomKillsFile")(function* () {
  const root = yield* readCgroupRoot().pipe(Effect.catch(() => Effect.succeed(null)));
  const files = root === null ? [HOST_VM_STAT] : [`${root}/memory.events`, HOST_VM_STAT];
  return files.find((file) => readOomKills(file) !== null) ?? null;
});

function readOomKills(file: string): number | null {
  const count = OOM_KILLS.exec(optionalSync(() => readFileSync(file, "utf8")) ?? "")?.[1];
  return count === undefined ? null : Number(count);
}

interface ProcessLimitReading {
  limit: number;
  current: number;
  hits: number;
}

export class CgroupProcessLimit implements HostProcessLimit {
  limitHits(): number | null {
    return this.#read()?.hits ?? null;
  }

  reachedLimit(hitsAtStart: number | null): number | null {
    const reading = this.#read();
    if (!reading) return null;
    const freshHit = hitsAtStart !== null && reading.hits > hitsAtStart;
    const margin = Math.min(PROCESS_LIMIT_MARGIN, Math.ceil(reading.limit * PROCESS_LIMIT_MARGIN_SHARE));
    return freshHit || reading.limit - reading.current <= margin ? reading.limit : null;
  }

  #read(): ProcessLimitReading | null {
    const own = /^0::(\/\S*)$/m.exec(readOptionalText("/proc/self/cgroup") ?? "")?.[1];
    if (own === undefined) return null;
    let tightest: { limit: number; current: number } | null = null;
    let hits = 0;
    for (const dir of cgroupAncestors(own)) {
      const base = `/sys/fs/cgroup${dir}`;
      const events = readOptionalText(`${base}/pids.events.local`) ?? readOptionalText(`${base}/pids.events`);
      hits += Number(/^max (\d+)$/m.exec(events ?? "")?.[1] ?? 0);
      const limit = Number(readOptionalText(`${base}/pids.max`));
      const current = Number(readOptionalText(`${base}/pids.current`));
      if (!Number.isInteger(limit) || limit <= 0 || !Number.isInteger(current)) continue;
      if (tightest === null || limit - current < tightest.limit - tightest.current) tightest = { limit, current };
    }
    return tightest === null ? null : { ...tightest, hits };
  }
}

function cgroupAncestors(path: string): string[] {
  const parts = path.split("/").filter(Boolean);
  return parts.map((_, index) => `/${parts.slice(0, parts.length - index).join("/")}`).concat("");
}

function readOptionalText(file: string): string | null {
  return optionalSync(() => readFileSync(file, "utf8").trim());
}

export function isMemoryLow(sample: MemorySample): boolean {
  return sample.available < lowBytes(sample);
}

function lowBytes(sample: MemorySample): number {
  return Math.max(criticalBytes(sample) + 64 * MIB, sample.total * 0.12, Math.min(512 * MIB, sample.total * 0.2));
}

function criticalBytes(sample: MemorySample): number {
  return Math.max(256 * MIB, sample.total * 0.06);
}

export const readLinuxMemory = Effect.fn("ServerMemory.readLinux")(function* () {
  const text = yield* memoryIO(() => readFile("/proc/meminfo", "utf8"));
  const machine = yield* Effect.try({
    try: () => parseMeminfo(text),
    catch: (cause) => new HostMemoryFailure({ cause }),
  });
  const unit = yield* readUnitMemory();
  if (typeof unit === "string") return { sample: machine, unit };
  return {
    sample: {
      total: Math.min(machine.total, unit.max),
      available: Math.min(machine.available, Math.max(0, unit.max - unit.current)),
    },
    unit: "limited" as const,
  };
});

function parseMeminfo(text: string): MemorySample {
  const kib = (name: string): number => {
    const match = new RegExp(`^${name}:\\s+(\\d+) kB$`, "m").exec(text);
    if (!match?.[1]) throw new Error(`/proc/meminfo has no ${name}.`);
    return Number(match[1]) * 1024;
  };
  return { total: kib("MemTotal"), available: kib("MemAvailable") };
}

const readOwnCgroup = Effect.fn("ServerMemory.readOwnCgroup")(function* () {
  const cgroup = (yield* memoryIO(() => readFile("/proc/self/cgroup", "utf8")))
    .split("\n")
    .find((line) => line.startsWith("0::"));
  return cgroup ? cgroup.slice(3) : null;
});

function splitServiceCgroup(path: string): string | null {
  return path.endsWith(`${SERVICE_CGROUP}${MAIN_CGROUP}`) ? path.slice(0, -MAIN_CGROUP.length) : null;
}

export const readCgroupRoot = Effect.fn("ServerMemory.readCgroupRoot")(function* () {
  const path = yield* readOwnCgroup();
  return path === null ? null : `/sys/fs/cgroup${splitServiceCgroup(path) ?? path}`;
});

interface AgentCgroup {
  procs: string;
  mainMembership: string;
}

const readAgentCgroup = Effect.fn("ServerMemory.readAgentCgroup")(function* () {
  const path = yield* readOwnCgroup();
  const service = path === null ? null : splitServiceCgroup(path);
  if (path === null || service === null) return null;
  const procs = `/sys/fs/cgroup${service}${AGENT_CGROUP}/cgroup.procs`;
  const writable = yield* optionalMemoryIO(() => access(procs, constants.W_OK).then(() => true));
  if (writable !== true) return null;
  return { procs, mainMembership: `0::${path}` } satisfies AgentCgroup;
});

const moveToAgentCgroup = Effect.fn("ServerMemory.moveToAgentCgroup")(function* (cgroup: AgentCgroup, pid: number) {
  const membership = yield* optionalMemoryIO(() => readFile(`/proc/${pid}/cgroup`, "utf8"));
  if (membership?.trim() !== cgroup.mainMembership) return;
  yield* optionalMemoryIO(() => writeFile(cgroup.procs, String(pid)));
});

const readUnitMemory = Effect.fn("ServerMemory.readUnit")(function* () {
  const root = yield* readCgroupRoot();
  if (!root) return "unknown";
  const max = (yield* memoryIO(() => readFile(`${root}/memory.max`, "utf8")).pipe(
    Effect.catchIf(
      ({ cause }) => cause instanceof Error && "code" in cause && cause.code === "ENOENT",
      () => Effect.succeed(null),
    ),
  ))?.trim();
  if (max === undefined) return "unknown";
  if (max === "max") return "unlimited";
  const current = Number((yield* memoryIO(() => readFile(`${root}/memory.current`, "utf8"))).trim());
  const stat = yield* memoryIO(() => readFile(`${root}/memory.stat`, "utf8"));
  const statBytes = (name: string): number => Number(new RegExp(`^${name} (\\d+)$`, "m").exec(stat)?.[1] ?? 0);
  const reclaimable =
    statBytes("inactive_file") + Math.floor(statBytes("active_file") / 2) + statBytes("slab_reclaimable");
  return { max: Number(max), current: Math.max(0, current - reclaimable) };
});

interface ProcessEntry {
  pid: number;
  parent: number;
  name: string;
  state: string;
  start: string;
}

interface Classification {
  start: string;
  name: string;
  exe: string | null;
  marked: boolean;
  seenAt: number;
  parent: boolean;
  grouped: boolean;
  program?: LeftProgram | null;
}

class AgentProcesses {
  readonly #known = new Map<number, Classification>();
  #electronExe: string | null | undefined;
  #agentCgroup: AgentCgroup | null | undefined;
  readonly #stopping = new Map<number, { start: string; at: number; killed: boolean }>();
  #leftPrograms: RunningLeftProgram[] = [];

  leftPrograms(): RunningLeftProgram[] {
    return this.#leftPrograms;
  }

  update = Effect.fn("ServerMemory.agentProcesses")(function* (this: AgentProcesses, neededBytes: number, now: number) {
    if (this.#electronExe === undefined) {
      this.#electronExe = yield* optionalMemoryIO(() => readlink("/proc/self/exe"));
    }
    const electron = this.#electronExe;
    if (electron === null) return [];
    if (this.#agentCgroup === undefined) {
      this.#agentCgroup = yield* readAgentCgroup().pipe(Effect.catch(() => Effect.succeed(null)));
    }
    const agentCgroup = this.#agentCgroup;
    const entries = (yield* Effect.forEach(
      (yield* optionalMemoryIO(() => readdir("/proc"))) ?? [],
      (entry) => (/^\d+$/.test(entry) ? readProcessEntry(Number(entry)) : Effect.succeed(null)),
      { concurrency: PROC_READ_CONCURRENCY },
    )).filter((entry) => entry !== null);
    const children = new Map<number, number[]>();
    for (const entry of entries) {
      const siblings = children.get(entry.parent) ?? [];
      siblings.push(entry.pid);
      children.set(entry.parent, siblings);
    }
    const descendants = new Set<number>();
    const pending = [...(children.get(process.pid) ?? [])];
    for (let pid = pending.pop(); pid !== undefined; pid = pending.pop()) {
      descendants.add(pid);
      pending.push(...(children.get(pid) ?? []));
    }
    const current = new Map(entries.map((entry) => [entry.pid, entry.start]));
    for (const [pid, known] of this.#known) if (current.get(pid) !== known.start) this.#known.delete(pid);
    for (const [pid, stopping] of this.#stopping) if (current.get(pid) !== stopping.start) this.#stopping.delete(pid);

    const classified = yield* Effect.forEach(
      entries.filter((entry) => entry.pid !== process.pid),
      (entry) =>
        Effect.gen({ self: this }, function* () {
          let known = this.#known.get(entry.pid);
          if (known?.start !== entry.start || known.name !== entry.name || known.exe === null) {
            const exe = yield* optionalMemoryIO(() => readlink(`/proc/${entry.pid}/exe`));
            if (known?.start !== entry.start || known.exe !== exe) {
              const environment = yield* optionalMemoryIO(() => readFile(`/proc/${entry.pid}/environ`, "latin1"));
              known = {
                start: entry.start,
                name: entry.name,
                exe,
                marked: environment !== null && `\0${environment}`.includes(AGENT_PROCESS_ENTRY),
                seenAt: now,
                parent: false,
                grouped: false,
              };
              this.#known.set(entry.pid, known);
            } else {
              known.name = entry.name;
            }
          }
          if (children.has(entry.pid)) known.parent = true;
          return { entry, known };
        }),
      { concurrency: PROC_READ_CONCURRENCY },
    );
    const agents = classified.filter(
      ({ entry, known }) => known.exe !== electron && (known.marked || descendants.has(entry.pid)),
    );
    yield* Effect.forEach(
      agents,
      ({ entry, known }) =>
        Effect.gen(function* () {
          const path = `/proc/${entry.pid}/oom_score_adj`;
          const text = yield* optionalMemoryIO(() => readFile(path, "utf8"));
          if (text !== null && Number(text.trim()) < CHILD_OOM_SCORE_ADJ) {
            yield* optionalMemoryIO(() => writeFile(path, String(CHILD_OOM_SCORE_ADJ)));
          }
          if (!known.marked) return;
          if (agentCgroup !== null && !known.grouped) {
            known.grouped = true;
            yield* moveToAgentCgroup(agentCgroup, entry.pid);
          }
          for (const thread of (yield* optionalMemoryIO(() => readdir(`/proc/${entry.pid}/task`))) ?? []) {
            const tid = Number(thread);
            if ((optionalSync(() => getPriority(tid)) ?? AGENT_PROCESS_NICE) < AGENT_PROCESS_NICE) {
              optionalSync(() => setPriority(tid, AGENT_PROCESS_NICE));
            }
          }
        }),
      { concurrency: PROC_READ_CONCURRENCY, discard: true },
    );

    const stopped: (StoppedAgentProcess & { program: LeftProgram | null })[] = [];
    const orphans = agents.filter(({ entry, known }) => known.marked && !descendants.has(entry.pid));
    yield* this.#readRunningPrograms(orphans, now);
    let freeing = 0;
    for (const { entry } of orphans) {
      const stopping = this.#stopping.get(entry.pid);
      if (!stopping) continue;
      const rssBytes = (yield* readRssBytes(entry.pid)) ?? 0;
      freeing += rssBytes;
      if (!stopping.killed && now - stopping.at >= STOP_GRACE_MS && signal(entry.pid, "SIGKILL")) {
        stopping.killed = true;
        stopped.push({ pid: entry.pid, name: entry.name, rssBytes, signal: "SIGKILL", program: null });
      }
    }
    if (neededBytes <= freeing) return stopped;
    const leaves = yield* Effect.forEach(
      orphans.filter(
        ({ entry, known }) =>
          entry.state !== "Z" &&
          !known.parent &&
          now - known.seenAt >= STOP_MIN_AGE_MS &&
          !this.#stopping.has(entry.pid),
      ),
      ({ entry }) => Effect.map(readRssBytes(entry.pid), (rssBytes) => ({ entry, rssBytes: rssBytes ?? 0 })),
      { concurrency: PROC_READ_CONCURRENCY },
    );
    leaves.sort((left, right) => right.rssBytes - left.rssBytes);
    const programs = yield* readLeftPrograms(leaves, neededBytes - freeing);
    for (const { entry, rssBytes } of leaves) {
      if (freeing >= neededBytes) break;
      if (!signal(entry.pid, "SIGTERM")) continue;
      this.#stopping.set(entry.pid, { start: entry.start, at: now, killed: false });
      freeing += rssBytes;
      stopped.push({
        pid: entry.pid,
        name: entry.name,
        rssBytes,
        signal: "SIGTERM",
        program: programs.get(entry.pid) ?? null,
      });
    }
    return stopped;
  });

  readonly #readRunningPrograms = Effect.fnUntraced(function* (
    this: AgentProcesses,
    orphans: readonly { entry: ProcessEntry; known: Classification }[],
    now: number,
  ) {
    const orphanPids = new Set(orphans.map(({ entry }) => entry.pid));
    const roots = orphans.filter(
      ({ entry, known }) =>
        entry.state !== "Z" &&
        !orphanPids.has(entry.parent) &&
        !this.#stopping.has(entry.pid) &&
        now - known.seenAt >= STOP_MIN_AGE_MS,
    );
    yield* Effect.forEach(
      roots.filter(({ known }) => known.program === undefined || known.program?.ports.length === 0),
      ({ entry, known }) =>
        Effect.map(readLeftProgram(entry), (program) => {
          known.program = program;
        }),
      { concurrency: PROC_READ_CONCURRENCY, discard: true },
    ).pipe(Effect.interruptible, Effect.timeoutOption(PROGRAM_READ_TIMEOUT_MS));
    this.#leftPrograms = roots.flatMap(({ entry, known }) =>
      known.program ? [{ ...known.program, pid: entry.pid, start: entry.start }] : [],
    );
  });
}

export const programRuns = Effect.fn("ServerMemory.programRuns")(function* (pid: number, start: string) {
  return (yield* readProcessEntry(pid))?.start === start;
});

const readProcessEntry = Effect.fn("ServerMemory.readProcess")(function* (pid: number) {
  const stat = yield* optionalMemoryIO(() => readFile(`/proc/${pid}/stat`, "utf8"));
  if (stat === null) return null;
  const close = stat.lastIndexOf(")");
  const fields = stat.slice(close + 2).split(" ");
  const state = fields[0];
  const parent = Number(fields[1]);
  const start = fields[19];
  if (state === undefined || !Number.isInteger(parent) || start === undefined) return null;
  return { pid, parent, name: stat.slice(stat.indexOf("(") + 1, close), state, start } satisfies ProcessEntry;
});

const readRssBytes = Effect.fn("ServerMemory.readRss")(function* (pid: number) {
  const status = yield* optionalMemoryIO(() => readFile(`/proc/${pid}/status`, "utf8"));
  const kib = status === null ? undefined : /^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1];
  return kib === undefined ? null : Number(kib) * 1024;
});

const readLeftPrograms = Effect.fn("ServerMemory.readLeftPrograms")(function* (
  largestFirst: readonly { entry: ProcessEntry; rssBytes: number }[],
  neededBytes: number,
) {
  const programs = new Map<number, LeftProgram>();
  let missing = neededBytes;
  const next = largestFirst.filter(({ rssBytes }) => {
    const stops = missing > 0;
    missing -= rssBytes;
    return stops;
  });
  yield* Effect.forEach(
    next,
    ({ entry }) =>
      Effect.map(readLeftProgram(entry), (program) => {
        if (program) programs.set(entry.pid, program);
      }),
    { concurrency: PROC_READ_CONCURRENCY, discard: true },
  ).pipe(Effect.interruptible, Effect.timeoutOption(PROGRAM_READ_TIMEOUT_MS));
  return programs;
});

const SCRIPT_RUNNER = /^(?:python|pypy|node|nodejs|bun|deno|ruby|perl|php|java|bash|dash|zsh|sh)[\d.]*$/u;
const SCRIPT_FILE = /^(?:\.{0,2}\/|[\w.-]+\/)|\.(?:py|pyz|[cm]?[jt]sx?|sh|rb|pl|php|jar)$/u;
const OPTIONS_WITH_NO_VALUE = new Set(["-u", "-B", "-jar"]);
const PLAIN_NAME = /^[\w.+-]{1,64}$/u;

function plainName(path: string | undefined): string | null {
  const name = path?.split(/\s/u)[0]?.split("/").at(-1);
  return name && PLAIN_NAME.test(name) ? name : null;
}

export function leftProgramName(commandLine: string, processName: string): string {
  const [executable, ...parts] = commandLine.split("\0");
  const program = plainName(executable) ?? plainName(processName) ?? "program";
  if (!SCRIPT_RUNNER.test(program)) return program;
  const first = parts.findIndex((part) => !OPTIONS_WITH_NO_VALUE.has(part));
  const part = parts[first];
  if (part === "-m") {
    const module = parts[first + 1];
    return module && PLAIN_NAME.test(module) && /^python|^pypy/u.test(program) ? `${program} -m ${module}` : program;
  }
  const script = part && SCRIPT_FILE.test(part) && !/\s/u.test(part) ? plainName(part) : null;
  return script ? `${program} ${script}` : program;
}

const readLeftProgram = Effect.fn("ServerMemory.readLeftProgram")(function* ({ pid, name }: ProcessEntry) {
  const folder = yield* optionalMemoryIO(() => readlink(`/proc/${pid}/cwd`));
  if (folder === null) return null;
  const line = yield* optionalMemoryIO(() => readFile(`/proc/${pid}/cmdline`, "utf8"));
  return {
    name: leftProgramName(line ?? "", name),
    folder,
    ports: yield* readListeningPorts(pid),
  } satisfies LeftProgram;
});

const readListeningPorts = Effect.fn("ServerMemory.readListeningPorts")(function* (pid: number) {
  const listening = new Map<string, number>();
  for (const table of ["tcp", "tcp6"]) {
    const text = yield* optionalMemoryIO(() => readFile(`/proc/${pid}/net/${table}`, "utf8"));
    for (const row of (text ?? "").split("\n").slice(1)) {
      const fields = row.trim().split(/\s+/u);
      const inode = fields[9];
      if (fields[3] !== TCP_LISTEN || inode === undefined) continue;
      listening.set(`socket:[${inode}]`, Number.parseInt(fields[1]?.split(":")[1] ?? "", 16));
    }
  }
  if (listening.size === 0) return [];
  const files = (yield* optionalMemoryIO(() => readdir(`/proc/${pid}/fd`))) ?? [];
  const links = yield* Effect.forEach(files, (file) => optionalMemoryIO(() => readlink(`/proc/${pid}/fd/${file}`)), {
    concurrency: PROC_READ_CONCURRENCY,
  });
  const ports = links.flatMap((link) => (link === null ? [] : [listening.get(link) ?? 0])).filter((port) => port > 0);
  return [...new Set(ports)].sort((left, right) => left - right);
});

function signal(pid: number, name: "SIGTERM" | "SIGKILL"): boolean {
  return optionalSync(() => process.kill(pid, name)) !== null;
}

function optionalSync<A>(operation: () => A): A | null {
  try {
    return operation();
  } catch {
    return null;
  }
}

class HostMemoryFailure extends Schema.TaggedError<HostMemoryFailure>()("HostMemoryFailure", {
  cause: Schema.Defect(),
}) {}

const { io: memoryIO } = causeHelpers(HostMemoryFailure);

function optionalMemoryIO<A>(operation: () => Promise<A>): Effect.Effect<A | null> {
  return memoryIO(operation).pipe(Effect.catch(() => Effect.succeed(null)));
}
