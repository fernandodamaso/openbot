import type { AppTextKey } from "@openbot/i18n";
import { AudioLines, Button, Hand, LabelTooltip, LabelTooltipTrigger, Mic, MicOff, SlidingTabs, X } from "@openbot/ui";
import type { AgentProfile } from "@openbot/ui/data";
import { AgentAvatar } from "@openbot/ui/features/agents/AgentAvatar";
import { StopIcon } from "@openbot/ui/features/conversation/ConversationIcons";
import { VoiceWaveform } from "@openbot/ui/features/conversation/VoiceRecordingMorph";
import {
  createMotion,
  GooFilter,
  LIQUID_CLOSE,
  LIQUID_OPEN,
  LIQUID_PAD,
  placeLiquid,
  placeNeck,
  SLIDE_END,
  SNAPPY,
  SOFT,
  stagedCurve,
} from "@openbot/ui/liquid";
import { useText } from "@openbot/ui/text";
import { clamp, mix } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { createEffect, createUniqueId, For, onSettled, Show, untrack } from "solid-js";
import { TalkKeyCaps } from "./TalkKeyCaps";
import {
  completesTalkKey,
  isTalkKeyPart,
  type TalkKeyBinding,
  talkKeyAria,
  talkKeyPresses,
  talkKeyTypes,
} from "./talk-key";

export type VoicePhase = "starting" | "listening" | "thinking" | "speaking" | "offline" | "ended";

const TALK_OPTIONS = [
  { value: "open", label: "conversation.voice.talkMode.open", Icon: AudioLines },
  { value: "push", label: "conversation.voice.talkMode.push", Icon: Hand },
] as const;

export type VoiceTalkMode = (typeof TALK_OPTIONS)[number]["value"];

interface TalkModeControl {
  talkMode: VoiceTalkMode;
  onTalkModeChange(mode: VoiceTalkMode): void;
}

interface TalkInput {
  talkKey: TalkKeyBinding;
  talking: boolean;
  onTalkStart(): void;
  onTalkEnd(): void;
}

export function TalkModePicker(props: TalkModeControl) {
  const { t } = useText();
  function select(value: string) {
    const option = TALK_OPTIONS.find((entry) => entry.value === value);
    if (option) props.onTalkModeChange(option.value);
  }
  return (
    <SlidingTabs.Root onChange={select} value={props.talkMode}>
      <SlidingTabs.List aria-label={t("conversation.voice.talkMode")} class="voice-pill-modes">
        <For each={TALK_OPTIONS}>
          {(entry) => (
            <LabelTooltip content={t(entry.label)} class="voice-pill-tooltip">
              <LabelTooltipTrigger as="div" class="voice-pill-mode-hint">
                <SlidingTabs.Trigger aria-label={t(entry.label)} class="voice-pill-mode" value={entry.value}>
                  <entry.Icon aria-hidden="true" />
                </SlidingTabs.Trigger>
              </LabelTooltipTrigger>
            </LabelTooltip>
          )}
        </For>
      </SlidingTabs.List>
    </SlidingTabs.Root>
  );
}

function typingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.matches("input, textarea, select");
}

export function bindTalkKey(
  props: Pick<TalkInput, "talkKey" | "onTalkStart" | "onTalkEnd"> & {
    onTalkCancel(): void;
    onTalkBlur?(): void;
    onTalkLost?: (() => void) | undefined;
  },
  enabled: () => boolean,
  pad: () => HTMLElement | undefined | null,
) {
  let holding: TalkKeyBinding["key"] | undefined;
  const keyTalks = (event: KeyboardEvent) => {
    if (!enabled()) return false;
    const key = props.talkKey.key;
    if (!completesTalkKey(event, key)) return false;
    const target = event.target;
    if (talkKeyTypes(key) && typingTarget(target)) return false;
    if (!talkKeyPresses(key) || !(target instanceof Element)) return true;
    return !target.closest("button, a") || pad()?.contains(target) === true;
  };
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  window.addEventListener(
    "keydown",
    (event) => {
      if (holding) {
        if (isTalkKeyPart(event.code, holding)) {
          if (holding.code !== null) event.preventDefault();
          return;
        }
        holding = undefined;
        props.onTalkCancel();
        return;
      }
      if (event.repeat || !keyTalks(event)) return;
      holding = props.talkKey.key;
      if (holding.code !== null) event.preventDefault();
      props.onTalkStart();
    },
    options,
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (!holding || !isTalkKeyPart(event.code, holding)) return;
      if (holding.code !== null) event.preventDefault();
      holding = undefined;
      props.onTalkEnd();
    },
    options,
  );
  const blur = () => {
    if (!holding) return (props.onTalkBlur ?? props.onTalkLost ?? props.onTalkEnd)();
    holding = undefined;
    (props.onTalkLost ?? props.onTalkCancel)();
  };
  window.addEventListener("blur", blur, options);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "hidden") blur();
    },
    options,
  );
  return () => {
    listeners.abort();
    if (!holding) {
      (props.onTalkBlur ?? props.onTalkEnd)();
      return;
    }
    holding = undefined;
    const cancel = props.onTalkCancel;
    const callCanKeepWords = props.onTalkLost !== undefined;
    if (callCanKeepWords) queueMicrotask(cancel);
    else cancel();
  };
}

const PHASE_LABELS: Record<VoicePhase, AppTextKey> = {
  starting: "conversation.voice.phase.starting",
  listening: "conversation.voice.phase.listening",
  thinking: "conversation.voice.phase.thinking",
  speaking: "conversation.voice.phase.speaking",
  offline: "conversation.voice.phase.offline",
  ended: "conversation.voice.phase.ended",
};

const PILL_LEVELS = 12;
const FRAME_GAP = 2;

export interface VoiceErrorLink {
  text: string;
  onOpen: (trigger: HTMLElement) => void;
}

interface VoiceErrorLinkPart extends VoiceErrorLink {
  punctuation: string;
}

function errorParts(error: string, links: readonly VoiceErrorLink[]): readonly (string | VoiceErrorLinkPart)[] {
  return links.reduce<readonly (string | VoiceErrorLinkPart)[]>(
    (parts, link) =>
      parts.flatMap((part) => {
        const start = typeof part === "string" ? part.indexOf(link.text) : -1;
        if (typeof part !== "string" || start < 0) return [part];
        const rest = part.slice(start + link.text.length);
        const punctuation = /^\p{P}*/u.exec(rest)?.[0] ?? "";
        return [part.slice(0, start), { ...link, punctuation }, rest.slice(punctuation.length)];
      }),
    [error],
  );
}

export interface VoicePillProps extends TalkModeControl, TalkInput {
  agent: AgentProfile;
  phase: VoicePhase;
  muted: boolean;
  levels: readonly number[];
  error: string | null;
  errorLinks?: readonly VoiceErrorLink[] | undefined;
  onOpenVoiceSettings?: (() => void) | undefined;
  downloadProgress?: number | null | undefined;
  onToggleMute: () => void;
  onTalkCancel: () => void;
  onTalkLost?: (() => void) | undefined;
  onInterrupt: () => void;
  onEnd: () => void;
  speed?: number | undefined;
  onCycleSpeed?: (() => void) | undefined;
  watchFnKey?: ((onChange: (down: boolean) => void) => () => void) | undefined;
  open?: boolean | undefined;
  onClosed?: (() => void) | undefined;
}

export function VoicePill(props: VoicePillProps) {
  const { t, format } = useText();
  const speed = () => format.number(props.speed ?? 1);
  const openMic = () => props.talkMode === "open";
  const visible = () => props.open !== false;
  const downloadProgress = () => (props.phase === "starting" ? (props.downloadProgress ?? null) : null);
  const downloading = () => downloadProgress() !== null;
  const unavailable = () => props.phase === "offline" || props.phase === "starting";
  const mutedInOpenMode = () => openMic() && props.muted;
  const resting = () => unavailable() || mutedInOpenMode() || props.phase === "ended";
  const mood = (): "waiting" | "working" => (resting() ? "waiting" : "working");
  function status() {
    if (props.phase === "listening") {
      if (mutedInOpenMode()) return t("conversation.voice.phase.muted");
      if (!openMic() && !props.talking) return t("conversation.voice.talkMode.push");
    }
    return t(PHASE_LABELS[props.phase]);
  }
  function waveform(mode: VoiceTalkMode) {
    if (props.talkMode !== mode) return null;
    const micOpen = props.phase === "listening" || (mode === "open" && props.phase === "thinking");
    const hearing = !props.muted && micOpen;
    if (!hearing && props.phase !== "speaking") return null;
    return props.levels.slice(-PILL_LEVELS);
  }
  const openLevels = () => waveform("open") ?? [];
  const filterId = `voice-pill-goo-${createUniqueId()}`;
  const downloadLabelId = `voice-pill-download-${createUniqueId()}`;
  let dock!: HTMLDivElement;
  let body!: HTMLDivElement;
  let neck!: HTMLDivElement;
  let shape!: HTMLDivElement;
  let face!: HTMLElement;
  let talkPad: HTMLButtonElement | null = null;
  function bindPad(button: HTMLButtonElement) {
    talkPad = button;
  }
  let slot!: HTMLDivElement;
  let wave!: HTMLDivElement;
  let padFace!: HTMLSpanElement;
  let waveWidth = 0;
  let padWidth = 0;
  let shownTalk = Number.NaN;
  let ready = false;
  let depth = 0;
  let gap = 0;

  const motion = createMotion(() => render());
  const open = motion.spring(0, LIQUID_OPEN);
  const closing = motion.spring(0, SOFT);
  const length = motion.spring(0, SNAPPY);
  const talk = motion.spring(untrack(openMic) ? 0 : 1, SNAPPY);

  function measure() {
    depth = face.offsetHeight;
    gap = face.offsetTop;
    return face.offsetWidth;
  }

  function applyTalk() {
    shownTalk = talk.value;
    slot.style.width = `${Math.max(0, mix(waveWidth, padWidth, talk.value))}px`;
    face.style.setProperty("--voice-pill-push", `${talk.value}`);
  }

  function measureTalk() {
    waveWidth = wave.offsetWidth;
    padWidth = padFace.offsetWidth;
    applyTalk();
  }

  function render() {
    if (talk.value !== shownTalk) {
      applyTalk();
      length.jump(measure());
    }
    const progress = Math.max(0, open.value);
    const mode = clamp(closing.value, 0, 1);
    const center = dock.clientWidth / 2;
    const top = stagedCurve(progress, -depth, 0, gap);
    const middle = mix(Math.min(length.value, depth * 1.6), depth, mode);
    const width = Math.max(0, stagedCurve(progress, depth * 0.5, middle, length.value));
    const round = `${Math.min(width, depth) / 2}px`;
    const left = center - width / 2;
    placeLiquid(body, left, LIQUID_PAD + top, width, depth, round);
    placeLiquid(shape, left, top, width, depth, round);
    const away = clamp((progress - SLIDE_END) / (1 - SLIDE_END), 0, 1);
    placeNeck(neck, center, width, depth, top, away);
    body.style.opacity = progress > 0.001 ? `${1 - clamp((away - 0.9) / 0.1, 0, 1)}` : "0";
    neck.style.opacity = progress > 0.001 ? "1" : "0";
    shape.style.opacity = `${clamp((away - 0.6) / 0.25, 0, 1)}`;
    dock.style.setProperty("--voice-pill-open", `${clamp(progress, 0, 1)}`);
    dock.style.setProperty("--voice-pill-drop", `${top - gap}px`);
    const reveal = clamp((progress - 0.86) / 0.14, 0, 1);
    face.style.opacity = `${reveal}`;
    face.style.transform = `translateY(${top - gap}px) scale(${0.96 + 0.04 * reveal})`;
  }

  createEffect(visible, (shown) => {
    if (shown) {
      if (open.value < 0.02) closing.jump(0);
      else closing.to(0);
      open.to(1, undefined, LIQUID_OPEN);
    } else {
      if (open.value > 0.98) closing.jump(1);
      else closing.to(1);
      open.to(0, () => untrack(() => props.onClosed)?.(), LIQUID_CLOSE);
    }
    if (ready) motion.kick();
  });

  createEffect(
    () => !openMic() || downloading(),
    (wide) => {
      talk.to(wide ? 1 : 0);
      if (ready) motion.kick();
    },
  );

  const activeFnWatch = () =>
    visible() &&
    !openMic() &&
    props.talkKey.key.code === "Fn" &&
    !props.talkKey.key.ctrl &&
    !props.talkKey.key.alt &&
    !props.talkKey.key.shift &&
    !props.talkKey.key.meta
      ? props.watchFnKey
      : undefined;

  createEffect(activeFnWatch, (watch) => {
    if (!watch) return;
    let held = false;
    let stopPoll: (() => void) | undefined;
    const cancelHeld = (lost: boolean) => {
      if (!held) return;
      held = false;
      (lost ? (props.onTalkLost ?? props.onTalkCancel) : props.onTalkCancel)();
    };
    const startPolling = () => {
      if (stopPoll || document.visibilityState !== "visible" || !document.hasFocus()) return;
      stopPoll = watch((down) => {
        if (down && !held) {
          if (document.visibilityState !== "visible" || !document.hasFocus()) return;
          held = true;
          props.onTalkStart();
        } else if (!down && held) {
          held = false;
          props.onTalkEnd();
        }
      });
    };
    const stopPolling = (lost: boolean) => {
      stopPoll?.();
      stopPoll = undefined;
      cancelHeld(lost);
    };
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    window.addEventListener("focus", startPolling, options);
    window.addEventListener("blur", () => stopPolling(true), options);
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible" && document.hasFocus()) startPolling();
        else stopPolling(true);
      },
      options,
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (!held) return;
        if (event.code === "Fn" || event.key === "Fn") return;
        cancelHeld(false);
      },
      options,
    );
    startPolling();
    return () => {
      listeners.abort();
      stopPolling(false);
    };
  });

  onSettled(() => {
    measureTalk();
    length.jump(measure());
    ready = true;
    motion.kick();
    const observer = new ResizeObserver(() => {
      measureTalk();
      length.to(measure());
      motion.kick();
    });
    observer.observe(face);
    observer.observe(padFace);
    observer.observe(dock);
    const unbind = bindTalkKey(
      props,
      () => visible() && !openMic() && activeFnWatch() === undefined,
      () => talkPad,
    );
    return () => {
      observer.disconnect();
      motion.stop();
      unbind();
    };
  });

  return (
    <div class="voice-pill-dock" data-closing={visible() ? undefined : ""} ref={dock}>
      <div class="voice-pill-blur" aria-hidden="true">
        <div />
        <div />
        <div />
        <div />
        <div />
      </div>
      <GooFilter id={filterId} class="voice-pill-filter" />
      <div
        class="voice-pill-liquid"
        aria-hidden="true"
        style={{
          top: `${-LIQUID_PAD}px`,
          height: `${LIQUID_PAD * 4}px`,
          filter: `url(#${filterId})`,
          "clip-path": `inset(${LIQUID_PAD}px 0 0)`,
        }}
      >
        <div class="voice-pill-frame" style={{ height: `${LIQUID_PAD - FRAME_GAP}px` }} />
        <div class="voice-pill-neck" ref={neck} />
        <div class="voice-pill-body" ref={body} />
      </div>
      <div class="voice-pill-shape" aria-hidden="true" ref={shape} />
      <section
        class="voice-pill"
        aria-label={t("conversation.voice.label", { name: props.agent.name })}
        data-phase={props.phase}
        data-muted={mutedInOpenMode() ? "" : undefined}
        inert={visible() ? undefined : true}
        ref={face}
      >
        <AgentAvatar agent={props.agent} mood={mood()} motion="idle" workingFaces class="voice-pill-avatar" />
        <span class="voice-pill-phase sr-only" aria-live="polite">
          {status()}
        </span>
        <div class="voice-pill-talk-slot" data-downloading={downloading() ? "" : undefined} ref={slot}>
          <div class="voice-pill-wave" inert={openMic() ? undefined : true} ref={wave}>
            <VoiceWaveform class="voice-pill-waveform" levels={openLevels()} />
          </div>
          <HoldToTalk
            buttonRef={bindPad}
            faceRef={(element) => {
              padFace = element;
            }}
            inactive={openMic()}
            disabled={unavailable()}
            levels={waveform("push")}
            talkKey={props.talkKey}
            talking={props.talking}
            onTalkStart={props.onTalkStart}
            onTalkEnd={props.onTalkEnd}
            onTalkLost={props.onTalkLost}
          />
          <Show when={downloading()}>
            <div
              class="voice-pill-download"
              role="progressbar"
              aria-labelledby={downloadLabelId}
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={downloadProgress() ?? 0}
              style={{ "--voice-pill-download": String((downloadProgress() ?? 0) / 100) }}
            >
              <span class="voice-pill-download-fill" aria-hidden="true" />
              <span class="voice-pill-download-label" id={downloadLabelId}>
                {t("conversation.voice.downloading", { progress: downloadProgress() ?? 0 })}
              </span>
            </div>
          </Show>
        </div>
        <TalkModePicker talkMode={props.talkMode} onTalkModeChange={props.onTalkModeChange} />
        <Show when={props.onCycleSpeed}>
          {(cycleSpeed) => (
            <PillAction
              text={t("chat.voice.speed")}
              label={t("chat.voice.speedLabel", { speed: speed() })}
              class="voice-pill-speed"
              onClick={() => cycleSpeed()()}
            >
              {t("chat.voice.speedValue", { speed: speed() })}
            </PillAction>
          )}
        </Show>
        <div class="voice-pill-mute" inert={openMic() ? undefined : true}>
          <PillAction onClick={props.onToggleMute} pressed={props.muted} text={t("conversation.voice.mute")}>
            <Show when={!props.muted} fallback={<MicOff aria-hidden="true" />}>
              <Mic aria-hidden="true" />
            </Show>
          </PillAction>
        </div>
        <PillAction
          text={t("conversation.voice.interrupt")}
          disabled={props.phase !== "speaking" && props.phase !== "thinking"}
          onClick={() => props.onInterrupt()}
        >
          <StopIcon />
        </PillAction>
        <PillAction text={t("conversation.voice.end")} onClick={() => props.onEnd()}>
          <X aria-hidden="true" />
        </PillAction>
      </section>
      <Show when={props.error}>
        {(error) => (
          <p class="voice-pill-error" role="alert">
            <For each={errorParts(error(), props.errorLinks ?? [])}>
              {(part) =>
                typeof part === "string" ? (
                  part
                ) : (
                  <span class="voice-pill-error-link">
                    <Button
                      type="button"
                      variant="link"
                      class="voice-pill-error-button"
                      onClick={(event) => part.onOpen(event.currentTarget)}
                    >
                      {part.text}
                    </Button>
                    {part.punctuation}
                  </span>
                )
              }
            </For>
            <Show when={props.onOpenVoiceSettings}>
              {(openVoiceSettings) => (
                <Button
                  type="button"
                  variant="link"
                  class="voice-pill-error-button voice-pill-error-action"
                  onClick={() => openVoiceSettings()()}
                >
                  {t("conversation.voice.openSettings")}
                </Button>
              )}
            </Show>
          </p>
        )}
      </Show>
    </div>
  );
}

interface HoldToTalkProps extends TalkInput {
  onTalkLost: (() => void) | undefined;
  buttonRef(element: HTMLButtonElement): void;
  faceRef(element: HTMLSpanElement): void;
  inactive: boolean;
  disabled: boolean;
  levels: readonly number[] | null;
}

function HoldToTalk(props: HoldToTalkProps) {
  const { t } = useText();
  const label = () => t("conversation.voice.holdToTalk");
  const pressed = (): "true" | "false" => (props.talking ? "true" : "false");
  const inert = () => props.inactive || undefined;
  function capture(event: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (event.button === 0) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      props.onTalkStart();
    }
  }
  function pressEnter(event: KeyboardEvent) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) props.onTalkStart();
    }
  }
  function releaseEnter(event: KeyboardEvent) {
    if (event.key === "Enter") release();
  }
  function release() {
    props.onTalkEnd();
  }
  function lose() {
    (props.onTalkLost ?? props.onTalkEnd)();
  }
  return (
    <Button
      class="voice-pill-talk"
      type="button"
      size="sm"
      variant="ghost"
      ref={props.buttonRef}
      inert={inert()}
      disabled={props.disabled}
      aria-label={label()}
      aria-keyshortcuts={talkKeyAria(props.talkKey.key)}
      aria-pressed={pressed()}
      onPointerDown={capture}
      onLostPointerCapture={lose}
      onPointerUp={release}
      onPointerCancel={lose}
      onBlur={() => (document.hasFocus() ? release() : lose())}
      onKeyDown={pressEnter}
      onKeyUp={releaseEnter}
      onContextMenu={(event: MouseEvent) => event.preventDefault()}
    >
      <span class="voice-pill-talk-face" ref={props.faceRef}>
        <span class="voice-pill-talk-row">
          <Mic aria-hidden="true" />
          <span class="voice-pill-talk-hint">{label()}</span>
          <TalkKeyCaps binding={props.talkKey} class="voice-pill-talk-key" />
        </span>
        <Show when={props.levels}>{(levels) => <VoiceWaveform levels={levels()} class="voice-pill-waveform" />}</Show>
      </span>
    </Button>
  );
}

function PillAction(props: {
  text: string;
  label?: string;
  pressed?: boolean;
  disabled?: boolean;
  class?: string;
  onClick: () => void;
  children: JSX.Element;
}) {
  return (
    <LabelTooltip content={props.text} class="voice-pill-tooltip" disabled={props.disabled ?? false}>
      <LabelTooltipTrigger
        as={Button}
        variant="ghost"
        size="icon-sm"
        type="button"
        class={props.class ? `voice-pill-button ${props.class}` : "voice-pill-button"}
        aria-label={props.label ?? props.text}
        aria-pressed={props.pressed === undefined ? undefined : props.pressed ? "true" : "false"}
        disabled={props.disabled}
        onClick={() => props.onClick()}
      >
        {props.children}
      </LabelTooltipTrigger>
    </LabelTooltip>
  );
}
