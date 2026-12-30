import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentPromptQuestion,
  type AgentPromptResolution,
  answeredPromptResolution,
  MCP_ELICITATION_DECISION_QUESTION_ID,
  promptQuestionDetail,
  takesMoreChoices,
  takesTypedAnswer,
} from "@openbot/contracts/ipc";
import { localeDirection } from "@openbot/i18n";
import { sourceText as sourceMessage } from "@openbot/i18n/source-english";
import {
  Bubble,
  BubbleContent,
  Button,
  ChevronRight,
  CopyButton,
  MessageCircleQuestionMark,
  Pencil,
  Questionnaire,
  Spinner,
  toast,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { prefersReducedMotion } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";
import { firstTextDirection } from "../content-direction";
import { useCardAccent } from "../features/conversation/CardAgent";
import {
  MarkdownInlineText,
  MarkdownMessageText,
  markdownDirection,
  markdownPlainText,
} from "../features/conversation/MarkdownMessageText";
import { type SendShortcut, sendShortcutAriaKey, submitsOnEnter } from "../features/conversation/send-shortcut";
import { type ClosedUiBlockStatus, StatusMark } from "../features/conversation/ui-blocks/card-status";
import { DirectedText } from "../features/conversation/ui-blocks/DirectedText";
import { OptionAnswers } from "../features/conversation/ui-blocks/OptionAnswers";
import { OptionMark } from "../features/conversation/ui-blocks/OptionMark";
import {
  choiceNamed,
  ignoreEarlyPointerAnswers,
  optionIndexForKey,
} from "../features/conversation/ui-blocks/ui-block-support";

export interface QuestionPromptComposerAnswer {
  available: () => boolean;
  answer: (text: string) => boolean;
  refusal: () => string | undefined;
  step: () => { current: number; total: number };
}

export interface SentQuestionAnswers {
  answers: Record<string, string[]>;
  accepted: () => Promise<boolean>;
}

export interface QuestionPromptBubbleProps {
  questions: AgentPromptQuestion[];
  answerLimit?: number;
  allowCustomAnswer?: boolean;
  allowEmptySelection?: boolean;
  submitLabel?: string | undefined;
  submitIcon?: () => JSX.Element;
  initialPicks?: Record<string, string[]> | undefined;
  onMultiSelectChange?: (id: string, labels: readonly string[]) => void;
  onAnswerPendingChange?: (pending: boolean) => void;
  plainText?: boolean;
  customPlaceholder?: string | undefined;
  optionIcon?: (label: string) => JSX.Element;
  optionHint?: (label: string) => string | undefined;
  customIcon?: () => JSX.Element;
  resolution?: AgentPromptResolution | null;
  elementRef?: (element: HTMLDivElement | undefined) => void;
  sendShortcut?: SendShortcut | undefined;
  onSubmit: (answers: Record<string, string[]>) => Promise<boolean>;
  sent?: SentQuestionAnswers | undefined;
  resetOnSubmit?: boolean;
  quietSubmit?: boolean;
  ignoresEarlyClicks?: boolean;
  onResolutionPresented?: () => void;
  onOpenLink: (url: string) => void;
  registerComposerAnswer?: ((answer: QuestionPromptComposerAnswer) => () => void) | undefined;
  drafts?: Record<string, string> | undefined;
  onDraftsChange?: ((drafts: Record<string, string> | undefined) => void) | undefined;
}

const PICK_HOLD_MS = 180;

const queuedStageFits: Array<() => (() => void) | undefined> = [];

function queueStageFit(measure: () => (() => void) | undefined): void {
  if (queuedStageFits.length === 0) {
    queueMicrotask(() => {
      const writes = queuedStageFits.splice(0).map((queued) => queued());
      for (const write of writes) write?.();
    });
  }
  queuedStageFits.push(measure);
}

function acceptsComposerAnswer(question: AgentPromptQuestion): boolean {
  return !question.isSecret && question.id !== MCP_ELICITATION_DECISION_QUESTION_ID;
}

function enteredAnswers(questions: readonly AgentPromptQuestion[], answers: Record<string, string[]>) {
  const picks: Record<string, string[]> = {};
  const drafts: Record<string, string> = {};
  for (const question of questions) {
    const labels = new Set(question.options?.map((option) => option.label));
    const values = answers[question.id] ?? [];
    picks[question.id] = values.filter((value) => labels.has(value));
    drafts[question.id] = values.find((value) => !labels.has(value)) ?? "";
  }
  return { picks, drafts };
}

const hasOptions = (question: AgentPromptQuestion) => (question.options?.length ?? 0) > 0;

function motionDuration(element: HTMLElement, property: string, fallback: number): number {
  if (prefersReducedMotion()) return 0;
  const value = getComputedStyle(element).getPropertyValue(property).trim();
  if (value.endsWith("ms")) return Number.parseFloat(value) || fallback;
  if (value.endsWith("s")) return (Number.parseFloat(value) || fallback / 1_000) * 1_000;
  return fallback;
}

const [MORE_CHOICES = ""] = sourceMessage("status.agent.elicitationMoreOptions", { options: "\n" }).split("\n");

function QuestionBody(props: { question: string; onOpenLink: (url: string) => void }) {
  return (
    <div class="question-prompt-body message-markdown">
      <MarkdownMessageText body={props.question} agents={[]} onSelectAgent={() => {}} onOpenLink={props.onOpenLink} />
    </div>
  );
}

function OptionIcon(props: { children: JSX.Element }) {
  return (
    <span class="question-prompt-icon" aria-hidden="true">
      {props.children}
    </span>
  );
}

type PagePosition = "prev" | "current" | "next";

interface PromptState {
  step: number;
  picks: Record<string, string[]>;
  drafts: Record<string, string>;
  holding: boolean;
  submitting: boolean;
  advancing: boolean;
  announced: string;
  sent: AgentPromptResolution | null;
}

export function QuestionPromptBubble(props: QuestionPromptBubbleProps) {
  const { t, format, sourceText, locale } = useText();
  const interfaceDirection = () => localeDirection(locale());
  const cardAccent = useCardAccent();
  const optionText = (question: AgentPromptQuestion, text: string) =>
    question.id === MCP_ELICITATION_DECISION_QUESTION_ID ? sourceText(text) : text;
  const total = () => props.questions.length;
  const cardDirection = () => {
    for (const { question } of props.questions) {
      const direction = markdownDirection(question);
      if (direction) return direction;
    }
    return undefined;
  };
  const questionLabel = (text: string) => (props.plainText ? text : markdownPlainText(text));
  const isBlockQuestion = (text: string) => !props.plainText && text.trim().includes("\n");
  const allowsText = (question: AgentPromptQuestion) => !hasOptions(question) || props.allowCustomAnswer !== false;
  const answerLimit = () => Math.min(props.answerLimit ?? INPUT_LIMITS.promptAnswerText, INPUT_LIMITS.promptAnswerText);
  const sent = untrack(() => props.sent);
  const entered = sent && untrack(() => enteredAnswers(props.questions, sent.answers));
  const [state, setState] = createStore<PromptState>({
    step: untrack(() => (props.resolution ? props.questions.length : sent ? props.questions.length - 1 : 0)),
    picks: untrack(
      () =>
        entered?.picks ??
        Object.fromEntries(Object.entries(props.initialPicks ?? {}).map(([id, values]) => [id, [...values]])),
    ),
    drafts: untrack(() => ({ ...props.drafts, ...entered?.drafts })),
    holding: false,
    submitting: sent !== undefined,
    advancing: false,
    announced: "",
    sent: null,
  });
  const animateEntrance = untrack(() => !props.resolution);
  let stage: HTMLDivElement | undefined;
  let card: HTMLDivElement | undefined;
  let otherInput: HTMLInputElement | undefined;
  let holdTimer: number | undefined;
  let presentTimer: number | undefined;
  let resolutionPresentationPending = false;

  const resolution = () => props.resolution ?? state.sent;
  const resolved = () => resolution() !== null;
  const index = () => Math.min(state.step, Math.max(0, total() - 1));
  const busy = () => state.submitting || resolved();
  const sending = () => state.submitting && !props.quietSubmit;
  const locked = () => sending() || resolved();
  const position = (page: number): PagePosition => {
    const step = resolved() ? total() : state.step;
    return page < step ? "prev" : page === step ? "current" : "next";
  };

  function typedAnswer(question: AgentPromptQuestion): string {
    const typed = allowsText(question) ? (state.drafts[question.id]?.trim() ?? "") : "";
    if (question.id !== MCP_ELICITATION_DECISION_QUESTION_ID) return typed;
    return choiceNamed(typed, question.options, sourceText);
  }

  function answerOf(question: AgentPromptQuestion): string[] {
    const typed = typedAnswer(question);
    const picked = state.picks[question.id] ?? [];
    if (!question.multiSelect) return typed ? [typed] : picked.slice(0, 1);
    const labels = (question.options ?? []).map((option) => option.label).filter((label) => picked.includes(label));
    return typed ? [...labels, typed] : labels;
  }

  const pickedCount = (question: AgentPromptQuestion) => answerOf(question).length - (typedAnswer(question) ? 1 : 0);
  const choicesFull = (question: AgentPromptQuestion) =>
    !takesMoreChoices(question, pickedCount(question), Boolean(typedAnswer(question)));

  const currentQuestion = () => props.questions[index()];
  const canGoOn = () => {
    const question = currentQuestion();
    return Boolean(question && ((question.multiSelect && props.allowEmptySelection) || answerOf(question).length > 0));
  };

  const showsNext = () => sending() || (canGoOn() && !state.advancing);

  function stopAdvancing(): void {
    window.clearTimeout(holdTimer);
    setState((draft) => {
      draft.advancing = false;
    });
  }

  onCleanup(() => {
    window.clearTimeout(holdTimer);
    window.clearTimeout(presentTimer);
    if (resolutionPresentationPending) presentResolution();
  });

  createEffect(
    () => (state.holding || state.submitting ? props.onAnswerPendingChange : undefined),
    (notify) => {
      if (!notify) return;
      notify(true);
      return () => notify(false);
    },
  );

  createEffect(
    () => props.elementRef,
    (ref) => {
      if (!ref) return;
      ref(card);
      return () => ref(undefined);
    },
  );

  let lastStageHeight = "";

  function applyStageHeight(target: HTMLDivElement, rawHeight: number): (() => void) | undefined {
    const height = `${Math.ceil(rawHeight)}px`;
    if (height === lastStageHeight && target.style.height === height) return undefined;
    return () => {
      lastStageHeight = height;
      target.style.height = height;
    };
  }

  function measureStage(step = resolved() ? total() : state.step, measuredHeight?: number): (() => void) | undefined {
    const target = stage;
    const page = target?.children[step];
    if (!target?.isConnected || !(page instanceof HTMLElement)) return undefined;
    const rawHeight =
      measuredHeight !== undefined && measuredHeight > 0
        ? measuredHeight
        : Number.parseFloat(getComputedStyle(page).height) || page.offsetHeight;
    return applyStageHeight(target, rawHeight);
  }

  function fitStage(step?: number, measuredHeight?: number) {
    measureStage(step, measuredHeight)?.();
  }

  createEffect(
    () => props.questions,
    () => {
      if (!stage) return;
      const observer = new ResizeObserver((entries) => {
        const target = stage;
        if (!target?.isConnected) return;
        const step = resolved() ? total() : state.step;
        const activePage = target.children[step];
        if (!(activePage instanceof HTMLElement)) return;
        const entry = entries.find((item) => item.target === activePage);
        if (!entry) return;
        const boxHeight = entry.borderBoxSize?.[0]?.blockSize;
        fitStage(step, boxHeight && boxHeight > 0 ? boxHeight : undefined);
      });
      for (const page of Array.from(stage.children)) observer.observe(page, { box: "border-box" });
      queueStageFit(() => measureStage());
      return () => observer.disconnect();
    },
  );

  function goTo(step: number): void {
    stopAdvancing();
    const next = Math.max(0, Math.min(total(), step));
    const keepFocus = stage?.closest(".question-prompt-bubble")?.contains(document.activeElement) ?? false;
    const toOption = keepFocus && document.activeElement?.matches(":focus-visible") === true;
    const question = props.questions[next];
    setState((draft) => {
      draft.holding = false;
      draft.step = next;
      draft.announced = keepFocus || !question ? "" : questionLabel(question.question);
    });
    fitStage(next);
    if (keepFocus) {
      queueMicrotask(() => {
        const page = stage?.children[next];
        const target =
          next < total() && toOption
            ? (page?.querySelector<HTMLElement>("input:checked") ?? page?.querySelector<HTMLElement>("input"))
            : null;
        (target ?? stage)?.focus({ preventScroll: true });
      });
    }
    if (next < total()) queueMicrotask(revealCardTop);
  }

  function revealCardTop(): void {
    const scroller = card && scrollingAncestor(card);
    if (card && scroller && card.getBoundingClientRect().top < scroller.getBoundingClientRect().top) {
      card.scrollIntoView({ block: "start" });
    }
  }

  function presentResolution(): void {
    if (!resolutionPresentationPending) return;
    resolutionPresentationPending = false;
    props.onResolutionPresented?.();
  }

  function reportDrafts(changed: Record<string, string>): void {
    const drafts = { ...state.drafts, ...changed };
    const typed = props.questions.flatMap((question) => {
      const text = drafts[question.id] ?? "";
      return allowsText(question) && !question.isSecret && text.trim() ? [[question.id, text] as const] : [];
    });
    props.onDraftsChange?.(typed.length > 0 ? Object.fromEntries(typed) : undefined);
  }

  async function submit(result: Record<string, string[]>): Promise<void> {
    if (busy()) return;
    stopAdvancing();
    setState((draft) => {
      draft.holding = false;
      draft.submitting = true;
    });
    await finishSubmit(result, () => props.onSubmit(result));
  }

  async function finishSubmit(result: Record<string, string[]>, accepted: () => Promise<boolean>): Promise<void> {
    let completed = false;
    try {
      completed = await accepted();
    } catch {
      completed = false;
    }
    const reset = completed && props.resetOnSubmit;
    setState((draft) => {
      draft.submitting = false;
      draft.advancing = false;
      if (reset) {
        draft.picks = {};
        draft.drafts = {};
      } else if (completed) draft.sent = answeredPromptResolution(props.questions, result);
    });
    if (!completed) return;
    props.onDraftsChange?.(undefined);
    if (reset) {
      if (state.step > 0) goTo(0);
      return;
    }
    resolutionPresentationPending = true;
    goTo(total());
    const duration = stage ? motionDuration(stage, "--page-slide-dur", 250) : 0;
    presentTimer = window.setTimeout(presentResolution, duration);
  }

  function goOn(page: number, values?: string[]): void {
    stopAdvancing();
    if (busy()) return;
    if (page < total() - 1) {
      goTo(page + 1);
      return;
    }
    void submit(
      Object.fromEntries(
        props.questions.map((question, questionIndex) => [
          question.id,
          questionIndex === page && values ? values : answerOf(question),
        ]),
      ),
    );
  }

  function choose(question: AgentPromptQuestion, page: number, label: string): void {
    if (busy()) return;
    if (question.multiSelect) {
      const picked = state.picks[question.id] ?? [];
      if (choicesFull(question) && !picked.includes(label)) return;
      const next = picked.includes(label) ? picked.filter((value) => value !== label) : [...picked, label];
      setState((draft) => {
        draft.picks[question.id] = next;
      });
      props.onMultiSelectChange?.(question.id, next);
      return;
    }
    setState((draft) => {
      draft.holding = true;
      draft.picks[question.id] = [label];
      draft.drafts[question.id] = "";
      draft.advancing = true;
    });
    reportDrafts({ [question.id]: "" });
    window.clearTimeout(holdTimer);
    holdTimer = window.setTimeout(() => goOn(page, [label]), PICK_HOLD_MS);
  }

  function type(question: AgentPromptQuestion, value: string): void {
    stopAdvancing();
    setState((draft) => {
      draft.holding = false;
      draft.drafts[question.id] = value;
      if (!question.multiSelect && value.trim()) draft.picks[question.id] = [];
    });
    reportDrafts({ [question.id]: value });
  }

  function skip(page: number): void {
    const question = props.questions[page];
    if (!question || busy()) return;
    setState((draft) => {
      draft.picks[question.id] = [];
      draft.drafts[question.id] = "";
    });
    reportDrafts({ [question.id]: "" });
    if (question.multiSelect) props.onMultiSelectChange?.(question.id, []);
    goOn(page, []);
  }

  function composerAnswerAvailable(): boolean {
    const question = currentQuestion();
    return Boolean(
      question && state.step < total() && allowsText(question) && acceptsComposerAnswer(question) && !busy(),
    );
  }

  function composerRefusal(): string | undefined {
    const question = currentQuestion();
    return question?.maxChoices === undefined || takesTypedAnswer(question, pickedCount(question))
      ? undefined
      : t("error.backend.promptTooManyChoices", { count: question.maxChoices });
  }

  function answerFromComposer(text: string): boolean {
    const page = index();
    const question = props.questions[page];
    const value = text.trim();
    if (!question || !value || value.length > answerLimit() || !composerAnswerAvailable()) return false;
    const picked = question.multiSelect
      ? (question.options ?? []).map((option) => option.label).filter((label) => answerOf(question).includes(label))
      : [];
    if (composerRefusal()) return false;
    type(question, value);
    goOn(page, [...picked, value]);
    return true;
  }

  onSettled(() => {
    if (sent) void finishSubmit(sent.answers, sent.accepted);
    if (card && props.ignoresEarlyClicks) ignoreEarlyPointerAnswers(card, () => !resolved());
  });

  onSettled(() =>
    props.registerComposerAnswer?.({
      available: composerAnswerAvailable,
      answer: answerFromComposer,
      refusal: composerRefusal,
      step: () => ({ current: index() + 1, total: total() }),
    }),
  );

  function handleShortcut(event: KeyboardEvent, question: AgentPromptQuestion, page: number): void {
    if (busy() || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLTextAreaElement) return;
    if (target instanceof HTMLInputElement && target.type !== "radio" && target.type !== "checkbox") return;
    if (target instanceof Element && target.closest("a, button")) return;
    const options = question.options ?? [];
    if (event.key === "Enter") {
      event.preventDefault();
      if (target instanceof HTMLInputElement && target.type === "radio" && !target.checked)
        choose(question, page, target.value);
      else if (canGoOn()) goOn(page);
      return;
    }
    if (moveChoiceFocus(event, otherInput)) return;
    if (event.key.length !== 1) return;
    if (props.optionIcon) {
      if (allowsText(question) && event.key !== " ") customInput(event)?.focus();
      return;
    }
    const optionIndex = optionIndexForKey(event.key);
    const option = options[optionIndex];
    if (option) {
      event.preventDefault();
      choose(question, page, option.label);
    } else if (allowsText(question) && options.length > 0 && optionIndex === options.length) {
      event.preventDefault();
      customInput(event)?.focus();
    }
  }

  function customInput(event: KeyboardEvent): HTMLInputElement | null | undefined {
    const page = event.currentTarget;
    if (!props.optionIcon) return otherInput;
    return page instanceof HTMLElement
      ? page.querySelector<HTMLInputElement>(".question-prompt-custom-input")
      : undefined;
  }

  function handleCustomKey(event: KeyboardEvent, question: AgentPromptQuestion, page: number): void {
    if (event.isComposing || event.keyCode === 229) return;
    if (!submitsOnEnter(event, props.sendShortcut, "single")) return;
    event.preventDefault();
    if (answerOf(question).length > 0) goOn(page);
  }

  function isPicked(question: AgentPromptQuestion, label: string): boolean {
    if (allowsText(question) && !question.multiSelect && state.drafts[question.id]?.trim()) return false;
    return state.picks[question.id]?.includes(label) ?? false;
  }

  const detail = (question: AgentPromptQuestion) =>
    promptQuestionDetail(question, sourceText) ?? (question.multiSelect ? t("prompt.question.chooseAll") : undefined);

  function givenAnswer(question: AgentPromptQuestion): string {
    const values = answerOf(question);
    if (values.length === 0) return t("prompt.question.skipped");
    return question.isSecret ? t("prompt.question.privateAnswer") : values.join(", ");
  }

  const givenStatus = (question: AgentPromptQuestion): ClosedUiBlockStatus =>
    answerOf(question).length > 0 ? "answered" : "closed";

  function QuestionText(textProps: { question: string }) {
    return (
      <bdi dir={markdownDirection(textProps.question) ?? "auto"}>
        <Show when={!props.plainText} fallback={textProps.question}>
          <MarkdownInlineText
            body={textProps.question}
            agents={[]}
            onSelectAgent={() => {}}
            onOpenLink={props.onOpenLink}
          />
        </Show>
      </bdi>
    );
  }

  function QuestionDetail(detailProps: { question: AgentPromptQuestion; text: string }) {
    const parts = createMemo(() => {
      const hides = detailProps.question.options?.length === INPUT_LIMITS.promptOptions;
      const start = hides ? detailProps.text.indexOf(MORE_CHOICES) : -1;
      if (start < 0) return { written: detailProps.text, choices: "" };
      return { written: detailProps.text.slice(0, start).trim(), choices: detailProps.text.slice(start) };
    });
    return (
      <>
        <Show when={isBlockQuestion(parts().written)}>
          <div class="ui-block-subtitle question-prompt-detail">
            <QuestionBody question={parts().written} onOpenLink={props.onOpenLink} />
          </div>
        </Show>
        <Show when={parts().written && !isBlockQuestion(parts().written)}>
          <Questionnaire.Description class="ui-block-subtitle question-prompt-detail">
            <QuestionText question={parts().written} />
          </Questionnaire.Description>
        </Show>
        <Show when={parts().choices}>
          {(choices) => (
            <Questionnaire.Description class="ui-block-subtitle question-prompt-detail">
              <DirectedText text={choices()} />
            </Questionnaire.Description>
          )}
        </Show>
      </>
    );
  }

  function QuestionPage(pageProps: { question: AgentPromptQuestion; page: number }) {
    const question = () => pageProps.question;
    const choices = () => hasOptions(question());
    const customInputId = createUniqueId();
    const customRow = () => Boolean(props.optionIcon) && allowsText(question());
    return (
      <section
        class="question-prompt-page"
        data-pos={position(pageProps.page)}
        inert={position(pageProps.page) !== "current"}
        aria-hidden={position(pageProps.page) !== "current" ? "true" : undefined}
        aria-label={questionLabel(question().question)}
        onKeyDown={(event) => handleShortcut(event, question(), pageProps.page)}
      >
        <Show when={pageProps.page > 0}>
          <ul class="ui-block-answers question-prompt-given">
            <For each={props.questions.slice(0, pageProps.page)}>
              {(earlier) => (
                <li class="ui-block-answer">
                  <span class="ui-block-mark">
                    <StatusMark status={givenStatus(earlier)} />
                  </span>
                  <span class="ui-block-option-text">
                    <span>
                      <bdi dir={markdownDirection(earlier.question) ?? "auto"}>{questionLabel(earlier.question)}</bdi>
                    </span>{" "}
                    <span class="question-prompt-given-value">
                      <DirectedText text={givenAnswer(earlier)} />
                    </span>
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <header class="ui-block-header question-prompt-header">
          <span class="ui-block-mark" aria-hidden="true">
            <MessageCircleQuestionMark />
          </span>
          <div class="ui-block-heading">
            <Show
              when={!isBlockQuestion(question().question)}
              fallback={<QuestionBody question={question().question} onOpenLink={props.onOpenLink} />}
            >
              <Questionnaire.Title class="ui-block-title question-prompt-title">
                <QuestionText question={question().question} />
              </Questionnaire.Title>
            </Show>
            <Show when={total() > 1}>
              <span class="ui-block-aside question-prompt-position" dir={interfaceDirection()} aria-hidden="true">
                {t("app.questionnaire.step", { current: pageProps.page + 1, total: total() })}
              </span>
            </Show>
            <Show when={detail(question())}>{(text) => <QuestionDetail question={question()} text={text()} />}</Show>
          </div>
        </header>
        <Show
          when={choices()}
          fallback={
            <div class="question-prompt-open">
              <AnswerInput
                question={question()}
                page={pageProps.page}
                placeholder={question().isSecret ? undefined : t("prompt.question.typeAnswer")}
              />
            </div>
          }
        >
          <Questionnaire.Choices
            class="question-prompt-options"
            role={question().multiSelect ? "group" : "radiogroup"}
            aria-label={questionLabel(question().question)}
          >
            <For each={question().options ?? []}>
              {(option, optionIndex) => (
                <Questionnaire.Choice
                  class={["question-prompt-option", { "ui-block-option": !props.optionIcon }]}
                  title={props.optionHint?.(option.label)}
                  name={question().id}
                  value={option.label}
                  multiple={question().multiSelect === true}
                  showCheckbox={Boolean(props.optionIcon)}
                  data-avatar-hover={props.optionIcon ? "" : undefined}
                  checked={isPicked(question(), option.label)}
                  disabled={locked() || (choicesFull(question()) && !isPicked(question(), option.label))}
                  onChange={(value) => choose(question(), pageProps.page, value)}
                >
                  <Show
                    when={props.optionIcon}
                    fallback={
                      <OptionMark
                        number={optionIndex() + 1}
                        checked={isPicked(question(), option.label)}
                        multiple={question().multiSelect === true}
                      />
                    }
                  >
                    {(icon) => <OptionIcon>{icon()(option.label)}</OptionIcon>}
                  </Show>
                  <span class="ui-block-option-text">
                    <span class="ui-block-option-label question-prompt-option-label">
                      <DirectedText text={optionText(question(), option.label)} />
                    </span>
                    <Show when={option.description}>
                      <span class="ui-block-option-meta question-prompt-option-description">
                        <DirectedText text={optionText(question(), option.description)} />
                      </span>
                    </Show>
                  </span>
                </Questionnaire.Choice>
              )}
            </For>
            <Show when={customRow()}>
              <label
                for={customInputId}
                class="question-prompt-option question-prompt-custom"
                data-checked={state.drafts[question().id]?.trim() ? "" : undefined}
              >
                <OptionIcon>{customMark()}</OptionIcon>
                <AnswerInput
                  id={customInputId}
                  class="question-prompt-custom-input"
                  question={question()}
                  page={pageProps.page}
                  placeholder={otherPlaceholder(question())}
                />
              </label>
            </Show>
          </Questionnaire.Choices>
        </Show>
      </section>
    );
  }

  function AnswerInput(inputProps: {
    question: AgentPromptQuestion;
    page: number;
    placeholder?: string | undefined;
    id?: string | undefined;
    class?: string | undefined;
    onElement?: ((element: HTMLInputElement) => void) | undefined;
  }) {
    const question = () => inputProps.question;
    return (
      <Questionnaire.Input
        id={inputProps.id}
        class={inputProps.class}
        ref={(element: HTMLInputElement) => inputProps.onElement?.(element)}
        type={question().isSecret ? "password" : "text"}
        dir={question().isSecret ? undefined : firstTextDirection([state.drafts[question().id] ?? ""])}
        value={state.drafts[question().id] ?? ""}
        placeholder={inputProps.placeholder ?? t("prompt.question.privatePlaceholder")}
        aria-label={t("prompt.question.customAnswerFor", { question: questionLabel(question().question) })}
        aria-keyshortcuts={sendShortcutAriaKey(props.sendShortcut ?? "enter")}
        maxlength={answerLimit()}
        disabled={locked() || (!typedAnswer(question()) && !takesTypedAnswer(question(), pickedCount(question())))}
        onValueChange={(value) => type(question(), value)}
        onKeyDown={(event) => handleCustomKey(event, question(), inputProps.page)}
      />
    );
  }

  const customMark = () => props.customIcon?.() ?? <Pencil />;
  const otherPlaceholder = (question: AgentPromptQuestion) =>
    question.isSecret ? undefined : (props.customPlaceholder ?? t("prompt.question.somethingElse"));

  function OtherAnswer() {
    const inputId = createUniqueId();
    const optionQuestion = () => {
      const question = currentQuestion();
      return question && hasOptions(question) && allowsText(question) && !props.optionIcon ? question : undefined;
    };
    return (
      <Show when={optionQuestion()} keyed>
        {(question) => (
          <label class="ui-block-other" for={inputId}>
            <span class="ui-block-mark" aria-hidden="true">
              {customMark()}
            </span>
            <AnswerInput
              id={inputId}
              class="ui-block-other-input"
              question={question}
              page={props.questions.indexOf(question)}
              placeholder={otherPlaceholder(question)}
              onElement={(element) => {
                otherInput = element;
              }}
            />
          </label>
        )}
      </Show>
    );
  }

  function answeredBy(): string | undefined {
    const current = resolution();
    return current?.status === "answered" ? current.answeredBy : undefined;
  }

  function givenText(question: AgentPromptQuestion): string | null {
    const current = resolution();
    if (current?.status !== "answered") return null;
    const response = current.responses[question.id];
    if (!response || response.status === "skipped") return null;
    if (question.isSecret || !response.answers) return t("prompt.question.privateAnswer");
    if (response.answers.length === 0) return null;
    return format.list(response.answers.map((answer) => optionText(question, answer)));
  }

  function unsentAnswer(question: AgentPromptQuestion): string {
    const closed = props.resolution;
    if (!closed || closed.status === "answered" || question.isSecret) return "";
    return props.drafts?.[question.id]?.trim() ?? "";
  }

  const statusTitle = () => {
    const closed = resolution();
    if (closed?.status === "cancelled")
      return t(closed.closedBy === "message" ? "status.agent.uiBlockClosedByMessage" : "prompt.question.cancelled");
    if (closed?.status === "expired") return t("prompt.question.expired");
    const name = answeredBy();
    if (name) return t("status.agent.teammateAnswered", { name });
    return t("prompt.question.answersSent");
  };

  function SummaryEntry(entryProps: { question: AgentPromptQuestion }) {
    const question = () => entryProps.question;
    const [expanded, setExpanded] = createSignal(false);
    const titleId = createUniqueId();
    const optionsId = createUniqueId();
    const answered = () => resolution()?.status === "answered";
    const status = (): ClosedUiBlockStatus => {
      if (resolution()?.status === "expired") return "expired";
      return givenText(question()) === null ? "closed" : "answered";
    };
    const outcome = () => {
      if (answered()) return givenText(question()) ?? t("prompt.question.skipped");
      const closed = resolution();
      if (closed?.status === "expired") return t("uiBlock.outcome.expired");
      return closed?.status === "cancelled" && closed.closedBy === "message"
        ? t("status.agent.uiBlockClosedByMessage")
        : t("uiBlock.outcome.closed");
    };
    const expandable = () => !answered() && hasOptions(question());
    const optionRows = () =>
      (question().options ?? []).map((option, index) => ({
        number: index + 1,
        text: optionText(question(), option.label),
        meta: option.description ? optionText(question(), option.description) : undefined,
      }));
    return (
      <section class="question-prompt-section" aria-label={questionLabel(question().question)}>
        <div class="ui-block-header">
          <span class="ui-block-mark">
            <StatusMark status={status()} />
          </span>
          <div class="ui-block-heading">
            <Show
              when={!isBlockQuestion(question().question)}
              fallback={<QuestionBody question={question().question} onOpenLink={props.onOpenLink} />}
            >
              <h2 id={titleId} class="ui-block-title question-prompt-title">
                <QuestionText question={question().question} />
              </h2>
            </Show>
            <span class="ui-block-outcome" role={answered() ? undefined : "status"} data-status={status()}>
              <DirectedText text={outcome()} />
            </span>
            <Show when={answeredBy() && props.questions.at(-1) === question()}>
              <span class="ui-block-subtitle" aria-hidden="true">
                <bdi dir={interfaceDirection()}>{statusTitle()}</bdi>
              </span>
            </Show>
          </div>
          <Show when={expandable()}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              class="ui-block-open"
              aria-label={t("update.provider.showDetails")}
              aria-describedby={titleId}
              aria-expanded={expanded() ? "true" : "false"}
              aria-controls={expanded() ? optionsId : undefined}
              onClick={() => setExpanded((open) => !open)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </Show>
        </div>
        <Show when={expandable() && expanded()}>
          <div id={optionsId}>
            <OptionAnswers rows={optionRows()} />
          </div>
        </Show>
        <Show when={unsentAnswer(question())}>
          {(text) => (
            <div class="question-prompt-unsent">
              <span>
                <DirectedText text={text()} />
              </span>
              <CopyButton
                iconOnly
                value={text()}
                label={t("prompt.question.copyUnsent")}
                title={t("prompt.question.copyUnsent")}
                onCopyError={() => toast.error(t("app.clipboard.copyFailed"))}
              />
            </div>
          )}
        </Show>
      </section>
    );
  }

  function Summary() {
    return (
      <section
        class="question-prompt-page question-prompt-summary"
        data-pos={position(total())}
        data-status={resolution()?.status}
        inert={!resolved()}
        aria-label={resolved() ? statusTitle() : undefined}
      >
        <Show when={resolved()}>
          <Show when={resolution()?.status === "answered"}>
            <p class="sr-only" role="status">
              {statusTitle()}
            </p>
          </Show>
          <For each={props.questions}>{(question) => <SummaryEntry question={question} />}</For>
        </Show>
      </section>
    );
  }

  return (
    <Bubble
      ref={card}
      variant="muted"
      class={["question-prompt-bubble", cardAccent.classes()]}
      style={cardAccent.style()}
      data-state={resolved() ? "done" : locked() ? "pending" : "idle"}
      data-entrance={animateEntrance ? "" : undefined}
    >
      <BubbleContent>
        <Show
          when={total() > 0}
          fallback={
            <section class="question-prompt-empty" aria-label={t("prompt.question.label")}>
              <strong>{t("prompt.question.emptyTitle")}</strong>
              <span>{t("prompt.question.emptyBody")}</span>
            </section>
          }
        >
          <Questionnaire.Root
            class="question-prompt-form"
            dir={cardDirection()}
            current={index() + 1}
            total={total()}
            disabled={locked()}
            aria-label={t("prompt.question.label")}
            onPrevious={() => goTo(index() - 1)}
            onSkip={() => skip(index())}
            onSubmit={(event) => event.preventDefault()}
          >
            <p class="sr-only" aria-live="polite">
              {resolved() ? "" : state.announced}
            </p>
            <div ref={stage} class="question-prompt-stage" tabindex="-1">
              <For each={props.questions}>{(question, page) => <QuestionPage question={question} page={page()} />}</For>
              <Summary />
            </div>
            <div
              class="question-prompt-fold"
              data-open={resolved() ? "false" : "true"}
              inert={resolved()}
              aria-hidden={resolved() ? "true" : undefined}
            >
              <div class="question-prompt-fold-inner">
                <footer class="question-prompt-footer">
                  <Show when={total() > 1}>
                    <Questionnaire.Progress class="sr-only" />
                  </Show>
                  <OtherAnswer />
                  <span class="question-prompt-actions">
                    <Show when={index() > 0}>
                      <Questionnaire.Previous variant="ghost" size="sm">
                        {t("common.back")}
                      </Questionnaire.Previous>
                    </Show>
                    <Show
                      when={showsNext()}
                      fallback={
                        <Questionnaire.Skip variant="ghost" size="sm" class="question-prompt-pill">
                          {t("prompt.question.skip")}
                        </Questionnaire.Skip>
                      }
                    >
                      <Button
                        type="button"
                        size="sm"
                        class="question-prompt-pill"
                        disabled={locked()}
                        onClick={() => goOn(index())}
                      >
                        <Show
                          when={sending()}
                          fallback={
                            <>
                              {index() === total() - 1
                                ? (props.submitLabel ?? t("common.done"))
                                : t("prompt.question.next")}
                              {props.submitIcon?.()}
                            </>
                          }
                        >
                          <Spinner size="sm" />
                          <span dir={interfaceDirection()}>{t("common.sending")}</span>
                        </Show>
                      </Button>
                    </Show>
                  </span>
                </footer>
              </div>
            </div>
          </Questionnaire.Root>
        </Show>
      </BubbleContent>
    </Bubble>
  );
}

function scrollingAncestor(element: HTMLElement): HTMLElement | undefined {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return undefined;
}

const CHOICE_FOCUS_STEP: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

function moveChoiceFocus(event: KeyboardEvent, last: HTMLInputElement | undefined): boolean {
  const step = CHOICE_FOCUS_STEP[event.key];
  const target = event.target;
  if (!step || !(event.currentTarget instanceof HTMLElement)) return false;
  const choices = [
    ...event.currentTarget.querySelectorAll<HTMLInputElement>(".question-prompt-options input:not(:disabled)"),
  ];
  if (target !== event.currentTarget && !(target instanceof HTMLInputElement)) return false;
  const next =
    target instanceof HTMLInputElement
      ? [...choices, last?.disabled ? undefined : last][choices.indexOf(target) + step]
      : choices.at(step > 0 ? 0 : -1);
  event.preventDefault();
  next?.focus();
  return true;
}
