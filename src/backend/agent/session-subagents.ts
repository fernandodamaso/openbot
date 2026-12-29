import type { AgentProviderRef } from "@openbot/contracts/ipc";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { AcpSubagentStart } from "../copilot-session-events";
import { getString, isRecord } from "../protocol";
import { foldOpenCodeChildUpdate } from "./acp-subagent-updates";
import {
  endSubagent,
  type SubagentChange,
  type SubagentState,
  startSubagent,
  subagentChange,
  subagentFor,
} from "./subagent-updates";

const KEPT_ENTRIES = 256;

interface SubagentTurnRef {
  readonly id: string;
  readonly ended: boolean;
}

function keep<Value>(entries: Map<string, Value>, key: string, value: Value): void {
  entries.delete(key);
  entries.set(key, value);
  for (const oldest of entries.keys()) {
    if (entries.size <= KEPT_ENTRIES) return;
    entries.delete(oldest);
  }
}

export class SessionSubagents {
  readonly #starts = new Map<string, AcpSubagentStart>();
  readonly #prompts = new Map<string, string>();
  readonly #inputs = new Map<string, unknown>();

  constructor(
    private readonly state: SubagentState,
    private readonly sessionId: string,
    private readonly provider: AgentProviderRef = "copilot",
  ) {}

  runsInBackground(agentId: string): boolean {
    return subagentFor(this.state, this.#id(agentId))?.background === true;
  }

  noteTask(update: DynamicRecord): void {
    const input = isRecord(update.rawInput) ? update.rawInput : null;
    if (update.sessionUpdate !== "tool_call" || input === null) return;
    const prompt = getString(input, "prompt");
    if (prompt !== null && isString(input.agent_type) && isString(update.toolCallId))
      keep(this.#prompts, update.toolCallId, prompt);
    const message = getString(input, "message");
    const agentId = getString(input, "agent_id");
    if (message !== null && agentId !== null) keep(this.#prompts, agentId, message);
  }

  toolInput(toolCallId: string): unknown {
    return this.#inputs.get(toolCallId);
  }

  start(turn: SubagentTurnRef, start: AcpSubagentStart, now: string): SubagentChange | null {
    keep(this.#starts, start.agentId, start);
    return this.#run(turn, start, start.toolCallId, now);
  }

  works(turn: SubagentTurnRef, agentId: string, now: string): SubagentChange | null {
    const start = this.#starts.get(agentId);
    const subagent = subagentFor(this.state, this.#id(agentId));
    if (!start || subagent?.status === "running") return null;
    if (!subagent) return this.#run(turn, { ...start, background: true }, agentId, now);
    Object.assign(subagent, { status: "running", endedAt: null, error: null, background: true });
    return subagentChange(this.state, this.state.turnOf.get(this.#id(agentId)));
  }

  update(agentId: string, update: DynamicRecord, now: string): SubagentChange | null {
    if (isString(update.toolCallId)) {
      if (update.rawInput !== undefined) keep(this.#inputs, update.toolCallId, update.rawInput);
      if (update.status === "completed" || update.status === "failed") this.#inputs.delete(update.toolCallId);
    }
    const params = { childSessionId: this.#id(agentId), type: "update", update };
    return foldOpenCodeChildUpdate(this.state, undefined, null, params, now);
  }

  end(
    agentId: string,
    status: "completed" | "failed" | "stopped",
    error: string | null,
    now: string,
  ): SubagentChange | null {
    const subagent = subagentFor(this.state, this.#id(agentId));
    if (!subagent || !endSubagent(subagent, status, now, error)) return null;
    return subagentChange(this.state, this.state.turnOf.get(this.#id(agentId)));
  }

  #id(agentId: string): string {
    return `${this.sessionId}:${agentId}`;
  }

  #run(turn: SubagentTurnRef, start: AcpSubagentStart, promptKey: string | null, now: string): SubagentChange | null {
    const change = startSubagent(this.state, turn.id, {
      id: this.#id(start.agentId),
      title: start.title,
      provider: this.provider,
      agentType: start.agentType,
      prompt: (promptKey === null ? null : this.#prompts.get(promptKey)) ?? null,
      status: "running",
      startedAt: now,
      endedAt: null,
      steps: [],
      error: null,
      ...(start.background ? { background: true as const } : {}),
    });
    const entry = this.state.turns.get(turn.id);
    if (entry && turn.ended) entry.ended = true;
    return change;
  }
}
