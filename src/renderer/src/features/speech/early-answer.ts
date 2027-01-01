import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import type { ReadingGrowth } from "./speech-playback";
import { finishedLength } from "./speech-text";

const FINAL_ANSWER_START = 40;
const UNKNOWN_TEXT_START = 200;
const RESUME_TAIL = 40;

export interface EarlyAnswer {
  id: string;
  text: string;
  taken: string;
  isFinal: boolean;
  unusable: boolean;
  stopped: boolean;
  growth: ReadingGrowth | undefined;
}

export function newEarlyAnswer(id: string): EarlyAnswer {
  return { id, text: "", taken: "", isFinal: false, unusable: false, stopped: false, growth: undefined };
}

export function openingOf(answer: EarlyAnswer): string | undefined {
  if (answer.unusable) return undefined;
  const opening = answer.text.slice(0, finishedLength(answer.text));
  const start = answer.isFinal ? FINAL_ANSWER_START : UNKNOWN_TEXT_START;
  return speechTextFromMarkdown(opening).length >= start ? opening : undefined;
}

export function growAnswer(answer: EarlyAnswer): void {
  if (!answer.text.startsWith(answer.taken)) return;
  const rest = answer.text.slice(answer.taken.length);
  take(answer, rest.slice(0, finishedLength(rest)));
}

export function closeAnswer(answer: EarlyAnswer, rest = ""): void {
  const { growth } = answer;
  if (!growth) return;
  take(answer, rest);
  growth.closed = true;
  growth.changed?.();
}

export function restAfter(answer: EarlyAnswer, whole: string): string | undefined {
  const taken = answer.taken.trim();
  if (!taken) return undefined;
  const start = whole.indexOf(taken);
  if (start >= 0) return whole.slice(start + taken.length);
  if (taken.length < RESUME_TAIL) return undefined;
  const tail = taken.slice(-RESUME_TAIL);
  const resume = whole.lastIndexOf(tail);
  return resume < 0 ? undefined : whole.slice(resume + tail.length);
}

function take(answer: EarlyAnswer, piece: string): void {
  if (!piece || !answer.growth) return;
  answer.taken += piece;
  const spoken = speechTextFromMarkdown(piece);
  if (!spoken) return;
  answer.growth.added.push(spoken);
  answer.growth.changed?.();
}
