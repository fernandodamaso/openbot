import {
  AGENT_AUTOMATION_LEVELS,
  AGENT_DEFAULT_SETTING_KEYS,
  type AgentAutomationLevel,
  type AgentDefaultChoice,
  type AgentDefaultKey,
  type AgentDefaultSetting,
  type AgentDefaults,
  type ClientAgentSummary,
  defaultAgentAutomationLevel,
  ownAgentAutomationLevel,
} from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  Alert,
  AlertContent,
  AlertDescription,
  Button,
  buttonVariants,
  ChevronDown,
  ChevronRight,
  DropdownMenu,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  SwitchField,
  Text,
} from "@openbot/ui";
import { For, Show } from "solid-js";
import { MenuMark } from "../../components/MenuMark";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { AgentFaces } from "../agents/AgentFace";
import { AutomationLimitRow } from "./AutomationLimitRow";
import { PlanStartRow } from "./PlanStartRow";

const CHOICES: AgentDefaultChoice[] = ["default", "on", "off"];
const AUTOMATION_CHOICES: AgentDefaultChoice[] = ["default", "off", "view", "on"];
const AUTOMATION_LEVELS: AgentAutomationLevel[] = [...AGENT_AUTOMATION_LEVELS];

export type AgentDefaultsAgent = Pick<
  ClientAgentSummary,
  "id" | "name" | "avatarSeed" | "avatarHue" | "avatarUrl" | AgentDefaultKey | "automationLevel" | "busyMessageMode"
>;

const AGENT_DEFAULT_TEXT: Record<AgentDefaultSetting, { title: AppTextKey; description: AppTextKey }> = {
  allowAutomation: {
    title: "agentSettings.automation.title",
    description: "agentSettings.automation.description",
  },
  allowNewChat: {
    title: "agentSettings.agentNewChat.title",
    description: "agentSettings.agentNewChat.description",
  },
  quickAcknowledgement: {
    title: "agentSettings.quickAcknowledgement.title",
    description: "agentSettings.quickAcknowledgement.description",
  },
  busyMessageMode: { title: "settings.busyMessage.title", description: "settings.busyMessage.description" },
};

export function agentDefaultSettingTitle(setting: AgentDefaultSetting): AppTextKey {
  return AGENT_DEFAULT_TEXT[setting].title;
}

export function agentDefaultChoice(agent: AgentDefaultsAgent, setting: AgentDefaultSetting): AgentDefaultChoice {
  if (setting === "busyMessageMode") {
    if (agent.busyMessageMode === undefined) return "default";
    return agent.busyMessageMode === "steer" ? "on" : "off";
  }
  if (setting === "allowAutomation") {
    const level = ownAgentAutomationLevel(agent);
    if (level === undefined) return "default";
    return level === "full" ? "on" : level;
  }
  const own = agent[setting];
  if (own === undefined) return "default";
  return own ? "on" : "off";
}

export interface SettingsAgentsTabProps {
  agents: readonly AgentDefaultsAgent[];
  loadFailed: boolean;
  defaults: AgentDefaults;
  steer: boolean;
  automationLevelSupported?: boolean;
  setting: AgentDefaultSetting | null;
  scope?: "computer" | "server";
  menuMount: HTMLElement | undefined;
  onOpen: (setting: AgentDefaultSetting) => void;
  onDefaultChange: (setting: AgentDefaultSetting, on: boolean) => void;
  onAutomationDefaultChange?: (level: AgentAutomationLevel) => void;
  onPlanStartChange: (value: number | null) => void;
  onAutomationLimitChange: (value: number) => void;
  onCommitCoAuthorChange: (on: boolean) => void;
  onChoiceChange: (agentIds: readonly string[], setting: AgentDefaultSetting, choice: AgentDefaultChoice) => void;
}

export function SettingsAgentsTab(props: SettingsAgentsTabProps) {
  const { t } = useText();
  const hasAutomationLevels = () =>
    props.automationLevelSupported === true && props.onAutomationDefaultChange !== undefined;
  const automationDefault = () => defaultAgentAutomationLevel(props.defaults);
  const defaultOn = (setting: AgentDefaultSetting) =>
    setting === "busyMessageMode" ? props.steer : props.defaults[setting];
  const isOn = (agent: AgentDefaultsAgent, setting: AgentDefaultSetting) => {
    const choice = agentDefaultChoice(agent, setting);
    if (setting === "allowAutomation" && hasAutomationLevels()) {
      const effective = choice === "default" ? automationDefault() : choice === "on" ? "full" : choice;
      return effective !== "off";
    }
    return choice === "default" ? defaultOn(setting) : choice === "on";
  };
  const automationLevelLabel = (level: AgentAutomationLevel) => {
    if (level === "view") return t("settings.agentDefaults.viewOnly");
    if (level === "full") return t("settings.agentDefaults.full");
    return t("settings.agentDefaults.off");
  };
  const defaultSummaryLabel = (setting: AgentDefaultSetting) => {
    if (setting === "allowAutomation" && hasAutomationLevels()) return automationLevelLabel(automationDefault());
    return valueLabel(setting, defaultOn(setting));
  };
  const valueLabel = (setting: AgentDefaultSetting, on: boolean) => {
    if (setting === "busyMessageMode")
      return t(on ? "agentSettings.busyMessage.steer" : "agentSettings.busyMessage.queue");
    return t(on ? "settings.agentDefaults.on" : "settings.agentDefaults.off");
  };
  const choiceLabel = (setting: AgentDefaultSetting, choice: AgentDefaultChoice) => {
    if (setting === "allowAutomation" && hasAutomationLevels()) {
      if (choice === "default")
        return t("settings.agentDefaults.followDefault", { value: automationLevelLabel(automationDefault()) });
      return automationLevelLabel(choice === "on" ? "full" : choice);
    }
    if (choice !== "default") return valueLabel(setting, choice === "on");
    if (setting === "busyMessageMode")
      return t(props.steer ? "agentSettings.busyMessage.appDefaultSteer" : "agentSettings.busyMessage.appDefaultQueue");
    return t("settings.agentDefaults.followDefault", { value: valueLabel(setting, defaultOn(setting)) });
  };
  const choicesFor = (setting: AgentDefaultSetting) =>
    setting === "allowAutomation" && hasAutomationLevels() ? AUTOMATION_CHOICES : CHOICES;

  const loadError = () => (
    <Show when={props.loadFailed}>
      <Alert tone="danger" role="alert" report={{ operation: "settings", source: "system", cause_code: "unknown" }}>
        <AlertContent>
          <AlertDescription>{t("settings.agentDefaults.loadFailed")}</AlertDescription>
        </AlertContent>
      </Alert>
    </Show>
  );

  const list = () => (
    <SettingsSection title={t("settings.agentDefaults.title")} description={t("settings.agentDefaults.description")}>
      <ItemGroup class="settings-modal-card">
        <For each={AGENT_DEFAULT_SETTING_KEYS}>
          {(setting) => {
            const on = () => props.agents.filter((agent) => isOn(agent, setting));
            return (
              <Item
                data-settings-row={agentDefaultSettingTitle(setting)}
                class="settings-modal-row integrations-hub-row"
              >
                <Button
                  type="button"
                  variant="ghost"
                  class="integrations-hub-hitarea"
                  aria-label={t("settings.agentDefaults.open", { name: t(agentDefaultSettingTitle(setting)) })}
                  onClick={() => props.onOpen(setting)}
                />
                <ItemContent>
                  <ItemTitle>{t(agentDefaultSettingTitle(setting))}</ItemTitle>
                  <ItemDescription>
                    {t("settings.agentDefaults.value", { value: defaultSummaryLabel(setting) })}
                  </ItemDescription>
                </ItemContent>
                <ItemActions class="integrations-hub-actions">
                  <AgentFaces
                    agents={on()}
                    label={t("settings.agentDefaults.agentList", {
                      names: on()
                        .map((agent) => agent.name)
                        .join(", "),
                    })}
                  />
                  <Show when={props.agents.length > 0}>
                    <Text variant="label-sm" tone="muted" class="server-roles-member-count">
                      {t("settings.agentDefaults.count", {
                        on: String(on().length),
                        total: String(props.agents.length),
                      })}
                    </Text>
                  </Show>
                  <ChevronRight class="integrations-hub-chevron" aria-hidden="true" />
                </ItemActions>
              </Item>
            );
          }}
        </For>
      </ItemGroup>
    </SettingsSection>
  );

  const commitSection = () => (
    <SettingsSection title={t("settings.commitCoAuthor.sectionTitle")}>
      <ItemGroup class="settings-modal-card">
        <SwitchField
          checked={props.defaults.commitCoAuthor}
          onChange={props.onCommitCoAuthorChange}
          label={t("settings.commitCoAuthor.title")}
          description={t("settings.commitCoAuthor.description")}
        />
      </ItemGroup>
    </SettingsSection>
  );

  const settingPage = (setting: AgentDefaultSetting) => {
    const title = () => t(agentDefaultSettingTitle(setting));
    const description = () => t(AGENT_DEFAULT_TEXT[setting].description);
    const common = () => {
      const choices = props.agents.map((agent) => agentDefaultChoice(agent, setting));
      const [first] = choices;
      return first !== undefined && choices.every((choice) => choice === first) ? first : undefined;
    };
    const setAllLabel = () => t("settings.agentDefaults.setAllLabel", { setting: title() });
    const choices = () => choicesFor(setting);
    const defaultNote = () =>
      setting === "allowAutomation" && hasAutomationLevels()
        ? t(
            automationDefault() === "off"
              ? "agentSettings.automation.noteOff"
              : automationDefault() === "view"
                ? "agentSettings.automation.noteView"
                : "agentSettings.automation.noteFull",
          )
        : description();
    return (
      <>
        <SettingsSection
          title={t("settings.agentDefaults.defaultTitle")}
          description={t("settings.agentDefaults.defaultDescription")}
        >
          <ItemGroup class="settings-modal-card">
            <Show
              when={setting === "allowAutomation" && hasAutomationLevels()}
              fallback={
                <SwitchField
                  checked={defaultOn(setting)}
                  onChange={(next) => props.onDefaultChange(setting, next)}
                  label={title()}
                  description={description()}
                />
              }
            >
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{title()}</ItemTitle>
                  <ItemDescription>{defaultNote()}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Select<AgentAutomationLevel>
                    options={AUTOMATION_LEVELS}
                    value={automationDefault()}
                    placement="bottom-end"
                    onChange={(next) => {
                      if (next && next !== automationDefault()) props.onAutomationDefaultChange?.(next);
                    }}
                    itemComponent={(item) => (
                      <SelectItem item={item.item}>{automationLevelLabel(item.item.rawValue)}</SelectItem>
                    )}
                  >
                    <SelectTrigger size="sm" class="server-roles-level" aria-label={title()}>
                      <SelectValue<AgentAutomationLevel>>
                        {(state) => automationLevelLabel(state.selectedOption() ?? automationDefault())}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent mount={props.menuMount} />
                  </Select>
                </ItemActions>
              </Item>
            </Show>
            <Show when={setting === "quickAcknowledgement"}>
              <PlanStartRow
                value={props.defaults.planStartAfterMs}
                menuMount={props.menuMount}
                onChange={props.onPlanStartChange}
              />
            </Show>
          </ItemGroup>
        </SettingsSection>
        <Show when={props.agents.length > 0}>
          <SettingsSection
            title={t("settings.agentDefaults.agents")}
            actions={
              <DropdownMenu.Root placement="bottom-end" gutter={4} modal={false}>
                <DropdownMenu.Trigger
                  class={`${buttonVariants({ variant: "ghost", size: "sm" })} server-roles-member-trigger`}
                  aria-label={setAllLabel()}
                >
                  <span class="server-roles-member-summary">{t("settings.agentDefaults.setAll")}</span>
                  <ChevronDown aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal mount={props.menuMount ?? document.body}>
                  <DropdownMenu.Content>
                    <DropdownMenu.RadioGroup
                      aria-label={setAllLabel()}
                      value={common() ?? ""}
                      onChange={(value: string) => {
                        const choice = choices().find((item) => item === value);
                        if (!choice) return;
                        const changed = props.agents
                          .filter((agent) => agentDefaultChoice(agent, setting) !== choice)
                          .map((agent) => agent.id);
                        if (changed.length > 0) props.onChoiceChange(changed, setting, choice);
                      }}
                    >
                      <For each={choices()}>
                        {(choice) => (
                          <DropdownMenu.RadioItem value={choice} closeOnSelect>
                            <MenuMark on={common() === choice} />
                            {choiceLabel(setting, choice)}
                          </DropdownMenu.RadioItem>
                        )}
                      </For>
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            }
          >
            <ItemGroup class="settings-modal-card">
              <For each={props.agents}>
                {(agent) => (
                  <Item class="settings-modal-row">
                    <ItemMedia>
                      <span class="integrations-agent-face" data-size="md">
                        <AgentAvatar agent={agent} motion="idle" />
                      </span>
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{agent.name}</ItemTitle>
                    </ItemContent>
                    <ItemActions>
                      <Select<AgentDefaultChoice>
                        options={choices()}
                        value={agentDefaultChoice(agent, setting)}
                        placement="bottom-end"
                        onChange={(choice) => {
                          if (choice && choice !== agentDefaultChoice(agent, setting))
                            props.onChoiceChange([agent.id], setting, choice);
                        }}
                        itemComponent={(item) => (
                          <SelectItem item={item.item}>{choiceLabel(setting, item.item.rawValue)}</SelectItem>
                        )}
                      >
                        <SelectTrigger
                          size="sm"
                          class="server-roles-level"
                          aria-label={t("settings.agentDefaults.agentLabel", { setting: title(), agent: agent.name })}
                        >
                          <SelectValue<AgentDefaultChoice>>
                            {(state) => choiceLabel(setting, state.selectedOption())}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent mount={props.menuMount} />
                      </Select>
                    </ItemActions>
                  </Item>
                )}
              </For>
            </ItemGroup>
          </SettingsSection>
        </Show>
        <Show when={setting === "allowAutomation"}>
          <SettingsSection
            title={t("settings.automationLimit.sectionTitle")}
            description={t(
              props.scope === "server"
                ? "settings.automationLimit.sectionDescriptionServer"
                : "settings.automationLimit.sectionDescription",
            )}
          >
            <ItemGroup class="settings-modal-card">
              <AutomationLimitRow
                value={props.defaults.automationRunsPerHour}
                menuMount={props.menuMount}
                onChange={props.onAutomationLimitChange}
              />
            </ItemGroup>
          </SettingsSection>
        </Show>
      </>
    );
  };

  return (
    <>
      {loadError()}
      <Show
        when={props.setting}
        fallback={
          <>
            {list()}
            {commitSection()}
          </>
        }
        keyed
      >
        {(setting) => settingPage(setting)}
      </Show>
    </>
  );
}
