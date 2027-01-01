import type { WhatsAppOverview } from "@openbot/contracts/ipc";
import { connectionKind, sharedOrchestrator } from "@openbot/contracts/messaging-connections";
import type { UseQueryResult } from "@tanstack/react-query";
import { router } from "expo-router";
import { Typography } from "heroui-native";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import { ConnectorError, ConnectorHeader, ConnectorLoading } from "@/features/servers/components/connector-header";
import { whatsappOverviewOf } from "@/features/servers/components/whatsapp-number-boundary";
import { RowDetail } from "@/features/servers/components/whatsapp-rows";
import {
  CONNECTION_KIND_KEYS,
  CONNECTOR_STATUS_KEYS,
  whatsappAttentionCount,
  whatsappNumberName,
  whatsappPhoneNumber,
  whatsappStatus,
} from "@/features/servers/model/connectors";
import { useConnectorAction } from "@/features/servers/model/use-server-connectors";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgent, MobileServer } from "@/features/workspace/model/workspace-types";
import { useText } from "@/shared/lib/text";

const AVATAR_SIZE = 32;

export function WhatsAppConnectorPage({
  server,
  query,
  agents,
}: {
  server: MobileServer;
  query: UseQueryResult<WhatsAppOverview>;
  agents: readonly MobileAgent[];
}) {
  const { t, errorMessage } = useText();
  const { addWhatsAppOrchestrator } = useMobileWorkspaceActions();
  const action = useConnectorAction(query.refetch);
  const overview = whatsappOverviewOf(query);
  if (!overview) return <ConnectorLoading query={query} />;
  const { connections, accounts } = overview;
  const serverId = server.id;
  const attention = whatsappAttentionCount(connections, agents);
  const orchestrator = sharedOrchestrator(connections, agents);
  const openLink = () => router.push({ pathname: "/server-settings/whatsapp-link", params: { serverId } });
  const failure = action.error
    ? errorMessage(
        action.error,
        t("mobile.server.connectors.actionFailed", { name: t("mobile.server.connectors.whatsapp.title") }),
      )
    : query.isError
      ? errorMessage(query.error, t("mobile.server.connectors.readFailed"))
      : null;

  return (
    <SettingsContent>
      <ConnectorHeader
        id="whatsapp"
        status={
          attention > 0
            ? t("mobile.server.connectors.whatsapp.attention", { count: attention })
            : t(CONNECTOR_STATUS_KEYS[whatsappStatus(connections, agents)])
        }
        attention={attention > 0}
        description={connections.length === 0 ? t("mobile.server.connectors.whatsapp.description") : undefined}
      />
      <ConnectorError message={failure} cause={action.error ?? query.error} />
      <SettingsSection title={connections.length > 0 ? t("mobile.server.connectors.whatsapp.numbersTitle") : undefined}>
        {connections.map((connection) => {
          const { workspaceId } = connection;
          const kind = connectionKind(connection);
          const name = whatsappNumberName(connection);
          const account = accounts.find((entry) => entry.workspaceId === workspaceId);
          const requests = account?.pendingRequests.length ?? 0;
          const chats = account?.allowedSenders.length ?? 0;
          const status = kind === "live" ? undefined : t(CONNECTION_KIND_KEYS[kind]);
          const details = [
            whatsappPhoneNumber(workspaceId),
            ...(account
              ? [
                  chats === 0
                    ? t("mobile.server.connectors.whatsapp.onlyYou")
                    : t("mobile.server.connectors.whatsapp.chats", { count: chats }),
                ]
              : []),
          ].join(" · ");
          return (
            <SettingsRow
              key={workspaceId}
              supportingText={details}
              accessibilityLabel={[
                name,
                details,
                status,
                requests > 0 ? t("mobile.server.connectors.whatsapp.waiting", { count: requests }) : undefined,
              ]
                .filter(Boolean)
                .join(", ")}
              trailing={<RowDetail text={status} attention={kind === "attention"} count={requests} />}
              onPress={() =>
                router.push({ pathname: "/server-settings/whatsapp-number", params: { serverId, workspaceId } })
              }
            >
              <Typography.Paragraph numberOfLines={2}>{name}</Typography.Paragraph>
            </SettingsRow>
          );
        })}
        <SettingsRow disclosure={false} disabled={action.busy} onPress={openLink}>
          <Typography.Paragraph className="text-accent">
            {t(
              connections.length === 0
                ? "mobile.server.connectors.whatsapp.linkTitle"
                : "mobile.server.connectors.whatsapp.linkNumber",
            )}
          </Typography.Paragraph>
        </SettingsRow>
      </SettingsSection>
      {connections.length > 0 ? (
        <SettingsSection title={t("mobile.server.connectors.whatsapp.whoAnswers")}>
          {orchestrator ? (
            <SettingsRow
              disclosure={false}
              supportingText={orchestrator.title || undefined}
              leading={
                <BloubAvatarThumbnail
                  agentId={orchestrator.id}
                  serverId={orchestrator.serverId}
                  hue={orchestrator.avatarHue}
                  color={orchestrator.avatarColor}
                  seed={orchestrator.avatarSeed}
                  size={AVATAR_SIZE}
                />
              }
            >
              <Typography.Paragraph>{orchestrator.name}</Typography.Paragraph>
            </SettingsRow>
          ) : (
            <SettingsRow disclosure={false} supportingText={t("mobile.server.connectors.whatsapp.orchestratorNone")}>
              <Typography.Paragraph>{t("mobile.server.connectors.noAgent")}</Typography.Paragraph>
            </SettingsRow>
          )}
          {orchestrator ? null : (
            <SettingsRow
              disclosure={false}
              disabled={action.busy}
              onPress={() =>
                void action.perform(async () => {
                  await addWhatsAppOrchestrator(serverId);
                })
              }
            >
              <Typography.Paragraph className="text-accent">
                {t("mobile.server.connectors.whatsapp.addAgent")}
              </Typography.Paragraph>
            </SettingsRow>
          )}
        </SettingsSection>
      ) : null}
    </SettingsContent>
  );
}
