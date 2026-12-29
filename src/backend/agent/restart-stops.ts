import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Schema } from "effect";
import { isMissingFileError } from "../file-errors";
import { restartStoppedProgramsNote, type StopNote } from "./developer-instructions";

const logger = createOpenBotLogger("restart-stops");

export const RESTART_STOPS_FILE = "openbot-restart-stops-v1.json";
export const RESTART_WAKE_LIMIT_MS = 30 * 60_000;

const KEPT_CHATS = 200;
const KEPT_PROGRAMS = 200;
const NAMED_PROGRAMS = 5;
const CHAT_TEXT_LENGTH = 16_000;

const LeftProgramAtQuit = Schema.Struct({
  name: Schema.String,
  folder: Schema.String,
  ports: Schema.Array(Schema.Number),
  pid: Schema.Number,
  start: Schema.String,
});
export type LeftProgramAtQuit = typeof LeftProgramAtQuit.Type;

const StoppedChat = Schema.Struct({
  agentId: Schema.String,
  threadId: Schema.String,
  text: Schema.String,
  stoppedAt: Schema.String,
});
type StoppedChat = typeof StoppedChat.Type;

const RestartStopsRecord = Schema.Struct({
  version: Schema.Literal(1),
  savedAt: Schema.String,
  chats: Schema.Array(StoppedChat),
  programs: Schema.Array(LeftProgramAtQuit),
});
type RestartStopsRecord = typeof RestartStopsRecord.Type;
const decodeRecord = Schema.decodeUnknownSync(RestartStopsRecord);

export interface UnfinishedChatWork {
  readonly agentId: string;
  readonly threadId: string;
  readonly text: string;
}

export interface EndedProgram {
  readonly agentId: string;
  readonly name: string;
  readonly ports: readonly number[];
}

export interface RestartStopsOptions {
  readonly file: string;
  readonly leftPrograms: () => readonly LeftProgramAtQuit[];
  readonly endedPrograms: (programs: readonly LeftProgramAtQuit[]) => Effect.Effect<readonly EndedProgram[]>;
}

export class RestartStops {
  readonly #options: RestartStopsOptions | null;
  readonly #redact: (text: string) => string;
  readonly #untold = new Map<string, StoppedChat>();
  readonly #captured = new Map<string, StoppedChat>();
  readonly #sentIn = new Map<string, string>();
  readonly #endedIn = new Map<string, string>();
  readonly #wakeThreads = new Set<string>();
  #programs: readonly LeftProgramAtQuit[] = [];
  #loaded = false;

  constructor(options: RestartStopsOptions | null, redact: (text: string) => string) {
    this.#options = options;
    this.#redact = redact;
  }

  saveAtQuit(work: readonly UnfinishedChatWork[]): void {
    if (!this.#options || !this.#loaded) return;
    const stoppedAt = new Date().toISOString();
    for (const [threadId, chat] of this.#untold)
      if (this.#wakeThreads.has(threadId)) this.#untold.set(threadId, { ...chat, stoppedAt });
    for (const { agentId, threadId, text } of work)
      this.#captured.set(threadId, {
        agentId,
        threadId,
        text: this.#redact(text).slice(0, CHAT_TEXT_LENGTH),
        stoppedAt,
      });
    const saved = new Set(this.#programs.map(({ pid }) => pid));
    const added = this.#options
      .leftPrograms()
      .filter(({ pid }) => !saved.has(pid))
      .map((program) => ({ ...program, name: this.#redact(program.name) }));
    this.#programs = [...this.#programs, ...added].slice(-KEPT_PROGRAMS);
    this.#write();
  }

  readonly load = Effect.fn("RestartStops.load")(function* (
    this: RestartStops,
    mainThread: (agentId: string) => string | null,
  ) {
    this.#untold.clear();
    this.#captured.clear();
    this.#sentIn.clear();
    this.#endedIn.clear();
    this.#wakeThreads.clear();
    this.#programs = [];
    const record = this.#read();
    this.#loaded = true;
    if (!this.#options || !record) return [];
    for (const chat of record.chats) if (mainThread(chat.agentId) !== null) this.#untold.set(chat.threadId, chat);
    const ended = record.programs.length > 0 ? yield* this.#options.endedPrograms(record.programs) : [];
    for (const agentId of new Set(ended.map((program) => program.agentId))) {
      const programs = ended.filter((program) => program.agentId === agentId);
      const threadId = mainThread(agentId);
      if (threadId === null) continue;
      const named = programs
        .sort((left, right) => Number(right.ports.length > 0) - Number(left.ports.length > 0))
        .slice(0, NAMED_PROGRAMS);
      const text = restartStoppedProgramsNote(named, programs.length - named.length);
      this.#untold.set(
        threadId,
        joinChats(this.#untold.get(threadId), { agentId, threadId, text, stoppedAt: record.savedAt }),
      );
    }
    this.#write();
    const now = Date.now();
    const wakes = [...this.#untold.values()].filter(
      ({ agentId, threadId, stoppedAt }) =>
        mainThread(agentId) === threadId && now - Date.parse(stoppedAt) <= RESTART_WAKE_LIMIT_MS,
    );
    for (const { threadId } of wakes) this.#wakeThreads.add(threadId);
    return wakes;
  });

  wakeNote(threadId: string): StopNote | undefined {
    return this.#wakeThreads.has(threadId) ? this.note(threadId) : undefined;
  }

  note(threadId: string): StopNote | undefined {
    return this.#untold.get(threadId);
  }

  sent(threadId: string, note: StopNote, turnId: string): void {
    if (this.#untold.get(threadId) !== note) return;
    this.#sentIn.set(threadId, turnId);
    this.#dropTold(threadId);
  }

  turnEnded(threadId: string, turnId: string): void {
    if (!this.#untold.has(threadId)) return;
    this.#endedIn.set(threadId, turnId);
    this.#dropTold(threadId);
  }

  #dropTold(threadId: string): void {
    const turnId = this.#sentIn.get(threadId);
    if (turnId === undefined || this.#endedIn.get(threadId) !== turnId) return;
    this.#forgetTurns(threadId);
    this.#untold.delete(threadId);
    this.#write();
  }

  #forgetTurns(threadId: string): void {
    this.#sentIn.delete(threadId);
    this.#endedIn.delete(threadId);
  }

  forget(threadId: string): void {
    this.#forgetTurns(threadId);
    const untold = this.#untold.delete(threadId);
    const captured = this.#captured.delete(threadId);
    if (untold || captured) this.#write();
  }

  forgetAgent(agentId: string): void {
    for (const chats of [this.#untold, this.#captured])
      for (const chat of chats.values()) if (chat.agentId === agentId) this.forget(chat.threadId);
  }

  #chats(): StoppedChat[] {
    const chats = new Map(this.#untold);
    for (const [threadId, chat] of this.#captured) chats.set(threadId, joinChats(chats.get(threadId), chat));
    return [...chats.values()].slice(-KEPT_CHATS);
  }

  #read(): RestartStopsRecord | null {
    if (!this.#options) return null;
    try {
      return decodeRecord(JSON.parse(readFileSync(this.#options.file, "utf8")));
    } catch (error) {
      if (!isMissingFileError(error))
        logger.warn("The list of work that a restart stopped could not be read.", toLogValue(error));
      return null;
    }
  }

  #write(): void {
    if (!this.#options) return;
    const { file } = this.#options;
    const chats = this.#chats();
    try {
      if (chats.length === 0 && this.#programs.length === 0) {
        rmSync(file, { force: true });
        return;
      }
      const record: RestartStopsRecord = {
        version: 1,
        savedAt: new Date().toISOString(),
        chats,
        programs: this.#programs,
      };
      writeFileSync(`${file}.tmp`, `${JSON.stringify(record)}\n`, { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      logger.warn("The list of work that a restart stopped could not be saved.", toLogValue(error));
    }
  }
}

function joinChats(earlier: StoppedChat | undefined, later: StoppedChat): StoppedChat {
  if (!earlier) return later;
  const text = `${earlier.text}\n${later.text}`;
  return text.length > CHAT_TEXT_LENGTH ? later : { ...later, text };
}
