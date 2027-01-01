import type { GlobalShortcutStatus } from "@openbot/contracts/ipc";
import { createEffect, createSignal, onSettled } from "solid-js";
import { usePlatform } from "../../platform";
import { useVoiceTalkKey } from "../conversation/voice-talk-key";
import { maybeShowVoiceModelUpgradeToast } from "../settings/voice-model-nudge";
import { onDictationCompleted } from "../settings/voice-settings-channel";
import { wisperPort } from "./wisper-port";
import { wisperPreferences, wisperRecordingTalkKey } from "./wisper-preference";

const [wisperStatus, setWisperStatus] = createSignal<GlobalShortcutStatus>("off");

export function isWisperAvailable(): boolean {
  return wisperStatus() !== "unavailable";
}

export function wisperShortcutStatus(): GlobalShortcutStatus {
  return wisperStatus();
}

export function WisperHost() {
  if (!window.openbot?.wisper) return null;
  const port = wisperPort().wisper;
  const platform = usePlatform();
  const talkKey = useVoiceTalkKey(undefined, "wisper");
  let generation = 0;

  createEffect(
    () => {
      if (!platform.appInfoLoadedFromHost()) return undefined;
      const prefs = wisperPreferences();
      if (!prefs.enabled || wisperRecordingTalkKey()) return null;
      const mode = platform.appInfo()?.platform === "linux" ? "toggle" : prefs.mode;
      return {
        talkKey: talkKey().key,
        mode,
        overlayStyle: prefs.overlayStyle,
        idleBehavior: prefs.idleBehavior,
        doneHoldMs: prefs.doneHoldMs,
        keepMicWarm: prefs.keepMicWarm,
        microphoneId: prefs.microphoneId,
        pressEnter: prefs.pressEnter,
        keepInClipboard: prefs.keepInClipboard,
      };
    },
    (config) => {
      if (config === undefined) return;
      const request = ++generation;
      void port
        .configure(config)
        .then((status) => {
          if (request === generation) setWisperStatus(status);
        })
        .catch(() => {
          if (request === generation) setWisperStatus("unavailable");
        });
    },
  );

  onSettled(() => {
    const stopDictationWatch = onDictationCompleted(() => {
      if (window.openbot?.voice) void maybeShowVoiceModelUpgradeToast(window.openbot.voice);
    });
    return () => {
      stopDictationWatch();
      generation++;
      void port.configure(null).catch(() => undefined);
    };
  });

  return null;
}
