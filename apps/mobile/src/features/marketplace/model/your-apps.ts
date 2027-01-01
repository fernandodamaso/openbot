import type { McpServerConfig, McpSignInState, MessagingConnection } from "@openbot/contracts/ipc";
import { connectionKind } from "@openbot/contracts/messaging-connections";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { CONNECTOR_STATUS_KEYS, isChatConnector } from "@/features/servers/model/connectors";
import type { ConnectorRow } from "@/features/servers/model/use-connector-rows";
import type { MarketplaceListing } from "./marketplace-listings";
import type { MobilePlugin } from "./plugin-catalog.generated";
import { claimedByPlugin, pluginInstalled } from "./plugin-connect";

type AppListing = Extract<MarketplaceListing, { kind: "app" }>;

type AppState = "connected" | "connecting" | "paused" | "off" | "attention" | "signIn" | "requests";

export type AppSwitch =
  | { kind: "mcp"; mcpServerId: string; on: boolean }
  | { kind: "chat"; workspaceId: string; on: boolean };

export interface YourApp {
  listing: AppListing;
  state: AppState;
  requests: number;
  mcpServerId: string | null;
  appSwitch: AppSwitch | null;
}

const NEEDS_YOU: ReadonlySet<AppState> = new Set(["attention", "signIn", "requests"]);

export function appNeedsYou(app: YourApp): boolean {
  return NEEDS_YOU.has(app.state);
}

export const APP_STATE_KEYS = {
  connected: CONNECTOR_STATUS_KEYS.connected,
  connecting: CONNECTOR_STATUS_KEYS.connecting,
  paused: CONNECTOR_STATUS_KEYS.paused,
  attention: CONNECTOR_STATUS_KEYS.attention,
  off: "mobile.server.providers.status.off",
  signIn: "mobile.server.mcp.signIn",
} as const satisfies Record<Exclude<AppState, "requests">, MobileTextKey>;

function chatSwitch(connections: readonly MessagingConnection[] | undefined): AppSwitch | null {
  const [connection, ...more] = connections ?? [];
  if (!connection || more.length > 0) return null;
  const kind = connectionKind(connection);
  return kind === "live" || kind === "paused"
    ? { kind: "chat", workspaceId: connection.workspaceId, on: connection.enabled }
    : null;
}

function connectorApp(listing: AppListing, row: ConnectorRow): YourApp {
  const requests = row.requests ?? 0;
  const state: AppState =
    row.status === "attention"
      ? "attention"
      : requests > 0
        ? "requests"
        : row.status === "paused" || row.status === "connecting"
          ? row.status
          : "connected";
  return {
    listing,
    state,
    requests,
    mcpServerId: null,
    appSwitch: isChatConnector(row.id) ? chatSwitch(row.connections) : null,
  };
}

function worksOnlySignedIn(plugin: MobilePlugin): boolean {
  return plugin.apps.every(({ server: { auth = [] } }) => auth.length > 0 && auth.every(({ kind }) => kind === "link"));
}

function mcpApp(
  listing: AppListing,
  servers: readonly McpServerConfig[],
  signedOut: ReadonlySet<string>,
): YourApp | null {
  const signInOnly = listing.source === "plugin" && worksOnlySignedIn(listing.plugin);
  const [server, ...more] = servers;
  if (!server) return null;
  const refused = servers.find(
    (config) => signInOnly && config.enabled && config.headers.length === 0 && signedOut.has(config.id),
  );
  const single = more.length === 0;
  return {
    listing,
    state: refused ? "signIn" : servers.some((config) => config.enabled) ? "connected" : "off",
    requests: 0,
    mcpServerId: refused?.id ?? (single ? server.id : null),
    appSwitch: single ? { kind: "mcp", mcpServerId: server.id, on: server.enabled } : null,
  };
}

export function connectedApps({
  listings,
  rows,
  servers,
  signIns,
}: {
  listings: readonly MarketplaceListing[];
  rows: readonly ConnectorRow[];
  servers: readonly McpServerConfig[];
  signIns: readonly McpSignInState[];
}): YourApp[] {
  const signedOut = new Set(signIns.filter((state) => !state.signedIn).map((state) => state.mcpServerId));
  return listings.flatMap((listing): YourApp[] => {
    if (listing.kind !== "app") return [];
    if (listing.source === "connector") {
      const row = listing.connected ? rows.find((candidate) => candidate.id === listing.connector) : undefined;
      return row ? [connectorApp(listing, row)] : [];
    }
    if (listing.source === "x")
      return listing.connected
        ? [{ listing, state: "connected", requests: 0, mcpServerId: null, appSwitch: null }]
        : [];
    if (listing.source === "plugin" && !pluginInstalled(listing.plugin, servers)) return [];
    const own =
      listing.source === "custom"
        ? [listing.server]
        : servers.filter((config) => claimedByPlugin(config, listing.plugin));
    const app = mcpApp(listing, own, signedOut);
    return app ? [app] : [];
  });
}

export function inFrontOrder(apps: readonly YourApp[], front: readonly string[]): YourApp[] {
  const place = (app: YourApp) => {
    const index = front.indexOf(app.listing.id);
    return index < 0 ? front.length : index;
  };
  return [...apps].sort(
    (left, right) => Number(appNeedsYou(right)) - Number(appNeedsYou(left)) || place(left) - place(right),
  );
}
