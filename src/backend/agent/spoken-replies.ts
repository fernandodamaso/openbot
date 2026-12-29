import {
  SPOKEN_REPLY_EVENT,
  type SpokenReplyEvent,
  sharedLength,
} from "@openbot/contracts/team-protocol/spoken-reply-v1";
import type { ModelTextMask } from "../mcp-redaction";
import { isQuietLine, mayBecomeQuietLine } from "../messaging/messaging-prompt";
import { getString, isRecord } from "../protocol";
import { ReplyMask } from "./reply-mask";

export const SPOKEN_TEXT_METHOD = "openbot/spokenText";
const SHOWN_LIMIT = 50;
const PARAGRAPH_SEPARATOR = "\n\n";

export interface SpokenRepliesHooks {
  textMask(): ModelTextMask;
  agentForThread(threadId: string): string | undefined;
  publicThreadId(agentId: string, threadId: string): string;
  emit(event: SpokenReplyEvent): void;
}

function withoutQuietLine(text: string, ended: boolean): string {
  const separator = text.lastIndexOf(PARAGRAPH_SEPARATOR);
  const start = separator < 0 ? 0 : separator + PARAGRAPH_SEPARATOR.length;
  const line = text.slice(start);
  return (ended ? isQuietLine(line) : mayBecomeQuietLine(line)) ? text.slice(0, start) : text;
}

export class SpokenReplies {
  readonly #hooks: SpokenRepliesHooks;
  readonly #mask: ReplyMask;
  readonly #shown = new Map<string, string>();

  constructor(hooks: SpokenRepliesHooks) {
    this.#hooks = hooks;
    this.#mask = new ReplyMask(() => hooks.textMask());
  }

  handle(params: unknown): void {
    const threadId = getString(params, "threadId");
    const turnId = getString(params, "turnId");
    const delta = getString(params, "delta");
    const agentId = threadId ? this.#hooks.agentForThread(threadId) : undefined;
    if (!isRecord(params) || typeof params.part !== "number" || !threadId || !turnId || delta === null || !agentId)
      return;
    const { part } = params;
    const ended = params.ended === true;
    const key = `${turnId}:spoken:${part}`;
    const shown = this.#shown.get(key) ?? "";
    let text = delta ? this.#mask.appendDelta({ agentId, threadId, turnId }, key, shown, delta).text : shown;
    if (ended) text = this.#mask.finish(key)?.text ?? text;
    if (text === shown && !ended) return;
    if (ended) this.#shown.delete(key);
    else this.#remember(key, text);
    const spokenBefore = withoutQuietLine(shown, false);
    const spoken = withoutQuietLine(text, ended);
    if (spoken === spokenBefore && !ended) return;
    const offset = spoken.startsWith(spokenBefore) ? spokenBefore.length : sharedLength(spokenBefore, spoken);
    this.#hooks.emit({
      type: SPOKEN_REPLY_EVENT,
      agentId,
      threadId: this.#hooks.publicThreadId(agentId, threadId),
      turnId,
      part,
      offset,
      text: spoken.slice(offset),
      ended,
    });
  }

  #remember(key: string, text: string): void {
    this.#shown.set(key, text);
    for (const oldest of this.#shown.keys()) {
      if (this.#shown.size <= SHOWN_LIMIT) break;
      this.#mask.finish(oldest);
      this.#shown.delete(oldest);
    }
  }
}
