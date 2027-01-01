import type { AgentProviderRef } from "./agent-providers";
import { isChatChartLanguage, parseChatChart } from "./chat-chart";
import { chatPreviewKind } from "./chat-preview";

const NARRATION_ITEM_ID = /:(?:narration:\d+|assistant(?::\d+)?|text:\d+)$/u;

const CODEX_MESSAGE_ITEM_ID = /^msg_[0-9a-f]+$/u;

const CLAUDE_ASIDE_ITEM_ID = /:narration:\d+:aside$/u;

const CLAUDE_ENDED_REPLY_ITEM_ID = /:narration:reply:narration:\d+$/u;

const VOICE_LINE_ITEM_ID = /:voice:[0-9a-f-]+$/u;

export function voiceLineItemId(turnId: string, lineId: string): string {
  return `${turnId}:voice:${lineId}`;
}

export function isVoiceLineItemId(id: string): boolean {
  return VOICE_LINE_ITEM_ID.test(id);
}

export const CLAUDE_JOINED_REPLY_SEPARATOR = "\n\n";

export function claudeEndedReplyItemId(turnId: string, index: number): string {
  return `${turnId}:narration:reply:narration:${index}`;
}

const NOTE_BEFORE_STEERS_ID = /:before:([^:]+):(?:narration|assistant)(?::|$)/u;

const UNREAD_STEERS_IN_CLAUDE_NOTE = /:narration:before:[^:]+:narration:/u;

const ACP_NOTE_PARTS = /^(.*?)(?::before:[^:]+)?(:assistant(?::\d+)?)$/u;

const NAMED_UNREAD_STEERS = 5;

const MORE_UNREAD_STEERS = "more";

function shortSteerId(steerId: string): string {
  return steerId.slice(0, 6);
}

function namedSteers(unreadSteerIds: readonly string[]): string {
  const named = unreadSteerIds.slice(0, NAMED_UNREAD_STEERS).map(shortSteerId);
  if (unreadSteerIds.length > named.length) named.push(MORE_UNREAD_STEERS);
  return named.join(".");
}

export function claudeNoteBeforeSteersOwner(turnId: string, unreadSteerIds: readonly string[]): string {
  if (unreadSteerIds.length === 0) return turnId;
  return `${turnId}:narration:before:${namedSteers(unreadSteerIds)}`;
}

export function acpNoteIdBeforeSteers(itemId: string, unreadSteerIds: readonly string[]): string {
  const before = unreadSteerIds.length === 0 ? "" : `:before:${namedSteers(unreadSteerIds)}`;
  return itemId.replace(ACP_NOTE_PARTS, (_, turnId: string, end: string) => `${turnId}${before}${end}`);
}

export function wasSteerReadBeforeNote(noteId: string, steerId: string): boolean {
  const unread = NOTE_BEFORE_STEERS_ID.exec(noteId)?.[1]?.split(".") ?? [];
  return !unread.includes(MORE_UNREAD_STEERS) && !unread.includes(shortSteerId(steerId));
}

function withoutUnreadSteers(noteId: string): string {
  return noteId.replace(UNREAD_STEERS_IN_CLAUDE_NOTE, ":narration:");
}

export function isSameClaudeNote(firstId: string, secondId: string): boolean {
  return withoutUnreadSteers(firstId) === withoutUnreadSteers(secondId);
}

export function isNarrationItemId(id: string | undefined, provider: AgentProviderRef | undefined): boolean {
  if (id === undefined) return false;
  if (NARRATION_ITEM_ID.test(id)) return true;
  return provider === "codex" && CODEX_MESSAGE_ITEM_ID.test(id);
}

const ACP_TEXT_BEFORE_STEP_ITEM_ID = /:assistant:\d+$/u;

const TURN_ANSWER_ITEM_ID = /:assistant$/u;

export function isProgressBubbleItemId(id: string | undefined, provider: AgentProviderRef | undefined): boolean {
  if (id === undefined || !isNarrationItemId(id, provider) || ACP_TEXT_BEFORE_STEP_ITEM_ID.test(id)) return false;
  return provider === "claude" || !TURN_ANSWER_ITEM_ID.test(id);
}

export function isAcpNoteItemId(id: string | undefined, provider: AgentProviderRef | undefined): boolean {
  if (id === undefined || provider === undefined || provider === "claude") return false;
  return ACP_TEXT_BEFORE_STEP_ITEM_ID.test(id) || TURN_ANSWER_ITEM_ID.test(id);
}

const CLAUDE_ASIDE_NOTE_PARTS = /^(.*?)(?::narration:before:[^:]+)?:narration:(\d+):aside$/u;

const CLAUDE_NOTE_PARTS = /^(.*?)(?::narration:before:[^:]+)?:narration:(\d+)$/u;

export function claudeAsideNotesWithLaterNote(ids: Iterable<string | undefined>): ReadonlySet<string> {
  const lastNote = new Map<string, number>();
  const asides: { id: string; turn: string; index: number }[] = [];
  for (const id of ids) {
    if (id === undefined) continue;
    const aside = CLAUDE_ASIDE_NOTE_PARTS.exec(id);
    if (aside) {
      asides.push({ id, turn: aside[1] ?? "", index: Number(aside[2]) });
      continue;
    }
    const note = CLAUDE_NOTE_PARTS.exec(id);
    if (note) lastNote.set(note[1] ?? "", Math.max(lastNote.get(note[1] ?? "") ?? -1, Number(note[2])));
  }
  return new Set(asides.filter((aside) => (lastNote.get(aside.turn) ?? -1) > aside.index).map((aside) => aside.id));
}

export function isChatProgressItemId(
  id: string | undefined,
  provider: AgentProviderRef | undefined,
  asidesWithLaterNote: ReadonlySet<string>,
): boolean {
  if (isProgressBubbleItemId(id, provider)) return true;
  return provider === "claude" && id !== undefined && asidesWithLaterNote.has(id);
}

const CONTENT_CHARACTER = /[\p{L}\p{N}]/gu;

export function narrationKey(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

export function showsNarration(text: string, shown: Set<string>): boolean {
  const key = narrationKey(text);
  if ((key.match(CONTENT_CHARACTER)?.length ?? 0) < 2 || shown.has(key)) return false;
  shown.add(key);
  return true;
}

export interface NarrationItem {
  readonly id: string;
  readonly text: string;
  readonly streaming: boolean;
}

interface TurnTimelineInput {
  readonly kind: "input";
  readonly turnId: string;
  readonly id: string;
  readonly createdAt: string;
  readonly turnStartedAt: string | undefined;
  readonly steered: boolean;
  readonly fromPerson: boolean;
}

interface TurnTimelineNote extends NarrationItem {
  readonly kind: "note";
  readonly turnId: string;
  readonly createdAt: string;
}

export type TurnTimelineEntry = TurnTimelineInput | TurnTimelineNote;

function mayAnswerSteer(note: TurnTimelineNote): boolean {
  if (![NARRATION_ITEM_ID, CODEX_MESSAGE_ITEM_ID, CLAUDE_ASIDE_ITEM_ID].some((pattern) => pattern.test(note.id)))
    return false;
  return note.streaming || (narrationKey(note.text).match(CONTENT_CHARACTER)?.length ?? 0) >= 2;
}

function byTime(left: TurnTimelineEntry, right: TurnTimelineEntry): number {
  return left.createdAt.localeCompare(right.createdAt);
}

function sentDuringTurn(inputs: readonly TurnTimelineInput[]): TurnTimelineInput[] {
  const startedAt = inputs.find((input) => input.turnStartedAt)?.turnStartedAt ?? inputs[0]?.createdAt ?? "";
  return inputs.filter((input) => input.fromPerson && (input.steered || input.createdAt > startedAt));
}

export function steerAnswerNoteIds(entries: Iterable<TurnTimelineEntry>): ReadonlySet<string> {
  const turns = new Map<string, { inputs: TurnTimelineInput[]; notes: TurnTimelineNote[] }>();
  for (const entry of entries) {
    const turn = turns.get(entry.turnId) ?? { inputs: [], notes: [] };
    if (entry.kind === "input") turn.inputs.push(entry);
    else if (mayAnswerSteer(entry)) turn.notes.push(entry);
    turns.set(entry.turnId, turn);
  }
  const answers = new Set<string>();
  for (const { inputs, notes } of turns.values()) {
    const steers = sentDuringTurn(inputs.sort(byTime));
    const answered = new Set<TurnTimelineInput>();
    for (const note of notes.sort(byTime)) {
      const newlyRead = steers.filter(
        (steer) =>
          steer.createdAt <= note.createdAt && !answered.has(steer) && wasSteerReadBeforeNote(note.id, steer.id),
      );
      if (newlyRead.length === 0) continue;
      for (const steer of newlyRead) answered.add(steer);
      if (!note.streaming) answers.add(note.id);
    }
  }
  return answers;
}

const CODE_FENCE_OPENING = /^ {0,3}(`{3,})([^`]*)$/u;

function drawsVisual(language: string, code: string): boolean {
  if (isChatChartLanguage(language)) return parseChatChart(code, language) !== null;
  return chatPreviewKind(language) !== null;
}

function visualBlocks(text: string): string[] {
  const lines = text.split("\n");
  const blocks: string[] = [];
  for (let start = 0; start < lines.length; start += 1) {
    const opening = CODE_FENCE_OPENING.exec(lines[start] ?? "");
    if (!opening) continue;
    const closing = new RegExp(`^ {0,3}\`{${opening[1]?.length ?? 3},}\\s*$`, "u");
    const end = lines.findIndex((line, index) => index > start && closing.test(line));
    if (end < 0) break;
    const language = opening[2]?.trim().split(/\s+/u)[0] ?? "";
    const code = lines.slice(start + 1, end).join("\n");
    if (code.trim() && drawsVisual(language, code)) blocks.push(code);
    start = end;
  }
  return blocks;
}

export function mayLiftVisualItem(id: string | undefined, text: string): boolean {
  if (id !== undefined && (CLAUDE_ENDED_REPLY_ITEM_ID.test(id) || isVoiceLineItemId(id))) return true;
  return text.includes("```");
}

export function liftsVisualBlock(item: NarrationItem, shown: ReadonlySet<string>): boolean {
  if (item.streaming) return false;
  if (CLAUDE_ENDED_REPLY_ITEM_ID.test(item.id) || isVoiceLineItemId(item.id)) return true;
  if (!item.text.includes("```")) return false;
  if (![NARRATION_ITEM_ID, CODEX_MESSAGE_ITEM_ID, CLAUDE_ASIDE_ITEM_ID].some((pattern) => pattern.test(item.id)))
    return false;
  const known = [...shown];
  return visualBlocks(item.text).some((code) => {
    const key = narrationKey(code);
    return !known.some((text) => text.includes(key));
  });
}

export interface TimedNarrationItem extends NarrationItem {
  readonly createdAt: string | undefined;
}

export function liftedVisualItemIds(
  items: readonly TimedNarrationItem[],
  answers: Iterable<string>,
  answeredAt: string | undefined,
): Set<string> {
  const shown = new Set(answers);
  const lifted = new Set<string>();
  for (const item of items) {
    const beforeAnswer = !answeredAt || !item.createdAt || item.createdAt <= answeredAt;
    if (beforeAnswer && liftsVisualBlock(item, shown) && showsNarration(item.text, shown)) lifted.add(item.id);
  }
  return lifted;
}
