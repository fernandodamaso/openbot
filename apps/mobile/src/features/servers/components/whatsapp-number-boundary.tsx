import type { MessagingConnection, WhatsAppAccount, WhatsAppOverview } from "@openbot/contracts/ipc";
import { errorReference } from "@openbot/user-errors";
import type { UseQueryResult } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { ConnectorLoading } from "@/features/servers/components/connector-header";
import { ServerUnavailablePage } from "@/features/servers/components/server-unavailable-page";
import { useServerUnavailableCause } from "@/features/servers/model/server-unavailable-cause";
import { useServerConnectors } from "@/features/servers/model/use-server-connectors";
import { SettingsContent, SettingsNote } from "@/features/settings/components/settings-content";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { useText } from "@/shared/lib/text";

export interface WhatsAppNumber {
  server: MobileServer;
  query: UseQueryResult<WhatsAppOverview>;
  overview: WhatsAppOverview;
  connection: MessagingConnection;
  account: WhatsAppAccount | undefined;
}

export function whatsappOverviewOf(query: UseQueryResult<WhatsAppOverview>): WhatsAppOverview | undefined {
  const reference = query.isError ? errorReference(query.error) : null;
  return reference === "http/401" || reference === "http/403" ? undefined : query.data;
}

export function WhatsAppNumberBoundary({ children }: { children: (number: WhatsAppNumber) => ReactNode }) {
  const { t } = useText();
  const { serverId, workspaceId } = useLocalSearchParams<{ serverId: string; workspaceId: string }>();
  const { server, whatsappAvailable, whatsapp } = useServerConnectors(serverId, "whatsapp");
  const cause = useServerUnavailableCause(serverId, (checks) => checks.canManageWhatsAppConnector(serverId));
  if (!server || !whatsappAvailable)
    return (
      <ServerUnavailablePage
        serverId={serverId}
        cause={cause}
        message={cause === "permission" ? t("mobile.server.connectors.unavailable") : undefined}
      />
    );
  const overview = whatsappOverviewOf(whatsapp);
  if (!overview) return <ConnectorLoading query={whatsapp} />;
  const connection = overview.connections.find((entry) => entry.workspaceId === workspaceId);
  if (!connection)
    return (
      <SettingsContent>
        <SettingsNote>{t("mobile.server.connectors.whatsapp.numberGone")}</SettingsNote>
      </SettingsContent>
    );
  return children({
    server,
    query: whatsapp,
    overview,
    connection,
    account: overview.accounts.find((entry) => entry.workspaceId === workspaceId),
  });
}
