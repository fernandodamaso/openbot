import {
  AUTOMATIC_VOICE_LANGUAGE,
  defaultPreferredLanguages,
  isLocalVoiceModelId,
  type LocalVoiceModelId,
  localVoiceModelBytes,
  type OpenBotDesktopApi,
  VOICE_MODELS,
  type VoiceModelId,
  type VoiceModelStatus,
  type VoiceSettings,
  voiceAutoUpdateEnabled,
  type WhisperLanguage,
} from "@openbot/contracts/ipc";
import { tinyAsrBytesForLanguages } from "@openbot/contracts/tinyasr-models";
import { TOAST_DURATION, toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { createSignal } from "solid-js";
import { byLanguageFit, listenModel, weakestGrade } from "./voice-model-catalog";
import { announceVoiceSettings } from "./voice-settings-channel";

const BANNER_DISMISSED_KEY = "openbot:voice-model-banner-dismissed";
const TOAST_SHOWN_KEY = "openbot:voice-model-toast-shown";
const TOAST_ID = "voice-model-upgrade";
const PROGRESS_TOAST_ID = "voice-model-upgrade-progress";
const TOAST_DURATION_MS = 10_000;
const READY_TOAST_DURATION_MS = 5_000;

type VoiceModelUpgradeReason = "retired" | "unsupportedLanguage" | "newerVersion" | "betterForLanguage";

export interface VoiceModelUpgrade {
  fromModelId: LocalVoiceModelId;
  toModelId: LocalVoiceModelId;
  toName: string;
  reason: VoiceModelUpgradeReason;
  bytes: number;
  languages: readonly WhisperLanguage[];
}

function upgradePairKey(fromModelId: VoiceModelId, toModelId: VoiceModelId): string {
  return `${fromModelId}->${toModelId}`;
}

function readPairSet(key: string): ReadonlySet<string> {
  const result = new Set<string>();
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) for (const item of parsed) if (typeof item === "string") result.add(item);
    }
  } catch {}
  return result;
}

function addPair(key: string, pair: string): ReadonlySet<string> {
  const next = new Set(readPairSet(key));
  next.add(pair);
  try {
    window.localStorage.setItem(key, JSON.stringify([...next]));
  } catch {}
  return next;
}

const [dismissedBanners, setDismissedBanners] = createSignal<ReadonlySet<string>>(readPairSet(BANNER_DISMISSED_KEY));

export function isVoiceModelBannerDismissed(fromModelId: VoiceModelId, toModelId: VoiceModelId): boolean {
  return dismissedBanners().has(upgradePairKey(fromModelId, toModelId));
}

export function dismissVoiceModelBanner(fromModelId: VoiceModelId, toModelId: VoiceModelId): void {
  const pair = upgradePairKey(fromModelId, toModelId);
  setDismissedBanners(addPair(BANNER_DISMISSED_KEY, pair));
  addPair(TOAST_SHOWN_KEY, pair);
}

export function markVoiceModelToastShown(fromModelId: VoiceModelId, toModelId: VoiceModelId): void {
  addPair(TOAST_SHOWN_KEY, upgradePairKey(fromModelId, toModelId));
}

function effectiveLanguagesFor(
  settings: Pick<VoiceSettings, "language">,
  preferredLanguages: readonly WhisperLanguage[],
): WhisperLanguage[] {
  const languages = [...preferredLanguages];
  if (settings.language !== AUTOMATIC_VOICE_LANGUAGE && !languages.includes(settings.language))
    languages.push(settings.language);
  return languages;
}

function localCatalogModels() {
  return VOICE_MODELS.filter((model) => model.kind === "local" && !model.retired).map(listenModel);
}

function upgradeBytes(
  targetId: LocalVoiceModelId,
  languages: readonly WhisperLanguage[],
  explicitLanguage: VoiceSettings["language"],
): number {
  if (targetId === "tinyasr") return tinyAsrBytesForLanguages(["en", ...languages], { explicitLanguage });
  return localVoiceModelBytes(targetId);
}

function makeUpgrade(
  fromModelId: LocalVoiceModelId,
  toModelId: LocalVoiceModelId,
  reason: VoiceModelUpgradeReason,
  languages: readonly WhisperLanguage[],
  explicitLanguage: VoiceSettings["language"],
): VoiceModelUpgrade | null {
  const target = VOICE_MODELS.find((model) => model.id === toModelId);
  if (!target) return null;
  return {
    fromModelId,
    toModelId,
    toName: target.name,
    reason,
    bytes: upgradeBytes(toModelId, languages, explicitLanguage),
    languages: [...languages],
  };
}

export function resolveVoiceModelUpgrade(
  settings: Pick<VoiceSettings, "modelId" | "language">,
  preferredLanguages: readonly WhisperLanguage[],
): VoiceModelUpgrade | null {
  if (!isLocalVoiceModelId(settings.modelId)) return null;
  const activeInfo = VOICE_MODELS.find((model) => model.id === settings.modelId);
  if (activeInfo?.kind !== "local") return null;
  const languages = effectiveLanguagesFor(settings, preferredLanguages);
  const candidates = localCatalogModels().filter((model) => model.id !== settings.modelId);
  const ranked = byLanguageFit(candidates, languages.length > 0 ? languages : ["en"]);

  if (activeInfo.retired) {
    const target =
      (languages.length > 0 ? ranked.find((model) => weakestGrade(model, languages) !== null) : ranked[0]) ??
      ranked.find((model) => model.id === "parakeet-ultra") ??
      ranked[0];
    return target && isLocalVoiceModelId(target.id)
      ? makeUpgrade(settings.modelId, target.id, "retired", languages, settings.language)
      : null;
  }

  const activeCatalog = listenModel(activeInfo);

  if (languages.length > 0 && weakestGrade(activeCatalog, languages) === null) {
    const target = ranked.find((model) => weakestGrade(model, languages) !== null);
    return target && isLocalVoiceModelId(target.id)
      ? makeUpgrade(settings.modelId, target.id, "unsupportedLanguage", languages, settings.language)
      : null;
  }

  if (settings.modelId === "parakeet-tdt-0.6b-v3")
    return makeUpgrade(settings.modelId, "parakeet-ultra", "newerVersion", languages, settings.language);

  if (settings.modelId === "whisper-turbo" && languages.length > 0 && weakestGrade(activeCatalog, languages) === "C") {
    const target = ranked.find((model) => {
      const grade = weakestGrade(model, languages);
      return grade !== null && grade !== "C";
    });
    return target && isLocalVoiceModelId(target.id)
      ? makeUpgrade(settings.modelId, target.id, "betterForLanguage", languages, settings.language)
      : null;
  }

  return null;
}

export function voiceModelUpgradeText(
  upgrade: VoiceModelUpgrade,
  ready: boolean,
  text: Pick<ReturnType<typeof currentText>, "t" | "format">,
): { title: string; description: string } {
  const { t, format } = text;
  const name = upgrade.toName;
  const size = format.fileSize(upgrade.bytes);
  switch (upgrade.reason) {
    case "newerVersion":
      return {
        title: t("settings.voice.model.upgrade.newerTitle", { name }),
        description: ready
          ? t("settings.voice.model.upgrade.newerReadyDescription")
          : t("settings.voice.model.upgrade.newerDescription", { size }),
      };
    case "betterForLanguage":
      return {
        title: t("settings.voice.model.upgrade.betterTitle", { name }),
        description: ready
          ? t("settings.voice.model.upgrade.betterReadyDescription")
          : t("settings.voice.model.upgrade.betterDescription", { size }),
      };
    case "unsupportedLanguage":
      return {
        title: t("settings.voice.model.upgrade.unsupportedTitle", { name }),
        description: ready
          ? t("settings.voice.model.upgrade.unsupportedReadyDescription")
          : t("settings.voice.model.upgrade.unsupportedDescription", { size }),
      };
    case "retired":
      return {
        title: t("settings.voice.model.upgrade.retiredTitle", { name }),
        description: ready
          ? t("settings.voice.model.upgrade.retiredReadyDescription")
          : t("settings.voice.model.upgrade.retiredDescription", { name, size }),
      };
  }
}

type ToastVoicePort = Pick<
  OpenBotDesktopApi["voice"],
  "getSettings" | "setSettings" | "getServer" | "getModelStatuses" | "downloadModel" | "cancelModelDownload"
>;

async function applyVoiceModelUpgrade(
  voice: ToastVoicePort,
  upgrade: VoiceModelUpgrade,
  ready: boolean,
): Promise<void> {
  const { t, errorMessage } = currentText();
  const preferredFor = (latest: VoiceSettings): WhisperLanguage[] | null =>
    latest.preferredLanguages !== null
      ? [...latest.preferredLanguages]
      : upgrade.toModelId === "tinyasr" && upgrade.languages.length > 0
        ? [...upgrade.languages]
        : null;
  const switchSettings = async (): Promise<boolean> => {
    const latest = await voice.getSettings();
    if (latest.modelId !== upgrade.fromModelId) return false;
    await voice.setSettings({
      modelId: upgrade.toModelId,
      language: latest.language,
      preferredLanguages: preferredFor(latest),
      ...(latest.autoUpdateModel === false ? { autoUpdateModel: false } : {}),
    });
    announceVoiceSettings();
    dismissVoiceModelBanner(upgrade.fromModelId, upgrade.toModelId);
    return true;
  };
  if (ready) {
    try {
      const switched = await switchSettings();
      if (switched) {
        toast.success(t("settings.voice.model.ready", { name: upgrade.toName }), {
          id: PROGRESS_TOAST_ID,
          duration: READY_TOAST_DURATION_MS,
          action: null,
        });
      } else {
        toast.dismiss(PROGRESS_TOAST_ID);
      }
    } catch (error) {
      toast.error(errorMessage(error, t("settings.voice.saveFailed")), {
        id: PROGRESS_TOAST_ID,
        duration: TOAST_DURATION,
        action: null,
      });
    }
    return;
  }
  if (upgrade.toModelId === "tinyasr" && upgrade.languages.length > 0) {
    try {
      const latest = await voice.getSettings();
      if (latest.modelId !== upgrade.fromModelId) return;
      if (latest.preferredLanguages === null) {
        await voice.setSettings({
          modelId: latest.modelId,
          language: latest.language,
          preferredLanguages: [...upgrade.languages],
          ...(latest.autoUpdateModel === false ? { autoUpdateModel: false } : {}),
        });
        announceVoiceSettings();
      }
    } catch (error) {
      toast.error(errorMessage(error, t("settings.voice.saveFailed")), {
        id: PROGRESS_TOAST_ID,
        duration: TOAST_DURATION,
        action: null,
      });
      return;
    }
  }
  toast.loading(t("settings.voice.model.progressLabel", { name: upgrade.toName }), {
    id: PROGRESS_TOAST_ID,
    duration: Number.POSITIVE_INFINITY,
    action: {
      label: t("common.cancel"),
      onClick: () => {
        void voice.cancelModelDownload({ modelId: upgrade.toModelId }).catch(() => {});
      },
    },
  });
  try {
    const status: VoiceModelStatus = await voice.downloadModel({ modelId: upgrade.toModelId });
    if (status.phase === "ready") {
      const switched = await switchSettings();
      if (switched) {
        toast.success(t("settings.voice.model.ready", { name: upgrade.toName }), {
          id: PROGRESS_TOAST_ID,
          duration: READY_TOAST_DURATION_MS,
          action: null,
        });
      } else {
        toast.dismiss(PROGRESS_TOAST_ID);
      }
    } else if (status.phase === "error") {
      toast.error(errorMessage(status.message, t("settings.voice.downloadFailed")), {
        id: PROGRESS_TOAST_ID,
        duration: TOAST_DURATION,
        action: null,
      });
    } else {
      toast.dismiss(PROGRESS_TOAST_ID);
    }
  } catch (error) {
    toast.error(errorMessage(error, t("settings.voice.downloadFailed")), {
      id: PROGRESS_TOAST_ID,
      duration: TOAST_DURATION,
      action: null,
    });
  }
}

let toastCheckPending = false;

export async function maybeShowVoiceModelUpgradeToast(voice: ToastVoicePort): Promise<void> {
  if (toastCheckPending) return;
  toastCheckPending = true;
  try {
    const [settings, server, statuses] = await Promise.all([
      voice.getSettings(),
      voice.getServer(),
      voice.getModelStatuses(),
    ]);
    if (server?.routes.dictation === true || !voiceAutoUpdateEnabled(settings)) return;
    const { t, format } = currentText();
    const fallbackLocales =
      settings.modelId === "tinyasr" ? ["en", format.locale] : [format.locale, ...navigator.languages];
    const preferred = settings.preferredLanguages ?? defaultPreferredLanguages(fallbackLocales);
    const upgrade = resolveVoiceModelUpgrade(settings, preferred);
    if (!upgrade) return;
    const pair = upgradePairKey(upgrade.fromModelId, upgrade.toModelId);
    if (dismissedBanners().has(pair) || readPairSet(TOAST_SHOWN_KEY).has(pair)) return;
    const targetStatus = statuses.find((status) => status.modelId === upgrade.toModelId);
    if (targetStatus?.phase === "downloading") return;
    addPair(TOAST_SHOWN_KEY, pair);
    const ready = targetStatus?.phase === "ready";
    const copy = voiceModelUpgradeText(upgrade, ready, { t, format });
    toast.info(copy.title, {
      id: TOAST_ID,
      description: copy.description,
      duration: TOAST_DURATION_MS,
      action: {
        label: ready ? t("settings.voice.model.use") : t("common.download"),
        onClick: () => {
          void applyVoiceModelUpgrade(voice, upgrade, ready);
        },
      },
    });
  } catch {
    return;
  } finally {
    toastCheckPending = false;
  }
}
