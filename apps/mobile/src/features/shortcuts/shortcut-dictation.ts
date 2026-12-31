import {
  beginDictation,
  type DictationStart,
  dictationRecords,
  sendDictation,
  useDictation,
} from "@/features/voice/model/dictation";
import { useVoiceCall } from "@/features/voice/model/voice-call";
import {
  logShortcutVoice,
  releaseShortcutMicrophoneHold,
  type ShortcutDictationRequest,
  type ShortcutVoiceAnswer,
  setShortcutDictationHandler,
} from "./shortcuts-native";

const ANSWERS = {
  listening: "started",
  unavailable: "declined",
  "view-only": "view-only",
  "not-ready": "not-ready",
  stopped: "declined",
} as const satisfies Record<DictationStart, ShortcutVoiceAnswer>;

function toggleShortcutDictation(request: ShortcutDictationRequest): Promise<ShortcutVoiceAnswer> {
  if (sendDictation()) {
    logShortcutVoice("Shortcut dictation answer: stopped");
    return Promise.resolve("stopped");
  }
  if (request.finish && !request.background) return Promise.resolve("not-running");
  if (useVoiceCall.getState().request) {
    logShortcutVoice("Shortcut dictation answer: in-call", "warn");
    return Promise.resolve("in-call");
  }
  logShortcutVoice("Shortcut dictation request");
  return new Promise((resolve) => {
    beginDictation({ kind: "agent", serverId: request.serverId, id: request.agentId }, "shortcut", {
      name: request.name,
      onStart: (result) => {
        const answer = ANSWERS[result];
        logShortcutVoice(`Shortcut dictation answer: ${answer}`, answer === "started" ? "info" : "warn");
        resolve(answer);
      },
    });
    if (request.finish) sendDictation();
  });
}

export function openShortcutDictation(request: ShortcutDictationRequest): void {
  void toggleShortcutDictation(request).then((answer) => {
    if (answer !== "started" && !dictationRecords(useDictation.getState())) releaseShortcutMicrophoneHold();
  });
}

export function handleShortcutDictation(): () => void {
  return setShortcutDictationHandler(toggleShortcutDictation);
}
