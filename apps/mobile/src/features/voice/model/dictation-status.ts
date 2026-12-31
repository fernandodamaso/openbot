import type { MobileTextKey, MobileTranslate } from "@openbot/i18n/mobile";
import type { DictationStage, RunningDictation } from "./dictation";

const STAGES = {
  finishing: "mobile.chat.dictation.phase.sending",
  sending: "mobile.chat.dictation.phase.sending",
  sent: "mobile.settings.shortcuts.send.sent",
  waiting: "mobile.chat.dictation.phase.waiting",
  failed: "mobile.chat.dictation.phase.failed",
  kept: "mobile.chat.dictation.phase.kept",
  empty: "mobile.chat.dictation.phase.empty",
} as const satisfies Record<Exclude<DictationStage, "recording">, MobileTextKey>;

export function dictationStatus(
  live: Pick<RunningDictation, "stage" | "phase" | "muted"> | null,
  t: MobileTranslate,
): string {
  if (live && live.stage !== "recording") return t(STAGES[live.stage]);
  if (live?.muted) return t("mobile.chat.liveVoice.phase.muted");
  return t(
    live?.phase === "listening" ? "mobile.chat.liveVoice.phase.listening" : "mobile.chat.liveVoice.phase.starting",
  );
}
