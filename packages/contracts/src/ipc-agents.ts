import { type AgentProviderRef, isAgentProviderRef } from "./agent-providers";
import {
  AVATAR_STATE_SLOTS,
  type AvatarFrame,
  type AvatarStateSlot,
  isAvatarFrame,
  isAvatarStateSlot,
} from "./avatar-images";
import type { StudioStarter } from "./game-studio";

export { AVATAR_FRAMES, type AvatarFrame, isAvatarFrame } from "./avatar-images";

import { INPUT_LIMITS } from "./input-limits";
import { isAgentAdditionalFolders } from "./ipc-agent-folders";
import {
  type AgentModelId,
  type AgentReasoningEffort,
  type AvatarColor,
  type AvatarHue,
  type CyberAccessProgram,
  isAgentModel,
  isAvatarColor,
  isAvatarHue,
  isAvatarSeed,
  isCyberAccessProgram,
  isReasoningEffort,
} from "./ipc-agent-identity";
import type { AgentMemorySource } from "./ipc-agent-memory-source";
import {
  type AgentBackupModelChoice,
  type AgentModelChoice,
  isAgentBackupModelChoice,
  isAgentModelChoice,
} from "./ipc-agent-model-choice";
import {
  type AgentSessionSettingOverrides,
  isAgentSessionSettingOverrides,
  isAgentSessionSettingResets,
} from "./ipc-agent-session-settings";
import {
  type AgentProviderId,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  isAgentProvider,
  isProviderAccountId,
} from "./ipc-agent-status";
import { isAgentTaskLimit } from "./ipc-agent-tasks";
import { isBoundedString, isIdentifier } from "./ipc-bounded-values";
import { isBrowserProfileId } from "./ipc-browser-profiles";
import { isClaudeCompactWindowTokens } from "./ipc-claude-compact-window";
import { isHiddenAt } from "./ipc-hidden-agents";
import { type BusyMessageMode, isBusyMessageMode } from "./ipc-queue";
import type { SidebarLayoutSnapshot } from "./ipc-sidebar-layout";
import { type CodexLiveVoice, isCodexLiveVoice, isSpeechVoice, type SpeechVoice } from "./ipc-voice";
import { isWorkflowBuilderAgentId } from "./ipc-workflow-builder";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isOneOf, isString } from "./runtime-values";

export {
  type AgentBackupModelChoice,
  type AgentModelChoice,
  isAgentBackupModelChoice,
  isAgentModelChoice,
} from "./ipc-agent-model-choice";

export const AGENT_ACCESS_MODES = ["full", "workspace"] as const;
export type AgentAccess = (typeof AGENT_ACCESS_MODES)[number];
export const DEFAULT_AGENT_ACCESS: AgentAccess = "full";

export function isAgentAccess(value: unknown): value is AgentAccess {
  return isOneOf(AGENT_ACCESS_MODES, value);
}

export function agentComputerUseEnabled(agent: { computerUse?: boolean | undefined }): boolean {
  return agent.computerUse !== false;
}

export function agentMemoryEnabled(agent: { memory?: boolean | undefined }): boolean {
  return agent.memory !== false;
}

export function agentAutoContinueEnabled(agent: { autoContinue?: boolean | undefined }): boolean {
  return agent.autoContinue !== false;
}

export function isAgentCompactionSize(value: unknown): value is number {
  return value !== null && isClaudeCompactWindowTokens(value);
}

export const AGENT_AUTOMATION_LEVELS = ["off", "view", "full"] as const;
export type AgentAutomationLevel = (typeof AGENT_AUTOMATION_LEVELS)[number];

export function isAgentAutomationLevel(value: unknown): value is AgentAutomationLevel {
  return isOneOf(AGENT_AUTOMATION_LEVELS, value);
}

export const AGENT_DEFAULT_KEYS = ["allowAutomation", "allowNewChat", "quickAcknowledgement"] as const;
export type AgentDefaultKey = (typeof AGENT_DEFAULT_KEYS)[number];
export type AgentDefaults = Record<AgentDefaultKey, boolean> & {
  automationLevel?: AgentAutomationLevel;
  planStartAfterMs: number | null;
  automationRunsPerHour: number;
  commitCoAuthor: boolean;
};

export const OPENBOT_COMMIT_TRAILER = "Co-authored-by: OpenBot <335604065+openbotgit[bot]@users.noreply.github.com>";

export const DEFAULT_PLAN_START_AFTER_MS = 10_000;
export const MIN_PLAN_START_AFTER_MS = 5_000;
export const MAX_PLAN_START_AFTER_MS = 2_147_483_647;

export const DEFAULT_AUTOMATION_RUNS_PER_HOUR = 30;
export const MIN_AUTOMATION_RUNS_PER_HOUR = 1;
export const MAX_AUTOMATION_RUNS_PER_HOUR = 10_000;

export const DEFAULT_AGENT_DEFAULTS: AgentDefaults = {
  allowAutomation: false,
  allowNewChat: true,
  quickAcknowledgement: false,
  planStartAfterMs: DEFAULT_PLAN_START_AFTER_MS,
  automationRunsPerHour: DEFAULT_AUTOMATION_RUNS_PER_HOUR,
  commitCoAuthor: true,
};

export function isAutomationRunsPerHour(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= MIN_AUTOMATION_RUNS_PER_HOUR &&
    value <= MAX_AUTOMATION_RUNS_PER_HOUR
  );
}

export function isPlanStartAfterMs(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value % 1_000 === 0 &&
      value >= MIN_PLAN_START_AFTER_MS &&
      value <= MAX_PLAN_START_AFTER_MS)
  );
}

export function isAgentDefaults(value: unknown): value is AgentDefaults {
  return (
    isDynamicRecord(value) &&
    AGENT_DEFAULT_KEYS.every((key) => isBoolean(value[key])) &&
    (value.automationLevel === undefined || isAgentAutomationLevel(value.automationLevel)) &&
    isPlanStartAfterMs(value.planStartAfterMs) &&
    isAutomationRunsPerHour(value.automationRunsPerHour) &&
    isBoolean(value.commitCoAuthor)
  );
}

export function defaultAgentAutomationLevel(
  defaults: Pick<AgentDefaults, "allowAutomation" | "automationLevel">,
): AgentAutomationLevel {
  return defaults.automationLevel ?? (defaults.allowAutomation ? "full" : "off");
}

export function ownAgentAutomationLevel(agent: {
  allowAutomation?: boolean | undefined;
  automationLevel?: AgentAutomationLevel | undefined;
}): AgentAutomationLevel | undefined {
  if (agent.automationLevel !== undefined) return agent.automationLevel;
  if (agent.allowAutomation !== undefined) return agent.allowAutomation ? "full" : "off";
  return undefined;
}

export function agentAutomationLevel(
  agent: { id: string; allowAutomation?: boolean | undefined; automationLevel?: AgentAutomationLevel | undefined },
  defaults: Pick<AgentDefaults, "allowAutomation" | "automationLevel">,
): AgentAutomationLevel {
  if (isWorkflowBuilderAgentId(agent.id)) return "off";
  return ownAgentAutomationLevel(agent) ?? defaultAgentAutomationLevel(defaults);
}

export function agentAutomationAllowed(
  agent: { id: string; allowAutomation?: boolean | undefined; automationLevel?: AgentAutomationLevel | undefined },
  defaults: Pick<AgentDefaults, "allowAutomation" | "automationLevel">,
): boolean {
  return agentAutomationLevel(agent, defaults) === "full";
}

export function agentAutomationViewAllowed(
  agent: { id: string; allowAutomation?: boolean | undefined; automationLevel?: AgentAutomationLevel | undefined },
  defaults: Pick<AgentDefaults, "allowAutomation" | "automationLevel">,
): boolean {
  return agentAutomationLevel(agent, defaults) !== "off";
}

export function automationLevelFields(level: AgentAutomationLevel): {
  allowAutomation: boolean;
  automationLevel: AgentAutomationLevel;
} {
  return { allowAutomation: level === "full", automationLevel: level };
}

export function agentNewChatAllowed(agent: { allowNewChat?: boolean | undefined }, defaults: AgentDefaults): boolean {
  return agent.allowNewChat ?? defaults.allowNewChat;
}

export function agentQuickAcknowledgementEnabled(
  agent: { quickAcknowledgement?: boolean | undefined },
  defaults: AgentDefaults,
): boolean {
  return agent.quickAcknowledgement ?? defaults.quickAcknowledgement;
}

export function workspaceAccessEnforced(agent: { access?: AgentAccess | undefined }): boolean {
  return agent.access === "workspace";
}

export const AGENT_BACKUP_MODEL_LIMIT = 8;

export interface AgentBackupModels {
  automatic: boolean;
  order: AgentBackupModelChoice[];
  switchAtPercentLeft?: number | undefined;
}

export function agentBackupModelFields({ automatic, order, switchAtPercentLeft }: AgentBackupModels) {
  return {
    automatic,
    order: order.map(({ provider, model, providerAccountId, reasoningEffort }) => ({
      provider,
      model,
      ...(providerAccountId === undefined ? {} : { providerAccountId }),
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    })),
    ...(switchAtPercentLeft === undefined ? {} : { switchAtPercentLeft }),
  };
}

export const AGENT_BACKUP_SWITCH_PERCENT_MAX = 50;
export const AGENT_BACKUP_SWITCH_PERCENT_CHOICES: readonly number[] = [2, 5, 10, 20, 30];

export function agentBackupSwitchPercentChoices(saved: number | undefined): number[] {
  return [...new Set([...AGENT_BACKUP_SWITCH_PERCENT_CHOICES, ...(saved === undefined ? [] : [saved])])].sort(
    (left, right) => left - right,
  );
}

export function withAgentBackupSwitchPercent(
  models: AgentBackupModels,
  percent: number | undefined,
): AgentBackupModels {
  const { switchAtPercentLeft: _previous, ...rest } = models;
  return percent === undefined ? rest : { ...rest, switchAtPercentLeft: percent };
}

function isAgentBackupSwitchPercent(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= AGENT_BACKUP_SWITCH_PERCENT_MAX;
}

export interface AgentUsageLimitReturn extends AgentModelChoice {
  reasoningEffort: AgentReasoningEffort;
  cause?: string | undefined;
  fastMode?: boolean | undefined;
  ultrafast?: boolean | undefined;
  cyberAccessProgram?: CyberAccessProgram | undefined;
}

export function isAgentUsageLimitReturn(value: unknown): value is AgentUsageLimitReturn {
  return (
    isDynamicRecord(value) &&
    isAgentModelChoice(value) &&
    isReasoningEffort(value.reasoningEffort) &&
    (value.cause === undefined || isString(value.cause)) &&
    (value.fastMode === undefined || isBoolean(value.fastMode)) &&
    (value.ultrafast === undefined || isBoolean(value.ultrafast)) &&
    (value.cyberAccessProgram === undefined || isCyberAccessProgram(value.cyberAccessProgram))
  );
}

export interface AgentPendingRuntime extends AgentModelChoice {
  reasoningEffort: AgentReasoningEffort;
  leaveUsageLimit?: boolean | undefined;
}

export function isAgentPendingRuntime(value: unknown): value is AgentPendingRuntime {
  if (!isDynamicRecord(value) || !isAgentModelChoice(value)) return false;
  return (
    isReasoningEffort(value.reasoningEffort) &&
    (value.leaveUsageLimit === undefined || isBoolean(value.leaveUsageLimit))
  );
}

export function agentNextProviderAccountId(agent: {
  providerAccountId?: string | undefined;
  pendingRuntime?: AgentPendingRuntime | undefined;
}): string | undefined {
  const next = agent.pendingRuntime ?? agent;
  return next.providerAccountId;
}

export function isAgentBackupModels(value: unknown): value is AgentBackupModels {
  return (
    isDynamicRecord(value) &&
    isBoolean(value.automatic) &&
    Array.isArray(value.order) &&
    value.order.length <= AGENT_BACKUP_MODEL_LIMIT &&
    value.order.every(isAgentBackupModelChoice) &&
    (value.switchAtPercentLeft === undefined || isAgentBackupSwitchPercent(value.switchAtPercentLeft))
  );
}

export function sameAgentModelChoice(left: AgentModelChoice, right: AgentModelChoice): boolean {
  return (
    left.provider === right.provider &&
    left.model === right.model &&
    (left.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID) === (right.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID)
  );
}

export interface AgentMarketplaceProfile {
  name: string;
  title: string;
  description: string;
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarSha256: string | null;
}

export function isAgentMarketplaceProfile(value: unknown): value is AgentMarketplaceProfile {
  return (
    isDynamicRecord(value) &&
    isString(value.name) &&
    value.name.length <= INPUT_LIMITS.agentName &&
    isString(value.title) &&
    value.title.length <= INPUT_LIMITS.agentTitle &&
    isString(value.description) &&
    value.description.length <= INPUT_LIMITS.agentDescription &&
    isAvatarSeed(value.avatarSeed) &&
    (value.avatarHue === null || isAvatarHue(value.avatarHue)) &&
    (value.avatarSha256 === null || (isString(value.avatarSha256) && /^[0-9a-f]{64}$/.test(value.avatarSha256)))
  );
}

export function isAgentMarketplaceSource(value: unknown): value is NonNullable<AgentSummary["marketplaceSource"]> {
  return (
    isDynamicRecord(value) &&
    isIdentifier(value.listingId) &&
    isIdentifier(value.versionId) &&
    isNumber(value.version) &&
    Number.isInteger(value.version) &&
    Array.isArray(value.skillIds) &&
    value.skillIds.length <= INPUT_LIMITS.agents &&
    value.skillIds.every(isIdentifier) &&
    Array.isArray(value.routineIds) &&
    value.routineIds.length <= INPUT_LIMITS.agentRoutines &&
    value.routineIds.every(isIdentifier) &&
    (value.profile === undefined || isAgentMarketplaceProfile(value.profile))
  );
}

export interface AgentSummary {
  id: string;
  setupGuide?: true;
  name: string;
  title: string;
  description: string;
  notifications: boolean;
  provider: AgentProviderId;
  model: AgentModelId;
  reasoningEffort: AgentReasoningEffort;
  sessionSettingOverrides?: AgentSessionSettingOverrides;
  sessionSettingResets?: string[];
  access?: AgentAccess;
  additionalFolders?: string[];
  excludedFolders?: string[];
  computerUse?: boolean;
  memory?: boolean;
  memorySource?: AgentMemorySource;
  allowAutomation?: boolean;
  automationLevel?: AgentAutomationLevel;
  allowNewChat?: boolean;
  quickAcknowledgement?: boolean;
  autoContinue?: boolean;
  compactChatsAt?: number;
  ownBrowserSession?: boolean;
  browserProfileId?: string;
  fastMode?: boolean;
  ultrafast?: boolean;
  cyberAccessProgram?: CyberAccessProgram;
  busyMessageMode?: BusyMessageMode;
  taskLimit?: number;
  providerAccountId?: string;
  runnerId?: string;
  backupModels?: AgentBackupModels;
  usageLimitReturn?: AgentUsageLimitReturn;
  pendingRuntime?: AgentPendingRuntime;
  pinnedAccountId?: string;
  hiddenAt?: string;
  threadId: string | null;
  workspacePath: string;
  preview: string;
  updatedAt: string | null;
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarColor?: AvatarColor | null;
  chatColor?: AvatarColor;
  liveVoice?: CodexLiveVoice;
  spokenVoice?: SpeechVoice;
  avatarUrl: string | null;
  avatarStateUrls?: Partial<Record<AvatarStateSlot, string>>;
  avatarFrame?: AvatarFrame;
  marketplaceSource?: {
    listingId: string;
    versionId: string;
    version: number;
    skillIds: string[];
    routineIds: string[];
    profile?: AgentMarketplaceProfile;
  };
}

export function isAgentSummary(value: unknown): value is AgentSummary {
  return isDynamicRecord(value) && isAgentProvider(value.provider) && hasAgentSummaryFields(value);
}

export type ClientAgentSummary = Omit<AgentSummary, "provider"> & { provider: AgentProviderRef };

export function isClientAgentSummary(value: unknown): value is ClientAgentSummary {
  return isDynamicRecord(value) && isAgentProviderRef(value.provider) && hasAgentSummaryFields(value);
}

function hasAgentSummaryFields(value: DynamicRecord): boolean {
  return (
    isIdentifier(value.id) &&
    (value.setupGuide === undefined || value.setupGuide === true) &&
    isBoundedString(value.name, INPUT_LIMITS.agentName) &&
    isBoundedString(value.title, INPUT_LIMITS.agentTitle) &&
    isBoundedString(value.description, INPUT_LIMITS.agentDescription) &&
    isBoolean(value.notifications) &&
    isAgentModel(value.model) &&
    isReasoningEffort(value.reasoningEffort) &&
    (value.sessionSettingOverrides === undefined || isAgentSessionSettingOverrides(value.sessionSettingOverrides)) &&
    (value.sessionSettingResets === undefined || isAgentSessionSettingResets(value.sessionSettingResets)) &&
    (value.access === undefined || isAgentAccess(value.access)) &&
    (value.additionalFolders === undefined || isAgentAdditionalFolders(value.additionalFolders)) &&
    (value.excludedFolders === undefined || isAgentAdditionalFolders(value.excludedFolders)) &&
    (value.computerUse === undefined || isBoolean(value.computerUse)) &&
    (value.memory === undefined || isBoolean(value.memory)) &&
    (value.allowAutomation === undefined || isBoolean(value.allowAutomation)) &&
    (value.automationLevel === undefined || isAgentAutomationLevel(value.automationLevel)) &&
    (value.allowNewChat === undefined || isBoolean(value.allowNewChat)) &&
    (value.quickAcknowledgement === undefined || isBoolean(value.quickAcknowledgement)) &&
    (value.autoContinue === undefined || isBoolean(value.autoContinue)) &&
    (value.compactChatsAt === undefined || isAgentCompactionSize(value.compactChatsAt)) &&
    (value.ownBrowserSession === undefined || isBoolean(value.ownBrowserSession)) &&
    (value.browserProfileId === undefined || isBrowserProfileId(value.browserProfileId)) &&
    (value.fastMode === undefined || isBoolean(value.fastMode)) &&
    (value.ultrafast === undefined || isBoolean(value.ultrafast)) &&
    (value.cyberAccessProgram === undefined || isCyberAccessProgram(value.cyberAccessProgram)) &&
    (value.busyMessageMode === undefined || isBusyMessageMode(value.busyMessageMode)) &&
    (value.taskLimit === undefined || isAgentTaskLimit(value.taskLimit)) &&
    (value.providerAccountId === undefined || isProviderAccountId(value.providerAccountId)) &&
    (value.backupModels === undefined || isAgentBackupModels(value.backupModels)) &&
    (value.usageLimitReturn === undefined || isAgentUsageLimitReturn(value.usageLimitReturn)) &&
    (value.pendingRuntime === undefined || isAgentPendingRuntime(value.pendingRuntime)) &&
    (value.pinnedAccountId === undefined || isProviderAccountId(value.pinnedAccountId)) &&
    (value.hiddenAt === undefined || isHiddenAt(value.hiddenAt)) &&
    (value.threadId === null || isIdentifier(value.threadId)) &&
    isBoundedString(value.workspacePath, INPUT_LIMITS.path) &&
    isBoundedString(value.preview, INPUT_LIMITS.messageText) &&
    (value.updatedAt === null || isBoundedString(value.updatedAt, 160)) &&
    isAvatarSeed(value.avatarSeed) &&
    (value.avatarHue === null || isAvatarHue(value.avatarHue)) &&
    (value.avatarColor === undefined || value.avatarColor === null || isAvatarColor(value.avatarColor)) &&
    (value.chatColor === undefined || isAvatarColor(value.chatColor)) &&
    (value.liveVoice === undefined || isCodexLiveVoice(value.liveVoice)) &&
    (value.spokenVoice === undefined || isSpeechVoice(value.spokenVoice)) &&
    (value.avatarUrl === null || isBoundedString(value.avatarUrl, INPUT_LIMITS.avatarUrl)) &&
    (value.avatarStateUrls === undefined || isAvatarStateUrls(value.avatarStateUrls)) &&
    (value.avatarFrame === undefined || isAvatarFrame(value.avatarFrame)) &&
    (value.marketplaceSource === undefined || isAgentMarketplaceSource(value.marketplaceSource))
  );
}

export function isAvatarStateUrls(value: unknown): value is Partial<Record<AvatarStateSlot, string>> {
  return (
    isDynamicRecord(value) &&
    Object.entries(value).every(
      ([slot, entry]) => isAvatarStateSlot(slot) && isBoundedString(entry, INPUT_LIMITS.avatarUrl),
    )
  );
}

export { AVATAR_STATE_SLOTS, type AvatarStateSlot, isAvatarStateSlot };

export interface CreateAgentInput {
  setupGuide?: true;
  quietStart?: true;
  name: string;
  description: string;
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarColor?: AvatarColor | null;
  initialMessage: string;
  firstRequest?: true;
  attachmentDraftIds?: string[];
  fastMode?: true;
  ultrafast?: true;
  starter?: StudioStarter;
  provider?: AgentProviderId;
  model?: AgentModelId;
  reasoningEffort?: AgentReasoningEffort;
  providerAccountId?: string;
  operationId?: string;
}

export interface UpdateAgentInput {
  agentId: string;
  name?: string;
  title?: string;
  description?: string;
  notifications?: boolean;
  provider?: AgentProviderId;
  model?: AgentModelId;
  reasoningEffort?: AgentReasoningEffort;
  access?: AgentAccess;
  computerUse?: boolean;
  memory?: boolean;
  memorySource?: AgentMemorySource | null;
  allowAutomation?: boolean | null;
  automationLevel?: AgentAutomationLevel | null;
  allowNewChat?: boolean | null;
  quickAcknowledgement?: boolean | null;
  autoContinue?: boolean;
  compactChatsAt?: number | null;
  fastMode?: boolean;
  ultrafast?: boolean;
  cyberAccessProgram?: CyberAccessProgram;
  busyMessageMode?: BusyMessageMode | null;
  taskLimit?: number | null;
  providerAccountId?: string | null;
  backupModels?: AgentBackupModels | null;
  leaveUsageLimit?: boolean;
  avatarSeed?: string;
  avatarHue?: AvatarHue | null;
  avatarColor?: AvatarColor | null;
  chatColor?: AvatarColor | null;
  avatarFrame?: AvatarFrame | null;
  liveVoice?: CodexLiveVoice | null;
  spokenVoice?: SpeechVoice | null;
}

export interface DuplicateAgentResult {
  agent: ClientAgentSummary;
  layout: SidebarLayoutSnapshot;
}

export interface AvatarImageInput {
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  bytes: Uint8Array;
}

export interface SetAgentAvatarInput {
  agentId: string;
  image: AvatarImageInput | null;
  slot?: AvatarStateSlot;
}
