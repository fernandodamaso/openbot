import { useCallback, useEffect, useMemo } from "react";
import { BackHandler } from "react-native";
import { ReduceMotion, useSharedValue, withTiming } from "react-native-reanimated";
import {
  beginDictation,
  type ComposerSendAnswer,
  registerDictationSender,
  useDictation,
} from "@/features/voice/model/dictation";
import { EASE_OUT } from "@/shared/lib/motion-values";
import { type ChatDraftTarget, getComposerDraft } from "../model/composer-drafts";
import { outboxChatKey } from "../model/outbox";
import { type ComposerDictation, PRESENCE_MS, showNoWordsNotice } from "./use-composer-dictation";
import { useVoiceDictationAvailable } from "./use-voice-dictation";

export function useChatDictation({
  target,
  focused,
  enabled,
}: {
  target: ChatDraftTarget;
  focused: boolean;
  enabled: boolean;
}): ComposerDictation {
  const key = outboxChatKey(target);
  const available = useVoiceDictationAvailable();
  const mine = useDictation((state) => state.request?.key === key && state.request.source === "composer");
  const live = useDictation((state) => (mine ? state.live : null));
  const active = mine && (live === null || live.stage === "recording");
  const busy = active || live?.stage === "finishing";
  const phase = !mine ? "idle" : live === null ? "starting" : live.stage === "finishing" ? "stopping" : live.phase;
  const idleLevel = useSharedValue(0);
  const presence = useSharedValue(0);
  useEffect(() => {
    presence.set(
      withTiming(active ? 1 : 0, { duration: PRESENCE_MS, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
    );
  }, [active, presence]);

  const start = useCallback(() => enabled && beginDictation(target, "composer"), [enabled, target]);
  const finish = useCallback(async () => {
    const running = useDictation.getState();
    if (running.request?.key !== key || running.request.source !== "composer" || !running.live) return true;
    return (await running.live.keep()) !== "empty" || !showNoWordsNotice();
  }, [key]);
  const finishDraft = useCallback((): Promise<string | null> => {
    const running = useDictation.getState();
    if (running.request?.key !== key || !running.live) return Promise.resolve(getComposerDraft(target));
    return running.live.finishDraft();
  }, [key, target]);
  const registerSend = useCallback((send: () => ComposerSendAnswer) => registerDictationSender(key, send), [key]);

  useEffect(() => {
    if (!active || !focused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      void finish();
      return true;
    });
    return () => subscription.remove();
  }, [active, focused, finish]);

  return useMemo<ComposerDictation>(
    () => ({
      active,
      available,
      busy,
      phase,
      presence,
      level: live?.level ?? idleLevel,
      start,
      finish,
      finishDraft,
      registerSend,
    }),
    [active, available, busy, phase, presence, live?.level, idleLevel, start, finish, finishDraft, registerSend],
  );
}
