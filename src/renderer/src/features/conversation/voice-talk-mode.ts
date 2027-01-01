import type { VoiceTalkMode } from "@openbot/ui/features/conversation/VoicePill";
import { createEffect, createSignal } from "solid-js";
import { createModePreference } from "../../send-shortcut-preference";

const talk = createModePreference<VoiceTalkMode>("openbot:voice-talk-mode", (stored) =>
  stored === "open" ? "open" : "push",
);
const fastTalk = createModePreference<VoiceTalkMode>("openbot:fast-voice-talk-mode", (stored) =>
  stored === "push" ? "push" : "open",
);

interface TalkEvents {
  muted(): boolean;
  applyMute(muted: boolean): void;
  toggleMute(): void;
  modeChanged?(): void;
  pressed(): void;
  released(cancelled: boolean, durationMs: number): void;
}

export function createTalkControl(events: TalkEvents) {
  const [talking, setTalking] = createSignal(false);
  let mode: VoiceTalkMode = "open";
  let pressedAt: number | undefined;
  let suspended = false;
  let resumes = false;

  function suspend(on: boolean) {
    if (on === suspended) return;
    suspended = on;
    if (mode === "push") return;
    if (on) {
      resumes = !events.muted();
      if (resumes) events.applyMute(true);
    } else if (resumes) {
      resumes = false;
      events.applyMute(false);
    }
  }

  function toggleMute() {
    resumes = false;
    events.toggleMute();
  }

  function setTalkMode(next: VoiceTalkMode) {
    if (mode === next) return;
    mode = next;
    pressedAt = undefined;
    setTalking(false);
    events.modeChanged?.();
    const push = mode === "push";
    resumes = suspended && !push;
    const mute = push || suspended;
    if (events.muted() !== mute) events.applyMute(mute);
  }

  function startTalking() {
    if (mode === "open" || pressedAt !== undefined) return;
    pressedAt = performance.now();
    setTalking(true);
    events.pressed();
  }

  function release(cancelled: boolean) {
    if (pressedAt === undefined) return;
    const duration = performance.now() - pressedAt;
    pressedAt = undefined;
    setTalking(false);
    events.released(cancelled, duration);
  }

  return {
    push: () => mode === "push",
    holding: () => pressedAt !== undefined,
    actions: {
      talking,
      suspend,
      toggleMute,
      setTalkMode,
      startTalking,
      stopTalking: () => release(false),
      cancelTalking: () => release(true),
    },
  };
}

interface TalkSession {
  talking(): boolean;
  setTalkMode(mode: VoiceTalkMode): void;
  startTalking(): void;
  stopTalking(): void;
  cancelTalking(): void;
}

export function useVoiceControls(session: TalkSession, fast: boolean) {
  const { mode, save } = fast ? fastTalk : talk;
  createEffect(mode, session.setTalkMode);
  return {
    get talkMode() {
      return mode();
    },
    get talking() {
      return session.talking();
    },
    onTalkModeChange: save,
    onTalkStart: session.startTalking,
    onTalkEnd: session.stopTalking,
    onTalkCancel: session.cancelTalking,
  };
}
