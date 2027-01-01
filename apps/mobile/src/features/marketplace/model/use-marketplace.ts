import { X_AGENT_LISTING_ID } from "@openbot/contracts/browser-extension-x";
import type { InstalledSkill } from "@openbot/contracts/ipc";
import { useInfiniteQuery, useIsFetching, useQueries, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { agentSkillsQuery } from "@/features/agents/model/agent-skills-query";
import { useMobileSession, useQueryScope } from "@/features/auth/context/mobile-session-context";
import { CONNECTOR_TITLE_KEYS } from "@/features/servers/model/connectors";
import { useConnectorRowState } from "@/features/servers/model/use-connector-rows";
import { useMcpServerList, useMcpSignIns } from "@/features/servers/model/use-server-mcp";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { useText } from "@/shared/lib/text";
import { listMarketplaceAgents, listMarketplaceSkills, MARKETPLACE_PAGE_SIZE } from "../api/marketplace-catalog";
import { useMarketplaceAppOrder } from "./app-order";
import {
  agentListing,
  appListings,
  CONNECTOR_TAGLINES,
  connectorListing,
  customListing,
  librarySkillListing,
  type MarketplaceKind,
  type MarketplaceListing,
  matchesQuery,
  skillListing,
  xAppListing,
} from "./marketplace-listings";
import type { MobilePlugin } from "./plugin-catalog.generated";
import { claimedByPlugin, pluginInstalled } from "./plugin-connect";
import { useMobilePlugins } from "./use-mobile-plugins";
import { useSkillLibrary } from "./use-skill-library";
import { appNeedsYou, connectedApps, inFrontOrder } from "./your-apps";

const CATALOG_FRESH_MS = 5 * 60_000;
const SEARCH_DEBOUNCE_MS = 220;
const NO_APPS: readonly string[] = [];

function useDebounced(value: string, delay: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function useApps(serverId: string) {
  const { t } = useText();
  const { session } = useMobileSession();
  const apiUrl = session?.apiUrl ?? null;
  const plugins = useMobilePlugins(serverId);
  const { rows, loading } = useConnectorRowState(serverId);
  const { list: mcpServers, canManage } = useMcpServerList(serverId);
  const xAdded = useMobileWorkspaceSelector((workspace) =>
    workspace.agents.some(
      (agent) => agent.serverId === serverId && agent.marketplaceSource?.listingId === X_AGENT_LISTING_ID,
    ),
  );
  const canAddAgents = useMobileWorkspaceSelector((workspace) => workspace.canAddMarketplaceAgents(serverId));
  const apps = useMemo(
    (): MarketplaceListing[] => [
      ...rows.flatMap(
        (row) => connectorListing(row, t(CONNECTOR_TITLE_KEYS[row.id]), t(CONNECTOR_TAGLINES[row.id])) ?? [],
      ),
      ...(xAdded || canAddAgents
        ? [xAppListing(xAdded, t("mobile.marketplace.x.title"), t("mobile.marketplace.x.tagline"))]
        : []),
      ...(apiUrl ? appListings(apiUrl, plugins) : []),
      ...(mcpServers.data ?? [])
        .filter((server) => !plugins.some((plugin) => claimedByPlugin(server, plugin)))
        .map(customListing),
    ],
    [rows, mcpServers.data, plugins, apiUrl, xAdded, canAddAgents, t],
  );
  return { apiUrl, apps, rows, mcpServers, canManage, loading: loading.length > 0 || mcpServers.isLoading };
}

export function useYourApps(serverId: string) {
  const { apps: listings, rows, mcpServers, canManage, loading } = useApps(serverId);
  const signIns = useMcpSignIns(serverId, canManage);
  const queryClient = useQueryClient();
  const connectorKey = queryKeys.serverConnector(useQueryScope(), serverId, "").slice(0, -1);
  const readingConnectors = useIsFetching({ queryKey: connectorKey }) > 0;
  const front = useMarketplaceAppOrder((state) => state.order[serverId] ?? NO_APPS);
  const apps = useMemo(
    () =>
      inFrontOrder(
        connectedApps({ listings, rows, servers: mcpServers.data ?? [], signIns: signIns.data ?? [] }),
        front,
      ),
    [listings, rows, mcpServers.data, signIns.data, front],
  );
  return {
    apps,
    loading,
    canManage,
    needYou: apps.filter(appNeedsYou).length,
    failed: mcpServers.isError || rows.some((row) => row.status === "unknown"),
    retrying: mcpServers.isFetching || readingConnectors,
    refetch: () =>
      Promise.all([
        mcpServers.isError ? mcpServers.refetch() : null,
        queryClient.refetchQueries({
          queryKey: connectorKey,
          type: "active",
          predicate: (query) => query.state.status === "error",
        }),
      ]),
  };
}

export function useMarketplaceCatalog({
  serverId,
  query = "",
  kind = null,
}: {
  serverId: string;
  query?: string;
  kind?: MarketplaceKind | null;
}) {
  const { apiUrl, apps } = useApps(serverId);
  const library = useSkillLibrary(serverId);
  const search = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);
  const listQuery = {
    sort: "installs" as const,
    limit: MARKETPLACE_PAGE_SIZE,
    ...(search ? { query: search } : {}),
  };
  const showAgents = kind === null || kind === "agent";
  const showSkills = kind === null || kind === "skill";
  const agents = useInfiniteQuery({
    queryKey: queryKeys.marketplace(apiUrl, "agents", search),
    enabled: apiUrl !== null && showAgents,
    staleTime: CATALOG_FRESH_MS,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      listMarketplaceAgents(apiUrl ?? "", { ...listQuery, cursor: pageParam || undefined }, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const skills = useInfiniteQuery({
    queryKey: queryKeys.marketplace(apiUrl, "skills", search),
    enabled: apiUrl !== null && showSkills,
    staleTime: CATALOG_FRESH_MS,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) =>
      listMarketplaceSkills(apiUrl ?? "", { ...listQuery, cursor: pageParam || undefined }, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const agentListings = useMemo(
    () =>
      apiUrl
        ? (agents.data?.pages ?? []).flatMap((page) =>
            page.agents.filter((agent) => agent.id !== X_AGENT_LISTING_ID).map((agent) => agentListing(apiUrl, agent)),
          )
        : [],
    [apiUrl, agents.data],
  );
  const skillListings = useMemo(
    () =>
      apiUrl
        ? (skills.data?.pages ?? []).flatMap((page) => page.skills.map((skill) => skillListing(apiUrl, skill)))
        : [],
    [apiUrl, skills.data],
  );
  const matchingApps = useMemo(() => apps.filter((app) => matchesQuery(app, search)), [apps, search]);
  const librarySkills = useMemo(
    () => library.skills.map(librarySkillListing).filter((skill) => matchesQuery(skill, search)),
    [library.skills, search],
  );
  const pending =
    (showSkills && library.loading) ||
    (agents.isPending && agents.fetchStatus !== "idle") ||
    (skills.isPending && skills.fetchStatus !== "idle");
  const { fetchNextPage: moreAgents } = agents;
  const { fetchNextPage: moreSkills } = skills;
  const agentsMore = showAgents && agents.hasNextPage;
  const skillsMore = showSkills && skills.hasNextPage;
  return {
    agents: agentListings,
    apps: matchingApps,
    skills: skillListings,
    librarySkills,
    library: { failed: showSkills && library.failed, retrying: library.retrying, refetch: library.refetch },
    search,
    pending,
    failed: (showAgents && agents.isError && !agents.data) || (showSkills && skills.isError && !skills.data),
    retrying: agents.isFetching || skills.isFetching,
    refetch: () => Promise.all([agents.isError ? agents.refetch() : null, skills.isError ? skills.refetch() : null]),
    hasMore: agentsMore || skillsMore,
    loadingMore: agents.isFetchingNextPage || skills.isFetchingNextPage,
    loadMoreFailed: (showAgents && agents.isFetchNextPageError) || (showSkills && skills.isFetchNextPageError),
    loadMore: () => Promise.all([agentsMore ? moreAgents() : null, skillsMore ? moreSkills() : null]),
  };
}

export function useMarketplaceInstalled(serverId: string) {
  const allAgents = useMobileWorkspaceSelector((workspace) => workspace.agents);
  const manageSkills = useMobileWorkspaceSelector((workspace) => workspace.canManageAgentSkills(serverId));
  const { loadAgentSkills } = useMobileWorkspaceActions();
  const queryScope = useQueryScope();
  const agents = useMemo(() => allAgents.filter((agent) => agent.serverId === serverId), [allAgents, serverId]);
  const skillLists = useQueries({
    queries: agents.map((agent) => ({
      ...agentSkillsQuery(queryScope, serverId, agent.id, manageSkills, loadAgentSkills),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const { list: mcpServers } = useMcpServerList(serverId);
  const skillsByAgent = useMemo(() => {
    const byAgent = new Map<string, InstalledSkill[]>();
    agents.forEach((agent, index) => {
      const skills = skillLists[index]?.data;
      if (skills) byAgent.set(agent.id, skills);
    });
    return byAgent;
  }, [agents, skillLists]);
  const holdersBySkill = useMemo(() => {
    const holders = new Map<string, Map<string, InstalledSkill[]>>();
    for (const [agentId, skills] of skillsByAgent)
      for (const skill of skills) {
        const byAgent = holders.get(skill.skillId) ?? new Map<string, InstalledSkill[]>();
        holders.set(skill.skillId, byAgent.set(agentId, [...(byAgent.get(agentId) ?? []), skill]));
      }
    return holders;
  }, [skillsByAgent]);
  const pluginIsInstalled = useMemo(() => {
    const servers = mcpServers.data ?? [];
    const known = new Map<MobilePlugin, boolean>();
    return (plugin: MobilePlugin): boolean => {
      const installed = known.get(plugin) ?? pluginInstalled(plugin, servers);
      known.set(plugin, installed);
      return installed;
    };
  }, [mcpServers.data]);
  return useMemo(() => {
    const agentFor = (listingId: string) => agents.find((agent) => agent.marketplaceSource?.listingId === listingId);
    const skillAgentIds = (skillId: string) => [...(holdersBySkill.get(skillId)?.keys() ?? [])];
    const usableSkillAgentIds = (skillId: string, version: number) =>
      [...(holdersBySkill.get(skillId) ?? [])]
        .filter(([, skills]) =>
          skills.some(
            (skill) => skill.enabled !== false && skill.state !== "needs-repair" && skill.installedVersion >= version,
          ),
        )
        .map(([id]) => id);
    const installed = (listing: MarketplaceListing): boolean => {
      if (listing.kind === "agent") return agentFor(listing.id) !== undefined;
      if (listing.kind === "skill") return holdersBySkill.has(listing.id);
      if (listing.source === "connector" || listing.source === "x") return listing.connected;
      if (listing.source === "custom") return true;
      return pluginIsInstalled(listing.plugin);
    };
    return { agents, agentFor, skillAgentIds, usableSkillAgentIds, installed, mcpServers: mcpServers.data ?? null };
  }, [agents, holdersBySkill, pluginIsInstalled, mcpServers.data]);
}

export type MarketplaceCatalog = ReturnType<typeof useMarketplaceCatalog>;
export type YourApps = ReturnType<typeof useYourApps>;
export type MarketplaceInstalled = ReturnType<typeof useMarketplaceInstalled>;
