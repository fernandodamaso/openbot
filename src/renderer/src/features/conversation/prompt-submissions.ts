import type { UiBlockState } from "@openbot/contracts/ui-blocks";
import type { PromptAnswer, PromptAnswerOptions } from "./conversation-types";

export interface PromptSubmission {
  answers: Record<string, string[]>;
  state: UiBlockState | undefined;
  accepted: Promise<boolean>;
  failure: unknown;
}

export function createPromptSubmissions() {
  const submissions = new Map<string, PromptSubmission>();
  return {
    promptSubmissionOf: (key: string) => submissions.get(key),
    submitPromptAnswers(
      key: string,
      answers: Record<string, string[]>,
      options: PromptAnswerOptions | undefined,
      send: PromptAnswer,
    ): Promise<boolean> {
      const sent = submissions.get(key);
      if (sent) return sent.accepted;
      const submission: PromptSubmission = {
        answers,
        state: options?.state,
        accepted: Promise.resolve(false),
        failure: undefined,
      };
      const report = options?.onError;
      const observed = report && {
        ...options,
        onError(cause: unknown) {
          submission.failure = cause;
          report(cause);
        },
      };
      async function deliver() {
        try {
          return await send(answers, observed ?? options);
        } finally {
          submissions.delete(key);
        }
      }
      submissions.set(key, submission);
      submission.accepted = deliver();
      return submission.accepted;
    },
  };
}
