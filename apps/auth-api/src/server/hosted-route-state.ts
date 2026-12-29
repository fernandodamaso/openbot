import type { RouteHostState } from "@openbot/contracts/signal-protocol/ingress-queue";

export const ARCHIVED_SQL = `EXISTS(SELECT 1 FROM hosted_server_archives a
  WHERE a.server_id = hosted_servers.server_id AND a.deleted_at IS NULL AND a.restored_at IS NULL)`;

export const ROUTE_STATE_COLUMNS = `hosted_servers.desired_state, hosted_servers.observed_state,
  ${ARCHIVED_SQL} AS archived`;

export interface RouteStateRow {
  desired_state: string;
  observed_state: string;
  archived: number;
}

export function routeHostState(row: RouteStateRow | null): RouteHostState {
  if (!row) return "not_hosted";
  if (row.desired_state === "stopped" || (row.observed_state === "awaiting_payment" && !row.archived)) return "ended";
  return row.desired_state === "idle" ? "sleeping" : "starting";
}
