import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { RunnerProviderId } from "@openbot/contracts/team-protocol/runner-v1";
import { getRecord, getString, type RequestId } from "../protocol";
import {
  CLAUDE_LIFECYCLE,
  claudeInitializeId,
  claudeLineType,
  parseLine,
  requestId,
  TurnTracker,
  turnStart,
} from "./run-protocol";

const UNCERTAIN_CALL =
  "OpenBot restarted while this call ran, so its result is not known. It can have taken effect. Check that before you call it again.";

export interface JournalLine {
  readonly input: boolean;
  readonly line: string;
  readonly seen: boolean;
}

interface AttachStep {
  readonly send: readonly string[];
  readonly receive: readonly string[];
  readonly joined: boolean;
}

export interface RunAttach {
  input(line: string): AttachStep;
  output(line: string): readonly string[];
}

const NOTHING: AttachStep = { send: [], receive: [], joined: false };

function sends(...send: string[]): AttachStep {
  return { send, receive: [], joined: false };
}

function receives(...receive: string[]): AttachStep {
  return { send: [], receive, joined: false };
}

export function runAttach(provider: RunnerProviderId, journal: readonly JournalLine[], attachId: string): RunAttach {
  return provider === "claude" ? new ClaudeAttach(journal) : new CodexAttach(journal, attachId);
}

class ClaudeTurnParts {
  readonly #tracker = new TurnTracker("claude");
  readonly #steers: string[] = [];
  readonly #first: string;
  #afterFirst = false;
  #ended = false;

  constructor(first: string) {
    this.#first = first;
  }

  input(line: string): void {
    const start = this.#tracker.input(line);
    if (start?.message && start.message !== this.#first) this.#steers.push(start.message);
  }

  output(line: string): readonly string[] {
    if (this.#ended || this.#steers.length === 0) return [line];
    const change = this.#tracker.output(line);
    if (change?.kind === "ended") this.#ended = true;
    else if (claudeLineType(line) === "result") {
      this.#afterFirst = true;
      return [];
    } else if (claudeLineType(line) === CLAUDE_LIFECYCLE && (this.#afterFirst || !line.includes(this.#first)))
      return [];
    return [this.#steers.reduce((shown, steer) => shown.replaceAll(steer, this.#first), line)];
  }
}

class ClaudeAttach implements RunAttach {
  readonly #journal: JournalLine[];
  #turn: ClaudeTurnParts | null = null;
  readonly #closed = new Set<string>();
  #initialized: DynamicRecord | null = null;
  #joined = false;

  constructor(journal: readonly JournalLine[]) {
    this.#journal = [...journal];
    let initializeId: string | null = null;
    for (const { input, line } of journal) {
      if (!line.includes("control_")) continue;
      const message = parseLine(line);
      const id = getString(getRecord(message, "response"), "request_id");
      const asked = input ? claudeInitializeId(line) : null;
      if (asked !== null) initializeId = asked;
      else if (input && message?.type === "control_response" && id !== null) this.#closed.add(id);
      else if (!input && message?.type === "control_cancel_request" && isString(message.request_id))
        this.#closed.add(message.request_id);
      else if (!input && message?.type === "control_response" && id !== null && id === initializeId)
        this.#initialized = message;
    }
  }

  input(line: string): AttachStep {
    if (claudeLineType(line) === "user") return this.#prompt(line);
    const asked = claudeInitializeId(line);
    const answer = this.#initialized;
    if (asked === null || !answer || !isDynamicRecord(answer.response)) return sends(line);
    return receives(JSON.stringify({ ...answer, response: { ...answer.response, request_id: asked } }));
  }

  output(line: string): readonly string[] {
    if (this.#joined) return this.#turn?.output(line) ?? [line];
    if (claudeLineType(line) === "control_response") return [line];
    if (claudeLineType(line) === "control_cancel_request") {
      const cancelled = getString(parseLine(line), "request_id");
      if (cancelled !== null) this.#closed.add(cancelled);
    }
    this.#journal.push({ input: false, line, seen: false });
    return [];
  }

  #prompt(line: string): AttachStep {
    if (this.#joined) return sends(line);
    const id = turnStart("claude", line)?.message ?? null;
    const known = id === null ? -1 : this.#journal.findIndex((entry) => entry.input && messageOf(entry.line) === id);
    if (known === -1) {
      this.#joined = true;
      return sends(line);
    }
    this.#joined = true;
    const turn = new ClaudeTurnParts(id ?? "");
    this.#turn = turn;
    for (const entry of this.#journal.slice(known)) if (entry.input) turn.input(entry.line);
    const send: string[] = [];
    const receive: string[] = [];
    for (const entry of this.#journal.slice(known + 1)) {
      if (entry.input || claudeLineType(entry.line) === "control_response") continue;
      if (claudeLineType(entry.line) === "control_cancel_request") continue;
      const request = claudeLineType(entry.line) === "control_request" ? parseLine(entry.line) : null;
      const requestKey = request?.request_id;
      if (!request || !isString(requestKey)) receive.push(...turn.output(entry.line));
      else if (this.#closed.has(requestKey)) continue;
      else if (entry.seen && isClaudeToolCall(request)) send.push(uncertainClaudeCall(request));
      else receive.push(entry.line);
    }
    return { send, receive, joined: true };
  }
}

function messageOf(line: string): string | null {
  return turnStart("claude", line)?.message ?? null;
}

function isClaudeToolCall(message: DynamicRecord): boolean {
  const request = getRecord(message, "request");
  return (
    getString(request, "subtype") === "mcp_message" &&
    getString(getRecord(request, "message"), "method") === "tools/call"
  );
}

function uncertainClaudeCall(message: DynamicRecord): string {
  const call = getRecord(getRecord(message, "request"), "message");
  return JSON.stringify({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: message.request_id,
      response: {
        mcp_response: {
          jsonrpc: "2.0",
          id: call?.id,
          result: { content: [{ type: "text", text: UNCERTAIN_CALL }], isError: true },
        },
      },
    },
  });
}

interface CodexTurn {
  readonly thread: string;
  readonly message: string | null;
  readonly index: number;
  readonly request: RequestId;
}

class CodexAttach implements RunAttach {
  readonly #journal: JournalLine[];
  readonly #prefix: string;
  readonly #turns: CodexTurn[] = [];
  readonly #answered = new Set<RequestId>();
  readonly #responses = new Map<RequestId, DynamicRecord>();
  readonly #joined = new Set<string>();
  readonly #awaitedStarts = new Map<RequestId, RequestId>();
  readonly #threads: ReadonlySet<string>;
  readonly #initializeId: RequestId | null;
  readonly #delivered = new Set<JournalLine>();

  constructor(journal: readonly JournalLine[], attachId: string) {
    this.#journal = [...journal];
    this.#prefix = `${attachId}:`;
    let initializeId: RequestId | null = null;
    for (const [index, { input, line }] of journal.entries()) {
      const message = parseLine(line);
      const id = requestId(message?.id);
      if (!message || id === null) continue;
      if (input && message.method === "initialize") initializeId = id;
      else if (input && message.method === undefined) this.#answered.add(id);
      else if (!input && message.method === undefined) this.#responses.set(id, message);
      const start = input ? turnStart("codex", line) : null;
      if (start) this.#turns.push({ ...start, index, request: id });
    }
    this.#initializeId = initializeId;
    this.#threads = new Set(this.#turns.map((turn) => turn.thread));
  }

  input(line: string): AttachStep {
    const message = parseLine(line);
    if (!message) return sends(line);
    if (message.method === "initialized") return NOTHING;
    const id = requestId(message.id);
    if (id === null || message.method === undefined) return sends(line);
    if (message.method === "initialize") {
      const answer = this.#initializeId === null ? undefined : this.#responses.get(this.#initializeId);
      return answer ? receives(JSON.stringify({ ...answer, id })) : sends(this.#marked(message, id));
    }
    const start = turnStart("codex", line);
    const known =
      start?.message == null
        ? undefined
        : this.#turns.findLast((turn) => turn.thread === start.thread && turn.message === start.message);
    if (known) return this.#join(known, id);
    if (start) this.#joined.add(start.thread);
    return sends(this.#marked(message, id));
  }

  output(line: string): readonly string[] {
    const message = parseLine(line);
    if (!message) return [line];
    const id = requestId(message.id);
    if (id !== null && message.method === undefined) return this.#response(message, id);
    if (this.#shown(message)) return [line];
    this.#journal.push({ input: false, line, seen: false });
    return [];
  }

  #marked(message: DynamicRecord, id: RequestId): string {
    return JSON.stringify({ ...message, id: `${this.#prefix}${typeof id}:${id}` });
  }

  #response(message: DynamicRecord, id: RequestId): readonly string[] {
    if (isString(id) && id.startsWith(this.#prefix)) {
      const [kind, ...rest] = id.slice(this.#prefix.length).split(":");
      const own = rest.join(":");
      return [JSON.stringify({ ...message, id: kind === "number" ? Number(own) : own })];
    }
    const waiting = this.#awaitedStarts.get(id);
    if (waiting === undefined) {
      this.#responses.set(id, message);
      return [];
    }
    this.#awaitedStarts.delete(id);
    return [JSON.stringify({ ...message, id: waiting })];
  }

  #shown(message: DynamicRecord): boolean {
    const thread = getString(getRecord(message, "params"), "threadId");
    if (thread === null) return true;
    return this.#threads.has(thread) ? this.#joined.has(thread) : this.#joined.size > 0;
  }

  #join(turn: CodexTurn, id: RequestId): AttachStep {
    const send: string[] = [];
    const receive: string[] = [];
    const answer = this.#responses.get(turn.request);
    if (answer) receive.push(JSON.stringify({ ...answer, id }));
    else this.#awaitedStarts.set(turn.request, id);
    this.#turns.splice(this.#turns.indexOf(turn), 1);
    if (this.#joined.has(turn.thread)) return { send, receive, joined: false };
    this.#joined.add(turn.thread);
    for (const [index, entry] of this.#journal.entries()) {
      if (index <= turn.index || entry.input) continue;
      const message = parseLine(entry.line);
      const thread = getString(getRecord(message, "params"), "threadId");
      if (!message || message.method === undefined || thread === null) continue;
      if (thread !== turn.thread && (this.#threads.has(thread) || this.#delivered.has(entry))) continue;
      this.#delivered.add(entry);
      const request = requestId(message.id);
      if (request === null) receive.push(entry.line);
      else if (this.#answered.has(request)) continue;
      else if (entry.seen && message.method === "item/tool/call") send.push(uncertainCodexCall(request));
      else receive.push(entry.line);
    }
    return { send, receive, joined: true };
  }
}

function uncertainCodexCall(id: RequestId): string {
  return JSON.stringify({
    id,
    result: { success: false, contentItems: [{ type: "inputText", text: UNCERTAIN_CALL }] },
  });
}
