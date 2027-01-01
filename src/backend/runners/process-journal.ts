import { closeSync, mkdirSync, openSync, readSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import {
  RUNNER_LIMITS,
  type RunnerOutput,
  type RunnerProviderId,
  type RunnerStream,
} from "@openbot/contracts/team-protocol/runner-v1";
import { claudeAnswerId, claudeInitializeId, steeredMessage, TurnTracker } from "./run-protocol";

const LONG_LINE_BYTES = 65_536;
const LINE_HEAD_BYTES = 400;

interface Segment {
  readonly path: string;
  readonly file: number;
  bytes: number;
}

interface JournalEntry {
  readonly seq: number;
  readonly stream: RunnerStream;
  readonly segment: Segment;
  readonly offset: number;
  readonly length: number;
}

interface ThreadRun {
  readonly messages: Set<string>;
  readonly startSeq: number;
  endSeq: number | null;
}

export class ProcessJournal {
  readonly #provider: RunnerProviderId;
  readonly #folder: string;
  readonly #turns: TurnTracker;
  readonly #threads = new Map<string, ThreadRun>();
  #entries: JournalEntry[] = [];
  #segments: Segment[] = [];
  #nextSeq = 1;
  #seen = 0;
  #sent = 0;
  #prologueEnd: number | null = null;
  #initializeId: string | null = null;
  readonly #initializeAnswer = new Set<number>();
  #unseenBytes = 0;
  #closed = false;

  constructor(folder: string, provider: RunnerProviderId) {
    this.#folder = folder;
    this.#provider = provider;
    this.#turns = new TurnTracker(provider);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
  }

  get seen(): number {
    return this.#seen;
  }

  get sent(): number {
    return this.#sent;
  }

  get last(): number {
    return this.#nextSeq - 1;
  }

  get unseenBytes(): number {
    return this.#unseenBytes;
  }

  get turnOpen(): boolean {
    return [...this.#threads.values()].some((run) => run.endSeq === null);
  }

  get unseenTurn(): boolean {
    return [...this.#threads.values()].some((run) => run.endSeq === null || run.endSeq > this.#seen);
  }

  messages(): string[] {
    return [...this.#threads.values()].flatMap((run) => [...run.messages]).slice(-RUNNER_LIMITS.runMessages);
  }

  input(line: Buffer): void {
    const text = line.toString("utf8");
    if (this.#provider === "claude") this.#initializeId ??= claudeInitializeId(text);
    const start = this.#turns.input(text);
    if (start) this.#startTurn(start.thread, start.message);
    const steered = steeredMessage(this.#provider, text);
    if (steered?.message) this.#threads.get(steered.thread)?.messages.add(steered.message);
    this.#append("stdin", line);
  }

  output(stream: "stdout" | "stderr", line: Buffer): void {
    if (this.#closed || line.length === 0) return;
    if (stream === "stdout" && this.#answersInitialize(line)) {
      const first = this.#nextSeq;
      this.#addSegment();
      this.#append(stream, line);
      for (let seq = first; seq < this.#nextSeq; seq += 1) this.#initializeAnswer.add(seq);
      this.#addSegment();
      return;
    }
    this.#append(stream, line);
    if (stream !== "stdout") return;
    const change = this.#showsNoTurn(line) ? null : this.#turns.output(line.toString("utf8"));
    if (!change) return;
    const run = this.#threads.get(change.thread);
    if (run) run.endSeq = change.kind === "ended" ? this.last : null;
    else if (change.kind === "opened")
      this.#threads.set(change.thread, { messages: new Set(), startSeq: this.last, endSeq: null });
  }

  read(after: number, journal: boolean): { output: RunnerOutput[]; more: boolean } {
    if (!journal) this.#see(after);
    const output: RunnerOutput[] = [];
    let bytes = 0;
    for (let index = this.#firstAfter(after); index < this.#entries.length; index += 1) {
      const entry = this.#entries[index];
      if (!entry || (!journal && entry.stream === "stdin")) continue;
      if (output.length >= RUNNER_LIMITS.readChunks) return { output, more: true };
      if (output.length > 0 && bytes + entry.length > RUNNER_LIMITS.readBytes) return { output, more: true };
      const data = Buffer.alloc(entry.length);
      readSync(entry.segment.file, data, 0, entry.length, entry.offset);
      output.push({ seq: entry.seq, stream: entry.stream, data: data.toString("base64") });
      bytes += entry.length;
      if (!journal) this.#sent = Math.max(this.#sent, entry.seq);
    }
    return { output, more: false };
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const segment of this.#segments) closeSync(segment.file);
    this.#segments = [];
    this.#entries = [];
    rmSync(this.#folder, { recursive: true, force: true });
  }

  #answersInitialize(line: Buffer): boolean {
    return (
      this.#initializeId !== null &&
      this.#initializeAnswer.size === 0 &&
      claudeAnswerId(line.toString("utf8")) === this.#initializeId
    );
  }

  #showsNoTurn(line: Buffer): boolean {
    return (
      this.#provider === "codex" &&
      line.length > LONG_LINE_BYTES &&
      !line.subarray(0, LINE_HEAD_BYTES).includes('"turn/completed"')
    );
  }

  #startTurn(thread: string, message: string | null): void {
    this.#prologueEnd ??= this.last;
    const run = this.#threads.get(thread);
    if (run?.endSeq === null) {
      if (message !== null) run.messages.add(message);
      return;
    }
    this.#threads.set(thread, {
      messages: new Set(message === null ? [] : [message]),
      startSeq: this.#nextSeq,
      endSeq: null,
    });
    this.#forgetOldTurns();
  }

  #forgetOldTurns(): void {
    for (const [thread, run] of this.#threads)
      if (run.endSeq !== null && run.endSeq <= this.#seen) this.#threads.delete(thread);
    const kept = Math.min(...[...this.#threads.values()].map((run) => run.startSeq), this.#seen + 1);
    const prologueEnd = this.#prologueEnd ?? 0;
    this.#entries = this.#entries.filter(
      (entry) => entry.seq <= prologueEnd || entry.seq >= kept || this.#initializeAnswer.has(entry.seq),
    );
    const used = new Set(this.#entries.map((entry) => entry.segment));
    this.#segments = this.#segments.filter((segment) => {
      if (used.has(segment)) return true;
      closeSync(segment.file);
      rmSync(segment.path, { force: true });
      return false;
    });
    this.#addSegment();
  }

  #addSegment(): Segment {
    const path = join(this.#folder, `${this.#nextSeq}.log`);
    const segment = { path, file: openSync(path, "w+", 0o600), bytes: 0 };
    this.#segments.push(segment);
    return segment;
  }

  #append(stream: RunnerStream, line: Buffer): void {
    if (this.#closed) return;
    const segment = this.#segments.at(-1) ?? this.#addSegment();
    for (let start = 0; start < line.length; start += RUNNER_LIMITS.chunkBytes) {
      const part = line.subarray(start, start + RUNNER_LIMITS.chunkBytes);
      for (let written = 0; written < part.length; )
        written += writeSync(segment.file, part, written, part.length - written, segment.bytes + written);
      this.#entries.push({ seq: this.#nextSeq, stream, segment, offset: segment.bytes, length: part.length });
      segment.bytes += part.length;
      this.#nextSeq += 1;
      if (stream !== "stdin") this.#unseenBytes += part.length;
    }
  }

  #see(after: number): void {
    if (after <= this.#seen) return;
    for (let index = this.#firstAfter(this.#seen); index < this.#entries.length; index += 1) {
      const entry = this.#entries[index];
      if (!entry || entry.seq > after) break;
      if (entry.stream !== "stdin") this.#unseenBytes -= entry.length;
    }
    this.#seen = Math.min(after, this.last);
  }

  #firstAfter(seq: number): number {
    let low = 0;
    let high = this.#entries.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((this.#entries[middle]?.seq ?? 0) <= seq) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
