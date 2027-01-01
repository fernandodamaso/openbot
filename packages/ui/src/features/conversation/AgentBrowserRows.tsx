import { Monitor, Text } from "@openbot/ui";
import { SettingsLinkGroup } from "@openbot/ui/components/SettingsPanel";
import { Show } from "solid-js";
import { useText } from "../../text";
import {
  type BrowserProfileChoice,
  BrowserProfileSelect,
  type BrowserProfileSelectProfile,
} from "../browser/BrowserProfileSelect";
import {
  type BrowserServerComputerOptions,
  BrowserServerComputerSwitch,
  useBrowserServerComputerText,
} from "../browser/BrowserServerComputer";

interface AgentBrowserRowsProps {
  profile: BrowserProfileChoice;
  profiles: readonly BrowserProfileSelectProfile[] | undefined;
  profileMoved: boolean;
  computer: BrowserServerComputerOptions | undefined;
  onProfileChange: (choice: BrowserProfileChoice) => void;
  onCreateProfile: (name: string) => Promise<string>;
}

export function AgentBrowserRows(props: AgentBrowserRowsProps) {
  const { t } = useText();
  const computerText = useBrowserServerComputerText();

  const ownProxy = (): string | undefined => props.profiles?.find((profile) => profile.id === props.profile)?.proxy;

  return (
    <>
      <SettingsLinkGroup inset class="agent-settings-runtime-rows" title={t("agentSettings.groups.browser")}>
        <Show when={props.computer}>
          {(options) => (
            <div class="agent-settings-switch-row">
              <span class="settings-link-label">
                <span class="settings-link-icon">
                  <Monitor aria-hidden="true" />
                </span>
                <span class="settings-link-text">{computerText.label(options())}</span>
              </span>
              <BrowserServerComputerSwitch options={options()} />
            </div>
          )}
        </Show>
        <BrowserProfileSelect
          value={props.profile}
          profiles={props.profiles}
          onChange={props.onProfileChange}
          onCreate={props.onCreateProfile}
        />
      </SettingsLinkGroup>
      <Show when={props.computer}>
        {(options) => (
          <Text as="p" class="agent-settings-runtime-note" variant="caption" tone="muted" role="status">
            {computerText.status(options())}
          </Text>
        )}
      </Show>
      <Show when={props.computer && ownProxy()}>
        {(proxy) => (
          <Text as="p" class="agent-settings-runtime-note" variant="caption" tone="muted">
            {t("agentSettings.browserComputer.ownProxy", { proxy: proxy() })}
          </Text>
        )}
      </Show>
      <Show when={props.profileMoved}>
        <Text as="p" class="agent-settings-runtime-note" variant="caption" tone="warning" role="status">
          {t("agentSettings.browserProfile.movedNote")}
        </Text>
      </Show>
    </>
  );
}
