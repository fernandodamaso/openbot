import type { StudioAnswer } from "./studio-apps";

export type FieldSummary = { name: string; answered: number } & (
  | { kind: "choices"; average?: number; choices: { value: string; count: number }[] }
  | { kind: "numbers"; average: number; lowest: number; highest: number }
  | { kind: "texts"; newest: readonly string[] }
);

const MOST_FIELDS = 200;
const MOST_LINES = 100;
const MOST_CHOICES = 12;
const CHOICE_LENGTH = 80;
const SINGLE_CHOICE_LENGTH = 20;
const NEWEST_TEXTS = 5;

export function answerForms(answers: readonly StudioAnswer[]): string[] {
  return [...new Set(answers.map(({ form }) => form))];
}

export function answerField({ fields }: StudioAnswer, name: string): string {
  return Object.hasOwn(fields, name) ? (fields[name] ?? "") : "";
}

export function answerFieldNames(answers: readonly StudioAnswer[]): string[] {
  const uses = new Map<string, number>();
  for (const { fields } of answers) for (const name of Object.keys(fields)) uses.set(name, (uses.get(name) ?? 0) + 1);
  const names = [...uses.keys()];
  if (names.length <= MOST_FIELDS) return names;
  const usual = new Set(
    [...uses]
      .sort((a, b) => b[1] - a[1])
      .slice(0, MOST_FIELDS)
      .map(([name]) => name),
  );
  return names.filter((name) => usual.has(name));
}

export function countedAnswers(answers: readonly StudioAnswer[]): readonly StudioAnswer[] {
  const real = answers.filter(({ test }) => !test);
  return real.length ? real : answers;
}

function longestLength(values: Iterable<string>): number {
  let longest = 0;
  for (const { length } of values) longest = Math.max(longest, length);
  return longest;
}

function countLines(texts: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const text of texts)
    for (const value of new Set(text.split("\n", MOST_LINES))) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function summarizeField(name: string, texts: readonly string[]): FieldSummary {
  if (texts.length < 2) return { name, answered: texts.length, kind: "texts", newest: texts };
  const counts = countLines(texts);
  const answered = texts.length;
  const numbers = texts.map(Number);
  const numeric = numbers.every(Number.isFinite);
  const average = numbers.reduce((sum, number) => sum + number, 0) / answered;
  const longest = longestLength(counts.keys());
  const repeats = counts.size < answered || (counts.size <= 2 && longest <= SINGLE_CHOICE_LENGTH);
  if (longest <= CHOICE_LENGTH && repeats && counts.size <= MOST_CHOICES) {
    const choices = [...counts].map(([value, count]) => ({ value, count }));
    if (!numeric) return { name, answered, kind: "choices", choices: choices.sort((a, b) => b.count - a.count) };
    return {
      name,
      answered,
      kind: "choices",
      average,
      choices: choices.sort((a, b) => Number(a.value) - Number(b.value)),
    };
  }
  if (numeric) {
    const lowest = numbers.reduce((least, number) => Math.min(least, number));
    const highest = numbers.reduce((most, number) => Math.max(most, number));
    return { name, answered, kind: "numbers", average, lowest, highest };
  }
  return { name, answered, kind: "texts", newest: texts.slice(0, NEWEST_TEXTS) };
}

export function summarizeAnswers(answers: readonly StudioAnswer[]): FieldSummary[] {
  const texts = new Map<string, string[]>(answerFieldNames(answers).map((name) => [name, []]));
  for (const { fields } of answers)
    for (const [name, text] of Object.entries(fields)) {
      const answer = text.trim();
      if (answer) texts.get(name)?.push(answer);
    }
  return [...texts].filter(([, given]) => given.length).map(([name, given]) => summarizeField(name, given));
}
