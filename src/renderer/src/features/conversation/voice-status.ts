import { type AppTextKey, matchingSourceKeys } from "@openbot/i18n";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { isDigitallySilent } from "@openbot/ui/voice-recording";
import { normalizeMessage } from "@openbot/user-errors/reference";
import { currentDevicePlatform } from "../../send-shortcut-preference";
import { playVoiceStop } from "../../voice-limit-sound";
import type { ConversationTarget } from "./conversation-types";
import { MicrophoneStartTimeout } from "./microphone-start";

export type VoiceStopReason = "limit" | "microphone" | "left";

export interface VoiceStop {
  target: ConversationTarget;
  threadKey: string | undefined;
  reason: VoiceStopReason;
  saved: boolean;
}

const VOICE_STOP_TEXT = {
  limit: "composer.voice.stopped.limit",
  microphone: "composer.voice.stopped.microphone",
  left: "composer.voice.stopped.left",
} as const satisfies Record<VoiceStopReason, AppTextKey>;

const VOICE_STOP_SAVED_TEXT = {
  limit: "composer.voice.limitReached",
  microphone: "composer.voice.microphoneStopped",
  left: "composer.voice.leftChat",
} as const satisfies Record<VoiceStopReason, AppTextKey>;

const SILENT_MICROPHONE_HELP_TEXT = {
  darwin: "composer.voice.silentMicrophoneHelp.mac",
  win32: "composer.voice.silentMicrophoneHelp.windows",
  linux: "composer.voice.silentMicrophoneHelp.linux",
} as const satisfies Record<ReturnType<typeof currentDevicePlatform>, AppTextKey>;

export function voiceStopText({ reason, saved }: Pick<VoiceStop, "reason" | "saved">): string {
  return currentText().t((saved ? VOICE_STOP_SAVED_TEXT : VOICE_STOP_TEXT)[reason]);
}

export function announceLostRecording(): void {
  playVoiceStop();
  toast.warning(voiceStopText({ reason: "left", saved: false }), { duration: Number.POSITIVE_INFINITY });
}

export function voiceCaptureError(error: unknown) {
  const { t } = currentText();
  if (error instanceof MicrophoneStartTimeout) return t("composer.voice.microphoneDidNotStart");
  if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError")) {
    return t("composer.voice.blocked");
  }
  if (error instanceof DOMException && error.name === "NotFoundError") return t("composer.voice.noMicrophone");
  if (error instanceof DOMException && (error.name === "NotReadableError" || error.name === "AbortError")) {
    return t("composer.voice.microphoneUnavailable");
  }
  return t("composer.voice.startFailed");
}

export function voiceTranscriptionError(error: unknown): string {
  const { t, errorMessage } = currentText();
  return errorMessage(error, t("composer.voice.transcribeFailed"));
}

export function notUnderstoodError(error: unknown): boolean {
  return matchingSourceKeys(normalizeMessage(error)).includes("error.voice.notUnderstood");
}

export function recordingNotUnderstoodError(error: unknown): boolean {
  return notUnderstoodError(error) || normalizeMessage(error) === currentText().t("webClient.voice.notUnderstood");
}

export function microphoneName(stream: MediaStream | undefined): string {
  return stream?.getAudioTracks()[0]?.label.trim() ?? "";
}

export function silentMicrophoneText(microphone: string): string {
  const { t } = currentText();
  const silent = microphone
    ? t("composer.voice.silentMicrophone", { microphone })
    : t("composer.voice.silentMicrophoneUnnamed");
  return `${silent} ${t(SILENT_MICROPHONE_HELP_TEXT[currentDevicePlatform()])}`;
}

export async function noSpeechText(recording: Blob | boolean, microphone: string): Promise<string> {
  const silent = typeof recording === "boolean" ? recording : await isDigitallySilent(recording);
  return silent ? silentMicrophoneText(microphone) : currentText().t("composer.voice.noSpeechDetected");
}
