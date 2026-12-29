import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { HostSharedInstructions, OpenBotDesktopApi } from "@openbot/contracts/ipc";
import { Item, SwitchField, Text } from "@openbot/ui";
import { ResizableTextarea } from "@openbot/ui/components/ResizableTextarea";
import { SettingsField } from "@openbot/ui/components/SettingsPanel";
import { InstructionsLimit, instructionsTooLong } from "@openbot/ui/features/agents/InstructionsLimit";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Show, untrack } from "solid-js";
import { createSwitchChoice } from "./switch-choice";

export type HostSharedInstructionsCalls = Pick<
  OpenBotDesktopApi["hostAdmin"],
  "getSharedInstructions" | "setSharedInstructions"
>;

export interface ServerSharedInstructionsOptions {
  calls?: HostSharedInstructionsCalls;
}

type SharedInstructionsField = "aboutUser" | "rules";

const TEXT_LIMIT = INPUT_LIMITS.sharedInstructionsText;

function sameText(left: HostSharedInstructions, right: HostSharedInstructions): boolean {
  return left.aboutUser === right.aboutUser && left.rules === right.rules;
}

export function ServerSharedInstructionsSetting(
  props: ServerSharedInstructionsOptions & {
    serverId: string;
    online: boolean;
    disabled: boolean;
    run: (key: string, action: () => Promise<void>) => Promise<boolean>;
    agentsCard: (customBehavior: JSX.Element) => JSX.Element;
  },
) {
  const { t, errorMessage } = useText();
  const calls = (): HostSharedInstructionsCalls => props.calls ?? window.openbot.hostAdmin;
  const [saved, setSaved] = createSignal<HostSharedInstructions | null>(null);
  const [draft, setDraft] = createSignal<HostSharedInstructions | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const choice = createSwitchChoice(() => props.serverId);
  const newest = new Map<string, HostSharedInstructions>();
  let generation = 0;

  const unsaved = () => {
    const current = saved();
    const next = draft();
    return current !== null && next !== null && !sameText(next, current);
  };

  function load(serverId: string): void {
    const current = ++generation;
    setLoadError(null);
    untrack(calls)
      .getSharedInstructions(serverId)
      .then(
        (next) => {
          if (current !== generation) return;
          const typed = unsaved();
          newest.set(serverId, next);
          setSaved(next);
          setDraft((previous) => (typed && previous ? { ...previous, enabled: next.enabled } : next));
        },
        (error: unknown) => {
          if (current === generation && saved() === null)
            setLoadError(errorMessage(error, t("server.settings.sharedInstructionsLoadFailed")));
        },
      );
  }

  createEffect(
    () => ({ serverId: props.serverId, online: props.online }),
    ({ serverId, online }, previous) => {
      if (serverId !== previous?.serverId) {
        setSaved(null);
        setDraft(null);
        load(serverId);
        return;
      }
      if (!online || previous.online) return;
      if (untrack(unsaved)) void untrack(save);
      else load(serverId);
    },
  );

  function store(build: (current: HostSharedInstructions) => HostSharedInstructions): Promise<boolean> {
    const serverId = props.serverId;
    const host = calls();
    return props.run("sharedInstructions", async () => {
      const current = newest.get(serverId);
      if (!current) return;
      const stored = await host.setSharedInstructions(build(current), serverId);
      newest.set(serverId, stored);
      if (untrack(() => props.serverId) !== serverId) return;
      generation += 1;
      setSaved(stored);
      setDraft((previous) => (previous ? { ...previous, enabled: stored.enabled } : stored));
    });
  }

  function toggle(enabled: boolean): void {
    if (!saved()) return;
    choice.choose(enabled, () => store((current) => ({ ...current, enabled })));
  }

  function change(field: SharedInstructionsField, text: string): void {
    const current = draft();
    if (current) setDraft({ ...current, [field]: text });
  }

  async function save(): Promise<void> {
    const next = draft();
    const current = saved();
    if (!next || !current || sameText(next, current)) return;
    if (instructionsTooLong(next.aboutUser, TEXT_LIMIT) || instructionsTooLong(next.rules, TEXT_LIMIT)) return;
    const stored = await store((server) => ({ ...next, enabled: server.enabled }));
    const latest = draft();
    if (stored && latest && !sameText(latest, next)) await save();
  }

  const enabled = () => choice.shown(draft()?.enabled ?? false);
  const aboutUser = () => draft()?.aboutUser ?? "";
  const rules = () => draft()?.rules ?? "";
  const loading = () => draft() === null;
  const switchUnavailable = () => props.disabled || loading();

  const customBehavior = (
    <Show
      when={loadError() === null}
      fallback={
        <Item>
          <Text variant="caption" tone="danger" role="alert">
            {loadError()}
          </Text>
        </Item>
      }
    >
      <div class="server-custom-behavior">
        <SwitchField
          size="default"
          checked={enabled()}
          disabled={switchUnavailable()}
          onChange={toggle}
          label={t("server.settings.customBehavior")}
          description={t("server.settings.customBehaviorDescription")}
        />
        <Show when={enabled()}>
          <div class="server-custom-behavior-fields">
            <SettingsField label={t("server.settings.aboutUser")}>
              <ResizableTextarea
                class="settings-instructions-input"
                rows="4"
                aria-label={t("server.settings.aboutUser")}
                resizeLabel={t("server.settings.aboutUserResize")}
                placeholder={t("server.settings.aboutUserPlaceholder")}
                invalid={instructionsTooLong(aboutUser(), TEXT_LIMIT)}
                disabled={loading()}
                value={aboutUser()}
                onValueChange={(text) => change("aboutUser", text)}
                data-own-save={aboutUser() === saved()?.aboutUser ? "done" : "pending"}
                onBlur={() => void save()}
              />
              <InstructionsLimit text={aboutUser()} limit={TEXT_LIMIT} />
            </SettingsField>
            <SettingsField label={t("server.settings.sharedRules")}>
              <ResizableTextarea
                class="settings-instructions-input"
                rows="6"
                aria-label={t("server.settings.sharedRules")}
                resizeLabel={t("server.settings.sharedRulesResize")}
                placeholder={t("server.settings.sharedRulesPlaceholder")}
                invalid={instructionsTooLong(rules(), TEXT_LIMIT)}
                disabled={loading()}
                value={rules()}
                onValueChange={(text) => change("rules", text)}
                data-own-save={rules() === saved()?.rules ? "done" : "pending"}
                onBlur={() => void save()}
              />
              <InstructionsLimit text={rules()} limit={TEXT_LIMIT} />
            </SettingsField>
          </div>
        </Show>
      </div>
    </Show>
  );

  return props.agentsCard(customBehavior);
}
