import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";
import type { ProviderSwitchSetting } from "@openbot/ui/features/settings/ProviderSettingsPage";
import { useText } from "@openbot/ui/text";
import { createHostSetting } from "./host-setting-state";

export type HostPromptSuggestionsCalls = Pick<
  OpenBotDesktopApi["hostAdmin"],
  "getPromptSuggestions" | "setPromptSuggestions"
>;

export interface HostPromptSuggestionsOptions {
  calls?: HostPromptSuggestionsCalls;
}

export interface ProviderPromptSuggestionsSource extends HostPromptSuggestionsOptions {
  serverId: string;
}

export function createProviderPromptSuggestions(
  source: () => ProviderPromptSuggestionsSource | undefined,
  status: () => unknown,
): () => ProviderSwitchSetting | undefined {
  const { t } = useText();
  const calls = (): HostPromptSuggestionsCalls => source()?.calls ?? window.openbot.hostAdmin;
  const setting = createHostSetting<boolean, boolean>({
    serverId: () => source()?.serverId,
    status,
    read: async (serverId) => (await calls().getPromptSuggestions(serverId)).enabled,
    save: (serverId) => {
      const host = calls();
      return async (enabled) => (await host.setPromptSuggestions(enabled, serverId)).enabled;
    },
    loadFailed: () => t("provider.settings.promptSuggestionsLoadFailed"),
    shows: (enabled) => enabled,
  });
  return () => (source() ? setting.control : undefined);
}
