import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { quitShortcutHintShown } from "../../quit-shortcut-hint";
import { remoteMcpSignIn } from "../servers/server-capabilities";
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { appSettingRowOpener } from "../settings/setting-link-targets";
import { useSettings } from "../settings/settings-context";
import { networkRouteSettingShown } from "../settings/settings-tabs";

export function useConversationAppLinks() {
  const platform = usePlatform();
  const { globalSearchOpen } = useNavigation();
  const { activeServer, activeServerSupportsCapability, joinServerOpen, servers } = useServers();
  const { serverSettingsOpen } = useServerSettings();
  const settings = useSettings();
  return {
    appSettingOpener: appSettingRowOpener(
      () => ({
        platform: platform.appInfo()?.platform,
        chatWindow: platform.secondaryWindow,
        proactivity: activeServerSupportsCapability("follow-ups-v1"),
        meetEnabled: platform.appInfo()?.meetEnabled,
        networkRoute: networkRouteSettingShown(servers()),
      }),
      settings.openAppSettingRow,
    ),
    overlayOpen: () =>
      globalSearchOpen() ||
      joinServerOpen() ||
      serverSettingsOpen() ||
      settings.appSettingsOpen() ||
      settings.skillsMarketplaceOpen() ||
      quitShortcutHintShown(),
    openMcpSignIn: () => {
      const server = activeServer();
      if (!server || (server.kind === "remote" && !remoteMcpSignIn(server))) return undefined;
      return (mcpServerId: string) => {
        settings.setPendingMcpSignIn(mcpServerId);
        settings.setSkillsMarketplaceOpen(true);
      };
    },
    mcpSignedIn: (mcpServerId: string) => {
      const known = settings.mcpSignIns();
      if (!known || known.serverId !== activeServer()?.id) return undefined;
      return known.states[mcpServerId]?.signedIn === true;
    },
    refreshMcpSignIns: () => settings.refreshMcpSignIns(activeServer()?.id),
  };
}
