import type { AgentEvent } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";

type TurnProgressEvent = Extract<AgentEvent, { type: "turn-progress" }>;

const TIMED_WAIT_PROGRESS: ReadonlySet<string> = new Set([
  sourceText("status.agent.nextStepWaiting"),
  sourceText("status.agent.thinkingAgain"),
]);

export function isStepLine(text: string): boolean {
  return text.trim() !== "" && !TIMED_WAIT_PROGRESS.has(text);
}

export function shownTurnProgress(event: TurnProgressEvent): { detail: string; activity?: string; openCount?: number } {
  const { detail, activity, openCalls } = event;
  if (!openCalls) return { detail, ...(activity ? { activity } : {}) };
  return {
    detail:
      openCalls.count > 1 ? sourceText("status.agent.stepsRunning", { count: openCalls.count }) : openCalls.detail,
    activity: openCalls.activity,
    openCount: openCalls.count,
  };
}

export function nextLineNumber(turn: readonly { id: string }[]): number {
  return turn.reduce((next, { id }) => {
    const number = Number(id.slice(id.lastIndexOf(":") + 1));
    return Number.isSafeInteger(number) ? Math.max(next, number + 1) : next;
  }, 0);
}

export function withEarlierCalls<Line extends { callId?: string | undefined }>(
  turn: readonly Line[],
  calls: readonly Line[],
): readonly Line[] {
  const lines = [...turn];
  let before = lines.length;
  for (const call of [...calls].reverse()) {
    const known = lines.findIndex((line) => line.callId === call.callId);
    if (known >= 0) before = known;
    else lines.splice(before, 0, call);
  }
  return lines.length === turn.length ? turn : lines;
}

export function withCallLine<Line extends { text: string; callId?: string | undefined; error?: string | undefined }>(
  turn: readonly Line[],
  callId: string,
  text: string,
): readonly Line[] | null {
  const last = turn.at(-1);
  const announced = last && !last.callId && !last.error && last.text === text ? last : undefined;
  const known = turn.find((line) => line.callId === callId) ?? announced;
  if (!known) return null;
  if (known.callId && known.text === text) return turn;
  return turn.map((line) => (line === known ? { ...line, text, callId } : line));
}
