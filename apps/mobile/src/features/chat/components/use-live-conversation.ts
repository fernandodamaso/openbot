import type { AgentProviderRef } from "@openbot/contracts/agent-providers";
import { isProgressBubbleItemId } from "@openbot/contracts/conversation-narration";
import {
  type ChannelMessage,
  type ChannelTask,
  type ConversationMessage,
  isAgentAnswer,
  isSpeechLanguage,
  latestTurnAnswer,
  type QueueDelivery,
} from "@openbot/contracts/ipc";
import { speechTextFromMarkdown } from "@openbot/contracts/speech-text";
import type { SpokenReplyEvent } from "@openbot/contracts/team-protocol/spoken-reply-v1";
import {
  comparableWords,
  GOODBYE_LIMIT_MS,
  type VoiceCallEnding,
  voiceCallEnding,
} from "@openbot/contracts/voice-call-ending";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useEffect, useId, useRef, useState } from "react";
import { BackHandler } from "react-native";
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  type SharedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { useCarPlayConnected } from "@/features/car-play/car-play-native";
import { supportLog } from "@/features/support/model/support-log";
import {
  prepareReplyVoice,
  type ReplyReading,
  type ReplyVoiceFailure,
  readReply,
  replyVoiceFailureText,
  streamReply,
} from "@/features/voice/model/reply-voice";
import { conversationAudioSupported, speechNative } from "@/features/voice/model/speech-native";
import { playVoiceCue, voiceCuesOn } from "@/features/voice/model/voice-cues";
import {
  applyVoiceProfile,
  loadCarVoiceProfile,
  loadVoiceProfile,
  useCarVoiceProfile,
  useVoiceProfile,
} from "@/features/voice/model/voice-profile";
import { useVoiceSettings } from "@/features/voice/model/voice-settings";
import { useWatchAudio } from "@/features/voice/model/watch-audio";
import { subscribeSpokenReplies } from "@/features/workspace/model/spoken-reply-events";
import { haptics } from "@/shared/lib/haptics";
import { EASE_OUT } from "@/shared/lib/motion-values";
import { isIOS } from "@/shared/lib/platform";
import { currentText } from "@/shared/lib/text";
import {
  finishedTurnPause,
  type LiveConversationPhase,
  liveReplyTurn,
  RECOGNIZER_TURN_PAUSE_MS,
  SETTLED_TURN_PAUSE_MS,
  STREAMED_TURN_PAUSE_MS,
  soundsFinished,
} from "../model/live-conversation";
import type { OutboxMessage } from "../model/outbox";
import { type SpokenTurn, spokenMarkdown, withSpokenReply, withWholeAnswer } from "../model/spoken-reply";
import { useVoiceDictation, type VoiceDictation } from "./use-voice-dictation";

const REPLY_GRACE_MS = 5_000;
export const PRESENCE_OPEN = { duration: 460, easing: EASE_OUT, reduceMotion: ReduceMotion.System };
export const PRESENCE_CLOSE = { duration: 400, easing: EASE_OUT, reduceMotion: ReduceMotion.System };
export const CLOSE_LIMIT_MS = PRESENCE_CLOSE.duration + 200;
const SPEAKING_PULSE_MS = 420;
const MAX_TURN_MS = 60_000;
const INTERRUPTION_CONFIRM_MS = 2_500;
const INTERRUPTION_MIN_LETTERS = 3;
const STREAMED_TEXT_STABLE_MS = 250;
const LATE_WORDS_VOICED_FRAMES = 2;
const LATE_WORDS_LIMIT_MS = 10_000;
const SHORT_LISTEN_MS = 2_000;
const SHORT_LISTEN_LIMIT = 3;

const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

function echoesReply(said: string, reply: string): boolean {
  const spoken = comparableWords(reply);
  if (UNSPACED_SCRIPT.test(said)) return spoken.includes(said);
  return ` ${spoken} `.includes(` ${said} `);
}

function interruptsReply(heard: string, reply: string): boolean {
  const said = comparableWords(heard);
  return said.replace(/ /g, "").length >= INTERRUPTION_MIN_LETTERS && !echoesReply(said, reply);
}

export function speakingPulse(level: SharedValue<number>): void {
  level.set(
    withRepeat(
      withTiming(0.55, { duration: SPEAKING_PULSE_MS, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
      undefined,
      ReduceMotion.System,
    ),
  );
}

interface LateWords {
  until: number;
  limit: number;
  voiced: number;
  ending: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

interface PendingReply {
  clientMessageId: string;
  messageId: string | null;
  turnId: string | null;
  endedAt: number | null;
  channel: { known: ReadonlySet<string>; knownTasks: ReadonlySet<string>; namedId: string | null } | null;
}

export interface LiveChannel {
  messages: readonly ChannelMessage[];
  tasks: readonly Pick<ChannelTask, "id" | "ownerAgentId">[];
  leadAgentId: string | null;
}

function isProgressUpdate(
  message: ConversationMessage,
  turnId: string,
  provider: AgentProviderRef | undefined,
): boolean {
  return (
    message.turnId === turnId &&
    message.author === "assistant" &&
    message.itemType === "commentary" &&
    message.status === "completed" &&
    Boolean(message.text.trim()) &&
    isProgressBubbleItemId(message.id, provider)
  );
}

interface LiveConversationInput {
  enabled: boolean;
  online: boolean;
  focused: boolean;
  foreground: boolean;
  background: boolean;
  retriesFirstStart?: boolean;
  endsOnBack: boolean;
  conversation: { messages: readonly ConversationMessage[]; activeTurnId: string | null } | null;
  agentName: string;
  provider: AgentProviderRef | undefined;
  channel: LiveChannel | null;
  deliveries: readonly Pick<QueueDelivery, "messageId" | "turnId">[];
  outboxMessages: readonly OutboxMessage[];
  agent: { serverId: string; agentId: string } | null;
  send: (text: string) => OutboxMessage | null;
}

interface LiveConversationState {
  open: boolean;
  phase: LiveConversationPhase;
  muted: boolean;
  caption: string;
  error: string | null;
  exit: "cancel" | null;
  speakerId: string | null;
  spoke: boolean;
  betweenUpdates?: boolean;
}

const CLOSED: LiveConversationState = {
  open: false,
  phase: "starting",
  muted: false,
  caption: "",
  error: null,
  exit: null,
  speakerId: null,
  spoke: false,
  betweenUpdates: false,
};

export interface LiveConversation extends LiveConversationState {
  available: boolean;
  micOpen: boolean;
  level: SharedValue<number>;
  presence: SharedValue<number>;
  start: () => void;
  toggleMute: () => void;
  interrupt: () => void;
  end: () => void;
  sendNow?: () => void;
}

export function useLiveConversation(input: LiveConversationInput): LiveConversation {
  const [state, setState] = useState(CLOSED);
  const [replyHeld, setReplyHeld] = useState(false);
  const inputRef = useRef(input);
  inputRef.current = input;
  const presence = useSharedValue(0);
  const speechLevel = useSharedValue(0);
  const dictationRef = useRef<VoiceDictation | null>(null);
  const [controller] = useState(() =>
    createController({
      input: () => inputRef.current,
      dictation: () => dictationRef.current,
      setState,
      setReplyHeld,
      presence,
      speechLevel,
    }),
  );
  const dictation = useVoiceDictation({
    enabled: input.enabled && input.online && state.open && !state.exit,
    onDraft: controller.hear,
    endsOnPause: true,
    background: input.background,
    retriesFirstStart: input.retriesFirstStart,
  });
  dictationRef.current = dictation;
  const { conversation, channel, deliveries, outboxMessages } = input;
  const available = dictation.available && Boolean(speechNative) && (conversation !== null || channel !== null);

  useEffect(() => {
    controller.followReply({ conversation, channel, deliveries, outboxMessages });
  }, [controller, conversation, channel, deliveries, outboxMessages]);

  const serverId = input.agent?.serverId;
  const agentId = input.agent?.agentId;
  useEffect(
    () =>
      subscribeSpokenReplies((from, event) => {
        if (from === serverId && event.agentId === agentId) controller.spokenReply(event);
      }),
    [controller, serverId, agentId],
  );

  useEffect(() => {
    controller.recognizerPhase(dictation.phase);
  }, [controller, dictation.phase]);

  useEffect(() => {
    controller.connection(input.online);
  }, [controller, input.online]);

  const asking = dictation.phase === "starting";
  useEffect(() => {
    if (state.open && (!input.focused || (!input.foreground && !asking))) controller.end();
  }, [controller, state.open, input.focused, input.foreground, asking]);

  useLiveCallSession(controller, state.open, input.endsOnBack);

  const interruptions = useVoiceSettings((current) => current.interruptions);
  const voiceProcessing = isIOS || interruptions;
  const converses = state.open && (!state.muted || state.phase === "speaking" || replyHeld);
  const onlyMyVoice = useVoiceSettings((current) => current.onlyMyVoice);
  const voiceProfile = useVoiceProfile((current) => current.embedding);
  const profileReady = useVoiceProfile((current) => current.ready);
  const carPlay = useCarPlayConnected();
  const watch = useWatchAudio();
  const carOnlyMyVoice = useVoiceSettings((current) => current.carOnlyMyVoice);
  const carProfile = useCarVoiceProfile((current) => current.embedding);
  const carProfileReady = useCarVoiceProfile((current) => current.ready);
  useEffect(() => {
    if (!state.open || carPlay || watch) return;
    if (!profileReady) void loadVoiceProfile();
    else void applyVoiceProfile(onlyMyVoice ? voiceProfile : null);
  }, [state.open, carPlay, watch, profileReady, onlyMyVoice, voiceProfile]);
  useEffect(() => {
    if (!state.open || !carPlay || watch) return;
    if (!carProfileReady) void loadCarVoiceProfile();
    else void applyVoiceProfile(carOnlyMyVoice ? carProfile : null);
  }, [state.open, carPlay, watch, carProfileReady, carOnlyMyVoice, carProfile]);
  useEffect(() => {
    const module = speechNative;
    if (!converses || !module || !conversationAudioSupported) return;
    module.setConversation(true, voiceProcessing);
    const subscriptions = [
      module.addListener("onCaptureLevel", ({ speaking }) => controller.voice(speaking)),
      module.addListener("onInterruption", controller.interrupted),
      module.addListener("onCaptureEnd", ({ error }) => {
        if (error) supportLog.add("warn", "app", `Voice conversation: the microphone stopped (${error})`);
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
      module.setConversation(false, false);
    };
  }, [controller, converses, voiceProcessing]);

  const holds = state.open && input.background;
  const keepsMicrophone = holds && dictation.capture;
  useEffect(() => {
    if (!holds) return;
    speechNative?.holdAudio?.(true);
    return () => speechNative?.holdAudio?.(false);
  }, [holds]);
  useEffect(() => {
    if (!keepsMicrophone) return;
    speechNative?.keepMicrophone?.(true);
    return () => speechNative?.keepMicrophone?.(false);
  }, [keepsMicrophone]);

  return {
    ...state,
    phase: state.betweenUpdates ? "thinking" : state.phase,
    available,
    micOpen: dictation.phase === "listening",
    level: state.phase === "speaking" ? speechLevel : dictation.level,
    presence,
    start: controller.start,
    toggleMute: controller.toggleMute,
    interrupt: controller.interrupt,
    end: controller.end,
    sendNow: controller.sendNow,
  };
}

export function useLiveCallSession(
  controller: { end: () => void; dispose: () => void },
  open: boolean,
  endsOnBack: boolean,
) {
  const keepAwakeTag = useId();
  useEffect(() => {
    if (!open) return;
    activateKeepAwakeAsync(keepAwakeTag).catch(() => {});
    return () => {
      deactivateKeepAwake(keepAwakeTag).catch(() => {});
    };
  }, [open, keepAwakeTag]);

  useEffect(() => {
    if (!open || !endsOnBack) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      controller.end();
      return true;
    });
    return () => subscription.remove();
  }, [controller, open, endsOnBack]);

  useEffect(() => () => controller.dispose(), [controller]);
}

function createController({
  input,
  dictation,
  setState,
  setReplyHeld,
  presence,
  speechLevel,
}: {
  input: () => LiveConversationInput;
  dictation: () => VoiceDictation | null;
  setState: (change: (current: LiveConversationState) => LiveConversationState) => void;
  setReplyHeld: (held: boolean) => void;
  presence: SharedValue<number>;
  speechLevel: SharedValue<number>;
}) {
  let open = false;
  let exiting = false;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let phase: LiveConversationPhase = "starting";
  let muted = false;
  let heard = "";
  let pending: PendingReply | null = null;
  let reading: ReplyReading | null = null;
  let held = false;
  let betweenUpdates = false;
  let heardPart: string | null = null;
  let readIds: string[] = [];
  let speakerId: string | null = null;
  const readTexts = new Map<string, string>();
  let readUpdates: { turnId: string; ids: Set<string> } | null = null;
  let spokenTurn: SpokenTurn | null = null;
  let spokenFrom: { turnId: string; part: number } | null = null;
  let spokenText = "";
  let readParts: number[] = [];
  let generation = 0;
  let pauseTimer: ReturnType<typeof setTimeout> | null = null;
  let userSpokeAt: number | null = null;
  let heardAt: number | null = null;
  let heardChangedAt = 0;
  let heardSettled: boolean | undefined;
  let late: LateWords | null = null;
  let quietStop = false;
  let answerComplete = false;
  let watching = false;
  let interruption: { reply: string; timer: ReturnType<typeof setTimeout> } | null = null;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  let goodbyeTimer: ReturnType<typeof setTimeout> | null = null;
  let sessionListened = false;
  let cueStarted = false;
  let cueDue = false;
  let previousRecognizerPhase: VoiceDictation["phase"] = "idle";
  let listeningSince: number | null = null;
  let shortListens = 0;
  let startedAt = 0;
  let turns = 0;

  const update = (change: Partial<LiveConversationState>) => setState((current) => ({ ...current, ...change }));
  const setPhase = (next: LiveConversationPhase) => {
    phase = next;
    betweenUpdates = false;
    update({ phase: next, betweenUpdates });
  };
  const setMuted = (next: boolean) => {
    muted = next;
    update({ muted: next });
  };
  const setCaption = (caption: string) => update({ caption });
  const setHeld = (next: boolean) => {
    held = next;
    setReplyHeld(next);
  };

  const turnEndSilence = () => useVoiceSettings.getState().turnPauseMs;
  const hearsVoice = () => conversationAudioSupported && dictation()?.capture === true;

  function stopWatching(): void {
    if (!watching) return;
    watching = false;
    speechNative?.cancelCapture();
  }

  function watchForInterruption(): void {
    const native = speechNative;
    if (watching || muted || !open || exiting || phase !== "speaking" || interruption || goodbyeTimer) return;
    if (!conversationAudioSupported || !useVoiceSettings.getState().interruptions) return;
    const current = dictation();
    if (!native || current?.phase !== "idle" || !current.liveText || !native.conversationDuplex()) return;
    watching = true;
    native.startCapture("monitor").catch(() => {
      watching = false;
    });
  }

  function clearInterruption(): void {
    if (interruption) clearTimeout(interruption.timer);
    interruption = null;
  }

  function replyText(): string {
    if (spokenText) return spokenText;
    return readIds.map((id) => readTexts.get(id) ?? "").join("\n\n");
  }

  function resumeReply(): void {
    if (!interruption) return;
    clearInterruption();
    dictation()?.cancel();
    if (!open || exiting || phase !== "speaking") return;
    supportLog.add("info", "app", "Voice conversation: no words after an interruption, the reply continues");
    continuePlayback();
  }

  function continuePlayback(): void {
    speechNative?.resumePlayback();
    if (!betweenUpdates) speakingPulse(speechLevel);
    watchForInterruption();
  }

  function holdReply(): void {
    if (!conversationAudioSupported || !reading || heardPart === null) {
      stopSpeaking();
      return;
    }
    stopWatching();
    cancelAnimation(speechLevel);
    speechLevel.set(0);
    reading.pause();
    setHeld(true);
  }

  function waitForNextUpdate(): void {
    if (phase !== "speaking" || held) return;
    cancelAnimation(speechLevel);
    speechLevel.set(0);
    betweenUpdates = true;
    update({ betweenUpdates, caption: "" });
  }

  function continueHeldReply(messages: readonly ConversationMessage[]): void {
    const unchanged = messages.every((message) => message.text.startsWith(readTexts.get(message.id)?.trimEnd() ?? ""));
    if (!unchanged) {
      stopSpeaking();
      return;
    }
    setHeld(false);
    setPhase("speaking");
    if (interruption) return;
    setCaption(heardPart ?? "");
    continuePlayback();
  }

  function acceptInterruption(text: string): void {
    clearInterruption();
    cueDue = false;
    supportLog.add("info", "app", "Voice conversation: the user interrupted the reply");
    skipSpokenParts();
    generation += 1;
    clearTimers();
    stopSpeaking();
    pending = null;
    setPhase("listening");
    setSpeaker(null);
    heard = text;
    heardAt = performance.now();
    userSpokeAt = heardAt;
    update({ spoke: true });
    update({ caption: text, error: null });
  }

  function mayEndEarly(text: string): boolean {
    const { channel, agentName } = input();
    return !channel && soundsFinished(text) && !voiceCallEnding(text, agentName);
  }

  function endsEarly(quietMs: number, now: number): boolean {
    if (!mayEndEarly(heard)) return false;
    const pause = turnEndSilence();
    if (heardSettled !== undefined) return heardSettled && quietMs >= finishedTurnPause(pause, SETTLED_TURN_PAUSE_MS);
    return (
      quietMs >= finishedTurnPause(pause, STREAMED_TURN_PAUSE_MS) && now - heardChangedAt >= STREAMED_TEXT_STABLE_MS
    );
  }

  function checkTurnEnd(now: number): void {
    if (phase !== "listening" || !heard.trim() || heardAt === null) return;
    if (now - heardAt >= MAX_TURN_MS) {
      endTurn();
      return;
    }
    if (!hearsVoice()) return;
    const quietMs = now - (userSpokeAt ?? heardAt);
    if (quietMs >= turnEndSilence()) endTurn();
    else if (endsEarly(quietMs, now)) endTurnEarly(userSpokeAt ?? now);
    else if (heardSettled && endsEarly(turnEndSilence(), now)) checkTurnEndAfter(quietMs);
  }

  function checkTurnEndAfter(quietMs: number): void {
    if (pauseTimer) clearTimeout(pauseTimer);
    const wait = finishedTurnPause(turnEndSilence(), SETTLED_TURN_PAUSE_MS) - quietMs;
    pauseTimer = setTimeout(() => checkTurnEnd(performance.now()), Math.max(0, Math.ceil(wait)));
  }

  function endTurnEarly(spokeAt: number): void {
    const text = heard.trim();
    if (!dictation()?.split()) return;
    clearTimers();
    void haptics.selection();
    const until = spokeAt + turnEndSilence();
    late = { until, limit: performance.now() + LATE_WORDS_LIMIT_MS, voiced: 0, ending: false, timer: null };
    waitForLateWords(late);
    setPhase("sending");
    deliver(text);
  }

  function waitForLateWords(current: LateWords): void {
    if (current.timer) clearTimeout(current.timer);
    current.timer = setTimeout(
      () => {
        if (late === current) stopLateWords();
      },
      Math.max(0, Math.min(current.until, current.limit) - performance.now()),
    );
  }

  function forgetLateWords(): void {
    if (late?.timer) clearTimeout(late.timer);
    late = null;
  }

  function stopLateWords(): void {
    const current = late;
    if (!current) return;
    if (current.ending) {
      if (muted) followWithoutLateWords(current);
      return;
    }
    if (current.timer) clearTimeout(current.timer);
    current.ending = true;
    quietStop = true;
    const finished = dictation()?.finish(true);
    if (finished && phase === "thinking" && !muted && current.voiced >= LATE_WORDS_VOICED_FRAMES)
      void finished.then(() => followWithoutLateWords(current));
    else followWithoutLateWords(current);
  }

  function followWithoutLateWords(current: LateWords): void {
    if (late !== current) return;
    forgetLateWords();
    if (phase === "thinking") followReply();
  }

  function waitsForLateWords(): boolean {
    if (!late) return false;
    if (late.voiced >= LATE_WORDS_VOICED_FRAMES) return true;
    return !(useVoiceSettings.getState().interruptions && speechNative?.conversationDuplex() === true);
  }

  function skipSpokenParts(): void {
    if (!spokenTurn) return;
    const { turnId } = spokenTurn;
    spokenFrom = { turnId, part: spokenTurn.parts.length };
    const { conversation, provider } = input();
    const notes = (conversation?.messages ?? []).filter((message) => isProgressUpdate(message, turnId, provider));
    const known = readUpdates?.turnId === turnId ? readUpdates.ids : [];
    readUpdates = { turnId, ids: new Set([...known, ...notes.map((message) => message.id)]) };
  }

  function completeAnswer(): void {
    if (phase === "speaking") pending = null;
    else answerComplete = true;
  }

  function stopUnheardAnswer(): void {
    for (const id of readIds) readUpdates?.ids.delete(id);
    stopSpeaking();
  }

  function continueTurn(text: string): void {
    forgetLateWords();
    supportLog.add("info", "app", "Voice conversation: the user continued after the turn was sent");
    skipSpokenParts();
    generation += 1;
    clearTimers();
    stopSpeaking();
    pending = null;
    cueDue = false;
    setPhase("listening");
    setSpeaker(null);
    heard = text;
    heardAt = performance.now();
    heardChangedAt = heardAt;
    userSpokeAt = heardAt;
    update({ caption: text, error: null, spoke: true });
  }

  function hearLateWords(current: LateWords, text: string, settled: boolean | undefined): void {
    if (dictation()?.capture && current.voiced < LATE_WORDS_VOICED_FRAMES) return;
    const letters = comparableWords(text).replace(/ /g, "").length;
    if (letters < (waitsForLateWords() ? 1 : INTERRUPTION_MIN_LETTERS)) return;
    continueTurn(text);
    heardSettled = settled;
    waitForPause(text);
  }

  function waitForPause(text: string): void {
    if (hearsVoice()) return;
    if (pauseTimer) clearTimeout(pauseTimer);
    pauseTimer = null;
    if (!text.trim()) return;
    const pause = turnEndSilence();
    const early = mayEndEarly(text);
    const heardWordsAt = performance.now();
    pauseTimer = setTimeout(
      () => {
        if (early) endTurnEarly(heardWordsAt);
        else endTurn();
      },
      early ? finishedTurnPause(pause, RECOGNIZER_TURN_PAUSE_MS) : pause,
    );
  }

  function clearTimers(): void {
    if (pauseTimer) clearTimeout(pauseTimer);
    if (graceTimer) clearTimeout(graceTimer);
    if (goodbyeTimer) clearTimeout(goodbyeTimer);
    pauseTimer = null;
    graceTimer = null;
    goodbyeTimer = null;
  }

  function stopSpeaking(): void {
    stopWatching();
    cancelAnimation(speechLevel);
    speechLevel.set(0);
    reading?.stop();
    reading = null;
    heardPart = null;
    if (held) setHeld(false);
    readIds = [];
    readTexts.clear();
    spokenText = "";
    readParts = [];
    answerComplete = false;
  }

  function drop(): void {
    skipSpokenParts();
    generation += 1;
    clearInterruption();
    clearTimers();
    stopSpeaking();
    pending = null;
  }

  function releaseDictation(): void {
    if (!late && !quietStop) return;
    forgetLateWords();
    quietStop = false;
    dictation()?.cancel(true);
  }

  function listen(): void {
    const recognizing = interruption !== null && dictation()?.phase !== "idle";
    if (watching && dictation()?.capture && !muted && open) watching = false;
    if (phase === "thinking" || phase === "speaking") cueDue = true;
    drop();
    releaseDictation();
    heard = "";
    heardSettled = undefined;
    heardAt = null;
    userSpokeAt = null;
    update({ spoke: false });
    setPhase("listening");
    setCaption("");
    setSpeaker(null);
    if (muted || !open || recognizing) return;
    sessionListened = false;
    if (!dictation()?.start("")) setMuted(true);
  }

  function endTurn(): void {
    if (!open || phase !== "listening") return;
    clearTimers();
    setPhase("sending");
    const own = generation;
    void dictation()
      ?.finish()
      .then(() => {
        if (own === generation && open) deliver(heard.trim());
      });
  }

  function deliver(text: string): void {
    if (!text) {
      listen();
      return;
    }
    const ending = voiceCallEnding(text, input().agentName);
    if (ending) {
      leave(text, ending);
      return;
    }
    const message = input().send(text);
    if (!message) {
      cueDue = true;
      listen();
      update({ caption: text, error: currentText().t("mobile.chat.liveVoice.notSent") });
      return;
    }
    turns += 1;
    const room = input().channel;
    pending = {
      clientMessageId: message.clientMessageId,
      messageId: message.messageId,
      turnId: null,
      endedAt: null,
      channel: room
        ? {
            known: new Set(room.messages.map((entry) => entry.id)),
            knownTasks: new Set(room.tasks.map((task) => task.id)),
            namedId: message.target.kind === "channel" ? message.target.recipientAgentId : null,
          }
        : null,
    };
    setPhase("thinking");
    update({ caption: text, error: null });
    followReply();
  }

  function leave(text: string, ending: VoiceCallEnding): void {
    pending = null;
    setPhase("thinking");
    update({ caption: text, error: null });
    const own = generation;
    const finish = () => {
      if (own === generation) end();
    };
    goodbyeTimer = setTimeout(finish, GOODBYE_LIMIT_MS);
    reading = readReply(
      ending.goodbye,
      {
        onPart: (part) => {
          if (own !== generation) return;
          setPhase("speaking");
          speakingPulse(speechLevel);
          setCaption(part);
        },
        onDone: finish,
        onError: finish,
      },
      undefined,
      isSpeechLanguage(ending.language) ? ending.language : undefined,
    );
  }

  function openReading(): ReplyReading {
    if (!reading) {
      const own = generation;
      const handlers = {
        onPart: (part: string) => {
          if (own !== generation) return;
          heardPart = part;
          if (held) return;
          if (phase !== "speaking" || betweenUpdates) {
            if (pauseTimer) clearTimeout(pauseTimer);
            pauseTimer = null;
            setPhase("speaking");
            if (answerComplete) pending = null;
            if (!interruption) speakingPulse(speechLevel);
            stopLateWords();
            watchForInterruption();
          }
          if (!interruption) setCaption(part);
        },
        onPartDone: () => {
          if (own === generation && held) stopSpeaking();
        },
        onCaughtUp: () => {
          if (own !== generation || held) return;
          waitForNextUpdate();
          followReply();
        },
        onDone: () => {
          if (own !== generation || !open) return;
          if (held) stopSpeaking();
          else listen();
        },
        onError: (failure: ReplyVoiceFailure, reason: string | null) => {
          if (own !== generation || !open) return;
          if (held) {
            stopSpeaking();
            return;
          }
          listen();
          update({ error: replyVoiceFailureText(failure, reason) });
        },
      };
      reading = streamReply(handlers, undefined, undefined, true);
    }
    return reading;
  }

  function readAnswer(answer: ConversationMessage, complete: boolean, settled = false): void {
    if (held) stopSpeaking();
    const voice = openReading();
    if (!readTexts.has(answer.id)) readIds.push(answer.id);
    readTexts.set(answer.id, answer.text);
    voice.update(replyText(), complete, settled && readIds.at(-1) === answer.id);
    if (complete) completeAnswer();
  }

  function voiceIsBehind(): boolean {
    return reading !== null && !held && !reading.caughtUp();
  }

  function readSpokenTurn(turn: SpokenTurn, answer: ConversationMessage | null, active: boolean): boolean {
    if (turn.broken && !spokenText) return false;
    const firstPart = spokenFrom?.turnId === turn.turnId ? spokenFrom.part : 0;
    const newest = turn.parts.findLastIndex((part) => speechTextFromMarkdown(part.text));
    if (newest >= firstPart && newest > (readParts.at(-1) ?? -1) && !(active && voiceIsBehind()))
      readParts.push(newest);
    const { settled, all, last } = spokenMarkdown(turn.parts.filter((_, index) => readParts.includes(index)));
    if (!all) return false;
    const voice = openReading();
    if (answer) {
      spokenText = withWholeAnswer(all, last, answer.text);
      voice.update(spokenText, true);
      completeAnswer();
      return true;
    }
    spokenText = all;
    if (settled) voice.update(settled, false, true);
    if (all !== settled) voice.update(all, false);
    return true;
  }

  function readNewestUpdate(
    messages: readonly ConversationMessage[],
    turnId: string,
    knownIds: Set<string>,
    answer: ConversationMessage | undefined,
    active: boolean,
  ): void {
    const { provider } = input();
    const isUpdate = (message: ConversationMessage) => isProgressUpdate(message, turnId, provider);
    const newest = messages.findLast(
      (message) => (message === answer || isUpdate(message)) && speechTextFromMarkdown(message.text),
    );
    for (const update of messages) {
      if (knownIds.has(update.id) || !isUpdate(update)) continue;
      const started = readTexts.has(update.id);
      if (update === newest && !started && active && voiceIsBehind()) return;
      knownIds.add(update.id);
      if (update === newest || started) readAnswer(update, false, true);
    }
  }

  function endWithoutAnswer(): void {
    if (!reading || held) {
      listen();
      return;
    }
    completeAnswer();
    reading.update(replyText(), true);
  }

  function followReply(
    {
      conversation,
      channel,
      deliveries,
      outboxMessages,
    }: Pick<LiveConversationInput, "conversation" | "channel" | "deliveries" | "outboxMessages"> = input(),
  ): void {
    const current = pending;
    if (!current || (phase !== "thinking" && phase !== "speaking")) return;
    if (phase === "thinking" && !reading && waitsForLateWords()) return;
    const outboxMessage = outboxMessages.find((message) => message.clientMessageId === current.clientMessageId);
    if (outboxMessage && (outboxMessage.state === "failed" || outboxMessage.returned || outboxMessage.stopped)) {
      listen();
      update({ caption: outboxMessage.text, error: currentText().t("mobile.chat.liveVoice.notSent") });
      return;
    }
    if (current.channel) {
      if (channel) followChannelReply(current.channel, channel);
      return;
    }
    if (!conversation) return;
    current.messageId = outboxMessage?.messageId ?? current.messageId;
    const latestTurnId = current.messageId ? liveReplyTurn(conversation.messages, deliveries, current.messageId) : null;
    const hasAnswer =
      readIds.length > 0 ||
      (current.turnId !== null && latestTurnAnswer(conversation.messages, current.turnId) !== undefined);
    if (latestTurnId && latestTurnId !== current.turnId && !hasAnswer) {
      current.turnId = latestTurnId;
      current.endedAt = null;
      if (graceTimer) clearTimeout(graceTimer);
      graceTimer = null;
    }
    const turnId = current.turnId;
    const active = turnId !== null && conversation.activeTurnId === turnId;
    if (turnId && spokenTurn?.turnId === turnId && readIds.length === 0) {
      const latest = active ? undefined : latestTurnAnswer(conversation.messages, turnId);
      const answer = latest && isAgentAnswer(latest) && latest.status !== "streaming" ? latest : null;
      if (readSpokenTurn(spokenTurn, answer, active)) {
        if (answer || active || latest) forgetGrace(current);
        else waitForAnswer(current);
        return;
      }
      if (active && !spokenTurn.broken) {
        forgetGrace(current);
        return;
      }
    }
    const provider = input().provider;
    const becameStep = readIds.some(
      (id) =>
        !readUpdates?.ids.has(id) &&
        !conversation.messages.some(
          (message) =>
            message.id === id &&
            message.turnId === turnId &&
            (isAgentAnswer(message) || isProgressUpdate(message, turnId, provider)),
        ),
    );
    if (held && !becameStep) continueHeldReply(conversation.messages);
    else if (becameStep && !held) {
      holdReply();
      if (phase === "speaking") {
        setPhase("thinking");
        setCaption("");
      }
    }
    const answer = turnId ? latestTurnAnswer(conversation.messages, turnId) : undefined;
    if (turnId && readUpdates?.turnId !== turnId) readUpdates = { turnId, ids: new Set() };
    const spokenAnswer = answer?.status === "streaming" || answer?.status === "completed" ? answer : undefined;
    if (turnId && readUpdates) readNewestUpdate(conversation.messages, turnId, readUpdates.ids, spokenAnswer, active);
    if (spokenAnswer) {
      forgetGrace(current);
      if (provider === "grok" && spokenAnswer.status === "streaming") return;
      if (active && !readTexts.has(spokenAnswer.id) && voiceIsBehind()) return;
      const completed = spokenAnswer.status === "completed";
      readAnswer(spokenAnswer, completed && !active, completed);
      return;
    }
    if (answer) {
      endWithoutAnswer();
      return;
    }
    if (!turnId || active) {
      forgetGrace(current);
      return;
    }
    waitForAnswer(current);
  }

  function waitForAnswer(current: PendingReply): void {
    if (current.endedAt !== null) return;
    current.endedAt = Date.now();
    const own = generation;
    graceTimer = setTimeout(() => {
      if (own === generation && pending === current) endWithoutAnswer();
    }, REPLY_GRACE_MS);
  }

  function forgetGrace(current: PendingReply): void {
    current.endedAt = null;
    if (graceTimer) clearTimeout(graceTimer);
    graceTimer = null;
  }

  function recognizerPhase(next: VoiceDictation["phase"]): void {
    const before = previousRecognizerPhase;
    previousRecognizerPhase = next;
    if (next === "idle") {
      quietStop = false;
      if (late) followWithoutLateWords(late);
    }
    if (next === "listening") {
      sessionListened = true;
      listeningSince ??= performance.now();
      if (cueDue && open && !exiting && !muted && phase === "listening") {
        cueDue = false;
        if (voiceCuesOn()) {
          cueStarted = true;
          void playVoiceCue("start", "echo-cancelled");
        }
      }
    }
    if (next === "idle" && phase === "speaking") watchForInterruption();
    if (next !== "idle" || before === "idle") return;
    const listened = listeningSince === null ? 0 : performance.now() - listeningSince;
    listeningSince = null;
    if (!open || exiting || phase !== "listening" || muted || !input().online) return;
    if (heard.trim()) {
      shortListens = 0;
      clearTimers();
      setPhase("sending");
      deliver(heard.trim());
      return;
    }
    shortListens = listened < SHORT_LISTEN_MS ? shortListens + 1 : 0;
    if (shortListens >= SHORT_LISTEN_LIMIT) {
      supportLog.add("warn", "app", "Voice conversation: the microphone stopped 3 times in a row, muted");
      shortListens = 0;
      setMuted(true);
    } else if (sessionListened && input().enabled && input().foreground) listen();
    else setMuted(true);
  }

  function setSpeaker(agentId: string | null): void {
    if (speakerId === agentId) return;
    speakerId = agentId;
    update({ speakerId });
  }

  function followChannelReply(sent: NonNullable<PendingReply["channel"]>, channel: LiveChannel): void {
    const assignee = channel.tasks.find((task) => !sent.knownTasks.has(task.id) && task.ownerAgentId)?.ownerAgentId;
    if (assignee && phase === "thinking") setSpeaker(assignee);
    const entry = channel.messages.find(
      (candidate) =>
        !sent.known.has(candidate.id) &&
        candidate.author.kind === "agent" &&
        (sent.namedId === null || candidate.author.id === sent.namedId) &&
        isAgentAnswer(candidate.message),
    );
    if (!entry) return;
    setSpeaker(entry.author.id);
    const { status } = entry.message;
    if (status === "streaming" || status === "completed") readAnswer(entry.message, status === "completed");
    else listen();
  }

  function connection(online: boolean): void {
    if (!open || exiting || goodbyeTimer) return;
    if (!online && phase !== "offline") {
      drop();
      dictation()?.cancel();
      setPhase("offline");
      setCaption("");
      update({ error: currentText().t("mobile.chat.liveVoice.offline") });
    } else if (online && phase === "offline") {
      update({ error: null });
      listen();
    }
  }

  function closed(): void {
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = null;
    if (!exiting) return;
    forgetLateWords();
    open = false;
    exiting = false;
    setState(() => CLOSED);
  }

  function end(): void {
    if (!open || exiting) return;
    exiting = true;
    drop();
    dictation()?.cancel();
    if (cueStarted && voiceCuesOn()) void playVoiceCue("end", "separate");
    update({ exit: "cancel" });
    void haptics.selection();
    mobileAnalytics.track("voice_conversation_action", {
      action: "end",
      server_kind: "remote",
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
    hear(text: string, settled?: boolean): void {
      if (late && open && !exiting && phase === "thinking") {
        hearLateWords(late, text, settled);
        return;
      }
      if (interruption) {
        if (interruptsReply(text, interruption.reply)) acceptInterruption(text);
        return;
      }
      if (!open || (phase !== "listening" && phase !== "sending")) return;
      const changed = text.trim() !== heard.trim();
      heard = text;
      heardSettled = settled;
      update({ caption: text });
      if (phase === "sending" || (!changed && !settled)) return;
      const now = performance.now();
      if (changed) heardChangedAt = now;
      heardAt = text.trim() ? (heardAt ?? now) : null;
      if (changed) waitForPause(text);
      checkTurnEnd(now);
    },
    voice(speaking: boolean): void {
      if (late && open && !exiting && !muted && phase === "thinking") {
        if (!speaking || late.ending) return;
        late.voiced += 1;
        if (late.voiced === LATE_WORDS_VOICED_FRAMES) {
          late.limit = performance.now() + MAX_TURN_MS;
          if (reading) stopUnheardAnswer();
        }
        late.until = performance.now() + turnEndSilence();
        waitForLateWords(late);
        return;
      }
      if (!open || exiting || muted || phase !== "listening" || interruption) return;
      const now = performance.now();
      if (speaking) {
        if (userSpokeAt === null) update({ spoke: true });
        userSpokeAt = now;
        if (heardSettled) heardSettled = false;
      }
      checkTurnEnd(now);
    },
    interrupted(): void {
      if (!open || exiting || phase !== "speaking" || !watching || interruption) {
        if (!held) speechNative?.resumePlayback();
        return;
      }
      watching = false;
      cancelAnimation(speechLevel);
      speechLevel.set(0);
      void haptics.impact("light");
      interruption = { reply: replyText(), timer: setTimeout(resumeReply, INTERRUPTION_CONFIRM_MS) };
      if (!dictation()?.capture) speechNative?.cancelCapture();
      if (!dictation()?.start("")) resumeReply();
    },
    followReply,
    spokenReply(event: SpokenReplyEvent): void {
      if (!open || exiting) return;
      spokenTurn = withSpokenReply(spokenTurn, event);
      if (pending) forgetGrace(pending);
      followReply();
    },
    recognizerPhase,
    connection,
    start(): void {
      const { conversation, channel, enabled, online } = input();
      if (open || !speechNative || (!conversation && !channel) || !enabled) return;
      open = true;
      exiting = false;
      muted = false;
      cueStarted = false;
      cueDue = true;
      prepareReplyVoice();
      startedAt = performance.now();
      turns = 0;
      setState(() => ({ ...CLOSED, open: true }));
      void haptics.impact("light");
      mobileAnalytics.track("voice_conversation_action", {
        action: "start",
        server_kind: "remote",
        result: "succeeded",
      });
      presence.set(withTiming(1, PRESENCE_OPEN));
      if (online) listen();
      else {
        phase = "listening";
        connection(false);
      }
    },
    toggleMute(): void {
      if (!open || exiting) return;
      setMuted(!muted);
      void haptics.selection();
      if (muted && held) stopSpeaking();
      if (phase === "speaking") {
        if (muted) {
          if (interruption) resumeReply();
          stopWatching();
        } else watchForInterruption();
      }
      if (muted) stopLateWords();
      if (phase !== "listening") return;
      if (muted) {
        generation += 1;
        clearTimers();
        dictation()?.cancel();
        heard = "";
        setCaption("");
      } else {
        update({ error: null });
        listen();
      }
    },
    sendNow(): void {
      if (!open || exiting || muted || phase !== "listening") return;
      if (!heard.trim() && userSpokeAt === null) return;
      void haptics.impact("light");
      supportLog.add("info", "app", "Voice conversation: the user sent the turn by hand");
      endTurn();
    },
    interrupt(): void {
      if (!open || exiting || (phase !== "thinking" && phase !== "speaking")) return;
      if (goodbyeTimer) {
        end();
        return;
      }
      void haptics.impact("light");
      listen();
      cueDue = false;
    },
    end,
    dispose(): void {
      if (closeTimer) clearTimeout(closeTimer);
      if (open) stopSpeaking();
      generation += 1;
      clearInterruption();
      clearTimers();
      forgetLateWords();
      open = false;
    },
  };
}
