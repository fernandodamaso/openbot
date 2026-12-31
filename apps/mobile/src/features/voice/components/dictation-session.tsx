import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { useChannel } from "@/features/channels/components/use-channels";
import { channelRecipient } from "@/features/channels/model/channel-draft";
import { openDictationSettings } from "@/features/chat/components/use-composer-dictation";
import { useVoiceDictation, useVoiceDictationAvailable } from "@/features/chat/components/use-voice-dictation";
import { useOutbox } from "@/features/chat/context/outbox-context";
import { appendComposerDraft, getComposerDraft, setComposerDraft } from "@/features/chat/model/composer-drafts";
import { type OutboxTarget, outboxTargetKey } from "@/features/chat/model/outbox";
import { useAgentAccessLevels } from "@/features/servers/model/use-server-roles";
import { useDictationLanguage } from "@/features/settings/model/dictation-language";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import {
  closeDictation,
  type DictationRequest,
  type DictationStage,
  publishDictation,
  publishDictationDisplay,
  sendFromComposer,
  useDictation,
} from "../model/dictation";
import { isLocalRecognition, useLocalModelKnown } from "../model/recognition-models";
import { speechNative } from "../model/speech-native";
import { useVoiceCall, type VoiceCallDisplay, voiceCallRunsInBackground } from "../model/voice-call";
import { useVoiceServer } from "../model/voice-server";
import { useVoiceSettings } from "../model/voice-settings";
import { createDictationController, type DictationController } from "./dictation-controller";
import { speakerOf } from "./voice-call-session";

const READY_LIMIT_MS = 30_000;
const NO_IDS: readonly string[] = [];

export function DictationSession({ request }: { request: DictationRequest }) {
  return request.target.kind === "agent" ? (
    <AgentDictation request={request} />
  ) : (
    <ChannelDictation request={request} />
  );
}

function AgentDictation({ request }: { request: DictationRequest }) {
  const { serverId, id: agentId } = request.target;
  const agent = useMobileWorkspaceSelector((current) =>
    current.agents.find((item) => item.id === agentId && item.serverId === serverId),
  );
  const access = useAgentAccessLevels(serverId).level(agentId);
  const speaker = useMemo(() => speakerOf(agent), [agent]);
  const name = agent?.name ?? request.name ?? "";
  const display = useMemo(() => ({ name, speaker, agentIds: NO_IDS, threadIds: NO_IDS }), [name, speaker]);
  const outboxTarget = useCallback((): OutboxTarget => ({ kind: "agent", serverId, agentId }), [serverId, agentId]);
  return (
    <DictationRunner
      request={request}
      display={display}
      viewOnly={access === "view" || access === "none"}
      outboxTarget={outboxTarget}
    />
  );
}

function ChannelDictation({ request }: { request: DictationRequest }) {
  const { serverId, id: channelId } = request.target;
  const state = useChannel(serverId, channelId);
  const channel = state.summary ?? state.page?.channel;
  const members = channel?.members;
  const speakerId = channel?.leadAgentId ?? members?.[0]?.agentId ?? null;
  const agent = useMobileWorkspaceSelector((current) =>
    speakerId ? current.agents.find((item) => item.id === speakerId && item.serverId === serverId) : undefined,
  );
  const speaker = useMemo(() => speakerOf(agent), [agent]);
  const name = channel?.name ?? request.name ?? "";
  const display = useMemo(() => ({ name, speaker, agentIds: NO_IDS, threadIds: NO_IDS }), [name, speaker]);
  const outboxTarget = useCallback(
    (text: string): OutboxTarget => ({
      kind: "channel",
      serverId,
      channelId,
      recipientAgentId: channelRecipient(text, members ?? []),
    }),
    [serverId, channelId, members],
  );
  return <DictationRunner request={request} display={display} viewOnly={false} outboxTarget={outboxTarget} />;
}

function useRecognitionKnown(): boolean {
  const settingsReady = useVoiceSettings((state) => state.ready);
  const languageReady = useDictationLanguage((state) => state.ready);
  const recognition = useVoiceSettings((state) => state.recognition);
  const local = isLocalRecognition(recognition);
  const localKnown = useLocalModelKnown(local ? recognition : "parakeet");
  const serverKnown = useVoiceServer((state) => state.server !== null);
  if (!settingsReady || !languageReady) return false;
  if (local) return localKnown;
  return recognition !== "voice-server" || serverKnown;
}

function DictationRunner({
  request,
  display,
  viewOnly,
  outboxTarget,
}: {
  request: DictationRequest;
  display: VoiceCallDisplay;
  viewOnly: boolean;
  outboxTarget: (text: string) => OutboxTarget;
}) {
  const { store } = useOutbox();
  const [stage, setStage] = useState<DictationStage>("recording");
  const [muted, setMuted] = useState(false);
  const targetRef = useRef(outboxTarget);
  targetRef.current = outboxTarget;
  const controllerRef = useRef<DictationController | null>(null);
  const hear = useCallback((draft: string) => controllerRef.current?.hear(draft), []);
  const dictation = useVoiceDictation({
    enabled: true,
    onDraft: hear,
    background: voiceCallRunsInBackground,
    readRetryDraft: () => controllerRef.current?.retryDraft() ?? getComposerDraft(request.target),
  });
  const recorder = useRef(dictation);
  recorder.current = dictation;
  const [controller] = useState(() => {
    const { target, key, source } = request;
    let onStart = request.onStart;
    return createDictationController({
      source,
      restarts: voiceCallRunsInBackground,
      recorder: () => recorder.current,
      delivery: {
        watch: store.subscribe,
        ids: () =>
          store
            .snapshot()
            .messages.filter((message) => outboxTargetKey(message.target) === key)
            .map((message) => message.clientMessageId),
        state: (id) => {
          const message = store.snapshot().messages.find((item) => item.clientMessageId === id);
          if (!message || message.state === "sent") return "sent";
          return message.state === "failed" ? "failed" : "pending";
        },
      },
      holdAudio: (active) => {
        if (voiceCallRunsInBackground) speechNative?.holdAudio?.(active);
      },
      keepMicrophone: (active) => {
        if (voiceCallRunsInBackground) speechNative?.keepMicrophone?.(active);
      },
      readDraft: () => getComposerDraft(target),
      writeDraft: (text) => setComposerDraft(target, text),
      keepWords: (text) => appendComposerDraft(target, text),
      addMessage: (text) =>
        store.add(targetRef.current(text), { text, replyToMessageId: null, files: [] }).clientMessageId,
      sendFromComposer: () => sendFromComposer(key),
      onStart: (result) => {
        onStart?.(result);
        onStart = null;
      },
      onStage: setStage,
      onMuted: setMuted,
      close: () => closeDictation(request.id),
    });
  });
  controllerRef.current = controller;

  const known = useRecognitionKnown();
  const available = useVoiceDictationAvailable();
  const ready = request.source === "composer" || known;
  const begun = useRef(false);
  useEffect(() => {
    if (begun.current || !ready) return;
    begun.current = true;
    if (viewOnly) controller.abandon("view-only");
    else if (available) controller.start();
    else {
      controller.abandon("unavailable");
      if (AppState.currentState === "active") openDictationSettings();
    }
  }, [controller, ready, viewOnly, available]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!begun.current) controller.abandon("not-ready");
    }, READY_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [controller]);

  useEffect(() => {
    const subscription = speechNative?.addListener("onCaptureEnd", ({ error }) =>
      controller.captureEnded(error ?? null),
    );
    return () => subscription?.remove();
  }, [controller]);
  const { phase, level } = dictation;
  useEffect(() => controller.recorderPhase(phase), [controller, phase]);
  useEffect(() => () => controller.dispose(), [controller]);

  const live = useMemo(
    () => ({
      stage,
      phase,
      muted,
      level,
      toggleMute: controller.toggleMute,
      cancel: controller.cancel,
      send: controller.send,
      keep: controller.keep,
      finishDraft: controller.finishDraft,
    }),
    [stage, phase, muted, level, controller],
  );
  useEffect(() => publishDictation(request.id, live), [request.id, live]);
  useEffect(() => publishDictationDisplay(request.id, display), [request.id, display]);

  const sendWanted = useDictation((state) => state.sendWanted);
  useEffect(() => {
    if (!sendWanted) return;
    useDictation.setState({ sendWanted: false });
    controller.send();
  }, [controller, sendWanted]);
  const replaced = useDictation((state) => state.queued !== null);
  const calling = useVoiceCall((state) => state.request !== null);
  useEffect(() => {
    if (replaced || calling) void controller.keep();
  }, [controller, replaced, calling]);

  const keepAwakeTag = useId();
  const recording = stage === "recording";
  useEffect(() => {
    if (!recording) return;
    activateKeepAwakeAsync(keepAwakeTag).catch(() => {});
    return () => {
      deactivateKeepAwake(keepAwakeTag).catch(() => {});
    };
  }, [recording, keepAwakeTag]);

  return null;
}
