import {
  isLocalSpeechModelId,
  type LocalSpeechModelId,
  type SpeechModelId,
  type SpeechModelStatus,
} from "@openbot/contracts/ipc";
import { createSignal } from "solid-js";
import { speechPort } from "./speech-port";
import { voiceServer } from "./voice-server";

const [status, setStatus] = createSignal<SpeechModelStatus | null>(null, {
  equals: (before, after) => before?.phase === after?.phase && before?.modelId === after?.modelId,
});
let following = false;

export function followSpeechModel(): void {
  if (following) return;
  following = true;
  const voice = speechPort().voice;
  voice.onSpeechModelStatus((next) => setStatus(next));
  void voice.getSpeechModelStatus().then(
    (next) => setStatus((current) => current ?? next),
    () => undefined,
  );
}

function speechModelStatus(): SpeechModelStatus | null {
  followSpeechModel();
  return status();
}

export function speechModelId(): SpeechModelId | undefined {
  return speechModelStatus()?.modelId;
}

export function activeLocalSpeechModelId(): LocalSpeechModelId | null {
  const modelId = speechModelId();
  return isLocalSpeechModelId(modelId) ? modelId : null;
}

export function speechModelReady(): boolean {
  return speechModelStatus()?.phase === "ready" || voiceServer()?.routes.speech === true;
}

export function localSpeechReady(): boolean {
  const model = speechModelStatus();
  const server = voiceServer();
  return (
    server !== undefined && !server?.routes.speech && isLocalSpeechModelId(model?.modelId) && model.phase === "ready"
  );
}

export function speechModelMissing(): boolean {
  const phase = speechModelStatus()?.phase;
  const server = voiceServer();
  return (phase === "missing" || phase === "error") && server !== undefined && server?.routes.speech !== true;
}

export function speechModelMessage(): string | null {
  return speechModelStatus()?.message ?? null;
}
