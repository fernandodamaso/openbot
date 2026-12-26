import type { ConnectorId, ServerSummary } from "@openbot/contracts/ipc";
import { CONNECTORS } from "@openbot/ui/features/connectors/connectors";
import { remoteAdminServer } from "../servers/server-capabilities";

export type ConnectorAccess = "available" | "hidden";

export function connectorAccess(id: ConnectorId, server: ServerSummary | undefined): ConnectorAccess {
  if (!server) return "hidden";
  if (server.kind === "local") return "available";
  return remoteAdminServer(server, CONNECTORS[id]) ? "available" : "hidden";
}
