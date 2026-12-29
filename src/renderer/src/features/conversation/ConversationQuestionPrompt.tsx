import { UI_BLOCK_PREVIEW_EDIT_CAPABILITY } from "@openbot/contracts/team-protocol/ui-block-preview-edit-v1";
import { withWholePromptText } from "@openbot/team-client/runtime-attention";
import type { QuestionPromptComposerAnswer } from "@openbot/ui/components/QuestionPromptBubble";
import { CardAgent } from "@openbot/ui/features/conversation/CardAgent";
import { createMemo, Loading, Show, untrack } from "solid-js";
import { deviceSendShortcut } from "../../send-shortcut-preference";
import { serverSupportsCapability } from "../servers/server-capabilities";
import type { AnsweredPrompt } from "./answered-prompt";
import { QuestionPromptBubble, UiBlockPrompt } from "./conversation-cards";
import { useConversationViewScope } from "./conversation-scope";
import type { ConversationProps, PromptAnswerOptions } from "./conversation-types";

export function ConversationQuestionPrompt(props: {
  answered: AnsweredPrompt;
  elementRef?: (element: HTMLElement | undefined) => void;
  onAnswer?: (answers: Record<string, string[]>, options?: PromptAnswerOptions) => Promise<boolean>;
  registerComposerAnswer?: ((answer: QuestionPromptComposerAnswer) => () => void) | undefined;
  onUnsavedKeyChange?: ((save: (() => Promise<boolean>) | undefined) => void) | undefined;
}) {
  const {
    props: view,
    openExternalMessageUrl,
    keepUnsentPromptAnswer,
    keepTypedPromptAnswers,
    openChatAnswersKey,
    typedPromptAnswersOf,
    promptSubmissionOf,
    submitPromptAnswers,
    keepConfirmingAction,
    confirmingActionOfOpenPrompt,
  } = useConversationViewScope();
  let cachedPrompt: { key: string; prompt: NonNullable<ConversationProps["prompt"]> } | null = null;
  const promptKey = (prompt: NonNullable<ConversationProps["prompt"]>) =>
    JSON.stringify([prompt.turnId, String(prompt.requestId)]);
  const keyedPrompt = createMemo(() => {
    const prompt = view.prompt ?? (cachedPrompt ? props.answered.answeredHere() : undefined);
    if (!prompt) {
      cachedPrompt = null;
      return null;
    }
    const key = promptKey(prompt);
    if (cachedPrompt?.key === key) return cachedPrompt;
    cachedPrompt = { key, prompt };
    return cachedPrompt;
  });
  const pendingPromptBlock = createMemo<ConversationProps["promptUiBlock"]>((previous) => {
    if (!keyedPrompt()) return undefined;
    return view.prompt ? view.promptUiBlock : previous;
  });
  const followAnswer = async (prompt: NonNullable<ConversationProps["prompt"]>, sent: Promise<boolean>) => {
    props.answered.noteAnswer(prompt);
    let accepted = false;
    try {
      accepted = await sent;
      return accepted;
    } finally {
      if (!accepted) props.answered.dropAnswer(prompt);
    }
  };
  return (
    <Show when={keyedPrompt()} keyed>
      {(entry) => {
        let shown = entry.prompt;
        const shownQuestions = () => {
          const latest = view.prompt;
          if (latest && promptKey(latest) === entry.key) shown = withWholePromptText(shown, latest.questions);
          return shown.questions;
        };
        const presentResolution = () =>
          view.onPromptResolutionPresented?.(entry.prompt.agentId, entry.prompt.turnId, entry.prompt.requestId);
        const answersKey = untrack(() => openChatAnswersKey(entry.key));
        const answer = (answers: Record<string, string[]>, options?: PromptAnswerOptions) =>
          followAnswer(
            entry.prompt,
            submitPromptAnswers(answersKey, answers, options, props.onAnswer ?? view.onAnswerPrompt),
          );
        const sentAnswer = () => {
          const submission = promptSubmissionOf(answersKey);
          return submission && { submission, follow: () => followAnswer(entry.prompt, submission.accepted) };
        };
        const sentToQuestions = () => {
          const sent = sentAnswer();
          return sent && { answers: sent.submission.answers, accepted: sent.follow };
        };
        const keepDrafts = (drafts: Record<string, string> | undefined) => {
          if (drafts === undefined || keyedPrompt() === entry) keepTypedPromptAnswers(answersKey, drafts);
        };
        return (
          <CardAgent agent={view.agents.find((agent) => agent.id === entry.prompt.agentId)}>
            <Loading>
              <Show
                when={pendingPromptBlock()}
                fallback={
                  <QuestionPromptBubble
                    questions={shownQuestions()}
                    ignoresEarlyClicks
                    elementRef={(element) => props.elementRef?.(element)}
                    registerComposerAnswer={props.registerComposerAnswer}
                    drafts={typedPromptAnswersOf(entry.key)}
                    onDraftsChange={keepDrafts}
                    sendShortcut={deviceSendShortcut(view.platform)}
                    sent={sentToQuestions()}
                    onSubmit={answer}
                    onResolutionPresented={presentResolution}
                    onOpenLink={(url) => void openExternalMessageUrl(url)}
                  />
                }
              >
                {(block) => (
                  <UiBlockPrompt
                    block={block()}
                    agents={view.agents}
                    threads={view.threads}
                    agentId={entry.prompt.agentId}
                    onSelectAgent={view.onSelectAgent}
                    onOpenLink={(url) => void openExternalMessageUrl(url)}
                    elementRef={(element) => props.elementRef?.(element)}
                    sent={sentAnswer()}
                    onAnswer={answer}
                    canEditPreview={serverSupportsCapability(view.server, UI_BLOCK_PREVIEW_EDIT_CAPABILITY)}
                    answersAsMember={view.server?.kind === "remote" && view.server.role === "member"}
                    onUnsentPreviewChange={keepUnsentPromptAnswer}
                    confirmingActionId={confirmingActionOfOpenPrompt()}
                    onConfirmingChange={keepConfirmingAction}
                    onUnsavedKeyChange={props.onUnsavedKeyChange}
                    onAnswered={presentResolution}
                  />
                )}
              </Show>
            </Loading>
          </CardAgent>
        );
      }}
    </Show>
  );
}
