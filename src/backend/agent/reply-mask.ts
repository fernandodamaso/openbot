import type { ModelTextMask } from "../mcp-redaction";

const SETTLED_DISTANCE = 1024;
const SETTLE_BATCH = 512;
const LONGEST_TAIL = 8192;
const LONGEST_PEM_BLOCK = 20_000;
const PEM_START = "-----BEGIN ";
const PEM_END = "-----END ";
const PEM_DASHES = "-----";
const SPACE = /\s/u;

export interface ReplyOwner {
  agentId: string;
  threadId: string;
  turnId: string;
}

export interface FinishedReply extends ReplyOwner {
  messageId: string;
  text: string;
}

export interface ReplyDeltaResult {
  text: string;
  delta: string;
  rewritten: boolean;
}

interface MaskedStream extends ReplyOwner {
  pending: string;
  settledText: string;
  lastShown: string;
  lastVisibleTail: string;
}

interface SettledPending {
  addedSettled: string;
  maskedPending: string;
}

export class ReplyMask {
  readonly #textMask: () => ModelTextMask;
  readonly #streams = new Map<string, MaskedStream>();

  constructor(textMask: () => ModelTextMask) {
    this.#textMask = textMask;
  }

  appendDelta(owner: ReplyOwner, messageId: string, shown: string, delta: string): ReplyDeltaResult {
    let stream = this.#streams.get(messageId);
    if (!stream) {
      stream = { ...owner, pending: shown, settledText: "", lastShown: shown, lastVisibleTail: shown };
      this.#streams.set(messageId, stream);
    }
    stream.pending += delta;
    const textMask = this.#textMask();
    const { addedSettled, maskedPending } = settle(stream, textMask.mask);
    const visibleTail = maskedPending.slice(0, lastSpaceEnd(maskedPending, maskedPending.length - textMask.holdBack));
    const text = stream.settledText + visibleTail;
    let rewritten: boolean;
    let added: string;
    if (shown === stream.lastShown) {
      const candidate = addedSettled.length === 0 ? visibleTail : addedSettled + visibleTail;
      rewritten = !candidate.startsWith(stream.lastVisibleTail);
      added = rewritten ? "" : candidate.slice(stream.lastVisibleTail.length);
    } else {
      rewritten = !text.startsWith(shown);
      added = rewritten ? "" : text.slice(shown.length);
    }
    stream.lastVisibleTail = visibleTail;
    stream.lastShown = text;
    return { text, delta: added, rewritten };
  }

  complete(messageId: string, text: string): string {
    this.#streams.delete(messageId);
    return this.#textMask().mask(text);
  }

  finish(messageId: string): FinishedReply | undefined {
    const stream = this.#streams.get(messageId);
    if (!stream) return undefined;
    this.#streams.delete(messageId);
    return {
      agentId: stream.agentId,
      threadId: stream.threadId,
      turnId: stream.turnId,
      messageId,
      text: stream.settledText + this.#textMask().mask(stream.pending),
    };
  }

  finishTurn(turnId: string): FinishedReply[] {
    const finished: FinishedReply[] = [];
    for (const [messageId, stream] of this.#streams) {
      if (stream.turnId !== turnId) continue;
      const reply = this.finish(messageId);
      if (reply) finished.push(reply);
    }
    return finished;
  }

  clear(): void {
    this.#streams.clear();
  }
}

export function copyReplyFragment(text: string): string {
  return Buffer.from(text, "utf16le").toString("utf16le");
}

function settle(stream: MaskedStream, mask: (text: string) => string): SettledPending {
  if (stream.pending.length < SETTLED_DISTANCE + SETTLE_BATCH) {
    return { addedSettled: "", maskedPending: mask(stream.pending) };
  }
  const boundary = settledBoundary(stream.pending);
  if (boundary <= 0) return { addedSettled: "", maskedPending: mask(stream.pending) };
  const settled = mask(stream.pending.slice(0, boundary));
  const tail = stream.pending.slice(boundary);
  const maskedTail = mask(tail);
  if (stream.pending.length <= LONGEST_PEM_BLOCK) {
    const maskedPending = mask(stream.pending);
    if (settled + maskedTail !== maskedPending) return { addedSettled: "", maskedPending };
  }
  const fragment = copyReplyFragment(settled);
  stream.settledText += fragment;
  stream.pending = tail;
  return { addedSettled: fragment, maskedPending: maskedTail };
}

function settledBoundary(raw: string): number {
  const distant = raw.length - SETTLED_DISTANCE;
  const limit = settleLimit(raw, distant);
  const boundary = lastSpaceEnd(raw, limit);
  if (boundary > 0 || limit < distant || raw.length <= LONGEST_TAIL) return boundary;
  return distant;
}

function lastSpaceEnd(raw: string, limit: number): number {
  for (let index = limit; index > 0; index -= 1) if (SPACE.test(raw.charAt(index - 1))) return index;
  return 0;
}

function settleLimit(raw: string, distant: number): number {
  let start = raw.indexOf(PEM_START);
  while (start !== -1 && start < distant) {
    const endLine = raw.indexOf(PEM_END, start);
    const close = endLine === -1 ? -1 : raw.indexOf(PEM_DASHES, endLine + PEM_END.length);
    if (close === -1) return raw.length - start > LONGEST_PEM_BLOCK ? distant : start;
    const end = close + PEM_DASHES.length;
    if (end > distant) return start;
    start = raw.indexOf(PEM_START, end);
  }
  return distant;
}
