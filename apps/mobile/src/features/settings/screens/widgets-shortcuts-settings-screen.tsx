import { router } from "expo-router";
import { Typography } from "heroui-native";
import { useEffect } from "react";
import { useUniwind } from "uniwind";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { QuickActionsSection } from "@/features/quick-actions/components/quick-actions-section";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { assistantSettings } from "@/features/shortcuts/assistant-native";
import { loadShortcutAgent, useShortcutAgent } from "@/features/shortcuts/model/shortcut-agent";
import { shortcutsShown } from "@/features/shortcuts/shortcuts-native";
import { useSavedCustomWidgets } from "@/features/widgets/model/custom-widget-cache";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { layoutPreview } from "@/shared/lib/expo-go";
import { useText } from "@/shared/lib/text";
import { Layers, LayoutGrid, Sparkles } from "@/shared/ui/icons";

export function WidgetsShortcutsSettingsScreen() {
  const { t } = useText();
  const { theme } = useUniwind();
  const widgetsSupported = useMobileWorkspaceSelector((workspace) =>
    workspace.servers.some((server) => workspace.canUseCustomWidgets(server.id)),
  );
  const widgetsSaved = useSavedCustomWidgets((state) => Object.keys(state.servers).length > 0);
  const { session } = useMobileSession();
  const apiUrl = session?.apiUrl;
  const userId = session?.user.id;
  useEffect(() => {
    if (apiUrl && userId) void loadShortcutAgent(apiUrl, userId);
  }, [apiUrl, userId]);
  const agentLoaded = useShortcutAgent((state) => state.account !== null);
  const target = useShortcutAgent((state) => state.target);
  const agentName = useMobileWorkspaceSelector((workspace) =>
    target
      ? workspace.agents.find((agent) => agent.serverId === target.serverId && agent.id === target.agentId)?.name
      : undefined,
  );
  const hasAgents = useMobileWorkspaceSelector((workspace) => workspace.agents.length > 0);
  const noAgentKey = !hasAgents
    ? "mobile.settings.shortcuts.card.noAgents"
    : target
      ? "mobile.settings.shortcuts.unavailable"
      : "mobile.settings.shortcuts.card.noAgent.action";
  const showsWidgets = widgetsSupported || widgetsSaved || layoutPreview;
  const showsShortcuts = shortcutsShown || assistantSettings !== null;
  return (
    <SettingsContent>
      {showsWidgets || showsShortcuts ? (
        <SettingsSection>
          {showsWidgets ? (
            <SettingsRow leading={<RowIcon icon={LayoutGrid} />} onPress={() => router.push("/settings/widgets")}>
              <Typography.Paragraph>{t("mobile.widget.custom.settings.title")}</Typography.Paragraph>
            </SettingsRow>
          ) : null}
          {showsShortcuts ? (
            <SettingsRow
              leading={<RowIcon icon={assistantSettings ? Sparkles : Layers} />}
              onPress={() => router.push("/settings/shortcuts")}
              value={agentLoaded ? (agentName ?? t(noAgentKey)) : undefined}
              supportingText={shortcutsShown ? t("mobile.settings.shortcuts.setup") : undefined}
            >
              <Typography.Paragraph>
                {assistantSettings ? t("mobile.settings.assistant.title") : t("mobile.settings.shortcuts.title")}
              </Typography.Paragraph>
            </SettingsRow>
          ) : null}
        </SettingsSection>
      ) : null}
      <QuickActionsSection dark={theme === "dark"} />
    </SettingsContent>
  );
}
