import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { voiceAccent, voicePalette } from "@/features/chat/model/voice-palette";
import { dictationActivity } from "@/features/live-activity/dictation-activity";
import type {
  DictationActivityInstance,
  DictationActivityProps,
} from "@/features/live-activity/dictation-activity.types";
import { useText } from "@/shared/lib/text";
import { dictationRecords, useDictation } from "../model/dictation";
import { dictationStatus } from "../model/dictation-status";
import { speechNative } from "../model/speech-native";
import { useSpeakerAvatar } from "./voice-call-activity-sync";

const STALE_AFTER_MS = 120_000;
const REFRESH_MS = 60_000;
const LEFTOVER_WAIT_MS = 30_000;
const SAMPLE_MS = 80;
const BEAT_MS = 500;
const WAVE_SAMPLES = 24;
const LEVEL_STEPS = 9;

const hexColor = (rgb: string) =>
  `#${(rgb.match(/\d+/gu) ?? []).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("")}`;

const staleAfterNow = () => new Date(Date.now() + STALE_AFTER_MS);

export function DictationActivitySync() {
  const { t } = useText();
  const [native] = useState(dictationActivity);
  const request = useDictation((state) => state.request);
  const live = useDictation((state) => state.live);
  const display = useDictation((state) => state.display);
  const avatar = useSpeakerAvatar(native ? (display?.speaker ?? null) : null);
  const activity = useRef<DictationActivityInstance | null>(null);
  const lastProps = useRef<DictationActivityProps | null>(null);
  const levels = useRef<number[]>([]);
  const beat = useRef(0);

  useEffect(() => {
    if (!native) return;
    const timer = setTimeout(() => {
      if (!activity.current && !useDictation.getState().request) native.endAll();
    }, LEFTOVER_WAIT_MS);
    return () => clearTimeout(timer);
  }, [native]);

  useEffect(
    () =>
      native?.onCommand(({ action, dictationId }) => {
        const current = useDictation.getState();
        if (current.request?.id !== dictationId || !current.live) return;
        if (action === "send") current.live.send();
        else if (action === "cancel") current.live.cancel();
        else if ((action === "mute") !== current.live.muted) current.live.toggleMute();
      }),
    [native],
  );

  const dictationId = request?.id ?? null;
  const shown = dictationId !== null && display !== null;
  const recording = dictationRecords({ request, live }) && live?.stage !== "finishing";
  const muted = live?.muted ?? false;
  const listening = recording && !muted;

  useEffect(() => {
    if (!native || !shown || !listening) return;
    let peak = 0;
    let sampledAt = 0;
    let beatAt = 0;
    let updating = false;
    const subscription = speechNative?.addListener("onCaptureLevel", ({ level }) => {
      const now = performance.now();
      peak = Math.max(peak, level);
      if (now - sampledAt < SAMPLE_MS) return;
      sampledAt = now;
      levels.current = [...levels.current, Math.round(Math.min(1, peak) * LEVEL_STEPS)].slice(-WAVE_SAMPLES);
      peak = 0;
      const props = lastProps.current;
      if (AppState.currentState === "active" || updating || now - beatAt < BEAT_MS || !props || !activity.current)
        return;
      beatAt = now;
      beat.current += 1;
      updating = true;
      lastProps.current = { ...props, levels: levels.current, beat: beat.current };
      void activity.current
        .update(lastProps.current, staleAfterNow())
        .catch(() => undefined)
        .finally(() => {
          updating = false;
        });
    });
    return () => subscription?.remove();
  }, [native, shown, listening]);

  useEffect(() => {
    if (!shown) return;
    const timer = setInterval(() => {
      if (lastProps.current) void activity.current?.update(lastProps.current, staleAfterNow()).catch(() => undefined);
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [shown]);

  const startedAt = request?.startedAt ?? 0;
  const name = display?.name ?? "";
  const speaker = display?.speaker ?? null;
  const tint = speaker ? avatarHeadColor(speaker.seed, speaker.hue, speaker.color) : "#FFFFFF";
  const send = useMemo(() => voiceAccent(voicePalette([tint], true)), [tint]);
  const status = dictationStatus(live, t);
  const endedLabel = t("mobile.chat.dictation.stopped");
  const avatarFile = avatar?.file ?? "";
  const photo = avatar?.photo ?? false;
  const controls = live !== null;

  useEffect(() => {
    if (!native) return;
    if (!shown || !dictationId) {
      const current = activity.current;
      activity.current = null;
      lastProps.current = null;
      levels.current = [];
      if (current) void current.end().catch(() => undefined);
      return;
    }
    const props: DictationActivityProps = {
      dictationId,
      name,
      status,
      endedLabel,
      startedAt,
      recording,
      controls,
      muted,
      levels: levels.current,
      beat: beat.current,
      avatar: avatarFile,
      photo,
      tint,
      sendFill: hexColor(send.fill),
      sendInk: send.glyph,
    };
    lastProps.current = props;
    if (activity.current) {
      void activity.current.update(props, staleAfterNow()).catch(() => undefined);
      return;
    }
    try {
      activity.current = native.start(props, staleAfterNow());
    } catch {
      activity.current = null;
    }
  }, [
    native,
    shown,
    dictationId,
    name,
    status,
    endedLabel,
    startedAt,
    recording,
    controls,
    muted,
    avatarFile,
    photo,
    tint,
    send,
  ]);

  useEffect(
    () => () => {
      const current = activity.current;
      activity.current = null;
      if (current) void current.end().catch(() => undefined);
    },
    [],
  );

  return null;
}
