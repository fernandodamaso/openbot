import {
  WATCH_VOICE_CAPTION_LIMIT,
  type WatchVoicePhase,
  type WatchVoiceRequest,
} from "@openbot/contracts/watch-voice";
import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { liveVoicePhase } from "@/features/chat/components/composer-voice";
import { useActiveRecognition, useVoiceDictationAvailable } from "@/features/chat/components/use-voice-dictation";
import type { LiveConversationPhase } from "@/features/chat/model/live-conversation";
import { useAgentAccess } from "@/features/shortcuts/shortcut-voice-call";
import { useLiveVoiceMode } from "@/features/voice/model/live-voice-mode";
import { loadVoice } from "@/features/voice/model/load-voice";
import { replyVoiceReady } from "@/features/voice/model/reply-voice";
import { replyVoiceMissingText } from "@/features/voice/model/reply-voice-missing";
import { useSupertonicModel } from "@/features/voice/model/supertonic-model";
import { beginVoiceCall, closeVoiceCall, useVoiceCall } from "@/features/voice/model/voice-call";
import { useVoiceSettings } from "@/features/voice/model/voice-settings";
import { showWatchVoiceNotice, useWatchVoiceNotice } from "@/features/voice/model/watch-audio";
import { endWatchWake, startWatchWake } from "@/features/watch/model/watch-awake";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import { isIOS } from "@/shared/lib/platform";
import { speechRecognition } from "@/shared/lib/speech-recognition";
import { currentText, useText } from "@/shared/lib/text";
import { endWatchVoice, sendWatchVoice, setWatchVoiceHandler, watchVoiceSupported } from "./watch-native";

const READY_LIMIT_MS = 15_000;
const CHANNEL_RETRY_MS = 500;

type StartRequest = Extract<WatchVoiceRequest, { type: "start" }>;

const WATCH_PHASES: Record<LiveConversationPhase, WatchVoicePhase> = {
  starting: "starting",
  listening: "listening",
  sending: "thinking",
  thinking: "thinking",
  speaking: "speaking",
  offline: "offline",
};

function watchCaption(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= WATCH_VOICE_CAPTION_LIMIT) return trimmed;
  const tail = trimmed.slice(-WATCH_VOICE_CAPTION_LIMIT);
  return tail.slice(tail.indexOf(" ") + 1);
}

function watchCall() {
  const { request, live } = useVoiceCall.getState();
  return request?.audio === "watch" ? { request, live } : null;
}

function endWatchCall(): void {
  const current = watchCall();
  if (!current) return;
  if (current.live?.open && !current.live.exit) current.live.end();
  else if (!current.live?.exit) closeVoiceCall(current.request.id);
}

async function canUseSystemRecognizer(): Promise<boolean> {
  if (!speechRecognition) return false;
  const permission = isIOS
    ? await speechRecognition.getSpeechRecognizerPermissionsAsync()
    : await speechRecognition.getMicrophonePermissionsAsync();
  return permission.granted;
}

export function WatchVoiceSync(): ReactNode {
  return watchVoiceSupported ? <WatchVoiceLink /> : null;
}

function WatchVoiceLink(): ReactNode {
  const [call, setCall] = useState<StartRequest | null>(null);
  const callRef = useRef(call);

  const forget = useCallback((): StartRequest | null => {
    const current = callRef.current;
    if (!current) return null;
    callRef.current = null;
    setCall(null);
    endWatchWake();
    return current;
  }, []);

  const finish = useCallback(
    (error: string | null) => {
      const current = forget();
      if (!current) return;
      sendWatchVoice({ type: "ended", call: current.call, error });
      endWatchVoice();
    },
    [forget],
  );

  useEffect(
    () =>
      setWatchVoiceHandler({
        request(request) {
          if (request.type === "start") {
            endWatchCall();
            if (callRef.current) endWatchWake();
            startWatchWake();
            loadVoice();
            callRef.current = request;
            setCall(request);
            return;
          }
          if (request.call !== callRef.current?.call) return;
          const live = watchCall()?.live;
          switch (request.type) {
            case "mute":
              if (live?.open && live.muted !== request.muted) live.toggleMute();
              return;
            case "interrupt":
              live?.interrupt();
              return;
            case "sendNow":
              live?.sendNow?.();
              return;
            case "end":
              endWatchCall();
              finish(null);
          }
        },
        closed() {
          endWatchCall();
          forget();
        },
      }),
    [finish, forget],
  );

  useEffect(
    () => () => {
      endWatchCall();
      finish(null);
    },
    [finish],
  );

  return call ? <WatchCall key={call.call} call={call} finish={finish} /> : null;
}

function useChannelKnown(id: string | null, serverId: string, connected: boolean): boolean {
  const { channelStore } = useMobileWorkspaceActions();
  const state = useSyncExternalStore(
    useCallback((notify) => channelStore.subscribe(serverId, notify), [channelStore, serverId]),
    () => channelStore.get(serverId),
  );
  const found = state.channels.some((channel) => channel.id === id);
  const [read, setRead] = useState(false);
  const reads = id !== null && !found && !read && connected && state.supported;
  useEffect(() => {
    if (!reads) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const readList = async () => {
      const fresh = await channelStore.readFreshList(serverId);
      if (cancelled) return;
      if (fresh) setRead(true);
      else timer = setTimeout(() => void readList(), CHANNEL_RETRY_MS);
    };
    void readList();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [reads, channelStore, serverId]);
  return found || read;
}

function WatchCall({ call, finish }: { call: StartRequest; finish: (error: string | null) => void }) {
  const { serverId, id, kind } = call;
  const { t } = useText();
  const actions = useMobileWorkspaceActions();
  const agentLoaded = useMobileWorkspaceSelector((current) =>
    current.agents.some((agent) => agent.id === id && agent.serverId === serverId),
  );
  const server = useMobileWorkspaceSelector((current) => current.servers.find((item) => item.id === serverId));
  const online = showsOnline(server);
  const connected = server?.state === "online";
  const channelKnown = useChannelKnown(kind === "channel" ? id : null, serverId, connected);
  const access = useAgentAccess(serverId, kind === "agent" ? id : "");
  const liveMode = useLiveVoiceMode(serverId);
  const recognition = useActiveRecognition();
  const dictationAvailable = useVoiceDictationAvailable();
  const settingsReady = useVoiceSettings((state) => state.ready);
  const replyModelKnown = useSupertonicModel((state) => state.phase !== "unknown");
  const targetKnown = kind === "channel" ? channelKnown : agentLoaded && access.known;
  const ready = targetKnown && online && settingsReady && replyModelKnown;
  const mode = kind === "agent" && liveMode ? liveMode : "phone";
  const [started, setStarted] = useState(false);
  const startedRef = useRef(false);

  useEffect(() => {
    if (started) return;
    sendWatchVoice({
      type: "state",
      call: call.call,
      phase: "starting",
      muted: false,
      engine: mode,
      label: t("mobile.chat.liveVoice.phase.starting"),
      caption: "",
      error: null,
    });
  }, [started, call.call, mode, t]);

  useEffect(() => {
    if (started) return;
    const timer = setTimeout(
      () => finish(t(online ? "mobile.watch.error.failed" : "mobile.watch.error.offline")),
      READY_LIMIT_MS,
    );
    return () => clearTimeout(timer);
  }, [started, online, finish, t]);

  useEffect(() => {
    if (!ready || startedRef.current) return;
    startedRef.current = true;
    const begin = () => {
      setStarted(true);
      beginVoiceCall({ kind, serverId, id }, mode, { audio: "watch" });
    };
    const refusal = (): string | null => {
      if (kind === "agent" && access.viewOnly) return t("mobile.chat.viewOnly");
      if (kind === "channel" && !actions.channelStore.get(serverId).channels.some((channel) => channel.id === id))
        return t("mobile.watch.error.inactive");
      if (mode === "phone" && !replyVoiceReady()) return replyVoiceMissingText();
      return mode === "phone" && !dictationAvailable ? t("mobile.watch.voice.phonePermission") : null;
    };
    const refused = refusal();
    if (refused) {
      finish(refused);
      return;
    }
    if (mode !== "phone" || recognition !== "system") {
      begin();
      return;
    }
    let cancelled = false;
    let checking = true;
    canUseSystemRecognizer().then(
      (granted) => {
        if (cancelled) return;
        checking = false;
        if (granted) begin();
        else finish(currentText().t("mobile.watch.voice.phonePermission"));
      },
      () => {
        if (cancelled) return;
        checking = false;
        finish(currentText().t("mobile.watch.error.failed"));
      },
    );
    return () => {
      cancelled = true;
      if (checking) startedRef.current = false;
    };
  }, [ready, kind, serverId, id, mode, access.viewOnly, recognition, dictationAvailable, actions, finish, t]);

  return started ? <RunningWatchCall call={call} finish={finish} /> : null;
}

function RunningWatchCall({ call, finish }: { call: StartRequest; finish: (error: string | null) => void }) {
  const { t } = useText();
  const request = useVoiceCall((state) => (state.request?.audio === "watch" ? state.request : null));
  const live = useVoiceCall((state) => (state.request?.audio === "watch" ? state.live : null));
  const notice = useWatchVoiceNotice();
  const noticeRef = useRef(notice);
  if (notice) noticeRef.current = notice;
  const opened = useRef(false);
  const phase = live?.open ? live.phase : "starting";
  const micOpen = live?.micOpen ?? false;
  const muted = live?.muted ?? false;
  const waitsForMicrophone = phase === "listening" && !muted && !micOpen;
  const shownPhase = waitsForMicrophone ? "starting" : WATCH_PHASES[phase];
  const label = live?.open ? liveVoicePhase(live, t) : t("mobile.chat.liveVoice.phase.starting");
  const caption = live?.open && shownPhase !== "starting" && shownPhase !== "offline" ? watchCaption(live.caption) : "";
  const error = live?.error ?? notice;
  const engine = request?.mode ?? "phone";
  const ends = request === null || Boolean(live?.exit);

  useEffect(() => {
    if (live?.open) opened.current = true;
  }, [live?.open]);

  useEffect(() => {
    if (phase === "listening" && micOpen) {
      noticeRef.current = null;
      showWatchVoiceNotice(null);
    }
  }, [phase, micOpen]);

  useEffect(() => {
    if (ends) finish(noticeRef.current ?? (opened.current ? null : t("mobile.watch.error.failed")));
  }, [ends, finish, t]);

  useEffect(() => {
    if (ends) return;
    sendWatchVoice({ type: "state", call: call.call, phase: shownPhase, muted, engine, label, caption, error });
  }, [ends, call.call, shownPhase, muted, engine, label, caption, error]);

  return null;
}
