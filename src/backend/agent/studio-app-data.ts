import { randomUUID } from "node:crypto";
import { appendFile, open, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import {
  isStudioAnswer,
  STUDIO_ANSWERS_PER_PAGE,
  STUDIO_APP_DATA_LIMIT,
  STUDIO_APP_PIECE_LIMIT,
  type StudioAnswer,
  type StudioAppDataInput,
  type StudioAppPatch,
  type StudioAppResult,
  studioAppItems,
  studioAppPatch,
} from "@openbot/contracts/studio-apps";
import { isGeneratedAgentId } from "@openbot/contracts/validation";
import { Effect, Semaphore } from "effect";
import { writeJsonFileAtomically } from "../atomic-json-file";
import { isMissingFileError } from "../file-errors";
import { storedIO, toStoredStateFailure } from "../stored-state-effects";
import { readVersionedJsonFile } from "../versioned-json-store";

export const STUDIO_APP_DATA_FOLDER = "app-studio-data";
const STORED_VERSION = 1;
const KEPT_ANSWERS = 10_000;
const KEPT_TEST_ANSWERS = 100;
const KEPT_ANSWER_CHARACTERS = 10 * 1_024 * 1_024;
const OPEN_APPS = 6;
const OPEN_UPLOADS = 8;
const UPLOAD_LIFETIME_MS = 2 * 60_000;
const SMALL_JOURNAL_BYTES = 64 * 1_024;
const JOURNAL_SYNC_DELAY = "1 second";

interface SavedApp {
  readonly items: Map<string, string>;
  readonly writePath: string;
  size: number;
  revision: number;
  journal: { usable: boolean; bytes: number };
  text?: string;
}

interface Upload {
  readonly pieces: string[];
  readonly startedAt: number;
}

interface SavedAnswers {
  readonly answers: readonly StudioAnswer[];
  readonly writePath: string;
}

function answerSize(answer: StudioAnswer): number {
  return JSON.stringify(answer).length;
}

function newestAnswers(answers: readonly StudioAnswer[]): StudioAnswer[] {
  let real = 0;
  let tests = 0;
  let size = 0;
  const isKept = (answer: StudioAnswer) => {
    if (answer.test) return ++tests <= KEPT_TEST_ANSWERS;
    size += answerSize(answer);
    return ++real <= KEPT_ANSWERS && size <= KEPT_ANSWER_CHARACTERS;
  };
  return answers.toReversed().filter(isKept).reverse();
}

function dataSize(items: ReadonlyMap<string, string>): number {
  let size = 0;
  for (const [key, value] of items) size += key.length + value.length;
  return size;
}

function entrySize(key: string, value: string | undefined): number {
  return value === undefined ? 0 : key.length + value.length;
}

function sizeAfter(app: SavedApp, patch: StudioAppPatch): number {
  let size = patch.clear ? 0 : app.size;
  if (!patch.clear)
    for (const key of new Set([...patch.remove, ...Object.keys(patch.set)])) size -= entrySize(key, app.items.get(key));
  for (const [key, value] of Object.entries(patch.set)) size += entrySize(key, value);
  return size;
}

function applyPatch(items: Map<string, string>, patch: StudioAppPatch): void {
  if (patch.clear) items.clear();
  for (const key of patch.remove) items.delete(key);
  for (const [key, value] of Object.entries(patch.set)) items.set(key, value);
}

function journalPath(writePath: string): string {
  return `${writePath}.journal`;
}

async function readJournal(writePath: string): Promise<string> {
  try {
    return await readFile(journalPath(writePath), "utf8");
  } catch (cause) {
    if (isMissingFileError(cause)) return "";
    throw cause;
  }
}

async function syncJournal(writePath: string): Promise<void> {
  const file = await open(journalPath(writePath), "r+");
  try {
    await file.datasync();
  } finally {
    await file.close();
  }
}

function journalChange(line: string): { revision: number; patch: StudioAppPatch } | null {
  try {
    const stored = JSON.parse(line);
    if (!isDynamicRecord(stored) || !Number.isSafeInteger(stored.revision)) return null;
    const patch = studioAppPatch(stored.patch);
    return patch && { revision: Number(stored.revision), patch };
  } catch {
    return null;
  }
}

function replayJournal(app: SavedApp, text: string): void {
  const lines = text.split("\n");
  const unfinished = lines.pop();
  if (unfinished) app.journal.usable = false;
  for (const line of lines) {
    const change = journalChange(line);
    if (change && change.revision <= app.revision) continue;
    if (change?.revision !== app.revision + 1) {
      app.journal.usable = false;
      return;
    }
    app.size = sizeAfter(app, change.patch);
    applyPatch(app.items, change.patch);
    app.revision = change.revision;
  }
}

function parsePatch(text: string): StudioAppPatch | null {
  try {
    return studioAppPatch(JSON.parse(text));
  } catch {
    return null;
  }
}

function keepLast<Value>(entries: Map<string, Value>, key: string, value: Value, limit: number) {
  entries.delete(key);
  entries.set(key, value);
  const oldest = entries.size > limit ? entries.keys().next().value : undefined;
  if (oldest !== undefined) entries.delete(oldest);
}

export class StudioAppData {
  readonly #root: string;
  readonly #queue = Semaphore.makeUnsafe(1);
  readonly #open = new Map<string, SavedApp>();
  readonly #answers = new Map<string, SavedAnswers>();
  readonly #uploads = new Map<string, Upload>();
  readonly #unsynced = new Set<string>();
  readonly #removed = new Set<string>();

  constructor(root: string) {
    this.#root = root;
  }

  request(input: StudioAppDataInput) {
    if (!isGeneratedAgentId(input.agentId)) return Effect.succeed<StudioAppResult>({ kind: "unavailable" });
    return this.#queue
      .withPermit(
        Effect.suspend(() =>
          this.#removed.has(input.agentId)
            ? Effect.succeed<StudioAppResult>({ kind: "unavailable" })
            : this.#answer(input),
        ),
      )
      .pipe(Effect.uninterruptible);
  }

  addAnswers(agentId: string, added: readonly StudioAnswer[]) {
    return this.#queue
      .withPermit(
        Effect.suspend(() =>
          this.#removed.has(agentId) || !isGeneratedAgentId(agentId)
            ? storedIO(() => Promise.reject(new Error("The app of these answers is deleted.")))
            : this.#keepAnswers(agentId, added),
        ),
      )
      .pipe(Effect.uninterruptible);
  }

  remove(agentId: string) {
    if (!isGeneratedAgentId(agentId)) return Effect.void;
    return this.#queue.withPermit(
      Effect.suspend(() => {
        this.#removed.add(agentId);
        this.#open.delete(agentId);
        for (const upload of this.#uploads.keys()) if (upload.startsWith(`${agentId}:`)) this.#uploads.delete(upload);
        this.#answers.delete(agentId);
        return storedIO(() => rm(join(this.#root, agentId), { recursive: true, force: true })).pipe(
          Effect.onError(() => Effect.sync(() => this.reopen(agentId))),
        );
      }),
    );
  }

  reopen(agentId: string): void {
    this.#removed.delete(agentId);
  }

  readonly #answer = Effect.fn("StudioAppData.answer")(function* (this: StudioAppData, input: StudioAppDataInput) {
    if (input.kind === "read") return this.#piece(yield* this.#load(input.agentId), input.from);
    if (input.kind === "clear") return yield* this.#change(input.agentId, { clear: true, set: {}, remove: [] });
    if (input.kind === "answers") return this.#answerPage(yield* this.#loadAnswers(input.agentId), input.from);
    if (input.kind === "overview") {
      const { answers } = yield* this.#loadAnswers(input.agentId);
      return { kind: "overview", answers: answers.length, canChange: true } satisfies StudioAppResult;
    }
    if (input.kind === "clear-answers") {
      const { writePath } = yield* this.#loadAnswers(input.agentId);
      yield* this.#writeAnswers(input.agentId, { answers: [], writePath });
      return { kind: "written" } satisfies StudioAppResult;
    }
    if (input.kind === "answer") {
      const { form, fields } = input;
      yield* this.#keepAnswers(input.agentId, [{ id: randomUUID(), at: Date.now(), form, test: true, fields }]);
      return { kind: "written" } satisfies StudioAppResult;
    }
    const upload = `${input.agentId}:${input.id}`;
    const now = Date.now();
    for (const [id, { startedAt }] of this.#uploads) if (now - startedAt > UPLOAD_LIFETIME_MS) this.#uploads.delete(id);
    const { pieces, startedAt } =
      input.part === 0
        ? { pieces: [], startedAt: now }
        : (this.#uploads.get(upload) ?? { pieces: null, startedAt: now });
    if (!pieces || pieces.length !== input.part) return { kind: "again" } satisfies StudioAppResult;
    pieces.push(input.text);
    if (!input.last) {
      keepLast(this.#uploads, upload, { pieces, startedAt }, OPEN_UPLOADS);
      return { kind: "written" } satisfies StudioAppResult;
    }
    this.#uploads.delete(upload);
    const patch = parsePatch(pieces.join(""));
    return patch ? yield* this.#change(input.agentId, patch) : ({ kind: "full" } satisfies StudioAppResult);
  }).bind(this);

  #answerPage({ answers }: SavedAnswers, from: number): StudioAppResult {
    const page: StudioAnswer[] = [];
    let size = 0;
    for (const answer of answers.slice(from, from + STUDIO_ANSWERS_PER_PAGE)) {
      size += answerSize(answer);
      if (page.length && size > STUDIO_APP_PIECE_LIMIT) break;
      page.push(answer);
    }
    const next = from + page.length;
    return {
      kind: "answers",
      answers: page,
      next: page.length && next < answers.length ? next : null,
      total: answers.length,
      stale: false,
    };
  }

  readonly #loadAnswers = Effect.fn("StudioAppData.loadAnswers")(function* (this: StudioAppData, agentId: string) {
    const open = this.#answers.get(agentId);
    if (open) return open;
    const file = yield* readVersionedJsonFile<StudioAnswer[]>(join(this.#root, agentId, "answers.json"), {
      current: STORED_VERSION,
      releases: {
        [STORED_VERSION]: (stored) => {
          if (!Array.isArray(stored.answers)) throw new Error("Invalid App Studio answers file.");
          return stored.answers.filter(isStudioAnswer);
        },
      },
    }).pipe(toStoredStateFailure);
    if (file.state === "unreadable")
      return yield* storedIO(() => Promise.reject(new Error("The answers are unreadable.")));
    const saved: SavedAnswers = { answers: file.value ?? [], writePath: file.writePath };
    keepLast(this.#answers, agentId, saved, OPEN_APPS);
    return saved;
  }).bind(this);

  readonly #keepAnswers = Effect.fn("StudioAppData.keepAnswers")(function* (
    this: StudioAppData,
    agentId: string,
    added: readonly StudioAnswer[],
  ) {
    const { answers, writePath } = yield* this.#loadAnswers(agentId);
    const known = new Set(answers.map(({ id }) => id));
    const fresh = added.filter(({ id }) => !known.has(id));
    if (fresh.length) yield* this.#writeAnswers(agentId, { answers: newestAnswers([...answers, ...fresh]), writePath });
  }).bind(this);

  readonly #writeAnswers = Effect.fn("StudioAppData.writeAnswers")(function* (
    this: StudioAppData,
    agentId: string,
    saved: SavedAnswers,
  ) {
    yield* writeJsonFileAtomically(
      saved.writePath,
      { version: STORED_VERSION, answers: saved.answers },
      { createDirectory: true },
    ).pipe(toStoredStateFailure);
    keepLast(this.#answers, agentId, saved, OPEN_APPS);
  }).bind(this);

  #piece(app: SavedApp, from: number): StudioAppResult {
    app.text ??= JSON.stringify(Object.fromEntries(app.items));
    const end = from + STUDIO_APP_PIECE_LIMIT;
    return {
      kind: "saved",
      text: app.text.slice(from, end),
      next: end < app.text.length ? end : null,
      revision: app.revision,
    };
  }

  readonly #load = Effect.fn("StudioAppData.load")(function* (this: StudioAppData, agentId: string) {
    const open = this.#open.get(agentId);
    if (open) return open;
    const path = join(this.#root, agentId, "data.json");
    const file = yield* readVersionedJsonFile<Pick<SavedApp, "items" | "revision">>(path, {
      current: STORED_VERSION,
      releases: {
        [STORED_VERSION]: (stored) => {
          const items = studioAppItems(stored.items);
          if (!items || !Number.isSafeInteger(stored.revision)) throw new Error("Invalid App Studio data file.");
          return { items: new Map(Object.entries(items)), revision: Number(stored.revision) };
        },
      },
    }).pipe(toStoredStateFailure);
    if (file.state === "unreadable") return yield* storedIO(() => Promise.reject(new Error("App data is unreadable.")));
    const items = file.value?.items ?? new Map<string, string>();
    const text = yield* storedIO(() => readJournal(file.writePath));
    const app: SavedApp = {
      items,
      writePath: file.writePath,
      size: dataSize(items),
      revision: file.value?.revision ?? 0,
      journal: { usable: file.value !== null, bytes: Buffer.byteLength(text) },
    };
    if (file.value) replayJournal(app, text);
    keepLast(this.#open, agentId, app, OPEN_APPS);
    return app;
  }).bind(this);

  readonly #change = Effect.fn("StudioAppData.change")(function* (
    this: StudioAppData,
    agentId: string,
    patch: StudioAppPatch,
  ) {
    const app = yield* this.#load(agentId);
    const size = sizeAfter(app, patch);
    if (size > STUDIO_APP_DATA_LIMIT) return { kind: "full" } satisfies StudioAppResult;
    const line = `${JSON.stringify({ revision: app.revision + 1, patch })}\n`;
    const bytes = app.journal.bytes + Buffer.byteLength(line);
    const { usable } = app.journal;
    app.journal.usable = false;
    if (usable && !patch.clear && bytes <= Math.max(SMALL_JOURNAL_BYTES, app.size)) {
      yield* storedIO(() => appendFile(journalPath(app.writePath), line, { mode: 0o600 }));
      app.journal = { usable: true, bytes };
      yield* this.#syncSoon(app.writePath);
    } else {
      yield* this.#rewrite(app, patch);
    }
    applyPatch(app.items, patch);
    app.size = size;
    app.revision += 1;
    delete app.text;
    keepLast(this.#open, agentId, app, OPEN_APPS);
    return { kind: "written" } satisfies StudioAppResult;
  }).bind(this);

  readonly #rewrite = Effect.fn("StudioAppData.rewrite")(function* (
    this: StudioAppData,
    app: SavedApp,
    patch: StudioAppPatch,
  ) {
    const items = new Map(app.items);
    applyPatch(items, patch);
    yield* writeJsonFileAtomically(
      app.writePath,
      { version: STORED_VERSION, revision: app.revision + 1, items: Object.fromEntries(items) },
      { createDirectory: true },
    ).pipe(toStoredStateFailure);
    app.journal = yield* storedIO(() => writeFile(journalPath(app.writePath), "", { mode: 0o600 })).pipe(
      Effect.match({
        onSuccess: () => ({ usable: true, bytes: 0 }),
        onFailure: () => ({ usable: false, bytes: 0 }),
      }),
    );
  }).bind(this);

  readonly #syncSoon = Effect.fn("StudioAppData.syncSoon")(function* (this: StudioAppData, writePath: string) {
    if (this.#unsynced.has(writePath)) return;
    this.#unsynced.add(writePath);
    yield* Effect.sleep(JOURNAL_SYNC_DELAY).pipe(
      Effect.andThen(
        this.#queue.withPermit(
          Effect.suspend(() => {
            this.#unsynced.delete(writePath);
            return storedIO(() => syncJournal(writePath)).pipe(Effect.ignore);
          }),
        ),
      ),
      Effect.forkDetach,
    );
  }).bind(this);
}
