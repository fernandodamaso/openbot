import type {
  AgentAdminSettings,
  AgentAutoContinueSettings,
  AgentAutomationLevel,
  AgentBackupModelSettings,
  AgentBackupModels,
  AgentBuiltinMemorySettings,
  AgentCompactionSizeSettings,
  AgentCyberAccessSettings,
  AgentFastModeSettings,
  AgentHostSettings,
  AgentNewChatSettings,
  AgentPlanCardSettings,
  AgentUsageLimitReturn,
  BusyMessageMode,
  CyberAccessProgram,
  ServerSummary,
  UpdateAgentAdminSettingsInput,
  UpdateAgentHostSettingsInput,
  UpdateAgentInput,
} from "@openbot/contracts/ipc";
import { AGENT_ADMIN_CAPABILITY } from "@openbot/contracts/team-protocol/agent-admin-v1";
import { AGENT_AUTO_CONTINUE_CAPABILITY } from "@openbot/contracts/team-protocol/agent-auto-continue-v1";
import { AGENT_BACKUP_MODELS_CAPABILITY } from "@openbot/contracts/team-protocol/agent-backup-models-v1";
import { AGENT_BUILTIN_MEMORY_CAPABILITY } from "@openbot/contracts/team-protocol/agent-builtin-memory-v1";
import { AGENT_COMPACTION_SIZE_CAPABILITY } from "@openbot/contracts/team-protocol/agent-compaction-size-v1";
import { AGENT_CYBER_ACCESS_CAPABILITY } from "@openbot/contracts/team-protocol/agent-cyber-access-v1";
import { AGENT_FAST_MODE_CAPABILITY } from "@openbot/contracts/team-protocol/agent-fast-mode-v1";
import { AGENT_HOST_SETTINGS_CAPABILITY } from "@openbot/contracts/team-protocol/agent-host-settings-v1";
import { AGENT_NEW_CHAT_CAPABILITY } from "@openbot/contracts/team-protocol/agent-new-chat-v1";
import { AGENT_PLAN_CARD_CAPABILITY } from "@openbot/contracts/team-protocol/agent-plan-card-v1";
import { AGENT_SPEED_CAPABILITY } from "@openbot/contracts/team-protocol/agent-speed-v1";
import { PROVIDER_ACCOUNTS_CAPABILITY } from "@openbot/contracts/team-protocol/provider-accounts-v1";
import type { BackupModelCalls } from "@openbot/team-client/backup-model-copies";
import type { AgentProfile } from "@openbot/ui/data";
import { currentText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import { remoteAdminServer, serverCanAdminister, serverSupportsCapability } from "../servers/server-capabilities";
import { type AgentsPort, agentsPort } from "./agents-port";

export type RemoteAgentAdminCalls = Pick<
  AgentsPort["agent"],
  | "getAgentAdminSettings"
  | "updateAgentAdminSettings"
  | "getAgentHostSettings"
  | "updateAgentHostSettings"
  | "getAgentBackupModels"
  | "updateAgentBackupModels"
  | "getAgentNewChat"
  | "updateAgentNewChat"
  | "getAgentPlanCard"
  | "updateAgentPlanCard"
  | "getAgentAutoContinue"
  | "updateAgentAutoContinue"
  | "getAgentCompactionSize"
  | "updateAgentCompactionSize"
  | "getAgentBuiltinMemory"
  | "updateAgentBuiltinMemory"
  | "getAgentFastMode"
  | "updateAgentFastMode"
  | "getAgentCyberAccess"
  | "updateAgentCyberAccess"
>;

function serverCanAdministerAgents(server: ServerSummary | undefined): server is ServerSummary {
  return serverCanAdminister(server, AGENT_ADMIN_CAPABILITY);
}

const MAX_CACHED_AGENTS = 64;

interface CachedAgentAdmin {
  serverId: string;
  connectionKey: string;
  updatedAt?: string | null | undefined;
  settings?: AgentAdminSettings;
  hostSettings?: AgentHostSettings;
  backupModels?: AgentBackupModelSettings;
  newChat?: AgentNewChatSettings;
  planCard?: AgentPlanCardSettings;
  autoContinue?: AgentAutoContinueSettings;
  compactionSize?: AgentCompactionSizeSettings;
  builtinMemory?: AgentBuiltinMemorySettings;
  fastMode?: AgentFastModeSettings;
  cyberAccess?: AgentCyberAccessSettings;
}

interface RemoteAdminSelection {
  requestKey: string;
  serverId: string;
  agentId: string;
  online: boolean;
  connectionKey: string;
  updatedAt: string | null;
  admin: boolean;
  host: boolean;
  backup: boolean;
  newChat: boolean;
  planCard: boolean;
  autoContinue: boolean;
  compactionSize: boolean;
  builtinMemory: boolean;
  fastMode: boolean;
  cyberAccess: boolean;
}

function sameSelection(left: RemoteAdminSelection | null, right: RemoteAdminSelection | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.requestKey === right.requestKey &&
    left.online === right.online &&
    left.connectionKey === right.connectionKey &&
    left.updatedAt === right.updatedAt &&
    left.admin === right.admin &&
    left.host === right.host &&
    left.backup === right.backup &&
    left.newChat === right.newChat &&
    left.planCard === right.planCard &&
    left.autoContinue === right.autoContinue &&
    left.compactionSize === right.compactionSize &&
    left.builtinMemory === right.builtinMemory &&
    left.fastMode === right.fastMode &&
    left.cyberAccess === right.cyberAccess
  );
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function createRemoteAgentAdmin(
  target: () => { server: ServerSummary; agentId: string; updatedAt?: string | null } | null,
  calls: () => RemoteAgentAdminCalls = () => agentsPort().agent,
  readAccounts: AgentsPort["providerAdmin"]["accounts"] = (reload, serverId) =>
    agentsPort().providerAdmin.accounts(reload, serverId),
) {
  const cache = new Map<string, CachedAgentAdmin>();
  const [cacheRevision, setCacheRevision] = createSignal(0);
  const bumpCache = () => setCacheRevision((revision) => revision + 1);

  const selection = createMemo<RemoteAdminSelection | null>(
    () => {
      const current = target();
      if (current?.server.kind !== "remote") return null;
      const { server, agentId } = current;
      return {
        requestKey: JSON.stringify([server.id, agentId]),
        serverId: server.id,
        agentId,
        online: server.state === "online",
        connectionKey: String(server.connectionSequence ?? 0),
        updatedAt: current.updatedAt ?? null,
        admin: serverCanAdministerAgents(server),
        host: serverCanAdminister(server, AGENT_HOST_SETTINGS_CAPABILITY),
        backup: serverCanAdminister(server, AGENT_BACKUP_MODELS_CAPABILITY),
        newChat: serverCanAdminister(server, AGENT_NEW_CHAT_CAPABILITY),
        planCard: serverCanAdminister(server, AGENT_PLAN_CARD_CAPABILITY),
        autoContinue: serverCanAdminister(server, AGENT_AUTO_CONTINUE_CAPABILITY),
        compactionSize: serverCanAdminister(server, AGENT_COMPACTION_SIZE_CAPABILITY),
        builtinMemory: serverCanAdminister(server, AGENT_BUILTIN_MEMORY_CAPABILITY),
        fastMode: serverHasFastMode(server),
        cyberAccess: serverSupportsCapability(server, AGENT_CYBER_ACCESS_CAPABILITY),
      };
    },
    { equals: sameSelection },
  );

  const activeEntry = createMemo<CachedAgentAdmin | null>(() => {
    cacheRevision();
    const current = selection();
    if (!current?.online) return null;
    const entry = cache.get(current.requestKey);
    return entry && entry.connectionKey === current.connectionKey ? entry : null;
  });

  const currentHostSettings = () => (selection()?.host ? (activeEntry()?.hostSettings ?? null) : null);

  function dropServerCache(serverId: string): boolean {
    let removed = false;
    for (const [entryKey, entry] of [...cache]) {
      if (entry.serverId !== serverId) continue;
      cache.delete(entryKey);
      removed = true;
    }
    return removed;
  }

  function touchCache(requestKey: string, entry: CachedAgentAdmin): void {
    cache.delete(requestKey);
    cache.set(requestKey, entry);
    for (const oldestKey of cache.keys()) {
      if (cache.size <= MAX_CACHED_AGENTS) break;
      cache.delete(oldestKey);
    }
  }

  function updateCachedField<Field extends keyof Omit<CachedAgentAdmin, "serverId" | "connectionKey" | "updatedAt">>(
    serverId: string,
    agentId: string,
    field: Field,
    value: NonNullable<CachedAgentAdmin[Field]>,
  ): void {
    const requestKey = JSON.stringify([serverId, agentId]);
    const current = untrack(selection);
    const existing = cache.get(requestKey);
    const connectionKey = current?.serverId === serverId ? current.connectionKey : (existing?.connectionKey ?? "0");
    const base: CachedAgentAdmin =
      existing && existing.connectionKey === connectionKey ? existing : { serverId, connectionKey };
    touchCache(requestKey, { ...base, [field]: value });
    bumpCache();
  }

  let readGeneration = 0;
  let adminReadGeneration = 0;
  let hostReadGeneration = 0;
  let backupReadGeneration = 0;
  let newChatReadGeneration = 0;
  let planCardReadGeneration = 0;
  let autoContinueReadGeneration = 0;
  let compactionSizeReadGeneration = 0;
  let builtinMemoryReadGeneration = 0;
  let fastModeReadGeneration = 0;
  let cyberAccessReadGeneration = 0;

  const selectedApi = () => {
    const current = selection();
    return current && { ...current, api: calls() };
  };
  createEffect(selectedApi, (current) => {
    const generation = ++readGeneration;
    if (!current) {
      if (cache.size > 0) {
        cache.clear();
        bumpCache();
      }
      return;
    }
    if (!current.online) {
      if (dropServerCache(current.serverId)) bumpCache();
      return;
    }
    const { requestKey, serverId, agentId, connectionKey, updatedAt } = current;
    const rawCached = cache.get(requestKey);
    const cached = rawCached && rawCached.connectionKey === connectionKey ? rawCached : undefined;
    if (rawCached && !cached) cache.delete(requestKey);
    const versionMatches = cached !== undefined && cached.updatedAt !== undefined && cached.updatedAt === updatedAt;
    if (cached) touchCache(requestKey, cached);

    const { api } = current;
    const adminGen = ++adminReadGeneration;
    const hostGen = ++hostReadGeneration;
    const backupGen = ++backupReadGeneration;
    const newChatGen = ++newChatReadGeneration;
    const planCardGen = ++planCardReadGeneration;
    const autoContinueGen = ++autoContinueReadGeneration;
    const compactionSizeGen = ++compactionSizeReadGeneration;
    const builtinMemoryGen = ++builtinMemoryReadGeneration;
    const fastModeGen = ++fastModeReadGeneration;
    const cyberAccessGen = ++cyberAccessReadGeneration;

    const needAdmin = current.admin;
    const needHost = current.host;
    const needBackup = current.backup && !(versionMatches && cached.backupModels !== undefined);
    const needNewChat = current.newChat;
    const needPlanCard = current.planCard;
    const needAutoContinue = current.autoContinue;
    const needCompactionSize = current.compactionSize;
    const needBuiltinMemory = current.builtinMemory && !(versionMatches && cached.builtinMemory !== undefined);
    const needFastMode = current.fastMode && !(versionMatches && cached.fastMode !== undefined);
    const needCyberAccess = current.cyberAccess && !(versionMatches && cached.cyberAccess !== undefined);

    if (
      !needAdmin &&
      !needHost &&
      !needBackup &&
      !needNewChat &&
      !needPlanCard &&
      !needAutoContinue &&
      !needCompactionSize &&
      !needBuiltinMemory &&
      !needFastMode &&
      !needCyberAccess
    )
      return;

    const settled = <T>(promise: Promise<T> | null): Promise<T | null> =>
      promise ? promise.catch(() => null) : Promise.resolve(null);

    void Promise.all([
      settled(needAdmin ? api.getAgentAdminSettings(agentId, serverId) : null),
      settled(needHost ? api.getAgentHostSettings(agentId, serverId) : null),
      settled(needBackup ? api.getAgentBackupModels(agentId, serverId) : null),
      settled(needNewChat ? api.getAgentNewChat(agentId, serverId) : null),
      settled(needPlanCard ? api.getAgentPlanCard(agentId, serverId) : null),
      settled(needAutoContinue ? api.getAgentAutoContinue(agentId, serverId) : null),
      settled(needCompactionSize ? api.getAgentCompactionSize(agentId, serverId) : null),
      settled(needBuiltinMemory ? api.getAgentBuiltinMemory(agentId, serverId) : null),
      settled(needFastMode ? api.getAgentFastMode(agentId, serverId) : null),
      settled(needCyberAccess ? api.getAgentCyberAccess(agentId, serverId) : null),
    ]).then(
      ([
        settings,
        hostSettings,
        backupModels,
        newChat,
        planCard,
        autoContinue,
        compactionSize,
        builtinMemory,
        fastMode,
        cyberAccess,
      ]) => {
        if (generation !== readGeneration) return;
        const prior = cache.get(requestKey);
        const sameConnection = prior !== undefined && prior.connectionKey === connectionKey;
        const versionComplete =
          (!needBackup || backupModels !== null || backupGen !== backupReadGeneration) &&
          (!needBuiltinMemory || builtinMemory !== null || builtinMemoryGen !== builtinMemoryReadGeneration) &&
          (!needFastMode || fastMode !== null || fastModeGen !== fastModeReadGeneration) &&
          (!needCyberAccess || cyberAccess !== null || cyberAccessGen !== cyberAccessReadGeneration);
        const nextUpdatedAt = versionComplete
          ? updatedAt
          : sameConnection && prior.updatedAt !== updatedAt
            ? prior.updatedAt
            : undefined;
        const entry: CachedAgentAdmin = sameConnection
          ? { ...prior, updatedAt: nextUpdatedAt }
          : { serverId, connectionKey, updatedAt: nextUpdatedAt };
        let changed = false;
        if (settings !== null && adminGen === adminReadGeneration) {
          if (!sameJson(entry.settings, settings)) changed = true;
          entry.settings = settings;
        }
        if (hostSettings !== null && hostGen === hostReadGeneration) {
          if (!sameJson(entry.hostSettings, hostSettings)) changed = true;
          entry.hostSettings = hostSettings;
        }
        if (backupModels !== null && backupGen === backupReadGeneration) {
          if (!sameJson(entry.backupModels, backupModels)) changed = true;
          entry.backupModels = backupModels;
        }
        if (newChat !== null && newChatGen === newChatReadGeneration) {
          if (!sameJson(entry.newChat, newChat)) changed = true;
          entry.newChat = newChat;
        }
        if (planCard !== null && planCardGen === planCardReadGeneration) {
          if (!sameJson(entry.planCard, planCard)) changed = true;
          entry.planCard = planCard;
        }
        if (autoContinue !== null && autoContinueGen === autoContinueReadGeneration) {
          if (!sameJson(entry.autoContinue, autoContinue)) changed = true;
          entry.autoContinue = autoContinue;
        }
        if (compactionSize !== null && compactionSizeGen === compactionSizeReadGeneration) {
          if (!sameJson(entry.compactionSize, compactionSize)) changed = true;
          entry.compactionSize = compactionSize;
        }
        if (builtinMemory !== null && builtinMemoryGen === builtinMemoryReadGeneration) {
          if (!sameJson(entry.builtinMemory, builtinMemory)) changed = true;
          entry.builtinMemory = builtinMemory;
        }
        if (fastMode !== null && fastModeGen === fastModeReadGeneration) {
          if (!sameJson(entry.fastMode, fastMode)) changed = true;
          entry.fastMode = fastMode;
        }
        if (cyberAccess !== null && cyberAccessGen === cyberAccessReadGeneration) {
          if (!sameJson(entry.cyberAccess, cyberAccess)) changed = true;
          entry.cyberAccess = cyberAccess;
        }
        touchCache(requestKey, entry);
        if (changed) bumpCache();
      },
    );
  });

  return {
    automation: (): boolean | undefined => currentHostSettings()?.allowAutomation,
    automationLevel: (): AgentAutomationLevel | undefined => currentHostSettings()?.automationLevel,
    computerUse: (): boolean | undefined => currentHostSettings()?.computerUse,
    busyMessageMode: (): BusyMessageMode | null | undefined => currentHostSettings()?.busyMessageMode,
    defaultBusyMessageMode: (): BusyMessageMode | undefined => currentHostSettings()?.defaultBusyMessageMode,
    async updateHostSettings(input: UpdateAgentHostSettingsInput): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverCanAdminister(server, AGENT_HOST_SETTINGS_CAPABILITY))
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentHostSettings(input, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, input.agentId])) hostReadGeneration += 1;
      updateCachedField(server.id, input.agentId, "hostSettings", settings);
    },
    backupModels: (): AgentBackupModels | null | undefined =>
      selection()?.backup ? activeEntry()?.backupModels?.backupModels : undefined,
    usageLimitReturn: (): AgentUsageLimitReturn | null | undefined =>
      selection()?.backup ? activeEntry()?.backupModels?.usageLimitReturn : undefined,
    async updateBackupModels(agentId: string, backupModels: AgentBackupModels | null): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverCanAdminister(server, AGENT_BACKUP_MODELS_CAPABILITY))
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentBackupModels({ agentId, backupModels }, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) backupReadGeneration += 1;
      updateCachedField(server.id, agentId, "backupModels", settings);
    },
    backupModelCalls(): BackupModelCalls | undefined {
      const server = target()?.server;
      if (!server || !serverCanAdminister(server, AGENT_BACKUP_MODELS_CAPABILITY)) return undefined;
      const api = calls();
      const accountsServer = remoteAdminServer(server, PROVIDER_ACCOUNTS_CAPABILITY);
      return {
        ...(accountsServer ? { accounts: () => readAccounts(["accounts"], accountsServer.id) } : {}),
        read: (agentId) => api.getAgentBackupModels(agentId, server.id),
        write: async (agentId, backupModels) => {
          const settings = await api.updateAgentBackupModels({ agentId, backupModels }, server.id);
          if (cache.has(JSON.stringify([server.id, agentId])))
            updateCachedField(server.id, agentId, "backupModels", settings);
        },
      };
    },
    allowNewChat: (): boolean | undefined => (selection()?.newChat ? activeEntry()?.newChat?.allowNewChat : undefined),
    async updateNewChat(agentId: string, allowNewChat: boolean): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverCanAdminister(server, AGENT_NEW_CHAT_CAPABILITY))
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentNewChat({ agentId, allowNewChat }, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) newChatReadGeneration += 1;
      updateCachedField(server.id, agentId, "newChat", settings);
    },
    quickAcknowledgement: (): boolean | undefined =>
      selection()?.planCard ? activeEntry()?.planCard?.quickAcknowledgement : undefined,
    async updatePlanCard(agentId: string, quickAcknowledgement: boolean): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverCanAdminister(server, AGENT_PLAN_CARD_CAPABILITY))
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentPlanCard({ agentId, quickAcknowledgement }, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) planCardReadGeneration += 1;
      updateCachedField(server.id, agentId, "planCard", settings);
    },
    autoContinue: (): boolean | undefined =>
      selection()?.autoContinue ? activeEntry()?.autoContinue?.autoContinue : undefined,
    async updateAutoContinue(agentId: string, autoContinue: boolean): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverCanAdminister(server, AGENT_AUTO_CONTINUE_CAPABILITY))
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentAutoContinue({ agentId, autoContinue }, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) autoContinueReadGeneration += 1;
      updateCachedField(server.id, agentId, "autoContinue", settings);
    },
    compactChatsAt: (): number | null | undefined =>
      selection()?.compactionSize ? activeEntry()?.compactionSize?.compactChatsAt : undefined,
    async updateCompactionSize(agentId: string, compactChatsAt: number | null): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverCanAdminister(server, AGENT_COMPACTION_SIZE_CAPABILITY))
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentCompactionSize({ agentId, compactChatsAt }, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) compactionSizeReadGeneration += 1;
      updateCachedField(server.id, agentId, "compactionSize", settings);
    },
    memory: (): boolean | undefined => (selection()?.builtinMemory ? activeEntry()?.builtinMemory?.memory : undefined),
    async updateBuiltinMemory(agentId: string, memory: boolean): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverCanAdminister(server, AGENT_BUILTIN_MEMORY_CAPABILITY))
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentBuiltinMemory({ agentId, memory }, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) builtinMemoryReadGeneration += 1;
      updateCachedField(server.id, agentId, "builtinMemory", settings);
    },
    fastMode: (): boolean | null | undefined => (selection()?.fastMode ? activeEntry()?.fastMode?.fastMode : undefined),
    ultrafast: (): boolean => selection()?.fastMode === true && activeEntry()?.fastMode?.ultrafast === true,
    async updateFastMode(agentId: string, fastMode: boolean, ultrafast = false): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverHasFastMode(server))
        throw new Error(currentText().t("error.agent.settingsLocalOnly"));
      const settings = await calls().updateAgentFastMode(
        { agentId, fastMode, ...(fastMode && ultrafast ? { ultrafast: true } : {}) },
        server.id,
      );
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) fastModeReadGeneration += 1;
      updateCachedField(server.id, agentId, "fastMode", settings);
    },
    cyberAccessProgram: (): CyberAccessProgram | null | undefined =>
      selection()?.cyberAccess ? activeEntry()?.cyberAccess?.cyberAccessProgram : undefined,
    async updateCyberAccessProgram(agentId: string, cyberAccessProgram: CyberAccessProgram): Promise<void> {
      const server = target()?.server;
      if (server?.kind !== "remote" || !serverSupportsCapability(server, AGENT_CYBER_ACCESS_CAPABILITY))
        throw new Error(currentText().t("error.agent.settingsLocalOnly"));
      const settings = await calls().updateAgentCyberAccess({ agentId, cyberAccessProgram }, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, agentId])) cyberAccessReadGeneration += 1;
      updateCachedField(server.id, agentId, "cyberAccess", settings);
    },
    settings: (): AgentAdminSettings | null => (selection()?.admin ? (activeEntry()?.settings ?? null) : null),
    autoApproves: (): boolean | undefined => {
      const settings = selection()?.admin ? (activeEntry()?.settings ?? null) : null;
      return settings ? settings.autoApprove || settings.autoApproveLocked : undefined;
    },
    async update(input: UpdateAgentAdminSettingsInput): Promise<void> {
      const server = target()?.server;
      if (!serverCanAdministerAgents(server) || server.kind !== "remote")
        throw new Error(currentText().t("agent.error.adminOnly"));
      const settings = await calls().updateAgentAdminSettings(input, server.id);
      if (selection()?.requestKey === JSON.stringify([server.id, input.agentId])) adminReadGeneration += 1;
      updateCachedField(server.id, input.agentId, "settings", settings);
    },
  };
}

export async function updateRemoteAgent(
  admin: Pick<
    RemoteAgentAdmin,
    | "update"
    | "updateHostSettings"
    | "updateBackupModels"
    | "updateNewChat"
    | "updatePlanCard"
    | "updateAutoContinue"
    | "updateCompactionSize"
    | "updateBuiltinMemory"
    | "updateFastMode"
    | "updateCyberAccessProgram"
  >,
  input: UpdateAgentInput,
  updateProfile: (input: UpdateAgentInput) => Promise<void>,
): Promise<void> {
  const {
    access,
    computerUse,
    allowAutomation,
    automationLevel,
    busyMessageMode,
    backupModels,
    allowNewChat,
    quickAcknowledgement,
    autoContinue,
    compactChatsAt,
    memory,
    fastMode,
    ultrafast,
    cyberAccessProgram,
    agentId,
    ...fields
  } = input;
  if (allowAutomation === null || automationLevel === null)
    throw new Error("A joined server has no default for Local scripts.");
  if (quickAcknowledgement === null) throw new Error("A joined server has no default for the plan card.");
  if (allowNewChat === null) throw new Error("A joined server has no default for new chats.");
  if (access !== undefined) await admin.update({ agentId, access });
  if (
    computerUse !== undefined ||
    allowAutomation !== undefined ||
    automationLevel !== undefined ||
    busyMessageMode !== undefined
  )
    await admin.updateHostSettings({
      agentId,
      ...(computerUse === undefined ? {} : { computerUse }),
      ...(allowAutomation === undefined ? {} : { allowAutomation }),
      ...(automationLevel === undefined ? {} : { automationLevel }),
      ...(busyMessageMode === undefined ? {} : { busyMessageMode }),
    });
  if (backupModels !== undefined) await admin.updateBackupModels(agentId, backupModels);
  if (allowNewChat !== undefined) await admin.updateNewChat(agentId, allowNewChat);
  if (quickAcknowledgement !== undefined) await admin.updatePlanCard(agentId, quickAcknowledgement);
  if (autoContinue !== undefined) await admin.updateAutoContinue(agentId, autoContinue);
  if (compactChatsAt !== undefined) await admin.updateCompactionSize(agentId, compactChatsAt);
  if (memory !== undefined) await admin.updateBuiltinMemory(agentId, memory);
  if (fastMode !== undefined) await admin.updateFastMode(agentId, fastMode, ultrafast === true);
  if (cyberAccessProgram !== undefined) await admin.updateCyberAccessProgram(agentId, cyberAccessProgram);
  if (Object.keys(fields).length) await updateProfile({ agentId, ...fields });
}

export type RemoteAgentAdmin = ReturnType<typeof createRemoteAgentAdmin>;

export function agentWithAdminSettings(agent: AgentProfile, admin: RemoteAgentAdmin): AgentProfile {
  const settings = admin.settings();
  const allowAutomation = admin.automation();
  const automationLevel = admin.automationLevel();
  const busyMessageMode = admin.busyMessageMode();
  const backupModels = admin.backupModels();
  const usageLimitReturn = admin.usageLimitReturn();
  const quickAcknowledgement = admin.quickAcknowledgement();
  const autoContinue = admin.autoContinue();
  const compactChatsAt = admin.compactChatsAt();
  const memory = admin.memory();
  const fastMode = admin.fastMode();
  const ultrafast = admin.ultrafast();
  const cyberAccessProgram = admin.cyberAccessProgram();
  const computerUse = admin.computerUse();
  const allowNewChat = admin.allowNewChat();
  return {
    ...agent,
    ...(settings ? { access: settings.access } : {}),
    ...(allowAutomation === undefined ? {} : { allowAutomation }),
    ...(automationLevel === undefined ? {} : { automationLevel }),
    ...(busyMessageMode ? { busyMessageMode } : {}),
    ...(backupModels ? { backupModels } : {}),
    ...(usageLimitReturn ? { usageLimitReturn } : {}),
    ...(quickAcknowledgement === undefined ? {} : { quickAcknowledgement }),
    ...(autoContinue === undefined ? {} : { autoContinue }),
    ...(typeof compactChatsAt === "number" ? { compactChatsAt } : {}),
    ...(memory === undefined ? {} : { memory }),
    ...(typeof fastMode === "boolean" ? { fastMode, ultrafast } : {}),
    ...(cyberAccessProgram && cyberAccessProgram !== "standard" ? { cyberAccessProgram } : {}),
    ...(computerUse === undefined ? {} : { computerUse }),
    ...(allowNewChat === undefined ? {} : { allowNewChat }),
  };
}

function serverHasFastMode(server: Parameters<typeof serverSupportsCapability>[0]): boolean {
  return (
    serverSupportsCapability(server, AGENT_SPEED_CAPABILITY) ||
    serverSupportsCapability(server, AGENT_FAST_MODE_CAPABILITY)
  );
}
