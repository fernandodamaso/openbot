import { type AgentProviderId, isAgentProvider, isAgentProviderRef } from "./agent-providers";
import { INPUT_LIMITS } from "./input-limits";
import { type AvatarHue, isAvatarHue } from "./ipc-agent-identity";
import {
  type AgentImportPreviewAgent,
  type AgentImportSkipped,
  decodeAgentImportPreviewAgent,
  decodeAgentImportSkipped,
  decodeImportMessages,
  isAgentImportKey,
} from "./ipc-agent-import";
import { type ClientAgentSummary, isClientAgentSummary } from "./ipc-agents";
import { isBoundedString, isIdentifier, isNullableBoundedString } from "./ipc-bounded-values";
import { decodeCount, decodeRecord, invalid } from "./ipc-decoding";
import { isBoolean, isString } from "./runtime-values";

export const INSTANCE_TRANSFER_LIMITS = {
  archiveBytes: 64 * 1024 ** 3,
  files: 500_000,
  appVersion: 64,
} as const;

export interface InstanceTransferAgent {
  id: string;
  name: string;
  title: string;
  avatarSeed: string;
  avatarHue: AvatarHue | null;
  avatarUrl: string | null;
  skillCount: number;
  routineCount: number;
  memoryCount: number;
  fileCount: number;
  fileBytes: number;
}

export interface InstanceTransferSummary {
  agents: InstanceTransferAgent[];
}

export interface ExportInstanceInput {
  agentIds: string[];
  includeFiles: boolean;
  includeSettings: boolean;
  includeHistory?: boolean;
  includeChannelMessages?: boolean;
  includeServerPreferences?: boolean;
}

export interface InstanceExportResult {
  saved: boolean;
  fileName: string | null;
  warnings: string[];
}

export interface InstanceTransferPreview {
  token: string;
  appVersion: string;
  exportedAt: string | null;
  agents: AgentImportPreviewAgent[];
  hasSettings: boolean;
  hasServerPreferences?: boolean;
  warnings: string[];
}

export interface ApplyInstanceTransferInput {
  token: string;
  keys: string[];
  includeSettings: boolean;
  includeServerPreferences?: boolean;
}

export interface CopyInstanceAgentsInput {
  fromServerId: string;
  agentIds: string[];
  includeFiles?: boolean;
  includeHistory?: boolean;
}

export const INSTANCE_TRANSFER_COPY_STEPS = ["preparing", "downloading", "uploading", "installing"] as const;

export type InstanceTransferCopyStep = (typeof INSTANCE_TRANSFER_COPY_STEPS)[number];

export interface InstanceTransferCopyProgress {
  fromServerId: string;
  step: InstanceTransferCopyStep;
}

export interface InstanceTransferUploadProgress {
  serverId: string;
  sent: number;
  total: number;
  copy?: InstanceTransferCopyProgress | undefined;
}

export interface InstanceTransferResult {
  agents: ClientAgentSummary[];
  skipped: AgentImportSkipped[];
  signIn: AgentProviderId[];
  warnings: string[];
}

function isUniqueList<T extends string>(
  value: unknown,
  maximum: number,
  item: (entry: unknown) => entry is T,
): value is T[] {
  return Array.isArray(value) && value.length <= maximum && value.every(item) && new Set(value).size === value.length;
}

export function parseExportInstanceInput(value: unknown): ExportInstanceInput {
  const input = decodeRecord(value, "export request");
  if (!isUniqueList(input.agentIds, INPUT_LIMITS.hostAgents, isIdentifier) || input.agentIds.length === 0)
    invalid("agent selection");
  if (!isBoolean(input.includeFiles) || !isBoolean(input.includeSettings)) invalid("export request");
  for (const key of ["includeHistory", "includeChannelMessages", "includeServerPreferences"] as const)
    if (input[key] !== undefined && !isBoolean(input[key])) invalid("export request");
  return {
    agentIds: input.agentIds,
    includeFiles: input.includeFiles,
    includeSettings: input.includeSettings,
    ...(input.includeHistory ? { includeHistory: true } : {}),
    ...(isBoolean(input.includeChannelMessages) ? { includeChannelMessages: input.includeChannelMessages } : {}),
    ...(input.includeServerPreferences ? { includeServerPreferences: true } : {}),
  };
}

export function parseApplyInstanceTransferInput(value: unknown): ApplyInstanceTransferInput {
  const input = decodeRecord(value, "import request");
  if (!isIdentifier(input.token)) invalid("import token");
  if (!isUniqueList(input.keys, INPUT_LIMITS.hostAgents, isAgentImportKey)) invalid("agent selection");
  if (!isBoolean(input.includeSettings)) invalid("import request");
  if (input.includeServerPreferences !== undefined && !isBoolean(input.includeServerPreferences))
    invalid("import request");
  const includeServerPreferences = input.includeServerPreferences === true;
  if (input.keys.length === 0 && !input.includeSettings && !includeServerPreferences) invalid("import request");
  return {
    token: input.token,
    keys: input.keys,
    includeSettings: input.includeSettings,
    ...(includeServerPreferences ? { includeServerPreferences: true } : {}),
  };
}

export function parseCopyInstanceAgentsInput(value: unknown): CopyInstanceAgentsInput {
  const input = decodeRecord(value, "copy request");
  if (!isIdentifier(input.fromServerId)) invalid("source server");
  if (!isUniqueList(input.agentIds, INPUT_LIMITS.hostAgents, isIdentifier) || input.agentIds.length === 0)
    invalid("agent selection");
  for (const key of ["includeFiles", "includeHistory"] as const)
    if (input[key] !== undefined && !isBoolean(input[key])) invalid("copy request");
  return {
    fromServerId: input.fromServerId,
    agentIds: input.agentIds,
    ...(input.includeFiles === false ? { includeFiles: false } : {}),
    ...(input.includeHistory ? { includeHistory: true } : {}),
  };
}

function decodeTransferAgent(value: unknown): InstanceTransferAgent {
  const agent = decodeRecord(value, "transfer agent");
  if (
    !isIdentifier(agent.id) ||
    !isBoundedString(agent.name, INPUT_LIMITS.agentName) ||
    !isBoundedString(agent.title, INPUT_LIMITS.agentTitle) ||
    !isString(agent.avatarSeed) ||
    !(agent.avatarHue === null || isAvatarHue(agent.avatarHue)) ||
    !isNullableBoundedString(agent.avatarUrl, 2048)
  )
    invalid("transfer agent");
  return {
    id: agent.id,
    name: agent.name,
    title: agent.title,
    avatarSeed: agent.avatarSeed,
    avatarHue: agent.avatarHue,
    avatarUrl: agent.avatarUrl,
    skillCount: decodeCount(agent.skillCount, "transfer agent"),
    routineCount: decodeCount(agent.routineCount, "transfer agent"),
    memoryCount: decodeCount(agent.memoryCount, "transfer agent"),
    fileCount: decodeCount(agent.fileCount, "transfer agent"),
    fileBytes: decodeCount(agent.fileBytes, "transfer agent"),
  };
}

export function decodeInstanceTransferSummary(value: unknown): InstanceTransferSummary {
  const summary = decodeRecord(value, "transfer summary");
  if (!Array.isArray(summary.agents) || summary.agents.length > INPUT_LIMITS.hostAgents) invalid("transfer summary");
  return { agents: summary.agents.map(decodeTransferAgent) };
}

export function decodeInstanceExportResult(value: unknown): InstanceExportResult {
  const result = decodeRecord(value, "export result");
  if (!isBoolean(result.saved) || !isNullableBoundedString(result.fileName, 255)) invalid("export result");
  return {
    saved: result.saved,
    fileName: result.fileName,
    warnings: decodeImportMessages(result.warnings, "export warnings"),
  };
}

export function decodeInstanceTransferPreview(value: unknown): InstanceTransferPreview | null {
  if (value === null) return null;
  const preview = decodeRecord(value, "transfer preview");
  if (
    !isIdentifier(preview.token) ||
    !isBoundedString(preview.appVersion, INSTANCE_TRANSFER_LIMITS.appVersion) ||
    !isNullableBoundedString(preview.exportedAt, 64) ||
    !Array.isArray(preview.agents) ||
    preview.agents.length > INPUT_LIMITS.hostAgents ||
    !isBoolean(preview.hasSettings)
  )
    invalid("transfer preview");
  return {
    token: preview.token,
    appVersion: preview.appVersion,
    exportedAt: preview.exportedAt,
    agents: preview.agents.map(decodeAgentImportPreviewAgent),
    hasSettings: preview.hasSettings,
    ...(isBoolean(preview.hasServerPreferences) ? { hasServerPreferences: preview.hasServerPreferences } : {}),
    warnings: decodeImportMessages(preview.warnings, "transfer warnings"),
  };
}

export function decodeInstanceTransferResult(value: unknown): InstanceTransferResult {
  const result = decodeRecord(value, "transfer result");
  if (!Array.isArray(result.agents) || !result.agents.every(isClientAgentSummary)) invalid("transfer result");
  if (!isUniqueList(result.signIn, 32, isAgentProvider)) invalid("transfer result");
  return {
    agents: result.agents,
    skipped: decodeAgentImportSkipped(result.skipped, "skipped agent"),
    signIn: result.signIn,
    warnings: decodeImportMessages(result.warnings, "transfer warnings"),
  };
}

export function decodeInstanceTransferUploadProgress(value: unknown): InstanceTransferUploadProgress {
  const progress = decodeRecord(value, "transfer upload progress");
  if (!isIdentifier(progress.serverId)) invalid("transfer upload progress");
  const sent = decodeCount(progress.sent, "transfer upload progress");
  const total = decodeCount(progress.total, "transfer upload progress");
  if (sent > total) invalid("transfer upload progress");
  if (progress.copy === undefined) return { serverId: progress.serverId, sent, total };
  const copy = decodeRecord(progress.copy, "transfer upload progress");
  const step = INSTANCE_TRANSFER_COPY_STEPS.find((candidate) => candidate === copy.step);
  if (!step || !isIdentifier(copy.fromServerId)) invalid("transfer upload progress");
  return { serverId: progress.serverId, sent, total, copy: { fromServerId: copy.fromServerId, step } };
}

export function decodeRemoteInstanceTransferSummary(value: unknown): InstanceTransferSummary {
  const summary = decodeRecord(value, "transfer summary");
  if (!Array.isArray(summary.agents)) invalid("transfer summary");
  return decodeInstanceTransferSummary({
    agents: summary.agents.map((agent) => ({ ...decodeRecord(agent, "transfer agent"), avatarUrl: null })),
  });
}

export function decodeRemoteInstanceTransferPreview(value: unknown): InstanceTransferPreview {
  const preview = decodeRecord(value, "transfer preview");
  if (!Array.isArray(preview.agents)) invalid("transfer preview");
  const decoded = decodeInstanceTransferPreview({
    ...preview,
    agents: preview.agents.map((agent) => ({ ...decodeRecord(agent, "transfer agent"), avatarUrl: null })),
  });
  if (!decoded) invalid("transfer preview");
  return decoded;
}

export interface RemoteInstanceTransferResult extends Omit<InstanceTransferResult, "agents"> {
  agents: { agentId: string; name: string }[];
}

export function decodeRemoteInstanceTransferResult(value: unknown): RemoteInstanceTransferResult {
  const result = decodeRecord(value, "transfer result");
  if (!Array.isArray(result.agents)) invalid("transfer result");
  const agents = result.agents.map((item) => {
    const entry = decodeRecord(item, "transferred agent");
    if (!isIdentifier(entry.agentId) || !isBoundedString(entry.name, INPUT_LIMITS.agentName))
      invalid("transferred agent");
    return { agentId: entry.agentId, name: entry.name };
  });
  if (!isUniqueList(result.signIn, 32, isAgentProviderRef)) invalid("transfer result");
  const signIn = result.signIn.filter(isAgentProvider);
  return { ...decodeInstanceTransferResult({ ...result, agents: [], signIn }), agents };
}
