import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { type FileHandle, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Schema } from "effect";

const SNAPSHOT_MAXIMUM_AGE_MILLISECONDS = 10 * 60_000;
const SNAPSHOT_FUTURE_SKEW_MILLISECONDS = 30_000;
const SNAPSHOT_SIGNATURE_CONTEXT = "openbot-signal-state-v1.";
const SNAPSHOT_FILE = "signal-state.json";
const SNAPSHOT_BYTES_LIMIT = 64 * 1024 * 1024;

const Expiring = Schema.Tuple([Schema.String, Schema.Number]);
export const TrustedResumeToken = Schema.Tuple([
  Schema.String,
  Schema.Struct({
    expiresAt: Schema.Number,
    hostId: Schema.String,
    sessionId: Schema.String,
    authEpoch: Schema.Number,
  }),
]);

export const SignalRefusals = Schema.Struct({
  usedTicketIds: Schema.Array(Expiring),
  revokedEpochs: Schema.Array(Expiring),
  revokedSessions: Schema.Array(Expiring),
  revokedMemberships: Schema.optional(Schema.Array(Expiring)),
  endedHostSessions: Schema.Array(Schema.Tuple([Schema.String, Schema.Array(Expiring)])),
  slackRouteFloors: Schema.Array(Expiring),
  telegramRouteFloors: Schema.Array(Expiring),
  discordRouteFloors: Schema.Array(Expiring),
  webhookRouteFloors: Schema.Array(Expiring),
});
export type SignalRefusals = typeof SignalRefusals.Type;
export type TrustedResumeTokenEntry = typeof TrustedResumeToken.Type;

interface SignalRefusalsInput {
  readonly usedTicketIds: Iterable<readonly [string, number]>;
  readonly revokedEpochs: Iterable<readonly [string, number]>;
  readonly revokedSessions: Iterable<readonly [string, number]>;
  readonly revokedMemberships?: Iterable<readonly [string, number]>;
  readonly endedHostSessions: Iterable<readonly [string, readonly (readonly [string, number])[]]>;
  readonly slackRouteFloors: Iterable<readonly [string, number]>;
  readonly telegramRouteFloors: Iterable<readonly [string, number]>;
  readonly discordRouteFloors: Iterable<readonly [string, number]>;
  readonly webhookRouteFloors: Iterable<readonly [string, number]>;
}

export interface SignalStatePayload {
  readonly version: 1;
  readonly signalId: string;
  readonly writtenAt: number;
  readonly lastAuthEventAt: number | null;
  readonly ticketCutoff: number;
  readonly routeCutoff: number;
  readonly trusted: Iterable<TrustedResumeTokenEntry>;
  readonly refusals: SignalRefusalsInput;
}

interface SnapshotHead {
  readonly version: 1;
  readonly signalId: string;
  readonly writtenAt: number;
  readonly lastAuthEventAt: number | null;
  readonly ticketCutoff: number;
  readonly routeCutoff: number;
}

interface RefusalLists {
  readonly usedTicketIds: readonly unknown[];
  readonly revokedEpochs: readonly unknown[];
  readonly revokedSessions: readonly unknown[];
  readonly revokedMemberships: readonly unknown[] | undefined;
  readonly endedHostSessions: readonly unknown[];
  readonly slackRouteFloors: readonly unknown[];
  readonly telegramRouteFloors: readonly unknown[];
  readonly discordRouteFloors: readonly unknown[];
  readonly webhookRouteFloors: readonly unknown[];
}

export interface SnapshotPart {
  readonly trusted: readonly TrustedResumeTokenEntry[];
  readonly refusals: SignalRefusals;
}

type SnapshotRefusal = "format" | "signature" | "signal" | "old" | "future";

class SnapshotFileError extends Schema.TaggedError<SnapshotFileError>()("SnapshotFileError", {
  message: Schema.String,
}) {}

function sign(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(SNAPSHOT_SIGNATURE_CONTEXT).update(payload).digest();
}

const TURN_MILLISECONDS = 8;
const ARRAY_BATCH_LENGTH = 2_000;
const LIST_SLICE_LENGTH = 2_000;
const WRITE_CHUNK_LENGTH = 1_048_576;

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

const escapedJsonText = (text: string) => JSON.stringify(text).slice(1, -1);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function decodeExpiringSlice(
  list: readonly unknown[],
  start: number,
  end: number,
): (readonly [string, number])[] | null {
  const limit = Math.min(list.length, end);
  const out: (readonly [string, number])[] = [];
  for (let index = start; index < limit; index += 1) {
    const item = list[index];
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || !isFiniteNumber(item[1]))
      return null;
    out.push([item[0], item[1]]);
  }
  return out;
}

function decodeEndedHostSessionsSlice(
  list: readonly unknown[],
  start: number,
  end: number,
): (readonly [string, readonly (readonly [string, number])[]])[] | null {
  const limit = Math.min(list.length, end);
  const out: (readonly [string, readonly (readonly [string, number])[]])[] = [];
  for (let index = start; index < limit; index += 1) {
    const item = list[index];
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || !Array.isArray(item[1]))
      return null;
    const sessions = decodeExpiringSlice(item[1], 0, item[1].length);
    if (!sessions) return null;
    out.push([item[0], sessions]);
  }
  return out;
}

function decodeTrustedSlice(list: readonly unknown[], start: number, end: number): TrustedResumeTokenEntry[] | null {
  const limit = Math.min(list.length, end);
  const out: TrustedResumeTokenEntry[] = [];
  for (let index = start; index < limit; index += 1) {
    const item = list[index];
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || !isDynamicRecord(item[1]))
      return null;
    const meta = item[1];
    if (
      !isFiniteNumber(meta.expiresAt) ||
      typeof meta.hostId !== "string" ||
      typeof meta.sessionId !== "string" ||
      !isFiniteNumber(meta.authEpoch)
    )
      return null;
    out.push([
      item[0],
      {
        expiresAt: meta.expiresAt,
        hostId: meta.hostId,
        sessionId: meta.sessionId,
        authEpoch: meta.authEpoch,
      },
    ]);
  }
  return out;
}

function decodeRefusalListsObject(value: unknown): RefusalLists | null {
  if (!isDynamicRecord(value)) return null;
  const {
    usedTicketIds,
    revokedEpochs,
    revokedSessions,
    revokedMemberships,
    endedHostSessions,
    slackRouteFloors,
    telegramRouteFloors,
    discordRouteFloors,
    webhookRouteFloors,
  } = value;
  if (
    !Array.isArray(usedTicketIds) ||
    !Array.isArray(revokedEpochs) ||
    !Array.isArray(revokedSessions) ||
    (revokedMemberships !== undefined && !Array.isArray(revokedMemberships)) ||
    !Array.isArray(endedHostSessions) ||
    !Array.isArray(slackRouteFloors) ||
    !Array.isArray(telegramRouteFloors) ||
    !Array.isArray(discordRouteFloors) ||
    !Array.isArray(webhookRouteFloors)
  )
    return null;
  return {
    usedTicketIds,
    revokedEpochs,
    revokedSessions,
    revokedMemberships,
    endedHostSessions,
    slackRouteFloors,
    telegramRouteFloors,
    discordRouteFloors,
    webhookRouteFloors,
  };
}

function decodeRefusalSlice(lists: RefusalLists, start: number, end: number): SignalRefusals | null {
  const usedTicketIds = decodeExpiringSlice(lists.usedTicketIds, start, end);
  if (!usedTicketIds) return null;
  const revokedEpochs = decodeExpiringSlice(lists.revokedEpochs, start, end);
  if (!revokedEpochs) return null;
  const revokedSessions = decodeExpiringSlice(lists.revokedSessions, start, end);
  if (!revokedSessions) return null;
  const revokedMemberships =
    lists.revokedMemberships === undefined ? undefined : decodeExpiringSlice(lists.revokedMemberships, start, end);
  if (revokedMemberships === null) return null;
  const endedHostSessions = decodeEndedHostSessionsSlice(lists.endedHostSessions, start, end);
  if (!endedHostSessions) return null;
  const slackRouteFloors = decodeExpiringSlice(lists.slackRouteFloors, start, end);
  if (!slackRouteFloors) return null;
  const telegramRouteFloors = decodeExpiringSlice(lists.telegramRouteFloors, start, end);
  if (!telegramRouteFloors) return null;
  const discordRouteFloors = decodeExpiringSlice(lists.discordRouteFloors, start, end);
  if (!discordRouteFloors) return null;
  const webhookRouteFloors = decodeExpiringSlice(lists.webhookRouteFloors, start, end);
  if (!webhookRouteFloors) return null;
  return {
    usedTicketIds,
    revokedEpochs,
    revokedSessions,
    ...(revokedMemberships !== undefined ? { revokedMemberships } : {}),
    endedHostSessions,
    slackRouteFloors,
    telegramRouteFloors,
    discordRouteFloors,
    webhookRouteFloors,
  };
}

function decodeSnapshotHead(value: DynamicRecord): SnapshotHead | null {
  if (
    value.version !== 1 ||
    typeof value.signalId !== "string" ||
    !isFiniteNumber(value.writtenAt) ||
    (value.lastAuthEventAt !== null && !isFiniteNumber(value.lastAuthEventAt)) ||
    !isFiniteNumber(value.ticketCutoff) ||
    !isFiniteNumber(value.routeCutoff)
  )
    return null;
  return {
    version: 1,
    signalId: value.signalId,
    writtenAt: value.writtenAt,
    lastAuthEventAt: value.lastAuthEventAt,
    ticketCutoff: value.ticketCutoff,
    routeCutoff: value.routeCutoff,
  };
}

function parseJsonRecord(text: string): DynamicRecord | null {
  try {
    const parsed = JSON.parse(text);
    return isDynamicRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function eachInTurns<T>(items: Iterable<T>, work: (item: T) => void): Promise<void> {
  await nextTurn();
  let turnStarted = performance.now();
  for (const item of items) {
    work(item);
    if (performance.now() - turnStarted < TURN_MILLISECONDS) continue;
    await nextTurn();
    turnStarted = performance.now();
  }
}

export async function sealSnapshotInTurns(payload: SignalStatePayload, secret: string): Promise<readonly string[]> {
  const signature = createHmac("sha256", secret).update(SNAPSHOT_SIGNATURE_CONTEXT);
  const sealed: string[] = ['{"payload":"'];
  let turnStarted = performance.now();
  const pushText = (text: string) => {
    signature.update(text);
    sealed.push(escapedJsonText(text));
  };
  const maybeYield = async () => {
    if (performance.now() - turnStarted < TURN_MILLISECONDS) return;
    await nextTurn();
    turnStarted = performance.now();
  };
  const writeArray = async (items: Iterable<unknown>) => {
    if (Array.isArray(items)) {
      if (items.length === 0) {
        pushText("[]");
        return;
      }
      pushText("[");
      for (let start = 0; start < items.length; start += ARRAY_BATCH_LENGTH) {
        const end = Math.min(items.length, start + ARRAY_BATCH_LENGTH);
        const batch = start === 0 && end === items.length ? items : items.slice(start, end);
        const body = JSON.stringify(batch).slice(1, -1);
        pushText(start === 0 ? body : `,${body}`);
        if (end < items.length) await maybeYield();
      }
      pushText("]");
      return;
    }
    const batch: unknown[] = [];
    let first = true;
    pushText("[");
    for (const item of items) {
      batch.push(item);
      if (batch.length >= ARRAY_BATCH_LENGTH) {
        const body = JSON.stringify(batch).slice(1, -1);
        pushText(first ? body : `,${body}`);
        first = false;
        batch.length = 0;
        await maybeYield();
      }
    }
    if (batch.length > 0) {
      const body = JSON.stringify(batch).slice(1, -1);
      pushText(first ? body : `,${body}`);
    }
    pushText("]");
  };
  await nextTurn();
  turnStarted = performance.now();
  const head = JSON.stringify({
    version: payload.version,
    signalId: payload.signalId,
    writtenAt: payload.writtenAt,
    lastAuthEventAt: payload.lastAuthEventAt,
    ticketCutoff: payload.ticketCutoff,
    routeCutoff: payload.routeCutoff,
  }).slice(0, -1);
  pushText(`${head},"trusted":`);
  await writeArray(payload.trusted);
  pushText(',"refusals":{"usedTicketIds":');
  await writeArray(payload.refusals.usedTicketIds);
  pushText(',"revokedEpochs":');
  await writeArray(payload.refusals.revokedEpochs);
  pushText(',"revokedSessions":');
  await writeArray(payload.refusals.revokedSessions);
  if (payload.refusals.revokedMemberships !== undefined) {
    pushText(',"revokedMemberships":');
    await writeArray(payload.refusals.revokedMemberships);
  }
  pushText(',"endedHostSessions":');
  await writeArray(payload.refusals.endedHostSessions);
  pushText(',"slackRouteFloors":');
  await writeArray(payload.refusals.slackRouteFloors);
  pushText(',"telegramRouteFloors":');
  await writeArray(payload.refusals.telegramRouteFloors);
  pushText(',"discordRouteFloors":');
  await writeArray(payload.refusals.discordRouteFloors);
  pushText(',"webhookRouteFloors":');
  await writeArray(payload.refusals.webhookRouteFloors);
  pushText("}}");
  sealed.push(`","signature":${JSON.stringify(signature.digest("base64url"))}}`);
  return sealed;
}

export function jsonStringStream(
  prefix: string,
  pieces: readonly string[],
  suffix: string,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let next = -1;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (next === -1) controller.enqueue(encoder.encode(`${prefix}"`));
      else if (next < pieces.length) controller.enqueue(encoder.encode(escapedJsonText(pieces[next] ?? "")));
      else {
        controller.enqueue(encoder.encode(`"${suffix}`));
        controller.close();
      }
      next += 1;
    },
  });
}

const refusalListsLength = (lists: RefusalLists) =>
  Math.max(
    lists.usedTicketIds.length,
    lists.revokedEpochs.length,
    lists.revokedSessions.length,
    lists.revokedMemberships?.length ?? 0,
    lists.endedHostSessions.length,
    lists.slackRouteFloors.length,
    lists.telegramRouteFloors.length,
    lists.discordRouteFloors.length,
    lists.webhookRouteFloors.length,
  );

async function decodeInSlices<T>(
  length: number,
  decodeSlice: (start: number, end: number) => T | null,
): Promise<T[] | null> {
  const starts: number[] = [];
  const count = Math.max(1, Math.ceil(length / LIST_SLICE_LENGTH));
  for (let index = 0; index < count; index += 1) starts.push(index * LIST_SLICE_LENGTH);
  const parts: T[] = [];
  let refused = false;
  await eachInTurns(starts, (start) => {
    if (refused) return;
    const part = decodeSlice(start, start + LIST_SLICE_LENGTH);
    if (part === null) refused = true;
    else parts.push(part);
  });
  return refused ? null : parts;
}

export async function decodeRefusalsInTurns(text: string): Promise<SignalRefusals[] | null> {
  const parsed = parseJsonRecord(text);
  const lists = decodeRefusalListsObject(parsed);
  if (!lists) return null;
  return decodeInSlices(refusalListsLength(lists), (start, end) => decodeRefusalSlice(lists, start, end));
}

export type OpenedSnapshot =
  | { ok: true; head: SnapshotHead; parts: readonly SnapshotPart[] }
  | { ok: false; reason: SnapshotRefusal };

export async function openSnapshotInTurns(
  sealed: string,
  secret: string,
  signalId: string,
  now: number,
): Promise<OpenedSnapshot> {
  const envelope = parseJsonRecord(sealed);
  if (!envelope || typeof envelope.payload !== "string" || typeof envelope.signature !== "string")
    return { ok: false, reason: "format" };
  await nextTurn();
  const expected = sign(envelope.payload, secret);
  const actual = Buffer.from(envelope.signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return { ok: false, reason: "signature" };
  await nextTurn();
  const parsed = parseJsonRecord(envelope.payload);
  if (!parsed) return { ok: false, reason: "format" };
  const head = decodeSnapshotHead(parsed);
  const trustedList = parsed.trusted;
  const refusalLists = decodeRefusalListsObject(parsed.refusals);
  if (!head || !Array.isArray(trustedList) || !refusalLists) return { ok: false, reason: "format" };
  if (head.signalId !== signalId) return { ok: false, reason: "signal" };
  if (head.writtenAt > now + SNAPSHOT_FUTURE_SKEW_MILLISECONDS) return { ok: false, reason: "future" };
  if (now - head.writtenAt > SNAPSHOT_MAXIMUM_AGE_MILLISECONDS) return { ok: false, reason: "old" };
  const length = Math.max(trustedList.length, refusalListsLength(refusalLists));
  const parts = await decodeInSlices(length, (start, end): SnapshotPart | null => {
    const trusted = decodeTrustedSlice(trustedList, start, end);
    if (!trusted) return null;
    const refusals = decodeRefusalSlice(refusalLists, start, end);
    if (!refusals) return null;
    return { trusted, refusals };
  });
  if (!parts) return { ok: false, reason: "format" };
  return { ok: true, head, parts };
}

async function writeAll(file: FileHandle, bytes: Buffer): Promise<void> {
  let rest = bytes;
  while (rest.length > 0) {
    const { bytesWritten } = await file.write(rest);
    rest = rest.subarray(bytesWritten);
  }
}

export const writeSnapshotFile = Effect.fn("SignalState.write")(function* (
  directory: string,
  sealed: readonly string[],
) {
  const temporary = join(directory, `${SNAPSHOT_FILE}.${randomBytes(8).toString("hex")}.tmp`);
  yield* Effect.tryPromise({
    try: async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      try {
        const file = await open(temporary, "w", 0o600);
        try {
          let pending: string[] = [];
          let pendingLength = 0;
          for (const piece of sealed) {
            pending.push(piece);
            pendingLength += piece.length;
            if (pendingLength >= WRITE_CHUNK_LENGTH) {
              await writeAll(file, Buffer.from(pending.join("")));
              pending = [];
              pendingLength = 0;
            }
          }
          if (pending.length > 0) await writeAll(file, Buffer.from(pending.join("")));
        } finally {
          await file.close();
        }
        await rename(temporary, join(directory, SNAPSHOT_FILE));
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    catch: () => new SnapshotFileError({ message: "The Signal state could not be written." }),
  });
});

export const readSnapshotFile = Effect.fn("SignalState.read")(function* (directory: string) {
  return yield* Effect.tryPromise({
    try: async () => {
      const bytes = await readFile(join(directory, SNAPSHOT_FILE));
      return bytes.byteLength > SNAPSHOT_BYTES_LIMIT ? null : bytes.toString("utf8");
    },
    catch: () => new SnapshotFileError({ message: "The Signal state could not be read." }),
  }).pipe(Effect.catch(() => Effect.succeed(null)));
});
