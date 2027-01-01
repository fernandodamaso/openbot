import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { RunnerProviderId } from "@openbot/contracts/team-protocol/runner-v1";
import { getRecord, getString, type RequestId } from "../protocol";

const CLAUDE_THREAD = "session";
const FIRST_TYPE = /^\{"type":"([a-z_]+)"/u;

export interface TurnStart {
  readonly thread: string;
  readonly message: string | null;
}

export function parseLine(line: string): DynamicRecord | null {
  try {
    const value = JSON.parse(line);
    return isDynamicRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export function claudeLineType(line: string): string | null {
  return FIRST_TYPE.exec(line)?.[1] ?? getString(parseLine(line), "type");
}

export function turnStart(provider: RunnerProviderId, line: string): TurnStart | null {
  if (provider === "claude") {
    if (claudeLineType(line) !== "user") return null;
    return { thread: CLAUDE_THREAD, message: getString(parseLine(line), "uuid") };
  }
  if (!line.includes('"turn/start"')) return null;
  const message = parseLine(line);
  const thread = message?.method === "turn/start" ? getString(message.params, "threadId") : null;
  return thread === null ? null : { thread, message: getString(message?.params, "clientUserMessageId") };
}

function turnEnd(provider: RunnerProviderId, line: string): string | null {
  if (provider === "claude") return claudeLineType(line) === "result" ? CLAUDE_THREAD : null;
  if (!line.includes('"turn/completed"')) return null;
  const message = parseLine(line);
  return message?.method === "turn/completed" ? getString(message.params, "threadId") : null;
}

export function runKeyOf(provider: RunnerProviderId, agentId: string, args: readonly string[]): string | null {
  if (provider === "codex") return args[0] === "app-server" ? `codex:${agentId}` : null;
  for (const [index, argument] of args.entries()) {
    const [name, value] = argument.split("=", 2);
    if (name !== "--resume" && name !== "--session-id") continue;
    const session = value ?? args[index + 1];
    if (session && /^[A-Za-z0-9-]{8,64}$/u.test(session)) return `claude:${session}`;
  }
  return null;
}

export function requestId(value: unknown): RequestId | null {
  return isString(value) || typeof value === "number" ? value : null;
}

const TAKEN_MESSAGES = /"user_message_uuids?":(\[[^\]]*\]|"[^"]*")/gu;
const MESSAGE_ID = /[\w-]{8,}/gu;
export const CLAUDE_LIFECYCLE = "command_lifecycle";

function isClaudeReply(line: string): boolean {
  if (!line.includes('"parent_tool_use_id":null')) return false;
  const type = claudeLineType(line);
  return type === "assistant" || type === "stream_event";
}

export function claudeInitializeId(line: string): string | null {
  if (!line.includes('"initialize"')) return null;
  const message = parseLine(line);
  return message?.type === "control_request" && getString(getRecord(message, "request"), "subtype") === "initialize"
    ? getString(message, "request_id")
    : null;
}

export function claudeAnswerId(line: string): string | null {
  return claudeLineType(line) === "control_response"
    ? getString(getRecord(parseLine(line), "response"), "request_id")
    : null;
}

export function steeredMessage(provider: RunnerProviderId, line: string): TurnStart | null {
  if (provider !== "codex" || !line.includes('"turn/steer"')) return null;
  const message = parseLine(line);
  const thread = message?.method === "turn/steer" ? getString(message.params, "threadId") : null;
  return thread === null ? null : { thread, message: getString(message?.params, "clientUserMessageId") };
}

export interface TurnChange {
  readonly kind: "opened" | "ended";
  readonly thread: string;
}

export class TurnTracker {
  readonly #provider: RunnerProviderId;
  readonly #open = new Set<string>();
  readonly #starts = new Map<RequestId, string>();
  readonly #steers = new Set<string>();
  #waitedForSteers = false;

  constructor(provider: RunnerProviderId) {
    this.#provider = provider;
  }

  get open(): boolean {
    return this.#open.size > 0;
  }

  input(line: string): TurnStart | null {
    const start = turnStart(this.#provider, line);
    if (!start) return null;
    const opened = !this.#open.has(start.thread);
    this.#open.add(start.thread);
    if (this.#provider === "claude") {
      if (!opened && start.message !== null) this.#steers.add(start.message);
    } else if (opened) {
      const id = requestId(parseLine(line)?.id);
      if (id !== null) this.#starts.set(id, start.thread);
    }
    return start;
  }

  output(line: string): TurnChange | null {
    const ended = this.#provider === "claude" ? this.#claudeEnd(line) : this.#codexEnd(line);
    if (ended !== null) {
      this.#open.delete(ended);
      return { kind: "ended", thread: ended };
    }
    if (this.#provider !== "claude" || this.open || !isClaudeReply(line)) return null;
    this.#open.add(CLAUDE_THREAD);
    return { kind: "opened", thread: CLAUDE_THREAD };
  }

  #codexEnd(line: string): string | null {
    const ended = turnEnd("codex", line);
    if (ended !== null || this.#starts.size === 0 || line.includes('"method":')) return ended;
    const answer = parseLine(line);
    const id = requestId(answer?.id);
    if (!answer || id === null) return null;
    const thread = this.#starts.get(id) ?? null;
    this.#starts.delete(id);
    return answer.error === undefined ? null : thread;
  }

  #claudeEnd(line: string): string | null {
    if (this.#steers.size > 0) this.#takeSteers(line);
    const ended = turnEnd("claude", line);
    if (ended === null) return null;
    if (this.#steers.size > 0 && !this.#waitedForSteers) {
      this.#waitedForSteers = true;
      return null;
    }
    this.#waitedForSteers = false;
    this.#steers.clear();
    return ended;
  }

  #takeSteers(line: string): void {
    const taken = [...line.matchAll(TAKEN_MESSAGES)].flatMap(([, ids]) => [...(ids ?? "").matchAll(MESSAGE_ID)]);
    for (const [id] of taken) this.#take(id);
    if (claudeLineType(line) !== CLAUDE_LIFECYCLE) return;
    const command = parseLine(line);
    const id = getString(command, "command_uuid");
    if (id !== null && command?.state !== "queued") this.#take(id);
  }

  #take(id: string): void {
    if (this.#steers.delete(id)) this.#waitedForSteers = false;
  }
}
