import { agentTemplateShareOrigin } from "@openbot/contracts/agent-template-links";
import type { McpServerConfig, McpTestResult } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n";
import { runTeamEffect, runTeamRequest } from "@openbot/team-client";
import { createMarketplaceCatalog } from "@openbot/team-client/marketplace-catalog";
import {
  cancelMcpSignIn,
  deleteEventRoutine,
  deleteLibrarySkills,
  findT3Code,
  getEventStatus,
  getHostAgentAccess,
  getHostMcpAccess,
  getHostNewAgentSkills,
  installAgentSkill,
  installAgentTemplate,
  installMarketplaceAgent,
  listAgentSkills,
  listEventRoutines,
  listLibrarySkills,
  listMcpServers,
  listMcpSignIns,
  manageOpenBotMcp,
  mcpSignInApp,
  mcpSignInStatus,
  readGithubSkills,
  removeMcpServer,
  removeMcpSignInApp,
  saveEventRoutine,
  saveMcpServer,
  saveMcpSignInApp,
  setAgentSkillEnabled,
  setHostMcpAccess,
  setHostNewAgentSkill,
  setMcpServerEnabled,
  signOutMcpServer,
  startMcpSignIn,
  testMcpServer,
  uninstallAgentSkill,
  verifyNotionEventRoutineWebhook,
} from "@openbot/team-client/team-admin-requests";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";
import { currentText } from "@openbot/ui/text";
import type { AgentTemplateInstallCalls } from "../agent-templates/agent-templates-port";
import type { MarketplaceCalls } from "../settings/marketplace-calls";
import { webAgentSkillLimit } from "./web-agent-settings";
import { webMcpRelay } from "./web-mcp-relay";

const HOST_SIGN_IN_POLL_MS = 1_000;

export interface WebHostSignIn {
  canAdminister: () => boolean;
  hostTab: () => boolean;
  hostedReturn: () => boolean;
}

const noAgentInstall = () => currentText().t("webClient.error.agentInstallNotAllowed");

export function createWebMarketplaceCalls(
  accountFetch: typeof fetch,
  request: (serverId?: string) => TeamApiRequest,
  supportsSkillLimit: () => boolean,
  hostSignIn: WebHostSignIn,
): MarketplaceCalls {
  const catalog = createMarketplaceCatalog(accountFetch);
  const relay = webMcpRelay(undefined, () => hostSignIn.hostedReturn());
  const hostTabs = new Map<string, string | null>();

  async function signInOnHostTab(serverId: string, config: McpServerConfig): Promise<McpTestResult> {
    if (!hostSignIn.canAdminister()) return { toolCount: 0, error: sourceText("error.mcp.signInPageOnServer") };
    if (!hostSignIn.hostTab()) return { toolCount: 0, error: sourceText("error.mcp.signInOnHost") };
    const url = config.url;
    await runTeamRequest(startMcpSignIn(request(serverId), { config }));
    hostTabs.set(url, null);
    try {
      while (true) {
        const status = await runTeamRequest(mcpSignInStatus(request(serverId), { url }));
        if (status.result) return status.result;
        hostTabs.set(url, status.tabId);
        await new Promise((resolve) => setTimeout(resolve, HOST_SIGN_IN_POLL_MS));
      }
    } catch (error) {
      void runTeamRequest(cancelMcpSignIn(request(serverId), { url })).catch(() => undefined);
      throw error;
    } finally {
      hostTabs.delete(url);
    }
  }
  return {
    skills: {
      list: (query) => runTeamEffect(catalog.skills.list(query)),
      get: (id) => runTeamEffect(catalog.skills.get(id)),
      getBySlug: (slug) => runTeamEffect(catalog.skills.getBySlug(slug)),
    },
    pluginCatalog: () => runTeamEffect(catalog.plugins.catalog()),
    agents: {
      list: (query) => runTeamEffect(catalog.agents.list(query)),
      get: (id) => runTeamEffect(catalog.agents.get(id)),
      getListing: (id) => runTeamEffect(catalog.agents.getListing(id)),
    },
    shareOrigin: agentTemplateShareOrigin(window.location.origin),
    agentSkills: (serverId) => ({
      skillLimit: async () => webAgentSkillLimit(request(serverId), supportsSkillLimit()),
      newAgentSkills: async () => runTeamRequest(getHostNewAgentSkills(request(serverId))),
      setNewAgentSkill: async (input) => runTeamRequest(setHostNewAgentSkill(request(serverId), input)),
      listInstalled: async (agentId) => runTeamRequest(listAgentSkills(request(serverId), agentId)),
      install: async (input) => runTeamRequest(installAgentSkill(request(serverId), input)),
      uninstall: async (input) => runTeamRequest(uninstallAgentSkill(request(serverId), input)),
      setEnabled: async (input) => runTeamRequest(setAgentSkillEnabled(request(serverId), input)),
      readGithub: async (link) => runTeamRequest(readGithubSkills(request(serverId), link)),
      listLibrary: async () => runTeamRequest(listLibrarySkills(request(serverId))),
      deleteLibrary: async (skillIds) =>
        runTeamRequest(deleteLibrarySkills(request(serverId), { skillIds: [...skillIds] })),
    }),
    mcp: {
      listMcpServers: async (serverId) => runTeamRequest(listMcpServers(request(serverId))),
      listMcpSignIns: async (serverId) => runTeamRequest(listMcpSignIns(request(serverId))),
      testMcpServer: async (input, serverId) => runTeamRequest(testMcpServer(request(serverId), input)),
      saveMcpServer: async (input, serverId) => runTeamRequest(saveMcpServer(request(serverId), input)),
      removeMcpServer: async (input, serverId) => runTeamRequest(removeMcpServer(request(serverId), input)),
      setMcpServerEnabled: async (input, serverId) => runTeamRequest(setMcpServerEnabled(request(serverId), input)),
      signOutMcpServer: async (input, serverId) => runTeamRequest(signOutMcpServer(request(serverId), input)),
      mcpSignInApp: async (input, serverId) => runTeamRequest(mcpSignInApp(request(serverId), input)),
      saveMcpSignInApp: async (input, serverId) => runTeamRequest(saveMcpSignInApp(request(serverId), input)),
      removeMcpSignInApp: async (input, serverId) => runTeamRequest(removeMcpSignInApp(request(serverId), input)),
      signInMcpServer: async ({ config }, serverId) => {
        if (!serverId) throw new Error(sourceText("error.mcp.signInOnHost"));
        const result = await relay.signIn(request(serverId), config);
        return result ?? signInOnHostTab(serverId, config);
      },
      cancelMcpSignIn: async (input, serverId) => {
        await runTeamRequest(cancelMcpSignIn(request(serverId), input));
      },
    },
    t3Code: {
      find: async (serverId) => runTeamRequest(findT3Code(request(serverId))),
    },
    openbotMcp: async (input, serverId) => runTeamRequest(manageOpenBotMcp(request(serverId), input)),
    events: {
      getStatus: async (serverId) => runTeamRequest(getEventStatus(request(serverId))),
      listRoutines: async (input, serverId) => runTeamRequest(listEventRoutines(request(serverId), input)),
      saveRoutine: async (input, serverId) => runTeamRequest(saveEventRoutine(request(serverId), input)),
      verifyNotionWebhook: async (input, serverId) =>
        runTeamRequest(verifyNotionEventRoutineWebhook(request(serverId), input)),
      deleteRoutine: async (input, serverId) => runTeamRequest(deleteEventRoutine(request(serverId), input)),
    },
    mcpAccess: {
      get: async (serverId) => runTeamRequest(getHostMcpAccess(request(serverId))),
      set: async (input, serverId) => runTeamRequest(setHostMcpAccess(request(serverId), input)),
      roles: async (serverId) => (await runTeamRequest(getHostAgentAccess(request(serverId)))).roles ?? [],
    },
    signInRelay: {
      page: async (url) => relay.page(url),
      open: async (url) => relay.open(url),
      paste: (url, address) => relay.paste(url, address),
      hostTab: async (url) => hostTabs.get(url) ?? null,
    },
    addAgent: async (input, serverId) => {
      if (!serverId) throw new Error(noAgentInstall());
      return runTeamRequest(installMarketplaceAgent(request(serverId), input));
    },
    openUrl: async (url) => {
      const protocol = URL.parse(url)?.protocol;
      if (protocol !== "https:" && protocol !== "http:") {
        throw new Error(currentText().t("webClient.error.linkBlocked"));
      }
      window.open(url, "_blank", "noopener");
    },
  };
}

export function createWebAgentTemplateCalls(
  accountFetch: typeof fetch,
  request: (serverId?: string) => TeamApiRequest,
): AgentTemplateInstallCalls {
  const catalog = createMarketplaceCatalog(accountFetch);
  return {
    agentTemplates: {
      get: (id) => runTeamEffect(catalog.templates.get(id)),
      install: async () => {
        throw new Error(noAgentInstall());
      },
    },
    agent: {
      addTemplateAgent: async (input, serverId) => {
        if (!serverId) throw new Error(noAgentInstall());
        return runTeamRequest(installAgentTemplate(request(serverId), input));
      },
    },
  };
}
