import {
  AUTOMATIC_VOICE_LANGUAGE,
  CLOUD_SPEECH_MODELS,
  COHERE_TRANSCRIBE_LANGUAGES,
  ELEVENLABS_SPEECH_VOICES,
  ELEVENLABS_VOICE_MODEL_ID,
  LOCAL_SPEECH_MODELS,
  type LocalVoiceModelId,
  modelLanguage,
  multilingualVoiceModelId,
  PARAKEET_TDT_LANGUAGES,
  POKKA_LANGUAGES,
  POKKA_MINI_LANGUAGES,
  POKKA_MINI_SPEECH_MODEL_ID,
  POKKA_SPEECH_MODEL_ID,
  SPEECH_LANGUAGES,
  SPEECH_MODEL_ID,
  SPEECH_VOICES,
  type SpeechKeyProvider,
  type SpeechModelId,
  TINYASR_LANGUAGES,
  usesTinyAsrBeforeWhisper,
  VOICE_KEY_PROVIDER_NAMES,
  VOICE_MODELS,
  type VoiceKeyProvider,
  type VoiceLanguage,
  type VoiceModelId,
  type VoiceModelInfo,
  type VoiceSettings,
  WHISPER_LANGUAGES,
  type WhisperLanguage,
  XAI_SPEECH_VOICES,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";

export type LanguageGrade = "A" | "A−" | "B+" | "B" | "B−" | "C";
export type GradeValue = LanguageGrade | null;
export type ModelSpeed = 1 | 2 | 3 | 4;
export type ModelBadge = "recommended" | "fastest" | "accurate";
type ModelPlace = "local" | VoiceKeyProvider;
export type ModelKind = "listen" | "speak";

export interface CatalogModel<Id extends string = string> {
  id: Id;
  kind: ModelKind;
  name: string;
  place: ModelPlace;
  bytes: number | null;
  description: AppTextKey;
  badge: ModelBadge | null;
  isNew: boolean;
  speed: ModelSpeed;
  grade: (language: WhisperLanguage) => GradeValue;
}

const GRADE_ORDER: readonly LanguageGrade[] = ["A", "A−", "B+", "B", "B−", "C"];

const QWEN_LANGUAGES: readonly WhisperLanguage[] = [
  "zh",
  "en",
  "yue",
  "ar",
  "de",
  "fr",
  "es",
  "pt",
  "id",
  "it",
  "ko",
  "ru",
  "th",
  "vi",
  "ja",
  "tr",
  "hi",
  "ms",
  "nl",
  "sv",
  "da",
  "fi",
  "pl",
  "cs",
  "fa",
  "el",
  "hu",
  "mk",
  "ro",
];
const ELEVENLABS_V2_LANGUAGES: readonly WhisperLanguage[] = [
  "en",
  "ja",
  "zh",
  "de",
  "hi",
  "fr",
  "ko",
  "pt",
  "it",
  "es",
  "id",
  "nl",
  "tr",
  "pl",
  "sv",
  "bg",
  "ro",
  "ar",
  "cs",
  "el",
  "fi",
  "hr",
  "ms",
  "sk",
  "da",
  "ta",
  "uk",
  "ru",
];
const ELEVENLABS_FLASH_LANGUAGES: readonly WhisperLanguage[] = [...ELEVENLABS_V2_LANGUAGES, "hu", "no", "vi"];
const MAJOR_LANGUAGES: readonly WhisperLanguage[] = [
  "en",
  "es",
  "fr",
  "de",
  "it",
  "pt",
  "pl",
  "nl",
  "ru",
  "uk",
  "ja",
  "ko",
  "zh",
];
const WESTERN_LANGUAGES: readonly WhisperLanguage[] = ["en", "es", "de", "fr", "it", "pt"];
const WHISPER_TURBO_WEAK_LANGUAGES: readonly WhisperLanguage[] = [
  "af",
  "am",
  "be",
  "bn",
  "cy",
  "fa",
  "gu",
  "hi",
  "hy",
  "jw",
  "ka",
  "km",
  "kn",
  "lo",
  "ml",
  "mn",
  "mr",
  "mt",
  "my",
  "ne",
  "pa",
  "sr",
  "sw",
  "ta",
  "te",
  "uz",
  "yue",
];
const WHISPER_LARGE_WEAK_LANGUAGES: readonly WhisperLanguage[] = [
  "af",
  "am",
  "be",
  "bn",
  "cy",
  "fa",
  "gu",
  "hy",
  "is",
  "jw",
  "ka",
  "kk",
  "km",
  "kn",
  "lo",
  "ml",
  "mn",
  "mr",
  "mt",
  "my",
  "ne",
  "pa",
  "sw",
  "ta",
  "te",
  "uz",
];

function tiers(levels: readonly (readonly [LanguageGrade, readonly WhisperLanguage[]])[]) {
  const grades = new Map<WhisperLanguage, LanguageGrade>();
  for (const [grade, languages] of levels)
    for (const language of languages) if (!grades.has(language)) grades.set(language, grade);
  return (language: WhisperLanguage): GradeValue => grades.get(language) ?? null;
}

interface ListenTraits {
  description: AppTextKey;
  badge: ModelBadge | null;
  isNew: boolean;
  speed: ModelSpeed;
  grade: (language: WhisperLanguage) => GradeValue;
}

const LISTEN_TRAITS: Record<VoiceModelId, ListenTraits> = {
  tinyasr: {
    description: "settings.voice.model.tinyasr.description",
    badge: null,
    isNew: true,
    speed: 4,
    grade: tiers([
      ["A−", ["en", "ru", "uk", "es", "pt", "it", "ar", "ko", "fa", "id", "pl", "sk", "sr", "mk", "lv", "vi"]],
      [
        "B+",
        ["de", "fr", "hi", "ja", "zh", "cs", "tr", "ms", "th", "fi", "et", "hr", "bs", "bg", "no", "kk", "km", "my"],
      ],
      ["B", ["nl", "bn", "ro", "el", "yue", "hu", "be", "lt", "sl", "uz", "is", "az", "ka", "hy", "ur", "mn", "sq"]],
      ["B−", ["sv", "da", "ta", "pa", "gu", "am", "lo"]],
      ["C", TINYASR_LANGUAGES],
    ]),
  },
  "parakeet-ultra": {
    description: "settings.voice.model.parakeetUltra.description",
    badge: "recommended",
    isNew: true,
    speed: 3,
    grade: tiers([
      ["A", ["en", "de", "es", "fr", "it", "pt", "nl"]],
      ["A−", ["pl", "ru", "uk", "cs", "sv", "da", "fi", "ro", "sk"]],
      ["B+", PARAKEET_TDT_LANGUAGES],
    ]),
  },
  "parakeet-tdt-0.6b-v3": {
    description: "settings.voice.model.parakeet.description",
    badge: null,
    isNew: false,
    speed: 3,
    grade: tiers([
      ["A", ["en"]],
      ["A−", ["de", "es", "fr", "it", "pt", "nl"]],
      ["B+", ["pl", "ru", "uk", "cs", "sv", "da", "fi", "ro", "sk"]],
      ["B", PARAKEET_TDT_LANGUAGES],
    ]),
  },
  "parakeet-unified-en-0.6b": {
    description: "settings.voice.model.parakeetUnified.description",
    badge: "fastest",
    isNew: false,
    speed: 4,
    grade: tiers([["A", ["en"]]]),
  },
  "qwen3-asr-0.6b": {
    description: "settings.voice.model.qwen.description",
    badge: null,
    isNew: true,
    speed: 2,
    grade: tiers([
      ["A", ["zh", "en"]],
      ["A−", ["yue", "ja", "ko"]],
      ["B+", ["de", "fr", "es", "pt", "it", "ru", "ar"]],
      ["B", QWEN_LANGUAGES],
    ]),
  },
  "sense-voice-small": {
    description: "settings.voice.model.senseVoice.description",
    badge: null,
    isNew: true,
    speed: 4,
    grade: tiers([
      ["A", ["zh", "yue"]],
      ["A−", ["ja", "ko"]],
      ["B+", ["en"]],
    ]),
  },
  "zipformer-thai": {
    description: "settings.voice.model.zipformerThai.description",
    badge: null,
    isNew: true,
    speed: 4,
    grade: tiers([["A−", ["th"]]]),
  },
  "lomasub-open": {
    description: "settings.voice.model.lomasubOpen.description",
    badge: null,
    isNew: true,
    speed: 3,
    grade: tiers([["A", ["th"]]]),
  },
  "whisper-turbo": {
    description: "settings.voice.model.whisper.description",
    badge: null,
    isNew: false,
    speed: 1,
    grade: tiers([
      ["A", WESTERN_LANGUAGES],
      ["A−", MAJOR_LANGUAGES],
      ["C", WHISPER_TURBO_WEAK_LANGUAGES],
      ["B+", WHISPER_LANGUAGES],
    ]),
  },
  "cohere-transcribe-03-2026": {
    description: "settings.voice.model.cohere.description",
    badge: null,
    isNew: false,
    speed: 1,
    grade: tiers([
      ["A", WESTERN_LANGUAGES],
      ["A−", COHERE_TRANSCRIBE_LANGUAGES],
    ]),
  },
  "cohere-transcribe-2-nano": {
    description: "settings.voice.model.cohereNano.description",
    badge: null,
    isNew: true,
    speed: 3,
    grade: tiers([
      ["A", WESTERN_LANGUAGES],
      ["B+", ["ar"]],
      ["A−", COHERE_TRANSCRIBE_LANGUAGES],
    ]),
  },
  "bark-3.0-plus": {
    description: "settings.voice.model.bark.description",
    badge: null,
    isNew: false,
    speed: 4,
    grade: tiers([["B", ["en"]]]),
  },
  [ELEVENLABS_VOICE_MODEL_ID]: {
    description: "settings.voice.model.elevenlabs.description",
    badge: "accurate",
    isNew: false,
    speed: 3,
    grade: tiers([
      ["A", MAJOR_LANGUAGES],
      ["B+", WHISPER_LANGUAGES],
    ]),
  },
  "groq-whisper-large-v3-turbo": {
    description: "settings.voice.model.groqTurbo.description",
    badge: null,
    isNew: false,
    speed: 4,
    grade: tiers([
      ["A", WESTERN_LANGUAGES],
      ["A−", MAJOR_LANGUAGES],
      ["C", WHISPER_TURBO_WEAK_LANGUAGES],
      ["B+", WHISPER_LANGUAGES],
    ]),
  },
  "groq-whisper-large-v3": {
    description: "settings.voice.model.groqLarge.description",
    badge: null,
    isNew: false,
    speed: 3,
    grade: tiers([
      ["A", MAJOR_LANGUAGES],
      ["C", WHISPER_LARGE_WEAK_LANGUAGES],
      ["A−", WHISPER_LANGUAGES],
    ]),
  },
};

const SPEAK_TRAITS: Record<SpeechModelId, ListenTraits> = {
  [SPEECH_MODEL_ID]: {
    description: "settings.voice.speech.model.description",
    badge: null,
    isNew: false,
    speed: 3,
    grade: tiers([
      ["A−", ["en"]],
      ["B+", ["es", "fr", "de", "it", "pt", "ko", "ja"]],
      ["B", SPEECH_LANGUAGES],
    ]),
  },
  [POKKA_MINI_SPEECH_MODEL_ID]: {
    description: "settings.voice.speech.model.pokkaMini.description",
    badge: "fastest",
    isNew: true,
    speed: 4,
    grade: tiers([
      ["A−", ["en", "zh", "es", "fr", "de", "it", "pt", "ru", "ar", "ko", "hi", "uk", "fa"]],
      ["B+", POKKA_MINI_LANGUAGES],
    ]),
  },
  [POKKA_SPEECH_MODEL_ID]: {
    description: "settings.voice.speech.model.pokka.description",
    badge: null,
    isNew: true,
    speed: 3,
    grade: tiers([
      ["A", ["zh"]],
      ["A−", ["en", "yue", "es", "fr", "de", "it", "pt", "ru", "ar", "ko", "hi", "uk", "fa"]],
      ["B+", POKKA_LANGUAGES],
    ]),
  },
  "elevenlabs-flash-v2.5": {
    description: "settings.voice.speech.model.flash.description",
    badge: "fastest",
    isNew: false,
    speed: 4,
    grade: tiers([
      ["A−", ["en"]],
      ["B+", ELEVENLABS_FLASH_LANGUAGES],
    ]),
  },
  "elevenlabs-multilingual-v2": {
    description: "settings.voice.speech.model.multilingual.description",
    badge: null,
    isNew: false,
    speed: 2,
    grade: tiers([
      ["A", ["en"]],
      ["A−", ELEVENLABS_V2_LANGUAGES],
    ]),
  },
  "elevenlabs-v4-turbo": {
    description: "settings.voice.speech.model.v4Turbo.description",
    badge: null,
    isNew: false,
    speed: 3,
    grade: tiers([
      ["A", ["en"]],
      ["A−", MAJOR_LANGUAGES],
      ["B+", WHISPER_LANGUAGES],
    ]),
  },
  "elevenlabs-v4": {
    description: "settings.voice.speech.model.v4.description",
    badge: "accurate",
    isNew: false,
    speed: 2,
    grade: tiers([
      ["A", MAJOR_LANGUAGES],
      ["A−", WHISPER_LANGUAGES],
    ]),
  },
  "elevenlabs-v3": {
    description: "settings.voice.speech.model.v3.description",
    badge: null,
    isNew: false,
    speed: 1,
    grade: tiers([
      ["A", MAJOR_LANGUAGES],
      ["A−", WHISPER_LANGUAGES],
    ]),
  },
  "xai-tts": {
    description: "settings.voice.speech.model.xai.description",
    badge: null,
    isNew: false,
    speed: 3,
    grade: tiers([
      ["A−", ["en"]],
      ["B+", MAJOR_LANGUAGES],
    ]),
  },
};

const LISTEN_MODELS = new Map(
  VOICE_MODELS.map((model): [VoiceModelId, CatalogModel<VoiceModelId>] => [
    model.id,
    {
      id: model.id,
      kind: "listen",
      name: model.name,
      place: model.kind === "cloud" ? model.provider : "local",
      bytes: model.kind === "local" ? model.bytes : null,
      ...LISTEN_TRAITS[model.id],
    },
  ]),
);

export function listenModel(model: VoiceModelInfo): CatalogModel<VoiceModelId> {
  const entry = LISTEN_MODELS.get(model.id);
  if (!entry) throw new Error(`Unknown voice model: ${model.id}`);
  return entry;
}

export const SPEAK_MODELS: readonly CatalogModel<SpeechModelId>[] = [
  ...LOCAL_SPEECH_MODELS.map(
    (model): CatalogModel<SpeechModelId> => ({
      id: model.id,
      kind: "speak",
      name: model.name,
      place: "local",
      bytes: model.bytes,
      ...SPEAK_TRAITS[model.id],
    }),
  ),
  ...CLOUD_SPEECH_MODELS.map(
    (model): CatalogModel<SpeechModelId> => ({
      id: model.id,
      kind: "speak",
      name: model.name,
      place: model.provider,
      bytes: null,
      ...SPEAK_TRAITS[model.id],
    }),
  ),
];

export const SPEECH_VOICE_OPTIONS: Record<"local" | SpeechKeyProvider, string[]> = {
  local: [...SPEECH_VOICES],
  elevenlabs: [...ELEVENLABS_SPEECH_VOICES],
  xai: [...XAI_SPEECH_VOICES],
};

export function modelFullName(model: Pick<CatalogModel, "name" | "place">): string {
  if (model.place === "local") return model.name;
  const provider = VOICE_KEY_PROVIDER_NAMES[model.place];
  return model.name.startsWith(`${provider} `) ? model.name : `${provider} ${model.name}`;
}

export function weakestGrade(model: CatalogModel, languages: readonly WhisperLanguage[]): GradeValue {
  let weakest: LanguageGrade | null = null;
  for (const language of languages) {
    const grade = model.grade(language);
    if (grade === null) return null;
    if (weakest === null || GRADE_ORDER.indexOf(grade) > GRADE_ORDER.indexOf(weakest)) weakest = grade;
  }
  return weakest;
}

export function suitsLanguages(model: CatalogModel, languages: readonly WhisperLanguage[]): boolean {
  return languages.every((language) => {
    const grade = model.grade(language);
    return grade !== null && GRADE_ORDER.indexOf(grade) <= GRADE_ORDER.indexOf("B");
  });
}

function languageScore(model: CatalogModel, languages: readonly WhisperLanguage[]): number {
  const total = languages.reduce((sum, language) => {
    const grade = model.grade(language);
    return sum + (grade === null ? 0 : GRADE_ORDER.length - GRADE_ORDER.indexOf(grade));
  }, 0);
  return total * 100 + (model.badge === "recommended" ? 10 : 0) + model.speed;
}

export function byLanguageFit<Model extends CatalogModel>(
  models: readonly Model[],
  languages: readonly WhisperLanguage[],
): Model[] {
  return [...models].sort((left, right) => languageScore(right, languages) - languageScore(left, languages));
}

export const FIXED_LANGUAGE: Partial<
  Record<VoiceModelInfo["id"], { language: VoiceLanguage; description?: AppTextKey }>
> = {
  "parakeet-ultra": { language: AUTOMATIC_VOICE_LANGUAGE, description: "settings.voice.language.findsItself" },
  "qwen3-asr-0.6b": { language: AUTOMATIC_VOICE_LANGUAGE, description: "settings.voice.language.findsItself" },
  "sense-voice-small": { language: AUTOMATIC_VOICE_LANGUAGE, description: "settings.voice.language.findsItself" },
  "zipformer-thai": { language: "th", description: "settings.voice.language.thaiOnly" },
  "lomasub-open": { language: "th", description: "settings.voice.language.lomasubThaiOnly" },
  "parakeet-unified-en-0.6b": { language: "en" },
  "bark-3.0-plus": { language: "en", description: "settings.voice.language.englishOnly" },
};

export function parakeetLanguageModel(language: VoiceLanguage): LocalVoiceModelId {
  if (language === AUTOMATIC_VOICE_LANGUAGE) return "parakeet-ultra";
  if (usesTinyAsrBeforeWhisper(language)) return "tinyasr";
  return language === "en" ? "parakeet-unified-en-0.6b" : multilingualVoiceModelId([language]);
}

export function shownVoiceLanguage({ modelId, language }: VoiceSettings, serverDictates: boolean): VoiceLanguage {
  if (serverDictates) return language;
  if (modelId === "parakeet-tdt-0.6b-v3") return AUTOMATIC_VOICE_LANGUAGE;
  const model = VOICE_MODELS.find((candidate) => candidate.id === modelId);
  if (!model) return language;
  const fixed = model.supportsLanguage ? undefined : FIXED_LANGUAGE[model.id];
  return fixed?.language ?? modelLanguage(model, language);
}
