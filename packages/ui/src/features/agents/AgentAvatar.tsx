import { BloubBot, type ExpressionId, POSES } from "@norbert_bodziony/bloub";
import { GlowBot } from "@norbert_bodziony/bloub/glow";
import { PlushBot, type PlushState, type PlushTransition } from "@norbert_bodziony/bloub/plush";
import { plushAvatarExpression } from "@openbot/brand/bloub-avatar";
import { type AvatarMood, avatarMoodPresentation, type ShapeSafeStateId } from "@openbot/brand/bloub-avatar-motion";
import { glowEyeScale } from "@openbot/brand/glow-picture";
import type { AvatarFrame, AvatarStateSlot } from "@openbot/contracts/avatar-images";
import type { AgentStepActivity, AvatarColor, AvatarHue } from "@openbot/contracts/ipc";
import { createEffect, createMemo, createSignal, onSettled, Show } from "solid-js";
import { useAmbientMotion } from "../../ambient-motion";
import { showAvatarHover } from "../../avatar-hover";
import {
  AVATAR_EXPRESSIONS,
  type AvatarMotion,
  type AvatarStyle,
  avatarStyleForSeed,
  bloubAvatarProfile,
  glowCharacterForSeed,
  type SupportedAvatarSilhouetteId,
} from "../../bloub-avatar";
import type { AgentProfile } from "../../data";
import { documentFocused } from "../../document-focus";
import { documentReducedMotion, documentStillFaces } from "../../document-rendering";
import { observeOnScreen } from "../../on-screen";
import { glowTransition } from "./glow-avatar";

const AVATAR_FPS = 60;
const BACKGROUND_AVATAR_FPS = 30;

const MOOD_STATE_SLOTS: Readonly<Partial<Record<AvatarMood, AvatarStateSlot>>> = {
  working: "working",
  connecting: "working",
  waiting: "waiting",
  failed: "failed",
  responded: "responded",
};

export function avatarStateSlotForMood(mood: AvatarMood): AvatarStateSlot | null {
  return MOOD_STATE_SLOTS[mood] ?? null;
}

interface PlushMood {
  state: PlushState;
  expression: ExpressionId | null;
  busy: boolean;
}

const PLUSH_MOODS: Readonly<Record<AvatarMood, PlushMood>> = {
  idle: { state: "idle", expression: null, busy: false },
  working: { state: "thinking", expression: "attentif", busy: true },
  connecting: { state: "thinking", expression: "attentif", busy: true },
  waiting: { state: "notify", expression: "curieux", busy: false },
  failed: { state: "failed", expression: null, busy: false },
  responded: { state: "idle", expression: "heureux", busy: false },
  asleep: { state: "asleep", expression: null, busy: false },
};

const WORKING_FACE_MIN_MS = 700;
const WORKING_FACE_MAX_MS = 3200;

const ACTIVITY_MOODS: Readonly<Record<AgentStepActivity, PlushMood>> = {
  searching: { state: "idle", expression: "curieux", busy: true },
  browsing: { state: "wide", expression: null, busy: true },
  reading: { state: "idle", expression: "attentif", busy: true },
  running: { state: "idle", expression: "excite", busy: true },
  editing: { state: "idle", expression: "fier", busy: true },
  delegating: { state: "wink", expression: null, busy: true },
  working: { state: "idle", expression: "attentif", busy: true },
  reviewing: PLUSH_MOODS.working,
};

const ACTIVITY_HOLD_MS = 1_400;

const PHOTO_BREATHE = "0.03";

const PLUSH_BODY_STYLE = { transform: "scale(1.15)" } as const;

const avatarSizeListeners = new WeakMap<Element, (size: number) => void>();
let avatarResizeObserver: ResizeObserver | undefined;

const unmeasuredAvatars = new Set<Element>();

function queueAvatarMeasure(element: Element) {
  if (unmeasuredAvatars.size === 0) queueMicrotask(measureAvatars);
  unmeasuredAvatars.add(element);
}

function measureAvatars() {
  const avatars = [...unmeasuredAvatars];
  unmeasuredAvatars.clear();
  const widths = avatars.map((element) =>
    element.clientWidth > 0 ? Number.parseFloat(getComputedStyle(element).width) : 0,
  );
  for (const [index, element] of avatars.entries()) {
    const width = widths[index] ?? 0;
    if (width > 0 || typeof ResizeObserver === "undefined") avatarSizeListeners.get(element)?.(width);
  }
}

function observeAvatarSize(element: Element, setSize: (size: number) => void) {
  avatarSizeListeners.set(element, setSize);
  queueAvatarMeasure(element);
  if (typeof ResizeObserver === "undefined") return () => avatarSizeListeners.delete(element);
  avatarResizeObserver ??= new ResizeObserver((entries) => {
    requestAnimationFrame(() => {
      for (const { target, contentRect } of entries) {
        if (contentRect.width > 0) avatarSizeListeners.get(target)?.(contentRect.width);
      }
    });
  });
  avatarResizeObserver.observe(element);
  return () => {
    avatarResizeObserver?.unobserve(element);
    avatarSizeListeners.delete(element);
  };
}

function frozenPose(state: PlushState): number {
  return POSES[state === "wink" || state === "wide" || state === "notify" ? state : "idle"];
}

const STATIC_MOTIONS: ReadonlySet<AvatarMotion> = new Set(["hover", "idle"]);

const HOVER_GROUP = "[data-avatar-hover], button, a, [role='button'], [role='link'], [role='menuitem']";

function watchAvatarHover(getElement: () => HTMLElement | undefined, enter: () => void, leave: () => void): void {
  createEffect(getElement, (element) => {
    const group = element?.closest<HTMLElement>(`${HOVER_GROUP}, [tabindex]`);
    const interactionTarget = group?.matches(HOVER_GROUP) ? group : element;
    const startFocusInteraction = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches(":focus-visible")) enter();
    };
    const stopFocusInteraction = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !interactionTarget?.contains(event.relatedTarget)) leave();
    };
    interactionTarget?.addEventListener("pointerenter", enter);
    interactionTarget?.addEventListener("pointerleave", leave);
    interactionTarget?.addEventListener("focusin", startFocusInteraction);
    interactionTarget?.addEventListener("focusout", stopFocusInteraction);
    return () => {
      interactionTarget?.removeEventListener("pointerenter", enter);
      interactionTarget?.removeEventListener("pointerleave", leave);
      interactionTarget?.removeEventListener("focusin", startFocusInteraction);
      interactionTarget?.removeEventListener("focusout", stopFocusInteraction);
    };
  });
}

interface AgentAvatarProps {
  agent?:
    | Pick<AgentProfile, "avatarSeed" | "avatarHue" | "avatarColor" | "avatarUrl" | "avatarStateUrls" | "avatarFrame">
    | undefined;
  frame?: AvatarFrame | null | undefined;
  seed?: string | undefined;
  hue?: AvatarHue | null;
  color?: AvatarColor | null | undefined;
  url?: string | null | undefined;
  stateUrls?: Partial<Record<AvatarStateSlot, string>> | null | undefined;
  unread?: boolean | undefined;
  motion?: AvatarMotion;
  avatarStyle?: AvatarStyle;
  mood?: AvatarMood;
  animationOffset?: number;
  shape?: SupportedAvatarSilhouetteId;
  expression?: ExpressionId;
  transition?: PlushTransition;
  followPointer?: boolean;
  workingFaces?: boolean;
  activity?: AgentStepActivity | null | undefined;
  eyeScale?: number;
  paused?: boolean;
  class?: string;
  style?: Record<string, string>;
}

export function AgentAvatar(props: AgentAvatarProps) {
  const seed = createMemo(() => props.seed ?? props.agent?.avatarSeed ?? "agent");
  const hue = createMemo(() => (props.hue !== undefined ? props.hue : (props.agent?.avatarHue ?? null)));
  const color = createMemo(() =>
    props.color !== undefined || props.hue !== undefined ? (props.color ?? null) : (props.agent?.avatarColor ?? null),
  );
  const motion = () => props.motion ?? "hover";
  const url = createMemo(() => (props.url !== undefined ? props.url : (props.agent?.avatarUrl ?? null)));
  const stateUrls = createMemo<Partial<Record<AvatarStateSlot, string>> | null>(() =>
    props.stateUrls !== undefined ? props.stateUrls : (props.agent?.avatarStateUrls ?? null),
  );
  const frame = (): AvatarFrame =>
    props.frame !== undefined ? (props.frame ?? "circle") : (props.agent?.avatarFrame ?? "circle");
  const mood = (): AvatarMood => props.mood ?? "idle";
  const stateSlot = createMemo<AvatarStateSlot | null>(
    () => avatarStateSlotForMood(mood()) ?? (props.unread ? "responded" : null),
  );
  const stateUrl = createMemo(() => {
    const slot = stateSlot();
    return slot ? (stateUrls()?.[slot] ?? null) : null;
  });
  const [failedUrls, setFailedUrls] = createSignal<ReadonlySet<string>>(new Set());
  const markFailed = (failed: string) => setFailedUrls((previous) => new Set(previous).add(failed));
  const [customElement, setCustomElement] = createSignal<HTMLSpanElement>();
  const [customHovered, setCustomHovered] = createSignal(false);
  watchAvatarHover(
    customElement,
    () => setCustomHovered(true),
    () => setCustomHovered(false),
  );
  createEffect(customElement, () => () => setCustomHovered(false));
  const hoverUrl = createMemo(() => {
    const active =
      mood() === "idle" &&
      showAvatarHover({
        hovered: customHovered(),
        reducedMotion: documentReducedMotion() || documentStillFaces(),
        hasStatusSlot: stateSlot() !== null,
      });
    return active ? (stateUrls()?.hover ?? null) : null;
  });
  const shownUrl = createMemo(() => {
    const failed = failedUrls();
    const hover = hoverUrl();
    if (hover && !failed.has(hover)) return hover;
    const state = stateUrl();
    if (state && !failed.has(state)) return state;
    const idle = url();
    if (idle && !failed.has(idle)) return idle;
    return null;
  });
  createEffect(
    () => stateUrls(),
    (urls) => {
      if (typeof Image !== "function") return;
      for (const value of Object.values(urls ?? {})) {
        if (value) new Image().src = value;
      }
    },
  );
  createEffect(
    () => [url(), stateUrl(), hoverUrl(), stateUrls()?.hover] as const,
    (active) => {
      setFailedUrls((previous) => {
        const next = new Set([...previous].filter((value) => active.some((entry) => entry === value)));
        return next.size === previous.size ? previous : next;
      });
    },
  );
  const className = () => `agent-avatar agent-avatar-motion-${motion()} ${props.class ?? ""}`;
  const [photoOnScreen, setPhotoOnScreen] = createSignal(true);
  createEffect(customElement, (element) => {
    if (!element) {
      setPhotoOnScreen(true);
      return;
    }
    return observeOnScreen(element, setPhotoOnScreen);
  });
  const ambientMotion = useAmbientMotion();
  const reducedMotion = () => documentReducedMotion() || documentStillFaces();
  const breathe = () =>
    PLUSH_MOODS[mood()].busy &&
    ambientMotion() &&
    photoOnScreen() &&
    !reducedMotion() &&
    props.paused !== true &&
    shownUrl() !== stateUrl()
      ? PHOTO_BREATHE
      : undefined;
  const photoStyle = (): Record<string, string> => {
    const amount = breathe();
    return amount ? { ...props.style, "--agent-avatar-breathe": amount } : { ...props.style };
  };
  return (
    <Show
      when={shownUrl()}
      fallback={
        <GeneratedAvatar
          seed={seed()}
          hue={hue()}
          color={color()}
          motion={motion()}
          avatarStyle={props.avatarStyle}
          mood={mood()}
          animationOffset={props.animationOffset}
          shape={props.shape}
          expression={props.expression}
          transition={props.transition ?? "pop"}
          followPointer={props.followPointer === true}
          workingFaces={props.workingFaces === true}
          activity={props.activity ?? null}
          eyeScale={props.eyeScale}
          paused={props.paused === true}
          class={className()}
          style={props.style}
        />
      }
    >
      <span
        ref={setCustomElement}
        class={`${className()} agent-avatar-custom`}
        style={photoStyle()}
        data-avatar="image"
        data-mood={mood()}
        data-hover={hoverUrl() && shownUrl() === hoverUrl() ? "true" : undefined}
        data-frame={frame() === "square" ? "square" : undefined}
        data-breathe={breathe()}
        aria-hidden="true"
      >
        <AvatarImage url={shownUrl()} onFailed={markFailed} />
      </span>
    </Show>
  );
}

function AvatarImage(props: { url: string | null; onFailed: (url: string) => void }) {
  return <img src={props.url ?? ""} alt="" draggable={false} onError={() => props.onFailed(props.url ?? "")} />;
}

function GeneratedAvatar(props: {
  seed: string;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  motion: AvatarMotion;
  avatarStyle: AvatarStyle | undefined;
  mood: AvatarMood;
  animationOffset?: number | undefined;
  shape?: SupportedAvatarSilhouetteId | undefined;
  expression?: ExpressionId | undefined;
  transition: PlushTransition;
  followPointer: boolean;
  workingFaces: boolean;
  activity: AgentStepActivity | null;
  eyeScale?: number | undefined;
  paused: boolean;
  class: string;
  style?: Record<string, string> | undefined;
}) {
  let element: HTMLSpanElement | undefined;
  const [size, setSize] = createSignal<number>();
  const [interacting, setInteracting] = createSignal(false);
  const [onScreen, setOnScreen] = createSignal(true);
  const reducedMotion = () => documentReducedMotion() || documentStillFaces();
  const ambientMotion = useAmbientMotion();
  const cyclesFaces = () => props.workingFaces && props.mood === "working";
  const [workingFace, setWorkingFace] = createSignal<ExpressionId>(nextWorkingFace(null));
  const requestedActivity = () =>
    props.mood === "working" && !props.workingFaces && !reducedMotion() ? props.activity : null;
  const shownActivity = createHeldActivity(requestedActivity, ACTIVITY_HOLD_MS);
  const activityMood = () => {
    const activity = shownActivity();
    return activity ? ACTIVITY_MOODS[activity] : null;
  };
  const plushMood = createMemo((): PlushMood => {
    if (cyclesFaces()) return { state: "idle", expression: reducedMotion() ? "attentif" : workingFace(), busy: true };
    return activityMood() ?? PLUSH_MOODS[props.mood];
  });
  const profile = createMemo(() => bloubAvatarProfile(props.seed, props.hue, props.color));
  const restingExpression = () => props.expression ?? profile().expression;
  const plushReady = () => props.eyeScale !== undefined || size() !== undefined;
  const plushExpression = (id: ExpressionId) =>
    plushAvatarExpression(id, props.eyeScale === undefined ? size() : undefined);
  const appearance = createMemo(
    () => ({
      shape: props.shape ?? profile().shape,
      color: profile().color,
      expression: plushMood().expression ?? restingExpression(),
      state: plushMood().state,
    }),
    { equals: sameAppearance },
  );
  const style = createMemo(() => props.avatarStyle ?? avatarStyleForSeed(props.seed));
  const flat = () => style() === "flat";
  const glowCharacter = createMemo(() => glowCharacterForSeed(props.seed));
  const glowColor = (color: string) => (props.color !== null || props.hue !== null ? { color } : {});
  const flatAppearance = createMemo(
    () => {
      const presentation = avatarMoodPresentation(props.mood);
      const stepMood = activityMood();
      const working = cyclesFaces() ? plushMood().expression : (stepMood?.expression ?? null);
      const motionState = stepMood?.state === "wide" || stepMood?.state === "wink" ? stepMood.state : null;
      const state: ShapeSafeStateId = motionState ?? presentation.state;
      return {
        shape: props.shape ?? profile().shape,
        color: profile().color,
        expression: working ?? presentation.expression ?? restingExpression(),
        state,
      };
    },
    { equals: sameAppearance },
  );
  const flatBreathe = () => {
    const amount =
      flat() && ambientMotion() && onScreen() && !reducedMotion() && !props.paused
        ? avatarMoodPresentation(props.mood).breathe
        : 0;
    return amount > 0 ? String(amount) : undefined;
  };
  const spanStyle = () => {
    const amount = flatBreathe();
    return amount ? { ...props.style, "--agent-avatar-breathe": amount } : props.style;
  };
  const animated = () =>
    !props.paused &&
    !reducedMotion() &&
    ((props.followPointer && documentFocused() && ambientMotion() && onScreen()) ||
      (plushMood().busy && ambientMotion() && onScreen()) ||
      (!STATIC_MOTIONS.has(props.motion) && documentFocused() && ambientMotion() && onScreen()) ||
      interacting());
  const frameRate = () =>
    interacting() || props.followPointer || !STATIC_MOTIONS.has(props.motion) ? AVATAR_FPS : BACKGROUND_AVATAR_FPS;
  const follow = () => props.followPointer && animated();

  createEffect(
    () => cyclesFaces() && !reducedMotion() && ambientMotion() && onScreen(),
    (cycling) => {
      if (!cycling) return;
      let timer = 0;
      const schedule = () => {
        timer = window.setTimeout(
          () => {
            setWorkingFace((current) => nextWorkingFace(current));
            schedule();
          },
          WORKING_FACE_MIN_MS + Math.random() * (WORKING_FACE_MAX_MS - WORKING_FACE_MIN_MS),
        );
      };
      schedule();
      return () => window.clearTimeout(timer);
    },
  );

  const startInteraction = () => setInteracting(true);
  const stopInteraction = () => setInteracting(false);
  watchAvatarHover(() => element, startInteraction, stopInteraction);

  onSettled(() => {
    const stopObservingVisibility = element ? observeOnScreen(element, setOnScreen) : undefined;
    const stopObservingSize = element ? observeAvatarSize(element, setSize) : undefined;

    return () => {
      stopObservingVisibility?.();
      stopObservingSize?.();
    };
  });

  const [dotsHost, setDotsHost] = createSignal<HTMLElement>();
  const hasThought = createMemo((before?: boolean) => before === true || appearance().state === "thinking");
  const avatar = () => (
    <>
      <PlushBot
        size={100}
        shape={appearance().shape}
        color={appearance().color}
        expression={plushExpression(appearance().expression)}
        state={appearance().state}
        transition={props.transition}
        paused={!animated()}
        fps={frameRate()}
        autoPause
        initialPhase={props.animationOffset ?? avatarAnimationPhase(props.seed)}
        follow={follow()}
        eyeScale={props.eyeScale ?? 1}
        ariaLabel=""
        class="bloub-avatar-svg"
        style={PLUSH_BODY_STYLE}
        dotsHost={dotsHost()}
      />
      <Show when={hasThought()}>
        <span ref={setDotsHost} class="agent-avatar-dots" style={PLUSH_BODY_STYLE} />
      </Show>
    </>
  );

  const glowAvatar = () => (
    <Show
      when={!reducedMotion()}
      fallback={
        <Show when={appearance()} keyed>
          {(frozen) => (
            <GlowBot
              size={100}
              character={glowCharacter()}
              {...glowColor(frozen.color)}
              expression={frozen.expression}
              state={frozen.state}
              frozenAt={frozenPose(frozen.state)}
              eyeScale={props.eyeScale ?? glowEyeScale(size())}
              ariaLabel=""
              class="bloub-avatar-svg"
              glowFit
            />
          )}
        </Show>
      }
    >
      <GlowBot
        size={100}
        character={glowCharacter()}
        {...glowColor(appearance().color)}
        expression={appearance().expression}
        state={appearance().state}
        transition={glowTransition(props.transition)}
        paused={!animated()}
        fps={frameRate()}
        autoPause
        initialPhase={props.animationOffset ?? avatarAnimationPhase(props.seed)}
        follow={follow()}
        eyeScale={props.eyeScale ?? glowEyeScale(size())}
        motion={false}
        ariaLabel=""
        class="bloub-avatar-svg"
        glowFit
        dotsHost={dotsHost()}
      />
      <Show when={hasThought()}>
        <span ref={setDotsHost} class="agent-avatar-dots" />
      </Show>
    </Show>
  );

  const flatAvatar = () => (
    <BloubBot
      size={100}
      shape={flatAppearance().shape}
      color={flatAppearance().color}
      expression={flatAppearance().expression}
      state={flatAppearance().state}
      paused={!animated()}
      fps={frameRate()}
      autoPause
      initialPhase={props.animationOffset ?? avatarAnimationPhase(props.seed)}
      follow={follow()}
      ariaLabel=""
      class="bloub-avatar-svg"
    />
  );

  const plushAvatar = () => (
    <Show
      when={!reducedMotion()}
      fallback={
        <Show when={appearance()} keyed>
          {(frozen) => (
            <PlushBot
              size={100}
              shape={frozen.shape}
              color={frozen.color}
              expression={plushExpression(frozen.expression)}
              state={frozen.state}
              frozenAt={frozenPose(frozen.state)}
              eyeScale={props.eyeScale ?? 1}
              ariaLabel=""
              class="bloub-avatar-svg"
              style={PLUSH_BODY_STYLE}
            />
          )}
        </Show>
      }
    >
      {avatar()}
    </Show>
  );

  return (
    <span
      ref={element}
      class={`${props.class} agent-avatar-bloub`}
      style={spanStyle()}
      data-avatar="generated"
      data-mood={props.mood}
      data-breathe={flatBreathe()}
      aria-hidden="true"
    >
      <Show
        when={flat()}
        fallback={
          <Show when={plushReady()}>
            <Show when={style() === "glow"} fallback={plushAvatar()}>
              {glowAvatar()}
            </Show>
          </Show>
        }
      >
        <Show
          when={!reducedMotion()}
          fallback={
            <Show when={flatAppearance()} keyed>
              {(frozen) => (
                <BloubBot
                  size={100}
                  shape={frozen.shape}
                  color={frozen.color}
                  expression={frozen.expression}
                  state={frozen.state}
                  frozenAt={POSES[frozen.state]}
                  ariaLabel=""
                  class="bloub-avatar-svg"
                />
              )}
            </Show>
          }
        >
          {flatAvatar()}
        </Show>
      </Show>
    </span>
  );
}

function nextWorkingFace(current: ExpressionId | null): ExpressionId {
  const choices = AVATAR_EXPRESSIONS.filter((face) => face !== current);
  return choices[Math.floor(Math.random() * choices.length)] ?? "attentif";
}

function createHeldActivity(value: () => AgentStepActivity | null, holdMs: number): () => AgentStepActivity | null {
  const [shown, setShown] = createSignal<AgentStepActivity | null>(null);
  let shownAt = 0;
  createEffect(value, (next) => {
    const wait = shownAt + holdMs - Date.now();
    const show = () => {
      shownAt = Date.now();
      setShown(next);
    };
    if (wait <= 0) {
      show();
      return;
    }
    const timer = window.setTimeout(show, wait);
    return () => window.clearTimeout(timer);
  });
  return shown;
}

function sameAppearance<T extends object>(a: T, b: T): boolean {
  for (const key in a) if (a[key] !== b[key]) return false;
  return true;
}

function avatarAnimationPhase(seed: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) / 0x100000000) * 1.4;
}
