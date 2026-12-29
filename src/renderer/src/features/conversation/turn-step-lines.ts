import type { RunningTurnStepsEvent } from "@openbot/contracts/team-protocol/running-turn-steps-v1";
import { cleanAgentMessageText } from "@openbot/team-client/agent-message-text";
import { isStepLine, nextLineNumber, withCallLine, withEarlierCalls } from "@openbot/team-client/turn-progress";
import type { AgentMessage } from "@openbot/ui/data";

export type TurnStepLines = Readonly<
  Record<
    string,
    readonly { id: string; text: string; at: number; error?: string | undefined; callId?: string | undefined }[]
  >
>;

const TURN_LIMIT = 200;
const LINE_LIMIT = 200;

export function appendTurnStepLine(
  lines: TurnStepLines,
  turnId: string,
  text: string,
  error?: string,
  at = Date.now(),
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
  const next: Record<string, TurnStepLines[string]> = { ...lines };
  delete next[turnId];
  next[turnId] = [
    ...turn,
    {
      id: `${turnId}:${sequence}`,
      text,
      at: Math.max(at, last?.at ?? at),
      ...(error ? { error } : {}),
      ...(callId ? { callId } : {}),
    },
  ].slice(-LINE_LIMIT);
  const turns = Object.keys(next);
  for (const old of turns.slice(0, Math.max(0, turns.length - TURN_LIMIT))) delete next[old];
  return next;
}

function inListOrder(turn: TurnStepLines[string]): TurnStepLines[string] {
  let latest = 0;
  return turn.map((line) => {
    latest = Math.max(latest, line.at);
    return line.at === latest ? line : { ...line, at: latest };
  });
}

export function withRunningTurnSteps(lines: TurnStepLines, { turnId, steps }: RunningTurnStepsEvent): TurnStepLines {
  const turn = lines[turnId] ?? [];
  const next = withEarlierCalls(
    turn,
    steps.map(({ callId, detail, startedAt, error }) => ({
      id: `${turnId}:${callId}:earlier`,
      text: cleanAgentMessageText(detail),
      at: Date.parse(startedAt),
      callId,
      ...(error ? { error } : {}),
    })),
  );
  return next === turn ? lines : { ...lines, [turnId]: inListOrder(next).slice(-LINE_LIMIT) };
}

export function linesUntilTrace(
  lines: TurnStepLines | undefined,
  messages: readonly Pick<AgentMessage, "turnId" | "trace">[],
  activeTurnId: string | null | undefined,
): TurnStepLines | undefined {
  if (!lines) return undefined;
  const traced = new Set(
    messages.flatMap(({ turnId, trace }) => (trace && turnId && turnId !== activeTurnId ? [turnId] : [])),
  );
  return Object.fromEntries(Object.entries(lines).filter(([turnId]) => !traced.has(turnId)));
}
