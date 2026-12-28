import {
  type AgentMemorySelectionState,
  type AgentRuntimeSnapshot,
  type ClientAgentSummary,
  type DuplicateAgentResult,
  decodeOptionalAgentAnalytics,
  decodeOptionalHostAnalytics,
  decodeProviderUsageResetOutcome,
  decodeProviderUsageResets,
  type HostDefaultProvider,
  type HostProviderAccounts,
  isAccountUsage,
  isAgentHostSettings,
  isAgentMemory,
  isAgentMemorySelectionState,
  isAgentModel,
  isAgentNotificationLevelsSnapshot,
  isAgentProvider,
  isAgentRuntimeSnapshot,
  isAgentSessionSettings,
  isAgentStatus,
  isArchivedAgentMemory,
  isClientAgentModelOption,
  isClientAgentSummary,
  isHiddenAgentsSnapshot,
  isMeetModelId,
  isNotificationRules,
  isProviderAccountId,
  isProviderAccountPool,
  isProviderAccountStatus,
  isReasoningEffort,
  isRoutine,
  isRoutineCalendar,
  isRoutineCalendarWorkflow,
  isRoutineFeed,
  isRoutineRun,
  isRuntimePrompt,
  isSharedTable,
  isSharedTablePage,
  isSidebarLayoutSnapshot,
  isSidebarPinsSnapshot,
  isVoiceModelId,
  MAX_PROVIDER_ACCOUNTS,
  type MeetModelSettings,
  type ProviderApiKeyState,
  type ProviderCodeLoginStart,
  type ProviderUsageResetOutcome,
  type ProviderUsageResets,
  VOICE_MODEL_IDS,
} from "@openbot/contracts/ipc";
import { decodeRecord, guardedDecoder, guardedListDecoder } from "@openbot/contracts/ipc-decoding";
import { isDynamicRecord, isHttpsUrl, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import { isFollowUpControls } from "@openbot/contracts/team-protocol/follow-up-controls-v1";
import {
  isFollowUpServerStatus,
  isFollowUpSnapshot,
  isFollowUpStatus,
} from "@openbot/contracts/team-protocol/follow-ups-v1";
import { isAssistanceSnapshot } from "@openbot/contracts/team-protocol/proactive-assistance-v1";

export const decodeRoutine = guardedDecoder(isRoutine, "routine response");
export const decodeAgentHostSettingsFromMain = guardedDecoder(isAgentHostSettings, "agent host settings response");
export const decodeRoutines = guardedListDecoder(isRoutine, "routine list response");
export const decodeRoutineRun = guardedDecoder(isRoutineRun, "routine run response");
export const decodeRoutineRuns = guardedListDecoder(isRoutineRun, "routine history response");
export const decodePendingPrompts = guardedListDecoder(isRuntimePrompt, "pending prompts response");
export const decodeAutomationRunCommand = guardedDecoder(isString, "run command response");
export const decodeSideQuestionAnswer = guardedDecoder(isString, "side question answer");
export const decodeRoutineCalendar = guardedDecoder(isRoutineCalendar, "routine calendar response");
export const decodeRoutineCalendarWorkflows = guardedListDecoder(
  isRoutineCalendarWorkflow,
  "routine calendar workflows response",
);
export const decodeRoutineFeed = guardedDecoder(isRoutineFeed, "routine feed response");

export function decodeProviderApiKeyState(value: unknown): ProviderApiKeyState {
  if (
    !isDynamicRecord(value) ||
    !isAgentProvider(value.provider) ||
    !isOneOf(["missing", "saved", "unreadable"] as const, value.status)
  ) {
    throw new Error("Invalid provider key state response.");
  }
  return { provider: value.provider, status: value.status };
}

export function decodeProviderCodeLoginStart(value: unknown): ProviderCodeLoginStart {
  if (!isDynamicRecord(value)) throw new Error("Invalid code login response.");
  if (value.kind === "connected") return { kind: "connected" };
  if (!isHttpsUrl(value.verificationUrl) || !isNumber(value.expiresAt)) {
    throw new Error("Invalid code login response.");
  }
  if (value.kind === "paste" || value.kind === "link") {
    return { kind: value.kind, verificationUrl: value.verificationUrl, expiresAt: value.expiresAt };
  }
  if (
    value.kind !== "code" ||
    !isString(value.userCode) ||
    (value.verificationUrlComplete !== undefined && !isHttpsUrl(value.verificationUrlComplete))
  ) {
    throw new Error("Invalid code login response.");
  }
  return {
    kind: "code",
    userCode: value.userCode,
    verificationUrl: value.verificationUrl,
    ...(value.verificationUrlComplete === undefined ? {} : { verificationUrlComplete: value.verificationUrlComplete }),
    expiresAt: value.expiresAt,
  };
}

export const decodeAgentStatusFromMain = guardedDecoder(isAgentStatus, "agent status response");

export function decodeAgentRuntimeSnapshot(value: unknown): AgentRuntimeSnapshot | null {
  if (value !== null && !isAgentRuntimeSnapshot(value)) throw new Error("Invalid agent runtime snapshot response.");
  return value;
}

export const decodeAccountUsageFromMain = guardedDecoder(isAccountUsage, "agent usage response");

export function decodeProviderUsageResetsFromMain(value: unknown): ProviderUsageResets[] {
  const resets = decodeProviderUsageResets(value);
  if (!Array.isArray(value) || resets.length !== value.length)
    throw new Error("Invalid provider usage resets response.");
  return resets;
}

export function decodeProviderUsageResetOutcomeFromMain(value: unknown): ProviderUsageResetOutcome {
  return decodeProviderUsageResetOutcome(value);
}

export function preferredEffort(value: unknown): Pick<HostDefaultProvider, "preferredReasoningEffort"> {
  if (value === undefined) return {};
  if (!isReasoningEffort(value)) throw new Error("Invalid preferredReasoningEffort.");
  return { preferredReasoningEffort: value };
}

export function decodeHostDefaultProviderFromMain(value: unknown): HostDefaultProvider {
  const { preferredProvider, preferredModel, preferredReasoningEffort } = decodeRecord(value, "default provider");
  if (preferredProvider !== null && !isAgentProvider(preferredProvider)) throw new Error("Invalid default provider.");
  if (preferredModel !== null && !isAgentModel(preferredModel)) throw new Error("Invalid default model.");
  return { preferredProvider, preferredModel, ...preferredEffort(preferredReasoningEffort) };
}

export const decodeProviderUseFromMain = guardedListDecoder(isAgentProvider, "provider use");

export function decodeHostProviderAccountsFromMain(value: unknown): HostProviderAccounts {
  const invalid = () => new Error("Invalid provider accounts response.");
  if (!isDynamicRecord(value) || !Array.isArray(value.providers) || !Array.isArray(value.agents)) throw invalid();
  const providers = value.providers.map((row: unknown) => {
    if (
      !isDynamicRecord(row) ||
      !isAgentProvider(row.provider) ||
      !Array.isArray(row.accounts) ||
      row.accounts.length > MAX_PROVIDER_ACCOUNTS ||
      !row.accounts.every(isProviderAccountStatus)
    )
      throw invalid();
    return { provider: row.provider, accounts: row.accounts };
  });
  const agents = value.agents.map((row: unknown) => {
    if (!isDynamicRecord(row) || !isString(row.agentId) || !row.agentId || !isProviderAccountId(row.accountId))
      throw invalid();
    return { agentId: row.agentId, accountId: row.accountId };
  });
  if (value.pools === undefined) return { providers, agents };
  if (!Array.isArray(value.pools)) throw invalid();
  const pools = value.pools.map((row: unknown) => {
    if (!isDynamicRecord(row) || !isAgentProvider(row.provider) || !isProviderAccountPool(row.pool)) throw invalid();
    const { leftOut, inUse, strategy } = row.pool;
    return { provider: row.provider, pool: { leftOut, inUse, ...(strategy ? { strategy } : {}) } };
  });
  return { providers, pools, agents };
}

export const decodeAgentModels = guardedListDecoder(isClientAgentModelOption, "agent model response");
export const decodeAgent = guardedDecoder(isClientAgentSummary, "agent response");
export const decodeAgents = guardedListDecoder(isClientAgentSummary, "agent list response");

export function decodeQuitShortcutHint(value: unknown): ClientAgentSummary[] | null {
  return value === null ? null : decodeAgents(value);
}

export const decodeMemory = guardedDecoder(isAgentMemory, "agent memory response");
export const decodeTables = guardedListDecoder(isSharedTable, "shared tables response");
export const decodeTablePage = guardedDecoder(isSharedTablePage, "shared table page response");
export const decodeMemories = guardedListDecoder(isAgentMemory, "agent memories response");
export const decodeArchivedMemories = guardedListDecoder(isArchivedAgentMemory, "archived agent memories response");
export const decodeSidebarLayout = guardedDecoder(isSidebarLayoutSnapshot, "sidebar layout response");

export function decodeDuplicateAgentResultFromMain(value: unknown): DuplicateAgentResult {
  const item = decodeRecord(value, "agent duplication");
  return { agent: decodeAgent(item.agent), layout: decodeSidebarLayout(item.layout) };
}

export function decodeAgentAnalyticsFromMain(value: unknown) {
  return decodeOptionalAgentAnalytics(value);
}

export function decodeHostAnalyticsFromMain(value: unknown) {
  return decodeOptionalHostAnalytics(value);
}

export const decodeMemorySelection = guardedDecoder(isAgentMemorySelectionState, "agent memory selection response");

export function decodeOptionalMemorySelection(value: unknown): AgentMemorySelectionState | null {
  return value === null ? null : decodeMemorySelection(value);
}

export function decodeMeetModelSettingsFromMain(value: unknown): MeetModelSettings {
  const { modelId, defaultModelId, available, serverModelName } = decodeRecord(value, "meeting speech models");
  if (
    !isMeetModelId(modelId) ||
    !isMeetModelId(defaultModelId) ||
    !Array.isArray(available) ||
    available.length > VOICE_MODEL_IDS.length + 1 ||
    !available.every(isMeetModelId) ||
    new Set(available).size !== available.length ||
    (serverModelName !== null &&
      (typeof serverModelName !== "string" ||
        serverModelName.length > 128 ||
        !serverModelName.trim() ||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(serverModelName))) ||
    available.filter((id) => !isVoiceModelId(id)).length !== (serverModelName === null ? 0 : 1)
  )
    throw new Error("Invalid meeting speech model response.");
  return { modelId, defaultModelId, available, serverModelName };
}

export const decodeAgentSessionSettingsFromMain = guardedDecoder(isAgentSessionSettings, "session settings response");
export const decodeHiddenAgentsFromMain = guardedDecoder(isHiddenAgentsSnapshot, "hidden agents response");
export const decodeSidebarPinsFromMain = guardedDecoder(isSidebarPinsSnapshot, "pinned chats response");
export const decodeNotificationRulesFromMain = guardedDecoder(isNotificationRules, "notification rules response");
export const decodeFollowUpServerStatusFromMain = guardedDecoder(isFollowUpServerStatus, "follow-up server status");
export const decodeFollowUpStatusFromMain = guardedDecoder(isFollowUpStatus, "follow-up status");
export const decodeFollowUpControlsFromMain = guardedDecoder(isFollowUpControls, "follow-up controls response");
export const decodeAssistanceFromMain = guardedDecoder(isAssistanceSnapshot, "proactive assistance response");
export const decodeFollowUpsFromMain = guardedDecoder(isFollowUpSnapshot, "follow-ups response");
export const decodeAgentNotificationLevelsFromMain = guardedDecoder(
  isAgentNotificationLevelsSnapshot,
  "agent notification levels response",
);
