import {
  buttonVariants,
  ChevronDown,
  DropdownMenu,
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
  SettingsSection,
} from "@openbot/ui";
import { For, Show } from "solid-js";
import {
  AVATAR_STYLES,
  type AvatarStyle,
  agentsWithDrawnAvatar,
  avatarStyleForSeed,
  sharedAvatarStyle,
} from "../../bloub-avatar";
import { MenuMark } from "../../components/MenuMark";
import { useText } from "../../text";
import { AgentFaces } from "../agents/AgentFace";
import { AVATAR_STYLE_LABELS } from "../agents/AvatarStyleTabs";
import type { AgentModelsAgent } from "./agent-models";

export function AgentAvatarStyleSection(props: {
  agents: readonly AgentModelsAgent[];
  disabled: boolean;
  menuMount: HTMLElement | undefined;
  onChange: (style: AvatarStyle) => void;
}) {
  const { t } = useText();
  const drawn = () => agentsWithDrawnAvatar(props.agents);
  const shared = () => sharedAvatarStyle(props.agents);
  const stylesInUse = () => {
    const styles = new Set(drawn().map((agent) => avatarStyleForSeed(agent.avatarSeed)));
    return AVATAR_STYLES.filter((style) => styles.has(style));
  };
  const setAllLabel = () => t("settings.agentDefaults.setAllLabel", { setting: t("agentSettings.avatar.style") });
  return (
    <Show when={drawn().length > 0}>
      <SettingsSection title={t("agentSettings.avatar.style")} description={t("settings.agentAvatarStyle.description")}>
        <ItemGroup class="settings-modal-card">
          <Item data-settings-row="agentSettings.avatar.style" class="settings-modal-row">
            <ItemContent>
              <ItemTitle>
                {stylesInUse()
                  .map((style) => t(AVATAR_STYLE_LABELS[style]))
                  .join(", ")}
              </ItemTitle>
            </ItemContent>
            <ItemActions class="integrations-hub-actions">
              <AgentFaces agents={drawn()} />
              <DropdownMenu.Root placement="bottom-end" gutter={4} modal={false}>
                <DropdownMenu.Trigger
                  class={`${buttonVariants({ variant: "ghost", size: "sm" })} server-roles-member-trigger`}
                  aria-label={setAllLabel()}
                  disabled={props.disabled}
                >
                  <span class="server-roles-member-summary">{t("settings.agentDefaults.setAll")}</span>
                  <ChevronDown aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal mount={props.menuMount ?? document.body}>
                  <DropdownMenu.Content>
                    <DropdownMenu.RadioGroup
                      aria-label={setAllLabel()}
                      value={shared() ?? ""}
                      onChange={(value: string) => {
                        const style = AVATAR_STYLES.find((option) => option === value);
                        if (style && style !== shared()) props.onChange(style);
                      }}
                    >
                      <For each={AVATAR_STYLES}>
                        {(style) => (
                          <DropdownMenu.RadioItem value={style} closeOnSelect>
                            <MenuMark on={shared() === style} />
                            {t(AVATAR_STYLE_LABELS[style])}
                          </DropdownMenu.RadioItem>
                        )}
                      </For>
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </ItemActions>
          </Item>
        </ItemGroup>
      </SettingsSection>
    </Show>
  );
}
