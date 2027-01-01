import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type LocalSpeechModelId,
  POKKA_MINI_SPEECH_MODEL_ID,
  POKKA_SPEECH_MODEL_ID,
  recommendedLocalSpeechModelId,
  SPEECH_MODEL_ID,
  type SpeechDefaults,
  type WhisperLanguage,
} from "@openbot/contracts/ipc";
import { hasVoiceModelFiles, POKKA_RUNTIME_LIBRARY } from "./voice-model-service";

interface SpeechModelDefaultOptions {
  platform: NodeJS.Platform;
  arch: string;
  resourcesRoot: string;
  modelDirectories: Record<LocalSpeechModelId, string>;
  languages: () => readonly WhisperLanguage[];
}

function speechModelCandidates({ platform, arch, resourcesRoot }: SpeechModelDefaultOptions): LocalSpeechModelId[] {
  if (!existsSync(join(resourcesRoot, "runtime", POKKA_RUNTIME_LIBRARY))) return [SPEECH_MODEL_ID];
  return platform === "darwin" && arch === "arm64"
    ? [POKKA_MINI_SPEECH_MODEL_ID, POKKA_SPEECH_MODEL_ID, SPEECH_MODEL_ID]
    : [POKKA_MINI_SPEECH_MODEL_ID, SPEECH_MODEL_ID];
}

export function createSpeechDefaults(options: SpeechModelDefaultOptions): () => SpeechDefaults {
  const candidates = speechModelCandidates(options);
  const installedAtStart = candidates.filter((id) => hasVoiceModelFiles(id, options.modelDirectories[id]));
  return () => {
    const recommended = recommendedLocalSpeechModelId(candidates, options.languages());
    const keepsSupertonic = installedAtStart.includes(SPEECH_MODEL_ID) && !installedAtStart.includes(recommended);
    return { modelId: keepsSupertonic ? SPEECH_MODEL_ID : recommended, recommendedModelId: recommended };
  };
}
