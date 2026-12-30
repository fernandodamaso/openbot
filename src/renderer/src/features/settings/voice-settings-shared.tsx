import {
  AUTOMATIC_VOICE_LANGUAGE,
  type ComputerUseState,
  type MacPermissionId,
  type MicrophoneAccess,
  VOICE_MODELS,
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
} from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onCleanup, onSettled } from "solid-js";
import { MacPermissionRow, PermissionRow } from "../computer-use/ComputerUseSetup";
import { computerUsePort } from "../computer-use/computer-use-port";
import { screenAskPort } from "../screen-ask/screen-ask-port";
import type { SettingsVoiceStore } from "./settings-voice-store";
import type { ModelState } from "./VoiceModelPicker";
import { type CatalogModel, defaultPreferredLanguages, listenModel } from "./voice-model-catalog";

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
}): JSX.Element {
  const { t } = useText();
  const [permissions, setPermissions] = createSignal<ComputerUseState["permissions"]>([]);
  const [microphone, setMicrophone] = createSignal<MicrophoneAccess>("unknown");
  const [busy, setBusy] = createSignal<MacPermissionId | "microphone" | null>(null);
  let disposed = false;

  const shownPermissions = createMemo(() => {
    const allowed = props.permissionIds;
    if (!allowed) return permissions();
    return permissions().filter((permission) => allowed.includes(permission.id));
  });

  function show(state: ComputerUseState): void {
    if (!disposed) setPermissions(state.permissions);
  }
  function showMicrophone(access: MicrophoneAccess): void {
    if (!disposed) setMicrophone(access);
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
    if (busy()) return;
    setBusy(permission);
    try {
      props.onOpenPermission?.(permission);
      if (permission === "microphone") {
        showMicrophone(await screenAskPort().screenAsk.requestMicrophone());
      } else {
        show(await computerUsePort().computerUse.openPermissionPane(permission));
      }
    } catch {
      load();
    } finally {
      if (!disposed) setBusy(null);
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
              disabled={busy() !== null}
              stillMissing={false}
              onOpen={(id) => void runBusy(id)}
            />
          )}
        </For>
        <PermissionRow
          icon={Mic}
          title={t(props.microphoneTitleKey)}
          description={t(props.microphoneDescriptionKey)}
          granted={microphone() === "granted"}
          busy={busy() === "microphone"}
          disabled={busy() !== null}
          onOpen={() => void runBusy("microphone")}
        />
      </ItemGroup>
    </SettingsSection>
  );
}

export function useListenModelState(store: () => SettingsVoiceStore, locale: () => string) {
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
