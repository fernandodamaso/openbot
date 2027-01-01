import {
  DEFAULT_SPEECH_SETTINGS,
  isCodexLiveModel,
  isCodexLiveVoice,
  isElevenLabsSpeechVoice,
  isSpeechModelId,
  isSpeechSpeed,
  isSpeechVoice,
  isVoiceTurnPause,
  isXaiSpeechVoice,
  SPEECH_MODEL_ID,
  type SpeechDefaults,
  type SpeechSettings,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect, Result, Semaphore } from "effect";
import { isMissingFileError } from "../backend/file-errors";
import { type PreferenceFileFailure, readPreferenceFile, writePreferenceFile } from "./preference-file";

export class SpeechPreferenceStore {
  readonly #path: string;
  readonly #defaults: () => SpeechDefaults;
  #settings: SpeechSettings | null = null;
  #writes = Semaphore.makeUnsafe(1);

  constructor(
    path: string,
    defaults: () => SpeechDefaults = () => ({ modelId: SPEECH_MODEL_ID, recommendedModelId: SPEECH_MODEL_ID }),
  ) {
    this.#path = path;
    this.#defaults = defaults;
  }

  defaults(): SpeechDefaults {
    return this.#defaults();
  }

  load(): Effect.Effect<void, PreferenceFileFailure> {
    return Effect.gen({ self: this }, function* () {
      const loaded = yield* Effect.result(
        readPreferenceFile(this.#path, (parsed): SpeechSettings | null =>
          isDynamicRecord(parsed) &&
          parsed.version === 1 &&
          typeof parsed.readReplies === "boolean" &&
          isSpeechVoice(parsed.voice)
            ? {
                readReplies: parsed.readReplies,
                modelId: isSpeechModelId(parsed.modelId) ? parsed.modelId : SPEECH_MODEL_ID,
                voice: parsed.voice,
                elevenLabsVoice: isElevenLabsSpeechVoice(parsed.elevenLabsVoice)
                  ? parsed.elevenLabsVoice
                  : DEFAULT_SPEECH_SETTINGS.elevenLabsVoice,
                xaiVoice: isXaiSpeechVoice(parsed.xaiVoice) ? parsed.xaiVoice : DEFAULT_SPEECH_SETTINGS.xaiVoice,
                speed: isSpeechSpeed(parsed.speed) ? parsed.speed : DEFAULT_SPEECH_SETTINGS.speed,
                codexLive: parsed.codexLive === true,
                codexLiveVoice: isCodexLiveVoice(parsed.codexLiveVoice) ? parsed.codexLiveVoice : null,
                codexLiveModel: isCodexLiveModel(parsed.codexLiveModel) ? parsed.codexLiveModel : null,
                geminiLive: parsed.geminiLive === true,
                layeredVoice: parsed.layeredVoice === true,
                smartTurn: parsed.smartTurn === true,
                turnPauseMs: isVoiceTurnPause(parsed.turnPauseMs)
                  ? parsed.turnPauseMs
                  : DEFAULT_SPEECH_SETTINGS.turnPauseMs,
                ...(parsed.autoUpdateModel === false ? { autoUpdateModel: false } : {}),
              }
            : null,
        ),
      );
      if (Result.isSuccess(loaded)) {
        if (loaded.success) this.#settings = loaded.success;
      } else if (!isMissingFileError(loaded.failure.cause) && !(loaded.failure.cause instanceof SyntaxError))
        return yield* loaded.failure;
    });
  }

  get(): SpeechSettings {
    return this.#settings ? { ...this.#settings } : { ...DEFAULT_SPEECH_SETTINGS, modelId: this.#defaults().modelId };
  }

  readonly set = Effect.fn("SpeechPreference.set")(function* (this: SpeechPreferenceStore, input: SpeechSettings) {
    const settings: SpeechSettings = {
      readReplies: input.readReplies,
      modelId: input.modelId,
      voice: input.voice,
      elevenLabsVoice: input.elevenLabsVoice,
      xaiVoice: input.xaiVoice,
      speed: input.speed,
      codexLive: input.codexLive,
      codexLiveVoice: input.codexLiveVoice,
      codexLiveModel: input.codexLiveModel,
      geminiLive: input.geminiLive,
      layeredVoice: input.layeredVoice,
      smartTurn: input.smartTurn,
      turnPauseMs: input.turnPauseMs,
      ...(input.autoUpdateModel === false ? { autoUpdateModel: false } : {}),
    };
    yield* this.#writes.withPermit(
      Effect.uninterruptible(
        writePreferenceFile(this.#path, { version: 1, ...settings }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              this.#settings = settings;
            }),
          ),
        ),
      ),
    );
    return this.get();
  });
}
