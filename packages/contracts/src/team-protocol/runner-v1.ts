import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isOneOf, isString } from "../runtime-values";
import { adminRoute, empty, type OptionalRouteCodec } from "./admin-wire";

export const RUNNER_CAPABILITY = "runner-v1";

const CLAUDE_SESSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

export const RUNNER_ROUTES = {
  open: "/v1/runner/open",
  use: "/v1/runner/use",
  door: "/v1/runner/door",
  start: "/v1/runner/process/start",
  claim: "/v1/runner/process/claim",
  read: "/v1/runner/process/read",
  write: "/v1/runner/process/write",
  stop: "/v1/runner/process/stop",
  waits: "/v1/runner/process/waits",
  forgetSessions: "/v1/runner/sessions/forget",
  listFiles: "/v1/runner/files/list",
  readFile: "/v1/runner/files/read",
  writeFile: "/v1/runner/files/write",
  removeFile: "/v1/runner/files/remove",
} as const;

export const RUNNER_LIMITS = {
  forgottenSessions: 500,
  hostKeys: 10,
  id: 128,
  path: 4_096,
  arguments: 512,
  argument: 200_000,
  launchFiles: 16,
  launchFileText: 400_000,
  variables: 200,
  variableValue: 32_000,
  chunkBytes: 384 * 1024,
  readBytes: 768 * 1024,
  readChunks: 2_000,
  waitMs: 25_000,
  runs: 256,
  runMessages: 256,
  terminals: 100,
  terminalCommand: 200_000,
  filesPerPage: 2_000,
  fileBytes: 4 * 1024 * 1024 * 1024,
  error: 2_000,
} as const;

export const RUNNER_PLATFORMS = ["darwin", "win32", "linux"] as const;
export type RunnerPlatform = (typeof RUNNER_PLATFORMS)[number];

export const RUNNER_PROVIDERS = ["claude", "codex"] as const;
export type RunnerProviderId = (typeof RUNNER_PROVIDERS)[number];

export type RunnerProvider = { id: RunnerProviderId; version: string };

export type RunnerOpenRequest = { homeId: string; homeRun: string };
export type RunnerRun = {
  processId: string;
  provider: RunnerProviderId;
  key: string;
  messages: string[];
};
export type RunnerOpenAnswer = {
  enabled: boolean;
  platform: RunnerPlatform;
  root: string;
  providers: RunnerProvider[];
  runs: RunnerRun[];
};

export type RunnerDoorRequest = { homeId: string; trial: boolean };
export type RunnerUseRequest = { homeId: string; inUse: boolean };

export type RunnerDoorAnswer = { port: number; token: string; hostKeys: string[] };

export type RunnerLaunchFile = { token: string; text: string };

export type RunnerStartRequest = {
  homeId: string;
  homeRun: string;
  processId: string;
  provider: RunnerProviderId;
  key: string | null;
  args: string[];
  files: RunnerLaunchFile[];
  cwd: string | null;
  env: Record<string, string>;
};
export type RunnerStartAnswer = { pid: number };

export type RunnerClaimRequest = { homeId: string; homeRun: string; processId: string };
export type RunnerClaimAnswer = { lastWrite: number; seen: number; last: number };

export type RunnerReadRequest = {
  homeId: string;
  processId: string;
  after: number;
  waitMs: number;
  journal: boolean;
};
export const RUNNER_STREAMS = ["stdin", "stdout", "stderr"] as const;
export type RunnerStream = (typeof RUNNER_STREAMS)[number];
export type RunnerOutput = { seq: number; stream: RunnerStream; data: string };
export type RunnerExit = { code: number | null; signal: string | null };
export type RunnerReadAnswer = { output: RunnerOutput[]; exit: RunnerExit | null };

export type RunnerWriteRequest = { homeId: string; processId: string; seq: number; data: string; end: boolean };

export const RUNNER_SIGNALS = ["SIGTERM", "SIGINT", "SIGKILL"] as const;
export type RunnerSignal = (typeof RUNNER_SIGNALS)[number];
export type RunnerStopRequest = { homeId: string; processId: string; signal: RunnerSignal };

export const RUNNER_WAIT_REASONS = ["stop", "stall", "steer"] as const;
export type RunnerWaitReason = (typeof RUNNER_WAIT_REASONS)[number];
export type RunnerTerminal = { itemId: string; processId: string; command: string };
export type RunnerWaitsRequest = {
  homeId: string;
  processId: string;
  path: string;
  threadId: string;
  turnId: string;
  reason: RunnerWaitReason;
  terminals: RunnerTerminal[];
  candidates: { itemId: string; processId: string }[];
};
export type RunnerWaitsAnswer = { processIds: string[] };

export type RunnerFileEntry = { path: string; size: number; hash: string; executable: boolean };
export type RunnerListFilesRequest = { homeId: string; folder: string; after: string | null };
export type RunnerForgetSessionsRequest = { homeId: string; sessionIds: string[] };
export type RunnerListFilesAnswer = { files: RunnerFileEntry[]; skipped: string[]; next: string | null };

export type RunnerReadFileRequest = { homeId: string; path: string; offset: number };
export type RunnerReadFileAnswer = { data: string; end: boolean };

export type RunnerWriteFileRequest = {
  homeId: string;
  path: string;
  uploadId: string;
  offset: number;
  data: string;
  finish: { hash: string; executable: boolean | null; expected: string | null } | null;
};
export type RunnerRemoveFileRequest = { homeId: string; path: string; expected: string };
export type RunnerFileChangeAnswer = { applied: boolean };

function invalid(): never {
  throw new Error("Invalid runner value.");
}

function record(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : invalid();
}

function text(value: unknown, maximum: number, minimum = 0): string {
  return isString(value) && value.length >= minimum && value.length <= maximum && !value.includes("\0")
    ? value
    : invalid();
}

function identifier(value: unknown): string {
  return isString(value) && /^[A-Za-z0-9_-]{1,128}$/u.test(value) ? value : invalid();
}

function whole(value: unknown, minimum: number, maximum: number): number {
  return isNumber(value) && Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : invalid();
}

function flag(value: unknown): boolean {
  return isBoolean(value) ? value : invalid();
}

function rows<Row>(value: unknown, maximum: number, decode: (row: unknown) => Row): Row[] {
  return Array.isArray(value) && value.length <= maximum ? value.map(decode) : invalid();
}

function bytes(value: unknown, maximum: number): string {
  return isString(value) && value.length <= Math.ceil(maximum / 3) * 4 && /^[A-Za-z0-9+/]*={0,2}$/u.test(value)
    ? value
    : invalid();
}

function hash(value: unknown): string {
  return isString(value) && /^[a-f0-9]{64}$/u.test(value) ? value : invalid();
}

export function isRunnerPath(value: unknown): value is string {
  if (!isString(value) || value.length === 0 || value.length > RUNNER_LIMITS.path) return false;
  if (/[\0\\]/u.test(value) || /^[A-Za-z]:/u.test(value)) return false;
  return value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function relativePath(value: unknown): string {
  return isRunnerPath(value) ? value : invalid();
}

function provider(value: unknown): RunnerProviderId {
  return isOneOf(RUNNER_PROVIDERS, value) ? value : invalid();
}

function runKey(value: unknown): string {
  return isString(value) && /^[A-Za-z0-9:_-]{1,200}$/u.test(value) ? value : invalid();
}

function variables(value: unknown): Record<string, string> {
  const entries = Object.entries(record(value));
  if (entries.length > RUNNER_LIMITS.variables) return invalid();
  return Object.fromEntries(
    entries.map(([name, content]) => [
      /^[A-Z_][A-Z0-9_]{0,127}$/iu.test(name) ? name : invalid(),
      text(content, RUNNER_LIMITS.variableValue),
    ]),
  );
}

export function decodeRunnerOpenRequest(value: unknown): RunnerOpenRequest {
  const open = record(value);
  return { homeId: identifier(open.homeId), homeRun: identifier(open.homeRun) };
}

export function decodeRunnerOpenAnswer(value: unknown): RunnerOpenAnswer {
  const answer = record(value);
  return {
    enabled: flag(answer.enabled),
    platform: isOneOf(RUNNER_PLATFORMS, answer.platform) ? answer.platform : invalid(),
    root: text(answer.root, RUNNER_LIMITS.path, 1),
    providers: rows(answer.providers, 64, (row) => record(row)).flatMap((row) =>
      isOneOf(RUNNER_PROVIDERS, row.id) ? [{ id: row.id, version: text(row.version, 128) }] : [],
    ),
    runs: rows(answer.runs, RUNNER_LIMITS.runs, (row) => {
      const run = record(row);
      return {
        processId: identifier(run.processId),
        provider: provider(run.provider),
        key: runKey(run.key),
        messages: rows(run.messages, RUNNER_LIMITS.runMessages, identifier),
      };
    }),
  };
}

export function decodeRunnerUseRequest(value: unknown): RunnerUseRequest {
  const use = record(value);
  return { homeId: identifier(use.homeId), inUse: flag(use.inUse) };
}

export function decodeRunnerDoorRequest(value: unknown): RunnerDoorRequest {
  const door = record(value);
  return { homeId: identifier(door.homeId), trial: flag(door.trial) };
}

const HOST_KEY = /^[a-z0-9@.-]{1,64} [A-Za-z0-9+/]{1,4096}={0,2}$/u;

export function isRunnerHostKey(value: unknown): value is string {
  return isString(value) && HOST_KEY.test(value);
}

export function decodeRunnerDoorAnswer(value: unknown): RunnerDoorAnswer {
  const door = record(value);
  return {
    port: whole(door.port, 1, 65_535),
    token: identifier(door.token),
    hostKeys: Array.isArray(door.hostKeys)
      ? door.hostKeys.filter(isRunnerHostKey).slice(0, RUNNER_LIMITS.hostKeys)
      : [],
  };
}

export function decodeRunnerStartRequest(value: unknown): RunnerStartRequest {
  const start = record(value);
  return {
    homeId: identifier(start.homeId),
    homeRun: identifier(start.homeRun),
    processId: identifier(start.processId),
    provider: provider(start.provider),
    key: start.key === null ? null : runKey(start.key),
    args: rows(start.args, RUNNER_LIMITS.arguments, (argument) => text(argument, RUNNER_LIMITS.argument)),
    files: rows(start.files, RUNNER_LIMITS.launchFiles, (row) => {
      const file = record(row);
      return { token: identifier(file.token), text: text(file.text, RUNNER_LIMITS.launchFileText) };
    }),
    cwd: start.cwd === null ? null : relativePath(start.cwd),
    env: variables(start.env),
  };
}

export function decodeRunnerStartAnswer(value: unknown): RunnerStartAnswer {
  return { pid: whole(record(value).pid, 1, Number.MAX_SAFE_INTEGER) };
}

export function decodeRunnerClaimRequest(value: unknown): RunnerClaimRequest {
  const claim = record(value);
  return {
    homeId: identifier(claim.homeId),
    homeRun: identifier(claim.homeRun),
    processId: identifier(claim.processId),
  };
}

export function decodeRunnerClaimAnswer(value: unknown): RunnerClaimAnswer {
  const claim = record(value);
  const count = (entry: unknown) => whole(entry, 0, Number.MAX_SAFE_INTEGER);
  return { lastWrite: count(claim.lastWrite), seen: count(claim.seen), last: count(claim.last) };
}

export function decodeRunnerReadRequest(value: unknown): RunnerReadRequest {
  const read = record(value);
  return {
    homeId: identifier(read.homeId),
    processId: identifier(read.processId),
    after: whole(read.after, 0, Number.MAX_SAFE_INTEGER),
    waitMs: whole(read.waitMs, 0, RUNNER_LIMITS.waitMs),
    journal: flag(read.journal),
  };
}

export function decodeRunnerReadAnswer(value: unknown): RunnerReadAnswer {
  const answer = record(value);
  return {
    output: rows(answer.output, RUNNER_LIMITS.readChunks, (row) => {
      const output = record(row);
      return {
        seq: whole(output.seq, 1, Number.MAX_SAFE_INTEGER),
        stream: isOneOf(RUNNER_STREAMS, output.stream) ? output.stream : invalid(),
        data: bytes(output.data, RUNNER_LIMITS.readBytes),
      };
    }),
    exit: answer.exit === null ? null : decodeExit(answer.exit),
  };
}

function decodeExit(value: unknown): RunnerExit {
  const exit = record(value);
  return {
    code: exit.code === null ? null : whole(exit.code, -(2 ** 31), 2 ** 32),
    signal: exit.signal === null ? null : text(exit.signal, 32, 1),
  };
}

export function decodeRunnerWriteRequest(value: unknown): RunnerWriteRequest {
  const write = record(value);
  return {
    homeId: identifier(write.homeId),
    processId: identifier(write.processId),
    seq: whole(write.seq, 1, Number.MAX_SAFE_INTEGER),
    data: bytes(write.data, RUNNER_LIMITS.chunkBytes),
    end: flag(write.end),
  };
}

export function decodeRunnerStopRequest(value: unknown): RunnerStopRequest {
  const stop = record(value);
  return {
    homeId: identifier(stop.homeId),
    processId: identifier(stop.processId),
    signal: isOneOf(RUNNER_SIGNALS, stop.signal) ? stop.signal : invalid(),
  };
}

export function decodeRunnerWaitsRequest(value: unknown): RunnerWaitsRequest {
  const waits = record(value);
  const name = (entry: unknown) => text(entry, RUNNER_LIMITS.path, 1);
  return {
    homeId: identifier(waits.homeId),
    processId: identifier(waits.processId),
    path: name(waits.path),
    threadId: identifier(waits.threadId),
    turnId: name(waits.turnId),
    reason: isOneOf(RUNNER_WAIT_REASONS, waits.reason) ? waits.reason : invalid(),
    terminals: rows(waits.terminals, RUNNER_LIMITS.terminals, (row) => {
      const terminal = record(row);
      return {
        itemId: name(terminal.itemId),
        processId: name(terminal.processId),
        command: text(terminal.command, RUNNER_LIMITS.terminalCommand),
      };
    }),
    candidates: rows(waits.candidates, RUNNER_LIMITS.terminals, (row) => {
      const candidate = record(row);
      return { itemId: name(candidate.itemId), processId: name(candidate.processId) };
    }),
  };
}

export function decodeRunnerWaitsAnswer(value: unknown): RunnerWaitsAnswer {
  return {
    processIds: rows(record(value).processIds, RUNNER_LIMITS.terminals, (row) => text(row, RUNNER_LIMITS.path, 1)),
  };
}

export function decodeRunnerForgetSessionsRequest(value: unknown): RunnerForgetSessionsRequest {
  const forget = record(value);
  return {
    homeId: identifier(forget.homeId),
    sessionIds: rows(forget.sessionIds, RUNNER_LIMITS.forgottenSessions, (row) => {
      const id = identifier(row);
      return CLAUDE_SESSION_ID.test(id) ? id : invalid();
    }),
  };
}

export function decodeRunnerListFilesRequest(value: unknown): RunnerListFilesRequest {
  const list = record(value);
  return {
    homeId: identifier(list.homeId),
    folder: relativePath(list.folder),
    after: list.after === null ? null : relativePath(list.after),
  };
}

export function decodeRunnerListFilesAnswer(value: unknown): RunnerListFilesAnswer {
  const answer = record(value);
  return {
    files: rows(answer.files, RUNNER_LIMITS.filesPerPage, (row) => {
      const file = record(row);
      return {
        path: relativePath(file.path),
        size: whole(file.size, 0, RUNNER_LIMITS.fileBytes),
        hash: hash(file.hash),
        executable: flag(file.executable),
      };
    }),
    skipped: rows(answer.skipped, RUNNER_LIMITS.filesPerPage, relativePath),
    next: answer.next === null ? null : relativePath(answer.next),
  };
}

function offset(value: unknown): number {
  return whole(value, 0, RUNNER_LIMITS.fileBytes);
}

export function decodeRunnerReadFileRequest(value: unknown): RunnerReadFileRequest {
  const read = record(value);
  return { homeId: identifier(read.homeId), path: relativePath(read.path), offset: offset(read.offset) };
}

export function decodeRunnerReadFileAnswer(value: unknown): RunnerReadFileAnswer {
  const answer = record(value);
  return { data: bytes(answer.data, RUNNER_LIMITS.chunkBytes), end: flag(answer.end) };
}

export function decodeRunnerWriteFileRequest(value: unknown): RunnerWriteFileRequest {
  const write = record(value);
  const finish = write.finish === null ? null : record(write.finish);
  return {
    homeId: identifier(write.homeId),
    path: relativePath(write.path),
    uploadId: identifier(write.uploadId),
    offset: offset(write.offset),
    data: bytes(write.data, RUNNER_LIMITS.chunkBytes),
    finish: finish && {
      hash: hash(finish.hash),
      executable: finish.executable === null ? null : flag(finish.executable),
      expected: finish.expected === null ? null : hash(finish.expected),
    },
  };
}

export function decodeRunnerRemoveFileRequest(value: unknown): RunnerRemoveFileRequest {
  const remove = record(value);
  return { homeId: identifier(remove.homeId), path: relativePath(remove.path), expected: hash(remove.expected) };
}

export function decodeRunnerFileChangeAnswer(value: unknown): RunnerFileChangeAnswer {
  return { applied: flag(record(value).applied) };
}

export const RUNNER_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [RUNNER_ROUTES.open, adminRoute(decodeRunnerOpenRequest, decodeRunnerOpenAnswer)],
  [RUNNER_ROUTES.use, adminRoute(decodeRunnerUseRequest, empty)],
  [RUNNER_ROUTES.door, adminRoute(decodeRunnerDoorRequest, decodeRunnerDoorAnswer)],
  [RUNNER_ROUTES.start, adminRoute(decodeRunnerStartRequest, decodeRunnerStartAnswer)],
  [RUNNER_ROUTES.claim, adminRoute(decodeRunnerClaimRequest, decodeRunnerClaimAnswer)],
  [RUNNER_ROUTES.read, adminRoute(decodeRunnerReadRequest, decodeRunnerReadAnswer)],
  [RUNNER_ROUTES.write, adminRoute(decodeRunnerWriteRequest, empty)],
  [RUNNER_ROUTES.stop, adminRoute(decodeRunnerStopRequest, empty)],
  [RUNNER_ROUTES.waits, adminRoute(decodeRunnerWaitsRequest, decodeRunnerWaitsAnswer)],
  [RUNNER_ROUTES.forgetSessions, adminRoute(decodeRunnerForgetSessionsRequest, empty)],
  [RUNNER_ROUTES.listFiles, adminRoute(decodeRunnerListFilesRequest, decodeRunnerListFilesAnswer)],
  [RUNNER_ROUTES.readFile, adminRoute(decodeRunnerReadFileRequest, decodeRunnerReadFileAnswer)],
  [RUNNER_ROUTES.writeFile, adminRoute(decodeRunnerWriteFileRequest, decodeRunnerFileChangeAnswer)],
  [RUNNER_ROUTES.removeFile, adminRoute(decodeRunnerRemoveFileRequest, decodeRunnerFileChangeAnswer)],
]);
