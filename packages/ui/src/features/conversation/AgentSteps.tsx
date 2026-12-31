import { countConversationMemoryChanges } from "@openbot/contracts/ipc";
import { markdownPreviewText } from "@openbot/contracts/markdown-preview-text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { Badge } from "../../badge";
import { Button } from "../../button";
import type { AgentStep, AgentStepsFacts, TraceSpan } from "../../data";
import { Brain, ChevronRight, Puzzle, Sparkles } from "../../icons";
import { type TextValue, useText } from "../../text";
import { prefersReducedMotion } from "../../utils";
import { ActivityShine } from "./ActivityShine";
import { useTurnDuration } from "./RunGroup";
import { type TraceKeyboard, TraceWaterfallDialog } from "./TraceWaterfall";

const STEPS_MAX_HEIGHT = 220;

const MEMORY_ACTION_LABEL = {
  saved: "chat.steps.saved",
  updated: "chat.steps.updated",
  forgotten: "chat.steps.forgotten",
  notChanged: "chat.steps.notChanged",
} as const;

export function AgentStepList(props: {
  steps: readonly AgentStep[];
  live: boolean;
  id?: string | undefined;
  focus?: { id: string } | null | undefined;
}) {
  const { t } = useText();
  const [contentHeight, setContentHeight] = createSignal(0);
  let content: HTMLOListElement | undefined;
  onSettled(() => {
    const element = content;
    if (!element) return;
    const observer = new ResizeObserver(() => setContentHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  });
  const capped = () => contentHeight() > STEPS_MAX_HEIGHT;
  const scrolls = () => !props.live && capped();
  const offset = () => (props.live && capped() ? STEPS_MAX_HEIGHT - contentHeight() : 0);
  return (
    <section
      id={props.id}
      class="agent-steps-viewport"
      aria-label={t("chat.steps.list")}
      data-capped={capped() ? "" : undefined}
      data-live={props.live ? "" : undefined}
      data-scrolls={scrolls() ? "" : undefined}
      tabindex={scrolls() ? 0 : undefined}
    >
      <ol ref={content} class="agent-steps-list" style={{ transform: `translateY(${offset()}px)` }}>
        <For each={props.steps} keyed={(step) => step.id}>
          {(step, index) => (
            <li
              class="agent-step"
              data-kind={step().kind}
              data-step-id={step().id}
              data-focused={props.focus?.id === step().id ? "" : undefined}
            >
              <StepIcon kind={step().kind} />
              <StepBody step={step()} newest={props.live && index() === props.steps.length - 1} />
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}

function StepBody(props: { step: AgentStep; newest: boolean }) {
  const text = useText();
  const failure = () => (props.step.kind === "progress" && props.step.error ? props.step : undefined);
  return (
    <Show when={failure()} fallback={stepBody(props.step, props.newest, text)}>
      {(step) => <FailedStep text={text.sourceText(step().text)} error={step().error} newest={props.newest} />}
    </Show>
  );
}

function stepBody(step: AgentStep, newest: boolean, text: TextValue): JSX.Element {
  if (step.kind === "memory") {
    const change = step.change;
    return (
      <span class="agent-step-memory" data-action={change.action}>
        <span class="agent-step-memory-action">{text.t(MEMORY_ACTION_LABEL[change.action])}</span>
        <Show when={change.previousText}>
          {(previous) => (
            <s class="agent-step-memory-previous" dir="auto">
              {previous()}
            </s>
          )}
        </Show>
        {change.action === "forgotten" ? <s dir="auto">{change.text}</s> : <span dir="auto">{change.text}</span>}
      </span>
    );
  }
  if (step.kind === "thinking") {
    return (
      <span class="agent-step-text" dir="auto">
        {markdownPreviewText(step.text)}
      </span>
    );
  }
  const label = text.sourceText(step.text);
  return (
    <span class={["agent-step-text", { "agent-activity-label": newest }]}>
      {label}
      {newest && <ActivityShine text={label} />}
    </span>
  );
}

function FailedStep(props: { text: string; error: string | undefined; newest: boolean }) {
  const { t, sourceText } = useText();
  const outputId = createUniqueId();
  const [open, setOpen] = createSignal(false);
  const expanded = () => (open() ? "true" : "false");
  const controls = () => (open() ? outputId : undefined);
  const label = () => t(open() ? "chat.steps.hideError" : "chat.steps.showError");
  return (
    <div class="agent-step-failed">
      <span class={["agent-step-text", { "agent-activity-label": props.newest }]}>
        {props.text}
        <Show when={props.newest}>
          <ActivityShine text={props.text} />
        </Show>
      </span>
      <Button
        type="button"
        variant="ghost"
        class="agent-step-error-toggle"
        aria-expanded={expanded()}
        aria-controls={controls()}
        onClick={() => setOpen(!open())}
      >
        <ChevronRight class="agent-steps-chevron" aria-hidden="true" />
        {label()}
      </Button>
      <Show when={open()}>
        <pre id={outputId} class="agent-step-error" dir="auto">
          {sourceText(props.error ?? "")}
        </pre>
      </Show>
    </div>
  );
}

function StepIcon(props: { kind: AgentStep["kind"] }) {
  return (
    <>
      {props.kind === "thinking" ? (
        <Sparkles class="agent-step-icon" aria-hidden="true" />
      ) : props.kind === "progress" ? (
        <Puzzle class="agent-step-icon" aria-hidden="true" />
      ) : (
        <Brain class="agent-step-icon" aria-hidden="true" />
      )}
    </>
  );
}

function isThinkingOnly(steps: readonly AgentStep[]): boolean {
  return steps.length > 0 && steps.every((step) => step.kind === "thinking");
}

function stepsSummary(steps: readonly AgentStep[], text: TextValue): string {
  if (isThinkingOnly(steps)) return text.t("chat.trace.step.thinking");
  const work = steps.filter((step) => step.kind === "thinking" || step.kind === "progress").length;
  const changes = steps.flatMap((step) => (step.kind === "memory" ? [step.change] : []));
  const counts = countConversationMemoryChanges(changes);
  const memory = text.format.list(
    [
      counts.saved ? text.t("chat.steps.memorySaved", { count: counts.saved }) : null,
      counts.updated ? text.t("chat.steps.memoryUpdated", { count: counts.updated }) : null,
      counts.forgotten ? text.t("chat.steps.memoryForgotten", { count: counts.forgotten }) : null,
      counts.notChanged ? text.t("chat.steps.memoryNotChanged", { count: counts.notChanged }) : null,
    ].filter((part): part is string => part !== null),
  );
  const fallback = steps.find((step) => step.kind === "memory-summary");
  return [
    work > 0 ? text.t("chat.steps.count", { count: work }) : null,
    changes.length > 0 ? text.t("chat.steps.memory", { changes: memory }) : null,
    fallback?.kind === "memory-summary" ? text.sourceText(fallback.text) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

export interface AgentStepsTrace {
  spans: () => readonly TraceSpan[];
  keyboard: TraceKeyboard;
  canSelectSpan?: (id: string) => boolean;
  onSelectSpan?: (id: string) => void;
}

export interface AgentStepsControl {
  open: () => boolean;
  setOpen: (open: boolean) => void;
  openedByReader: () => boolean;
  traceUsed: () => boolean;
  traceOpenedAt: () => number | null;
  openTrace: () => void;
  closeTrace: () => void;
}

export function createAgentStepsControl(defaultOpen: () => boolean): AgentStepsControl {
  const [choice, setChoice] = createSignal<boolean>();
  const [traceOpenedAt, setTraceOpenedAt] = createSignal<number | null>(null);
  const [traceUsed, setTraceUsed] = createSignal(false);
  return {
    open: () => choice() ?? defaultOpen(),
    setOpen: (open) => setChoice(open),
    openedByReader: () => choice() === true,
    traceUsed,
    traceOpenedAt,
    openTrace: () => {
      setTraceUsed(true);
      setTraceOpenedAt(Date.now());
    },
    closeTrace: () => setTraceOpenedAt(null),
  };
}

async function openingSettled(panel: HTMLElement): Promise<void> {
  await Promise.allSettled(panel.getAnimations().map(({ finished }) => finished));
}

function centerStep(panel: HTMLElement, id: string): void {
  const step = panel.querySelector(`[data-step-id="${CSS.escape(id)}"]`);
  const viewport = step?.closest(".agent-steps-viewport");
  if (!step || !viewport) return;
  const { top, height } = step.getBoundingClientRect();
  const offset = top - viewport.getBoundingClientRect().top - (viewport.clientHeight - height) / 2;
  viewport.scrollBy({ top: offset, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

function AgentStepsTotal(props: { steps: readonly AgentStep[]; durationMs: number }) {
  const text = useText();
  const turnTime = useTurnDuration();
  return (
    <div class="agent-steps-total">
      <span class="agent-steps-duration">
        {text.t("chat.trace.duration")} {turnTime(props.durationMs)}
      </span>
      <span aria-hidden="true">·</span>
      <span class="agent-steps-summary">{stepsSummary(props.steps, text)}</span>
    </div>
  );
}

export function MessageAgentSteps(props: {
  steps: readonly AgentStep[];
  control: AgentStepsControl;
  list: boolean;
  onReveal?: ((steps: HTMLElement) => void) | undefined;
  trace?: AgentStepsTrace | undefined;
  facts?: AgentStepsFacts | undefined;
  panelId?: string | undefined;
}) {
  const [focus, setFocus] = createSignal<{ id: string } | null>(null);
  let panel: HTMLDivElement | undefined;
  const finishedFacts = () => (props.facts?.closesTurn ? props.facts : undefined);
  const openedByReader = createMemo(() => props.list && props.control.openedByReader());
  createEffect(
    () => ({ opened: openedByReader(), focus: focus() }),
    ({ opened, focus }) => {
      const shown = panel;
      if (!opened || !shown) return;
      void openingSettled(shown).then(() => {
        if (!shown.isConnected) return;
        props.onReveal?.(shown);
        if (focus) centerStep(shown, focus.id);
      });
    },
  );
  const isStep = (id: string) => props.steps.some((step) => step.id === id);
  const canSelectSpan = (id: string) => (props.list && isStep(id)) || (props.trace?.canSelectSpan?.(id) ?? false);
  const selectSpan = (id: string) => {
    props.control.closeTrace();
    if (!isStep(id)) {
      props.trace?.onSelectSpan?.(id);
      return;
    }
    props.control.setOpen(true);
    setFocus({ id });
  };
  createEffect(
    () => props.control.open(),
    (open) => {
      if (!open) setFocus(null);
    },
  );
  return (
    <>
      <Show when={props.control.traceUsed() && props.trace}>
        {(trace) => {
          const spans = createMemo(() => trace().spans());
          return (
            <TraceWaterfallDialog
              open={props.control.traceOpenedAt() !== null}
              onOpenChange={(next) => {
                if (!next) props.control.closeTrace();
              }}
              spans={spans()}
              now={props.control.traceOpenedAt() ?? 0}
              keyboard={trace().keyboard}
              canSelectSpan={canSelectSpan}
              onSelectSpan={selectSpan}
            />
          );
        }}
      </Show>
      <Show when={props.list && props.control.open()}>
        <div class="agent-steps-panel" ref={panel}>
          <Show when={finishedFacts()}>
            {(facts) => <AgentStepsTotal steps={props.steps} durationMs={facts().durationMs} />}
          </Show>
          <AgentStepList id={props.panelId} steps={props.steps} live={false} focus={focus()} />
        </div>
      </Show>
    </>
  );
}

export function AgentStepsDisclosure(props: {
  steps: readonly AgentStep[];
  defaultOpen: boolean;
  onReveal?: ((steps: HTMLElement) => void) | undefined;
  trace?: AgentStepsTrace | undefined;
  facts?: AgentStepsFacts | undefined;
}) {
  const text = useText();
  const turnTime = useTurnDuration();
  const panelId = createUniqueId();
  const control = createAgentStepsControl(() => props.defaultOpen);
  let disclosure: HTMLDivElement | undefined;
  const reveal = () => {
    if (disclosure) props.onReveal?.(disclosure);
  };
  return (
    <div ref={disclosure} class="agent-steps" data-open={control.open() ? "" : undefined}>
      <div class="agent-steps-bar">
        <Button
          type="button"
          variant="ghost"
          class="agent-steps-header"
          aria-expanded={control.open() ? "true" : "false"}
          aria-controls={control.open() ? panelId : undefined}
          onClick={() => control.setOpen(!control.open())}
        >
          <Show when={isThinkingOnly(props.steps)}>
            <Sparkles class="agent-step-icon" aria-hidden="true" />
          </Show>
          <span class="agent-steps-summary">{stepsSummary(props.steps, text)}</span>
          <Show when={props.facts}>
            {(facts) => (
              <>
                <Show when={facts().failed > 0}>
                  <Badge class="agent-steps-failed">{text.t("chat.steps.failed", { count: facts().failed })}</Badge>
                </Show>
                <span class="agent-steps-duration">{turnTime(facts().durationMs)}</span>
              </>
            )}
          </Show>
          <ChevronRight class="agent-steps-chevron" aria-hidden="true" />
        </Button>
        <Show when={props.trace}>
          <Button
            type="button"
            variant="ghost"
            class="agent-steps-trace"
            aria-haspopup="dialog"
            onClick={control.openTrace}
          >
            {text.t("chat.trace.title")}
          </Button>
        </Show>
      </div>
      <MessageAgentSteps
        steps={props.steps}
        control={control}
        list
        onReveal={reveal}
        trace={props.trace}
        panelId={panelId}
      />
    </div>
  );
}
