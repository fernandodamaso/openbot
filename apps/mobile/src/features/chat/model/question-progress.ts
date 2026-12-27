import type { AgentPromptQuestion } from "@openbot/contracts/ipc";

export interface QuestionProgress {
  index: number;
  answers: Record<string, string[]>;
  picks: Record<string, string[]>;
  choice: string[] | null;
  replyInChat: boolean;
}

const KEPT_QUESTIONS_LIMIT = 50;

const keptQuestions = new Map<string, { serverId: string; progress: QuestionProgress }>();

function withoutSecretAnswers(questions: AgentPromptQuestion[], progress: QuestionProgress): QuestionProgress {
  const open = new Set(questions.filter((question) => !question.isSecret).map((question) => question.id));
  const answeredSecret = questions.findIndex(
    (question) => question.isSecret && Object.hasOwn(progress.answers, question.id),
  );
  const openOnly = (values: Record<string, string[]>) =>
    Object.fromEntries(Object.entries(values).filter(([questionId]) => open.has(questionId)));
  return {
    index: answeredSecret === -1 ? progress.index : Math.min(progress.index, answeredSecret),
    answers: openOnly(progress.answers),
    picks: openOnly(progress.picks),
    choice: progress.choice,
    replyInChat: progress.replyInChat,
  };
}

function hasProgress({ index, answers, picks, choice, replyInChat }: QuestionProgress): boolean {
  return (
    index > 0 ||
    replyInChat ||
    choice !== null ||
    Object.keys(answers).length > 0 ||
    Object.values(picks).some((labels) => labels.length > 0)
  );
}

export function keptQuestionProgress(key: string): QuestionProgress | undefined {
  return keptQuestions.get(key)?.progress;
}

export function keepQuestionProgress(
  serverId: string,
  key: string,
  questions: AgentPromptQuestion[],
  current: QuestionProgress,
): void {
  const progress = withoutSecretAnswers(questions, current);
  keptQuestions.delete(key);
  if (!hasProgress(progress)) return;
  keptQuestions.set(key, { serverId, progress });
  for (const oldest of [...keptQuestions.keys()].slice(0, -KEPT_QUESTIONS_LIMIT)) keptQuestions.delete(oldest);
}

export function deleteQuestionProgress(key: string): void {
  keptQuestions.delete(key);
}

export function deleteServerQuestionProgress(serverIds: ReadonlySet<string>): void {
  for (const [key, { serverId }] of keptQuestions) if (serverIds.has(serverId)) keptQuestions.delete(key);
}

export function deleteAllQuestionProgress(): void {
  keptQuestions.clear();
}
