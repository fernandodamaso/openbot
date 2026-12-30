import { ProviderLogo } from "@openbot/brand";
import { prefersReducedMotion } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, createUniqueId, For } from "solid-js";
import {
  AUDIENCE_PROVIDERS,
  AUDIENCE_TEXT,
  type AudienceApproval,
  type AudiencePageContent,
} from "../../lib/audience-pages";
import { createLandingReveal } from "../landing/createLandingReveal";
import "./AudienceSteps.css";

const STEP_SHOWN_MS = 3_200;
const LAST_STEP = AUDIENCE_TEXT.steps.items.length - 1;

const KEY_TARGETS: Record<string, (step: number) => number> = {
  ArrowDown: (step) => (step === LAST_STEP ? 0 : step + 1),
  ArrowRight: (step) => (step === LAST_STEP ? 0 : step + 1),
  ArrowUp: (step) => (step === 0 ? LAST_STEP : step - 1),
  ArrowLeft: (step) => (step === 0 ? LAST_STEP : step - 1),
  Home: () => 0,
  End: () => LAST_STEP,
};

export function AudienceSteps(props: { page: AudiencePageContent }) {
  const id = createUniqueId();
  const text = AUDIENCE_TEXT.steps;
  const [active, setActive] = createSignal(0);
  let stage: HTMLDivElement | undefined;
  let tabs: HTMLDivElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chosen = false;
  const revealed = createLandingReveal(() => stage, { rootMargin: "0px 0px -35% 0px" });

  function play(step: number): void {
    timer = setTimeout(() => {
      setActive(step);
      if (step < LAST_STEP) play(step + 1);
    }, STEP_SHOWN_MS);
  }

  createEffect(revealed, (visible) => {
    if (visible && !chosen && !prefersReducedMotion()) play(1);
    return () => clearTimeout(timer);
  });

  function choose(step: number): void {
    chosen = true;
    clearTimeout(timer);
    setActive(step);
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = KEY_TARGETS[event.key];
    if (!target) return;
    event.preventDefault();
    const step = target(active());
    choose(step);
    tabs?.querySelectorAll<HTMLElement>("[role='tab']")[step]?.focus();
  }

  return (
    <section class="audience-section" aria-labelledby="audience-steps-title">
      <div class="audience-steps">
        <h2 id="audience-steps-title">{text.heading}</h2>
        <div
          ref={tabs}
          class="audience-steps-list"
          role="tablist"
          aria-orientation="vertical"
          aria-labelledby="audience-steps-title"
          onKeyDown={handleKeyDown}
        >
          <For each={text.items}>
            {(item, index) => (
              <button
                type="button"
                class="audience-step"
                role="tab"
                id={`${id}-tab-${index()}`}
                aria-controls={`${id}-panel-${index()}`}
                aria-selected={active() === index() ? "true" : "false"}
                tabindex={active() === index() ? 0 : -1}
                onClick={() => choose(index())}
              >
                <span class="audience-step-number">{index() + 1}</span>
                {item}
              </button>
            )}
          </For>
        </div>
        <div ref={stage} class="audience-steps-stage">
          <StepPanel id={id} step={0} scene="arrive" active={active()} />
          <StepPanel id={id} step={1} scene="connect" active={active()}>
            <PlansNote />
          </StepPanel>
          <StepPanel id={id} step={2} scene="describe" active={active()}>
            <PromptNote prompt={props.page.starterPrompt} />
          </StepPanel>
          <StepPanel id={id} step={3} scene="work" active={active()}>
            <WorkNote approval={props.page.approval} />
          </StepPanel>
        </div>
      </div>
    </section>
  );
}

function StepPanel(props: { id: string; step: number; scene: string; active: number; children?: JSX.Element }) {
  return (
    <div
      class="audience-step-panel"
      role="tabpanel"
      id={`${props.id}-panel-${props.step}`}
      aria-labelledby={`${props.id}-tab-${props.step}`}
      data-active={props.active === props.step ? "true" : "false"}
    >
      <div class="audience-step-scene" data-scene={props.scene}>
        <img
          src={`/audience/step-${props.scene}.webp`}
          alt=""
          width="1536"
          height="1024"
          loading="lazy"
          decoding="async"
        />
        {props.children}
      </div>
    </div>
  );
}

function PlansNote() {
  return (
    <ul class="audience-step-plans">
      <For each={AUDIENCE_PROVIDERS}>
        {(plan) => (
          <li>
            <ProviderLogo provider={plan.provider} class="audience-step-plan-logo" />
            {plan.name}
          </li>
        )}
      </For>
    </ul>
  );
}

function PromptNote(props: { prompt: string }) {
  return (
    <p class="audience-step-prompt">
      <For each={props.prompt.split(" ")}>
        {(word, index) => (
          <>
            <span style={{ "--audience-word": index() }}>{word}</span>{" "}
          </>
        )}
      </For>
    </p>
  );
}

function WorkNote(props: { approval: AudienceApproval }) {
  return (
    <div class="audience-step-result">
      <strong>{props.approval.subject}</strong>
      <p>{props.approval.draft}</p>
    </div>
  );
}
