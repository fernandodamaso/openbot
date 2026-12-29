import type { ConversationMessage } from "@openbot/contracts/ipc";
import type { RunningTurnStepsEvent } from "@openbot/contracts/team-protocol/running-turn-steps-v1";
import { isStepLine, nextLineNumber, withCallLine, withEarlierCalls } from "@openbot/team-client/turn-progress";

export interface TurnStepLine {
  id: string;
  text: string;
  after: string | null;
  error?: string | undefined;
  callId?: string | undefined;
  startedAt?: string | undefined;
}

export type TurnStepLines = Readonly<Record<string, readonly TurnStepLine[]>>;

const TURN_LIMIT = 50;
const LINE_LIMIT = 200;

export function appendTurnStepLine(
  lines: TurnStepLines,
  turnId: string,
  text: string,
  after: string | null,
  error?: string,
  step?: number,
  callId?: string,
): TurnStepLines {
  const turn = lines[turnId] ?? [];
  const last = turn.at(-1);
  if (!isStepLine(text)) return lines;
  const updated = callId ? withCallLine(turn, callId, text) : null;
  if (updated) return updated === turn ? lines : { ...lines, [turnId]: updated };
  if (!callId && last?.text === text && last.error === error) return lines;
  const sequence = step ?? nextLineNumber(turn);
  if (step !== undefined && turn.some((line) => line.id === `${turnId}:${step}`)) return lines;
  const next: Record<string, readonly TurnStepLine[]> = { ...lines };
  delete next[turnId];
  next[turnId] = [
    ...turn,
    { id: `${turnId}:${sequence}`, text, after, ...(error ? { error } : {}), ...(callId ? { callId } : {}) },
  ].slice(-LINE_LIMIT);
  const turns = Object.keys(next);
  for (const old of turns.slice(0, Math.max(0, turns.length - TURN_LIMIT))) delete next[old];
  return next;
}

export function withRunningTurnSteps(lines: TurnStepLines, { turnId, steps }: RunningTurnStepsEvent): TurnStepLines {
  const turn = lines[turnId] ?? [];
  const next = withEarlierCalls(
    turn,
    steps.map(({ callId, detail, startedAt, error }) => ({
      id: `${turnId}:${callId}:earlier`,
      text: detail,
      after: null,
      callId,
      startedAt,
      ...(error ? { error } : {}),
    })),
  );
  return next === turn ? lines : { ...lines, [turnId]: next.slice(-LINE_LIMIT) };
}

export function isTurnThought(message: ConversationMessage): boolean {
  return message.author === "assistant" && message.itemType === "commentary" && Boolean(message.text.trim());
}

export function latestThoughtId(messages: readonly ConversationMessage[], turnId: string): string | null {
  return messages.findLast((message) => message.turnId === turnId && isTurnThought(message))?.id ?? null;
}
