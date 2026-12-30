import type { AgentEvent, AgentRuntimeSnapshot } from "@openbot/contracts/ipc";
import { notificationRequestKey, settledRequestKeys } from "./agent-notifications";

export const TEAMMATE_ANSWER_WAIT_MS = 30_000;

type PromptEvent = Extract<AgentEvent, { type: "prompt" }>;

interface HeldQuestion {
  timer: ReturnType<typeof setTimeout>;
  release: () => void;
}

export class TeammateQuestionHold {
  readonly #waitMs: number;
  readonly #held = new Map<string, HeldQuestion>();

  constructor(waitMs = TEAMMATE_ANSWER_WAIT_MS) {
    this.#waitMs = waitMs;
  }

  holds(serverId: string, event: AgentEvent, notify: (question: PromptEvent) => void): boolean {
    if (event.type !== "prompt" && event.type !== "agent-input-resolved") return false;
    const key = notificationRequestKey(serverId, event);
    if (key === null) return false;
    this.#drop(key);
    if (event.type !== "prompt" || !event.teammateAsked) return false;
    const { teammateAsked: _asked, ...question } = event;
    const release = () => {
      this.#drop(key);
      notify(question);
    };
    this.#held.set(key, { release, timer: setTimeout(release, this.#waitMs) });
    return true;
  }

  synced(serverId: string, snapshot: AgentRuntimeSnapshot): void {
    if (this.#held.size === 0) return;
    for (const key of settledRequestKeys(serverId, snapshot, this.#held.keys())) this.#drop(key);
    for (const { teammateAsked, ...prompt } of snapshot.pendingPrompts) {
      const key = notificationRequestKey(serverId, { type: "prompt", ...prompt });
      if (!teammateAsked && key !== null) this.#held.get(key)?.release();
    }
  }

  clear(): void {
    for (const key of [...this.#held.keys()]) this.#drop(key);
  }

  #drop(key: string): void {
    clearTimeout(this.#held.get(key)?.timer);
    this.#held.delete(key);
  }
}
