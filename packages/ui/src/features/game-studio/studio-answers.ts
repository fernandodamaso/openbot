import { answerField, answerFieldNames } from "@openbot/contracts/studio-answers";
import type { StudioAnswer } from "@openbot/contracts/studio-apps";
import { csvText } from "../../csv";

export interface StudioAnswersPage {
  answers: StudioAnswer[];
  next: number | null;
  total: number;
  stale: boolean;
}

export type ReadAnswers = (id: string, from: number) => Promise<StudioAnswersPage>;

export async function readAllAnswers(
  read: ReadAnswers,
  id: string,
): Promise<{ answers: StudioAnswer[]; stale: boolean; total: number }> {
  const answers: StudioAnswer[] = [];
  let stale = false;
  let total = 0;
  for (let from: number | null = 0; from !== null; ) {
    const page = await read(id, from);
    answers.push(...page.answers);
    stale ||= page.stale;
    total = page.total;
    from = page.next;
  }
  return { answers: answers.reverse(), stale, total };
}

export function shownAnswer(text: string): string {
  return text.split("\n").join(", ");
}

function sheetTime(at: number): string {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, "0");
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-");
  return `${day} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function answersTable(
  answers: readonly StudioAnswer[],
  headings: { time: string; test: string; yes: string },
): string {
  const names = answerFieldNames(answers);
  const tests = answers.some(({ test }) => test);
  const rows = answers.map((answer) => [
    sheetTime(answer.at),
    ...(tests ? [answer.test ? headings.yes : ""] : []),
    ...names.map((name) => shownAnswer(answerField(answer, name))),
  ]);
  const top = [headings.time, ...(tests ? [headings.test] : []), ...names];
  return `\u{feff}${csvText([top, ...rows])}`;
}
