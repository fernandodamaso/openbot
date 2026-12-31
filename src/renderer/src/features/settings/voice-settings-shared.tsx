import {
  AUTOMATIC_VOICE_LANGUAGE,
  type ComputerUseState,
  type LocalVoiceModelId,
  localVoiceModelBytes,
  type MacPermissionId,
  type MicrophoneAccess,
  VOICE_MODELS,
  type VoiceLanguage,
  type VoiceModelId,
} from "@openbot/contracts/ipc";
import { tinyAsrBytesForLanguages } from "@openbot/contracts/tinyasr-models";
import type { AppTextKey } from "@openbot/i18n";
import {
  ItemGroup,
  Mic,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  toast,
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onCleanup, onSettled } from "solid-js";
import type { TalkKeyAnalyticsKind } from "../../analytics";
import { MacPermissionRow, PermissionRow } from "../computer-use/ComputerUseSetup";
import { computerUsePort } from "../computer-use/computer-use-port";
import { screenAskPort } from "../screen-ask/screen-ask-port";
import type { SettingsVoiceStore } from "./settings-voice-store";
import type { ModelState } from "./VoiceModelPicker";
import {
  type CatalogModel,
  defaultPreferredLanguages,
  FIXED_LANGUAGE,
  listenModel,
  parakeetLanguageModel,
  shownVoiceLanguage,
} from "./voice-model-catalog";

export function talkKeyAnalyticsKind(
  key: { code: string | null; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean } | null,
): TalkKeyAnalyticsKind {
  if (!key) return "reset";
  if (key.code === "Fn" && !key.ctrl && !key.alt && !key.shift && !key.meta) return "fn";
  return key.code === null ? "modifier_chord" : "key";
}

export function SettingsSelect(props: {
  value: string;
  choices: string[];
  text: (value: string) => string;
  label: string;
  mount: HTMLElement | undefined;
  onChange: (value: string) => void;
}): JSX.Element {
  return (
    <Select<string>
      class="settings-modal-select"
      options={props.choices}
      value={props.value}
      onChange={(value) => {
        if (value && value !== props.value) props.onChange(value);
      }}
      placement="bottom-end"
      sameWidth={false}
      itemComponent={(item) => <SelectItem item={item.item}>{props.text(item.item.rawValue)}</SelectItem>}
    >
      <SelectTrigger size="sm" aria-label={props.label}>
        <SelectValue<string>>{(state) => props.text(state.selectedOption() ?? props.value)}</SelectValue>
      </SelectTrigger>
      <SelectContent mount={props.mount} />
    </Select>
  );
}

export function MacVoicePermissions(props: {
  titleKey: AppTextKey;
  descriptionKey: AppTextKey;
  microphoneTitleKey: AppTextKey;
  microphoneDescriptionKey: AppTextKey;
  permissionIds?: readonly MacPermissionId[] | undefined;
  onOpenPermission?: ((permission: MacPermissionId | "microphone") => void) | undefined;
  onMicrophoneAccess?: ((access: MicrophoneAccess) => void) | undefined;
}): JSX.Element {
  const { t, errorMessage } = useText();
  const [permissions, setPermissions] = createSignal<ComputerUseState["permissions"]>([]);
  const [microphone, setMicrophone] = createSignal<MicrophoneAccess>("unknown");
  const [busy, setBusy] = createSignal<MacPermissionId | "microphone" | null>(null);
  const [resetting, setResetting] = createSignal<MacPermissionId | null>(null);
  const [grantAttempts, setGrantAttempts] = createSignal<ReadonlySet<MacPermissionId>>(new Set());
  const [stillMissing, setStillMissing] = createSignal<ReadonlySet<MacPermissionId>>(new Set());
  let disposed = false;

  const shownPermissions = createMemo(() => {
    const allowed = props.permissionIds;
    if (!allowed) return permissions();
    return permissions().filter((permission) => allowed.includes(permission.id));
  });

  function show(state: ComputerUseState): void {
    if (disposed) return;
    setPermissions(state.permissions);
    const attempts = grantAttempts();
    const missing = state.permissions.filter((permission) => !permission.granted && attempts.has(permission.id));
    setStillMissing(new Set(missing.map((permission) => permission.id)));
  }
  function showMicrophone(access: MicrophoneAccess): void {
    if (disposed) return;
    setMicrophone(access);
    props.onMicrophoneAccess?.(access);
  }
  function load(): void {
    void computerUsePort()
      .computerUse.getState()
      .then(show, () => undefined);
    void screenAskPort()
      .screenAsk.microphoneAccess()
      .then(showMicrophone, () => undefined);
  }
  async function runBusy(permission: MacPermissionId | "microphone"): Promise<void> {
    if (busy() || resetting()) return;
    if (permission !== "microphone" && !permissions().some((entry) => entry.id === permission && entry.granted)) {
      setGrantAttempts((attempts) => new Set(attempts).add(permission));
    }
    setBusy(permission);
    try {
      props.onOpenPermission?.(permission);
      if (permission === "microphone") {
        showMicrophone(await screenAskPort().screenAsk.requestMicrophone());
      } else {
        const state = await computerUsePort().computerUse.openPermissionPane(permission);
        if (!disposed) setPermissions(state.permissions);
      }
    } catch {
      load();
    } finally {
      if (!disposed) setBusy(null);
    }
  }
  async function resetPermission(permission: MacPermissionId): Promise<void> {
    if (busy() || resetting()) return;
    setResetting(permission);
    try {
      show(await computerUsePort().computerUse.resetPermission(permission));
    } catch (cause) {
      toast.error(errorMessage(cause, t("computerUse.help.resetFailed")), {
        report: { operation: "settings", source: "system", cause_code: "unknown" },
      });
      load();
    } finally {
      if (!disposed) setResetting(null);
    }
  }
  window.addEventListener("focus", load);
  onSettled(load);
  onCleanup(() => {
    disposed = true;
    window.removeEventListener("focus", load);
  });

  return (
    <SettingsSection data-settings-row={props.titleKey} title={t(props.titleKey)} description={t(props.descriptionKey)}>
      <ItemGroup class="settings-modal-card computer-use-card computer-use-permission-list">
        <For each={shownPermissions()}>
          {(permission) => (
            <MacPermissionRow
              permission={permission}
              busy={busy() === permission.id}
              resetting={resetting() === permission.id}
              disabled={busy() !== null || resetting() !== null}
              stillMissing={stillMissing().has(permission.id)}
              onOpen={(id) => void runBusy(id)}
              onReset={(id) => void resetPermission(id)}
            />
          )}
        </For>
        <PermissionRow
          icon={Mic}
          title={t(props.microphoneTitleKey)}
          description={t(props.microphoneDescriptionKey)}
          granted={microphone() === "granted"}
          busy={busy() === "microphone"}
          disabled={busy() !== null || resetting() !== null}
          onOpen={() => void runBusy("microphone")}
        />
      </ItemGroup>
    </SettingsSection>
  );
}

function useListenModelState(store: () => SettingsVoiceStore, locale: () => string) {
  const settings = () => store().state.settings;
  const activeModel = () => VOICE_MODELS.find((model) => model.id === settings()?.modelId);
  const shownModels = createMemo(() =>
    VOICE_MODELS.filter(
      (model) =>
        model.kind === "cloud" ||
        !model.retired ||
        settings()?.modelId === model.id ||
        (store().state.statuses[model.id]?.phase ?? "missing") !== "missing",
    ),
  );
  const server = () => store().state.server;
  const serverDictates = () => server()?.routes.dictation === true;
  const tinyAsrActive = () => !serverDictates() && settings()?.modelId === "tinyasr";
  const tinyAsrDefaultLanguages = createMemo(() => defaultPreferredLanguages(["en", locale()]));
  const preferredLanguages = createMemo(() => {
    const saved = settings()?.preferredLanguages;
    if (saved) return saved;
    return tinyAsrActive() ? tinyAsrDefaultLanguages() : defaultPreferredLanguages([locale(), ...navigator.languages]);
  });
  const tinyAsrLanguages = createMemo(() => {
    const saved = settings();
    const base = saved?.preferredLanguages ?? tinyAsrDefaultLanguages();
    const language = saved?.language;
    return ["en", ...base, ...(language && language !== AUTOMATIC_VOICE_LANGUAGE ? [language] : [])];
  });
  const listenModels = createMemo(() =>
    shownModels().map((model) => {
      const entry = listenModel(model);
      return model.id === "tinyasr"
        ? { ...entry, bytes: tinyAsrBytesForLanguages(tinyAsrLanguages(), { explicitLanguage: settings()?.language }) }
        : entry;
    }),
  );
  const chosenLanguages = () => (!tinyAsrActive() && store().languagesAreAutomatic() ? [] : preferredLanguages());
  const canBeAutomatic = () => !tinyAsrActive() && store().canBeAutomatic();
  const listenState = (id: VoiceModelId): ModelState => {
    const status = store().state.statuses[id] ?? null;
    const chosen = settings()?.modelId === id;
    if (VOICE_MODELS.find((model) => model.id === id)?.kind === "cloud")
      return { phase: null, progress: null, message: null, chosen, needsKey: status?.phase !== "ready" };
    return {
      phase: status?.phase ?? null,
      progress: status?.progress ?? null,
      message: status?.message ?? null,
      chosen,
      needsKey: false,
    };
  };
  const activeListen = (): CatalogModel<VoiceModelId> | undefined =>
    listenModels().find((model) => model.id === settings()?.modelId);

  return {
    settings,
    activeModel,
    server,
    serverDictates,
    tinyAsrDefaultLanguages,
    preferredLanguages,
    chosenLanguages,
    canBeAutomatic,
    listenModels,
    listenState,
    activeListen,
  };
}

export function useVoiceLanguageState(store: () => SettingsVoiceStore) {
  const { t, format } = useText();
  const listen = useListenModelState(store, () => format.locale);
  const { settings, activeModel, serverDictates, tinyAsrDefaultLanguages } = listen;

  const fixedLanguage = () => {
    const model = activeModel();
    return model && !model.supportsLanguage && !serverDictates() ? FIXED_LANGUAGE[model.id] : undefined;
  };
  const parakeetFindsLanguage = () => !serverDictates() && settings()?.modelId === "parakeet-tdt-0.6b-v3";
  const parakeetHearsEnglish = () => !serverDictates() && settings()?.modelId === "parakeet-unified-en-0.6b";
  const languageChoosesModel = () => parakeetFindsLanguage() || parakeetHearsEnglish();
  const modelSize = (id: LocalVoiceModelId) => format.fileSize(localVoiceModelBytes(id));
  const thaiModelSize = () => {
    const languages = settings()?.preferredLanguages ?? tinyAsrDefaultLanguages();
    return format.fileSize(tinyAsrBytesForLanguages([...languages, "th"], { explicitLanguage: "th" }));
  };
  const modelLanguages = createMemo(() => (serverDictates() ? undefined : activeModel()?.languages));
  const shownLanguage = (): VoiceLanguage | null => {
    const saved = settings();
    return saved ? shownVoiceLanguage(saved, serverDictates()) : null;
  };
  const languageDescription = (): string => {
    if (parakeetFindsLanguage())
      return t("settings.voice.language.parakeetChoose", {
        englishSize: modelSize("parakeet-unified-en-0.6b"),
        thaiSize: thaiModelSize(),
        chineseSize: modelSize("qwen3-asr-0.6b"),
        size: modelSize("whisper-turbo"),
      });
    if (parakeetHearsEnglish())
      return t("settings.voice.language.parakeetEnglish", {
        automaticSize: modelSize("parakeet-tdt-0.6b-v3"),
        thaiSize: thaiModelSize(),
        chineseSize: modelSize("qwen3-asr-0.6b"),
        size: modelSize("whisper-turbo"),
      });
    const fixed = fixedLanguage();
    if (fixed?.description) return t(fixed.description);
    const automatic = serverDictates() || activeModel()?.supportsAutomaticLanguage;
    return t(
      modelLanguages() && !automatic ? "settings.voice.language.modelLanguages" : "settings.voice.language.description",
    );
  };
  const allowAutomaticLanguage = () => serverDictates() || Boolean(activeModel()?.supportsAutomaticLanguage);
  const languageLocked = () =>
    !settings() || (!serverDictates() && activeModel()?.supportsLanguage === false && !languageChoosesModel());
  const chooseLanguage = (language: VoiceLanguage) => {
    if (languageChoosesModel()) store().useModelForLanguage(parakeetLanguageModel(language), language);
    else store().setLanguage(language);
  };
  const tinyAsrControls = createMemo(() => {
    if (serverDictates() || settings()?.modelId !== "tinyasr") return undefined;
    return {
      downloadedPacks: store().state.tinyAsrPacks,
      downloading: store().state.statuses.tinyasr?.phase === "downloading",
      onDownloadLanguage: (language: Parameters<SettingsVoiceStore["downloadTinyAsrLanguage"]>[0]) =>
        store().downloadTinyAsrLanguage(language, listen.chosenLanguages()),
      onRemoveLanguage: (language: Parameters<SettingsVoiceStore["removeTinyAsrLanguage"]>[0]) =>
        store().removeTinyAsrLanguage(language, listen.chosenLanguages()),
    };
  });

  return {
    ...listen,
    shownLanguage,
    modelLanguages,
    allowAutomaticLanguage,
    languageDescription,
    languageLocked,
    chooseLanguage,
    tinyAsrControls,
  };
}
