import { firstLabeledNumberBoundaryOffset, hasSavedLabeledNumbers, secretRegistryVersion } from "@openbot/logging";
import type { ModelTextMask } from "../mcp-redaction";

const SETTLED_DISTANCE = 1024;
const SETTLE_BATCH = 512;
const SAFE_TAIL = 128;
const PREFIX_ADVANCE_BATCH = 128;
const LABEL_REACH = 80;
const LONGEST_TAIL = 8192;
const LONGEST_PEM_BLOCK = 20_000;
const MAX_PEM_HEADER_LENGTH = 67;
const MAX_PEM_BODY_LENGTH = 16_384;
const PEM_START = "-----BEGIN ";
const PEM_KEY_CLOSE_HINT = "PRIVATE KEY-----";
const PEM_HEADER = /^-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/u;
const PEM_END_HEADER = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/gu;
const PEM_BRANCH2_START = /^(?:\\[rn]|\s)*[A-Za-z0-9+/=]{16,}/u;
const SPACE = /\s/u;
const BEARER_HINT = /bearer/iu;
const COOKIE_HINT = /cookie/iu;
const COOKIE_START = /\bcookie/giu;
const COOKIE_ACTIVE_PREFIX = /^cookie["']?\s*(?::\s*["']?[^\r\n]*)?$/iu;
const AUTH_HINT = /authorization/iu;
const AUTH_START = /authorization/giu;
const AUTH_ACTIVE_PREFIX =
  /^authorization["']?\s*(?:[=:]+\s*(?:[A-Za-z][A-Za-z0-9_-]{0,31}(?:\s+[A-Za-z0-9._~+/=-]*)?)?)?$/iu;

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
  lastMask: ModelTextMask | null;
  lastRegistryVersion: number;
  lastSpaceIndex: number;
  cachedRawPrefixLen: number;
  cachedMaskedPrefix: string;
  nextSettleAt: number;
  nextPrefixAdvanceAt: number;
  hasOpenPem: boolean;
  pemSwallowingTail: boolean;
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
      stream = {
        ...owner,
        pending: shown,
        settledText: "",
        lastShown: shown,
        lastVisibleTail: shown,
        lastMask: null,
        lastRegistryVersion: -1,
        lastSpaceIndex: lastSpaceIndexIn(shown),
        cachedRawPrefixLen: 0,
        cachedMaskedPrefix: "",
        nextSettleAt: 0,
        nextPrefixAdvanceAt: 0,
        hasOpenPem: false,
        pemSwallowingTail: false,
      };
      this.#streams.set(messageId, stream);
    }
    const prevLength = stream.pending.length;
    stream.pending += delta;
    const deltaSpace = lastSpaceIndexIn(delta);
    if (deltaSpace >= 0) stream.lastSpaceIndex = prevLength + deltaSpace;
    const textMask = this.#textMask();
    const registryVersion = secretRegistryVersion();
    if (stream.lastMask !== textMask || stream.lastRegistryVersion !== registryVersion) {
      stream.lastMask = textMask;
      stream.lastRegistryVersion = registryVersion;
      resetPendingCache(stream);
    }
    const holdBack = textMask.holdBack;
    const settleDistance = Math.max(SETTLED_DISTANCE, holdBack);
    const minSettleLen =
      stream.lastSpaceIndex < 0
        ? Math.max(LONGEST_TAIL + 1, settleDistance + SETTLE_BATCH)
        : settleDistance + SETTLE_BATCH;
    const canSettle = stream.pending.length >= Math.max(minSettleLen, stream.nextSettleAt);
    if (!canSettle && stream.lastSpaceIndex < 0) {
      const text = stream.settledText;
      let rewritten: boolean;
      let added: string;
      if (shown === stream.lastShown) {
        rewritten = stream.lastVisibleTail.length > 0;
        added = "";
      } else {
        rewritten = !text.startsWith(shown);
        added = rewritten ? "" : text.slice(shown.length);
      }
      stream.lastVisibleTail = "";
      stream.lastShown = text;
      return { text, delta: added, rewritten };
    }
    if ((stream.hasOpenPem || stream.pemSwallowingTail) && delta.includes("-")) {
      const pemCheckStart = Math.max(0, prevLength - MAX_PEM_HEADER_LENGTH);
      if (stream.pending.indexOf(PEM_KEY_CLOSE_HINT, pemCheckStart) >= 0) resetPendingCache(stream);
    }
    if (
      !canSettle &&
      holdBack === 0 &&
      deltaSpace < 0 &&
      !stream.hasOpenPem &&
      !stream.pemSwallowingTail &&
      stream.lastSpaceIndex >= 0 &&
      shown === stream.lastShown &&
      prevLength > 0 &&
      stream.cachedRawPrefixLen > 0
    ) {
      const tailSlice = stream.pending.slice(stream.cachedRawPrefixLen);
      if (
        !tailSlice.includes(PEM_START) &&
        !BEARER_HINT.test(tailSlice) &&
        !COOKIE_HINT.test(tailSlice) &&
        !AUTH_HINT.test(tailSlice)
      ) {
        return { text: stream.lastShown, delta: "", rewritten: false };
      }
    }
    const { addedSettled, maskedPending } = canSettle
      ? settle(stream, textMask, settleDistance)
      : { addedSettled: "", maskedPending: maskPendingIncremental(stream, textMask) };
    const visibleTail = maskedPending.slice(0, lastSpaceEnd(maskedPending, maskedPending.length - holdBack));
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

function resetPendingCache(stream: MaskedStream): void {
  stream.cachedRawPrefixLen = 0;
  stream.cachedMaskedPrefix = "";
  stream.nextSettleAt = 0;
  stream.nextPrefixAdvanceAt = 0;
  stream.hasOpenPem = false;
  stream.pemSwallowingTail = false;
}

function seedPendingPrefix(stream: MaskedStream, textMask: ModelTextMask, raw: string, masked: string): void {
  const tailMargin = Math.max(SAFE_TAIL, textMask.holdBack);
  if (stream.hasOpenPem || raw.length < tailMargin + PREFIX_ADVANCE_BATCH) return;
  const split = safeIncrementalSplit(raw, raw.length - tailMargin);
  if (split <= 0) {
    stream.nextPrefixAdvanceAt = raw.length + PREFIX_ADVANCE_BATCH;
    return;
  }
  const prefixMasked = textMask.mask(raw.slice(0, split));
  const nextTailMasked = textMask.mask(raw.slice(split));
  if (prefixMasked + nextTailMasked === masked) {
    stream.cachedRawPrefixLen = split;
    stream.cachedMaskedPrefix = prefixMasked;
    stream.nextPrefixAdvanceAt = 0;
  } else {
    stream.nextPrefixAdvanceAt = raw.length + PREFIX_ADVANCE_BATCH;
  }
}

function maskPendingIncremental(stream: MaskedStream, textMask: ModelTextMask): string {
  const raw = stream.pending;
  if (stream.pemSwallowingTail) return stream.cachedMaskedPrefix;
  const tailMargin = Math.max(SAFE_TAIL, textMask.holdBack);
  if (stream.cachedRawPrefixLen === 0) {
    const masked = textMask.mask(raw);
    const openPemBodyStart = raw.includes(PEM_START) ? findUnclosedPemBodyStart(raw) : -1;
    stream.hasOpenPem = openPemBodyStart >= 0;
    if (openPemBodyStart >= 0 && masked.endsWith("[redacted]") && PEM_BRANCH2_START.test(raw.slice(openPemBodyStart))) {
      stream.pemSwallowingTail = true;
      stream.cachedMaskedPrefix = masked;
      return masked;
    }
    if (raw.length >= stream.nextPrefixAdvanceAt) seedPendingPrefix(stream, textMask, raw, masked);
    return masked;
  }
  if (raw.length - stream.cachedRawPrefixLen < tailMargin) {
    resetPendingCache(stream);
    return maskPendingIncremental(stream, textMask);
  }
  const rawTail = raw.slice(stream.cachedRawPrefixLen);
  const openPemBodyStart = stream.hasOpenPem || rawTail.includes(PEM_START) ? findUnclosedPemBodyStart(rawTail) : -1;
  stream.hasOpenPem = openPemBodyStart >= 0;
  const maskedTail = textMask.mask(rawTail);
  if (
    openPemBodyStart >= 0 &&
    maskedTail.endsWith("[redacted]") &&
    PEM_BRANCH2_START.test(rawTail.slice(openPemBodyStart))
  ) {
    stream.pemSwallowingTail = true;
    stream.cachedMaskedPrefix += maskedTail;
    stream.cachedRawPrefixLen = 0;
    return stream.cachedMaskedPrefix;
  }
  if (
    !stream.hasOpenPem &&
    raw.length >= stream.nextPrefixAdvanceAt &&
    rawTail.length >= tailMargin + PREFIX_ADVANCE_BATCH
  ) {
    const advance = safeIncrementalSplit(rawTail, rawTail.length - tailMargin);
    if (advance > 0) {
      const prefixMasked = textMask.mask(rawTail.slice(0, advance));
      const nextTailMasked = textMask.mask(rawTail.slice(advance));
      if (prefixMasked + nextTailMasked === maskedTail) {
        stream.cachedMaskedPrefix += prefixMasked;
        stream.cachedRawPrefixLen += advance;
        stream.nextPrefixAdvanceAt = 0;
        return stream.cachedMaskedPrefix + nextTailMasked;
      }
    }
    stream.nextPrefixAdvanceAt = raw.length + PREFIX_ADVANCE_BATCH;
  }
  return stream.cachedMaskedPrefix + maskedTail;
}

function settle(stream: MaskedStream, textMask: ModelTextMask, settleDistance: number): SettledPending {
  const raw = stream.pending;
  const boundary = settledBoundary(raw, settleDistance);
  if (boundary <= 0) {
    stream.nextSettleAt = raw.length + SETTLE_BATCH;
    return { addedSettled: "", maskedPending: maskPendingIncremental(stream, textMask) };
  }
  const settled =
    stream.cachedRawPrefixLen > 0 && stream.cachedRawPrefixLen <= boundary
      ? stream.cachedMaskedPrefix + textMask.mask(raw.slice(stream.cachedRawPrefixLen, boundary))
      : textMask.mask(raw.slice(0, boundary));
  const tail = raw.slice(boundary);
  const maskedTail = textMask.mask(tail);
  if (raw.length <= Math.max(LONGEST_PEM_BLOCK, settleDistance + SETTLE_BATCH)) {
    const maskedPending = textMask.mask(raw);
    if (settled + maskedTail !== maskedPending) {
      stream.nextSettleAt = raw.length + SETTLE_BATCH;
      stream.cachedRawPrefixLen = 0;
      stream.cachedMaskedPrefix = "";
      stream.nextPrefixAdvanceAt = 0;
      stream.hasOpenPem = raw.includes(PEM_START) && findUnclosedPemBodyStart(raw) >= 0;
      stream.pemSwallowingTail = false;
      return { addedSettled: "", maskedPending };
    }
  }
  const fragment = copyReplyFragment(settled);
  stream.settledText += fragment;
  stream.pending = tail;
  stream.lastSpaceIndex = lastSpaceIndexIn(tail);
  stream.cachedRawPrefixLen = 0;
  stream.cachedMaskedPrefix = "";
  stream.nextSettleAt = 0;
  stream.nextPrefixAdvanceAt = 0;
  stream.hasOpenPem = tail.includes(PEM_START) && findUnclosedPemBodyStart(tail) >= 0;
  stream.pemSwallowingTail = false;
  seedPendingPrefix(stream, textMask, tail, maskedTail);
  return { addedSettled: fragment, maskedPending: maskedTail };
}

function settledBoundary(raw: string, settleDistance: number): number {
  const distant = raw.length - settleDistance;
  const limit = settleLimit(raw, distant);
  const boundary = lastSpaceEnd(raw, limit);
  if (boundary > 0 || limit < distant || raw.length <= Math.max(LONGEST_TAIL, settleDistance + SETTLE_BATCH))
    return boundary;
  return distant;
}

function safeIncrementalSplit(raw: string, limit: number): number {
  let boundary = lastSpaceEnd(raw, limit);
  while (boundary > 0) {
    const startBoundary = boundary;
    if (raw.includes(PEM_START)) {
      const pemLimit = settleLimit(raw, boundary);
      if (pemLimit < boundary) boundary = lastSpaceEnd(raw, pemLimit);
    }
    if (boundary <= 0) return 0;
    const prefix = raw.slice(0, boundary);
    if (COOKIE_HINT.test(prefix)) {
      COOKIE_START.lastIndex = 0;
      for (let match = COOKIE_START.exec(prefix); match; match = COOKIE_START.exec(prefix)) {
        if (COOKIE_ACTIVE_PREFIX.test(prefix.slice(match.index))) {
          boundary = lastSpaceEnd(raw, match.index);
          break;
        }
      }
    }
    if (boundary <= 0) return 0;
    const authPrefix = boundary === startBoundary ? prefix : raw.slice(0, boundary);
    if (AUTH_HINT.test(authPrefix)) {
      AUTH_START.lastIndex = 0;
      for (let match = AUTH_START.exec(authPrefix); match; match = AUTH_START.exec(authPrefix)) {
        if (AUTH_ACTIVE_PREFIX.test(authPrefix.slice(match.index))) {
          boundary = lastSpaceEnd(raw, match.index);
          break;
        }
      }
    }
    if (boundary <= 0) return 0;
    let wordEnd = boundary;
    while (wordEnd > 0 && SPACE.test(raw.charAt(wordEnd - 1))) wordEnd -= 1;
    if (wordEnd >= 6 && raw.slice(wordEnd - 6, wordEnd).toLowerCase() === "bearer") {
      boundary = lastSpaceEnd(raw, wordEnd - 6);
    }
    if (boundary <= 0) return 0;
    if (hasSavedLabeledNumbers()) {
      const labelStart = Math.max(0, boundary - LABEL_REACH);
      const hitOffset = firstLabeledNumberBoundaryOffset(raw.slice(labelStart, boundary));
      if (hitOffset >= 0) boundary = lastSpaceEnd(raw, labelStart + hitOffset);
    }
    if (boundary === startBoundary) return boundary;
  }
  return 0;
}

function lastSpaceEnd(raw: string, limit: number): number {
  for (let index = limit; index > 0; index -= 1) if (SPACE.test(raw.charAt(index - 1))) return index;
  return 0;
}

function lastSpaceIndexIn(text: string): number {
  for (let index = text.length - 1; index >= 0; index -= 1) {
    if (SPACE.test(text.charAt(index))) return index;
  }
  return -1;
}

function findUnclosedPemBodyStart(raw: string): number {
  let start = raw.indexOf(PEM_START);
  let openBodyStart = -1;
  while (start !== -1) {
    const header = PEM_HEADER.exec(raw.slice(start, start + MAX_PEM_HEADER_LENGTH));
    if (!header) {
      if (raw.length - start < MAX_PEM_HEADER_LENGTH) return start;
      start = raw.indexOf(PEM_START, start + PEM_START.length);
      continue;
    }
    const bodyStart = start + header[0].length;
    PEM_END_HEADER.lastIndex = bodyStart;
    const endMatch = PEM_END_HEADER.exec(raw);
    if (!endMatch || endMatch.index - bodyStart > MAX_PEM_BODY_LENGTH) {
      if (raw.length - start <= LONGEST_PEM_BLOCK) openBodyStart = bodyStart;
      start = raw.indexOf(PEM_START, bodyStart);
      continue;
    }
    start = raw.indexOf(PEM_START, endMatch.index + endMatch[0].length);
  }
  return openBodyStart;
}

function settleLimit(raw: string, distant: number): number {
  let start = raw.indexOf(PEM_START);
  while (start !== -1 && start < distant) {
    const header = PEM_HEADER.exec(raw.slice(start, start + MAX_PEM_HEADER_LENGTH));
    if (!header) {
      if (raw.length - start < MAX_PEM_HEADER_LENGTH) return start;
      start = raw.indexOf(PEM_START, start + PEM_START.length);
      continue;
    }
    const bodyStart = start + header[0].length;
    PEM_END_HEADER.lastIndex = bodyStart;
    const endMatch = PEM_END_HEADER.exec(raw);
    if (!endMatch || endMatch.index - bodyStart > MAX_PEM_BODY_LENGTH) {
      if (raw.length - start > LONGEST_PEM_BLOCK) {
        start = raw.indexOf(PEM_START, bodyStart);
        continue;
      }
      return start;
    }
    const end = endMatch.index + endMatch[0].length;
    if (end > distant) return start;
    start = raw.indexOf(PEM_START, end);
  }
  return distant;
}
