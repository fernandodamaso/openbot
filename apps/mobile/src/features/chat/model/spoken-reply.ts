import { type SpokenReplyEvent, sharedLength } from "@openbot/contracts/team-protocol/spoken-reply-v1";

interface SpokenPart {
  text: string;
  ended: boolean;
}

export interface SpokenTurn {
  turnId: string;
  parts: SpokenPart[];
  broken: boolean;
}

export function withSpokenReply(current: SpokenTurn | null, event: SpokenReplyEvent): SpokenTurn {
  const turn = current?.turnId === event.turnId ? current : { turnId: event.turnId, parts: [], broken: false };
  if (turn.broken) return turn;
  const known = turn.parts[event.part];
  const text = known?.text ?? "";
  if (event.part > turn.parts.length || event.offset > text.length || known?.ended) return { ...turn, broken: true };
  const parts = [...turn.parts];
  parts[event.part] = { text: text.slice(0, event.offset) + event.text, ended: event.ended };
  return { ...turn, parts };
}

export function spokenMarkdown(parts: readonly SpokenPart[]): {
  settled: string;
  all: string;
  ended: boolean;
  last: string;
} {
  const filled = parts.filter((part) => part.text.trim());
  const ended = parts.every((part) => part.ended);
  const settled = filled.filter((part) => part.ended).map((part) => part.text);
  return {
    settled: settled.join("\n\n"),
    all: filled.map((part) => part.text).join("\n\n"),
    ended,
    last: filled.at(-1)?.text ?? "",
  };
}

export function withWholeAnswer(all: string, last: string, answer: string): string {
  const sameText = sharedLength(last, answer) * 2 >= Math.min(last.trim().length, answer.trim().length);
  return sameText ? all.slice(0, all.length - last.length) + answer : `${all}\n\n${answer}`;
}
