import { type AgentPromptResolution, answeredPromptResolution, promptQuestionText } from "@openbot/contracts/ipc";
import { Button } from "@openbot/ui";
import type { QuestionPromptBubbleProps } from "@openbot/ui/components/QuestionPromptBubble";
import { useText } from "@openbot/ui/text";
import { createEffect, createSignal, onCleanup, onSettled, Show, untrack } from "solid-js";
import { ApprovalDetails, ApprovalScopeNote } from "./ApprovalDetails";
import type { AppConsent } from "./app-consent";
import { MarkdownInlineText } from "./MarkdownMessageText";
import { UiBlockCard } from "./ui-blocks/UiBlockCard";
import { ignoreEarlyPointerAnswers } from "./ui-blocks/ui-block-support";

export function AppConsentCard(props: { consent: AppConsent; prompt: QuestionPromptBubbleProps }) {
  const { t, sourceText } = useText();
  const sent = untrack(() => props.prompt.sent);
  const [submitting, setSubmitting] = createSignal(sent !== undefined);
  const [given, setGiven] = createSignal<AgentPromptResolution | null>(null);
  let card: HTMLDivElement | undefined;
  let presentationPending = false;

  const resolution = () => props.prompt.resolution ?? given();
  const answer = () => {
    const current = resolution();
    if (current?.status !== "answered") return undefined;
    const response = current.responses[props.consent.question.id];
    return response?.status === "answered" ? response.answers?.[0] : undefined;
  };
  const allowed = () => answer() === props.consent.allowOnce.label || answer() === props.consent.allowAlways?.label;
  const status = () => {
    const current = resolution();
    if (!current) return "pending";
    if (current.status === "expired") return "expired";
    return allowed() ? "answered" : "closed";
  };
  const outcome = () => {
    const current = resolution();
    if (!current || current.status === "expired") return undefined;
    if (current.status === "cancelled")
      return current.closedBy === "message" ? t("status.agent.uiBlockClosedByMessage") : undefined;
    const label = answer();
    const text = label ? sourceText(label) : t("prompt.question.skipped");
    return current.answeredBy ? `${text} · ${t("status.agent.teammateAnswered", { name: current.answeredBy })}` : text;
  };

  function presentResolution(): void {
    if (!presentationPending) return;
    presentationPending = false;
    props.prompt.onResolutionPresented?.();
  }

  async function finish(answers: Record<string, string[]>, accepted: () => Promise<boolean>): Promise<void> {
    const completed = await accepted().catch(() => false);
    setSubmitting(false);
    if (!completed) return;
    presentationPending = true;
    setGiven(answeredPromptResolution(props.prompt.questions, answers));
    queueMicrotask(presentResolution);
  }

  function respond(label: string): void {
    if (submitting() || resolution()) return;
    const answers = { [props.consent.question.id]: [label] };
    setSubmitting(true);
    void finish(answers, () => props.prompt.onSubmit(answers));
  }

  createEffect(
    () => (submitting() ? props.prompt.onAnswerPendingChange : undefined),
    (notify) => {
      if (!notify) return;
      notify(true);
      return () => notify(false);
    },
  );

  createEffect(
    () => props.prompt.elementRef,
    (ref) => {
      if (!ref) return;
      ref(card);
      return () => ref(undefined);
    },
  );

  onSettled(() => {
    if (sent) void finish(sent.answers, sent.accepted);
    if (card && props.prompt.ignoresEarlyClicks) ignoreEarlyPointerAnswers(card, () => !resolution());
  });

  onCleanup(presentResolution);

  return (
    <UiBlockCard
      class="approval-card app-consent-card"
      status={status()}
      outcome={outcome()}
      title={
        <MarkdownInlineText
          body={promptQuestionText(props.consent.question, sourceText)}
          agents={[]}
          onSelectAgent={() => {}}
          onOpenLink={props.prompt.onOpenLink}
        />
      }
      subtitle={props.consent.allowAlways ? undefined : sourceText(props.consent.allowOnce.scope)}
      busy={submitting() && !props.prompt.quietSubmit}
      waiting
      elementRef={(element) => {
        if (element instanceof HTMLDivElement) card = element;
      }}
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={submitting()}
            data-cuelume-tap="close"
            data-cuelume-emphasis="normal"
            onClick={() => respond(props.consent.decline)}
          >
            {sourceText(props.consent.decline)}
          </Button>
          <Show when={props.consent.allowAlways}>
            {(always) => (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                disabled={submitting()}
                onClick={() => respond(always().label)}
              >
                {sourceText(always().label)}
              </Button>
            )}
          </Show>
          <Button
            variant="default"
            size="sm"
            type="button"
            disabled={submitting()}
            onClick={() => respond(props.consent.allowOnce.label)}
          >
            {sourceText(props.consent.allowOnce.label)}
          </Button>
        </>
      }
    >
      <Show when={props.consent.action || props.consent.inputs.length > 0}>
        <ApprovalDetails
          label={t("prompt.approval.appTool.input")}
          heading={props.consent.action}
          rows={props.consent.inputs}
        />
      </Show>
      <Show when={status() === "pending" && props.consent.allowAlways?.scope}>
        {(scope) => <ApprovalScopeNote text={sourceText(scope())} />}
      </Show>
    </UiBlockCard>
  );
}
