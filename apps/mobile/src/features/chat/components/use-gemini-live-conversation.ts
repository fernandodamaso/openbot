import { matchingSourceKeys } from "@openbot/i18n/source";
import { base64ToBytes } from "@openbot/team-client/base64";
import {
  createGeminiLiveSession,
  GEMINI_LIVE_OUTPUT_RATE,
  type GeminiLiveAudio,
  type GeminiLivePort,
  type GeminiLiveStep,
  type GeminiLiveView,
} from "@openbot/team-client/gemini-live-session";
import { useEffect, useRef, useState } from "react";
import { cancelAnimation, type SharedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { stopActiveReading } from "@/features/voice/model/reply-voice";
import { speechNative } from "@/features/voice/model/speech-native";
import { useVoiceSettings } from "@/features/voice/model/voice-settings";
import { watchAudioActive } from "@/features/voice/model/watch-audio";
import { haptics } from "@/shared/lib/haptics";
import { isIOS } from "@/shared/lib/platform";
import { requestMicrophoneAccess, speechRecognition } from "@/shared/lib/speech-recognition";
import { showPermissionSheet } from "@/shared/lib/state-feedback";
import { currentText } from "@/shared/lib/text";
import { gptLiveCaption } from "../model/gpt-live-conversation";
import type { LiveConversationPhase } from "../model/live-conversation";
import {
  CLOSE_LIMIT_MS,
  type LiveConversation,
  PRESENCE_CLOSE,
  PRESENCE_OPEN,
  speakingPulse,
  useLiveCallSession,
} from "./use-live-conversation";

const CAPTURE_RETRY_MS = 500;
const CAPTURE_RETRY_LIMIT = 3;

interface GeminiLiveInput {
  online: boolean;
  foreground: boolean;
  background: boolean;
  endsOnBack: boolean;
  agentId: string;
  agentName: string;
  serverId: string;
  port: GeminiLivePort;
  keepWords: (words: string) => void;
  onPhoneVoice: (missingOnServer: boolean) => void;
}

interface GeminiLiveState {
  open: boolean;
  phase: LiveConversationPhase;
  muted: boolean;
  caption: string;
  error: string | null;
  exit: "cancel" | null;
  micOpen: boolean;
}

const CLOSED: GeminiLiveState = {
  open: false,
  phase: "starting",
  muted: false,
  caption: "",
  error: null,
  exit: null,
  micOpen: false,
};

class MicrophoneDenied extends Error {}

export function useGeminiLiveConversation(input: GeminiLiveInput): LiveConversation {
  const [state, setState] = useState(CLOSED);
  const inputRef = useRef(input);
  inputRef.current = input;
  const presence = useSharedValue(0);
  const level = useSharedValue(0);
  const [controller] = useState(() => createController({ input: () => inputRef.current, setState, presence, level }));

  useEffect(() => {
    controller.connection(input.online);
  }, [controller, input.online]);

  const starting = state.phase === "starting";
  useEffect(() => {
    if (state.open && !input.foreground && !starting) controller.end();
  }, [controller, state.open, input.foreground, starting]);

  const holds = state.open && input.background;
  useEffect(() => {
    if (!holds) return;
    speechNative?.holdAudio?.(true);
    return () => speechNative?.holdAudio?.(false);
  }, [holds]);

  useLiveCallSession(controller, state.open, input.endsOnBack);

  return {
    ...state,
    speakerId: null,
    spoke: false,
    available: speechNative !== null,
    level,
    presence,
    start: controller.start,
    toggleMute: controller.toggleMute,
    interrupt: controller.interrupt,
    end: controller.end,
  };
}

function createGeminiAudio({
  level,
  sendAudio,
  playbackEnded,
  interrupted,
  micOpen,
  failed,
}: {
  level: SharedValue<number>;
  sendAudio: (pcm: string) => void;
  playbackEnded: () => void;
  interrupted: () => void;
  micOpen: (open: boolean) => void;
  failed: () => void;
}) {
  let subscriptions: { remove: () => void }[] = [];
  let connected = false;
  let enabled = false;
  let speaking = false;
  let capturing: "stream" | "monitor" | null = null;
  let attempt = 0;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let batch = 0;
  let played = 0;
  const waiting = new Set<string>();

  function wantedCapture(): "stream" | "monitor" | null {
    if (!connected || !enabled) return null;
    if (!speaking) return "stream";
    return useVoiceSettings.getState().interruptions && speechNative?.conversationDuplex() ? "monitor" : null;
  }

  function updateCapture(): void {
    const native = speechNative;
    const wanted = wantedCapture();
    if (!native || wanted === capturing) return;
    attempt += 1;
    const own = attempt;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    capturing = wanted;
    if (wanted === null) {
      native.cancelCapture();
      micOpen(false);
      return;
    }
    native.startCapture(wanted).then(
      () => {
        if (own !== attempt) return;
        micOpen(wanted === "stream");
      },
      () => {
        if (own === attempt) captureStopped();
      },
    );
  }

  function captureStopped(): void {
    const monitored = capturing === "monitor";
    capturing = null;
    micOpen(false);
    if (monitored) return;
    failures += 1;
    if (failures > CAPTURE_RETRY_LIMIT) {
      failed();
      return;
    }
    retryTimer = setTimeout(updateCapture, CAPTURE_RETRY_MS);
  }

  function stopPlayback(): void {
    batch += 1;
    if (waiting.size === 0) return;
    waiting.clear();
    speechNative?.stop();
  }

  const audio: GeminiLiveAudio = {
    async openMicrophone() {
      if (watchAudioActive()) return;
      if (!speechRecognition || !(await requestMicrophoneAccess(speechRecognition)).granted)
        throw new MicrophoneDenied("Microphone access is off.");
    },
    prepare() {
      const native = speechNative;
      if (!native) return;
      stopActiveReading();
      native.setConversation(true, isIOS || useVoiceSettings.getState().interruptions);
      subscriptions = [
        native.addListener("onCaptureAudio", ({ pcm }) => {
          if (capturing !== "stream") return;
          failures = 0;
          sendAudio(pcm);
        }),
        native.addListener("onCaptureLevel", ({ level: loudness }) => {
          if (capturing === "stream") level.set(withTiming(Math.min(1, Math.max(0, loudness)), { duration: 100 }));
        }),
        native.addListener("onCaptureEnd", () => {
          if (capturing) captureStopped();
        }),
        native.addListener("onInterruption", () => {
          if (capturing === "monitor") interrupted();
        }),
        native.addListener("onSpeechDone", ({ id }) => {
          if (waiting.delete(id) && waiting.size === 0) playbackEnded();
        }),
        native.addListener("onSpeechError", ({ id }) => {
          if (waiting.delete(id) && waiting.size === 0) playbackEnded();
        }),
      ];
    },
    started: () => undefined,
    capture() {
      connected = true;
      updateCapture();
    },
    setMicrophone(next) {
      enabled = next;
      updateCapture();
    },
    play(data) {
      const pcm = base64ToBytes(data);
      if (!speechNative || pcm.byteLength < 2) return false;
      played += 1;
      const id = `gemini-${batch}-${played}`;
      waiting.add(id);
      speechNative.playPcm(id, pcm, GEMINI_LIVE_OUTPUT_RATE);
      return true;
    },
    playing: () => waiting.size > 0,
    stopPlayback,
    close() {
      connected = false;
      speaking = false;
      updateCapture();
      stopPlayback();
      for (const subscription of subscriptions) subscription.remove();
      if (subscriptions.length > 0) speechNative?.setConversation(false, false);
      subscriptions = [];
      cancelAnimation(level);
      level.set(0);
    },
  };

  return {
    audio,
    setSpeaking(next: boolean): void {
      if (speaking === next) return;
      speaking = next;
      cancelAnimation(level);
      level.set(0);
      if (next) speakingPulse(level);
      updateCapture();
    },
    resetFailures(): void {
      failures = 0;
    },
  };
}

type Session = ReturnType<typeof createGeminiLiveSession>;

function createController({
  input,
  setState,
  presence,
  level,
}: {
  input: () => GeminiLiveInput;
  setState: (change: (current: GeminiLiveState) => GeminiLiveState) => void;
  presence: SharedValue<number>;
  level: SharedValue<number>;
}) {
  let open = false;
  let exiting = false;
  let offline = false;
  let muted = false;
  let mutedByUser = false;
  let session: Session | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let startedAt = 0;

  const update = (change: Partial<GeminiLiveState>) => setState((current) => ({ ...current, ...change }));

  function startFailure(error: unknown): string {
    const text = currentText();
    if (
      error instanceof Error &&
      matchingSourceKeys(error.message).includes("error.voice.geminiLive.serverKeyRequired")
    )
      queueMicrotask(switchToPhoneVoice);
    return text.errorMessage(error, text.t("error.voice.geminiLive.connectionLost"));
  }

  function switchToPhoneVoice(): void {
    if (!open || exiting) return;
    closeSession();
    open = false;
    presence.set(0);
    setState(() => CLOSED);
    input().onPhoneVoice(true);
  }

  function openSession(): void {
    const own: { session: Session | null } = { session: null };
    const isCurrent = () => own.session !== null && session === own.session;
    const { audio, setSpeaking, resetFailures } = createGeminiAudio({
      level,
      sendAudio: (pcm) => own.session?.sendAudio(pcm),
      playbackEnded: () => own.session?.playbackEnded(),
      interrupted: () => {
        void haptics.impact("light");
        own.session?.interrupt();
      },
      micOpen: (micOpen) => {
        if (isCurrent()) update({ micOpen });
      },
      failed: () => {
        if (!isCurrent()) return;
        own.session?.setMuted(true);
        update({ error: currentText().t("mobile.chat.liveVoice.gptMicrophoneOff") });
      },
    });
    const view: GeminiLiveView = {
      step(step: GeminiLiveStep) {
        setSpeaking(step === "speaking");
        update({ phase: step, ...(step === "listening" ? { caption: "" } : {}) });
      },
      transcript: (_role, text) => update({ caption: gptLiveCaption(text) }),
      muted(next) {
        muted = next;
        if (!next) resetFailures();
        update({ muted: next, ...(next ? {} : { error: null }) });
      },
      failed(error) {
        muted = true;
        update({ muted: true, caption: "", error });
      },
      ended: () => undefined,
      endedReason: (error) => update({ error }),
      wordsKept: () => undefined,
      restarting() {
        resetFailures();
        update({ error: null });
      },
      microphoneFailure(error) {
        const denied = error instanceof MicrophoneDenied;
        if (denied) showPermissionSheet("microphone");
        return currentText().t(
          denied ? "mobile.chat.liveVoice.gptMicrophoneOff" : "error.voice.geminiLive.connectionLost",
        );
      },
      startFailure,
    };
    const { port, agentId, serverId } = input();
    own.session = createGeminiLiveSession({
      port,
      audio,
      view,
      text: {
        disconnected: () => currentText().t("error.voice.live.disconnected"),
        connectionLost: () => currentText().t("error.voice.geminiLive.connectionLost"),
        failed: (reason) => currentText().t("error.voice.live.failed", { reason }),
        message: (error, fallback) => currentText().errorMessage(error, fallback),
      },
      agentId,
      taskId: null,
      serverId,
      agentName: () => input().agentName,
      keepWords: (words) => input().keepWords(words),
      end,
      startMuted: mutedByUser,
    });
    session = own.session;
    session.start();
  }

  function closeSession(): void {
    const current = session;
    session = null;
    current?.dispose();
  }

  function closed(): void {
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = null;
    if (!exiting) return;
    open = false;
    exiting = false;
    setState(() => CLOSED);
  }

  function end(): void {
    if (!open || exiting) return;
    exiting = true;
    closeSession();
    update({ exit: "cancel" });
    void haptics.selection();
    mobileAnalytics.track("voice_conversation_action", {
      action: "end",
      server_kind: "remote",
      transcription: "cloud",
      result: "succeeded",
      duration_ms: performance.now() - startedAt,
    });
    closeTimer = setTimeout(closed, CLOSE_LIMIT_MS);
    presence.set(
      withTiming(0, PRESENCE_CLOSE, (finished) => {
        if (finished) scheduleOnRN(closed);
      }),
    );
  }

  function goOffline(): void {
    offline = true;
    closeSession();
    update({ phase: "offline", caption: "", error: currentText().t("mobile.chat.liveVoice.offline") });
  }

  return {
    connection(online: boolean): void {
      if (!open || exiting || online !== offline) return;
      if (!online) {
        goOffline();
        return;
      }
      offline = false;
      muted = mutedByUser;
      update({ phase: "starting", muted, error: null });
      openSession();
    },
    start(): void {
      if (open || !speechNative) return;
      open = true;
      exiting = false;
      offline = false;
      muted = false;
      mutedByUser = false;
      startedAt = performance.now();
      setState(() => ({ ...CLOSED, open: true }));
      void haptics.impact("light");
      mobileAnalytics.track("voice_conversation_action", {
        action: "start",
        server_kind: "remote",
        transcription: "cloud",
        result: "succeeded",
      });
      presence.set(withTiming(1, PRESENCE_OPEN));
      if (input().online) openSession();
      else goOffline();
    },
    toggleMute(): void {
      if (!open || exiting || offline) return;
      void haptics.selection();
      mutedByUser = !muted;
      session?.setMuted(mutedByUser);
    },
    interrupt(): void {
      if (!open || exiting) return;
      void haptics.impact("light");
      session?.interrupt();
    },
    end,
    dispose(): void {
      if (closeTimer) clearTimeout(closeTimer);
      closeSession();
      open = false;
    },
  };
}
