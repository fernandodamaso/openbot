import { providerDisplayName } from "@openbot/contracts/agent-providers";
import { Typography } from "heroui-native";
import { View } from "react-native";
import { openFreeModel, openProviders } from "@/features/agents/components/provider-setup-failure";
import type { NewAgentReadiness } from "@/features/agents/model/new-agent-readiness";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { showsOnline } from "@/features/workspace/model/server-status";
import { InlineAction } from "@/shared/components/states/state-views";
import { useText } from "@/shared/lib/text";

export function NewAgentNotice({ serverId, readiness }: { serverId: string; readiness: NewAgentReadiness }) {
  const { t } = useText();
  const connectingTo = useMobileWorkspaceSelector((workspace) => {
    const server = workspace.servers.find((candidate) => candidate.id === serverId);
    return server?.state === "connecting" && !showsOnline(server) ? server.name : null;
  });
  const managesProviders = useMobileWorkspaceSelector((workspace) => workspace.canManageProviders(serverId));
  if (connectingTo !== null) return <NoticeText text={t("mobile.agent.add.connecting", { server: connectingTo })} />;
  if (readiness.state === "other")
    return (
      <NoticeText
        text={t("mobile.agent.add.otherProvider", {
          unavailable: providerDisplayName(readiness.unavailable),
          provider: providerDisplayName(readiness.other.provider),
        })}
      />
    );
  if (readiness.state !== "blocked") return null;
  if (!managesProviders) return <NoticeText text={t("mobile.agent.add.noProviderReadyAsk")} />;
  return (
    <View className="items-center gap-1">
      <NoticeText text={t("mobile.agent.add.noProviderReady")} />
      <View className="flex-row flex-wrap justify-center gap-x-5">
        <InlineAction label={t("mobile.agent.add.openProviders")} onPress={() => openProviders(serverId)} />
        {readiness.freeModels ? (
          <InlineAction label={t("mobile.agent.add.useFreeModel")} onPress={() => openFreeModel(serverId)} />
        ) : null}
      </View>
    </View>
  );
}

function NoticeText({ text }: { text: string }) {
  return (
    <Typography.Paragraph type="body-sm" align="center" className="text-text-secondary">
      {text}
    </Typography.Paragraph>
  );
}
