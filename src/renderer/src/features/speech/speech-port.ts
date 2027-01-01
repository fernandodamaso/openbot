import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export type VoiceCapturePort = Pick<
  OpenBotDesktopApi["voice"],
  | "getSettings"
  | "onModelStatus"
  | "prepareModel"
  | "transcribe"
  | "startStream"
  | "appendStream"
  | "finishStream"
  | "cancelStream"
>;

export interface SpeechPort {
  selectionSpeech: OpenBotDesktopApi["selectionSpeech"];
  voice: Pick<
    OpenBotDesktopApi["voice"],
    | "getSpeechSettings"
    | "predictTurnEnd"
    | "detectSpeech"
    | "getGeminiLiveStatus"
    | "startLayeredVoice"
    | "askLayeredVoice"
    | "stopLayeredVoice"
    | "onLayeredVoiceEvent"
    | "onSpokenReplyEvent"
    | "getSettings"
    | "setSpeechSettings"
    | "getSpeechModelStatus"
    | "getModelStatuses"
    | "downloadSpeechModel"
    | "onSpeechModelStatus"
    | "onModelStatus"
    | "speak"
    | "warmSpeech"
    | "prepareAgent"
    | "keepRecording"
    | "hasSpeech"
    | "getServer"
    | "onServerSettings"
  >;
  agent: Pick<OpenBotDesktopApi["agent"], "readConversationPage" | "listQueue" | "discardDraftAttachment">;
}

export function speechPort(): SpeechPort {
  return window.openbot;
}
