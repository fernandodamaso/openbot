import type { CodexLiveModel, CodexLiveVoice } from "@openbot/contracts/ipc";
import { stopLiveCall } from "@openbot/contracts/live-voice-stop";
import {
  isLiveVoiceName,
  type LiveVoiceEvent,
  type LiveVoiceSessionResponse,
  type LiveVoiceStartRequest,
} from "@openbot/contracts/team-protocol/live-voice-v1";
import { type GoodbyeWait, voiceCallEnding, waitForGoodbye } from "@openbot/contracts/voice-call-ending";
import { matchingSourceKeys } from "@openbot/i18n/source";
import { useEffect, useRef, useState } from "react";
import { type AlertButton, AppState } from "react-native";
import { type SharedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { openProvidersButton } from "@/features/agents/components/provider-setup-failure";
import { showFailureAlert, showWarningAlert } from "@/features/analytics/failure-reports";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { type LiveVoicePeer, phoneLivePeer, watchLivePeer } from "@/features/voice/model/live-voice-peer";
import { hasWebRtcNativeModule } from "@/features/voice/model/live-voice-webrtc";
import { stopActiveReading } from "@/features/voice/model/reply-voice";
import { speechNative } from "@/features/voice/model/speech-native";
import { retryNotSent } from "@/features/workspace/model/connection-waits";
import { subscribeLiveVoiceEvents } from "@/features/workspace/model/live-voice-events";
import { haptics } from "@/shared/lib/haptics";
import { showPermissionSheet } from "@/shared/lib/state-feedback";
import { currentText } from "@/shared/lib/text";
import { gptLiveCaption, gptLiveTurn } from "../model/gpt-live-conversation";
import { createSpokenWords, type SpokenWords, type SpokenWordsChat } from "../model/gpt-live-words";
import type { LiveConversationPhase } from "../model/live-conversation";
import {
  CLOSE_LIMIT_MS,
  type LiveConversation,
  PRESENCE_CLOSE,
  PRESENCE_OPEN,
  useLiveCallSession,
} from "./use-live-conversation";

const METER_MS = 160;
const NOT_SENT_START_RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000];

interface GptLiveConversationInput {
  active: boolean;
  watch: boolean;
  enabled: boolean;
  online: boolean;
  focused: boolean;
  foreground: boolean;
  endsOnBack: boolean;
  agentId: string;
  agentName: string;
  voice: CodexLiveVoice | null;
  model: CodexLiveModel | null;
  startSession: (input: LiveVoiceStartRequest) => Promise<LiveVoiceSessionResponse>;
  stopSession: (sessionId: string) => Promise<string | undefined>;
  keepWords: (words: string) => void;
  hostKeepsWords: () => boolean;
  chat: SpokenWordsChat;
  serverId: string;
  canOpenProviders: () => boolean;
  onPhoneVoice: (missingOnServer: boolean) => void;
  onHeardCallEnd: () => void;
}

interface GptLiveState {
  open: boolean;
  phase: LiveConversationPhase;
  muted: boolean;
  caption: string;
  error: string | null;
  exit: "cancel" | null;
  connected: boolean;
}

const CLOSED: GptLiveState = {
  open: false,
  phase: "starting",
  muted: false,
  caption: "",
  error: null,
  exit: null,
  connected: false,
};

export function useGptLiveConversation(input: GptLiveConversationInput): LiveConversation {
  const [state, setState] = useState(CLOSED);
  const inputRef = useRef(input);
  inputRef.current = input;
  const presence = useSharedValue(0);
  const level = useSharedValue(0);
  const [codexMissingServer, setCodexMissingServer] = useState<string | null>(null);
  const [controller] = useState(() =>
    createController({ input: () => inputRef.current, setState, presence, level, codexMissing: setCodexMissingServer }),
  );

  useEffect(() => subscribeLiveVoiceEvents(controller.hostEvent), [controller]);

  useEffect(() => {
    if (!input.focused) setCodexMissingServer(null);
  }, [input.focused]);

  useEffect(() => {
    controller.connection(input.online);
  }, [controller, input.online]);

  const starting = state.phase === "starting";
  useEffect(() => {
    if (state.open && (!input.focused || (!input.foreground && !starting))) controller.end();
  }, [controller, state.open, input.focused, input.foreground, starting]);

  useLiveCallSession(controller, state.open, input.endsOnBack);

  return {
    open: state.open,
    phase: state.phase,
    muted: state.muted,
    caption: state.caption,
    error: state.error,
    exit: state.exit,
    speakerId: null,
    spoke: false,
    available: input.active && hasWebRtcNativeModule && codexMissingServer !== input.serverId,
    micOpen: state.connected && state.phase === "listening",
    level,
    presence,
    start: controller.start,
    toggleMute: controller.toggleMute,
    interrupt: controller.interrupt,
    end: controller.end,
  };
}

function createController({
  input,
  setState,
  presence,
  level,
  codexMissing,
}: {
  input: () => GptLiveConversationInput;
  setState: (change: (current: GptLiveState) => GptLiveState) => void;
  presence: SharedValue<number>;
  level: SharedValue<number>;
  codexMissing: (serverId: string) => void;
}) {
  let open = false;
  let exiting = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let phase: LiveConversationPhase = "starting";
  let muted = false;
  let failed = false;
  let heard = "";
  let said = "";
  let generation = 0;
  let sessionId: string | null = null;
  let spokenWords: SpokenWords | null = null;
  let starting = false;
  const endedEarly = new Map<string, string | null>();
  let peer: LiveVoicePeer | null = null;
  let peerConnected = false;
  let meterTimer: ReturnType<typeof setInterval> | null = null;
  let callAudio = false;
  let currentReply: string | null = null;
  let silencedTurn: string | null = null;
  let silenceNextReply = false;
  let ending: GoodbyeWait | null = null;
  let startedAt = 0;
  let turns = 0;
  let heardUser = false;

  const update = (change: Partial<GptLiveState>) => setState((current) => ({ ...current, ...change }));
  const setPhase = (next: LiveConversationPhase) => {
    phase = next;
    update({ phase: next });
  };
  const showCaption = () => update({ caption: gptLiveCaption(phase === "speaking" ? said : heard) });

  function setReplyAudible(audible: boolean): void {
    peer?.setReplyAudible(audible);
  }

  function updateMicrophone(): void {
    peer?.setMicrophone(!muted && !ending);
  }

  function endWhenAsked(said: string): void {
    if (ending || exiting || !voiceCallEnding(said, input().agentName)) return;
    ending = waitForGoodbye(end, phase === "speaking");
    if (phase === "listening") setPhase("thinking");
    updateMicrophone();
  }

  function routeCall(): void {
    callAudio = true;
    speechNative?.setCallAudio(true);
  }

  function startMeter(): void {
    stopMeter();
    meterTimer = setInterval(() => {
      const current = peer;
      if (!current) return;
      const speaking = phase === "speaking";
      if (!speaking && (muted || phase !== "listening")) {
        level.set(withTiming(0, { duration: METER_MS }));
        return;
      }
      current.level(speaking).then(
        (loudness) => {
          if (peer === current) level.set(withTiming(loudness, { duration: METER_MS }));
        },
        () => undefined,
      );
    }, METER_MS);
  }

  function stopMeter(): void {
    if (meterTimer) clearInterval(meterTimer);
    meterTimer = null;
    level.set(0);
  }

  function stopCall(call: string): void {
    const { stopSession, keepWords } = input();
    void stopLiveCall(() => stopSession(call), keepWords);
  }

  function trackSpokenWords(id: string): SpokenWords {
    const { serverId, chat, keepWords } = input();
    return createSpokenWords({
      chat,
      sessionId: id,
      agentName: () => input().agentName,
      listen: (listener) =>
        subscribeLiveVoiceEvents((from, event) => {
          if (from === serverId) listener(event);
        }),
      keep: keepWords,
    });
  }

  function finishSession(): void {
    const call = sessionId;
    const words = spokenWords;
    sessionId = null;
    spokenWords = null;
    if (!words) {
      if (call) stopCall(call);
      return;
    }
    const { stopSession, online } = input();
    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") words.finishNow();
    });
    words.finish(
      () => {
        if (call) void stopSession(call).catch(() => undefined);
      },
      online && AppState.currentState === "active",
      () => appState.remove(),
    );
  }

  function release(): void {
    ending?.cancel();
    ending = null;
    generation += 1;
    stopMeter();
    finishSession();
    peer?.close();
    peer = null;
    peerConnected = false;
    if (callAudio) speechNative?.setCallAudio(false);
    callAudio = false;
    update({ connected: false });
  }

  function fail(message: string): void {
    failed = true;
    release();
    setPhase("listening");
    muted = true;
    update({ muted: true, error: message, caption: "" });
  }

  function failWithAlert(
    title: string,
    caption: string,
    detail: string,
    error: unknown,
    buttons?: AlertButton[],
  ): void {
    if (input().watch) {
      fail(detail);
      return;
    }
    fail(caption);
    if (detail === caption) return;
    showFailureAlert(error, "voice", title, detail, buttons);
  }

  function providerOffButtons(error: unknown): AlertButton[] | undefined {
    if (!saysSourceKey(error, "error.provider.off") || !input().canOpenProviders()) return undefined;
    return [openProvidersButton(input().serverId), { text: currentText().t("common.cancel"), style: "cancel" }];
  }

  function closeNow(): void {
    release();
    open = false;
    exiting = false;
    presence.set(0);
    setState(() => CLOSED);
  }

  function switchToPhoneVoice(missingOnServer = true): void {
    closeNow();
    if (input().watch) {
      input().onPhoneVoice(missingOnServer);
      return;
    }
    codexMissing(input().serverId);
    const text = currentText();
    showWarningAlert(
      "voice",
      text.t("mobile.chat.liveVoice.gptCodexMissingTitle"),
      text.t("mobile.chat.liveVoice.gptCodexMissing"),
      [{ text: text.t("common.continue"), style: "cancel", onPress: () => input().onPhoneVoice(missingOnServer) }],
    );
  }

  function failEnded(error: string | null): void {
    if (ending) {
      end();
      return;
    }
    const text = currentText();
    const caption = text.t("mobile.chat.liveVoice.gptEnded");
    if (!error) {
      fail(caption);
      return;
    }
    failWithAlert(text.t("mobile.chat.liveVoice.gptEndedTitle"), caption, text.sourceText(error), error);
  }

  function modelEvent(data: unknown): void {
    const turn = gptLiveTurn(data);
    if (!turn || !open || exiting) return;
    if (turn.step === "user-started") {
      if (ending) return;
      silenceNextReply = false;
      if (silencedTurn === null) setReplyAudible(true);
      heard = "";
      setPhase("listening");
      showCaption();
    } else if (turn.step === "user-done") {
      turns += 1;
      if (phase !== "speaking" && !silenceNextReply) setPhase("thinking");
    } else if (turn.step === "request-started") {
      spokenWords?.requestStarted();
      if (phase !== "speaking" && !silenceNextReply) setPhase("thinking");
    } else if (turn.step === "reply-started") {
      ending?.replyStarted();
      currentReply = turn.id;
      routeCall();
      if (silenceNextReply) {
        silenceNextReply = false;
        silencedTurn = turn.id;
        return;
      }
      said = "";
      setPhase("speaking");
      showCaption();
    } else if (turn.step === "reply-done") {
      if (turn.id === currentReply) ending?.replyDone();
      if (silencedTurn === turn.id) {
        silencedTurn = null;
        setReplyAudible(true);
        return;
      }
      if (phase === "speaking" && !ending) {
        setPhase("listening");
        showCaption();
      }
    }
  }

  async function connect(): Promise<void> {
    release();
    const own = generation;
    failed = false;
    currentReply = null;
    silencedTurn = null;
    silenceNextReply = false;
    heard = "";
    said = "";
    setPhase("starting");
    update({ error: null, caption: "" });
    stopActiveReading();
    const events = {
      message: (data: unknown) => {
        if (own === generation) modelEvent(data);
      },
      replyReady: () => {
        if (own !== generation) return;
        setReplyAudible(silencedTurn === null);
        routeCall();
      },
      connected: () => {
        if (own !== generation || !open || exiting) return;
        peerConnected = true;
        routeCall();
      },
      failed: () => {
        if (own !== generation || !open || exiting) return;
        if (input().watch && !peerConnected) switchToPhoneVoice(false);
        else failEnded(null);
      },
    };
    let next: LiveVoicePeer;
    try {
      next = await (input().watch ? watchLivePeer(events) : phoneLivePeer(events));
    } catch (error) {
      if (own !== generation) return;
      const denied =
        typeof error === "object" &&
        error !== null &&
        "name" in error &&
        (error.name === "SecurityError" || error.name === "NotAllowedError");
      mobileAnalytics.track("voice_conversation_action", {
        action: "start",
        server_kind: "remote",
        transcription: "cloud",
        result: "failed",
        failure_code: denied ? "permission_denied" : "operation_failed",
      });
      fail(currentText().t(denied ? "mobile.chat.liveVoice.gptMicrophoneOff" : "mobile.chat.liveVoice.gptFailed"));
      if (denied) showPermissionSheet("microphone");
      return;
    }
    if (own !== generation) {
      next.close();
      return;
    }
    peer = next;
    updateMicrophone();
    let offered = false;
    try {
      const sdp = await next.offer();
      if (own !== generation) return;
      offered = true;
      const { agentId, voice, model } = input();
      starting = true;
      endedEarly.clear();
      const request = {
        agentId,
        sdp,
        ...(isLiveVoiceName(voice) ? { voice } : {}),
        ...(model ? { model } : {}),
      };
      const session = await retryNotSent(
        () => input().startSession(request),
        NOT_SENT_START_RETRY_DELAYS_MS,
        () => own === generation && input().foreground,
      ).finally(() => {
        starting = false;
      });
      if (own !== generation) {
        stopCall(session.sessionId);
        return;
      }
      if (endedEarly.has(session.sessionId)) {
        const error = endedEarly.get(session.sessionId) ?? null;
        endedEarly.clear();
        failEnded(error);
        return;
      }
      endedEarly.clear();
      sessionId = session.sessionId;
      if (!input().hostKeepsWords()) spokenWords = trackSpokenWords(session.sessionId);
      await next.answer(session.sdp);
      if (own !== generation) return;
      startMeter();
      routeCall();
      setPhase("listening");
      update({ connected: true });
      mobileAnalytics.track("voice_conversation_action", {
        action: "start",
        server_kind: "remote",
        transcription: "cloud",
        result: "succeeded",
      });
    } catch (error) {
      if (own !== generation) return;
      if (input().watch && !offered) {
        switchToPhoneVoice(false);
        return;
      }
      const missingCodex = saysSourceKey(error, "error.provider.codexMissing");
      mobileAnalytics.track("voice_conversation_action", {
        action: "start",
        server_kind: "remote",
        transcription: "cloud",
        result: "failed",
        failure_code: missingCodex ? "operation_failed" : "connection_failed",
      });
      if (missingCodex) {
        switchToPhoneVoice();
        return;
      }
      const text = currentText();
      const caption = text.t("mobile.chat.liveVoice.gptFailed");
      failWithAlert(
        text.t("mobile.chat.liveVoice.gptFailedTitle"),
        caption,
        text.errorMessage(error, caption),
        error,
        providerOffButtons(error),
      );
    }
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
    release();
    update({ exit: "cancel" });
    if (heardUser) input().onHeardCallEnd();
    void haptics.selection();
    mobileAnalytics.track("voice_conversation_action", {
      action: "end",
      server_kind: "remote",
      transcription: "cloud",
      result: "succeeded",
      duration_ms: performance.now() - startedAt,
      turn_count: turns,
    });
    closeTimer = setTimeout(closed, CLOSE_LIMIT_MS);
    presence.set(
      withTiming(0, PRESENCE_CLOSE, (finished) => {
        if (finished) scheduleOnRN(closed);
      }),
    );
  }

  return {
    hostEvent(serverId: string, event: LiveVoiceEvent): void {
      if (!open || serverId !== input().serverId) return;
      if (event.sessionId !== sessionId) {
        if (event.kind === "ended" && starting) endedEarly.set(event.sessionId, event.error);
        return;
      }
      if (event.kind === "ended") {
        sessionId = null;
        if (!spokenWords) stopCall(event.sessionId);
        if (!exiting) failEnded(event.error);
        return;
      }
      if (event.role === "user" && event.text.trim()) heardUser = true;
      if (event.role === "user") heard = event.final ? event.text : heard + event.text;
      else said = event.final ? event.text : said + event.text;
      if ((event.role === "user") === (phase !== "speaking")) showCaption();
      if (event.role === "user" && event.final) endWhenAsked(event.text);
    },
    connection(online: boolean): void {
      if (!open || exiting) return;
      if (ending) {
        if (!online) end();
        return;
      }
      if (!online && phase !== "offline") {
        release();
        setPhase("offline");
        update({ caption: "", error: currentText().t("mobile.chat.liveVoice.offline") });
      } else if (online && phase === "offline") {
        update({ error: null });
        if (muted) {
          failed = true;
          setPhase("listening");
        } else void connect();
      }
    },
    start(): void {
      const { active, enabled, online } = input();
      if (open || !active || !enabled || !hasWebRtcNativeModule) return;
      open = true;
      exiting = false;
      muted = false;
      startedAt = performance.now();
      turns = 0;
      heardUser = false;
      setState(() => ({ ...CLOSED, open: true }));
      void haptics.impact("light");
      presence.set(withTiming(1, PRESENCE_OPEN));
      if (online) void connect();
      else {
        setPhase("offline");
        update({ error: currentText().t("mobile.chat.liveVoice.offline") });
      }
    },
    toggleMute(): void {
      if (!open || exiting || phase === "offline") return;
      muted = !muted;
      updateMicrophone();
      update({ muted });
      void haptics.selection();
      if (!muted && failed) void connect();
    },
    interrupt(): void {
      if (!open || exiting || (phase !== "thinking" && phase !== "speaking")) return;
      if (ending) {
        end();
        return;
      }
      void haptics.impact("light");
      if (phase === "speaking") silencedTurn = currentReply;
      else silenceNextReply = true;
      setReplyAudible(false);
      setPhase("listening");
      showCaption();
    },
    end,
    dispose(): void {
      if (closeTimer) clearTimeout(closeTimer);
      release();
      open = false;
    },
  };
}

function saysSourceKey(error: unknown, key: string): boolean {
  return error instanceof Error && matchingSourceKeys(error.message).includes(key);
}
