import { builtInMcpCapability } from "@openbot/contracts/built-in-mcp-plugins";
import type {
  AvatarHue,
  LibrarySkill,
  MarketplaceAgentSummary,
  MarketplaceSkillSummary,
  McpServerConfig,
  SkillCategory,
} from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import type { MobileConnectorId } from "@/features/servers/model/connectors";
import { mcpServerDetail } from "@/features/servers/model/mcp-server-draft";
import type { ConnectorRow } from "@/features/servers/model/use-connector-rows";
import { catalogImageUrl, pluginIconUrl } from "../api/marketplace-catalog";
import { type AppGroup, pluginGroup } from "./app-groups";
import type { MobilePlugin } from "./plugin-catalog.generated";

export type MarketplaceKind = "agent" | "app" | "skill";

interface ListingBase {
  id: string;
  name: string;
  description: string;
  category: SkillCategory | null;
  creatorName: string;
  imageUrl: string | null;
  featured: boolean;
}

export type MarketplaceListing =
  | (ListingBase & {
      kind: "agent";
      installs: number;
      version: number;
      avatarSeed: string;
      avatarHue: AvatarHue | null;
      agent: MarketplaceAgentSummary;
    })
  | (ListingBase & { kind: "skill"; source: "catalog"; installs: number; skill: MarketplaceSkillSummary })
  | (ListingBase & { kind: "skill"; source: "library"; installs: 0 })
  | (ListingBase & { kind: "app"; source: "plugin"; group: AppGroup; plugin: MobilePlugin })
  | (ListingBase & {
      kind: "app";
      source: "connector";
      group: AppGroup;
      connector: MobileConnectorId;
      connected: boolean;
    })
  | (ListingBase & { kind: "app"; source: "x"; group: AppGroup; connected: boolean })
  | (ListingBase & { kind: "app"; source: "custom"; group: null; server: McpServerConfig });

export function agentListing(apiUrl: string, agent: MarketplaceAgentSummary): MarketplaceListing {
  return {
    kind: "agent",
    id: agent.id,
    name: agent.name,
    description: agent.title || agent.description,
    category: agent.category ?? null,
    creatorName: agent.creatorName,
    imageUrl: catalogImageUrl(apiUrl, agent.avatarUrl),
    featured: agent.featured,
    installs: agent.installs,
    version: agent.version,
    avatarSeed: agent.avatarSeed,
    avatarHue: agent.avatarHue,
    agent,
  };
}

export function librarySkillListing(skill: LibrarySkill): MarketplaceListing {
  return {
    kind: "skill",
    source: "library",
    id: skill.id,
    name: skill.name,
    description: skill.description,
    category: null,
    creatorName: "",
    imageUrl: null,
    featured: false,
    installs: 0,
  };
}

export function skillListing(apiUrl: string, skill: MarketplaceSkillSummary): MarketplaceListing {
  return {
    kind: "skill",
    source: "catalog",
    id: skill.id,
    name: skill.name,
    description: skill.description,
    category: skill.category,
    creatorName: skill.creatorName,
    imageUrl: catalogImageUrl(apiUrl, skill.iconUrl),
    featured: skill.featured,
    installs: skill.installs,
    skill,
  };
}

export function appListings(apiUrl: string, plugins: readonly MobilePlugin[]): MarketplaceListing[] {
  return plugins.map(
    (plugin): MarketplaceListing => ({
      kind: "app",
      id: plugin.slug,
      name: plugin.name,
      description: plugin.tagline,
      category: plugin.category,
      creatorName: plugin.creatorName,
      imageUrl:
        plugin.apps[0] && !builtInMcpCapability(plugin.slug)
          ? pluginIconUrl(apiUrl, plugin.slug, plugin.apps[0].id)
          : null,
      featured: plugin.featured,
      source: "plugin",
      group: pluginGroup(plugin),
      plugin,
    }),
  );
}

const CONNECTOR_GROUP = {
  slack: "messages",
  discord: "messages",
  telegram: "messages",
  whatsapp: "messages",
  github: "coding",
  onepassword: "passwords",
  bitwarden: "passwords",
  protonpass: "passwords",
} as const satisfies Record<MobileConnectorId, AppGroup>;

export const CONNECTOR_TAGLINES = {
  slack: "mobile.marketplace.app.slackTagline",
  discord: "mobile.marketplace.app.discordTagline",
  telegram: "mobile.marketplace.app.telegramTagline",
  whatsapp: "mobile.marketplace.app.whatsappTagline",
  github: "mobile.marketplace.app.githubTagline",
  onepassword: "mobile.marketplace.app.onePasswordTagline",
  bitwarden: "mobile.marketplace.app.bitwardenTagline",
  protonpass: "mobile.marketplace.app.protonPassTagline",
} as const satisfies Record<MobileConnectorId, MobileTextKey>;

export function connectorListing(row: ConnectorRow, name: string, tagline: string): MarketplaceListing | null {
  if (row.status === "unavailable") return null;
  return {
    kind: "app",
    source: "connector",
    id: `connector:${row.id}`,
    name,
    description: tagline,
    category: null,
    group: CONNECTOR_GROUP[row.id],
    creatorName: "",
    imageUrl: null,
    featured: false,
    connector: row.id,
    connected: row.status !== "idle" && row.status !== "unknown",
  };
}

export const X_APP_ID = "x";

export function xAppListing(connected: boolean, name: string, tagline: string): MarketplaceListing {
  return {
    kind: "app",
    source: "x",
    group: "messages",
    id: X_APP_ID,
    name,
    description: tagline,
    category: null,
    creatorName: "OpenBot",
    imageUrl: null,
    featured: false,
    connected,
  };
}

export function customListing(server: McpServerConfig): MarketplaceListing {
  return {
    kind: "app",
    source: "custom",
    group: null,
    id: `custom:${server.id}`,
    name: server.name,
    description: mcpServerDetail(server),
    category: null,
    creatorName: "",
    imageUrl: null,
    featured: false,
    server,
  };
}

export function matchesQuery(listing: MarketplaceListing, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return [listing.name, listing.description, listing.creatorName].some((text) =>
    text.toLocaleLowerCase().includes(needle),
  );
}

export const CATEGORY_LABELS = {
  coding: "mobile.marketplace.category.coding",
  design: "mobile.marketplace.category.design",
  "data-analytics": "mobile.marketplace.category.dataAnalytics",
  documents: "mobile.marketplace.category.documents",
  productivity: "mobile.marketplace.category.productivity",
  research: "mobile.marketplace.category.research",
  automation: "mobile.marketplace.category.automation",
  other: "mobile.marketplace.category.other",
} as const satisfies Record<SkillCategory, MobileTextKey>;

export const KIND_SINGULAR_LABELS = {
  agent: "mobile.marketplace.kind.agent",
  app: "mobile.marketplace.kind.app",
  skill: "mobile.marketplace.kind.skill",
} as const satisfies Record<MarketplaceKind, MobileTextKey>;
