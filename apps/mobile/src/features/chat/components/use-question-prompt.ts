import {
  type AgentPromptResolution,
  answeredPromptResolution,
  type RespondToPromptInput,
  takesMoreChoices,
  takesTypedAnswer,
} from "@openbot/contracts/ipc";
import { useEffect, useMemo, useRef, useState } from "react";
import { showWarningAlert } from "@/features/analytics/failure-reports";
import type { ChatMessage } from "@/features/chat/model/chat-messages";
import { healthRequestOf, waitsForHealthRequest } from "@/features/chat/model/health-request";
import {
  deleteQuestionProgress,
  keepQuestionProgress,
  keptQuestionProgress,
} from "@/features/chat/model/question-progress";
import {
  apiKeyFormOf,
  nextUnansweredQuestion,
  questionOpens,
  secretQuestionsLast,
  typedAnswer,
} from "@/features/chat/model/question-prompt";
import { InactiveRequestError, RefusedActionError } from "@/features/workspace/model/pending-approvals";
import { haptics } from "@/shared/lib/haptics";
import { currentText } from "@/shared/lib/text";

interface PromptState {
  scope: string;
  index: number;
  answers: Record<string, string[]>;
  drafts: Record<string, string>;
  picks: Record<string, string[]>;
  choice: string[] | null;
  pending: boolean;
  failedAnswers: Record<string, string[]> | null;
  refusal: string | null;
  resolution: AgentPromptResolution | null;
  replyInChat: boolean;
  replyRestored: boolean;
}

function initialState(scope: string): PromptState {
  const kept = keptQuestionProgress(scope);
  return {
    scope,
    index: kept?.index ?? 0,
    answers: kept?.answers ?? {},
    drafts: {},
    picks: kept?.picks ?? {},
    choice: kept?.choice ?? null,
    pending: false,
    failedAnswers: null,
    refusal: null,
    resolution: null,
    replyInChat: kept?.replyInChat ?? false,
    replyRestored: kept?.replyInChat ?? false,
  };
}

function typedAnswerKey(scope: string, questionId: string): string {
  return `${scope}\n${questionId}`;
}

export function useQuestionPrompt(
  serverId: string,
  agentId: string,
  message: Extract<ChatMessage, { kind: "question" }> | undefined,
  canSend: boolean,
  respond: (agentId: string, input: RespondToPromptInput) => Promise<void>,
  onUnsentPreview?: (text: string) => void,
  automaticAnswer = false,
) {
  const scope = JSON.stringify([serverId, agentId, message?.id]);
  const keptStates = useRef(new Map<string, PromptState>());
  const [stored, setState] = useState(() => initialState(scope));
  const state = stored.scope === scope ? stored : (keptStates.current.get(scope) ?? initialState(scope));
  if (stored.scope !== scope) {
    keptStates.current.set(stored.scope, stored);
    setState(state);
  }
  const submitting = useRef(new Set<string>());
  const typedAnswers = useRef(new Map<string, string>());
  const unsentPreview = useRef<{ scope: string; text: string } | undefined>(undefined);
  useEffect(() => {
    const unsent = unsentPreview.current;
    if (!unsent || unsent.scope === scope) return;
    unsentPreview.current = undefined;
    onUnsentPreview?.(unsent.text);
  }, [scope, onUnsentPreview]);
  const prompt = message?.prompt;
  const uiBlock = message?.uiBlock;
  const allQuestions = useMemo(() => secretQuestionsLast(prompt?.questions ?? []), [prompt]);
  const apiKeyForm = useMemo(() => apiKeyFormOf(allQuestions, uiBlock), [allQuestions, uiBlock]);
  const questions = useMemo(() => (apiKeyForm ? [apiKeyForm.key] : allQuestions), [apiKeyForm, allQuestions]);
  const index = Math.min(state.index, Math.max(questions.length - 1, 0));
  const resolution = prompt?.resolution ?? state.resolution;
  const question = resolution ? undefined : questions[index];
  const locked = state.pending || Boolean(resolution) || !prompt;
  const disabled = !canSend || locked;
  const messageId = message?.id;
  useEffect(() => {
    if (messageId === undefined) return;
    if (resolution) deleteQuestionProgress(scope);
    else keepQuestionProgress(serverId, scope, allQuestions, state);
  }, [serverId, scope, messageId, allQuestions, state, resolution]);
  const buttonsOnly =
    healthRequestOf(message?.uiBlock) !== null || waitsForHealthRequest(message?.prompt, message?.uiBlock);

  return useMemo(() => {
    const picked = question?.multiSelect
      ? (question.options ?? [])
          .map((option) => option.label)
          .filter((label) => state.picks[question.id]?.includes(label))
      : [];
    const choicesFull = Boolean(question && !takesMoreChoices(question, picked.length, state.replyInChat));
    const replyInactive = Boolean(question && !state.replyInChat && !takesTypedAnswer(question, picked.length));
    const apiKeyScope = apiKeyForm && {
      question: apiKeyForm.scope,
      chosen: state.answers[apiKeyForm.scope.id]?.[0] ?? apiKeyForm.defaultScope,
    };
    const apiKeyScopeAnswer = apiKeyScope ? { [apiKeyScope.question.id]: [apiKeyScope.chosen] } : {};

    function update(change: Partial<PromptState>): void {
      const kept = keptStates.current.get(scope);
      if (kept) keptStates.current.set(scope, { ...kept, ...change });
      setState((current) => (current.scope === scope ? { ...current, ...change } : current));
    }

    async function send(answers: Record<string, string[]>): Promise<void> {
      if (disabled || !prompt || submitting.current.has(scope))
        throw new Error(currentText().t("mobile.chat.question.sendFailed"));
      submitting.current.add(scope);
      update({ pending: true, failedAnswers: null, refusal: null });
      const unsent = unsentPreview.current;
      unsentPreview.current = undefined;
      try {
        await respond(agentId, { requestId: prompt.requestId, answers });
        deleteQuestionProgress(scope);
        update({
          resolution: answeredPromptResolution(prompt.questions, answers),
          answers: {},
          drafts: {},
          picks: {},
          choice: null,
        });
      } catch (error) {
        unsentPreview.current ??= unsent;
        throw error;
      } finally {
        submitting.current.delete(scope);
        update({ pending: false });
      }
    }

    function returnTypedAnswers(answers: Record<string, string[]>): void {
      const typed = questions.flatMap(({ id }) => {
        const key = typedAnswerKey(scope, id);
        const text = answers[id] && typedAnswers.current.get(key);
        typedAnswers.current.delete(key);
        return text ? [text] : [];
      });
      if (typed.length > 0) onUnsentPreview?.(typed.join("\n"));
    }

    async function submit(answers: Record<string, string[]>): Promise<boolean> {
      if (disabled || !prompt || submitting.current.has(scope)) return false;
      return send(answers).then(
        () => {
          void haptics.notification("success");
          return true;
        },
        (error: unknown) => {
          void haptics.notification("error");
          if (error instanceof InactiveRequestError) {
            showWarningAlert("turn", currentText().t("mobile.chat.approval.inactiveTitle"), error.message);
            returnTypedAnswers(answers);
            return false;
          }
          update(error instanceof RefusedActionError ? { refusal: error.message } : { failedAnswers: answers });
          return false;
        },
      );
    }

    async function answer(values: string[], typed?: string): Promise<boolean> {
      if (disabled || !question || !prompt || submitting.current.has(scope)) return false;
      if (apiKeyForm && values.length === 0) return submit({});
      const answers = { ...state.answers, ...apiKeyScopeAnswer, [question.id]: values };
      const typedKey = typedAnswerKey(scope, question.id);
      if (typed) typedAnswers.current.set(typedKey, typed);
      else typedAnswers.current.delete(typedKey);
      const next = nextUnansweredQuestion(questions, answers, index);
      update({
        answers,
        drafts: { ...state.drafts, [question.id]: "" },
        failedAnswers: null,
        refusal: null,
        index: next ?? index,
        replyInChat: false,
      });
      return next === null ? submit(answers) : false;
    }

    function chooseApiKeyScope(label: string): void {
      if (disabled || !apiKeyForm) return;
      void haptics.selection();
      const chosen = { [apiKeyForm.scope.id]: [label] };
      update({
        answers: { ...state.answers, ...chosen },
        failedAnswers: state.failedAnswers && { ...state.failedAnswers, ...chosen },
      });
    }

    function togglePick(label: string): void {
      if (disabled || !question?.multiSelect) return;
      const current = state.picks[question.id] ?? [];
      if (choicesFull && !current.includes(label)) return;
      void haptics.selection();
      const picks = current.includes(label) ? current.filter((item) => item !== label) : [...current, label];
      update({ picks: { ...state.picks, [question.id]: picks }, failedAnswers: null, refusal: null });
    }

    function answerText(text: string): Promise<boolean> {
      return answer([...picked, question ? typedAnswer(question, text, currentText().sourceText) : text], text);
    }

    return {
      agentId,
      messageId,
      index,
      questions,
      question,
      answers: state.answers,
      opens: (index: number) => questionOpens(questions, state.answers, index),
      resolution,
      disabled,
      pending: state.pending,
      failedAnswers: state.failedAnswers,
      refusal: state.refusal,
      draft: question ? (state.drafts[question.id] ?? "") : "",
      setDraft: (text: string) => {
        if (question && !locked) update({ drafts: { ...state.drafts, [question.id]: text } });
      },
      setUnsentPreview: (text: string | undefined) => {
        unsentPreview.current = text === undefined ? undefined : { scope, text };
      },
      choice: state.choice,
      setChoice: (choice: string[]) => update({ choice }),
      replyInChat: state.replyInChat,
      replyRestored: state.replyRestored,
      setReplyInChat: (replyInChat: boolean) => {
        if (disabled || replyInactive) return;
        void haptics.selection();
        update({ replyInChat, replyRestored: false });
      },
      setIndex: (index: number) => {
        if (disabled || !questionOpens(questions, state.answers, index)) return;
        void haptics.selection();
        update({ index, replyInChat: false });
      },
      apiKeyScope,
      chooseApiKeyScope,
      picked,
      choicesFull,
      replyInactive,
      togglePick,
      answer,
      answerText,
      submit,
      send,
      automaticAnswer,
      buttonsOnly,
    };
  }, [
    scope,
    messageId,
    state,
    index,
    apiKeyForm,
    questions,
    question,
    resolution,
    disabled,
    locked,
    prompt,
    respond,
    onUnsentPreview,
    agentId,
    automaticAnswer,
    buttonsOnly,
  ]);
}

export type QuestionPromptController = ReturnType<typeof useQuestionPrompt>;
