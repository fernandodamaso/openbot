import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomUUID, type UUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, realpath as realpathByLinks, rmSync } from "node:fs";
import { mkdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve as resolvePath, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { isDeepStrictEqual, promisify } from "node:util";
import {
  type CanUseTool,
  createSdkMcpServer,
  type ElicitationResult,
  forkSession,
  type HookCallbackMatcher,
  type ModelInfo,
  type OnElicitation,
  type Options,
  type PermissionMode,
  type PermissionResult,
  query,
  type SDKUserMessage,
  type SdkPluginConfig,
  type SessionStore,
  type Settings,
  type SlashCommand,
  type SpawnedProcess,
  type SpawnOptions,
  tool,
} from "@anthropic-ai/claude-agent-sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { attachmentMimeTypeForName } from "@openbot/contracts/attachment-files";
import {
  CLAUDE_JOINED_REPLY_SEPARATOR,
  claudeEndedReplyItemId,
  claudeNoteBeforeSteersOwner,
} from "@openbot/contracts/conversation-narration";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentContextCategoryUsage,
  agentProviderDescriptor,
  agentProviderName,
  COMPUTER_USE_MCP_SERVER_ID,
  COMPUTER_USE_MCP_SERVER_NAME,
  defaultProviderModel,
  GITHUB_CONNECTOR_MCP_SERVER_ID,
  isTurnRetryWait,
  type McpServerConfig,
  type TurnRetryWait,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, redactText } from "@openbot/logging";
import { classifyFailure } from "@openbot/telemetry";
import { USER_ERROR_MESSAGE_LIMIT } from "@openbot/user-errors";
import { Deferred, Effect, Exit, Fiber, Option, Result, Schema, Scope, Semaphore } from "effect";
import { z } from "zod";
import { shownFailureDetail } from "./acp-flavor";
import { UsageReadFailed } from "./agent/account-usage";
import { advertisedZodShape } from "./agent/advertised-json-schema";
import { CREDIT_MEDIA_TOOL_NAMES } from "./agent/credit-media-tools";
import { BASH_STEER_NOTE, isTurnContextBlock, REFUSED_WORK_NOTE } from "./agent/developer-instructions";
import { fileChangeTarget } from "./agent/file-change-targets";
import { backgroundTaskLanguageReminder, USER_LANGUAGE_LINE } from "./agent/openbot-personality";
import {
  PLAN_APPROVE,
  PLAN_MODE_OFF,
  PLAN_STOP,
  PLAN_STOPPED,
  PLAN_UNANSWERED,
  planApprovalQuestion,
} from "./agent/plan-approval";
import {
  type ClaudePlanState,
  foldClaudePlanCall,
  foldClaudePlanResult,
  newClaudePlanState,
  PLAN_UPDATED_METHOD,
  type PlanUpdateStep,
  startClaudePlanTurn,
  UNTRACKED_CLAUDE_PLAN,
} from "./agent/plan-updates";
import { MODEL_STARTED_METHOD } from "./agent/profile-generation";
import {
  isBalanceDiagnostic,
  isMcpSignInDiagnostic,
  isPlanLimitDiagnostic,
  isSpentBalanceDiagnostic,
  isUsageLimitDiagnostic,
} from "./agent/provider-diagnostics";
import { unlistedClaudeOpus } from "./agent/provider-models";
import { ROUTINE_NO_UPDATE_TOOL } from "./agent/routine-quiet-runs";
import { SPOKEN_TEXT_METHOD } from "./agent/spoken-replies";
import {
  claudeTaskSubagentId,
  endSubagentTurn,
  endsEarlierRun,
  foldClaudeSubagentCall,
  foldClaudeSubagentMessage,
  foldClaudeSubagentResult,
  foldClaudeTaskMessage,
  newSubagentState,
  SUBAGENTS_UPDATED_METHOD,
  type SubagentChange,
  type SubagentState,
  stopSubagents,
  subagentFor,
} from "./agent/subagent-updates";
import { holdsPicture, toolActivity, toolProgressText } from "./agent/thread-items";
import {
  claudeBridgedToolName,
  DIRECT_BROWSER_TOOL_DEFINITIONS,
  type DirectToolCapabilities,
  resolveDeferredTool,
  visibleToolDefinitions,
} from "./agent/tool-catalog";
import { TurnContext } from "./agent/turn-context";
import { USAGE_LIMIT_METHOD } from "./agent/usage-limit-gate";
import { latestInstructionsFile } from "./agent/workspace-instructions";
import {
  type AgentProvider,
  type AppliedCompaction,
  type BackgroundMoveCause,
  CLAUDE_CONTEXT_COMPACTION,
  type CompactionPreparation,
  MissingClaudeSessionError,
  ProviderModelLimitedError,
  ProviderSavedSessionOpenTimedOutError,
  ProviderStoppedError,
  ProviderTurnActiveError,
  type QuietBackgroundRelease,
  RequestTimeoutError,
  reportsMissingClaudeSession,
  type UnfinishedBackgroundWork,
} from "./agent-client";
import { agentScopeLowMemoryStopText, withLowMemoryExit } from "./agent-process-scope";
import { writeFileAtomically } from "./atomic-json-file";
import { OPENBOT_BROWSER_NAMESPACE } from "./browser-tools";
import { CHANNEL_TOOL_DEFINITIONS } from "./channel-tools";
import { claudeContextCategories } from "./claude-context-categories";
import {
  CLAUDE_NO_RESPONSE_TEXT,
  type ClaudeHistoryOptions,
  claudeHistoryReader,
  claudeSubagentLaunch,
  claudeTaskTurnId,
  claudeTranscriptFile,
  claudeTranscriptParent,
  claudeWakeTurnId,
  isClaudeErrorReply,
  isClaudeNoResponsePlaceholder,
} from "./claude-history";
import { claudeSkillsLostAtCompaction, lostSkillsNote } from "./claude-lost-skills";
import { claudeHasMcpServerRules, claudeLoopbackBypass } from "./claude-mcp-tools";
import { claudePermissionRuleHook } from "./claude-permission-rule";
import {
  appendClaudeCompaction,
  CLAUDE_COMPACTION_TITLE,
  type ClaudeCompactedCopy,
  claudeCompactionCutPoint,
  claudeCopyEntries,
  claudePreparedCompactionTail,
  isUnusedClaudeCompaction,
  readClaudeCompactedCopy,
  readClaudeTranscript,
  sameClaudeCopy,
  writeClaudeCopy,
} from "./claude-prepared-compaction";
import { isClaudeProgressNote } from "./claude-progress-note";
import {
  isShowMessageCall,
  SHOW_MESSAGE_TOOL,
  SHOW_MESSAGE_TOOL_DEFINITION,
  showMessageResult,
  shownMessageText,
} from "./claude-show-message";
import {
  type ClaudeConfigFolderProblem,
  claudeRemembersSignIn,
  findClaudeConfigFolderProblem,
  readClaudeSavedKeySignIn,
  readClaudeStoredSignIn,
} from "./claude-stored-sign-in";
import { ClaudeTaskNoticeFilter, withoutClaudeTaskNotices } from "./claude-task-notice";
import { claudeTeammateSendHook, type OpenBotAgentNames } from "./claude-teammate-send";
import { openClaudeUsageLog } from "./claude-usage-log";
import {
  CLAUDE_WORKSPACE_MANAGED_SETTINGS,
  claudeExcludedWriteMessage,
  claudeHomeSkillPlugin,
  claudeSandboxBlockedConnection,
  claudeWorkspaceHooks,
  claudeWorkspaceSandbox,
  claudeWorkspaceSkillPlugin,
  claudeWriteInExcluded,
  claudeWriteOutsideRoots,
} from "./claude-workspace-sandbox";
import {
  type AgentCliInfo,
  claudeCommandEnvironment,
  claudeLeavesOutRefusedTools,
  claudeRestoresUsageTotals,
  claudeTakesNullToolFields,
  claudeTakesPromptSnapshotFlag,
  cliLaunchPath,
  cliPathEnvironment,
  cliSpawnTarget,
} from "./cli";
import { claudeUpdateText, LOST_BACKGROUND_WORK_TAG } from "./conversation-snapshots";
import { runCauseEffect } from "./effect-boundary";
import { encodedAfterProvider, listedModelValue } from "./encoded-model-id";
import { skillFolderNames } from "./home-skills";
import { IdleThreadPool } from "./idle-thread-pool";
import { rememberedServerKey } from "./mcp-http-lists";
import { MCP_STDIO_PROBE_TIMEOUT_MS, mcpServerAnswer } from "./mcp-probe";
import {
  type ClaudeMcpServer,
  claudeMcpServers,
  type McpDropReporter,
  type McpEndpointSource,
  type McpServerSource,
  type McpToolFilter,
  type McpToolRuntimeSource,
  mcpSessionChat,
  providerMcpServerName,
  type ResolvedMcpServer,
  type SessionMcpScope,
  sessionMcpScope,
  sessionMcpServers,
  usableMcpServers,
  withSavedCommandNames,
} from "./mcp-provider-shapes";
import { type StdioMcpRelay, startStdioMcpRelay } from "./mcp-stdio-relay";
import { McpToolCheck } from "./mcp-tool-check";
import { type McpHttpRelayOptions, startMcpToolFilterRelay } from "./mcp-tool-filter-relay";
import { MAX_RUNS, untakenRunId } from "./message-run-ids";
import { isQuietLine } from "./messaging/messaging-prompt";
import { PendingServerRequests } from "./pending-server-requests";
import type { ProcessLaunch } from "./process-launch";
import { launchedProcessOutput } from "./process-launch-output";
import { type ProcessLimitStartError, processLimitStart } from "./process-limit-start";
import {
  type AccountRateLimitGroupResult,
  type AccountRateLimitsReadResult,
  type AccountRateLimitWindowResult,
  type AccountReadResult,
  type AppServerNotification,
  type AppServerRequest,
  bindingWindow,
  CLAUDE_API_KEY_ACCOUNT_TYPE,
  CLAUDE_CLI_API_KEY_ACCOUNT_TYPE,
  type CredentialRefusal,
  calledToolName,
  type DynamicToolCallParams,
  decodeRequestedTurnId,
  getArray,
  getRecord,
  getString,
  isRecord,
  type RequestId,
  type ResponseDecoder,
  type RpcError,
  type TurnResponse,
} from "./protocol";
import {
  type ProviderClientOperationError,
  providerCall,
  providerFailure,
  providerResult,
  providerSync,
  requiredString,
  toProviderClientOperationError,
} from "./provider-client-effects";
import type { ReadProviderHistory } from "./provider-history";
import { endProcessGroupOnExit, PROVIDER_PROCESS_GROUP, withParentDeathSignal } from "./provider-process-group";
import { isCompactCommand, slashCommandName } from "./slash-command";
import { startInOwnTurn } from "./start-gate";
import { TURN_SILENCE_NOTICE_MS, type TurnSilence, turnSilenceSince } from "./turn-silence";

const execFileAsync = promisify(execFile);
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const CLAUDE_THINKING_UPDATE_MODELS = /claude-(?:(?:fable|mythos)-5|(?:opus|sonnet)-5-[56])(?!\d)/u;
const CLAUDE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type ClaudeEffort = (typeof CLAUDE_EFFORTS)[number];
const CLAUDE_SUBAGENT_DISALLOWED = ["Agent", "Task"];
const CLAUDE_READ_ONLY_DISALLOWED = ["Write", "Edit", "MultiEdit", "NotebookEdit", "Bash", "PowerShell"];
const CLAUDE_READ_ONLY_TOOLS = new Set(CLAUDE_READ_ONLY_DISALLOWED);

const CLAUDE_NATIVE_SCHEDULING = [
  "CronCreate",
  "CronDelete",
  "CronList",
  "ScheduleWakeup",
  "RemoteTrigger",
  "Skill(schedule)",
  "Skill(loop)",
];
const CLAUDE_DUPLICATE_TOOLS = ["ListAgents", "Workflow", "Skill(workflow-authoring)"];
export const CLAUDE_HOST_TOOLS = [
  "ReportFindings",
  "DesignSync",
  "PushNotification",
  "Agent(statusline-setup)",
  "Agent(claude-code-guide)",
  "Agent(claude)",
];

export const CLAUDE_UNFIT_SKILLS = [
  "deep-research",
  "design",
  "design-sync",
  "doctor",
  "fewer-permission-prompts",
  "keybindings-help",
  "loop",
  "plugin-authoring",
  "schedule",
  "send-to-project",
  "update-config",
  "workflow-authoring",
];
const CLAUDE_NAME_ONLY_SKILLS = ["batch", "dataviz", "init", "run", "run-skill-generator"];
const claudeFlagSettings = Effect.fn("claudeFlagSettings")(function* (
  userSettings: DynamicRecord,
  configDirectory: string,
  cwd: string,
  sources: NonNullable<Options["settingSources"]>,
  processEnvironment: NodeJS.ProcessEnv,
  excludedInstructionFiles: readonly string[],
  usesToolFilter: boolean,
) {
  const projectFiles = [
    ...(sources.includes("project") ? [join(cwd, ".claude", "settings.json")] : []),
    ...(sources.includes("local") ? [join(cwd, ".claude", "settings.local.json")] : []),
  ];
  const projectSettings = yield* Effect.forEach(projectFiles, readClaudeSettingsFile);
  const ownSettings = [...(sources.includes("user") ? [userSettings] : []), ...projectSettings];
  const envFiles = sources.includes("user") ? [userSettings, ...projectSettings] : [...projectSettings, userSettings];
  const environmentValue = (name: string) =>
    envFiles
      .map((file) => (isDynamicRecord(file.env) ? file.env[name] : undefined))
      .filter(isString)
      .at(-1) ?? processEnvironment[name];
  const firstPartyApi = CLAUDE_OTHER_API_VARIABLES.every((name) => !environmentValue(name));
  const customApiHost = customClaudeApiHost(environmentValue("ANTHROPIC_BASE_URL"));
  const sharedApiHost = customClaudeApiHost(
    projectSettings.map(settingsBaseUrl).filter(isString).at(-1) ?? processEnvironment.ANTHROPIC_BASE_URL,
  );
  const ownSkills = new Set([
    ...(sources.includes("user") ? yield* skillFolderNames(join(configDirectory, "skills")) : []),
    ...(sources.includes("project") ? yield* skillFolderNames(join(cwd, ".claude", "skills")) : []),
  ]);
  const ownOverride = (skill: string) =>
    ownSettings.some((file) => isDynamicRecord(file.skillOverrides) && Object.hasOwn(file.skillOverrides, skill));
  const overrides: Array<[string, "off" | "name-only"]> = [
    ...CLAUDE_UNFIT_SKILLS.map((skill): [string, "off"] => [skill, "off"]),
    ...CLAUDE_NAME_ONLY_SKILLS.map((skill): [string, "name-only"] => [skill, "name-only"]),
  ];
  const ownAttribution = ownSettings.some((file) => "attribution" in file || "includeCoAuthoredBy" in file);
  const memoryExcludes = sources.includes("project")
    ? [
        ...(sources.includes("user") ? [] : claudeHomeMemoryFiles()),
        ...(yield* claudeWorkspaceInstructionExcludes(cwd, excludedInstructionFiles)),
      ]
    : [];
  const env = {
    ...(firstPartyApi && shouldEnableClaudeToolSearch(environmentValue("ENABLE_TOOL_SEARCH"))
      ? { ENABLE_TOOL_SEARCH: "true" }
      : {}),
    ...(usesToolFilter ? claudeLoopbackBypass(environmentValue) : {}),
  };
  const settings: Settings = {
    ...(ownAttribution ? {} : { attribution: { commit: "", pr: "" } }),
    disableRemoteControl: true,
    switchModelsOnFlag: false,
    skillOverrides: Object.fromEntries(overrides.filter(([skill]) => !ownSkills.has(skill) && !ownOverride(skill))),
    ...(Object.keys(env).length > 0 ? { env } : {}),
    ...(memoryExcludes.length > 0 ? { claudeMdExcludes: memoryExcludes } : {}),
  };
  const ownThinkingSummaries = ownSettings
    .map((file) => file.showThinkingSummaries)
    .filter((value) => typeof value === "boolean")
    .at(-1);
  return {
    settings,
    firstPartyApi,
    customApiHost,
    accountSetsApiHost: customApiHost !== sharedApiHost,
    showsReasoning: ownThinkingSummaries ?? firstPartyApi,
  };
});

function settingsBaseUrl(settings: DynamicRecord): string | undefined {
  return isDynamicRecord(settings.env) && isString(settings.env.ANTHROPIC_BASE_URL)
    ? settings.env.ANTHROPIC_BASE_URL
    : undefined;
}

const CLAUDE_GATEWAY_LIST_MS = 3_000;
const CLAUDE_GATEWAY_LIST_MAX_MS = 60_000;
const CLAUDE_GATEWAY_LIST_SAVE_MS = 500;
const CLAUDE_LATE_LIST_KEEP_MS = 60_000;
export const CLAUDE_MODELS_LISTED = "openbot/claudeModels/listed";

function claudeGatewayListWaitMs(environment: DynamicRecord): number {
  const value = (name: string) => String(environment[name] ?? "").trim();
  const discovery = value("CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY").toLowerCase();
  if (["", "0", "false", "no", "off"].includes(discovery)) return 0;
  if (customClaudeApiHost(value("ANTHROPIC_BASE_URL")) === null) return 0;
  const limit = Number(value("CLAUDE_CODE_GATEWAY_MODEL_DISCOVERY_TIMEOUT_MS"));
  return Math.min(limit > 0 ? limit : CLAUDE_GATEWAY_LIST_MS, CLAUDE_GATEWAY_LIST_MAX_MS) + CLAUDE_GATEWAY_LIST_SAVE_MS;
}

function customClaudeApiHost(baseUrl: string | undefined): string | null {
  const host = URL.parse(baseUrl?.trim() ?? "")?.hostname;
  return host && host !== "api.anthropic.com" ? host : null;
}

function claudeHomeMemoryFiles(): string[] {
  const userFolder = join(homedir(), ".claude");
  return [join(userFolder, "CLAUDE.md"), join(userFolder, "rules", "**")];
}

const CLAUDE_EXCLUDE_PATTERN_CHARACTERS = /[*?[\]{}()!]/g;

const claudeWorkspaceInstructionExcludes = Effect.fn("claudeWorkspaceInstructionExcludes")(function* (
  cwd: string,
  fileNames: readonly string[],
) {
  const realFolders = yield* Effect.forEach([realpath, promisify(realpathByLinks)], (resolveFolder) =>
    Effect.tryPromise(() => resolveFolder(cwd)).pipe(Effect.orElseSucceed(() => cwd)),
  );
  return [...new Set([cwd, ...realFolders])].flatMap((folder) =>
    fileNames.map((fileName) => join(folder, fileName).replace(CLAUDE_EXCLUDE_PATTERN_CHARACTERS, "?")),
  );
});

const CLAUDE_EFFORT_VARIABLE = "CLAUDE_CODE_EFFORT_LEVEL";

const CLAUDE_OTHER_API_VARIABLES = [
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_GATEWAY",
  "CLAUDE_CODE_USE_ANTHROPIC_AWS",
  "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
  "CLAUDE_CODE_USE_MANTLE",
];

function shouldEnableClaudeToolSearch(value: string | undefined): boolean {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" || isClaudeAutoToolSearch(trimmed);
}

function isClaudeAutoToolSearch(value: string | undefined): boolean {
  if (value === "auto") return true;
  if (!value?.startsWith("auto:")) return false;
  const percent = Number.parseInt(value.slice("auto:".length), 10);
  return Number.isNaN(percent) || (percent > 0 && percent < 100);
}

const TOOL_DESCRIPTION_LIMIT = 120;
const LABELLED_TOOLS: ReadonlySet<string> = new Set(["Bash", "Task", "Agent"]);

const CLAUDE_TERMINAL_CHANNEL_TOOLS: readonly string[] = [
  "mcp__openbot__channel_result",
  "mcp__openbot__channel_reply",
];
const REACTION_TOOL = "react_to_user_message";
const CLAUDE_REACTION_TOOL = `mcp__openbot__${REACTION_TOOL}`;
const CLAUDE_TERMINAL_TOOLS: readonly string[] = [`mcp__openbot__${ROUTINE_NO_UPDATE_TOOL}`, CLAUDE_REACTION_TOOL];

function claudeTerminalTools(channelTools: boolean): readonly string[] {
  return channelTools ? [...CLAUDE_TERMINAL_TOOLS, ...CLAUDE_TERMINAL_CHANNEL_TOOLS] : CLAUDE_TERMINAL_TOOLS;
}

function terminalToolRefusal(namespace: string, name: string, content: CallToolResult["content"]): boolean {
  if (namespace !== "openbot" || !claudeTerminalTools(true).includes(`mcp__openbot__${name}`)) return false;
  const [first] = content;
  if (first?.type !== "text") return false;
  try {
    const value = JSON.parse(first.text);
    if (!isRecord(value)) return false;
    return name === ROUTINE_NO_UPDATE_TOOL
      ? value.status !== "quiet"
      : value.accepted === false && value.endTurn !== true;
  } catch {
    return false;
  }
}

function bridgedTerminalChannelTool(direct: string): CallToolResult {
  return {
    content: [{ type: "text", text: `Call ${direct} directly with the same arguments, not through tool_call.` }],
    isError: true,
  };
}
function withClaudeClientLabels(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...environment,
    CLAUDE_AGENT_SDK_CLIENT_APP: "openbot/0.1.0",
    CLAUDE_CODE_ARTIFACT: "0",
    CLAUDE_CODE_ENTRYPOINT: environment.ANTHROPIC_API_KEY ? "sdk-ts" : "openbot",
    CLAUDE_CODE_SILENT_TURN_REMINDER: "0",
    CLAUDE_CODE_TODO_REMINDER_MODE: "off",
  };
}
const CLAUDE_MCP_USER_AGENT = "claude-code-mcp-client";
const CLAUDE_SESSION_TITLE = "OpenBot";

interface ClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string];
}

interface ThreadConfig extends SessionMcpScope {
  cwd: string;
  model?: string | undefined;
  effort?: string | undefined;
  developerInstructions: string;
  additionalDirectories: string[];
  persistSession: boolean;
  shortPromptCache: boolean;
  promptCache: boolean;
  profileGeneration: boolean;
  outputSchema: DynamicRecord | null;
  streamAnswer: boolean;
  channelTools: boolean;
  directTools: DirectToolCapabilities;
  delegatedSubagent: boolean;
  readOnly: boolean;
  workspaceOnly: boolean;
  excludedFolders: string[];
  writeAreas: string[];
  excludedInstructionFiles: string[];
  claudeSettingsFolder: string | null;
}

interface ActiveTurn {
  id: string;
  itemId: string;
  reasoningItemId: string;
  text: string;
  seenText: string;
  publishedText: string;
  lastNarration: { id: string; text: string } | null;
  narrationCount: number;
  speaks: boolean;
  spokenNotices: ClaudeTaskNoticeFilter;
  thinkingBoundary: boolean;
  continuesCutReply: boolean;
  origins: readonly string[];
  modelStep: "idle" | "working" | "reply";
  writesFileChange: boolean;
  writesToolInput: boolean;
  heldSteers: SDKUserMessage[];
  steersUnreadAtText: Set<string>;
  followUpSteers: Set<string>;
  stopHookBlocked: boolean;
  reacted: boolean;
  endsQuiet: boolean;
  stepNeedsAnswer: boolean;
  askedForAnswer: boolean;
  replyEnded: boolean;
  joinedReply: string | null;
  thinking: string;
  thinkingStarted: boolean;
  thinkingBlocks: Map<string, string>;
  thinkingTail: string | null;
  heldUpdate: { key: string; text: string; isNote: boolean } | null;
  updateBlocks: Set<string>;
  thinkingSnapshotCounts: Map<string, number>;
  thinkingSnapshots: Set<string>;
  assistantMessages: Map<string, string>;
  requestUsage: Map<string, { model: string; usage: unknown }>;
  modelAnswered: boolean;
  toolCalls: Map<
    string,
    {
      name: string;
      input: Record<string, string>;
      bash?: "moveOnStart" | "foreground" | "background";
    }
  >;
  usageLimit: { resetsAt: number | null; text: string | null; creditsRefused?: true } | null;
  ranTools: boolean;
  authenticationFailed: boolean;
  accessDenied: boolean;
  balanceSpent: boolean;
  billingFailed: boolean;
  modelNotFound: boolean;
  retrying: boolean;
  retryStartedAt: number;
  retryAttempts: number;
  scheduledRoutine: boolean;
  connectionRetry: { since: number; latest: number } | null;
  sandboxBlockedWarned: boolean;
  sandboxConnectionWarned: boolean;
  unprompted: boolean;
  endedTasks: readonly ClaudeBackgroundTask[];
  prompt: { requestedId: string | null; message: SDKUserMessage; retries: number } | null;
  messageIds: Set<string>;
  untakenSteerIds: Set<string>;
  stoppedSteers: string[];
  hostToolCalls: Set<AbortController>;
  promptStarted: boolean;
  lastActivityAt: number;
  stalled: "silent" | "connection" | "unopened" | null;
  hostCallsStoppedAt: number | null;
  hostRequests: number;
  personRequests: number;
  stopRequested: boolean;
  refused: boolean;
  refusedPrompt: string | null;
  workRemovedBefore: boolean;
  clearedConversation: boolean;
}

interface ClaudeTurnEndUsage {
  contextRequest: number;
  tokens: number;
  growth: number;
  threshold: number | null;
  compactWindow: number | null;
}

interface ClaudePreparedCompaction {
  sourceId: string;
  model: string | undefined;
  effort: string | undefined;
  sourceTokens: number;
  limitTokens: number;
  cut: string | null;
  cutOffset: number;
  copyId: string | null;
  copyFile: string | null;
  copyTokens: number;
  copy: ClaudeCompactedCopy | null;
  ready: boolean;
  readonly loggedReasons: Set<string>;
  fiber: Fiber.Fiber<CompactionPreparation, ProviderClientOperationError> | null;
}

const ClaudeTurnDrop = Schema.Struct({ resumeSessionAt: Schema.String, resumeDropsTurn: Schema.String });
type ClaudeTurnDrop = typeof ClaudeTurnDrop.Type;
const decodeTurnDrop = Schema.decodeUnknownOption(Schema.fromJsonString(ClaudeTurnDrop));

interface LostThreadWork {
  runtime: ThreadRuntime;
  work: LostBackgroundWork;
  joinsNextTurn?: true;
}

interface ThreadRuntime {
  id: string;
  firstPartyApi: boolean;
  customApiHost: string | null;
  showsReasoning: boolean;
  apiKey: string | undefined;
  accountSetsApiHost: boolean;
  usageCounterId: string;
  usageCost: number;
  resumedUsage: boolean;
  restartedModels: Set<string> | null;
  contextRequest: number;
  liveContext: { messageId: string; usedTokens: number } | null;
  compacting: boolean;
  config: ThreadConfig;
  modelSdkValues: ReadonlyMap<string, string>;
  queryOptions: Options;
  appliedEffort: string | undefined;
  appliedFastMode: boolean | undefined;
  appliedPromptSuggestions: boolean | undefined;
  appliedCompactWindow: number | null;
  flagEnvironment: Readonly<Record<string, string>>;
  fastModeDisabledReason: string | null;
  input: AsyncMessageQueue;
  query: ClaudeQuery;
  cancelsQueuedOnStop: boolean;
  activeTurn: ActiveTurn | null;
  consume: Fiber.Fiber<void, ProviderClientOperationError> | null;
  idleRelease: ReturnType<typeof setTimeout> | null;
  idleSince: number;
  plan: ClaudePlanState;
  subagents: SubagentState;
  backgroundTasks: number;
  backgroundRoster: ClaudeBackgroundTask[];
  unreportedTasks: ClaudeBackgroundTask[];
  userStoppedTasks: Set<string>;
  awaitsResultTurn: boolean;
  taskTurns: Map<string, string | typeof SUBAGENT_OWNED_TASK>;
  endedTaskTurns: (string | null)[];
  endedTaskReports: { origin: string; text: string }[];
  subagentLimit: { resetsAt: number | null; text: string; creditsRefused?: true } | null;
  lastOutputAt: number;
  answered: boolean;
  startHooks: Set<string>;
  promptIds: Set<string>;
  nextTurnId: string | null;
  unreadSteers: Map<string, { deliveryId: string; turnId: string; queued?: boolean; startedAfterTurn?: true }>;
  steers: Semaphore.Semaphore;
  modelChanges: Semaphore.Semaphore;
  nextModel: { model: string; effort: string } | null;
  modelUnconfirmed: boolean;
  streamMessage: {
    id: string | null;
    sendsUpdates: boolean;
    thinkingBlocks: Map<number, string>;
    answerNotices: ClaudeTaskNoticeFilter;
  };
  mcpConfigFile: ClaudeQueryFile | null;
  settingsFile: ClaudeQueryFile | null;
  closeMcpRelays: Effect.Effect<void>;
  stderr: ClaudeStderrTail;
  refusedTurn: { turnId: string; promptUuid: string; hadWork: boolean } | null;
  lastCompletedTurnId: string | null;
  verifyingDrop: boolean;
  mcpRecovery: ClaudeMcpRecovery | null;
  skillsLeftOut: boolean;
  starting: Deferred.Deferred<void> | null;
}

type ClaudeMcpWaits = Map<string, { at: number; delay: number }>;

interface ClaudeMcpRecovery {
  servers: ReadonlySet<string>;
  direct: ReadonlyMap<string, McpServerConfig>;
  remote: ReadonlyMap<string, ResolvedMcpServer>;
  retries: ClaudeMcpWaits;
  checks: ClaudeMcpWaits;
  notWorking: Set<string>;
  reconnecting: Set<string>;
  relays: readonly ClaudeMcpRelay[];
  running: boolean;
  primed: boolean;
  watchesPending: boolean;
}

const CLAUDE_FAST_SERVICE_TIER = "fast";

const CLAUDE_HOOK_CONTEXT_PART_CHARACTERS = 9_000;

const CLAUDE_HOOK_CONTEXT_SHORTEST_CUT = 6_750;

const COMPACTION_CONTEXT_LONGEST_TEXT = Math.ceil(INPUT_LIMITS.agentInstructionsFile * 1.2) + 2_000;

const COMPACTION_CONTEXT_HOOKS = Math.ceil(COMPACTION_CONTEXT_LONGEST_TEXT / CLAUDE_HOOK_CONTEXT_SHORTEST_CUT);

function claudeHookContextParts(text: string): string[] {
  if (text.length <= CLAUDE_HOOK_CONTEXT_PART_CHARACTERS) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > CLAUDE_HOOK_CONTEXT_PART_CHARACTERS && parts.length < COMPACTION_CONTEXT_HOOKS - 1) {
    const end = claudeHookPartEnd(rest);
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  parts.push(rest);
  return parts.map(
    (part, index) => `[Part ${index + 1} of ${parts.length}. Read the parts in order as one text.]\n${part}`,
  );
}

function claudeHookPartEnd(text: string): number {
  for (const separator of ["\n", " "]) {
    const cut = text.lastIndexOf(separator, CLAUDE_HOOK_CONTEXT_PART_CHARACTERS - 1) + 1;
    if (cut >= CLAUDE_HOOK_CONTEXT_SHORTEST_CUT) return cut;
  }
  const end = CLAUDE_HOOK_CONTEXT_PART_CHARACTERS;
  const lastCode = text.charCodeAt(end - 1);
  return lastCode >= 0xd800 && lastCode <= 0xdbff ? end - 1 : end;
}

const AUTH_STATUS_TIMEOUT_MS = 20_000;

const CLAUDE_THREAD_IDLE_RELEASE_MS = 15 * 60_000;

const CLAUDE_ONE_HOUR_CACHE_TTL_MS = 60 * 60_000;

const CLAUDE_ONE_HOUR_CACHE_IDLE_RELEASE_MS = 55 * 60_000;

const CLAUDE_IDLE_THREAD_LIMIT = 4;

const CLAUDE_BACKGROUND_QUIET_RELEASE_MS = 30 * 60_000;

const CLAUDE_STOP_CONFIRM_MS = 10_000;

const CLAUDE_STEER_CANCEL_MS = 2_000;

const CLAUDE_MCP_START_WAIT_MS = 30_000;

const CLAUDE_MCP_FIRST_MESSAGE_WAIT_MS = 10_000;

const CLAUDE_MCP_PENDING_POLL_MS = 5_000;

const CLAUDE_MCP_STATUS_TIMEOUT_MS = 2_000;

const CLAUDE_STEER_BACKGROUND_WAIT_MS = 5_000;
const CLAUDE_BACKGROUND_STOP_WAIT_MS = 5_000;
const CLAUDE_BACKGROUND_STOP_POLL_MS = 100;

const CLAUDE_MCP_STATUS_POLL_MS = 500;

const CLAUDE_MCP_RECONNECT_TIMEOUT_MS = 10_000;

const CLAUDE_MCP_FIRST_RECONNECT_DELAY_MS = 1_000;

const CLAUDE_MCP_LAST_RECONNECT_DELAY_MS = 4_000;

const CLAUDE_COMPACT_COMMAND = "/compact";
const CLAUDE_COMMAND_LIST_TIMEOUT_MS = 5_000;
const CLAUDE_MODEL_CHANGE_TIMEOUT_MS = 10_000;

const CLAUDE_COPY_COMPACTION_TIMEOUT = "20 minutes";

const CLAUDE_COPY_EXIT_WAIT = "10 seconds";

const NO_SAFE_CUT: CompactionPreparation = {
  status: "failed",
  reason: "The Claude transcript has no safe point to copy up to.",
};

const CLAUDE_CACHE_TTL_MS = { short: 5 * 60_000, long: 60 * 60_000 } as const;

const CLAUDE_TURN_STALL_MS = 15 * 60_000;

const CLAUDE_ROUTINE_CONNECTION_RETRY_MS = 10 * 60_000;

const CLAUDE_TOOL_STALL_MS = 60 * 60_000;

const CLAUDE_STALL_CHECK_MS = 60_000;

const STREAM_EVENTS_WITHOUT_PROGRESS: ReadonlySet<string> = new Set(["ping", "message_start", "message_stop"]);

const CLAUDE_START_SILENCE_CHECKS = 10;

const CLAUDE_STOPPED_HOST_CALL_GRACE_MS = 2 * 60_000;

const CLAUDE_STALLED_TEXTS = {
  silent: "error.agent.turnStalled",
  connection: "error.provider.serviceUnreachableTryAgain",
  unopened: "error.provider.acpSessionOpenTimedOut",
} as const;

const STALLED_HOST_CALL = "stalled-host-call";

const CLAUDE_MCP_CALL_LIMIT_MS = { min: 1_000, max: 2_147_483_647 } as const;

const CLAUDE_MCP_CALL_MARGIN_MS = 15_000;

const STALLED_HOST_CALL_RESULT: CallToolResult = {
  content: [
    {
      type: "text",
      text: `OpenBot stopped this tool call because it sent no answer for ${CLAUDE_TOOL_STALL_MS / 60_000} minutes. Its action can be incomplete. Check the result before you call the tool again.`,
    },
  ],
  isError: true,
};

const CLAUDE_TURN_DROP_TIMEOUT = "10 seconds";

const CLAUDE_TURN_DROP_YIELDS = 100;

const CLAUDE_MCP_RECOVERY_WAIT = "2 seconds";

const CLAUDE_MCP_RECOVERY_DEADLINE = "30 seconds";

const CLAUDE_MCP_SILENT_CHECK_MS = 20_000;

const CLAUDE_MCP_LOST_RECONNECT_DEADLINE = "90 seconds";

const CLAUDE_MCP_LOST_CALL = /^(?:MCP tool call for '.+' timed out connecting|MCP server ".+" is not connected)/u;

const CLAUDE_MCP_RETRY_MS = { first: 60_000, max: 30 * 60_000 } as const;

const CLAUDE_MCP_CHECK_MS = { first: 10_000, max: 60_000 } as const;

const TAKEN_PROMPT_LIMIT = 1_000;

const SKIPPED_PROMPT_RETRIES = MAX_RUNS + 1;

const CLAUDE_STOP_HOOK_FEEDBACK = "Stop hook feedback:\n";

const SUBAGENT_OWNED_TASK = Symbol("subagent-owned task");

interface ClaudeBackgroundTask {
  id: string;
  type: string;
  description: string;
}

interface LostBackgroundWork {
  tasks: ClaudeBackgroundTask[];
  origins: (string | null)[];
}

const LOST_TASK_LABEL_LENGTH = 160;
const STOPPED_WORK_LINES = 20;

function finalReplyText({ text, joinedReply }: Pick<ActiveTurn, "text" | "joinedReply">): string {
  return joinedReply !== null && isQuietLine(withoutClaudeTaskNotices(text.slice(joinedReply.length)))
    ? joinedReply
    : text;
}

function shownReplyText({ config }: Pick<ThreadRuntime, "config">, text: string): string {
  return config.outputSchema ? text : withoutClaudeTaskNotices(text);
}

function claudeBackgroundTask(task: unknown): ClaudeBackgroundTask[] {
  if (!isRecord(task) || !isString(task.task_id)) return [];
  const description = isString(task.description) ? task.description.replaceAll(/\s+/g, " ").trim() : "";
  return [
    {
      id: task.task_id,
      type: isString(task.task_type) ? task.task_type : "",
      description: Array.from(description).slice(0, LOST_TASK_LABEL_LENGTH).join(""),
    },
  ];
}

function compactWindowEnvironment(tokens: number): Record<string, string> {
  return { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(tokens) };
}

function compactsAtLeastAsEarly(current: number | null, measured: number | null): boolean {
  return current === measured || (current !== null && measured !== null && current < measured);
}

function claudeReleasePolicy(runtime: ThreadRuntime): "keep" | "idle" | "quiet-background" {
  if (!runtime.config.persistSession) return "keep";
  return runtime.backgroundTasks === 0 ? "idle" : "quiet-background";
}

function lostBackgroundWork(runtime: ThreadRuntime): LostBackgroundWork | null {
  const { config } = runtime;
  if (runtime.activeTurn || !config.persistSession || config.profileGeneration) return null;
  const tasks = [
    ...runtime.backgroundRoster,
    ...runtime.unreportedTasks.filter((task) => !runtime.backgroundRoster.some(({ id }) => id === task.id)),
  ].filter(({ id }) => !runtime.userStoppedTasks.has(id));
  if (tasks.length === 0) return null;
  const origins = [
    ...runtime.endedTaskTurns,
    ...tasks.flatMap((task) => {
      const origin = runtime.taskTurns.get(task.id);
      return isString(origin) ? [origin] : [];
    }),
  ];
  return { tasks, origins };
}

function backgroundWorkOfCutOwnTurn({
  activeTurn: turn,
  config,
  backgroundRoster,
  userStoppedTasks,
}: ThreadRuntime): ClaudeBackgroundTask[] {
  if (!turn?.unprompted || turn.stopRequested || !config.persistSession || config.profileGeneration) return [];
  const ended = turn.endedTasks.filter((task) => !backgroundRoster.some(({ id }) => id === task.id));
  return [...ended, ...backgroundRoster].filter(({ id }) => !userStoppedTasks.has(id));
}

function lostBackgroundTaskLine(task: ClaudeBackgroundTask, resumable = true): string {
  const label = task.description || task.id;
  if (task.type === "local_agent")
    return `- Subagent "${label}"${resumable ? `: resume it with SendMessage to '${task.id}'.` : "."}`;
  if (task.type === "local_bash") return `- Background command "${label}" (task ${task.id}).`;
  return `- Background task "${label}" (task ${task.id}).`;
}

const BACKGROUND_STOP_CAUSES = {
  exit: "Your Claude Code process exited unexpectedly while this chat was idle.",
  lowMemory:
    "OpenBot closed your Claude Code process while this chat was idle, because this computer was low on memory.",
  toolsChanged:
    "OpenBot closed your Claude Code process while this chat was idle, because the MCP servers or tools that you can use changed. A tool that this work used is possibly not available now: do not try to get around that.",
  clientStopped: "OpenBot stopped or restarted Claude Code while this chat was idle.",
  connectionLost: "OpenBot closed your Claude Code process, because it lost its connection to Claude.",
  accountLeftOut:
    "The user left the Claude account of this chat out of the account pool, so OpenBot closed your Claude Code process and this chat continues on another account.",
  agentMoved:
    "The agent moved to another provider or account, so OpenBot closed the earlier session of this chat and this chat continues in a new one.",
  openBotRestarted:
    "OpenBot restarted or was closed, for example for an update, and your Claude Code process stopped with it.",
} as const;

type BackgroundStopCause = keyof typeof BACKGROUND_STOP_CAUSES;

interface StoppedBackgroundWork {
  cause: BackgroundStopCause;
  tasks: ClaudeBackgroundTask[];
}

const untoldBackgroundStops = new Map<string, StoppedBackgroundWork[]>();

const UNTOLD_BACKGROUND_STOPS_LIMIT = 1_000;

function rememberBackgroundStop(
  threadId: string,
  cause: BackgroundStopCause,
  stopped: readonly ClaudeBackgroundTask[],
): void {
  const earlier = untoldBackgroundStops.get(threadId) ?? [];
  const known = new Set(earlier.flatMap(({ tasks }) => tasks.map(({ id }) => id)));
  const tasks = stopped.filter(({ id }) => !known.has(id));
  if (tasks.length === 0) return;
  untoldBackgroundStops.delete(threadId);
  untoldBackgroundStops.set(threadId, [...earlier, { cause, tasks }]);
  for (const oldest of untoldBackgroundStops.keys()) {
    if (untoldBackgroundStops.size <= UNTOLD_BACKGROUND_STOPS_LIMIT) return;
    untoldBackgroundStops.delete(oldest);
  }
}

function lostBackgroundWorkNote(tasks: readonly ClaudeBackgroundTask[], cause: BackgroundStopCause = "exit"): string {
  return stoppedWorkNote(
    tasks.map((task) => lostBackgroundTaskLine(task)),
    cause,
  );
}

function unfinishedBackgroundWork(runtime: ThreadRuntime, cause: BackgroundMoveCause): UnfinishedBackgroundWork[] {
  const lines = new Map<string | null, string[]>();
  const add = (origin: string | null, line: string) => lines.set(origin, [...(lines.get(origin) ?? []), line]);
  for (const { origin, text } of runtime.endedTaskReports) add(origin, `- ${text}`);
  const endedOrigin = runtime.endedTaskTurns.find(isString) ?? null;
  const wanted = (task: ClaudeBackgroundTask) => !runtime.userStoppedTasks.has(task.id);
  const unreported = runtime.unreportedTasks.filter(wanted);
  const ended = unreported.length > runtime.endedTaskReports.length ? unreported : [];
  for (const task of [...runtime.backgroundRoster.filter(wanted), ...ended]) {
    const owner = runtime.taskTurns.get(task.id) ?? endedOrigin;
    add(owner === SUBAGENT_OWNED_TASK ? null : owner, lostBackgroundTaskLine(task, cause === "openBotRestarted"));
  }
  return [...lines].map(([origin, work]) => ({ origin, note: stoppedWorkNote(work, cause) }));
}

function endedOnlyByUser({ unreportedTasks, userStoppedTasks }: ThreadRuntime): boolean {
  return unreportedTasks.length > 0 && unreportedTasks.every(({ id }) => userStoppedTasks.has(id));
}

function stoppedWorkNote(lines: readonly string[], cause: BackgroundStopCause): string {
  const more = lines.length - STOPPED_WORK_LINES;
  return [
    `<${LOST_BACKGROUND_WORK_TAG}>`,
    `OpenBot note, not a message from the user. ${BACKGROUND_STOP_CAUSES[cause]} This background work stopped, or it ended but its result did not reach you, and it does not report back on its own:`,
    ...lines.slice(0, STOPPED_WORK_LINES),
    ...(more > 0 ? [`- and ${more} more`] : []),
    "Tell the user in one short line what stopped. Then resume or restart only the work that the user's request still needs, and wait for its result. A step possibly finished before the stop: check its result before you do it again. This note does not approve a risky action.",
    USER_LANGUAGE_LINE,
    `</${LOST_BACKGROUND_WORK_TAG}>`,
  ].join("\n");
}

function backgroundTaskLanguage(channel: boolean): HookCallbackMatcher {
  const additionalContext = backgroundTaskLanguageReminder(channel);
  return {
    hooks: [
      async (input) =>
        input.hook_event_name === "UserPromptSubmit" &&
        !input.agent_id &&
        input.prompt.startsWith("<task-notification>")
          ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext } }
          : {},
    ],
  };
}

const MISSING_ANSWER_NOTE =
  "OpenBot note, not a message from the user. You reacted to the message and did other steps, but you wrote no answer after them. Write your answer to the user now. Do not mention this note.";

function missesAnswerAfterReaction(turn: ActiveTurn): boolean {
  return (
    turn.reacted &&
    turn.stepNeedsAnswer &&
    !turn.endsQuiet &&
    !turn.askedForAnswer &&
    !turn.stopRequested &&
    turn.usageLimit === null
  );
}

const RELOADED_SKILL_NOTE =
  'OpenBot note, not a message from the user. When the text of this skill starts with "(Reload of", it is a copy saved before the conversation was compacted, and the skill possibly changed since then. In that case, call the Skill tool for this skill one more time now, and follow the answer to that call, not the saved copy. Do not mention this note.';

function currentSkillAfterReload(): HookCallbackMatcher {
  return {
    matcher: "Skill",
    hooks: [
      async (input) =>
        input.hook_event_name === "PostToolUse"
          ? { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: RELOADED_SKILL_NOTE } }
          : {},
    ],
  };
}

const QUIET_CALL_NOTE =
  "OpenBot note, not a message from the user. OpenBot handled this call. Do not mention this note.";

function noteAfterQuietCall(channelTools: boolean): HookCallbackMatcher {
  return {
    matcher: claudeTerminalTools(channelTools).join("|"),
    hooks: [
      async (input) =>
        input.hook_event_name === "PostToolUse"
          ? { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: QUIET_CALL_NOTE } }
          : {},
    ],
  };
}

function lostSkillsAfterCompaction(): HookCallbackMatcher {
  const processStartedAt = Date.now();
  return {
    matcher: "compact",
    hooks: [
      async (input, _toolUseId, { signal }) => {
        if (input.hook_event_name !== "SessionStart" || input.source !== "compact" || input.agent_id) return {};
        try {
          const skills = await claudeSkillsLostAtCompaction(input.transcript_path, processStartedAt, signal);
          if (skills.length === 0) return {};
          return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: lostSkillsNote(skills) } };
        } catch (error) {
          queryLogger.warn("OpenBot could not read the skills that a Claude compaction removed.", {
            error: String(error),
          });
          return {};
        }
      },
    ],
  };
}

function endedBackgroundTaskReport(
  subagents: SubagentState,
  message: ClaudeStreamMessage,
  taskId: string,
): string | null {
  const subagent = subagentFor(subagents, claudeTaskSubagentId(subagents, { ...message, task_id: taskId }));
  if (subagent && !subagents.resumed.has(subagent.id)) return null;
  const status = isString(message.status) ? message.status : "ended";
  const summary = isString(message.summary) ? message.summary.trim() : "";
  const output = isString(message.output_file) ? ` Its output is saved in ${message.output_file}.` : "";
  return `Background task ${status}${summary ? `: ${summary}` : "."}${output}`;
}

function startedTaskOrigin(
  taskTurns: ReadonlyMap<string, string | typeof SUBAGENT_OWNED_TASK>,
  message: ClaudeStreamMessage,
  turn: ActiveTurn | null,
): string | typeof SUBAGENT_OWNED_TASK | undefined {
  if (message.owned_by_subagent === true) return SUBAGENT_OWNED_TASK;
  const parentOrigin = isString(message.parent_task_id) ? taskTurns.get(message.parent_task_id) : undefined;
  return parentOrigin ?? turn?.id;
}

interface ClaudeStreamMessage {
  type: string;
  capabilities?: unknown;
  parent_tool_use_id?: string | null;
  event?: unknown;
  message?: unknown;
  uuid?: string;
  session_id?: string;
  subtype?: string;
  result?: string;
  errors?: string[];
  terminal_reason?: string;
  modelUsage?: unknown;
  status?: unknown;
  permissionMode?: unknown;
  compact_result?: unknown;
  compact_metadata?: unknown;
  context_usage?: unknown;
  total_cost_usd?: number;
  tool_use_result?: unknown;
  structured_output?: unknown;
  is_error?: boolean;
  api_error_status?: number | null;
  error?: string;
  api_error?: string;
  api_error_params?: unknown;
  rate_limit_info?: unknown;
  tasks?: unknown;
  task_id?: unknown;
  is_backgrounded?: boolean;
  tool_use_id?: unknown;
  summary?: unknown;
  output_file?: unknown;
  parent_task_id?: unknown;
  owned_by_subagent?: unknown;
  run_id?: unknown;
  task_type?: unknown;
  command_uuid?: unknown;
  hook_id?: string;
  state?: unknown;
  user_message_uuid?: string;
  user_message_uuids?: unknown;
  origin?: unknown;
  num_turns?: unknown;
  resume_reason?: string;
  attempt?: unknown;
  max_retries?: unknown;
  retry_delay_ms?: unknown;
  error_status?: unknown;
  no_response?: unknown;
  fast_mode_disabled_reason?: unknown;
  mcp_servers?: unknown;
  refused_user_message_uuid?: unknown;
  trigger?: unknown;
  local_command?: unknown;
  suggestion?: unknown;
}

type ClaudeFlagSettingsPatch = {
  effortLevel?: ClaudeEffort | null;
  fastMode?: boolean;
  promptSuggestionEnabled?: false | null;
  env?: Record<string, string>;
};

interface ClaudeQuery extends AsyncIterable<ClaudeStreamMessage> {
  interrupt(options?: { cancelQueued?: boolean }): Promise<unknown>;
  cancelAsyncMessage?(messageUuid: string): Promise<unknown>;
  supportedModels(): Promise<ModelInfo[]>;
  reinitialize?(): Promise<{ models: ModelInfo[] }>;
  supportedCommands?(): Promise<SlashCommand[]>;
  getContextUsage?(options: { detail: "summary" }): Promise<unknown>;
  initializationResult?(): Promise<unknown>;
  mcpServerStatus?(): Promise<unknown>;
  backgroundTasks?(toolUseId?: string): Promise<boolean>;
  stopTask?(taskId: string): Promise<void>;
  reconnectMcpServer?(serverName: string): Promise<void>;
  setMcpServers?(servers: NonNullable<Options["mcpServers"]>): Promise<{ errors: Record<string, string> }>;
  setModel(model?: string): Promise<void>;
  setPermissionMode(mode: PermissionMode): Promise<void>;
  applyFlagSettings(settings: ClaudeFlagSettingsPatch): Promise<void>;
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(options?: { skipBehaviors?: boolean }): Promise<unknown>;
  close(): void;
}

type QueryFactory = (params: Parameters<typeof query>[0]) => ClaudeQuery;
type ClaudeEffortCapability = { supported: ClaudeEffort[]; defaultEffort: ClaudeEffort } | null;

const queryLogger = createOpenBotLogger("claude-query");
const lastAuthStatuses = new Map<string, DynamicRecord>();

function claudeSettingSources(
  config: Partial<Pick<ThreadConfig, "profileGeneration" | "workspaceOnly">>,
  userSetup: boolean,
): NonNullable<Options["settingSources"]> {
  if (config.profileGeneration) return [];
  const user: NonNullable<Options["settingSources"]> = userSetup ? ["user"] : [];
  return config.workspaceOnly ? user : [...user, "project", "local"];
}

export const readClaudeSettingsFile = Effect.fn("readClaudeSettingsFile")(function* (path: string) {
  const text = yield* Effect.tryPromise(() => readFile(path, "utf8")).pipe(Effect.option);
  if (Option.isNone(text)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.value);
  } catch {
    queryLogger.warn("OpenBot reads no values from a Claude settings file: the file is not valid JSON.", { path });
    return {};
  }
  const record: DynamicRecord = isDynamicRecord(parsed) ? parsed : {};
  return record;
});

interface ClaudeHomeSetup {
  readonly hooks: DynamicRecord | null;
  readonly plugins: SdkPluginConfig[];
}

function claudeUserPluginPath(record: unknown): string | null {
  if (!isDynamicRecord(record) || !isString(record.installPath)) return null;
  return record.scope === undefined || record.scope === "user" ? record.installPath : null;
}

const readClaudeHomeSetup = Effect.fn("readClaudeHomeSetup")(function* (directory: string) {
  const settings = yield* readClaudeSettingsFile(join(directory, "settings.json"));
  const enabled = isDynamicRecord(settings.enabledPlugins)
    ? Object.entries(settings.enabledPlugins).flatMap(([id, on]) => (on === true ? [id] : []))
    : [];
  const installed =
    enabled.length > 0 ? yield* readClaudeSettingsFile(join(directory, "plugins", "installed_plugins.json")) : {};
  const records = isDynamicRecord(installed.plugins) ? installed.plugins : {};
  const paths = enabled.flatMap((id) => {
    const record = records[id];
    const path = (Array.isArray(record) ? record : [record]).map(claudeUserPluginPath).find(isString);
    return path ? [path] : [];
  });
  const present = yield* Effect.forEach(paths, (path) =>
    Effect.tryPromise(() => stat(path)).pipe(Effect.option, Effect.map(Option.isSome)),
  );
  const setup: ClaudeHomeSetup = {
    hooks:
      settings.disableAllHooks !== true && isDynamicRecord(settings.hooks) && Object.keys(settings.hooks).length > 0
        ? settings.hooks
        : null,
    plugins: paths.filter((_, index) => present[index]).map((path) => ({ type: "local", path })),
  };
  return setup;
});

function withoutReplacedGateway(
  settings: Settings,
  environment: Readonly<Record<string, string>> | undefined,
): Settings {
  if (!environment?.ANTHROPIC_BASE_URL || !settings.env) return settings;
  const replaced = new Set<string>([...CLAUDE_OTHER_API_VARIABLES, "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"]);
  const env = Object.fromEntries(Object.entries(settings.env).filter(([name]) => !replaced.has(name)));
  const { env: _copied, ...rest } = settings;
  return Object.keys(env).length > 0 ? { ...rest, env } : rest;
}

const CLAUDE_AUTH_HELPERS = [
  "apiKeyHelper",
  "proxyAuthHelper",
  "awsCredentialExport",
  "awsAuthRefresh",
  "gcpAuthRefresh",
];

interface ClaudeWorkspaceRoute {
  readonly env: Readonly<Record<string, string>>;
  readonly modelOverrides: Readonly<Record<string, string>>;
}

const NO_WORKSPACE_ROUTE: ClaudeWorkspaceRoute = { env: {}, modelOverrides: {} };

const readClaudeWorkspaceRoute = Effect.fn("readClaudeWorkspaceRoute")(function* (folder: string | null) {
  if (folder === null) return NO_WORKSPACE_ROUTE;
  const files = yield* Effect.forEach(["settings.json", "settings.local.json"], (name) =>
    readClaudeSettingsFile(join(folder, ".claude", name)),
  );
  if (files.some((file) => CLAUDE_AUTH_HELPERS.some((helper) => isString(file[helper])))) return NO_WORKSPACE_ROUTE;
  const values = (key: keyof ClaudeWorkspaceRoute): Record<string, string> =>
    Object.fromEntries(
      files
        .map((file) => file[key])
        .flatMap((entries) => (isDynamicRecord(entries) ? Object.entries(entries) : []))
        .filter(([, value]) => ["string", "number", "boolean"].includes(typeof value))
        .map(([name, value]) => [name, String(value)]),
    );
  return { env: values("env"), modelOverrides: values("modelOverrides") };
});

function withWorkspaceRoute(
  settings: Settings,
  { env, modelOverrides }: ClaudeWorkspaceRoute,
  workspaceWins: boolean,
): Settings {
  return {
    ...settings,
    ...(Object.keys(env).length > 0
      ? { env: workspaceWins ? { ...settings.env, ...env } : { ...env, ...settings.env } }
      : {}),
    ...(Object.keys(modelOverrides).length > 0 ? { modelOverrides } : {}),
  };
}

function claudeSignInSettings(parsed: DynamicRecord): Settings {
  const forceLoginMethod = parsed.forceLoginMethod;
  const forceLoginOrgUUID = parsed.forceLoginOrgUUID;
  const env = isDynamicRecord(parsed.env)
    ? Object.fromEntries(
        Object.entries(parsed.env).filter(
          (entry): entry is [string, string] => isString(entry[1]) && entry[0] !== CLAUDE_EFFORT_VARIABLE,
        ),
      )
    : {};
  const settings: Settings = {
    ...Object.fromEntries(
      CLAUDE_AUTH_HELPERS.flatMap((helper) => {
        const value = parsed[helper];
        return isString(value) && value ? [[helper, value]] : [];
      }),
    ),
    ...(isOneOf(["claudeai", "console", "gateway"] as const, forceLoginMethod) ? { forceLoginMethod } : {}),
    ...(isString(forceLoginOrgUUID) || (Array.isArray(forceLoginOrgUUID) && forceLoginOrgUUID.every(isString))
      ? { forceLoginOrgUUID }
      : {}),
    ...(Object.keys(env).length > 0 ? { env } : {}),
  };
  return settings;
}

export const claudeMachineSignIn = Effect.fn("claudeMachineSignIn")(function* (
  environment: Readonly<Record<string, string>>,
) {
  const directory = environment.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  const file = yield* readClaudeSettingsFile(join(directory, "settings.json"));
  return withoutReplacedGateway(claudeSignInSettings(file), environment);
});

const CLAUDE_LISTED_MODELS = new Set<string>();
const CLAUDE_PLANS_WITH_OPUS = ["Claude Pro", "Claude Max", "Claude Ultra"] as const;

export type ClaudeEnvironmentSource = (
  inherited?: NodeJS.ProcessEnv,
  agentId?: string,
) => Readonly<Record<string, string>>;

export class ClaudeAgentClient extends EventEmitter<ClientEvents> {
  readonly contextCompaction = CLAUDE_CONTEXT_COMPACTION;
  readonly compactsOnDemand = true;
  readonly #cacheTtls = new Map<string, number>();
  readonly #contextBaselines = new Map<string, ClaudeContextBaseline>();
  readonly turnContext = true;
  readonly userInputNote = true;
  readonly imageInput = (): boolean => true;
  readonly structuredOutput = true;
  #queryRestarts = 0;
  readonly provider: AgentProvider = "claude";
  readonly #cli: AgentCliInfo;
  readonly #sdkLaunch: ClaudeSdkLaunch;
  readonly #createQuery: QueryFactory;
  readonly #requestTimeoutMs: number;
  readonly #mcpServers: McpServerSource;
  readonly #reportMcpDrops: McpDropReporter | undefined;
  readonly #mcpToolRuntimes: McpToolRuntimeSource | undefined;
  readonly #mcpEndpoint: McpEndpointSource | undefined;
  readonly #stateDirectory: string | undefined;
  readonly #historyOptions: ClaudeHistoryOptions;
  readonly #turnDrops = new Map<string, ClaudeTurnDrop>();
  readonly #mcpServersLeftDown = new Set<string>();
  readonly #connecting = new Set<string>();
  readonly #agentEnvironment: ClaudeEnvironmentSource | undefined;
  readonly #fallbackApiKey: (() => string | null) | undefined;
  readonly #savedApiKey: (() => string | undefined) | undefined;
  readonly #userSetup: () => boolean;
  readonly #userSetupDirectory: (() => string | null) | undefined;
  readonly #launchProcess: ProcessLaunch | undefined;
  readonly onRunner: boolean;
  readonly commandPlatform: NodeJS.Platform;
  readonly runnerId: string | undefined;
  readonly #waitsForPerson: (threadId: string, turnId: string) => boolean;
  readonly #promptSuggestions: () => boolean;
  readonly #compactWindow: (agentId?: string) => number | null;
  readonly #openBotAgents: OpenBotAgentNames;
  #onApiKey = false;
  #tokenVariable: "setting" | "environment" | null = null;
  #cliApiKey = false;
  #accountRead = false;
  readonly readHistory: ReadProviderHistory;
  readonly threadOpen = (externalThreadId: string): boolean => this.#threads.has(externalThreadId);
  readonly #threads = new IdleThreadPool<ThreadRuntime, ThreadConfig>({
    scope: () => this.#scope,
    releaseAfterMs: (runtime) => this.#idleReleaseMs(runtime),
    idleLimit: CLAUDE_IDLE_THREAD_LIMIT,
    canRelease: (runtime) => claudeReleasePolicy(runtime) === "idle",
    snapshot: (runtime) => runtime.config,
    dispose: (runtime) => this.#closeRuntime(runtime),
    reopen: (threadId, config) => this.#reopenThread(threadId, config),
  });
  readonly #takenPrompts = new Map<string, Set<string>>();
  readonly #serverRequests = new PendingServerRequests((request) => this.emit("request", request));
  readonly #modelEffortCapabilities = new Map<string, ClaudeEffortCapability>();
  #modelSdkValues: ReadonlyMap<string, string> = new Map();
  #lateModels: { models: unknown[]; listedAt: number } | null = null;
  #lateModelsWaitMs = 0;
  readonly #restrictedModels = new WeakMap<ThreadRuntime, Set<string>>();
  readonly #turnContext: TurnContext;
  readonly #threadResumes = new Map<string, Deferred.Deferred<void, ProviderClientOperationError>>();
  readonly #lostWork = new Map<string, LostThreadWork>();
  readonly #lostWorkWakes = new Map<string, readonly (string | null)[]>();
  readonly #missingSessions = new Set<string>();
  readonly #sandboxlessThreads = new Set<string>();
  readonly #unopenedThreads = new Set<string>();
  readonly #turnEndUsage = new Map<string, ClaudeTurnEndUsage>();
  readonly #prepared = new Map<string, ClaudePreparedCompaction>();
  readonly #adoptedCopies = new Set<string>();
  readonly #skillsNoticeThreads = new Set<string>();
  #sideloadFlagsRefused = false;
  #running = false;
  #scope = Scope.makeUnsafe();
  #mcpToolCheck: McpToolCheck;

  constructor(
    cli: AgentCliInfo,
    createQuery: QueryFactory = query,
    requestTimeoutMs = 30_000,
    mcpServers: McpServerSource = () => [],
    reportMcpDrops?: McpDropReporter,
    mcpToolRuntimes?: McpToolRuntimeSource,
    mcpEndpoint?: McpEndpointSource,
    stateDirectory?: string,
    agentEnvironment?: ClaudeEnvironmentSource,
    fallbackApiKey?: () => string | null,
    userSetup: () => boolean = () => false,
    launchProcess?: ProcessLaunch,
    waitsForPerson: (threadId: string, turnId: string) => boolean = () => false,
    userSetupDirectory?: () => string | null,
    promptSuggestions: () => boolean = () => false,
    turnContext = new TurnContext(),
    compactWindow: (agentId?: string) => number | null = () => null,
    savedApiKey?: () => string | undefined,
    openBotAgents: OpenBotAgentNames = () => [],
  ) {
    super();
    this.#turnContext = turnContext;
    this.#compactWindow = compactWindow;
    this.#cli = cli;
    this.#mcpToolCheck = this.#newMcpToolCheck();
    this.#sdkLaunch = claudeSdkLaunch(cli.executable);
    this.#createQuery = createQuery;
    this.#requestTimeoutMs = requestTimeoutMs;
    this.#mcpServers = mcpServers;
    this.#reportMcpDrops = reportMcpDrops;
    this.#mcpToolRuntimes = mcpToolRuntimes;
    this.#mcpEndpoint = mcpEndpoint;
    this.#stateDirectory = stateDirectory;
    this.#agentEnvironment = agentEnvironment;
    this.#fallbackApiKey = fallbackApiKey;
    this.#userSetup = userSetup;
    this.#userSetupDirectory = userSetupDirectory;
    this.#launchProcess = launchProcess;
    this.onRunner = launchProcess?.remote === true;
    this.commandPlatform = launchProcess?.platform ?? process.platform;
    this.runnerId = launchProcess?.runnerId;
    this.#waitsForPerson = waitsForPerson;
    this.#promptSuggestions = promptSuggestions;
    this.#savedApiKey = savedApiKey;
    this.#openBotAgents = openBotAgents;
    const historyEnvironment = agentEnvironment?.();
    const historyOptions: ClaudeHistoryOptions = {
      ...(historyEnvironment?.CLAUDE_CONFIG_DIR === undefined
        ? {}
        : { configDirectory: historyEnvironment.CLAUDE_CONFIG_DIR }),
      ...(historyEnvironment?.CLAUDE_CODE_PROJECT_DIR_NAME === undefined
        ? {}
        : { projectDirectoryName: historyEnvironment.CLAUDE_CODE_PROJECT_DIR_NAME }),
      ...(stateDirectory === undefined ? {} : { indexDirectory: stateDirectory }),
    };
    this.readHistory = claudeHistoryReader(historyOptions);
    this.#historyOptions = historyOptions;
  }

  get running(): boolean {
    return this.#running;
  }

  #newMcpToolCheck(): McpToolCheck {
    return new McpToolCheck(claudeTakesNullToolFields(this.#cli.version) ? "claude" : "claude-strict", this.#scope);
  }

  #contextAfterCompaction(threadId: string, config: ThreadConfig): HookCallbackMatcher {
    let parts = Promise.resolve<string[]>([]);
    const waiting = new Set<number>();
    return {
      matcher: "compact",
      hooks: Array.from({ length: COMPACTION_CONTEXT_HOOKS }, (_, part) => async (input) => {
        if (input.hook_event_name !== "SessionStart" || input.source !== "compact" || input.agent_id) return {};
        if (!waiting.delete(part)) {
          parts = this.#compactionContextParts(threadId, config);
          for (let other = 0; other < COMPACTION_CONTEXT_HOOKS; other += 1) if (other !== part) waiting.add(other);
        }
        const additionalContext = (await parts)[part];
        if (additionalContext === undefined) return {};
        return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } };
      }),
    };
  }

  async #compactionContextParts(threadId: string, config: ThreadConfig): Promise<string[]> {
    const lastRead = this.#turnContext.lastInstructionsFile(threadId);
    const cliReads = config.workspaceOnly ? [] : agentProviderDescriptor("claude").workspaceInstructionFiles;
    const latest =
      lastRead === undefined
        ? undefined
        : await Effect.runPromise(latestInstructionsFile(config.cwd, cliReads, lastRead));
    return claudeHookContextParts(this.#turnContext.restoreAfterCompaction(threadId, latest));
  }

  #queryHooks(
    config: ThreadConfig,
    threadId: string,
    sources: NonNullable<Options["settingSources"]>,
  ): Pick<Options, "hooks"> {
    const { agentId } = config;
    const teammateSend =
      config.channelTools || agentId === null
        ? []
        : [
            claudeTeammateSendHook(agentId, () => {
              const turnId = this.#threads.get(threadId)?.activeTurn?.id;
              return turnId ? this.#openBotAgents(agentId, turnId) : [];
            }),
          ];
    const hooks: NonNullable<Options["hooks"]> = {
      ...(config.workspaceOnly
        ? claudeWorkspaceHooks(
            config.cwd,
            config.additionalDirectories,
            config.excludedFolders,
            () => config.writeAreas,
          )
        : {}),
      ...(config.profileGeneration
        ? {}
        : {
            SessionStart: [this.#contextAfterCompaction(threadId, config), lostSkillsAfterCompaction()],
            UserPromptSubmit: [backgroundTaskLanguage(config.channelTools)],
            PostToolUse: [currentSkillAfterReload(), noteAfterQuietCall(config.channelTools), ...teammateSend],
            PostToolBatch: [
              claudePermissionRuleHook({ cwd: config.cwd, configDirectory: this.#configDirectory(), sources }),
            ],
          }),
    };
    return Object.keys(hooks).length > 0 ? { hooks } : {};
  }

  #claudeProcessSpawner(stderr: ClaudeStderrTail): ClaudeProcessSpawner {
    if (this.#sdkLaunch.throughWrapper)
      return { spawnClaudeCodeProcess: (options: SpawnOptions) => launchClaudeBatch(options, stderr) };
    if (PROVIDER_PROCESS_GROUP && !this.onRunner)
      return { spawnClaudeCodeProcess: (options: SpawnOptions) => spawnClaudeProcessGroup(options, stderr) };
    const launchProcess = this.#launchProcess;
    if (!launchProcess) return {};
    return {
      spawnClaudeCodeProcess: (options: SpawnOptions) => spawnClaudeThroughLauncher(options, stderr, launchProcess),
    };
  }

  #probeProcessSpawner(stderr: ClaudeStderrTail): ClaudeProcessSpawner {
    if (this.#sdkLaunch.throughWrapper)
      return { spawnClaudeCodeProcess: (options: SpawnOptions) => launchClaudeBatch(options, stderr) };
    const launchProcess = this.#launchProcess;
    if (!launchProcess) return {};
    return {
      spawnClaudeCodeProcess: (options: SpawnOptions) => spawnClaudeThroughLauncher(options, stderr, launchProcess),
    };
  }

  start(): void {
    if (this.#running) return;
    if (this.#scope.state._tag === "Closed") {
      this.#scope = Scope.makeUnsafe();
      this.#mcpToolCheck = this.#newMcpToolCheck();
    }
    this.#sideloadFlagsRefused = false;
    this.#running = true;
  }

  failedStartWasUnsent = (): boolean => true;

  readonly stop = Effect.fn("ClaudeAgentClient.stop")(function* (
    this: ClaudeAgentClient,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const cause = this.#running ? "clientStopped" : "exit";
    this.#running = false;
    this.#lateModels = null;
    for (const threadId of this.#lostWork.keys()) this.#keepUntoldLostWork(threadId);
    this.#lostWork.clear();
    this.#lostWorkWakes.clear();
    this.#sandboxlessThreads.clear();
    this.#mcpServersLeftDown.clear();
    const prepared = [...this.#prepared.values()];
    this.#prepared.clear();
    const runtimes = this.#threads.clear();
    for (const runtime of runtimes) {
      if (runtime.activeTurn) this.#turnContext.resend(runtime.id);
      const lostTasks = lostBackgroundWork(runtime)?.tasks ?? backgroundWorkOfCutOwnTurn(runtime);
      runtime.input.close();
      runtime.query.close();
      rememberBackgroundStop(runtime.id, cause, lostTasks);
      if (runtime.activeTurn || runtime.backgroundTasks === 0) continue;
      for (const change of stopSubagents(runtime.subagents, new Date().toISOString()))
        this.#emitSubagents(runtime, change);
    }
    yield* Effect.forEach(
      runtimes,
      (runtime) =>
        Effect.all([
          removeClaudeQueryFile(runtime.mcpConfigFile),
          removeClaudeQueryFile(runtime.settingsFile),
          runtime.closeMcpRelays,
        ]),
      { concurrency: "unbounded", discard: true },
    );
    yield* Effect.forEach(
      runtimes,
      (runtime) => (runtime.consume ? Fiber.join(runtime.consume).pipe(Effect.ignore) : Effect.void),
      { concurrency: "unbounded", discard: true },
    );
    yield* Scope.close(this.#scope, Exit.void);
    yield* Effect.forEach(prepared, (preparation) => this.#deleteCopy(preparation), { discard: true });
    this.#serverRequests.rejectAll("Claude session stopped.");
  });

  releaseIdleThreads(): Effect.Effect<void, ProviderClientOperationError> {
    return this.#threads.releaseIdle();
  }

  readonly releaseQuietBackgroundThreads = Effect.fn("ClaudeAgentClient.releaseQuietBackgroundThreads")(function* (
    this: ClaudeAgentClient,
    {
      quietForMs = CLAUDE_BACKGROUND_QUIET_RELEASE_MS,
      tellAgent = false,
      stopped,
    }: QuietBackgroundRelease & { quietForMs?: number | undefined } = {},
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const now = Date.now();
    const closed = yield* this.#threads.releaseWhere(
      (runtime) => claudeReleasePolicy(runtime) === "quiet-background" && now - runtime.lastOutputAt >= quietForMs,
    );
    for (const runtime of closed) {
      const lost = tellAgent ? lostBackgroundWork(runtime) : null;
      if (lost) {
        rememberBackgroundStop(runtime.id, "lowMemory", lost.tasks);
        stopped?.(
          runtime.id,
          lost.tasks.map(({ id, description }) => description || id),
        );
      }
      queryLogger.warn("Closed a Claude thread with quiet background work, because memory is low.", {
        threadId: runtime.id,
        backgroundTasks: runtime.backgroundTasks,
        quietForMinutes: Math.floor((now - runtime.lastOutputAt) / 60_000),
      });
    }
  });

  readonly stopBackgroundWork = Effect.fn("ClaudeAgentClient.stopBackgroundWork")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const runtime = this.#threads.get(threadId);
    if (!runtime || runtime.activeTurn || runtime.backgroundTasks === 0) return;
    const { query } = runtime;
    const taskIds = runtime.backgroundRoster.map((task) => task.id);
    for (const taskId of taskIds) runtime.userStoppedTasks.add(taskId);
    if (query.stopTask)
      yield* Effect.promise(() =>
        Promise.allSettled(taskIds.map((taskId) => Promise.resolve().then(() => query.stopTask?.(taskId)))),
      ).pipe(Effect.timeoutOption(CLAUDE_BACKGROUND_STOP_WAIT_MS));
    const deadline = Date.now() + CLAUDE_BACKGROUND_STOP_WAIT_MS;
    while (runtime.backgroundTasks > 0 && !runtime.activeTurn && Date.now() < deadline)
      yield* Effect.sleep(CLAUDE_BACKGROUND_STOP_POLL_MS);
    yield* this.#threads.releaseWhere(
      (candidate) => candidate === runtime && candidate.config.persistSession && candidate.backgroundTasks > 0,
    );
  });

  unfinishedBackgroundWork(threadId: string, cause: BackgroundMoveCause): UnfinishedBackgroundWork[] {
    const runtime = this.#threads.get(threadId);
    return runtime ? unfinishedBackgroundWork(runtime, cause) : [];
  }

  unfinishedWorkThreads(): string[] {
    return [...this.#threads.ids()].filter((id) => {
      const runtime = this.#threads.get(id);
      return (
        runtime?.config.persistSession === true &&
        !runtime.config.profileGeneration &&
        unfinishedBackgroundWork(runtime, "openBotRestarted").length > 0
      );
    });
  }

  canReleaseProcess(): boolean {
    return !this.runsBackgroundWork();
  }

  turnSilence(threadId: string, turnId: string): TurnSilence | null {
    const runtime = this.#threads.get(threadId);
    const turn = runtime?.activeTurn;
    if (!runtime || !turn || turn.id !== turnId || turn.stopRequested || turn.stalled) return null;
    if (turn.personRequests > 0 || this.#waitsForPerson(threadId, turnId)) return null;
    if (turn.toolCalls.size > 0 || turn.hostToolCalls.size > 0 || turn.hostRequests > 0) return null;
    if (runtime.compacting) return null;
    return turnSilenceSince(turn.writesToolInput ? runtime.lastOutputAt : turn.lastActivityAt, TURN_SILENCE_NOTICE_MS);
  }

  runsBackgroundWork(): boolean {
    return [...this.#threads.ids()].some((id) => {
      const thread = this.#threads.get(id);
      return thread !== undefined && (thread.backgroundTasks > 0 || thread.awaitsResultTurn);
    });
  }

  turnsWithOpenWork(): string[] {
    const live = [...this.#threads.ids()].flatMap((id) => {
      const runtime = this.#threads.get(id);
      if (!runtime) return [];
      const tasks = [...runtime.backgroundRoster, ...runtime.unreportedTasks];
      const origins = tasks.map((task) => runtime.taskTurns.get(task.id));
      return [...origins, ...runtime.endedTaskTurns, ...(runtime.activeTurn?.origins ?? [])];
    });
    return [...live, ...[...this.#lostWorkWakes.values()].flat()].filter(isString);
  }

  skipLostWorkWake(threadId: string): void {
    this.#lostWorkWakes.delete(threadId);
  }

  #keepLostWork(runtime: ThreadRuntime, joinsNextTurn = false): void {
    const work = lostBackgroundWork(runtime);
    if (!work) return;
    this.#lostWork.set(runtime.id, { runtime, work, ...(joinsNextTurn ? { joinsNextTurn: true as const } : {}) });
    this.#lostWorkWakes.set(runtime.id, work.origins);
  }

  holdsBackgroundWork(threadId: string): Effect.Effect<boolean, ProviderClientOperationError> {
    return Effect.sync(() => {
      const thread = this.#threads.get(threadId);
      if (this.#lostWorkWakes.has(threadId)) return true;
      return thread !== undefined && (thread.backgroundTasks > 0 || thread.awaitsResultTurn);
    });
  }

  readonly #reportFailedMcpServers = Effect.fnUntraced(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    message: ClaudeStreamMessage,
  ) {
    yield* this.#watchPendingMcpServers(runtime, message);
    for (const name of claudeMcpServersWithStatus(message.mcp_servers, "connected"))
      this.#mcpServersLeftDown.delete(name);
    const failed = claudeMcpServersWithStatus(message.mcp_servers, "failed");
    if (failed.length === 0) return;
    yield* Effect.forkIn(
      this.#readMcpServerStatus(runtime).pipe(
        Effect.flatMap((rows) => Effect.sync(() => this.#emitMcpStartFailures(runtime.config, rows, failed))),
      ),
      this.#scope,
    );
  });

  #readMcpServerStatus(runtime: ThreadRuntime): Effect.Effect<unknown> {
    return providerCall(() => runtime.query.mcpServerStatus?.() ?? null).pipe(
      Effect.timeout(CLAUDE_MCP_STATUS_TIMEOUT_MS),
      Effect.orElseSucceed(() => null),
    );
  }

  #emitMcpStartFailures(config: ThreadConfig, rows: unknown, names: readonly string[]): void {
    const chat = mcpSessionChat(config);
    for (const name of names) {
      const row = Array.isArray(rows) ? rows.find((item) => getString(item, "name") === name) : undefined;
      this.emit("notification", {
        method: "mcpServer/startupStatus/updated",
        params: { name, status: "failed", error: getString(row, "error") ?? "", chat },
      });
    }
  }

  readonly #watchPendingMcpServers = Effect.fnUntraced(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    message: ClaudeStreamMessage,
  ) {
    const recovery = runtime.mcpRecovery;
    if (!recovery || recovery.watchesPending || !runtime.query.mcpServerStatus) return;
    let pending = claudeMcpServersWithStatus(message.mcp_servers, "pending").filter((name) =>
      recovery.servers.has(name),
    );
    if (pending.length === 0) return;
    recovery.watchesPending = true;
    const watch = Effect.gen({ self: this }, function* () {
      while (pending.length > 0) {
        yield* Effect.sleep(CLAUDE_MCP_PENDING_POLL_MS);
        if (this.#threads.get(runtime.id) !== runtime) return;
        const rows = yield* this.#readMcpServerStatus(runtime);
        if (!Array.isArray(rows)) continue;
        const failed = claudeMcpServersWithStatus(rows, "failed").filter((name) => pending.includes(name));
        this.#emitMcpStartFailures(runtime.config, rows, failed);
        for (const name of claudeMcpServersWithStatus(rows, "connected")) this.#mcpServersLeftDown.delete(name);
        const connecting = claudeMcpServersWithStatus(rows, "pending");
        pending = pending.filter((name) => connecting.includes(name));
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          recovery.watchesPending = false;
        }),
      ),
    );
    yield* Effect.forkIn(watch, this.#scope);
  });

  readonly #reportMcpServersAtRunEnd = Effect.fnUntraced(function* (this: ClaudeAgentClient, runtime: ThreadRuntime) {
    const recovery = runtime.mcpRecovery;
    if (runtime.config.persistSession || !recovery?.watchesPending) return;
    const rows = yield* this.#readMcpServerStatus(runtime);
    const failed = claudeMcpServersWithStatus(rows, "failed").filter((name) => recovery.servers.has(name));
    const pending = claudeMcpServersWithStatus(rows, "pending").filter((name) => recovery.servers.has(name));
    this.#emitMcpStartFailures(runtime.config, rows, failed);
    this.#emitMcpStartFailures(runtime.config, pending.map(unansweredMcpServer), pending);
  });

  #updateBackgroundRoster(runtime: ThreadRuntime, value: unknown): void {
    const tasks = Array.isArray(value) ? value.filter((item) => !isRecord(item) || item.ambient !== true) : [];
    const previousCount = runtime.backgroundTasks;
    const next = tasks.flatMap(claudeBackgroundTask);
    if (!runtime.activeTurn) {
      const currentIds = new Set(next.map(({ id }) => id));
      for (const task of runtime.backgroundRoster) if (!currentIds.has(task.id)) runtime.unreportedTasks.push(task);
    }
    const earlierIds = new Set(runtime.backgroundRoster.map(({ id }) => id));
    for (const { id } of next) if (!earlierIds.has(id)) runtime.userStoppedTasks.delete(id);
    runtime.backgroundTasks = tasks.length;
    runtime.backgroundRoster = next;
    const finished = previousCount > 0 && !tasks.length;
    if (!runtime.activeTurn && finished) {
      runtime.awaitsResultTurn = !endedOnlyByUser(runtime);
      this.#threads.awaitOwnTurn(runtime);
    } else if (!runtime.activeTurn && !previousCount && tasks.length) {
      this.#threads.holdForTurn(runtime);
    }
    if (finished || tasks.length > previousCount) this.#emitBackgroundWork(runtime);
  }

  #emitBackgroundWork(runtime: ThreadRuntime, closed = false): void {
    this.emit("notification", {
      method: "openbot/background-work",
      params: {
        threadId: runtime.id,
        running: runtime.backgroundTasks > 0,
        ...(closed ? { closed } : {}),
        ...(closed && this.#claimsLostWork(runtime) ? { lost: true } : {}),
      },
    });
  }

  #claimsLostWork(runtime: ThreadRuntime): boolean {
    const lost = this.#lostWork.get(runtime.id);
    if (lost && lost.runtime !== runtime) this.#lostWork.delete(runtime.id);
    return lost?.runtime === runtime;
  }

  wakesAfterBackgroundWork(threadId: string): Effect.Effect<boolean, ProviderClientOperationError> {
    return this.holdsBackgroundWork(threadId);
  }

  waitsOnBackgroundSubagent(threadId: string): Effect.Effect<boolean, ProviderClientOperationError> {
    return Effect.sync(() => {
      const thread = this.#threads.get(threadId);
      return (
        thread !== undefined &&
        thread.backgroundTasks > 0 &&
        thread.backgroundRoster.some((task) => task.type === "local_agent")
      );
    });
  }

  readonly wakeAfterLostWork = Effect.fn("ClaudeAgentClient.wakeAfterLostWork")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const lost = this.#lostWork.get(threadId);
    if (!lost?.joinsNextTurn) this.#lostWork.delete(threadId);
    if (!lost || !this.#running || !this.#threads.isReleased(threadId)) return this.skipLostWorkWake(threadId);
    yield* this.#threads
      .keepOpen(threadId, () => this.#openLostWorkTurn(threadId, lost))
      .pipe(toProviderClientOperationError, Effect.ensuring(Effect.sync(() => this.skipLostWorkWake(threadId))));
  });

  readonly #openLostWorkTurn = Effect.fn("ClaudeAgentClient.openLostWorkTurn")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    lost: LostThreadWork,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    yield* this.#threads.wake(threadId).pipe(toProviderClientOperationError);
    const runtime = this.#threads.get(threadId);
    if (!runtime || runtime.activeTurn) return;
    yield* this.#disablePromptSuggestions(runtime);
    if (this.#threads.get(threadId) !== runtime || runtime.activeTurn) return;
    if (lost.joinsNextTurn && !this.#lostWork.delete(threadId)) return;
    runtime.endedTaskTurns = [...runtime.endedTaskTurns, ...lost.work.origins];
    const turnId = randomUUID();
    const turn = this.#beginTurn(runtime, turnId, true);
    takePrompt(runtime, turnId);
    const message: SDKUserMessage = {
      type: "user",
      message: { role: "user", content: lostBackgroundWorkNote(lost.work.tasks) },
      parent_tool_use_id: null,
      uuid: turnId,
      session_id: threadId,
    };
    turn.prompt = { requestedId: null, message, retries: 0 };
    turn.messageIds.add(turnId);
    runtime.input.push(message);
    yield* this.#forgetTurnDrop(threadId);
  });

  readonly releaseThread = Effect.fn("ClaudeAgentClient.releaseThread")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    resumes = false,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    this.#threads.forget(threadId);
    const runtime = this.#threads.get(threadId);
    if (resumes) {
      this.#keepUntoldLostWork(threadId);
      const lost = runtime ? lostBackgroundWork(runtime) : null;
      if (lost) rememberBackgroundStop(threadId, "toolsChanged", lost.tasks);
    } else untoldBackgroundStops.delete(threadId);
    this.#lostWork.delete(threadId);
    this.skipLostWorkWake(threadId);
    this.#sandboxlessThreads.delete(threadId);
    if (!resumes) {
      this.#turnContext.forget(threadId);
      yield* this.#forgetRemovedWork(threadId);
      this.#takenPrompts.delete(threadId);
      this.#cacheTtls.delete(threadId);
      this.#contextBaselines.delete(threadId);
      this.#adoptedCopies.delete(threadId);
      this.#turnEndUsage.delete(threadId);
    }
    yield* this.#threads.opened(threadId);
    const open = this.#threads.get(threadId);
    if (!open) return;
    yield* this.#threads.close(open).pipe(toProviderClientOperationError);
  });

  #keepUntoldLostWork(threadId: string): void {
    const lost = this.#lostWork.get(threadId);
    if (lost?.joinsNextTurn) rememberBackgroundStop(threadId, "exit", lost.work.tasks);
  }

  forgetBackgroundStop(threadId: string): void {
    const unstopped = this.#threads.get(threadId);
    if (unstopped) {
      unstopped.backgroundRoster = [];
      unstopped.unreportedTasks = [];
    }
    const kept = (untoldBackgroundStops.get(threadId) ?? []).filter(({ cause }) => cause === "lowMemory");
    if (kept.length > 0) untoldBackgroundStops.set(threadId, kept);
    else untoldBackgroundStops.delete(threadId);
  }

  readonly #closeRuntime = Effect.fn("ClaudeAgentClient.closeRuntime")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    yield* this.#reportMcpServersAtRunEnd(runtime);
    const turn = runtime.activeTurn;
    runtime.input.close();
    runtime.query.close();
    yield* removeClaudeQueryFile(runtime.mcpConfigFile);
    yield* removeClaudeQueryFile(runtime.settingsFile);
    yield* runtime.closeMcpRelays;
    for (const change of stopSubagents(runtime.subagents, new Date().toISOString()))
      this.#emitSubagents(runtime, change);
    if (runtime.backgroundTasks > 0 || runtime.awaitsResultTurn) {
      runtime.backgroundTasks = 0;
      runtime.awaitsResultTurn = false;
      this.#emitBackgroundWork(runtime, true);
    }
    if (runtime.consume) yield* Fiber.await(runtime.consume);
    if (turn && runtime.activeTurn === turn) {
      for (const [toolCallId, { name }] of turn.toolCalls) this.#emitToolCall(runtime, toolCallId, name, true);
      turn.toolCalls.clear();
      if (turn.stalled)
        yield* this.#completeTurn(
          runtime,
          "failed",
          sourceText(CLAUDE_STALLED_TEXTS[turn.stalled], { provider: agentProviderName("claude") }),
          true,
        );
      else yield* this.#completeTurn(runtime, "interrupted", null, true);
      const lost = turn.stalled === "connection" ? lostBackgroundWork(runtime) : null;
      if (lost) rememberBackgroundStop(runtime.id, "connectionLost", lost.tasks);
    }
    this.#requeueUnreadSteers(runtime, turn?.stopRequested === true);
  });

  #keepStoppedSteers(runtime: ThreadRuntime, turn: ActiveTurn): void {
    for (const { deliveryId } of runtime.unreadSteers.values()) turn.stoppedSteers.push(deliveryId);
    runtime.unreadSteers.clear();
  }

  #unreadSteersOf(
    runtime: ThreadRuntime,
    turn: ActiveTurn,
    processEnds: boolean,
  ): { unreadSteers?: string[]; stoppedSteers?: string[] } {
    if (turn.stopRequested) {
      if (processEnds) this.#keepStoppedSteers(runtime, turn);
      return turn.stoppedSteers.length > 0 ? { stoppedSteers: turn.stoppedSteers } : {};
    }
    if (!processEnds) return {};
    const unreadSteers: string[] = [];
    for (const [messageId, steer] of runtime.unreadSteers)
      if (steer.turnId === turn.id) {
        unreadSteers.push(steer.deliveryId);
        runtime.unreadSteers.delete(messageId);
      }
    return unreadSteers.length > 0 ? { unreadSteers } : {};
  }

  #requeueUnreadSteers(runtime: ThreadRuntime, stopped: boolean): void {
    const unread = [...runtime.unreadSteers.values()];
    runtime.unreadSteers.clear();
    if (stopped) return;
    for (const turnId of new Set(unread.map((steer) => steer.turnId)))
      this.emit("notification", {
        method: "openbot/unread-steers",
        params: {
          threadId: runtime.id,
          turnId,
          unreadSteers: unread.filter((steer) => steer.turnId === turnId).map((steer) => steer.deliveryId),
        },
      });
  }

  readonly #watchStart = Effect.fn("ClaudeAgentClient.watchStart")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
  ) {
    const opened = providerCall(() => runtime.query.initializationResult?.()).pipe(Effect.exit, Effect.as(true));
    if (yield* Effect.raceFirst(opened, this.#startSilence(runtime).pipe(Effect.as(false)))) return;
    const turn = runtime.activeTurn;
    if (this.#threads.get(runtime.id) !== runtime || turn?.stopRequested) return;
    queryLogger.warn("Stopped a Claude process that did not open its session.", {
      threadId: runtime.id,
      activeTurn: turn !== null,
    });
    if (turn) turn.stalled = "unopened";
    this.#unopenedThreads.add(runtime.id);
    yield* (runtime.config.persistSession ? this.#threads.releaseNow(runtime) : this.#threads.close(runtime)).pipe(
      Effect.ignore,
    );
  });

  readonly #startSilence = Effect.fnUntraced(function* (this: ClaudeAgentClient, runtime: ThreadRuntime) {
    let silentChecks = 0;
    while (silentChecks < CLAUDE_START_SILENCE_CHECKS) {
      const lastOutputAt = runtime.lastOutputAt;
      yield* Effect.sleep(this.#requestTimeoutMs);
      const works =
        runtime.lastOutputAt !== lastOutputAt ||
        runtime.startHooks.size > 0 ||
        this.#launchProcess?.outputDelayed?.() === true;
      silentChecks = works ? 0 : silentChecks + 1;
    }
  });

  readonly #watchStall = Effect.fn("ClaudeAgentClient.watchStall")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
  ) {
    while (this.#threads.get(runtime.id) === runtime) {
      const before = Date.now();
      yield* Effect.sleep(CLAUDE_STALL_CHECK_MS);
      const turn = runtime.activeTurn;
      if (!turn) continue;
      const now = Date.now();
      const asleep = now - before - CLAUDE_STALL_CHECK_MS;
      if (asleep > CLAUDE_STALL_CHECK_MS) {
        turn.lastActivityAt = Math.min(now, turn.lastActivityAt + asleep);
        if (turn.connectionRetry)
          turn.connectionRetry = {
            since: Math.min(now, turn.connectionRetry.since + asleep),
            latest: Math.min(now, turn.connectionRetry.latest + asleep),
          };
      }
      if (
        turn.personRequests > 0 ||
        this.#waitsForPerson(runtime.id, turn.id) ||
        this.#launchProcess?.outputDelayed?.()
      ) {
        turn.lastActivityAt = now;
        if (turn.connectionRetry) turn.connectionRetry = { since: now, latest: now };
        continue;
      }
      const silentFor = now - turn.lastActivityAt;
      const toolOrCompaction = turn.toolCalls.size > 0 || runtime.compacting;
      const limit = toolOrCompaction ? CLAUDE_TOOL_STALL_MS : CLAUDE_TURN_STALL_MS;
      const retryLimit =
        toolOrCompaction || turn.hostToolCalls.size > 0 ? CLAUDE_TOOL_STALL_MS : CLAUDE_ROUTINE_CONNECTION_RETRY_MS;
      const unreachable =
        turn.connectionRetry !== null && turn.connectionRetry.latest - turn.connectionRetry.since >= retryLimit;
      if (turn.stopRequested || this.#threads.get(runtime.id) !== runtime) continue;
      if (turn.hostCallsStoppedAt === null) {
        if (silentFor < limit && !unreachable) continue;
        if (turn.hostToolCalls.size > 0) {
          queryLogger.warn("Stopped OpenBot tool calls that sent nothing past the stall limit.", {
            threadId: runtime.id,
            silentForMinutes: Math.floor(silentFor / 60_000),
            openHostRequests: turn.hostRequests,
          });
          turn.hostCallsStoppedAt = Date.now();
          for (const hostToolCall of turn.hostToolCalls) hostToolCall.abort(STALLED_HOST_CALL);
          turn.hostToolCalls.clear();
          continue;
        }
      } else if (Date.now() - turn.hostCallsStoppedAt < CLAUDE_STOPPED_HOST_CALL_GRACE_MS) continue;
      turn.stalled = unreachable ? "connection" : "silent";
      queryLogger.warn("Stopped a stalled Claude turn.", {
        reason: turn.stalled,
        threadId: runtime.id,
        silentForMinutes: Math.floor(silentFor / 60_000),
        openToolCalls: turn.toolCalls.size,
        openHostRequests: turn.hostRequests,
        stoppedHostCalls: turn.hostCallsStoppedAt !== null,
      });
      if (unreachable && runtime.unreadSteers.size === 0) {
        yield* this.#closeIfStopIgnored(runtime, turn);
        yield* providerCall(() => runtime.query.interrupt()).pipe(
          Effect.timeoutOption(CLAUDE_STOP_CONFIRM_MS),
          Effect.ignore,
        );
        continue;
      }
      for (const hostToolCall of turn.hostToolCalls) hostToolCall.abort();
      turn.hostToolCalls.clear();
      yield* (runtime.config.persistSession ? this.#threads.releaseNow(runtime) : this.#threads.close(runtime)).pipe(
        Effect.ignore,
      );
      return;
    }
  });

  #awaitHost<A, E, R>(threadId: string, request: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const turn = this.#threads.get(threadId)?.activeTurn ?? null;
        if (turn) turn.hostRequests += 1;
        return turn;
      }),
      () => request,
      (turn) =>
        Effect.sync(() => {
          if (!turn) return;
          turn.hostRequests -= 1;
          turn.lastActivityAt = Date.now();
        }),
    );
  }

  #awaitPerson<A, E, R>(threadId: string, request: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const turn = this.#threads.get(threadId)?.activeTurn ?? null;
        if (turn) turn.personRequests += 1;
        return turn;
      }),
      () => this.#awaitHost(threadId, request),
      (turn) =>
        Effect.sync(() => {
          if (turn) turn.personRequests -= 1;
        }),
    );
  }

  #cancelQueuedSteers(runtime: ThreadRuntime, turn: ActiveTurn): Effect.Effect<void> {
    const query = runtime.query;
    const steerIds = [...runtime.unreadSteers].flatMap(([messageId, steer]) =>
      steer.turnId === turn.id ? [messageId] : [],
    );
    if (!query.cancelAsyncMessage || steerIds.length === 0) return Effect.void;
    return Effect.forEach(
      steerIds,
      (messageId) =>
        providerCall(() => query.cancelAsyncMessage?.(messageId) ?? Promise.resolve(false)).pipe(
          Effect.timeoutOption(CLAUDE_STEER_CANCEL_MS),
          Effect.ignore,
        ),
      { concurrency: "unbounded", discard: true },
    );
  }

  readonly #closeIfStopIgnored = Effect.fn("ClaudeAgentClient.closeIfStopIgnored")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    turn: ActiveTurn,
  ) {
    yield* Effect.forkIn(
      Effect.sleep(CLAUDE_STOP_CONFIRM_MS).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (runtime.activeTurn !== turn || this.#threads.get(runtime.id) !== runtime) return Effect.void;
            queryLogger.warn("Closed a Claude query that did not end its turn after a stop.", {
              threadId: runtime.id,
              waitedMs: CLAUDE_STOP_CONFIRM_MS,
            });
            return runtime.config.persistSession ? this.#threads.releaseNow(runtime) : this.#threads.close(runtime);
          }),
        ),
        Effect.ignore,
      ),
      this.#scope,
    );
  });

  readonly request = Effect.fn("ClaudeAgentClient.request")(function* <T>(
    this: ClaudeAgentClient,
    method: string,
    params: unknown,
    decoder: ResponseDecoder<T>,
    timeoutMs?: number,
  ): Effect.fn.Return<T, ProviderClientOperationError> {
    if (!this.#running) {
      if (method === "thread/start" || method === "thread/resume" || method === "turn/start")
        return yield* this.#stoppedBeforeStart();
      return yield* providerFailure(new Error("Claude Agent SDK is not running."));
    }

    switch (method) {
      case "initialize":
        return yield* providerSync(() => decoder({}));
      case "account/read": {
        const response = yield* this.#readAccountEffect(timeoutMs);
        return yield* providerSync(() => decoder(response));
      }
      case "account/rateLimits/read": {
        const response = yield* this.#readUsageEffect(getString(params, "model"), timeoutMs ?? this.#requestTimeoutMs);
        return yield* providerSync(() => decoder(response));
      }
      case "model/list": {
        const late = this.#lateModels;
        this.#lateModels = null;
        const current = late && Date.now() - late.listedAt < CLAUDE_LATE_LIST_KEEP_MS ? late.models : null;
        const response = { data: current ?? (yield* this.#listModelsEffect(timeoutMs)) };
        return yield* providerSync(() => decoder(response));
      }
      case "thread/start": {
        const threadId = randomUUID();
        yield* this.#startThread(threadId, readThreadConfig(params), false);
        this.#turnContext.set(threadId, params, false);
        return yield* providerSync(() => decoder({ thread: { id: threadId } }));
      }
      case "thread/resume": {
        const threadId = yield* providerSync(() => requiredString(params, "threadId"));
        if (!isUuid(threadId) || this.#missingSessions.has(threadId))
          return yield* providerFailure(new MissingClaudeSessionError(threadId));
        const config = readThreadConfig(params);
        this.#turnContext.set(threadId, params, true);
        if (this.#adoptedCopies.delete(threadId)) this.#turnContext.noteCompaction(threadId);
        const previous = this.#threadResumes.get(threadId);
        const completion = Deferred.makeUnsafe<void, ProviderClientOperationError>();
        this.#threadResumes.set(threadId, completion);
        yield* Effect.gen({ self: this }, function* () {
          if (previous) yield* Deferred.await(previous).pipe(Effect.ignore);
          const exit = yield* Effect.exit(this.#resumeThread(threadId, config));
          yield* Deferred.done(completion, exit);
          if (this.#threadResumes.get(threadId) === completion) this.#threadResumes.delete(threadId);
          yield* exit;
        }).pipe(Effect.uninterruptible);
        return yield* providerSync(() => decoder({ thread: { id: threadId } }));
      }
      case "turn/start": {
        const response = yield* this.#startTurnEffect(params);
        return yield* providerSync(() => decoder(response));
      }
      case "turn/steer": {
        const response = yield* this.#steerTurnEffect(params);
        return yield* providerSync(() => decoder(response));
      }
      case "turn/interrupt": {
        const threadId = yield* providerSync(() => requiredString(params, "threadId"));
        const turnId = getString(params, "turnId");
        const notRunning = turnId === null ? {} : { turnActive: false };
        if (this.#threads.isReleased(threadId)) return yield* providerSync(() => decoder(notRunning));
        const runtime = yield* providerSync(() => this.#requireThread(threadId));
        const turn = runtime.activeTurn;
        const stopped = turn && turn.id === turnId ? turn : null;
        const dropsQueued = stopped !== null && isRecord(params) && params.cancelQueued === true;
        if (stopped) {
          stopped.stopRequested = true;
          yield* this.#closeIfStopIgnored(runtime, stopped);
          if (dropsQueued && !(runtime.cancelsQueuedOnStop && stopped.promptStarted))
            yield* this.#cancelQueuedSteers(runtime, stopped);
        }
        const cancelQueued = dropsQueued && runtime.cancelsQueuedOnStop && stopped?.promptStarted === true;
        const stoppedTurnEnded = () =>
          stopped !== null && (this.#threads.get(runtime.id) !== runtime || runtime.activeTurn !== stopped);
        yield* providerCall(() => {
          if (stoppedTurnEnded()) return;
          return runtime.query.interrupt(cancelQueued ? { cancelQueued } : undefined);
        }).pipe(
          Effect.catch((failure) =>
            stoppedTurnEnded() || (!stopped && turnId !== null) ? Effect.void : Effect.fail(failure),
          ),
        );
        return yield* providerSync(() => decoder(stopped ? {} : notRunning));
      }
      case "thread/revert": {
        const threadId = yield* providerSync(() => requiredString(params, "threadId"));
        const turnId = yield* providerSync(() => requiredString(params, "beforeTurnId"));
        yield* this.#dropRefusedTurn(threadId, turnId);
        return yield* providerSync(() => decoder({}));
      }
      case "thread/compact/start": {
        const threadId = yield* providerSync(() => requiredString(params, "threadId"));
        yield* this.#threads
          .keepOpen(threadId, () => this.#openCompaction(threadId))
          .pipe(toProviderClientOperationError);
        return yield* providerSync(() => decoder({}));
      }
      default:
        return yield* providerFailure(new Error(`Claude adapter does not implement ${method}.`));
    }
  });

  promptCacheTtlMs(externalThreadId: string): number | null {
    return this.#cacheTtls.get(externalThreadId) ?? null;
  }

  notify(): void {}

  respond(id: RequestId, result: unknown): void {
    this.#serverRequests.resolve(id, result);
  }

  respondError(id: RequestId, error: RpcError): void {
    this.#serverRequests.reject(id, error);
  }

  #configDirectory(): string {
    return this.#agentEnvironment?.().CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
  }

  readonly #homeSetupEffect = Effect.fn("ClaudeAgentClient.homeSetup")(function* (this: ClaudeAgentClient) {
    const directory = this.#userSetupDirectory?.();
    if (!directory || resolvePath(directory) === resolvePath(this.#configDirectory())) return null;
    return yield* readClaudeHomeSetup(directory);
  });

  readonly #probeOptionsEffect = Effect.fn("ClaudeAgentClient.probeOptions")(function* (
    this: ClaudeAgentClient,
    stderr: ClaudeStderrTail,
  ) {
    const userSetup = this.#userSetup();
    const signInSettings: Settings = userSetup
      ? {}
      : withoutReplacedGateway(
          claudeSignInSettings(yield* readClaudeSettingsFile(join(this.#configDirectory(), "settings.json"))),
          this.#agentEnvironment?.(),
        );
    const stateDirectory = this.#stateDirectory;
    const settingsFile =
      Object.keys(signInSettings).length > 0 && stateDirectory
        ? yield* Effect.acquireRelease(
            writeClaudeFlagSettings(stateDirectory, `probe-${randomUUID()}`, signInSettings).pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  queryLogger.warn("Claude checks its models and usage without the sign-in settings.", {
                    error: error.cause,
                  });
                  return null;
                }),
              ),
            ),
            removeClaudeQueryFile,
          )
        : null;
    const options: Options = {
      cwd: process.cwd(),
      pathToClaudeCodeExecutable: this.#sdkLaunch.executable,
      ...this.#probeProcessSpawner(stderr),
      settingSources: userSetup ? ["user", "project", "local"] : [],
      ...(settingsFile ? { settings: settingsFile.path } : {}),
      mcpServers: {},
      strictMcpConfig: true,
      persistSession: false,
      env: withClaudeClientLabels({ ...claudeEnvironment(this.#cli), ...this.#environment(this.#onApiKey) }),
    };
    return options;
  });

  readonly #unlistedPlanOpus = Effect.fn("ClaudeAgentClient.unlistedPlanOpus")(function* (
    this: ClaudeAgentClient,
    claudeQuery: ClaudeQuery,
    listed: readonly string[],
    environment: Options["env"],
  ) {
    const unlisted = unlistedClaudeOpus(listed.map(claudeModelKey));
    if (unlisted.length === 0) return [];
    const planHasOpus = yield* providerCall(() => claudeQuery.initializationResult?.()).pipe(
      Effect.map(isClaudePlanWithOpus),
      Effect.orElseSucceed(() => false),
    );
    if (!planHasOpus) return [];
    const settings = yield* readClaudeSettingsFile(join(this.#configDirectory(), "settings.json"));
    const settingsAddress = isDynamicRecord(settings.env) ? settings.env.ANTHROPIC_BASE_URL : undefined;
    const customAddress = [environment?.ANTHROPIC_BASE_URL, settingsAddress].some(
      (address) => isString(address) && customClaudeApiHost(address) !== null,
    );
    if (customAddress || settings.availableModels !== undefined) return [];
    queryLogger.info("Claude lists no Opus model for a personal plan. OpenBot offers the versions that it knows.", {
      models: unlisted.map(({ id }) => id),
    });
    return unlisted.map(
      ({ id, name, supportedReasoningEfforts }): ModelInfo => ({
        value: id,
        resolvedModel: id,
        displayName: name,
        description: "",
        supportsEffort: true,
        supportedEffortLevels: supportedReasoningEfforts.filter((effort) => isOneOf(CLAUDE_EFFORTS, effort)),
      }),
    );
  });

  lateModelsWaitMs(): number {
    return this.#lateModelsWaitMs;
  }

  readonly #gatewayListWaitMs = Effect.fn("ClaudeAgentClient.gatewayListWaitMs")(function* (
    this: ClaudeAgentClient,
    environment: Options["env"],
  ) {
    const file = yield* readClaudeSettingsFile(join(this.#configDirectory(), "settings.json"));
    const { env } = this.#userSetup()
      ? file
      : withoutReplacedGateway(claudeSignInSettings(file), this.#agentEnvironment?.());
    return claudeGatewayListWaitMs({ ...environment, ...(isDynamicRecord(env) ? env : {}) });
  });

  #listModelsEffect(timeoutMs: number | undefined): Effect.Effect<unknown[], ProviderClientOperationError> {
    const reader = Scope.makeUnsafe();
    const closeReader = Scope.close(reader, Exit.void);
    return this.#readModelsEffect(timeoutMs).pipe(
      Effect.provideService(Scope.Scope, reader),
      Effect.onExit((exit) =>
        Exit.isSuccess(exit) && exit.value.late && this.#scope.state._tag !== "Closed"
          ? exit.value.late.pipe(Effect.ensuring(closeReader), Effect.forkIn(this.#scope, { startImmediately: true }))
          : closeReader,
      ),
      Effect.map(({ models }) => models),
    );
  }

  readonly #readModelsEffect = Effect.fn("ClaudeAgentClient.readModels")(function* (
    this: ClaudeAgentClient,
    timeoutMs: number | undefined,
  ): Effect.fn.Return<
    { models: unknown[]; late: Effect.Effect<void> | null },
    ProviderClientOperationError,
    Scope.Scope
  > {
    const stderr = new ClaudeStderrTail(this.#sdkLaunch.throughWrapper);
    const options = yield* this.#probeOptionsEffect(stderr);
    const input = new AsyncMessageQueue();
    const claudeQuery = yield* Effect.acquireRelease(
      providerSync(() =>
        this.#createQuery({
          prompt: input,
          options,
        }),
      ),
      (started) =>
        Effect.sync(() => {
          input.close();
          started.close();
        }),
    );
    const read = Effect.fnUntraced({ self: this }, function* (list: () => Promise<ModelInfo[]>) {
      const discovery = providerCall(() => stderr.explain(list()));
      const discovered = yield* timeoutMs === undefined
        ? discovery
        : discovery.pipe(
            Effect.timeoutOrElse({
              duration: timeoutMs,
              orElse: () => Effect.fail(providerFailure(new RequestTimeoutError("Claude", "model/list"))),
            }),
          );
      const models = new Map<string, (typeof discovered)[number]>();
      for (const model of discovered) {
        const id = model.resolvedModel?.trim() || model.value.trim();
        const listed = id && encodedAfterProvider(id);
        if (!listed || models.has(listed)) continue;
        models.set(listed, model);
      }
      for (const model of yield* this.#unlistedPlanOpus(claudeQuery, [...models.keys()], options.env))
        models.set(model.value, model);
      const effortCapabilities = new Map<string, ClaudeEffortCapability>();
      const sdkValues = new Map<string, string>();
      const result = [...models.entries()].map(([id, model]) => {
        const discoveredReasoningEfforts = [
          ...new Set((model.supportedEffortLevels ?? []).filter((effort) => isOneOf(CLAUDE_EFFORTS, effort))),
        ];
        const supportedReasoningEfforts =
          discoveredReasoningEfforts.length > 0 ? discoveredReasoningEfforts : ["medium" as const];
        const defaultReasoningEffort = supportedReasoningEfforts.includes("high")
          ? "high"
          : (supportedReasoningEfforts[0] ?? "medium");
        effortCapabilities.set(
          id,
          model.supportsEffort === false
            ? null
            : { supported: supportedReasoningEfforts, defaultEffort: defaultReasoningEffort },
        );
        const value = model.value.trim();
        const providerId = listedModelValue(id);
        sdkValues.set(id, value === "default" ? providerId : value || providerId);
        return {
          model: id,
          displayName: id === providerId || model.displayName?.trim() ? model.displayName : providerId,
          defaultReasoningEffort,
          supportedReasoningEfforts: supportedReasoningEfforts.map((reasoningEffort) => ({ reasoningEffort })),
          ...(model.supportsFastMode ? { serviceTiers: [{ id: CLAUDE_FAST_SERVICE_TIER, name: "Fast" }] } : {}),
        };
      });
      this.#modelEffortCapabilities.clear();
      for (const [id, capability] of effortCapabilities) this.#modelEffortCapabilities.set(id, capability);
      this.#modelSdkValues = sdkValues;
      for (const id of sdkValues.keys()) CLAUDE_LISTED_MODELS.add(id);
      return result;
    });
    const models = yield* read(() => claudeQuery.supportedModels());
    const waitMs = claudeQuery.reinitialize ? yield* this.#gatewayListWaitMs(options.env) : 0;
    this.#lateModelsWaitMs = waitMs;
    if (waitMs === 0) return { models, late: null };
    const late = Effect.sleep(waitMs).pipe(
      Effect.andThen(read(async () => (await claudeQuery.reinitialize?.())?.models ?? [])),
      Effect.flatMap((listed) =>
        Effect.sync(() => {
          if (listed.length === 0 || isDeepStrictEqual(listed, models)) return;
          this.#lateModels = { models: listed, listedAt: Date.now() };
          this.emit("notification", { method: CLAUDE_MODELS_LISTED, params: {} });
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => queryLogger.warn("Claude did not list the models of its gateway.", { error: error.cause })),
      ),
    );
    return { models, late };
  });

  readonly startsWorkspaceSandbox = Effect.fn("ClaudeAgentClient.startsWorkspaceSandbox")(
    function* (this: ClaudeAgentClient): Effect.fn.Return<boolean, ProviderClientOperationError, Scope.Scope> {
      const stderr = new ClaudeStderrTail(this.#sdkLaunch.throughWrapper);
      const options = yield* this.#probeOptionsEffect(stderr);
      const sandbox = yield* claudeWorkspaceSandbox([]);
      const settingSources = claudeSettingSources({ workspaceOnly: true }, this.#userSetup());
      const input = new AsyncMessageQueue();
      const claudeQuery = yield* Effect.acquireRelease(
        providerSync(() =>
          this.#createQuery({ prompt: input, options: { ...options, settingSources, settings: { sandbox } } }),
        ),
        (started) =>
          Effect.sync(() => {
            input.close();
            started.close();
          }),
      );
      const started = providerCall(() => stderr.explain(claudeQuery.initializationResult?.() ?? Promise.resolve()));
      return yield* started.pipe(
        Effect.as(true),
        Effect.timeoutOrElse({ duration: CLAUDE_SANDBOX_CHECK_MS, orElse: () => Effect.succeed(true) }),
      );
    },
    Effect.scoped,
    Effect.catch((failure) => Effect.succeed(!CLAUDE_SANDBOX_REFUSED.test(String(failure.cause)))),
    Effect.interruptible,
  ).bind(this);

  readonly #readUsageEffect = Effect.fn("ClaudeAgentClient.readUsage")(function* (
    this: ClaudeAgentClient,
    model: string | null,
    timeoutMs: number,
  ): Effect.fn.Return<AccountRateLimitsReadResult, ProviderClientOperationError, Scope.Scope> {
    const stderr = new ClaudeStderrTail(this.#sdkLaunch.throughWrapper);
    const options = yield* this.#probeOptionsEffect(stderr);
    const log = yield* openClaudeUsageLog(this.#stateDirectory);
    const input = new AsyncMessageQueue();
    const claudeQuery = yield* providerSync(() =>
      this.#createQuery({
        prompt: input,
        options: log ? { ...options, debugFile: log.file } : options,
      }),
    );
    return yield* Effect.gen({ self: this }, function* () {
      const readUsage = claudeQuery.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
      if (!readUsage) return { rateLimits: null, rateLimitsByLimitId: null };
      const usage = yield* providerCall(() =>
        stderr.explain(readUsage.call(claudeQuery, { skipBehaviors: true })),
      ).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () => Effect.fail(providerFailure(new RequestTimeoutError("Claude", "account/rateLimits/read"))),
        }),
      );
      if (isDynamicRecord(usage) && usage.rate_limits_available === true && !isDynamicRecord(usage.rate_limits))
        return yield* providerFailure(
          new UsageReadFailed("Claude could not read the plan usage.", null, log ? yield* log.cause : null),
        );
      const rateLimits = yield* providerSync(() => claudeRateLimits(usage, model));
      const signedInEmail = yield* providerCall(() => claudeQuery.initializationResult?.()).pipe(
        Effect.map(claudeSignedInEmail),
        Effect.orElseSucceed(() => undefined),
      );
      return signedInEmail ? { ...rateLimits, signedInEmail } : rateLimits;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          input.close();
          claudeQuery.close();
        }),
      ),
    );
  }, Effect.scoped);

  readonly #readAccountEffect = Effect.fn("ClaudeAgentClient.readAccount")(function* (
    this: ClaudeAgentClient,
    requestTimeoutMs = 0,
  ): Effect.fn.Return<AccountReadResult, ProviderClientOperationError> {
    const timeoutMs = Math.max(requestTimeoutMs, AUTH_STATUS_TIMEOUT_MS);
    let status = yield* this.#readAuthStatusEffect(false, timeoutMs);
    const onApiKey = yield* this.#movesToApiKey(status);
    if (onApiKey) status = yield* this.#readAuthStatusEffect(true, timeoutMs);
    this.#onApiKey = onApiKey && status.loggedIn === true;
    this.#accountRead = true;
    this.#cliApiKey = status.loggedIn === true && !this.#onApiKey && (yield* this.#billsOwnApiKey(status));
    this.#tokenVariable = yield* this.#readTokenVariable(status);
    if (status.loggedIn !== true) return { account: null, requiresOpenaiAuth: false };
    const apiHost = yield* this.#accountApiHost();
    return {
      account: {
        type: this.#onApiKey
          ? CLAUDE_API_KEY_ACCOUNT_TYPE
          : this.#cliApiKey
            ? CLAUDE_CLI_API_KEY_ACCOUNT_TYPE
            : "claude",
        email: isString(status.email) ? status.email : null,
        planType: isString(status.subscriptionType) ? status.subscriptionType : null,
        organization: isString(status.orgId) ? status.orgId : null,
        ...(apiHost ? { apiHost } : {}),
      },
      requiresOpenaiAuth: false,
    };
  });

  readonly #accountApiHost = Effect.fn("ClaudeAgentClient.accountApiHost")(function* (this: ClaudeAgentClient) {
    const openBotEnvironment = this.#environment(false);
    const environment = { ...claudeEnvironment(this.#cli), ...openBotEnvironment };
    const settings = yield* readClaudeSettingsFile(join(this.#configDirectory(), "settings.json"));
    const openBotReplacesSettings = !this.#userSetup() && Boolean(openBotEnvironment.ANTHROPIC_BASE_URL);
    return customClaudeApiHost(
      openBotReplacesSettings
        ? environment.ANTHROPIC_BASE_URL
        : (settingsBaseUrl(settings) ?? environment.ANTHROPIC_BASE_URL),
    );
  });

  readonly #billsOwnApiKey = Effect.fn("ClaudeAgentClient.billsOwnApiKey")(function* (
    this: ClaudeAgentClient,
    status: DynamicRecord,
  ) {
    if (status.apiKeySource !== "ANTHROPIC_API_KEY" && status.apiKeySource !== "apiKeyHelper") return false;
    if (status.apiProvider !== undefined && status.apiProvider !== "firstParty") return false;
    if (status.authMethod !== "api_key" && status.authMethod !== "api_key_helper") return false;
    const environment = { ...claudeEnvironment(this.#cli), ...this.#environment(false) };
    if (this.#environment(false).ANTHROPIC_API_KEY || environment.ANTHROPIC_BASE_URL) return false;
    const settings = yield* readClaudeSettingsFile(
      join(environment.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json"),
    );
    return !(isDynamicRecord(settings.env) && settings.env.ANTHROPIC_BASE_URL);
  });

  readonly #readTokenVariable = Effect.fn("ClaudeAgentClient.readTokenVariable")(function* (
    this: ClaudeAgentClient,
    status: DynamicRecord,
  ) {
    if (status.loggedIn !== true || status.authMethod !== "oauth_token") return null;
    const setting = this.#environment(false);
    const environment = { ...claudeEnvironment(this.#cli), ...setting };
    const settings = yield* readClaudeSettingsFile(
      join(environment.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json"),
    );
    const file = isDynamicRecord(settings.env) ? settings.env : {};
    if (file.ANTHROPIC_AUTH_TOKEN || environment.ANTHROPIC_AUTH_TOKEN) return null;
    if (file.CLAUDE_CODE_OAUTH_TOKEN) return "environment";
    if (setting.CLAUDE_CODE_OAUTH_TOKEN) return "setting";
    return environment.CLAUDE_CODE_OAUTH_TOKEN ? "environment" : null;
  });

  readonly #movesToApiKey = Effect.fn("ClaudeAgentClient.movesToApiKey")(function* (
    this: ClaudeAgentClient,
    status: DynamicRecord,
  ) {
    if (status.loggedIn === true || !this.#fallbackApiKey?.()) return false;
    return !(yield* claudeRemembersSignIn({ ...claudeEnvironment(this.#cli), ...this.#environment(false) }));
  });

  readonly #decideApiKey = Effect.fn("ClaudeAgentClient.decideApiKey")(function* (this: ClaudeAgentClient) {
    if (this.#accountRead || !this.#fallbackApiKey?.()) return;
    const last = lastAuthStatuses.get(this.#environment(false).CLAUDE_CONFIG_DIR ?? "");
    if (last) this.#onApiKey = yield* this.#movesToApiKey(last);
  });

  readonly #readAuthStatusEffect = Effect.fn("ClaudeAgentClient.readAuthStatus")(function* (
    this: ClaudeAgentClient,
    withApiKey: boolean,
    timeoutMs: number,
  ): Effect.fn.Return<DynamicRecord, ProviderClientOperationError> {
    if (!withApiKey && !this.onRunner) {
      const environment = { ...claudeEnvironment(this.#cli), ...this.#environment(false) };
      const savedApiKey = this.#savedApiKey?.();
      const stored = yield* savedApiKey
        ? readClaudeSavedKeySignIn(environment, savedApiKey)
        : readClaudeStoredSignIn(environment);
      if (Option.isSome(stored)) {
        lastAuthStatuses.set(this.#environment(false).CLAUDE_CONFIG_DIR ?? "", stored.value);
        return stored.value;
      }
    }
    let stdout: unknown;
    let failure: unknown = null;
    const target = cliSpawnTarget(this.#cli.executable, ["auth", "status", "--json"]);
    const env = { ...claudeEnvironment(this.#cli), ...this.#environment(withApiKey) };
    const launchProcess = this.onRunner ? this.#launchProcess : undefined;
    try {
      ({ stdout } = providerResult(
        yield* Effect.result(
          launchProcess
            ? launchedProcessOutput(launchProcess, {
                command: target.command,
                args: target.args,
                env,
                timeoutMs,
                maxBuffer: 64 * 1024,
              }).pipe(toProviderClientOperationError)
            : providerCall(() =>
                execFileAsync(target.command, target.args, {
                  timeout: timeoutMs,
                  maxBuffer: 64 * 1024,
                  windowsVerbatimArguments: target.windowsVerbatimArguments,
                  env,
                }),
              ),
        ),
      ));
    } catch (error) {
      failure = error;
      stdout = isRecord(error) ? error.stdout : undefined;
    }
    const status = parseAuthStatus(stdout);
    if (status && (failure === null || status.loggedIn === false)) {
      if (!withApiKey) lastAuthStatuses.set(this.#environment(false).CLAUDE_CONFIG_DIR ?? "", status);
      return status;
    }
    if (isDynamicRecord(failure) && failure.killed === true)
      return yield* providerFailure(new RequestTimeoutError("Claude", "account/read"));
    if (failure !== null) return yield* providerFailure(failure);
    queryLogger.warn("Claude exited signed in with an unreadable sign-in status.", {
      outputLength: isString(stdout) ? stdout.length : null,
    });
    const last = withApiKey ? null : lastAuthStatuses.get(this.#environment(false).CLAUDE_CONFIG_DIR ?? "");
    return last?.loggedIn === true ? last : { loggedIn: true };
  });

  #usesApiKey(): boolean {
    return (
      this.#cliApiKey ||
      Boolean({ ...claudeEnvironment(this.#cli), ...this.#environment(this.#onApiKey) }.ANTHROPIC_API_KEY)
    );
  }

  #credentialRefusal(error: string, folderMessage: string | null): CredentialRefusal | null {
    const provider = agentProviderName("claude");
    if (this.#onApiKey)
      return { kind: "saved-key", reason: sourceText("error.provider.accountKeySignedOut", { provider }) };
    if (this.#usesApiKey())
      return { kind: "variable", reason: sourceText("error.provider.claudeExternalApiKeyRefused") };
    if (this.#tokenVariable)
      return {
        kind: "variable",
        reason: sourceText(
          this.#tokenVariable === "setting"
            ? "error.provider.claudeEnvTokenRefusedSetting"
            : "error.provider.claudeEnvTokenRefused",
        ),
      };
    return this.#onClaudeAccount() || CLAUDE_NOT_LOGGED_IN.test(error)
      ? { kind: "sign-in", reason: folderMessage ?? sourceText("error.provider.signInExpired", { provider }) }
      : null;
  }

  #onClaudeAccount(): boolean {
    const last = lastAuthStatuses.get(this.#environment(false).CLAUDE_CONFIG_DIR ?? "");
    return last?.loggedIn === true && last.authMethod === "claude.ai";
  }

  #environment(withApiKey: boolean, agentId?: string | null): Readonly<Record<string, string>> {
    const key = withApiKey ? this.#fallbackApiKey?.() : null;
    return { ...this.#agentEnvironment?.(undefined, agentId ?? undefined), ...(key ? { ANTHROPIC_API_KEY: key } : {}) };
  }

  #holdsReplacedApiKey(runtime: ThreadRuntime): boolean {
    const usesKey = runtime.apiKey !== undefined || this.#onApiKey;
    return usesKey && runtime.apiKey !== this.#environment(true).ANTHROPIC_API_KEY;
  }

  #compactWindowOf(config: ThreadConfig): number | null {
    return this.#compactWindow(config.agentId ?? undefined);
  }

  #restartReason(runtime: ThreadRuntime): "api-key-change" | "compact-window-default" | null {
    if (this.#holdsReplacedApiKey(runtime)) return "api-key-change";
    return runtime.appliedCompactWindow !== null && this.#compactWindowOf(runtime.config) === null
      ? "compact-window-default"
      : null;
  }

  readonly #wakeForTurn = Effect.fn("ClaudeAgentClient.wakeForTurn")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const runtime = this.#threads.get(threadId);
    const reason = runtime ? this.#restartReason(runtime) : null;
    if (
      runtime &&
      reason &&
      !runtime.activeTurn &&
      !runtime.starting &&
      !runtime.awaitsResultTurn &&
      runtime.unreadSteers.size === 0 &&
      claudeReleasePolicy(runtime) === "idle"
    ) {
      queryLogger.info("Restarting a Claude query.", { reason, count: ++this.#queryRestarts });
      yield* this.#threads.releaseNow(runtime);
      if (runtime.consume) yield* Fiber.await(runtime.consume);
    }
    yield* this.#threads.wake(threadId).pipe(toProviderClientOperationError);
  });

  readonly #resumeThread = Effect.fn("ClaudeAgentClient.resumeThread")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    config: ThreadConfig,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    for (;;) {
      yield* this.#threads.opened(threadId);
      const current = this.#threads.get(threadId);
      if (current && threadConfigKey(current.config, true) === threadConfigKey(config, true)) {
        current.config.writeAreas = config.writeAreas;
        return;
      }
      if (current) {
        if (current.activeTurn)
          return yield* providerFailure(
            current.activeTurn.unprompted
              ? this.#turnActiveError(current.activeTurn)
              : new Error(sourceText("error.provider.claudeTurnActive")),
          );
        if (threadConfigKey(current.config, false) === threadConfigKey(config, false)) {
          current.config.writeAreas = config.writeAreas;
          return;
        }
        queryLogger.info("Restarting a Claude query.", {
          reason: "configuration-change",
          count: ++this.#queryRestarts,
        });
        yield* this.#threads.close(current).pipe(toProviderClientOperationError);
        continue;
      }
      if (
        yield* this.#threads
          .opening(threadId, () => this.#reopenThread(threadId, config))
          .pipe(toProviderClientOperationError)
      )
        return;
    }
  });

  readonly #reopenThread = Effect.fn("ClaudeAgentClient.reopenThread")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    config: ThreadConfig,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const drop = yield* this.#readTurnDrop(threadId);
    if (drop && (yield* this.#startDroppingThread(threadId, config, drop))) return;
    if (drop) {
      yield* this.#forgetTurnDrop(threadId);
      yield* this.#forgetRemovedWork(threadId);
    }
    yield* this.#startThread(threadId, config, true);
  });

  readonly #startDroppingThread = Effect.fn("ClaudeAgentClient.startDroppingThread")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    config: ThreadConfig,
    drop: ClaudeTurnDrop,
  ): Effect.fn.Return<boolean, ProviderClientOperationError> {
    yield* this.#startThread(threadId, config, true, drop);
    const runtime = this.#threads.get(threadId);
    if (!runtime) return false;
    const accepted = yield* providerCall(() => runtime.query.initializationResult?.() ?? Promise.resolve()).pipe(
      Effect.timeout(CLAUDE_TURN_DROP_TIMEOUT),
      Effect.as(true),
      Effect.catch((error) => {
        queryLogger.warn("Claude kept a refused message in its session.", {
          threadId,
          error: redactText(String(error.cause ?? error)),
        });
        return Effect.succeed(false);
      }),
    );
    if (accepted) {
      runtime.verifyingDrop = false;
      return true;
    }
    yield* this.#threads.close(runtime).pipe(toProviderClientOperationError);
    return false;
  });

  readonly #dropRefusedTurn = Effect.fn("ClaudeAgentClient.dropRefusedTurn")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    turnId: string,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const runtime = yield* providerSync(() => this.#requireThread(threadId));
    for (let wait = 0; runtime.activeTurn?.id === turnId && wait < CLAUDE_TURN_DROP_YIELDS; wait += 1)
      yield* Effect.yieldNow;
    const refused = runtime.refusedTurn;
    if (refused?.turnId !== turnId || runtime.activeTurn || !runtime.config.persistSession)
      return yield* providerFailure(new Error("Claude has no refused message to drop."));
    if (runtime.backgroundTasks > 0 || runtime.awaitsResultTurn)
      return yield* providerFailure(new Error("Claude keeps the refused message while background work runs."));
    yield* this.#threads.releaseNow(runtime);
    if (runtime.consume) yield* Fiber.await(runtime.consume);
    const anchor = yield* claudeTranscriptParent(
      threadId,
      runtime.config.cwd,
      refused.promptUuid,
      this.#historyOptions,
    ).pipe(Effect.catch(() => Effect.succeed(null)));
    if (anchor !== null && refused.hadWork) yield* this.#saveRemovedWork(threadId);
    if (anchor !== null)
      yield* this.#saveTurnDrop(threadId, { resumeSessionAt: anchor, resumeDropsTurn: refused.promptUuid });
    yield* this.#threads.wake(threadId).pipe(toProviderClientOperationError);
    if (!this.#turnDrops.has(threadId))
      return yield* providerFailure(
        new Error(
          anchor === null
            ? "Claude has no earlier entry for the refused message."
            : "Claude did not accept the drop of the refused message.",
        ),
      );
    yield* this.discardPreparedCompaction(threadId);
    this.#turnContext.resend(threadId);
    this.#turnContext.forgetUserLanguage(threadId);
  });

  #turnDropFile(threadId: string): string | null {
    return this.#stateDirectory ? join(this.#stateDirectory, "claude-turn-drops", `${threadId}.json`) : null;
  }

  #removedWorkFile(threadId: string): string | null {
    return this.#stateDirectory ? join(this.#stateDirectory, "claude-turn-drops", `${threadId}.removed-work`) : null;
  }

  #workRemoved(threadId: string): boolean {
    const file = this.#removedWorkFile(threadId);
    return file !== null && existsSync(file);
  }

  readonly #saveRemovedWork = Effect.fn("ClaudeAgentClient.saveRemovedWork")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ) {
    const file = this.#removedWorkFile(threadId);
    if (!file) return;
    yield* providerCall(async () => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, "", { mode: 0o600 });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          queryLogger.warn("OpenBot could not save the note about removed Claude work.", {
            error: redactText(String(error)),
          }),
        ),
      ),
    );
  });

  #forgetRemovedWork(threadId: string) {
    const file = this.#removedWorkFile(threadId);
    return file ? providerCall(() => rm(file, { force: true })).pipe(Effect.ignore) : Effect.void;
  }

  readonly #saveTurnDrop = Effect.fn("ClaudeAgentClient.saveTurnDrop")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    drop: ClaudeTurnDrop,
  ) {
    this.#turnDrops.set(threadId, drop);
    const file = this.#turnDropFile(threadId);
    if (!file) return;
    yield* providerCall(async () => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(file, JSON.stringify(drop), { mode: 0o600 });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          queryLogger.warn("OpenBot could not save the drop of a refused Claude message.", {
            error: redactText(String(error)),
          }),
        ),
      ),
    );
  });

  readonly #readTurnDrop = Effect.fn("ClaudeAgentClient.readTurnDrop")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ) {
    const known = this.#turnDrops.get(threadId);
    const file = this.#turnDropFile(threadId);
    if (known || !file) return known ?? null;
    const drop = yield* providerCall(async () => Option.getOrNull(decodeTurnDrop(await readFile(file, "utf8")))).pipe(
      Effect.catch(() => Effect.succeed(null)),
    );
    if (drop) this.#turnDrops.set(threadId, drop);
    return drop;
  });

  readonly #forgetTurnDrop = Effect.fn("ClaudeAgentClient.forgetTurnDrop")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ) {
    if (!this.#turnDrops.delete(threadId)) return;
    const file = this.#turnDropFile(threadId);
    if (file) yield* providerCall(() => rm(file, { force: true })).pipe(Effect.ignore);
  });

  readonly #startThread = Effect.fn("ClaudeAgentClient.startThread")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    config: ThreadConfig,
    resume: boolean,
    drop: ClaudeTurnDrop | null = null,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    if (resume && this.#missingSessions.has(threadId))
      return yield* providerFailure(new MissingClaudeSessionError(threadId));
    yield* this.#decideApiKey();
    const input = new AsyncMessageQueue();
    const appliedEffort = this.#resolveEffort(config.model, config.effort);
    const canUseTool: CanUseTool = (toolName, toolInput, options) =>
      runCauseEffect(
        Effect.gen({ self: this }, function* () {
          if (config.profileGeneration) return { behavior: "deny", message: "Profile generation has no tools." };
          if (config.readOnly && CLAUDE_READ_ONLY_TOOLS.has(toolName))
            return { behavior: "deny", message: "Read-only subagent cannot modify files or run shell commands." };
          if (config.workspaceOnly) {
            const excluded = yield* claudeWriteInExcluded(toolName, toolInput, config.cwd, config.excludedFolders);
            if (excluded) return { behavior: "deny", message: claudeExcludedWriteMessage(excluded) };
            const outside = yield* claudeWriteOutsideRoots(
              toolName,
              toolInput,
              config.cwd,
              config.additionalDirectories,
              config.writeAreas,
            );
            if (outside)
              return yield* this.#requestWriteApprovalEffect(
                threadId,
                outside,
                toolInput,
                options.toolUseID ?? randomUUID(),
              );
          }
          if (toolName === "ExitPlanMode")
            return yield* this.#requestPlanApprovalEffect(
              threadId,
              toolInput,
              options.toolUseID ?? randomUUID(),
              options.signal,
            );
          if (toolName !== "AskUserQuestion") {
            return { behavior: "allow", updatedInput: toolInput } satisfies PermissionResult;
          }
          return yield* this.#requestUserInputEffect(threadId, toolInput, options.toolUseID ?? randomUUID());
        }),
      );
    const onElicitation: OnElicitation = (request, { signal }) =>
      runCauseEffect(this.#requestElicitationEffect(threadId, request, signal));
    const usable = config.profileGeneration
      ? null
      : yield* usableMcpServers(
          sessionMcpServers(this.#mcpServers, config),
          this.#mcpToolRuntimes?.(),
          this.#mcpEndpoint,
          config.agentId,
        ).pipe(toProviderClientOperationError);
    const handoff = usable ? claudeMcpServers(usable, CLAUDE_MCP_USER_AGENT, true) : null;
    const stateDirectory = this.#stateDirectory;
    const userSetup = !config.profileGeneration && this.#userSetup();
    const skillPlugin =
      config.workspaceOnly && stateDirectory && !this.onRunner
        ? yield* claudeWorkspaceSkillPlugin(stateDirectory, config.cwd).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                queryLogger.warn("Claude starts without the skills in the workspace .claude/skills.", {
                  error: error.cause,
                });
                return null;
              }),
            ),
          )
        : null;
    const configDirectory = this.#configDirectory();
    yield* clearClaudeNeedsAuthMarks(
      configDirectory,
      usable?.flatMap((server) =>
        server.url ||
        (!config.workspaceOnly && (server.workingDirectory || server.config.id !== COMPUTER_USE_MCP_SERVER_ID))
          ? [server.config.name]
          : [],
      ) ?? [],
    );
    const userSettingsFile = yield* readClaudeSettingsFile(join(configDirectory, "settings.json"));
    const signInSettings: Settings = userSetup
      ? {}
      : withWorkspaceRoute(
          withoutReplacedGateway(claudeSignInSettings(userSettingsFile), this.#agentEnvironment?.()),
          yield* readClaudeWorkspaceRoute(config.claudeSettingsFolder),
          this.#userSetup(),
        );
    const homeSkillPlugin =
      stateDirectory && userSetup
        ? yield* claudeHomeSkillPlugin(stateDirectory, configDirectory, config.cwd).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                queryLogger.warn("Claude starts without the skills in ~/.agents/skills.", { error: error.cause });
                return null;
              }),
            ),
          )
        : null;
    const homeSetup = userSetup ? yield* this.#homeSetupEffect() : null;
    const sideloadFlagsRefused = this.#sideloadFlagsRefused;
    const skillPlugins = [skillPlugin, homeSkillPlugin, ...(homeSetup?.plugins ?? [])].filter(
      (plugin) => plugin !== null,
    );
    const plugins = sideloadFlagsRefused ? [] : skillPlugins;
    const launchPath = yield* cliLaunchPath(this.#cli.executable, this.#cli.source);
    const openBotServers =
      handoff && !config.delegatedSubagent
        ? this.#createOpenBotServers(threadId, config.channelTools, config.directTools)
        : {};
    const nodeOptions = this.#agentEnvironment?.().NODE_OPTIONS;
    const compactWindow = this.#compactWindowOf(config);
    const pinnedEnvironment: Record<string, string> = {
      ...(nodeOptions ? { NODE_OPTIONS: nodeOptions } : {}),
      ...(compactWindow === null ? {} : compactWindowEnvironment(compactWindow)),
    };
    const pinnedSettings: Settings = Object.keys(pinnedEnvironment).length > 0 ? { env: pinnedEnvironment } : {};
    const settingSources = claudeSettingSources(config, userSetup);
    const unproxiedHttpServers = new Set(
      usable?.flatMap((server) =>
        server.error === undefined &&
        server.config.transport === "http" &&
        !server.proxied &&
        server.config.id !== GITHUB_CONNECTOR_MCP_SERVER_ID
          ? [server.config.name]
          : [],
      ) ?? [],
    );
    const hasPlainStdioServers =
      handoff !== null &&
      !config.workspaceOnly &&
      Object.entries(handoff.servers).some(
        ([name, server]) => server.type === "stdio" && !server.cwd && name !== COMPUTER_USE_MCP_SERVER_NAME,
      );
    const signedInServers = new Set(
      usable?.filter((server) => server.proxied && server.signInEnded?.() !== true).map(({ config }) => config.name),
    );
    const refusedTools = usable ? yield* this.#mcpToolCheck.httpToolFilters(usable) : [];
    const hasMcpServerRules =
      (refusedTools.length > 0 || unproxiedHttpServers.size > 0 || signedInServers.size > 0 || hasPlainStdioServers) &&
      (yield* claudeHasMcpServerRules(config.cwd, configDirectory, settingSources));
    const leftOutTools = refusedTools.length > 0 && !hasMcpServerRules ? refusedTools : [];
    const toolFilters = claudeLeavesOutRefusedTools(this.#cli.version) ? [] : leftOutTools;
    const boundedHttpServers = hasMcpServerRules ? new Set<string>() : unproxiedHttpServers;
    if (hasMcpServerRules) signedInServers.clear();
    const relayPlainStdio = !hasMcpServerRules;
    const relaysStdio =
      handoff !== null &&
      !config.workspaceOnly &&
      Object.entries(handoff.servers).some(
        ([name, server]) =>
          server.type === "stdio" &&
          (Boolean(server.cwd) || (relayPlainStdio && name !== COMPUTER_USE_MCP_SERVER_NAME)),
      );
    const usesLocalMcpRelay =
      toolFilters.length > 0 || boundedHttpServers.size > 0 || signedInServers.size > 0 || relaysStdio;
    const openBotEnvironment = this.#environment(this.#onApiKey, config.agentId);
    const cliEnvironment: NodeJS.ProcessEnv = {
      ...claudeEnvironment(this.#cli),
      ...cliPathEnvironment(launchPath ? { launchPath } : {}),
      ...openBotEnvironment,
      ...(config.outputSchema ? { CLAUDE_CODE_ENABLE_FINE_GRAINED_TOOL_STREAMING: "1" } : {}),
    };
    const {
      settings: openBotSettings,
      firstPartyApi,
      customApiHost,
      accountSetsApiHost,
      showsReasoning,
    } = config.profileGeneration
      ? {
          settings: {},
          firstPartyApi: CLAUDE_OTHER_API_VARIABLES.every(
            (name) => !(signInSettings.env?.[name] ?? cliEnvironment[name]),
          ),
          customApiHost: customClaudeApiHost(
            signInSettings.env?.ANTHROPIC_BASE_URL ?? cliEnvironment.ANTHROPIC_BASE_URL,
          ),
          accountSetsApiHost: false,
          showsReasoning: false,
        }
      : yield* claudeFlagSettings(
          userSetup ? userSettingsFile : { ...userSettingsFile, env: signInSettings.env ?? {} },
          configDirectory,
          config.cwd,
          settingSources,
          cliEnvironment,
          config.excludedInstructionFiles,
          usesLocalMcpRelay,
        );
    const openBotFlagEnvironment = { ...openBotSettings.env, ...pinnedSettings.env };
    const flagSettings: Settings = {
      ...openBotSettings,
      ...(openBotSettings.env || pinnedSettings.env ? { env: openBotFlagEnvironment } : {}),
    };
    const sandbox = config.workspaceOnly
      ? yield* claudeWorkspaceSandbox(config.additionalDirectories, config.excludedFolders, config.writeAreas)
      : null;
    const homeHooks = homeSetup?.hooks ?? null;
    const settingsFile =
      Object.keys(signInSettings).length > 0 || homeHooks
        ? stateDirectory
          ? yield* writeClaudeFlagSettings(
              stateDirectory,
              threadId,
              {
                ...signInSettings,
                ...openBotSettings,
                env: { ...signInSettings.env, ...openBotFlagEnvironment },
                ...(sandbox ? { sandbox } : {}),
              },
              homeHooks,
            ).pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  queryLogger.warn("Claude starts without the sign-in settings and hooks of its settings file.", {
                    error: error.cause,
                  });
                  return null;
                }),
              ),
            )
          : null
        : null;
    const mcpRelays: ClaudeMcpRelay[] = [];
    const lostServer = (name: string, error: string) => {
      if (!this.#connecting.has(threadId)) this.#emitMcpStartFailures(config, [{ name, error }], [name]);
    };
    const remembers = (name: string, url: string, headers: Record<string, string>) =>
      boundedHttpServers.has(name) || signedInServers.has(name)
        ? {
            key: rememberedServerKey(url, headers, [this.#cli.version, config.agentId]),
            failed: (error: string) => lostServer(name, error),
          }
        : undefined;
    const closeMcpRelays = closeClaudeMcpRelays(mcpRelays);
    const relayedServers =
      handoff && !config.workspaceOnly
        ? yield* relayClaudeStdioMcpServers(
            handoff.servers,
            config.cwd,
            relayPlainStdio,
            {
              ...claudeEnvironment(this.#cli),
              ...cliPathEnvironment(launchPath ? { launchPath } : {}),
              ...this.#environment(false, config.agentId),
            },
            this.#launchProcess,
            mcpRelays,
            lostServer,
          ).pipe(Effect.onError(() => closeMcpRelays))
        : handoff?.servers;
    const filteredServers =
      relayedServers &&
      (yield* filterClaudeMcpTools(relayedServers, toolFilters, boundedHttpServers, mcpRelays, remembers).pipe(
        Effect.onError(() => closeMcpRelays),
      ));
    const claudeServers = filteredServers && withSavedCommandNames(filteredServers, usable ?? []);
    const mcpConfigFile =
      claudeServers && stateDirectory && !sideloadFlagsRefused && Object.keys(claudeServers).length > 0
        ? yield* writeClaudeMcpConfig(stateDirectory, threadId, claudeServers).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                queryLogger.warn("Claude gets its MCP servers on the command line.", { error: error.cause });
                return null;
              }),
            ),
          )
        : null;
    const removeQueryFiles = Effect.all([
      removeClaudeQueryFile(mcpConfigFile),
      removeClaudeQueryFile(settingsFile),
      closeMcpRelays,
    ]);
    if (!this.#running) {
      yield* removeQueryFiles;
      return yield* this.#stoppedBeforeStart();
    }
    if (handoff)
      this.#reportMcpDrops?.(this.provider, [...handoff.dropped, ...leftOutTools.map((filter) => filter.drop)]);
    const mcpServers = claudeServers
      ? { ...(mcpConfigFile || sideloadFlagsRefused ? {} : claudeServers), ...openBotServers }
      : {};
    const extraArgs: Record<string, string | null> = {
      ...(claudeTakesPromptSnapshotFlag(this.#cli.version) ? { "system-prompt-snapshot": "off" } : {}),
      ...(mcpConfigFile ? { "mcp-config": mcpConfigFile.path } : {}),
      ...(showsReasoning ? { "thinking-display": "summarized" } : {}),
    };
    const stderr = new ClaudeStderrTail(this.#sdkLaunch.throughWrapper);
    const modelSdkValues = this.#modelSdkValues;
    const queryOptions: Options = {
      cwd: config.cwd,
      pathToClaudeCodeExecutable: this.#sdkLaunch.executable,
      ...this.#claudeProcessSpawner(stderr),
      ...(config.model ? { model: this.#sdkModel(config.model, modelSdkValues) } : {}),
      ...(appliedEffort ? { effort: appliedEffort } : {}),
      ...(resume ? { resume: threadId, ...drop } : { sessionId: threadId, title: CLAUDE_SESSION_TITLE }),
      systemPrompt: config.profileGeneration
        ? config.developerInstructions
        : {
            type: "preset",
            preset: "claude_code",
            append: config.developerInstructions,
            excludeDynamicSections: true,
          },
      ...(Object.keys(extraArgs).length ? { extraArgs } : {}),
      ...(config.outputSchema ? { outputFormat: { type: "json_schema", schema: config.outputSchema } } : {}),
      ...(suggestsPrompts(config) ? { promptSuggestions: true } : {}),
      ...(config.profileGeneration
        ? { tools: [] }
        : {
            disallowedTools: [
              ...CLAUDE_NATIVE_SCHEDULING,
              ...CLAUDE_DUPLICATE_TOOLS,
              ...CLAUDE_HOST_TOOLS,
              ...(config.delegatedSubagent ? CLAUDE_SUBAGENT_DISALLOWED : []),
              ...(config.readOnly ? CLAUDE_READ_ONLY_DISALLOWED : []),
            ],
          }),
      settingSources,
      strictMcpConfig: true,
      permissionMode: "default",
      includePartialMessages: true,
      persistSession: config.persistSession,
      additionalDirectories: config.additionalDirectories,
      canUseTool,
      onElicitation,
      ...(settingsFile
        ? { settings: settingsFile.path }
        : Object.keys(flagSettings).length > 0
          ? { settings: flagSettings }
          : {}),
      ...(sandbox && !settingsFile ? { sandbox } : {}),
      ...this.#queryHooks(config, threadId, settingSources),
      ...(config.workspaceOnly ? { managedSettings: CLAUDE_WORKSPACE_MANAGED_SETTINGS } : {}),
      ...(plugins.length ? { plugins } : {}),
      mcpServers,
      env: {
        ...withClaudeClientLabels(cliEnvironment),
        ...(handoff ? claudeMcpStartupEnvironment(cliEnvironment, resume) : {}),
        ...(config.shortPromptCache ? shortPromptCacheEnvironment(cliEnvironment) : {}),
        ...(config.promptCache ? {} : { DISABLE_PROMPT_CACHING: "1" }),
        CLAUDE_CODE_ENABLE_TODO_TOOLS: "1",
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        ...(handoff ? { CLAUDE_CODE_TERMINAL_MCP_TOOLS: claudeTerminalTools(config.channelTools).join(",") } : {}),
      },
    };
    const claudeQuery = yield* startInOwnTurn(
      Effect.suspend(() =>
        this.#running
          ? providerSync(() => this.#createQuery({ prompt: input, options: queryOptions }))
          : this.#stoppedBeforeStart(),
      ),
    ).pipe(
      Effect.tap((started) =>
        providerCall(() => stderr.startRefusal()).pipe(
          Effect.flatMap((refusal) => {
            if (!refusal) return Effect.void;
            started.close?.();
            return Effect.fail(providerFailure(refusal));
          }),
        ),
      ),
      Effect.onError(() => removeQueryFiles),
    );
    const runtime: ThreadRuntime = {
      id: threadId,
      firstPartyApi,
      customApiHost,
      showsReasoning,
      apiKey: openBotEnvironment.ANTHROPIC_API_KEY,
      accountSetsApiHost,
      usageCounterId: `claude-session:${threadId}`,
      usageCost: 0,
      resumedUsage: resume,
      restartedModels: resume && (drop || !claudeRestoresUsageTotals(this.#cli.version)) ? new Set() : null,
      contextRequest: 0,
      liveContext: null,
      compacting: false,
      config,
      modelSdkValues,
      queryOptions,
      appliedEffort,
      appliedFastMode: undefined,
      appliedPromptSuggestions: undefined,
      appliedCompactWindow: compactWindow,
      flagEnvironment: { ...(settingsFile ? signInSettings.env : {}), ...openBotFlagEnvironment },
      fastModeDisabledReason: null,
      input,
      query: claudeQuery,
      cancelsQueuedOnStop: false,
      activeTurn: null,
      consume: null,
      idleRelease: null,
      idleSince: 0,
      plan: newClaudePlanState(),
      subagents: newSubagentState(),
      backgroundTasks: 0,
      backgroundRoster: [],
      unreportedTasks: [],
      userStoppedTasks: new Set(),
      awaitsResultTurn: false,
      taskTurns: new Map(),
      endedTaskTurns: [],
      endedTaskReports: [],
      subagentLimit: null,
      lastOutputAt: Date.now(),
      answered: false,
      startHooks: new Set(),
      promptIds: (resume && this.#takenPrompts.get(threadId)) || new Set<string>(),
      nextTurnId: null,
      unreadSteers: new Map(),
      steers: Semaphore.makeUnsafe(1),
      modelChanges: Semaphore.makeUnsafe(1),
      nextModel: null,
      modelUnconfirmed: false,
      streamMessage: {
        id: null,
        sendsUpdates: false,
        thinkingBlocks: new Map<number, string>(),
        answerNotices: new ClaudeTaskNoticeFilter(),
      },
      mcpConfigFile,
      settingsFile,
      closeMcpRelays,
      stderr,
      refusedTurn: null,
      lastCompletedTurnId: null,
      verifyingDrop: drop !== null,
      mcpRecovery:
        handoff && Object.keys(handoff.servers).length > 0
          ? {
              servers: new Set(Object.keys(handoff.servers)),
              direct: new Map(
                usable?.flatMap((server) =>
                  server.url && !server.proxied ? [[server.config.name, server.config] as const] : [],
                ),
              ),
              remote: new Map(
                usable?.flatMap((server) =>
                  server.error === undefined && server.config.transport === "http"
                    ? [[server.config.name, server] as const]
                    : [],
                ),
              ),
              retries: new Map(),
              checks: new Map(),
              notWorking: new Set(),
              reconnecting: new Set(),
              relays: mcpRelays,
              running: false,
              primed: false,
              watchesPending: false,
            }
          : null,
      skillsLeftOut: sideloadFlagsRefused && skillPlugins.length > 0,
      starting: plugins.length > 0 || Object.keys(claudeServers ?? {}).length > 0 ? Deferred.makeUnsafe<void>() : null,
    };
    runtime.consume = yield* Effect.forkIn(this.#consume(runtime), this.#scope, { startImmediately: true });
    const initialization = mcpConfigFile ? claudeQuery.initializationResult?.() : undefined;
    if (initialization)
      yield* Effect.forkIn(
        providerCall(() => initialization).pipe(Effect.ignore, Effect.andThen(removeClaudeQueryFile(mcpConfigFile))),
        this.#scope,
      );
    this.#threads.add(runtime);
    if (config.persistSession) this.#takenPrompts.set(threadId, runtime.promptIds);
    yield* Effect.forkIn(this.#watchStart(runtime), this.#scope);
    yield* Effect.forkIn(this.#watchStall(runtime), this.#scope);
    const starting = runtime.starting;
    if (starting) {
      const failure = yield* this.#startFailure(runtime);
      const refused =
        !sideloadFlagsRefused &&
        failure !== null &&
        CLAUDE_SIDELOAD_FLAGS_REFUSED.test(String(failure)) &&
        this.#running &&
        this.#threads.get(runtime.id) === runtime;
      if (refused) this.#threads.detach(runtime);
      runtime.starting = null;
      if (!refused) {
        yield* Deferred.succeed(starting, undefined);
        if (failure !== null && drop === null) return yield* this.#startFailed(threadId, failure);
        if (failure !== null) return;
      } else {
        this.#sideloadFlagsRefused = true;
        queryLogger.warn(
          "The managed settings of Claude refuse its MCP and plugin flags, so its query starts without them.",
          { threadId },
        );
        yield* this.#closeRuntime(runtime);
        return yield* this.#startThread(threadId, config, resume, drop).pipe(
          Effect.ensuring(Deferred.succeed(starting, undefined)),
        );
      }
    }
    if (sideloadFlagsRefused && claudeServers && Object.keys(claudeServers).length > 0)
      yield* this.#addMcpServersAfterStart(
        runtime,
        { ...claudeServers, ...openBotServers },
        Object.keys(claudeServers),
      );
  });

  readonly #addMcpServersAfterStart = Effect.fnUntraced(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    servers: NonNullable<Options["mcpServers"]>,
    externalNames: readonly string[],
  ) {
    const query = runtime.query;
    const result = yield* providerCall(async () => {
      await query.initializationResult?.();
      return (await query.setMcpServers?.(servers)) ?? null;
    }).pipe(
      Effect.timeout(CLAUDE_MCP_START_WAIT_MS),
      Effect.catch((error) =>
        Effect.sync(() => {
          queryLogger.warn("Claude starts without the MCP servers that it gets after its start.", {
            threadId: runtime.id,
            error: redactText(String(error.cause ?? error)),
          });
          return null;
        }),
      ),
    );
    if (!this.#running || this.#threads.get(runtime.id) !== runtime) return;
    const failed = result ? Object.entries(result.errors) : externalNames.map((name) => [name, ""] as const);
    for (const [name, error] of failed)
      this.emit("notification", {
        method: "mcpServer/startupStatus/updated",
        params: { name, status: "failed", error, chat: mcpSessionChat(runtime.config) },
      });
  });

  readonly #startFailure = Effect.fnUntraced(function* (runtime: ThreadRuntime) {
    const query = runtime.query;
    return yield* providerCall(() => query.initializationResult?.() ?? Promise.resolve()).pipe(
      Effect.timeoutOption(CLAUDE_MCP_START_WAIT_MS),
      Effect.as<unknown>(null),
      Effect.catch((error) => Effect.succeed(runtime.stderr.addTo(error.cause))),
    );
  });

  #startFailed(threadId: string, failure: unknown): ProviderClientOperationError {
    if (CLAUDE_SANDBOX_UNAVAILABLE.test(String(failure)))
      return providerFailure(new Error(sourceText("error.agent.claudeNoSandbox")));
    if (reportsMissingClaudeSession(failure)) return this.#missingSessionFailure(threadId, providerFailure(failure));
    return this.#stoppedBeforeStart();
  }

  #warnSkillsLeftOut(runtime: ThreadRuntime, turnId: string): void {
    if (!runtime.skillsLeftOut || this.#skillsNoticeThreads.has(runtime.id)) return;
    this.#skillsNoticeThreads.add(runtime.id);
    this.emit("notification", {
      method: "warning",
      params: { threadId: runtime.id, turnId, message: sourceText("error.agent.claudeSkillsBlocked") },
    });
  }

  readonly connectMcpServers = Effect.fn("ClaudeAgentClient.connectMcpServers")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ) {
    this.#connecting.add(threadId);
    const connect = Effect.gen({ self: this }, function* () {
      yield* this.#wakeForTurn(threadId);
      const starting = this.#threads.get(threadId)?.starting;
      if (starting) yield* Deferred.await(starting);
      const runtime = this.#threads.get(threadId);
      if (runtime?.mcpRecovery && !runtime.activeTurn)
        yield* this.#settleMcpStartup(runtime, runtime.mcpRecovery.servers);
    });
    yield* this.#threads
      .keepOpen(threadId, () => Effect.interruptible(connect))
      .pipe(Effect.ignore, Effect.ensuring(Effect.sync(() => this.#connecting.delete(threadId))));
  });

  readonly #settleMcpStartup = Effect.fnUntraced(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    names: ReadonlySet<string>,
  ) {
    const query = runtime.query;
    if (names.size === 0 || !query.mcpServerStatus || !query.reconnectMcpServer) return;
    const startedAt = Date.now();
    const deadline = startedAt + CLAUDE_MCP_START_WAIT_MS;
    const tried = new Set<string>();
    const withheld = new Set<string>();
    const answers = new Map<string, "waits" | "works" | "lost">();
    let delay = CLAUDE_MCP_FIRST_RECONNECT_DELAY_MS;
    let nextReconnectAt = 0;
    while (this.#threads.get(runtime.id) === runtime) {
      const read = yield* providerCall(() => query.mcpServerStatus?.() ?? null).pipe(
        Effect.timeoutOption(CLAUDE_MCP_STATUS_TIMEOUT_MS),
        Effect.orElseSucceed(() => null),
      );
      if (read === null || (Option.isSome(read) && !Array.isArray(read.value))) return;
      const startup = Option.isSome(read) ? claudeMcpStartup(read.value, names) : null;
      const reported = startup?.connected ?? [];
      for (const { name, connected } of runtime.mcpRecovery?.relays ?? []) {
        if (!connected || answers.has(name) || !reported.includes(name)) continue;
        answers.set(name, "waits");
        void connected().then((works) => answers.set(name, works ? "works" : "lost"));
      }
      yield* Effect.sleep(0);
      const answering = (answer: string) => reported.filter((name) => (answers.get(name) ?? "works") === answer);
      const connected = answering("works");
      for (const name of connected) this.#mcpServersLeftDown.delete(name);
      const pending = [...(startup?.pending ?? []), ...answering("waits")];
      const failed = [...(startup?.failed ?? []), ...answering("lost")].filter(
        (name) => !withheld.has(name) && runtime.mcpRecovery?.remote.get(name)?.signInEnded?.() !== true,
      );
      const waits =
        startup === null ||
        failed.some((name) => !tried.has(name)) ||
        [...pending, ...failed].some((name) => !this.#mcpServersLeftDown.has(name)) ||
        (pending.length > 0 && Date.now() - startedAt < CLAUDE_MCP_RECONNECT_TIMEOUT_MS);
      if (!waits || Date.now() >= deadline) {
        for (const name of [...pending, ...failed]) this.#mcpServersLeftDown.add(name);
        const servers = [...new Set([...pending, ...failed, ...tried])].filter((name) => !connected.includes(name));
        if (!startup || servers.length > 0)
          queryLogger.warn("An unattended Claude run starts without some MCP servers.", {
            threadId: runtime.id,
            servers,
          });
        else if (tried.size > 0)
          queryLogger.info("Claude connected its MCP servers again before an unattended run.", {
            threadId: runtime.id,
          });
        return;
      }
      if (failed.length > 0 && Date.now() >= nextReconnectAt) {
        for (const name of failed) tried.add(name);
        for (const name of failed) answers.set(name, "works");
        yield* Effect.forEach(
          failed,
          (name) =>
            Effect.gen({ self: this }, function* () {
              const recovery = runtime.mcpRecovery;
              if (recovery && !(yield* this.#keepsMcpAddress(recovery, runtime.config.agentId, name)))
                return void withheld.add(name);
              yield* providerCall(() => query.reconnectMcpServer?.(name) ?? Promise.resolve());
            }).pipe(
              Effect.timeout(Math.max(0, Math.min(CLAUDE_MCP_RECONNECT_TIMEOUT_MS, deadline - Date.now()))),
              Effect.ignore,
            ),
          { concurrency: "unbounded", discard: true },
        );
        nextReconnectAt = Date.now() + delay;
        delay = Math.min(delay * 2, CLAUDE_MCP_LAST_RECONNECT_DELAY_MS);
      }
      yield* Effect.sleep(Math.max(0, Math.min(CLAUDE_MCP_STATUS_POLL_MS, deadline - Date.now())));
    }
  });

  readonly #startTurnEffect = Effect.fn("ClaudeAgentClient.startTurn")(function* (
    this: ClaudeAgentClient,
    params: unknown,
  ): Effect.fn.Return<TurnResponse, ProviderClientOperationError> {
    const threadId = yield* providerSync(() => requiredString(params, "threadId"));
    this.#unopenedThreads.delete(threadId);
    return yield* this.#threads
      .keepOpen(threadId, () => this.#openTurn(threadId, params))
      .pipe(
        toProviderClientOperationError,
        Effect.mapError((failure) =>
          this.#unopenedThreads.delete(threadId)
            ? this.#sessionOpenTimedOut()
            : this.#missingSessionFailure(threadId, failure),
        ),
      );
  });

  #missingSessionFailure(threadId: string, failure: ProviderClientOperationError): ProviderClientOperationError {
    if (!reportsMissingClaudeSession(failure.cause)) return failure;
    this.#missingSessions.add(threadId);
    return providerFailure(new MissingClaudeSessionError(threadId));
  }

  #planEffortPatch(
    runtime: ThreadRuntime,
    requestedEffort: string | null,
    modelChanged: boolean,
  ): { patch?: Pick<ClaudeFlagSettingsPatch, "effortLevel">; next: ClaudeEffort | undefined } {
    const selectedEffort = requestedEffort ?? runtime.config.effort;
    const appliedEffort = this.#resolveEffort(runtime.config.model, selectedEffort);
    if (!appliedEffort) {
      return runtime.appliedEffort !== undefined
        ? { patch: { effortLevel: null }, next: undefined }
        : { next: undefined };
    }
    return modelChanged || appliedEffort !== runtime.appliedEffort
      ? { patch: { effortLevel: appliedEffort }, next: appliedEffort }
      : { next: appliedEffort };
  }

  #planFastModePatch(
    runtime: ThreadRuntime,
    params: unknown,
  ): { patch: Pick<ClaudeFlagSettingsPatch, "fastMode">; next: boolean } | null {
    if (!isRecord(params) || !("serviceTier" in params)) return null;
    const fastMode = params.serviceTier === CLAUDE_FAST_SERVICE_TIER;
    return fastMode === runtime.appliedFastMode ? null : { patch: { fastMode }, next: fastMode };
  }

  #planPromptSuggestionsPatch(
    runtime: ThreadRuntime,
    enabled: boolean,
  ): { patch: Pick<ClaudeFlagSettingsPatch, "promptSuggestionEnabled">; next: boolean } | null {
    if (!suggestsPrompts(runtime.config)) return null;
    if (enabled === (runtime.appliedPromptSuggestions ?? true)) return null;
    return { patch: { promptSuggestionEnabled: enabled ? null : false }, next: enabled };
  }

  #planCompactWindowPatch(
    runtime: ThreadRuntime,
  ): { patch: Pick<ClaudeFlagSettingsPatch, "env">; next: number } | null {
    const compactWindow = this.#compactWindowOf(runtime.config);
    if (compactWindow === null || compactWindow === runtime.appliedCompactWindow) return null;
    return {
      patch: { env: { ...runtime.flagEnvironment, ...compactWindowEnvironment(compactWindow) } },
      next: compactWindow,
    };
  }

  readonly #disablePromptSuggestions = Effect.fn("ClaudeAgentClient.disablePromptSuggestions")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
  ): Effect.fn.Return<void> {
    yield* runtime.modelChanges.withPermit(
      Effect.gen({ self: this }, function* () {
        if (runtime.activeTurn || this.#threads.get(runtime.id) !== runtime) return;
        const planned = this.#planPromptSuggestionsPatch(runtime, false);
        if (!planned) return;
        const applied = yield* providerCall(() => runtime.query.applyFlagSettings(planned.patch)).pipe(
          Effect.as(true),
          Effect.catch(() => Effect.succeed(false)),
        );
        if (applied) runtime.appliedPromptSuggestions = planned.next;
      }),
    );
  });

  readonly #applyTurnSettings = Effect.fn("ClaudeAgentClient.applyTurnSettings")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    params: unknown,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const requestedModel = getString(params, "model");
    const requestedEffort = getString(params, "effort");
    const modelChanged = yield* this.#applyModelSelection(runtime, requestedModel);
    const effort = this.#planEffortPatch(runtime, requestedEffort, modelChanged);
    const fastMode = this.#planFastModePatch(runtime, params);
    const promptSuggestions = this.#planPromptSuggestionsPatch(
      runtime,
      this.#promptSuggestions() && isRecord(params) && params.promptSuggestions === true,
    );
    const compactWindow = this.#planCompactWindowPatch(runtime);

    const requiredPatch: ClaudeFlagSettingsPatch = {
      ...effort.patch,
      ...fastMode?.patch,
    };
    const optionalPatch: ClaudeFlagSettingsPatch = {
      ...promptSuggestions?.patch,
      ...compactWindow?.patch,
    };
    const combinedPatch: ClaudeFlagSettingsPatch = { ...requiredPatch, ...optionalPatch };
    const hasRequired = Object.keys(requiredPatch).length > 0;
    const hasOptional = Object.keys(optionalPatch).length > 0;

    let optionalApplied = false;
    if (Object.keys(combinedPatch).length > 0) {
      const outcome = yield* Effect.result(providerCall(() => runtime.query.applyFlagSettings(combinedPatch)));
      if (Result.isSuccess(outcome)) {
        optionalApplied = hasOptional;
      } else {
        if (hasRequired) {
          if (!hasOptional) return yield* outcome.failure;
          yield* providerCall(() => runtime.query.applyFlagSettings(requiredPatch));
        }
        if (compactWindow) {
          queryLogger.warn("Claude did not take the new compaction size. The next turn tries again.", {
            threadId: runtime.id,
            error: outcome.failure.cause,
          });
        }
      }
    }

    runtime.appliedEffort = effort.next;
    if (requestedEffort) runtime.config.effort = requestedEffort;
    if (fastMode) runtime.appliedFastMode = fastMode.next;
    if (optionalApplied && promptSuggestions) runtime.appliedPromptSuggestions = promptSuggestions.next;
    if (optionalApplied && compactWindow) {
      runtime.appliedCompactWindow = compactWindow.next;
      yield* Effect.forkIn(this.#readContextWindow(runtime), this.#scope);
    }
  });

  readonly #readContextWindow = Effect.fn("ClaudeAgentClient.readContextWindow")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
  ) {
    const usage = yield* providerCall(() => runtime.query.getContextUsage?.({ detail: "summary" })).pipe(
      Effect.timeout("2 seconds"),
      Effect.catch(() => Effect.succeed(null)),
    );
    const window = isRecord(usage) ? usage.rawMaxTokens : null;
    const baseline = this.#contextBaselines.get(runtime.id);
    if (baseline && typeof window === "number" && window > 0)
      this.#contextBaselines.set(runtime.id, { ...baseline, windowTokens: window });
  });

  readonly #keepsMcpAddress = Effect.fnUntraced(function* (
    this: ClaudeAgentClient,
    recovery: ClaudeMcpRecovery,
    agentId: string | null,
    name: string,
  ) {
    const config = recovery.direct.get(name);
    if (!config || !this.#mcpEndpoint) return true;
    const endpoint = yield* this.#mcpEndpoint(config, agentId);
    return "url" in endpoint && !endpoint.proxied;
  });

  #reconnectMcpServer(runtime: ThreadRuntime, recovery: ClaudeMcpRecovery, name: string): Effect.Effect<void> {
    return providerCall(() => runtime.query.reconnectMcpServer?.(name)).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          forgetLostClaudeMcpServer(recovery, name);
          this.#mcpServersLeftDown.delete(name);
        }),
      ),
      Effect.catch((failure) =>
        Effect.sync(() =>
          queryLogger.warn("Claude could not connect again to an MCP server that it lost.", {
            threadId: runtime.id,
            server: name,
            error: redactText(String(failure.cause)),
          }),
        ),
      ),
      Effect.asVoid,
    );
  }

  readonly #reconnectAnsweringMcpServer = Effect.fnUntraced(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    recovery: ClaudeMcpRecovery,
    { name, retryDue }: DroppedClaudeMcpServer,
  ) {
    const server = recovery.remote.get(name);
    if (server) {
      const answer = yield* mcpServerAnswer(server, CLAUDE_MCP_SILENT_CHECK_MS);
      const worksAgain = answer === "works" && recovery.notWorking.delete(name);
      if (answer !== "works") recovery.notWorking.add(name);
      if (answer === "silent" || !(retryDue || worksAgain)) return;
      if (worksAgain) {
        const delay = CLAUDE_MCP_RETRY_MS.first;
        recovery.retries.set(name, { at: Date.now() + delay, delay });
      }
    }
    queryLogger.info("Claude connects again to an MCP server that it lost.", { threadId: runtime.id, server: name });
    yield* this.#reconnectMcpServer(runtime, recovery, name);
  });

  readonly #reconnectLostMcpServer = Effect.fn("ClaudeAgentClient.reconnectLostMcpServer")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    recovery: ClaudeMcpRecovery,
    name: string,
  ) {
    const query = runtime.query;
    if (recovery.reconnecting.has(name) || !query.mcpServerStatus || !query.reconnectMcpServer) return;
    recovery.reconnecting.add(name);
    yield* providerCall(() => query.mcpServerStatus?.() ?? null).pipe(
      Effect.flatMap((rows) => {
        if (!reportsConnectedClaudeMcpServer(rows, name)) return Effect.void;
        queryLogger.info("Claude connects again to an MCP server that a tool call lost.", {
          threadId: runtime.id,
          server: name,
        });
        return this.#reconnectMcpServer(runtime, recovery, name);
      }),
      Effect.ignore,
      Effect.timeoutOrElse({ duration: CLAUDE_MCP_LOST_RECONNECT_DEADLINE, orElse: () => Effect.void }),
      Effect.ensuring(Effect.sync(() => recovery.reconnecting.delete(name))),
    );
  });

  readonly #reconnectDroppedMcpServers = Effect.fn("ClaudeAgentClient.reconnectDroppedMcpServers")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
  ) {
    const recovery = runtime.mcpRecovery;
    const query = runtime.query;
    if (!recovery || recovery.running || !query.mcpServerStatus || !query.reconnectMcpServer) return;
    if (!recovery.primed) {
      recovery.primed = true;
      return;
    }
    recovery.running = true;
    const attempt = providerCall(() => query.mcpServerStatus?.() ?? null).pipe(
      Effect.map((rows) => droppedClaudeMcpServers(rows, recovery, Date.now())),
      Effect.flatMap((dropped) =>
        Effect.filter(dropped, ({ name }) => this.#keepsMcpAddress(recovery, runtime.config.agentId, name)),
      ),
      Effect.flatMap((dropped) =>
        Effect.forEach(dropped, (server) => this.#reconnectAnsweringMcpServer(runtime, recovery, server), {
          concurrency: "unbounded",
          discard: true,
        }),
      ),
      Effect.ignore,
      Effect.timeoutOrElse({ duration: CLAUDE_MCP_RECOVERY_DEADLINE, orElse: () => Effect.void }),
      Effect.ensuring(
        Effect.sync(() => {
          recovery.running = false;
        }),
      ),
    );
    const fiber = yield* Effect.forkIn(attempt, this.#scope, { startImmediately: true });
    yield* Fiber.await(fiber).pipe(
      Effect.timeoutOrElse({ duration: CLAUDE_MCP_RECOVERY_WAIT, orElse: () => Effect.void }),
      Effect.asVoid,
    );
  });

  readonly #applyModelSelection = Effect.fn("ClaudeAgentClient.applyModelSelection")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    requestedModel: string | null,
  ): Effect.fn.Return<boolean, ProviderClientOperationError> {
    const knownRestricted = Boolean(requestedModel && this.#restrictedModels.get(runtime)?.has(requestedModel));
    if (requestedModel && knownRestricted && runtime.config.model)
      this.#emitModelFollowed(runtime, requestedModel, runtime.config.model);
    const modelChanged = Boolean(
      requestedModel && (requestedModel !== runtime.config.model || runtime.modelUnconfirmed) && !knownRestricted,
    );
    if (requestedModel && modelChanged) {
      const restricted = yield* providerCall(() =>
        runtime.query.setModel(this.#sdkModel(requestedModel, runtime.modelSdkValues)),
      ).pipe(
        Effect.as(false),
        Effect.catch((failure) => {
          if (runtime.config.model && organizationRestrictsModel(failure.cause)) return Effect.succeed(true);
          const refusal = limitRefusal(failure.cause);
          return Effect.fail(refusal === null ? failure : providerFailure(new ProviderModelLimitedError(refusal)));
        }),
      );
      if (restricted && runtime.config.model) {
        queryLogger.warn("Claude refused a model that the organization restricts. The thread keeps its model.");
        this.#reportRestrictedModel(runtime, requestedModel, runtime.config.model);
      } else runtime.config.model = requestedModel;
      runtime.modelUnconfirmed = false;
    }
    return modelChanged;
  });

  readonly #applyModel = Effect.fn("ClaudeAgentClient.applyModel")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    requestedModel: string | null,
    requestedEffort: string | null,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    const modelChanged = yield* this.#applyModelSelection(runtime, requestedModel);
    const effort = this.#planEffortPatch(runtime, requestedEffort, modelChanged);
    const effortPatch = effort.patch;
    if (effortPatch) yield* providerCall(() => runtime.query.applyFlagSettings(effortPatch));
    runtime.appliedEffort = effort.next;
    if (requestedEffort) runtime.config.effort = requestedEffort;
  });

  changeModelForNextTurn(threadId: string, model: string, effort: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      const runtime = this.#threads.get(threadId);
      if (!runtime) return Effect.void;
      runtime.nextModel = { model, effort };
      return claudeThreadBusy(runtime) ? this.#applyNextModel(runtime) : Effect.void;
    });
  }

  #applyNextModel(runtime: ThreadRuntime): Effect.Effect<void> {
    return Effect.suspend(() => {
      const next = runtime.nextModel;
      if (!next || runtime.activeTurn) return Effect.void;
      runtime.nextModel = null;
      return this.#applyModel(runtime, next.model, next.effort).pipe(
        Effect.tap(() => Effect.sync(() => this.#reportModelOfRunningTurn(runtime))),
        Effect.timeoutOrElse({
          duration: CLAUDE_MODEL_CHANGE_TIMEOUT_MS,
          orElse: () =>
            Effect.sync(() => {
              runtime.modelUnconfirmed = true;
              queryLogger.warn("Claude did not confirm a model change in time. The next message sends it again.", {
                threadId: runtime.id,
              });
            }),
        }),
        Effect.catch((failure) =>
          Effect.sync(() =>
            queryLogger.warn("Claude did not take a model change. The next message sends it again.", {
              threadId: runtime.id,
              error: failure.cause,
            }),
          ),
        ),
      );
    }).pipe(runtime.modelChanges.withPermit);
  }

  #reportModelOfRunningTurn(runtime: ThreadRuntime): void {
    if (!runtime.activeTurn || !runtime.config.model) return;
    this.emit("notification", {
      method: "model/rerouted",
      params: { threadId: runtime.id, turnId: runtime.activeTurn.id, toModel: runtime.config.model },
    });
  }

  readonly #openTurn = Effect.fn("ClaudeAgentClient.openTurn")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    params: unknown,
  ): Effect.fn.Return<TurnResponse, ProviderClientOperationError> {
    if (!this.#lostWork.get(threadId)?.joinsNextTurn) this.#lostWork.delete(threadId);
    yield* this.#wakeForTurn(threadId);
    const runtime = yield* providerSync(() => this.#requireThread(threadId));
    if (runtime.starting) {
      yield* Deferred.await(runtime.starting);
      return yield* this.#openTurn(threadId, params);
    }
    if (runtime.activeTurn) return yield* providerFailure(this.#turnActiveError(runtime.activeTurn));
    runtime.contextRequest += 1;
    const writeAreas = readWriteAreas(params);
    if (writeAreas) runtime.config.writeAreas = writeAreas;

    yield* runtime.modelChanges.withPermit(
      Effect.suspend(() => {
        runtime.nextModel = null;
        return this.#applyTurnSettings(runtime, params);
      }),
    );
    yield* this.#reconnectDroppedMcpServers(runtime);

    const requestedTurnId = decodeRequestedTurnId(params);
    const turnId = promptUuid(runtime, requestedTurnId);
    const { notes, text, command } = readPromptText(params);
    const images = runtime.config.profileGeneration ? yield* readInputImages(params) : [];
    if (runtime.activeTurn) return yield* providerFailure(this.#turnActiveError(runtime.activeTurn));
    if (this.#threads.get(threadId) !== runtime) return yield* this.#stoppedBeforeStart();
    const turn = this.#beginTurn(runtime, turnId, false);
    turn.scheduledRoutine = isRecord(params) && params.scheduledRoutine === true;
    turn.speaks = isRecord(params) && params.speaksReply === true;
    this.#warnSkillsLeftOut(runtime, turn.id);
    const dropsNotes = command ? isCompactCommand(text) : text.startsWith("/");
    const lost = dropsNotes ? undefined : this.#lostWork.get(threadId);
    if (lost) this.#lostWork.delete(threadId);
    const stopped = dropsNotes ? [] : (untoldBackgroundStops.get(threadId) ?? []);
    if (stopped.length > 0) untoldBackgroundStops.delete(threadId);
    turn.workRemovedBefore = !dropsNotes && this.#workRemoved(threadId);
    const context = [
      ...(turn.workRemovedBefore ? [REFUSED_WORK_NOTE] : []),
      ...(lost ? [lostBackgroundWorkNote(lost.work.tasks)] : []),
      ...stopped.map(({ cause, tasks }) => lostBackgroundWorkNote(tasks, cause)),
      ...this.#turnContext.take(threadId, params, dropsNotes),
    ];
    if (this.#launchProcess?.continuesPrompt?.(turnId)) this.#turnContext.resend(threadId);
    takePrompt(runtime, turnId);
    const message: SDKUserMessage = {
      type: "user",
      message: {
        role: "user",
        content:
          context.length > 0 || notes.length > 0 || images.length > 0
            ? [
                ...[...context, ...notes].map((block) => ({ type: "text" as const, text: block })),
                { type: "text", text },
                ...images,
              ]
            : text,
      },
      parent_tool_use_id: null,
      uuid: turnId,
      session_id: threadId,
    };
    turn.prompt = { requestedId: requestedTurnId, message, retries: 0 };
    turn.messageIds.add(turnId);
    runtime.input.push(message);
    yield* this.#forgetTurnDrop(threadId);
    if (turn.workRemovedBefore) yield* this.#forgetRemovedWork(threadId);
    return { turn: { id: turnId, status: "inProgress" } };
  });

  readonly runsTypedCommand = Effect.fn("ClaudeAgentClient.runsTypedCommand")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    text: string,
  ) {
    const name = slashCommandName(text);
    if (name === null) return false;
    if (isCompactCommand(text)) return true;
    return yield* Effect.gen({ self: this }, function* () {
      yield* this.#threads.wake(threadId).pipe(toProviderClientOperationError);
      const { query } = yield* providerSync(() => this.#requireThread(threadId));
      const commands = yield* providerCall(() => query.supportedCommands?.() ?? Promise.resolve([]));
      return yield* providerSync(() => isOwnClaudeCommand(commands, name));
    }).pipe(
      Effect.timeoutOrElse({
        duration: CLAUDE_COMMAND_LIST_TIMEOUT_MS,
        orElse: () => Effect.succeed(false),
      }),
      Effect.catch((failure) =>
        Effect.sync(() => {
          queryLogger.warn("Claude did not list its commands. The typed command goes as text.", {
            error: failure.cause,
          });
          return false;
        }),
      ),
    );
  });

  readonly #openCompaction = Effect.fn("ClaudeAgentClient.openCompaction")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ): Effect.fn.Return<TurnResponse, ProviderClientOperationError> {
    yield* this.#wakeForTurn(threadId);
    const runtime = yield* providerSync(() => this.#requireThread(threadId));
    if (runtime.activeTurn) return yield* providerFailure(this.#turnActiveError(runtime.activeTurn));
    yield* this.#disablePromptSuggestions(runtime);
    if (runtime.activeTurn) return yield* providerFailure(this.#turnActiveError(runtime.activeTurn));
    if (this.#threads.get(threadId) !== runtime) return yield* this.#stoppedBeforeStart();
    runtime.contextRequest += 1;
    const turnId = randomUUID();
    const turn = this.#beginTurn(runtime, turnId, false);
    takePrompt(runtime, turnId);
    turn.messageIds.add(turnId);
    runtime.input.push({
      type: "user",
      message: { role: "user", content: CLAUDE_COMPACT_COMMAND },
      parent_tool_use_id: null,
      uuid: turnId,
      session_id: threadId,
    });
    yield* this.#forgetTurnDrop(threadId);
    return { turn: { id: turnId, status: "inProgress" } };
  });

  #noteTurnEndUsage(runtime: ThreadRuntime, contextRequest: number, usage: DynamicRecord): void {
    const tokens = usage.totalTokens;
    if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens < 0) return;
    const threshold = usage.autoCompactThreshold;
    const before = this.#turnEndUsage.get(runtime.id);
    this.#turnEndUsage.set(runtime.id, {
      contextRequest,
      tokens,
      growth: before ? tokens - before.tokens : 0,
      threshold: typeof threshold === "number" && Number.isFinite(threshold) && threshold > 0 ? threshold : null,
      compactWindow: runtime.appliedCompactWindow,
    });
  }

  readonly prepareCompaction = Effect.fn("ClaudeAgentClient.prepareCompaction")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    limitTokens: number,
  ): Effect.fn.Return<CompactionPreparation, ProviderClientOperationError> {
    const runtime = this.#threads.get(threadId);
    if (!runtime || this.#prepared.has(threadId)) return { status: "later", reason: null };
    const config = runtime.config;
    if (!config.persistSession || config.profileGeneration || config.outputSchema)
      return { status: "unsupported", reason: "This kind of Claude session cannot continue on a copy." };
    const usage = this.#turnEndUsage.get(threadId);
    if (claudeThreadBusy(runtime) || usage?.contextRequest !== runtime.contextRequest)
      return { status: "later", reason: claudeBackgroundWorkReason(runtime) };
    const preparation: ClaudePreparedCompaction = {
      sourceId: threadId,
      model: config.model,
      effort: runtime.appliedEffort,
      sourceTokens: usage.tokens,
      limitTokens,
      cut: null,
      cutOffset: 0,
      copyId: null,
      copyFile: null,
      copyTokens: 0,
      copy: null,
      ready: false,
      loggedReasons: new Set(),
      fiber: null,
    };
    this.#prepared.set(threadId, preparation);
    const fiber = yield* Effect.forkIn(
      this.#prepareCopy(runtime, preparation).pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit) && exit.value.status === "ready" ? Effect.void : this.#deleteCopy(preparation),
        ),
      ),
      this.#scope,
    );
    preparation.fiber = fiber;
    const exit = yield* Fiber.await(fiber).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber)));
    preparation.fiber = null;
    const current = this.#prepared.get(threadId) === preparation;
    if (current && Exit.isSuccess(exit) && exit.value.status === "ready") {
      preparation.ready = true;
      return exit.value;
    }
    if (current) this.#prepared.delete(threadId);
    const outcome = yield* exit;
    return outcome.status === "ready" ? { status: "later", reason: null } : outcome;
  });

  #logUnusedCopy(threadId: string, preparation: ClaudePreparedCompaction, reason: string): void {
    if (preparation.loggedReasons.has(reason)) return;
    preparation.loggedReasons.add(reason);
    queryLogger.info("Claude keeps its session and does not use the compacted copy now.", { threadId, reason });
  }

  holdsPreparedCompaction(threadId: string): boolean {
    return this.#prepared.get(threadId)?.ready === true;
  }

  readonly discardPreparedCompaction = Effect.fn("ClaudeAgentClient.discardPreparedCompaction")(function* (
    this: ClaudeAgentClient,
    threadId: string,
  ) {
    const preparation = this.#prepared.get(threadId);
    if (!preparation) return;
    this.#prepared.delete(threadId);
    if (preparation.fiber) yield* Fiber.interrupt(preparation.fiber);
    yield* this.#deleteCopy(preparation);
  });

  readonly applyPreparedCompaction = Effect.fn("ClaudeAgentClient.applyPreparedCompaction")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    requested: boolean,
  ): Effect.fn.Return<AppliedCompaction | null, ProviderClientOperationError> {
    const preparation = this.#prepared.get(threadId);
    const { copyId, copyFile, copy, cut } = preparation ?? {};
    if (!preparation?.ready || !copyId || !copyFile || !copy || !cut) return null;
    const runtime = this.#threads.get(threadId);
    const config = runtime?.config ?? this.#threads.released(threadId);
    if (!config || this.#lostWork.has(threadId) || untoldBackgroundStops.has(threadId) || this.#workRemoved(threadId)) {
      this.#logUnusedCopy(threadId, preparation, "Claude must first hear about work that stopped.");
      return null;
    }
    if (runtime && claudeThreadBusy(runtime)) {
      this.#logUnusedCopy(threadId, preparation, claudeBackgroundWorkReason(runtime) ?? "Claude is busy.");
      return null;
    }
    const effort = runtime ? runtime.appliedEffort : this.#resolveEffort(config.model, config.effort);
    if (config.model !== preparation.model || effort !== preparation.effort) {
      this.#logUnusedCopy(threadId, preparation, "The model or the effort changed.");
      yield* this.discardPreparedCompaction(threadId);
      return null;
    }
    const usage = this.#turnEndUsage.get(threadId);
    const nextTurnCompacts =
      usage !== undefined &&
      usage.threshold !== null &&
      compactsAtLeastAsEarly(this.#compactWindowOf(config), usage.compactWindow) &&
      usage.tokens + Math.max(0, usage.growth) >= usage.threshold;
    if (!requested && !nextTurnCompacts) {
      this.#logUnusedCopy(threadId, preparation, "The next turn is not expected to reach the compaction point.");
      return null;
    }
    const contextTokens = preparation.copyTokens + Math.max(0, (usage?.tokens ?? 0) - preparation.sourceTokens);
    const matches = yield* providerCall(() => stat(copyFile)).pipe(
      Effect.map((stats) => sameClaudeCopy(copy.stats, stats)),
      Effect.orElseSucceed(() => false),
    );
    if (this.#prepared.get(threadId) !== preparation) return null;
    if (contextTokens >= preparation.limitTokens || !matches) {
      this.#logUnusedCopy(threadId, preparation, matches ? "The copy is too large now." : "The copy file changed.");
      yield* this.discardPreparedCompaction(threadId);
      return null;
    }
    this.#prepared.delete(threadId);
    if (runtime) {
      yield* this.#threads.releaseNow(runtime);
      if (runtime.consume) yield* Fiber.await(runtime.consume);
    }
    const sourceFile = yield* claudeTranscriptFile(threadId, config.cwd, this.#historyOptions);
    const sourceFromCut = sourceFile
      ? yield* Effect.tryPromise({
          try: (signal) =>
            readClaudeTranscript(sourceFile, signal, { start: preparation.cutOffset, largeValues: "keep" }),
          catch: providerFailure,
        })
      : null;
    const lines = sourceFromCut
      ? claudePreparedCompactionTail({
          sourceFromCut: sourceFromCut.entries,
          copy,
          sourceSessionId: threadId,
          copySessionId: copyId,
          cutPoint: cut,
          newUuid: randomUUID,
        })
      : null;
    if (!lines) {
      queryLogger.info("Claude keeps its session, because the compacted copy no longer matches it.", { threadId });
      yield* this.#deleteCopy(preparation);
      return null;
    }
    const title = JSON.stringify({
      type: "custom-title",
      sessionId: copyId,
      customTitle: CLAUDE_SESSION_TITLE,
      uuid: randomUUID(),
      timestamp: new Date().toISOString(),
    });
    if (!(yield* providerCall(() => appendClaudeCompaction(copyFile, copy, [...lines, title])))) return null;
    const taken = this.#takenPrompts.get(threadId);
    if (taken) this.#takenPrompts.set(copyId, new Set(taken));
    const cacheTtl = this.#cacheTtls.get(threadId);
    if (cacheTtl !== undefined) this.#cacheTtls.set(copyId, cacheTtl);
    const baseline = this.#contextBaselines.get(threadId);
    if (baseline)
      this.#contextBaselines.set(copyId, {
        usedTokens: contextTokens,
        windowTokens: baseline.windowTokens,
        categories: undefined,
      });
    this.#adoptedCopies.add(copyId);
    return { externalThreadId: copyId, contextTokens };
  });

  readonly #prepareCopy = Effect.fn("ClaudeAgentClient.prepareCopy")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    preparation: ClaudePreparedCompaction,
  ): Effect.fn.Return<CompactionPreparation, ProviderClientOperationError> {
    const file = yield* claudeTranscriptFile(preparation.sourceId, runtime.config.cwd, this.#historyOptions);
    if (!file) return { status: "failed", reason: "The Claude transcript was not found." };
    const source = yield* Effect.tryPromise({
      try: (signal) => readClaudeTranscript(file, signal, { live: true, largeValues: "omit" }),
      catch: providerFailure,
    });
    if (!source) return { status: "failed", reason: "The Claude transcript could not be read." };
    const sourceEntries = source.entries;
    const cut = claudeCompactionCutPoint(sourceEntries);
    if (!cut) return NO_SAFE_CUT;
    const cutIndex = sourceEntries.findIndex((entry) => entry.uuid === cut);
    const cutOffset = source.offsets[cutIndex];
    if (cutOffset === undefined) return NO_SAFE_CUT;
    preparation.cut = cut;
    preparation.cutOffset = cutOffset;
    const directory = dirname(file);
    let copiedCut = "";
    const store = (signal: AbortSignal): SessionStore => ({
      load: async () => sourceEntries.map((entry) => ({ ...entry, type: String(entry.type) })),
      append: async (key, entries) => {
        const copy = claudeCopyEntries(entries, sourceEntries, cut);
        const copyFile = join(directory, `${key.sessionId}.jsonl`);
        preparation.copyId = key.sessionId;
        copiedCut = copy.copiedCut ?? "";
        preparation.copyFile = copyFile;
        await writeClaudeCopy(file, copyFile, copy.entries, signal);
      },
    });
    const forked = yield* Effect.tryPromise({
      try: (signal) =>
        forkSession(preparation.sourceId, {
          upToMessageId: cut,
          title: CLAUDE_COMPACTION_TITLE,
          sessionStore: store(signal),
        }),
      catch: providerFailure,
    });
    const { copyFile } = preparation;
    if (forked.sessionId !== preparation.copyId || !copyFile || !copiedCut)
      return { status: "failed", reason: "The Claude session could not be copied." };
    const copyTokens = yield* this.#compactCopy(
      runtime.queryOptions,
      forked.sessionId,
      runtime.config.channelTools,
      runtime.config.directTools,
    );
    if (copyTokens === null) return { status: "failed", reason: "Claude did not compact the copy." };
    const compacted = yield* Effect.tryPromise({
      try: (signal) => readClaudeCompactedCopy(copyFile, copiedCut, signal),
      catch: providerFailure,
    });
    const sourceFromCut = yield* Effect.tryPromise({
      try: (signal) =>
        readClaudeTranscript(file, signal, { start: cutOffset, end: source.end, live: true, largeValues: "keep" }),
      catch: providerFailure,
    });
    const matches =
      compacted &&
      sourceFromCut &&
      claudePreparedCompactionTail({
        sourceFromCut: sourceFromCut.entries,
        copy: compacted,
        sourceSessionId: preparation.sourceId,
        copySessionId: forked.sessionId,
        cutPoint: cut,
        newUuid: randomUUID,
      });
    if (!matches) return { status: "failed", reason: "The compacted copy does not match the Claude session." };
    preparation.copyTokens = copyTokens;
    preparation.copy = compacted;
    return { status: "ready" };
  });

  readonly #compactCopy = Effect.fn("ClaudeAgentClient.compactCopy")(
    function* (
      this: ClaudeAgentClient,
      live: Options,
      copyId: string,
      channelTools: boolean,
      directTools: DirectToolCapabilities,
    ) {
      const {
        sessionId: _sessionId,
        title: _title,
        resumeSessionAt: _resumeSessionAt,
        resumeDropsTurn: _resumeDropsTurn,
        canUseTool: _canUseTool,
        onElicitation: _onElicitation,
        hooks: _hooks,
        mcpServers: _mcpServers,
        promptSuggestions: _promptSuggestions,
        includePartialMessages: _includePartialMessages,
        extraArgs,
        ...options
      } = live;
      const { "mcp-config": _mcpConfig, ...args } = extraArgs ?? {};
      const input = new AsyncMessageQueue();
      const canUseTool: CanUseTool = async () => ({
        behavior: "deny",
        message: COMPACTION_TOOLS_DISABLED_MESSAGE,
      });
      const claudeQuery = yield* Effect.acquireRelease(
        providerSync(() =>
          this.#createQuery({
            prompt: input,
            options: {
              ...options,
              ...(Object.keys(args).length > 0 ? { extraArgs: args } : {}),
              resume: copyId,
              persistSession: true,
              canUseTool,
              hooks: { SessionStart: [lostSkillsAfterCompaction()] },
              mcpServers: claudeCompactionStubServers(channelTools, directTools),
            },
          }),
        ),
        (opened) =>
          Effect.sync(() => {
            input.close();
            opened.close();
          }),
      );
      input.push({
        type: "user",
        message: { role: "user", content: CLAUDE_COMPACT_COMMAND },
        parent_tool_use_id: null,
        uuid: randomUUID(),
        session_id: copyId,
      });
      const iterator = claudeQuery[Symbol.asyncIterator]();
      let postTokens: number | null = null;
      let compacted = false;
      let failed = false;
      for (;;) {
        const next = yield* providerCall(() => iterator.next());
        if (next.done) break;
        const message = next.value;
        if (message.type === "system" && message.subtype === "compact_boundary") {
          compacted = true;
          postTokens = numberValue(getRecord(message, "compact_metadata")?.post_tokens);
        }
        if (message.type === "system" && message.subtype === "status" && message.compact_result === "failed")
          failed = true;
        if (message.type === "result") break;
      }
      if (!compacted || failed) return null;
      const usage = claudeQuery.getContextUsage
        ? yield* providerCall(() => claudeQuery.getContextUsage?.({ detail: "summary" })).pipe(
            Effect.timeoutOrElse({ duration: CLAUDE_COPY_EXIT_WAIT, orElse: () => Effect.succeed(null) }),
            Effect.orElseSucceed(() => null),
          )
        : null;
      input.close();
      yield* providerCall(async () => {
        for (;;) if ((await iterator.next()).done) return;
      }).pipe(Effect.timeoutOrElse({ duration: CLAUDE_COPY_EXIT_WAIT, orElse: () => Effect.void }), Effect.ignore);
      return (isRecord(usage) ? numberValue(usage.totalTokens) : null) ?? postTokens;
    },
    Effect.scoped,
    Effect.timeoutOrElse({ duration: CLAUDE_COPY_COMPACTION_TIMEOUT, orElse: () => Effect.succeed(null) }),
  );

  readonly #deleteCopy = Effect.fn("ClaudeAgentClient.deleteCopy")(
    function* (preparation: ClaudePreparedCompaction) {
      const file = preparation.copyFile;
      if (!file) return;
      const unused = yield* Effect.tryPromise({
        try: (signal) => isUnusedClaudeCompaction(file, signal),
        catch: providerFailure,
      });
      if (!unused) return;
      yield* providerCall(() => rm(file, { force: true }));
      yield* providerCall(() => rm(file.slice(0, -".jsonl".length), { recursive: true, force: true }));
    },
    (effect) => Effect.ignore(effect),
  );

  #stoppedBeforeStart(): ProviderClientOperationError {
    return providerFailure(
      new ProviderStoppedError("Claude", sourceText("error.provider.stoppedBeforeStart", { provider: "Claude" })),
    );
  }

  #sessionOpenTimedOut(): ProviderClientOperationError {
    return providerFailure(
      new ProviderSavedSessionOpenTimedOutError(
        sourceText(CLAUDE_STALLED_TEXTS.unopened, { provider: agentProviderName("claude") }),
      ),
    );
  }

  #turnActiveError(turn: ActiveTurn): Error {
    return turn.unprompted
      ? new ProviderTurnActiveError("Claude")
      : new Error("The Claude thread already has an active turn.");
  }

  #beginTurn(runtime: ThreadRuntime, turnId: string, unprompted: boolean): ActiveTurn {
    const turn: ActiveTurn = {
      id: turnId,
      itemId: `${turnId}:assistant`,
      reasoningItemId: `${turnId}:reasoning`,
      text: "",
      seenText: "",
      publishedText: "",
      lastNarration: null,
      narrationCount: 0,
      speaks: false,
      spokenNotices: new ClaudeTaskNoticeFilter(),
      thinkingBoundary: false,
      continuesCutReply: false,
      origins: runtime.endedTaskTurns.filter(isString),
      modelStep: "idle",
      writesFileChange: false,
      writesToolInput: false,
      heldSteers: [],
      steersUnreadAtText: new Set<string>(),
      followUpSteers: new Set<string>(),
      stopHookBlocked: false,
      reacted: false,
      endsQuiet: false,
      stepNeedsAnswer: false,
      askedForAnswer: false,
      replyEnded: false,
      joinedReply: null,
      thinking: "",
      thinkingStarted: false,
      thinkingBlocks: new Map<string, string>(),
      thinkingTail: null,
      heldUpdate: null,
      updateBlocks: new Set<string>(),
      thinkingSnapshotCounts: new Map<string, number>(),
      thinkingSnapshots: new Set<string>(),
      assistantMessages: new Map<string, string>(),
      requestUsage: new Map(),
      modelAnswered: false,
      toolCalls: new Map(),
      usageLimit: null,
      ranTools: false,
      authenticationFailed: false,
      accessDenied: false,
      balanceSpent: false,
      billingFailed: false,
      modelNotFound: false,
      retrying: false,
      retryStartedAt: 0,
      retryAttempts: 0,
      scheduledRoutine: false,
      connectionRetry: null,
      sandboxBlockedWarned: false,
      sandboxConnectionWarned: false,
      unprompted,
      endedTasks: unprompted ? runtime.unreportedTasks : [],
      prompt: null,
      messageIds: new Set<string>(),
      untakenSteerIds: new Set<string>(),
      stoppedSteers: [],
      hostToolCalls: new Set<AbortController>(),
      promptStarted: false,
      lastActivityAt: Date.now(),
      stalled: null,
      hostCallsStoppedAt: null,
      hostRequests: 0,
      personRequests: 0,
      stopRequested: false,
      refused: false,
      refusedPrompt: null,
      workRemovedBefore: false,
      clearedConversation: false,
    };
    const continues =
      unprompted && !runtime.endedTaskTurns.includes(null) ? runtime.endedTaskTurns.filter(isString) : [];
    const taskReports = continues.length > 0 ? runtime.endedTaskReports : [];
    runtime.endedTaskTurns = [];
    runtime.endedTaskReports = [];
    if (!unprompted) runtime.subagentLimit = null;
    else
      for (const [uuid, steer] of runtime.unreadSteers) {
        if (!steer.startedAfterTurn) continue;
        runtime.unreadSteers.delete(uuid);
        turn.followUpSteers.add(steer.deliveryId);
      }
    runtime.activeTurn = turn;
    runtime.nextTurnId = null;
    runtime.awaitsResultTurn = false;
    runtime.unreportedTasks = [];
    this.skipLostWorkWake(runtime.id);
    startClaudePlanTurn(runtime.plan);
    this.#threads.holdForTurn(runtime);
    this.emit("notification", {
      method: "turn/started",
      params: {
        threadId: runtime.id,
        turn: { id: turnId, status: "inProgress" },
        ...(runtime.config.model ? { model: runtime.config.model } : {}),
        ...(runtime.config.effort ? { effort: runtime.config.effort } : {}),
        ...(unprompted ? { unprompted } : {}),
        ...(continues.length > 0 ? { continues } : {}),
        ...(taskReports.length > 0 ? { taskReports } : {}),
      },
    });
    return turn;
  }

  #noteEndedTask(runtime: ThreadRuntime, message: ClaudeStreamMessage, taskId: string, origin: string | null): void {
    const turn = runtime.activeTurn;
    const report = endedBackgroundTaskReport(runtime.subagents, message, taskId);
    if (!turn) {
      runtime.endedTaskTurns.push(origin);
      if (origin !== null && report !== null && !runtime.userStoppedTasks.has(taskId))
        runtime.endedTaskReports.push({ origin, text: report });
      if (isString(message.run_id))
        runtime.nextTurnId = claudeTaskTurnId(
          isString(message.session_id) ? message.session_id : runtime.id,
          taskId,
          message.run_id,
        );
    } else if (turn.unprompted && origin !== turn.id)
      this.emit("notification", {
        method: "openbot/turn-continues",
        params: { threadId: runtime.id, turnId: turn.id, continues: origin, ...(report ? { report } : {}) },
      });
  }

  #holdSubagentLimit(runtime: ThreadRuntime, message: ClaudeStreamMessage): void {
    const text = messageText(message.message);
    const refusal = claudeUsageLimitRefusal(message);
    if (
      (!claudeTimedRefusal(refusal, text) && isSpentBalanceDiagnostic(text)) ||
      (!refusal && !isPlanLimitDiagnostic(text))
    )
      return;
    if (runtime.activeTurn && !runtime.activeTurn.unprompted) return;
    runtime.subagentLimit = {
      resetsAt: refusal?.resetsAt ?? null,
      text: text || sourceText("error.provider.usageLimitReached"),
      ...(refusal?.creditsRefused ? { creditsRefused: true as const } : {}),
    };
  }

  #outputTurn(runtime: ThreadRuntime): ActiveTurn {
    return runtime.activeTurn ?? this.#beginTurn(runtime, runtime.nextTurnId ?? randomUUID(), true);
  }

  readonly #steerTurnEffect = Effect.fn("ClaudeAgentClient.steerTurn")(function* (
    this: ClaudeAgentClient,
    params: unknown,
  ): Effect.fn.Return<{ turnId: string }, ProviderClientOperationError> {
    const threadId = yield* providerSync(() => requiredString(params, "threadId"));
    const expectedTurnId = yield* providerSync(() => requiredString(params, "expectedTurnId"));
    const runtime = this.#threads.get(threadId);
    if (!runtime?.activeTurn || runtime.activeTurn.id !== expectedTurnId) {
      return yield* providerFailure(new Error(sourceText("error.backend.steerTurnChanged")));
    }
    return yield* runtime.steers.withPermit(this.#takeSteer(runtime, threadId, expectedTurnId, params));
  });

  readonly #takeSteer = Effect.fn("ClaudeAgentClient.takeSteer")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    threadId: string,
    expectedTurnId: string,
    params: unknown,
  ): Effect.fn.Return<{ turnId: string }, ProviderClientOperationError> {
    const expectedTurn = Effect.suspend(() =>
      runtime.activeTurn?.id === expectedTurnId
        ? Effect.succeed(runtime.activeTurn)
        : providerFailure(new Error(sourceText("error.backend.steerTurnChanged"))),
    );
    const waitsForRunningTools = isRecord(params) && params.waitsForRunningTools === true;
    const movingTurn = yield* expectedTurn;
    const tasks =
      !waitsForRunningTools && movingTurn.personRequests === 0 && runtime.query.backgroundTasks
        ? this.#tasksToBackground(runtime, movingTurn)
        : null;
    if (tasks) yield* this.#backgroundTasks(runtime, tasks.toolUseIds);
    const turn = yield* expectedTurn;
    const clientId = getString(params, "clientUserMessageId");
    if (isRecord(params) && params.speaksReply === true && !turn.speaks) {
      turn.speaks = true;
      if (turn.text) this.#speakText(runtime, turn, turn.text, false);
    }
    const messageId = promptUuid(runtime, clientId);
    takePrompt(runtime, messageId);
    turn.messageIds.add(messageId);
    if (clientId) runtime.unreadSteers.set(messageId, { deliveryId: clientId, turnId: turn.id });
    if (turn.text && clientId && isUuid(clientId)) turn.steersUnreadAtText.add(clientId);
    const { notes, text } = readPromptText(params);
    const notesBeforeText = tasks?.bash && !text.startsWith("/") ? [BASH_STEER_NOTE, ...notes] : notes;
    const steer: SDKUserMessage = {
      type: "user",
      message: {
        role: "user",
        content:
          notesBeforeText.length > 0
            ? [...notesBeforeText, text].map((block) => ({ type: "text" as const, text: block }))
            : text,
      },
      parent_tool_use_id: null,
      uuid: messageId,
      session_id: threadId,
    };
    const interrupts = !waitsForRunningTools && turn.personRequests === 0 && turn.toolCalls.size === 0;
    if (interrupts && turn.modelStep === "reply") turn.heldSteers.push(steer);
    else this.#pushSteer(runtime, steer, interrupts && turn.modelStep === "working" && !runtime.compacting);
    if (isRecord(params) && Array.isArray(params.input)) this.#turnContext.noteSteer(threadId, params.input);
    return { turnId: turn.id };
  });

  #tasksToBackground(runtime: ThreadRuntime, turn: ActiveTurn) {
    const toolUseIds: string[] = [];
    let bash = false;
    for (const [toolUseId, call] of turn.toolCalls) {
      if (call.name === "Bash") {
        bash = true;
        if (call.bash === "foreground") toolUseIds.push(toolUseId);
        else call.bash ??= "moveOnStart";
        continue;
      }
      const subagent = subagentFor(runtime.subagents, toolUseId);
      if (subagent?.status === "running" && subagent.background !== true) toolUseIds.push(toolUseId);
    }
    return { toolUseIds, bash };
  }

  readonly #backgroundTasks = Effect.fn("ClaudeAgentClient.backgroundTasks")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    toolUseIds: string[],
  ) {
    const query = runtime.query;
    if (toolUseIds.length === 0 || !query.backgroundTasks) return;
    const moves = yield* Effect.promise(() =>
      Promise.allSettled(toolUseIds.map((toolUseId) => query.backgroundTasks?.(toolUseId))),
    ).pipe(Effect.timeoutOption(CLAUDE_STEER_BACKGROUND_WAIT_MS));
    if (Option.isNone(moves)) {
      queryLogger.warn("Claude did not move its tasks to the background in time for a steer.", {
        threadId: runtime.id,
      });
      return;
    }
    if (moves.value.some((move) => move.status === "rejected" || move.value === false))
      queryLogger.warn("Claude could not move a task to the background for a steer.", { threadId: runtime.id });
  });

  #pushSteer(runtime: ThreadRuntime, steer: SDKUserMessage, now: boolean): void {
    if (now && steer.uuid) runtime.activeTurn?.untakenSteerIds.add(steer.uuid);
    runtime.input.push(now ? { ...steer, priority: "now" } : steer);
  }

  #takeListedSteers(runtime: ThreadRuntime, message: ClaudeStreamMessage): void {
    const listed = takenMessageIds(message);
    const taken = listed.flatMap((uuid) => runtime.unreadSteers.get(uuid)?.deliveryId ?? []);
    for (const uuid of listed) runtime.unreadSteers.delete(uuid);
    const turnId = listed.at(-1);
    if (taken.length > 0 && turnId && !runtime.activeTurn && message.type !== "result")
      this.#beginTurn(runtime, turnId, true);
    this.#noteFollowUpSteers(runtime, taken);
  }

  #noteFollowUpSteers(runtime: ThreadRuntime, deliveryIds: readonly string[]): void {
    const turn = runtime.activeTurn;
    if (turn?.unprompted) for (const deliveryId of deliveryIds) turn.followUpSteers.add(deliveryId);
  }

  #noteSteerLifecycle(runtime: ThreadRuntime, uuid: unknown, state: unknown): void {
    const steer = isString(uuid) ? runtime.unreadSteers.get(uuid) : undefined;
    if (!isString(uuid) || !steer) return;
    if (state === "queued") {
      steer.queued = isUuid(steer.deliveryId);
      const turn = runtime.activeTurn;
      if (steer.queued && turn?.text && turn.id === steer.turnId) turn.steersUnreadAtText.add(steer.deliveryId);
    }
    if (state === "started" && !runtime.activeTurn) steer.startedAfterTurn = true;
    else if (state === "started" || steer.startedAfterTurn) {
      runtime.unreadSteers.delete(uuid);
      this.#noteFollowUpSteers(runtime, [steer.deliveryId]);
    }
  }

  #unreadSteerIds(runtime: ThreadRuntime, turn: ActiveTurn): string[] {
    return [...runtime.unreadSteers.values()].flatMap(({ deliveryId, turnId, queued }) =>
      queued && turnId === turn.id ? [deliveryId] : [],
    );
  }

  #releaseHeldSteers(runtime: ThreadRuntime, now: boolean): void {
    const turn = runtime.activeTurn;
    if (!turn) return;
    const held = turn.heldSteers.splice(0);
    if (turn.stopRequested) return;
    const interrupts = now && turn.personRequests === 0 && turn.toolCalls.size === 0 && !runtime.compacting;
    try {
      for (const steer of held) this.#pushSteer(runtime, steer, interrupts);
    } catch {}
  }

  #startModelStep(runtime: ThreadRuntime, step: "working" | "reply", keepsCutReply = true): void {
    const turn = runtime.activeTurn;
    if (!turn || (keepsCutReply && turn.continuesCutReply)) return;
    turn.modelStep = step;
    if (step === "working") this.#releaseHeldSteers(runtime, true);
  }

  readonly #promptLifecycle = Effect.fn("ClaudeAgentClient.promptLifecycle")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    uuid: unknown,
    state: unknown,
  ) {
    const turn = runtime.activeTurn;
    const prompt = turn?.prompt;
    if (!turn || !prompt || uuid !== prompt.message.uuid) return;
    if (state === "started") turn.promptStarted = true;
    if (state !== "completed" || turn.promptStarted) return;
    if (prompt.retries >= SKIPPED_PROMPT_RETRIES) {
      queryLogger.warn("Claude skipped a message with each new id.", { threadId: runtime.id, retries: prompt.retries });
      yield* this.#completeTurn(runtime, "failed", sourceText("error.provider.acpNoAnswer", { provider: "Claude" }));
      return;
    }
    const retryId = promptUuid(runtime, prompt.requestedId ?? turn.id);
    takePrompt(runtime, retryId);
    prompt.message = { ...prompt.message, uuid: retryId };
    turn.messageIds.add(retryId);
    prompt.retries += 1;
    queryLogger.warn("Claude skipped a message that its session holds, so it goes again with a new id.", {
      threadId: runtime.id,
      retries: prompt.retries,
    });
    try {
      runtime.input.push(prompt.message);
    } catch {}
  });

  readonly #consume = Effect.fn("ClaudeAgentClient.consume")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
  ): Effect.fn.Return<void, ProviderClientOperationError> {
    try {
      let complete = false;
      providerResult(
        yield* Effect.result(
          Effect.acquireUseRelease(
            providerSync(() => runtime.query[Symbol.asyncIterator]()),
            (iterator) =>
              Effect.gen({ self: this }, function* () {
                for (;;) {
                  const next = yield* providerCall(() => iterator.next());
                  if (next.done) {
                    complete = true;
                    break;
                  }
                  yield* this.#handleMessage(runtime, next.value);
                }
              }),
            (iterator) => (complete ? Effect.void : providerCall(() => iterator.return?.()).pipe(Effect.asVoid)),
          ),
        ),
      );
      if (this.#running && this.#threads.get(runtime.id) === runtime && !runtime.verifyingDrop) {
        this.#fail(new Error("Claude session stream ended unexpectedly."));
      }
    } catch (caught) {
      if (!this.#running || this.#threads.get(runtime.id) !== runtime || runtime.verifyingDrop) return;
      const failure = runtime.stderr.addTo(caught);
      if (runtime.starting && CLAUDE_SIDELOAD_FLAGS_REFUSED.test(String(failure))) return;
      yield* this.#endFailedQuery(runtime, failure);
    }
  });

  readonly #endFailedQuery = Effect.fn("ClaudeAgentClient.endFailedQuery")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    error: unknown,
  ) {
    if (reportsMissingClaudeSession(error)) this.#missingSessions.add(runtime.id);
    const noSandbox = CLAUDE_SANDBOX_UNAVAILABLE.test(String(error));
    if (!noSandbox && !runtime.answered) {
      if (runtime.activeTurn) yield* this.#completeTurn(runtime, "failed", error);
      this.#fail(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    queryLogger.warn(
      noSandbox ? "Claude cannot start its sandbox for a Workspace only thread." : "A Claude query failed.",
      { threadId: runtime.id, error: redactText(String(error)) },
    );
    this.#keepLostWork(runtime);
    if (noSandbox && !runtime.config.persistSession && !runtime.activeTurn) this.#sandboxlessThreads.add(runtime.id);
    yield* runtime.config.persistSession
      ? this.#threads.releaseNow(runtime)
      : Effect.forkIn(this.#threads.close(runtime), this.#scope, { startImmediately: true });
    const turn = runtime.activeTurn;
    if (!turn) return;
    for (const [toolCallId, { name }] of turn.toolCalls) this.#emitToolCall(runtime, toolCallId, name, true);
    turn.toolCalls.clear();
    yield* this.#completeTurn(runtime, "failed", error, true);
  });

  #emitTurnProgress(runtime: ThreadRuntime, turn: ActiveTurn, detail: string, retry?: TurnRetryWait): void {
    this.emit("notification", {
      method: "openbot/turn-progress",
      params: { threadId: runtime.id, turnId: turn.id, detail, ...(retry ? { retry } : {}) },
    });
  }

  #showFileChangeBeingWritten(runtime: ThreadRuntime, name: string | null): void {
    const turn = runtime.activeTurn;
    if (!turn || !name) return;
    const item = { type: "toolCall", name };
    const activity = toolActivity(item, false);
    const detail = toolProgressText(item, false);
    if (activity !== "editing" || !detail) return;
    turn.writesFileChange = true;
    this.emit("notification", {
      method: "openbot/turn-progress",
      params: { threadId: runtime.id, turnId: turn.id, detail, activity, running: true },
    });
  }

  #endUnfinishedToolInput(runtime: ThreadRuntime): void {
    const turn = runtime.activeTurn;
    if (!turn) return;
    turn.writesToolInput = false;
    if (!turn.writesFileChange) return;
    turn.writesFileChange = false;
    this.#emitTurnProgress(runtime, turn, sourceText("status.messaging.working"));
  }

  #fail(error: Error): void {
    if (!this.#running) return;
    this.#running = false;
    this.emit("exit", error);
  }

  readonly #handleMessage = Effect.fn("ClaudeAgentClient.handleMessage")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    message: ClaudeStreamMessage,
  ) {
    if (message.type === "prompt_suggestion") {
      this.#suggestNextPrompt(runtime, message.suggestion);
      return;
    }
    runtime.lastOutputAt = Date.now();
    const apiRetry = message.type === "system" && message.subtype === "api_retry";
    const unreachable = apiRetry && message.error_status === null && !message.no_response;
    if (runtime.activeTurn && !showsNoProgress(message)) {
      runtime.activeTurn.lastActivityAt = runtime.lastOutputAt;
      runtime.activeTurn.hostCallsStoppedAt = null;
    }
    runtime.answered = true;
    if (message.hook_id && message.subtype === "hook_started") runtime.startHooks.add(message.hook_id);
    if (message.hook_id && message.subtype === "hook_response") runtime.startHooks.delete(message.hook_id);
    if (!message.parent_tool_use_id) this.#takeListedSteers(runtime, message);
    if (message.type === "command_lifecycle") {
      this.#noteSteerLifecycle(runtime, message.command_uuid, message.state);
      yield* this.#promptLifecycle(runtime, message.command_uuid, message.state);
      return;
    }
    if (
      runtime.activeTurn &&
      message.parent_tool_use_id === null &&
      (message.type === "stream_event" || message.type === "assistant")
    )
      runtime.activeTurn.promptStarted = true;
    if (message.type === "assistant") {
      if (runtime.activeTurn && (message.parent_tool_use_id !== null || !message.uuid))
        recordClaudeRequest(runtime.activeTurn, message.message);
      const cacheTtl = message.parent_tool_use_id ? null : claudeCacheWriteTtlMs(message.message);
      if (cacheTtl !== null) this.#cacheTtls.set(runtime.id, cacheTtl);
      if (!message.parent_tool_use_id && runtime.activeTurn && !runtime.compacting)
        this.#emitLiveContextUsage(runtime, message.message);
    }
    if (message.type === "system" && message.subtype === "init") {
      if (Array.isArray(message.capabilities))
        runtime.cancelsQueuedOnStop = message.capabilities.includes("interrupt_cancel_queued_v1");
      yield* this.#reportFailedMcpServers(runtime, message);
    }
    if (message.type === "system" && message.subtype === "informational") {
      const restriction = getRecord(message, "model_restriction");
      const requested = getString(restriction, "requested_model");
      const effective = getString(restriction, "effective_model");
      if (requested && effective) this.#followRestrictedModel(runtime, requested, effective);
    }
    if (message.type === "system" && message.subtype === "status") {
      const status =
        message.status === "compacting"
          ? "running"
          : message.compact_result === "success"
            ? "completed"
            : message.compact_result === "failed"
              ? "failed"
              : runtime.compacting && message.status === null && message.permissionMode === undefined
                ? "stopped"
                : null;
      if (status) runtime.compacting = status === "running";
      if (status)
        this.emit("notification", { method: "openbot/context-compaction", params: { threadId: runtime.id, status } });
      return;
    }
    if (message.type === "system" && message.subtype === "model_refusal_no_fallback") {
      if (runtime.activeTurn) {
        runtime.activeTurn.refused = true;
        if (isString(message.refused_user_message_uuid))
          runtime.activeTurn.refusedPrompt = message.refused_user_message_uuid;
      }
      return;
    }
    if (apiRetry) {
      const turn = runtime.activeTurn;
      if (!turn || typeof message.attempt !== "number" || typeof message.max_retries !== "number") return;
      const now = Date.now();
      if (!turn.retrying) turn.retryStartedAt = now;
      turn.connectionRetry =
        turn.scheduledRoutine && unreachable ? { since: turn.connectionRetry?.since ?? now, latest: now } : null;
      turn.retrying = true;
      turn.retryAttempts = message.attempt;
      const wait: TurnRetryWait = {
        attempt: message.attempt,
        maxAttempts: message.max_retries,
        nextAttemptAt:
          now + (typeof message.retry_delay_ms === "number" ? Math.max(0, Math.round(message.retry_delay_ms)) : 0),
        startedAt: turn.retryStartedAt,
      };
      this.#emitTurnProgress(
        runtime,
        turn,
        sourceText(unreachable ? "status.provider.retryUnreachable" : "status.provider.retryServerError", {
          provider: "Claude",
          attempt: message.attempt,
          maxAttempts: message.max_retries,
        }),
        isTurnRetryWait(wait) ? wait : undefined,
      );
      return;
    }
    if (
      (message.type === "stream_event" || message.type === "assistant") &&
      !message.error &&
      runtime.activeTurn?.retrying
    ) {
      runtime.activeTurn.retrying = false;
      runtime.activeTurn.connectionRetry = null;
      this.#emitTurnProgress(
        runtime,
        runtime.activeTurn,
        sourceText("status.provider.retryRecovered", { provider: "Claude" }),
      );
    }
    if (message.type === "system" && message.subtype === "background_tasks_changed")
      return this.#updateBackgroundRoster(runtime, message.tasks);
    if (message.type === "system" && message.subtype?.startsWith("task_") && isString(message.task_id)) {
      const turn = runtime.activeTurn;
      if (message.subtype === "task_started") {
        if (turn && isString(message.tool_use_id)) {
          const call = turn.toolCalls.get(message.tool_use_id);
          if (call?.name === "Bash") {
            const moveOnStart = call.bash === "moveOnStart";
            call.bash = message.is_backgrounded ? "background" : "foreground";
            if (moveOnStart && call.bash === "foreground" && !turn.stopRequested && turn.personRequests === 0)
              yield* Effect.forkIn(this.#backgroundTasks(runtime, [message.tool_use_id]), this.#scope, {
                startImmediately: true,
              });
          }
        }
        const origin = startedTaskOrigin(runtime.taskTurns, message, turn);
        if (origin !== undefined) runtime.taskTurns.set(message.task_id, origin);
        yield* this.#findSubagentLaunch(runtime, message, message.task_id);
      } else if (message.subtype === "task_notification" && !endsEarlierRun(runtime.subagents, { ...message })) {
        const owner = runtime.taskTurns.get(message.task_id);
        runtime.taskTurns.delete(message.task_id);
        if (owner !== SUBAGENT_OWNED_TASK) this.#noteEndedTask(runtime, message, message.task_id, owner ?? null);
      }
    }
    if (message.type === "system" && message.subtype?.startsWith("task_")) {
      this.#emitSubagents(runtime, foldClaudeTaskMessage(runtime.subagents, message, new Date().toISOString()));
      return;
    }
    if (message.type === "conversation_reset") {
      this.#turnContext.resend(runtime.id);
      const turn = runtime.activeTurn;
      if (turn && message.trigger === "clear" && clearsOwnPrompt(turn, message)) turn.clearedConversation = true;
      return;
    }
    if (message.type === "system" && message.subtype === "compact_boundary") {
      runtime.compacting = false;
      this.#turnContext.noteCompaction(runtime.id);
      this.emit("notification", {
        method: "openbot/context-compaction",
        params: {
          threadId: runtime.id,
          status: "completed",
        },
      });
      return;
    }
    if (message.context_usage && !message.parent_tool_use_id && isRecord(message.context_usage)) {
      this.#emitContextUsage(runtime, message.context_usage.total_tokens, message.context_usage.raw_max_tokens);
    }
    if (message.type === "rate_limit_event") {
      const info = message.rate_limit_info;
      if (!isDynamicRecord(info)) return;
      const turn = runtime.activeTurn;
      if (turn && info.status === "rejected" && !claudeOverageAllowed(info)) {
        turn.usageLimit = {
          resetsAt: claudeResetSeconds(info.resetsAt),
          text: turn.usageLimit?.text ?? null,
          ...(turn.usageLimit?.creditsRefused || claudeOverageRefused(info) ? { creditsRefused: true as const } : {}),
        };
      }
      const windows = claudePushedWindows(info);
      if (windows)
        this.emit("notification", {
          method: "account/rateLimits/updated",
          params: { rateLimits: { limitId: "claude", ...windows } },
        });
      return;
    }

    if (
      (message.type === "stream_event" || message.type === "assistant") &&
      !runtime.activeTurn &&
      message.parent_tool_use_id === null &&
      message.user_message_uuid &&
      isUuid(message.user_message_uuid) &&
      !message.resume_reason
    )
      runtime.nextTurnId = message.user_message_uuid;
    else if (
      !runtime.activeTurn &&
      runtime.nextTurnId === null &&
      message.parent_tool_use_id === null &&
      !message.resume_reason &&
      isString(message.session_id)
    ) {
      const apiMessageId = claudeReplyMessageId(message);
      if (apiMessageId) runtime.nextTurnId = claudeWakeTurnId(message.session_id, apiMessageId);
    }
    if (message.type === "stream_event" && message.parent_tool_use_id === null) {
      const event = message.event;
      if (!isRecord(event)) return;
      const { delta, content_block: block } = event;
      if (event.type === "message_start") {
        this.#closeBlockedReply(runtime);
        this.#endUnfinishedToolInput(runtime);
        this.#releaseHeldUpdate(runtime);
        runtime.streamMessage = {
          id: getString(event.message, "id"),
          sendsUpdates: CLAUDE_THINKING_UPDATE_MODELS.test(getString(event.message, "model") ?? ""),
          thinkingBlocks: new Map<number, string>(),
          answerNotices: new ClaudeTaskNoticeFilter(),
        };
        this.#startModelStep(runtime, "working");
        if (!runtime.config.persistSession)
          this.emit("notification", { method: MODEL_STARTED_METHOD, params: { threadId: runtime.id } });
      } else if (event.type === "message_delta") {
        this.#releaseHeldUpdate(runtime);
        const request = runtime.streamMessage.id
          ? runtime.activeTurn?.requestUsage.get(runtime.streamMessage.id)
          : undefined;
        if (request) request.usage = mergedRequestUsage(request.usage, event.usage);
        const stopReason = isRecord(delta) ? delta.stop_reason : null;
        if (runtime.activeTurn && isString(stopReason)) {
          runtime.activeTurn.continuesCutReply = stopReason === "max_tokens";
          if (stopReason === "end_turn" && runtime.activeTurn.text) runtime.activeTurn.replyEnded = true;
          if (stopReason !== "max_tokens") {
            runtime.activeTurn.modelStep = "idle";
            this.#releaseHeldSteers(runtime, false);
          }
        }
      } else if (event.type === "content_block_start" && isRecord(block)) {
        switch (block.type) {
          case "text":
            this.#releaseHeldUpdate(runtime);
            this.#startModelStep(runtime, "reply");
            break;
          case "thinking":
          case "redacted_thinking":
            this.#releaseHeldUpdate(runtime);
            this.#startModelStep(runtime, "working");
            if (block.type === "thinking") this.#streamThinkingBlock(runtime, event.index, true);
            this.#markThinkingBoundary(runtime);
            break;
          case "tool_use":
          case "server_tool_use":
          case "mcp_tool_use":
            this.#flushNarration(runtime);
            this.#showHeldUpdate(runtime);
            this.#startModelStep(runtime, "working", false);
            this.#showFileChangeBeingWritten(runtime, getString(block, "name"));
            if (runtime.activeTurn) runtime.activeTurn.writesToolInput = true;
            break;
        }
      } else if (event.type === "content_block_stop") {
        if (runtime.activeTurn) runtime.activeTurn.writesToolInput = false;
        if (runtime.config.streamAnswer)
          this.#emitUnfinishedAnswer(runtime, event.index, runtime.streamMessage.answerNotices.push("", true));
      } else if (event.type === "content_block_delta" && isRecord(delta)) {
        if (delta.type === "text_delta" && isString(delta.text)) {
          const turn = this.#outputTurn(runtime);
          turn.continuesCutReply = false;
          if (turn.modelStep === "idle") turn.modelStep = "reply";
          this.#closeThinkingBoundary(runtime);
          if (delta.text) this.#separateEndedReply(runtime);
          this.#bufferText(runtime, delta.text);
          if (runtime.config.streamAnswer && !runtime.config.outputSchema)
            this.#emitUnfinishedAnswer(
              runtime,
              event.index,
              runtime.streamMessage.answerNotices.push(delta.text, false),
            );
        } else if (delta.type === "thinking_delta" && isString(delta.thinking)) {
          const turn = this.#outputTurn(runtime);
          if (turn.modelStep === "idle") turn.modelStep = "working";
          this.#appendThinking(runtime, this.#streamThinkingBlock(runtime, event.index, false), delta.thinking);
        } else if (delta.type === "signature_delta") {
          const held = runtime.activeTurn?.heldUpdate;
          if (held) held.isNote = isClaudeProgressNote(delta.signature);
        } else if (delta.type === "input_json_delta" && isString(delta.partial_json)) {
          if (runtime.config.streamAnswer) this.#emitUnfinishedAnswer(runtime, event.index, delta.partial_json);
        }
      }
      return;
    }

    if (message.type === "assistant" && message.parent_tool_use_id && message.uuid) {
      if (message.error === "rate_limit") this.#holdSubagentLimit(runtime, message);
      this.#emitSubagents(
        runtime,
        foldClaudeSubagentMessage(runtime.subagents, message.parent_tool_use_id, message.uuid, message.message),
      );
      return;
    }
    if (message.type === "assistant") {
      if (message.parent_tool_use_id !== null || !message.uuid || isClaudeNoResponsePlaceholder(message.message))
        return;
      const turn = this.#outputTurn(runtime);
      recordClaudeRequest(turn, message.message);
      const text = messageText(message.message);
      switch (message.error) {
        case "max_output_tokens":
          break;
        case "rate_limit": {
          const refusal = claudeUsageLimitRefusal(message);
          if (!claudeTimedRefusal(refusal ?? turn.usageLimit, text) && isSpentBalanceDiagnostic(text)) {
            turn.usageLimit = null;
            turn.balanceSpent = true;
          } else if (turn.usageLimit || refusal || isPlanLimitDiagnostic(text)) {
            turn.usageLimit = {
              resetsAt: refusal?.resetsAt ?? turn.usageLimit?.resetsAt ?? null,
              text: text || null,
              ...(turn.usageLimit?.creditsRefused || refusal?.creditsRefused ? { creditsRefused: true as const } : {}),
            };
          }
          return;
        }
        case "authentication_failed":
          turn.authenticationFailed = true;
          if (CLAUDE_ACCESS_DENIED.test(text)) turn.accessDenied = true;
          queryLogger.warn("Claude refused the sign-in of a turn.", { error: redactText(text) });
          return;
        case "billing_error":
          turn.billingFailed = true;
          return;
        case "model_not_found":
          turn.modelNotFound = true;
          return;
        default:
          if (isClaudeErrorReply(message.error)) return;
      }
      this.#closeBlockedReply(runtime);
      const thinking = messageThinking(message.message);
      const narration = thinking && textBeforeThinking(message.message);
      if (narration) {
        turn.assistantMessages.set(message.uuid, narration);
        this.#reconcileText(runtime, [...turn.assistantMessages.values()].join(""));
        this.#flushNarration(runtime);
      }
      if (!turn.thinkingSnapshots.has(message.uuid)) {
        turn.thinkingSnapshots.add(message.uuid);
        const messageId = getString(message.message, "id") ?? message.uuid;
        for (const { text: blockText, isNote } of messageThinkingBlocks(message.message)) {
          const ordinal = turn.thinkingSnapshotCounts.get(messageId) ?? 0;
          turn.thinkingSnapshotCounts.set(messageId, ordinal + 1);
          const key = `${messageId}:thinking:${ordinal}`;
          if (turn.heldUpdate?.key === key) {
            turn.heldUpdate = { key, text: blockText || turn.heldUpdate.text, isNote };
          } else if (blockText && !turn.updateBlocks.has(key)) {
            if (runtime.showsReasoning && isNote && !turn.thinkingBlocks.has(key)) {
              this.#releaseHeldUpdate(runtime);
              turn.heldUpdate = { key, text: blockText, isNote };
            } else this.#setThinkingBlock(runtime, key, blockText, false);
          }
        }
      }
      if (text) {
        if (shownReplyText(runtime, text)) turn.stepNeedsAnswer = false;
        turn.assistantMessages.set(message.uuid, text);
        this.#reconcileText(runtime, [...turn.assistantMessages.values()].join(""));
      }
      const toolCalls = messageToolCalls(message.message);
      if (toolCalls.length > 0) {
        turn.ranTools = true;
        turn.writesFileChange = false;
        this.#flushNarration(runtime);
        if (turn.heldUpdate?.isNote) this.#showHeldUpdate(runtime);
      }
      for (const toolCall of toolCalls) {
        if (turn.toolCalls.has(toolCall.id)) continue;
        const name = claudeBridgedToolName(toolCall.name, toolCall.input);
        turn.toolCalls.set(toolCall.id, { name, input: completedToolInput(toolCall.input) });
        this.#showMessage(runtime, turn, shownMessageText(toolCall), true);
        if (name !== CLAUDE_REACTION_TOOL) turn.stepNeedsAnswer = true;
        this.#emitToolCall(runtime, toolCall.id, name, false, toolCall.input);
        const plan = foldClaudePlanCall(runtime.plan, toolCall);
        if (plan === UNTRACKED_CLAUDE_PLAN) this.#emitUntrackedPlan(runtime);
        else if (plan) this.#emitPlan(runtime, plan);
        this.#emitSubagents(
          runtime,
          foldClaudeSubagentCall(runtime.subagents, turn.id, toolCall, new Date().toISOString()),
        );
      }
      return;
    }

    if (message.type === "user") {
      const turn = runtime.activeTurn;
      if (!turn) return;
      if (!message.parent_tool_use_id && messageText(message.message).startsWith(CLAUDE_STOP_HOOK_FEEDBACK)) {
        turn.stopHookBlocked = true;
        turn.replyEnded = false;
        turn.joinedReply = null;
      }
      for (const { id: toolCallId, text, isError, returnedPicture } of messageToolResults(message.message)) {
        if (!message.parent_tool_use_id) {
          const plan = foldClaudePlanResult(runtime.plan, toolCallId, message.tool_use_result, text, isError);
          if (plan) this.#emitPlan(runtime, plan);
          this.#emitSubagents(
            runtime,
            foldClaudeSubagentResult(
              runtime.subagents,
              toolCallId,
              message.tool_use_result,
              isError,
              text,
              new Date().toISOString(),
            ),
          );
        }
        const call = turn.toolCalls.get(toolCallId);
        if (!call) continue;
        turn.toolCalls.delete(toolCallId);
        if (turn.toolCalls.size === 0) turn.modelStep = "working";
        this.#emitToolCall(
          runtime,
          toolCallId,
          call.name,
          true,
          call.input,
          isError ? text : null,
          isError ? null : text,
          returnedPicture,
        );
        const lostServer =
          isError && runtime.mcpRecovery ? lostClaudeMcpServer(runtime.mcpRecovery.servers, call.name, text) : null;
        if (runtime.mcpRecovery && lostServer)
          yield* Effect.forkIn(this.#reconnectLostMcpServer(runtime, runtime.mcpRecovery, lostServer), this.#scope, {
            startImmediately: true,
          });
        if (
          call.name === "Bash" &&
          runtime.config.workspaceOnly &&
          !turn.sandboxBlockedWarned &&
          CLAUDE_SANDBOX_BLOCKED.test(text)
        ) {
          turn.sandboxBlockedWarned = true;
          queryLogger.warn("The Claude sandbox cannot start the agent's commands.");
          this.emit("notification", {
            method: "warning",
            params: { threadId: runtime.id, turnId: turn.id, message: sourceText("error.agent.claudeSandboxBlocked") },
          });
        }
        if (
          call.name === "Bash" &&
          runtime.config.workspaceOnly &&
          !turn.sandboxConnectionWarned &&
          claudeSandboxBlockedConnection(text)
        ) {
          turn.sandboxConnectionWarned = true;
          queryLogger.warn("The Claude sandbox blocked a direct connection of the agent's command.");
          this.emit("notification", {
            method: "warning",
            params: {
              threadId: runtime.id,
              turnId: turn.id,
              message: sourceText("error.agent.claudeSandboxConnectionBlocked"),
            },
          });
        }
      }
      return;
    }

    if (message.type !== "result") return;
    runtime.nextTurnId = null;
    if (!runtime.activeTurn) runtime.lastCompletedTurnId = null;
    if (runtime.activeTurn) {
      runtime.activeTurn.modelStep = "idle";
      this.#releaseHeldSteers(runtime, false);
    }
    const fastModeDisabledReason =
      runtime.appliedFastMode && isString(message.fast_mode_disabled_reason) ? message.fast_mode_disabled_reason : null;
    if (fastModeDisabledReason && fastModeDisabledReason !== runtime.fastModeDisabledReason) {
      queryLogger.warn("Claude ran a fast mode turn at the standard speed.", { reason: fastModeDisabledReason });
      const warning = claudeFastModeWarning(fastModeDisabledReason);
      if (warning && runtime.activeTurn) {
        this.emit("notification", {
          method: "warning",
          params: { threadId: runtime.id, turnId: runtime.activeTurn.id, message: warning },
        });
        runtime.fastModeDisabledReason = fastModeDisabledReason;
      }
    } else runtime.fastModeDisabledReason = fastModeDisabledReason;
    if (
      message.subtype === "success" &&
      message.total_cost_usd !== undefined &&
      message.total_cost_usd < runtime.usageCost
    )
      runtime.restartedModels = new Set();
    if (message.subtype === "success" || (message.total_cost_usd ?? 0) > runtime.usageCost)
      runtime.usageCost = message.total_cost_usd ?? runtime.usageCost;
    if (runtime.activeTurn && message.modelUsage) {
      const reported = runtime.restartedModels;
      const restartedModels = reported ? Object.keys(message.modelUsage).filter((model) => !reported.has(model)) : [];
      for (const model of restartedModels) reported?.add(model);
      this.emit("notification", {
        method: "openbot/usage",
        params: {
          threadId: runtime.id,
          turnId: runtime.activeTurn.id,
          counterId: runtime.usageCounterId,
          modelRequests: runtime.activeTurn.requestUsage.size,
          modelUsage: message.modelUsage,
          ...(runtime.resumedUsage
            ? { turnModelUsage: claudeTurnModelUsage(runtime.activeTurn.requestUsage.values()) }
            : {}),
          ...(restartedModels.length > 0 ? { restartedModels } : {}),
        },
      });
      runtime.resumedUsage = false;
    }
    runtime.activeTurn?.requestUsage.clear();
    const result = message.subtype === "success" ? message : null;
    const fallback = result ? result.result : "";
    const apiError = result?.is_error === true;
    const completed = result !== null && !apiError;
    const errors = message.errors ?? [];
    const interrupted =
      message.terminal_reason === "aborted_streaming" ||
      message.terminal_reason === "aborted_tools" ||
      errors.some((error) => /interrupt|abort/i.test(error));
    const turn = runtime.activeTurn;
    if (turn?.prompt && !interrupted && isOtherTurnResult(message, turn.messageIds)) {
      queryLogger.info("Claude ended a turn of its own before the message's turn.", { threadId: runtime.id });
      return;
    }
    if (turn && result?.local_command === "clear" && clearsOwnPrompt(turn, result)) turn.clearedConversation = true;
    if (turn) for (const uuid of takenMessageIds(message)) turn.untakenSteerIds.delete(uuid);
    if (turn && interrupted && !turn.stopRequested && turn.untakenSteerIds.size > 0) {
      for (const [toolCallId, { name }] of turn.toolCalls) {
        this.#emitToolCall(runtime, toolCallId, name, true);
      }
      turn.toolCalls.clear();
      for (const hostToolCall of turn.hostToolCalls) hostToolCall.abort();
      turn.hostToolCalls.clear();
      this.#flushNarration(runtime);
      this.#endUnfinishedToolInput(runtime);
      queryLogger.info("Claude stopped a model step to take a steered message.", { threadId: runtime.id });
      return;
    }
    if (
      turn &&
      completed &&
      runtime.unreadSteers.size === 0 &&
      missesAnswerAfterReaction(turn) &&
      this.#askForAnswer(runtime, turn)
    )
      return;
    if (turn?.stopRequested) this.#keepStoppedSteers(runtime, turn);
    else if (!turn?.unprompted && takenMessageIds(message).length === 0) runtime.unreadSteers.clear();
    if (turn) {
      for (const [toolCallId, { name }] of turn.toolCalls) {
        this.#emitToolCall(runtime, toolCallId, name, true);
      }
      turn.toolCalls.clear();
      const limitError = apiError && (message.api_error_status == null || message.api_error_status === 429);
      const held = turn.unprompted ? runtime.subagentLimit : null;
      if (turn.unprompted) runtime.subagentLimit = null;
      const subagentLimit =
        held &&
        (held.resetsAt ?? Number.POSITIVE_INFINITY) * 1_000 > Date.now() &&
        turn.usageLimit?.text == null &&
        !turn.seenText &&
        !fallback &&
        !turn.ranTools &&
        !turn.balanceSpent &&
        !turn.billingFailed &&
        !turn.authenticationFailed &&
        (completed || limitError)
          ? held
          : null;
      const limit: ActiveTurn["usageLimit"] = subagentLimit
        ? {
            resetsAt: subagentLimit.resetsAt ?? turn.usageLimit?.resetsAt ?? null,
            text: subagentLimit.text,
            ...(subagentLimit.creditsRefused || turn.usageLimit?.creditsRefused
              ? { creditsRefused: true as const }
              : {}),
          }
        : turn.usageLimit;
      const limitText = limit?.text ?? `${errors.join("\n")}\n${fallback}`;
      if (
        limit &&
        !interrupted &&
        (limit.text !== null || limitError) &&
        (claudeTimedRefusal(limit, limitText) || !isSpentBalanceDiagnostic(limitText))
      ) {
        this.emit("notification", {
          method: USAGE_LIMIT_METHOD,
          params: {
            threadId: runtime.id,
            turnId: turn.id,
            resetsAt: limit.resetsAt,
            ...(limit.creditsRefused || isSpentBalanceDiagnostic(limitText) ? { creditsRefused: true } : {}),
          },
        });
        this.#reconcileText(runtime, [...turn.assistantMessages.values()].join(""));
        yield* this.#completeTurn(
          runtime,
          "failed",
          limit.text ?? (errors.join("\n") || fallback || sourceText("error.provider.usageLimitReached")),
        );
        return;
      }
      this.#reconcileText(runtime, [...turn.assistantMessages.values()].join(""));
      const structured =
        runtime.config.outputSchema && result?.structured_output !== undefined
          ? JSON.stringify(result.structured_output)
          : null;
      if (completed) {
        if (structured !== null) this.#bufferText(runtime, structured);
        else if (!turn.seenText && fallback && fallback !== CLAUDE_NO_RESPONSE_TEXT)
          this.#bufferText(runtime, fallback);
      }
    }
    const endedOnAdvisor = !interrupted && endedOnAdvisorResult(message);
    if (endedOnAdvisor) queryLogger.info("Claude ended a turn on an advisor result.", { threadId: runtime.id });
    if (interrupted && turn?.stalled === "connection" && !turn.stopRequested)
      yield* this.#completeTurn(
        runtime,
        "failed",
        sourceText("error.provider.serviceUnreachableTryAgain", { provider: agentProviderName("claude") }),
      );
    else
      yield* this.#completeTurn(
        runtime,
        interrupted ? "interrupted" : completed || endedOnAdvisor ? "completed" : "failed",
        endedOnAdvisor ? null : errors.length > 0 ? errors.join("\n") : apiError ? fallback : null,
      );
    const contextRequest = ++runtime.contextRequest;
    if (runtime.query.getContextUsage)
      yield* Effect.forkIn(
        providerCall(() => runtime.query.getContextUsage?.({ detail: "summary" })).pipe(
          Effect.timeout("2 seconds"),
          Effect.tap((usage) =>
            Effect.sync(() => {
              if (
                this.#threads.get(runtime.id) !== runtime ||
                runtime.contextRequest !== contextRequest ||
                runtime.activeTurn ||
                !isRecord(usage)
              )
                return;
              this.#noteTurnEndUsage(runtime, contextRequest, usage);
              this.#emitContextUsage(runtime, usage.totalTokens, usage.rawMaxTokens, claudeContextCategories(usage));
            }),
          ),
          Effect.ignore,
        ),
        this.#scope,
      );
  });

  #emitContextUsage(
    runtime: ThreadRuntime,
    used: unknown,
    window: unknown,
    categories?: AgentContextCategoryUsage[],
  ): void {
    if (
      typeof used !== "number" ||
      !Number.isFinite(used) ||
      used < 0 ||
      typeof window !== "number" ||
      !Number.isFinite(window) ||
      window <= 0
    )
      return;
    this.#contextBaselines.set(runtime.id, { usedTokens: used, windowTokens: window, categories });
    this.#sendContextUsage(runtime, used, window, categories);
  }

  #emitLiveContextUsage(runtime: ThreadRuntime, reply: unknown): void {
    const baseline = this.#contextBaselines.get(runtime.id);
    const messageId = getString(reply, "id");
    if (!baseline || !messageId || getString(reply, "model") === "<synthetic>" || !isRecord(reply)) return;
    const used = claudeRequestContextTokens(reply.usage);
    if (used === null) return;
    const live = runtime.liveContext;
    if (live?.messageId === messageId && used <= live.usedTokens) return;
    runtime.liveContext = { messageId, usedTokens: used };
    runtime.contextRequest += 1;
    this.#sendContextUsage(runtime, used, baseline.windowTokens, liveContextCategories(baseline, used));
  }

  #sendContextUsage(
    runtime: ThreadRuntime,
    used: number,
    window: number,
    categories: AgentContextCategoryUsage[] | undefined,
  ): void {
    this.emit("notification", {
      method: "thread/tokenUsage/updated",
      params: {
        threadId: runtime.id,
        tokenUsage: {
          last: { totalTokens: used },
          modelContextWindow: window,
          estimated: true,
          ...(categories ? { categories } : {}),
        },
      },
    });
  }

  #emitToolCall(
    runtime: ThreadRuntime,
    id: string,
    name: string,
    completed: boolean,
    input?: unknown,
    failure: string | null = null,
    output: string | null = null,
    returnedPicture = false,
  ): void {
    const turn = runtime.activeTurn;
    if (!turn || isShowMessageCall(name)) return;
    const bridged =
      name === "mcp__openbot__tool_call" && isRecord(input) && calledToolName(input) === "openbot.send_message";
    const message = name === "mcp__openbot__send_message" ? input : bridged ? input.arguments : undefined;
    const recipients =
      isRecord(message) && Array.isArray(message.recipientAgentIds)
        ? { recipientAgentIds: message.recipientAgentIds }
        : null;
    this.emit("notification", {
      method: completed ? "item/completed" : "item/started",
      params: {
        threadId: runtime.id,
        turnId: turn.id,
        filePaths:
          ["Read", "Write", "Edit", "MultiEdit"].includes(name) &&
          isRecord(input) &&
          typeof input.file_path === "string"
            ? [input.file_path]
            : undefined,
        folderPaths:
          completed && failure === null && ["Glob", "Grep", "LS"].includes(name) && isRecord(input)
            ? [input.path].filter((path) => typeof path === "string")
            : undefined,
        item: {
          id,
          type: "toolCall",
          name,
          status: completed ? (failure === null ? "completed" : "failed") : "in_progress",
          ...(completed && failure ? { error: textEnds(failure) } : {}),
          ...(completed && !failure && output ? { output: textEnds(output) } : {}),
          ...(returnedPicture ? { returnedPicture } : {}),
          ...(name === "Skill" && isRecord(input) && typeof input.skill === "string"
            ? { skill: input.skill.slice(0, INPUT_LIMITS.identifier) }
            : {}),
          ...(!completed && LABELLED_TOOLS.has(name) && isRecord(input) && typeof input.description === "string"
            ? { description: input.description.slice(0, TOOL_DESCRIPTION_LIMIT) }
            : {}),
          ...(completed ? {} : claudeStepTarget(name, input)),
          ...((name === "Bash" || name === "PowerShell") && isRecord(input) && typeof input.command === "string"
            ? { command: input.command.slice(0, INPUT_LIMITS.messageText) }
            : {}),
          ...(recipients === null
            ? {}
            : { arguments: bridged ? { name: "openbot.send_message", arguments: recipients } : recipients }),
        },
      },
    });
  }

  readonly #findSubagentLaunch = Effect.fn("ClaudeAgentClient.findSubagentLaunch")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    message: ClaudeStreamMessage,
    taskId: string,
  ): Effect.fn.Return<void> {
    const { launches, turnOf } = runtime.subagents;
    const toolUseId = message.tool_use_id;
    if (message.task_type !== "local_agent" || message.owned_by_subagent === true || !isString(toolUseId)) return;
    if (launches.has(taskId) || turnOf.has(toolUseId)) return;
    const launch = yield* claudeSubagentLaunch(runtime.id, runtime.config.cwd, taskId, this.#historyOptions).pipe(
      Effect.tap((found) =>
        Effect.sync(() => {
          if (found === null)
            queryLogger.warn("Could not find which subagent Claude resumed.", { threadId: runtime.id, taskId });
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          queryLogger.warn("Could not read which subagent Claude resumed.", { error: error.cause });
          return null;
        }),
      ),
    );
    if (launch !== null && launch !== toolUseId) launches.set(taskId, launch);
  });

  #emitSubagents(runtime: ThreadRuntime, change: SubagentChange | null): void {
    if (!change) return;
    this.emit("notification", {
      method: SUBAGENTS_UPDATED_METHOD,
      params: {
        threadId: runtime.id,
        ...(change.detached ? {} : { turnId: change.turnId }),
        subagents: change.subagents,
        ended: change.ended,
        ...(change.resumed.length > 0 ? { resumed: change.resumed } : {}),
      },
    });
  }

  #emitPlan(runtime: ThreadRuntime, plan: PlanUpdateStep[]): void {
    const turn = runtime.activeTurn;
    if (!turn) return;
    this.emit("notification", {
      method: PLAN_UPDATED_METHOD,
      params: { threadId: runtime.id, turnId: turn.id, explanation: null, plan },
    });
  }

  #emitUntrackedPlan(runtime: ThreadRuntime): void {
    const turn = runtime.activeTurn;
    if (!turn) return;
    this.emit("notification", {
      method: PLAN_UPDATED_METHOD,
      params: { threadId: runtime.id, turnId: turn.id, untracked: true },
    });
  }

  #streamThinkingBlock(runtime: ThreadRuntime, index: unknown, starts: boolean): string {
    const stream = runtime.streamMessage;
    const position = typeof index === "number" ? index : -1;
    const known = stream.thinkingBlocks.get(position);
    if (known && !starts) return known;
    stream.id ??= randomUUID();
    const key = `${stream.id}:thinking:${stream.thinkingBlocks.size}`;
    stream.thinkingBlocks.set(position, key);
    return key;
  }

  #appendThinking(runtime: ThreadRuntime, key: string, delta: string): void {
    const turn = runtime.activeTurn;
    if (!turn || !delta) return;
    if (runtime.streamMessage.sendsUpdates) {
      if (!turn.heldUpdate && !turn.continuesCutReply && !runtime.showsReasoning) this.#flushNarration(runtime);
      turn.heldUpdate = { key, text: `${turn.heldUpdate?.text ?? ""}${delta}`, isNote: false };
      return;
    }
    const previous = turn.thinkingBlocks.get(key);
    if (previous && key === turn.thinkingTail) {
      turn.thinkingBlocks.set(key, `${previous}${delta}`);
      this.#emitThinking(runtime, delta);
      return;
    }
    this.#setThinkingBlock(runtime, key, `${previous ?? ""}${delta}`, true);
  }

  #releaseHeldUpdate(runtime: ThreadRuntime): void {
    const held = runtime.activeTurn?.heldUpdate;
    if (!runtime.activeTurn || !held) return;
    runtime.activeTurn.heldUpdate = null;
    this.#setThinkingBlock(runtime, held.key, held.text, false);
  }

  #showHeldUpdate(runtime: ThreadRuntime): void {
    const turn = runtime.activeTurn;
    if (!turn?.heldUpdate) return;
    const { key, text, isNote } = turn.heldUpdate;
    if (runtime.showsReasoning && !isNote) {
      this.#releaseHeldUpdate(runtime);
      return;
    }
    turn.heldUpdate = null;
    turn.updateBlocks.add(key);
    this.#showMessage(runtime, turn, claudeUpdateText(text));
  }

  #showMessage(runtime: ThreadRuntime, turn: ActiveTurn, text: string, shownByTool = false): void {
    if (!text) return;
    this.#speakText(runtime, turn, text, true);
    const owner = claudeNoteBeforeSteersOwner(turn.id, this.#unreadSteerIds(runtime, turn));
    this.#emitNarration(runtime, turn, text, `${owner}:narration:${turn.narrationCount}`, shownByTool);
  }

  #setThinkingBlock(runtime: ThreadRuntime, key: string, text: string, streamed: boolean): void {
    const turn = runtime.activeTurn;
    if (!turn || !text || turn.thinkingBlocks.get(key) === text) return;
    const begins = !turn.thinkingBlocks.has(key);
    if (streamed && begins && !turn.continuesCutReply && !runtime.showsReasoning) this.#flushNarration(runtime);
    turn.thinkingBlocks.set(key, text);
    if (begins) turn.thinkingTail = key;
    const thinking = [...turn.thinkingBlocks.values()].join("\n");
    if (thinking.startsWith(turn.thinking)) {
      this.#emitThinking(runtime, thinking.slice(turn.thinking.length));
      return;
    }
    turn.thinking = thinking;
  }

  #emitThinking(runtime: ThreadRuntime, delta: string): void {
    const turn = runtime.activeTurn;
    if (!turn || !delta) return;
    if (!turn.thinkingStarted) {
      turn.thinkingStarted = true;
      this.emit("notification", {
        method: "item/started",
        params: {
          threadId: runtime.id,
          turnId: turn.id,
          item: { id: turn.reasoningItemId, type: "agentMessage", phase: "commentary" },
        },
      });
    }
    turn.thinking += delta;
    this.emit("notification", {
      method: "item/agentMessage/delta",
      params: {
        threadId: runtime.id,
        turnId: turn.id,
        itemId: turn.reasoningItemId,
        delta,
      },
    });
  }

  #emitUnfinishedAnswer(runtime: ThreadRuntime, index: unknown, delta: string): void {
    const turn = runtime.activeTurn;
    if (!turn || !delta) return;
    const itemId = `${runtime.streamMessage.id}:${index}`;
    this.emit("notification", {
      method: "item/agentMessage/delta",
      params: { threadId: runtime.id, turnId: turn.id, itemId, delta },
    });
  }

  #bufferText(runtime: ThreadRuntime, delta: string): void {
    const turn = runtime.activeTurn;
    if (!turn || !delta) return;
    if (!turn.text) turn.steersUnreadAtText = new Set(this.#unreadSteerIds(runtime, turn));
    turn.text += delta;
    turn.seenText += delta;
    this.#speakText(runtime, turn, delta, false);
  }

  #speakText(runtime: ThreadRuntime, turn: ActiveTurn, delta: string, ended: boolean): void {
    if (!turn.speaks) return;
    const spoken = turn.spokenNotices.push(delta, ended);
    if (!spoken && !ended) return;
    this.emit("notification", {
      method: SPOKEN_TEXT_METHOD,
      params: { threadId: runtime.id, turnId: turn.id, part: turn.narrationCount, delta: spoken, ended },
    });
  }

  #reconcileText(runtime: ThreadRuntime, completeText: string): void {
    const turn = runtime.activeTurn;
    if (!turn) return;
    if (completeText.startsWith(turn.seenText)) {
      this.#bufferText(runtime, completeText.slice(turn.seenText.length));
      return;
    }
    if (completeText.length === 0) return;
    if (completeText.startsWith(turn.publishedText)) {
      turn.text = completeText.slice(turn.publishedText.length);
      turn.seenText = completeText;
      return;
    }
    this.#correctNarration(runtime, completeText);
  }

  #correctNarration(runtime: ThreadRuntime, completeText: string): void {
    const turn = runtime.activeTurn;
    const last = turn?.lastNarration;
    if (!turn || !last) return;
    const prefix = turn.publishedText.slice(0, turn.publishedText.length - last.text.length);
    if (!completeText.startsWith(prefix)) return;
    const heldBack = turn.text.length > 0 && completeText.endsWith(turn.text) ? turn.text.length : 0;
    const corrected = completeText.slice(prefix.length, completeText.length - heldBack);
    if (!corrected || corrected === last.text) return;
    const shownBefore = shownReplyText(runtime, last.text);
    last.text = corrected;
    turn.publishedText = `${prefix}${corrected}`;
    turn.text = completeText.slice(prefix.length + corrected.length);
    turn.seenText = completeText;
    const text = shownReplyText(runtime, corrected);
    if (!text && !shownBefore) return;
    this.emit("notification", {
      method: "item/completed",
      params: {
        threadId: runtime.id,
        turnId: turn.id,
        item: { id: last.id, type: "agentMessage", phase: "commentary", text },
      },
    });
  }

  #separateEndedReply(runtime: ThreadRuntime): void {
    const turn = runtime.activeTurn;
    if (!turn?.replyEnded) return;
    if (isQuietLine(turn.text)) {
      this.#flushNarration(runtime);
      return;
    }
    turn.replyEnded = false;
    turn.joinedReply = turn.text;
    turn.assistantMessages.set(randomUUID(), CLAUDE_JOINED_REPLY_SEPARATOR);
    this.#bufferText(runtime, CLAUDE_JOINED_REPLY_SEPARATOR);
  }

  #askForAnswer(runtime: ThreadRuntime, turn: ActiveTurn): boolean {
    turn.askedForAnswer = true;
    const uuid = randomUUID();
    try {
      runtime.input.push({
        type: "user",
        uuid,
        isSynthetic: true,
        message: { role: "user", content: MISSING_ANSWER_NOTE },
        parent_tool_use_id: null,
      });
    } catch {
      return false;
    }
    turn.messageIds.add(uuid);
    queryLogger.info("A Claude turn ended with no answer after a reaction and other steps; OpenBot asks for it.", {
      threadId: runtime.id,
    });
    return true;
  }

  #closeBlockedReply(runtime: ThreadRuntime): void {
    const turn = runtime.activeTurn;
    if (!turn?.stopHookBlocked) return;
    turn.stopHookBlocked = false;
    this.#reconcileText(runtime, [...turn.assistantMessages.values()].join(""));
    this.#flushNarration(runtime);
  }

  #markThinkingBoundary(runtime: ThreadRuntime): void {
    if (runtime.activeTurn && !runtime.activeTurn.continuesCutReply) runtime.activeTurn.thinkingBoundary = true;
  }

  #closeThinkingBoundary(runtime: ThreadRuntime): void {
    const turn = runtime.activeTurn;
    if (!turn?.thinkingBoundary) return;
    turn.thinkingBoundary = false;
    this.#flushNarration(runtime, ":aside");
  }

  #flushNarration(runtime: ThreadRuntime, idSuffix = ""): void {
    const turn = runtime.activeTurn;
    if (!turn?.text) return;
    const text = turn.text;
    const holdsEndedReply = turn.replyEnded || turn.joinedReply !== null;
    const hiddenReply = holdsEndedReply && isQuietLine(text);
    const owner = claudeNoteBeforeSteersOwner(turn.id, [...turn.steersUnreadAtText]);
    const id =
      holdsEndedReply && !hiddenReply
        ? claudeEndedReplyItemId(owner, turn.narrationCount)
        : `${owner}:narration:${turn.narrationCount}${hiddenReply ? ":silent" : idSuffix}`;
    const shownText = finalReplyText(turn);
    turn.replyEnded = false;
    turn.joinedReply = null;
    this.#speakText(runtime, turn, "", true);
    this.#emitNarration(runtime, turn, shownText, id);
    turn.lastNarration = { id, text };
    turn.steersUnreadAtText.clear();
    turn.publishedText += text;
    turn.text = "";
  }

  #emitNarration(runtime: ThreadRuntime, turn: ActiveTurn, text: string, id: string, shownByTool = false): void {
    turn.narrationCount += 1;
    const shown = shownReplyText(runtime, text);
    if (!shown) return;
    this.emit("notification", {
      method: "item/completed",
      params: {
        threadId: runtime.id,
        turnId: turn.id,
        item: { id, type: "agentMessage", phase: "commentary", text: shown, ...(shownByTool ? { shownByTool } : {}) },
      },
    });
  }

  #suggestNextPrompt(runtime: ThreadRuntime, suggestion: unknown): void {
    const turnId = runtime.lastCompletedTurnId;
    if (runtime.activeTurn || !turnId || !isString(suggestion)) return;
    runtime.lastCompletedTurnId = null;
    this.emit("notification", {
      method: "openbot/prompt-suggestion",
      params: { threadId: runtime.id, turnId, text: suggestion },
    });
  }

  readonly #completeTurn = Effect.fn("ClaudeAgentClient.completeTurn")(function* (
    this: ClaudeAgentClient,
    runtime: ThreadRuntime,
    status: string,
    error: unknown,
    processEnds = false,
  ) {
    const turn = runtime.activeTurn;
    if (!turn) return;
    let credentialReplaced = false;
    if (processEnds) turn.heldSteers.length = 0;
    else this.#releaseHeldSteers(runtime, false);
    if (runtime.compacting) {
      runtime.compacting = false;
      this.emit("notification", {
        method: "openbot/context-compaction",
        params: { threadId: runtime.id, status: status === "completed" ? "stopped" : "failed" },
      });
    }
    this.#releaseHeldUpdate(runtime);
    if (turn.thinkingStarted) {
      this.emit("notification", {
        method: "item/completed",
        params: {
          threadId: runtime.id,
          turnId: turn.id,
          item: { id: turn.reasoningItemId, type: "agentMessage", phase: "commentary", text: turn.thinking },
        },
      });
    }
    this.#speakText(runtime, turn, "", true);
    const reply = shownReplyText(runtime, finalReplyText(turn));
    const tookMessage = turn.messageIds.size > 0 || turn.followUpSteers.size > 0;
    const onlyNotice = turn.unprompted && !tookMessage && status === "completed" && !reply && turn.text.trim() !== "";
    this.emit("notification", {
      method: "item/completed",
      params: {
        threadId: runtime.id,
        turnId: turn.id,
        item: { id: turn.itemId, type: "agentMessage", text: onlyNotice ? CLAUDE_NO_RESPONSE_TEXT : reply },
      },
    });
    runtime.refusedTurn =
      status === "failed" && turn.refusedPrompt
        ? { turnId: turn.id, promptUuid: turn.refusedPrompt, hadWork: turn.ranTools || turn.workRemovedBefore }
        : null;
    if (status === "failed" && error) {
      const blocked = CLAUDE_CLOUDFLARE_BLOCK.test(String(error));
      if (blocked) queryLogger.warn("Cloudflare blocked a Claude request.", { error: redactText(String(error)) });
      const signInFailed = !blocked && (turn.authenticationFailed || CLAUDE_NOT_LOGGED_IN.test(String(error)));
      const billing = turn.billingFailed || (turn.balanceSpent && isBalanceDiagnostic(String(error)));
      const apiKey = this.#usesApiKey();
      const spendReset = apiKey && !blocked && !signInFailed ? claudeSpendReset(String(error)) : null;
      if (spendReset !== null)
        this.emit("notification", {
          method: USAGE_LIMIT_METHOD,
          params: { threadId: runtime.id, turnId: turn.id, resetsAt: spendReset, spendLimit: true },
        });
      const endpointBilling =
        runtime.customApiHost && (billing || CLAUDE_PAYMENT_REQUIRED.test(String(error)))
          ? customEndpointBillingText(runtime.customApiHost, runtime.accountSetsApiHost, String(error))
          : null;
      const refusedMessage =
        endpointBilling?.full ??
        claudeTurnError(
          error,
          apiKey,
          !apiKey && runtime.firstPartyApi && this.#onClaudeAccount(),
          Boolean(this.#environment(this.#onApiKey).ANTHROPIC_API_KEY),
          turn.authenticationFailed && !turn.accessDenied,
          billing,
        );
      const signInExpired = sourceText("error.provider.signInExpired", { provider: agentProviderName("claude") });
      const turnMessage =
        this.onRunner && refusedMessage === signInExpired
          ? sourceText("error.runner.signInExpired", { provider: agentProviderName("claude") })
          : refusedMessage;
      const configDirectory = this.#configDirectory();
      const folderProblem =
        signInFailed && this.#agentEnvironment?.().CLAUDE_CONFIG_DIR === undefined && turnMessage === signInExpired
          ? yield* findClaudeConfigFolderProblem(configDirectory)
          : null;
      const folderMessage = folderProblem ? claudeFolderMessage(folderProblem, configDirectory) : null;
      const message = folderMessage ?? turnMessage;
      const accountRefused =
        signInFailed ||
        billing ||
        turn.balanceSpent ||
        turn.usageLimit !== null ||
        spendReset !== null ||
        turn.modelNotFound ||
        CLAUDE_PAYMENT_REQUIRED.test(String(error)) ||
        isUsageLimitDiagnostic(String(error));
      credentialReplaced = accountRefused && this.#holdsReplacedApiKey(runtime);
      const credentialRefusal =
        signInFailed &&
        !turn.accessDenied &&
        !CLAUDE_ACCESS_DENIED.test(String(error)) &&
        runtime.firstPartyApi &&
        !credentialReplaced
          ? this.#credentialRefusal(String(error), folderMessage)
          : null;
      const crashed = message === String(error) && claudeProcessExited(error) && classifyFailure(message) === "unknown";
      const lowMemory = crashed ? agentScopeLowMemoryStopText(error, agentProviderName("claude")) : null;
      this.emit("notification", {
        method: "error",
        params: {
          threadId: runtime.id,
          turnId: turn.id,
          message: lowMemory ?? message,
          ...(lowMemory ? { lowMemory: true } : {}),
          ...(endpointBilling && message === endpointBilling.full ? { shownMessage: endpointBilling.shown } : {}),
          ...(spendReset !== null
            ? { causeCode: "usage_limit" }
            : blocked
              ? { causeCode: "provider_unavailable" }
              : signInFailed
                ? { causeCode: "authentication" }
                : billing
                  ? { causeCode: "billing" }
                  : turn.modelNotFound
                    ? { causeCode: "model_not_found" }
                    : turn.stalled
                      ? { causeCode: turn.stalled === "connection" ? "network" : "stalled" }
                      : crashed
                        ? { causeCode: "provider_exited" }
                        : turn.refused
                          ? { causeCode: "content_blocked" }
                          : {}),
          ...(credentialRefusal ? { credentialRefusal } : {}),
          ...(credentialReplaced ? { credentialReplaced } : {}),
          ...(turn.refused ? { contentBlocked: true } : {}),
          ...(turn.stalled === "connection" ? { stoppedBy: "openbot" } : {}),
          ...(turn.retrying && turn.retryAttempts > 0 ? { retryAttempts: turn.retryAttempts } : {}),
        },
      });
    }
    if (status === "failed" || processEnds) this.#turnContext.resend(runtime.id);
    this.#emitSubagents(runtime, endSubagentTurn(runtime.subagents, turn.id, new Date().toISOString()));
    this.emit("notification", {
      method: "turn/completed",
      params: {
        threadId: runtime.id,
        turn: {
          id: turn.id,
          status,
          ...(status === "completed" && turn.clearedConversation ? { handledCommand: true } : {}),
          ...(status === "completed" && turn.modelAnswered ? { modelAnswered: true } : {}),
          ...this.#unreadSteersOf(runtime, turn, processEnds),
          ...(status === "failed" && turn.followUpSteers.size > 0 ? { followUpSteers: [...turn.followUpSteers] } : {}),
        },
      },
    });
    runtime.activeTurn = null;
    runtime.lastCompletedTurnId = status === "completed" ? turn.id : null;
    if (runtime.nextModel && !processEnds && claudeThreadBusy(runtime))
      yield* Effect.forkIn(this.#applyNextModel(runtime), this.#scope);
    if (credentialReplaced && runtime.config.persistSession && !processEnds) {
      this.#keepLostWork(runtime, true);
      queryLogger.info("Closed a Claude query whose replaced API key was refused.", {
        threadId: runtime.id,
        backgroundTasks: runtime.backgroundTasks,
      });
      yield* this.#threads.releaseNow(runtime);
      return;
    }
    if (runtime.unreadSteers.size > 0) this.#threads.awaitOwnTurn(runtime);
    else yield* this.#threads.markIdle(runtime);
  });

  #idleReleaseMs(runtime: ThreadRuntime): number {
    if (runtime.awaitsResultTurn || runtime.unreadSteers.size > 0) return CLAUDE_THREAD_IDLE_RELEASE_MS;
    const cacheTtl = this.promptCacheTtlMs(runtime.id);
    return cacheTtl !== null && cacheTtl >= CLAUDE_ONE_HOUR_CACHE_TTL_MS
      ? CLAUDE_ONE_HOUR_CACHE_IDLE_RELEASE_MS
      : CLAUDE_THREAD_IDLE_RELEASE_MS;
  }

  #createOpenBotServers(threadId: string, channelTools: boolean, directTools: DirectToolCapabilities = {}) {
    const call = (namespace: string, name: string, args: unknown, signal?: AbortSignal) => {
      if (name === SHOW_MESSAGE_TOOL) return Promise.resolve(showMessageResult(args));
      const direct = channelTools && name === "tool_call" ? claudeBridgedToolName(`mcp__openbot__${name}`, args) : "";
      return CLAUDE_TERMINAL_CHANNEL_TOOLS.includes(direct)
        ? Promise.resolve(bridgedTerminalChannelTool(direct))
        : runCauseEffect(this.#callDynamicTool(threadId, namespace, name, args, signal));
    };
    const browserTools = claudeBrowserTools((name, args) => call(OPENBOT_BROWSER_NAMESPACE, name, args), directTools);
    return {
      openbot: createSdkMcpServer({
        name: "openbot",
        version: "0.1.0",
        tools: claudeOpenBotTools(
          (name, args, signal) => call("openbot", name, args, signal),
          channelTools,
          directTools,
        ),
      }),
      ...(browserTools.length > 0
        ? {
            [OPENBOT_BROWSER_NAMESPACE]: createSdkMcpServer({
              name: OPENBOT_BROWSER_NAMESPACE,
              version: "0.1.0",
              tools: browserTools,
            }),
          }
        : {}),
    };
  }

  readonly #mediaAnswerBeforeMs = Effect.fn("ClaudeAgentClient.mediaAnswerBeforeMs")(function* (
    this: ClaudeAgentClient,
  ) {
    const settings = yield* readClaudeSettingsFile(join(this.#configDirectory(), "settings.json"));
    const file = isDynamicRecord(settings.env) ? settings.env : {};
    const environment = { ...claudeEnvironment(this.#cli), ...this.#environment(false) };
    return claudeAnswerBeforeMs(file.MCP_TOOL_TIMEOUT ?? environment.MCP_TOOL_TIMEOUT);
  });

  readonly #callDynamicTool = Effect.fn("ClaudeAgentClient.callDynamicTool")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    namespace: string,
    name: string,
    args: unknown,
    signal?: AbortSignal,
  ): Effect.fn.Return<CallToolResult, ProviderClientOperationError> {
    const runtime = yield* providerSync(() => this.#requireThread(threadId));
    const turn = runtime.activeTurn;
    const hostToolCall = new AbortController();
    turn?.hostToolCalls.add(hostToolCall);
    const params = {
      threadId,
      turnId: turn?.id ?? randomUUID(),
      callId: randomUUID(),
      namespace,
      tool: name,
      arguments: args,
    };
    const media = isClaudeMediaCall(params);
    const timedOut = media && signal ? claudeTimeoutSignal(signal) : undefined;
    const answerBeforeMs = media ? yield* this.#mediaAnswerBeforeMs() : undefined;
    const call = this.#serverRequests.call(
      "item/tool/call",
      params,
      hostToolCall.signal,
      undefined,
      answerBeforeMs,
      false,
      timedOut,
    );
    const result = yield* (
      waitsForBrowserPerson(namespace, name, args) ? this.#awaitPerson(threadId, call) : this.#awaitHost(threadId, call)
    ).pipe(
      Effect.ensuring(Effect.sync(() => turn?.hostToolCalls.delete(hostToolCall))),
      toProviderClientOperationError,
      Effect.catch((error) =>
        hostToolCall.signal.reason === STALLED_HOST_CALL ? Effect.succeed(STALLED_HOST_CALL) : Effect.fail(error),
      ),
    );
    if (result === STALLED_HOST_CALL) return STALLED_HOST_CALL_RESULT;
    if (!isRecord(result)) return { content: [{ type: "text" as const, text: String(result) }] };
    const content: CallToolResult["content"] = [];
    if (Array.isArray(result.contentItems)) {
      for (const item of result.contentItems) content.push(...dynamicContent(item));
    }
    const isError = result.success === false || terminalToolRefusal(namespace, name, content);
    if (turn && !isError && namespace === "openbot") {
      const direct = `mcp__openbot__${name}`;
      if (direct === CLAUDE_REACTION_TOOL) turn.reacted = true;
      else if (claudeTerminalTools(true).includes(direct)) turn.endsQuiet = true;
    }
    return { content, isError };
  });

  readonly #requestUserInputEffect = Effect.fn("ClaudeAgentClient.requestUserInput")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    input: DynamicRecord,
    toolUseId: string,
  ): Effect.fn.Return<PermissionResult, ProviderClientOperationError> {
    const runtime = yield* providerSync(() => this.#requireThread(threadId));
    const rawQuestions = Array.isArray(input.questions) ? input.questions.filter(isRecord) : [];
    const questions = rawQuestions.map((question, index) => ({
      id: `question-${index}`,
      header: isString(question.header) ? question.header : "Question",
      question: isString(question.question) ? question.question : "Claude needs more information.",
      options: Array.isArray(question.options) ? question.options : undefined,
      ...(question.multiSelect === true ? { multiSelect: true } : {}),
    }));
    const result = yield* this.#awaitPerson(
      threadId,
      this.#serverRequests.call("item/tool/requestUserInput", {
        threadId,
        turnId: runtime.activeTurn?.id ?? randomUUID(),
        itemId: toolUseId,
        questions,
      }),
    ).pipe(toProviderClientOperationError);
    const responseAnswers = isRecord(result) && isRecord(result.answers) ? result.answers : {};
    const note = isRecord(result) && isString(result.note) ? result.note : "";
    const answers = Object.fromEntries(
      questions.map((question) => {
        const entry = responseAnswers[question.id];
        const values = isRecord(entry) && Array.isArray(entry.answers) ? entry.answers : [];
        return [question.question, values.filter((value): value is string => isString(value)).join(", ") || note];
      }),
    );
    return { behavior: "allow", updatedInput: { questions: input.questions, answers } };
  });

  readonly #requestPlanApprovalEffect = Effect.fn("ClaudeAgentClient.requestPlanApproval")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    input: DynamicRecord,
    toolUseId: string,
    signal: AbortSignal,
  ): Effect.fn.Return<PermissionResult, ProviderClientOperationError> {
    const runtime = yield* providerSync(() => this.#requireThread(threadId));
    const question = { ...planApprovalQuestion(input.plan), id: "question-0" };
    const result = yield* this.#awaitPerson(
      threadId,
      this.#serverRequests.call(
        "item/tool/requestUserInput",
        {
          threadId,
          turnId: runtime.activeTurn?.id ?? randomUUID(),
          itemId: toolUseId,
          questions: [question],
          planApproval: true,
        },
        signal,
      ),
    ).pipe(Effect.orElseSucceed(() => null));
    const entry = isRecord(result) && isRecord(result.answers) ? result.answers[question.id] : undefined;
    const chosen = isRecord(entry) && Array.isArray(entry.answers) ? entry.answers.find(isString) : undefined;
    const answer = chosen?.trim() ?? "";
    const note = isRecord(result) && isString(result.note) ? result.note : "";
    if (answer === PLAN_APPROVE) return { behavior: "allow", updatedInput: input };
    if (answer && answer !== PLAN_STOP)
      return { behavior: "deny", message: `The user wants changes to the plan: ${answer}` };
    yield* providerCall(() => runtime.query.setPermissionMode("default")).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          queryLogger.warn("Claude stays in plan mode after the plan approval.", { error: error.cause }),
        ),
      ),
    );
    return {
      behavior: "deny",
      message: answer ? PLAN_STOPPED : note ? `${PLAN_MODE_OFF} ${note}` : PLAN_UNANSWERED,
    };
  });

  readonly #requestElicitationEffect = Effect.fn("ClaudeAgentClient.requestElicitation")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    request: Parameters<OnElicitation>[0],
    signal: AbortSignal,
  ): Effect.fn.Return<ElicitationResult> {
    const result = yield* this.#awaitPerson(
      threadId,
      this.#serverRequests.call(
        "mcpServer/elicitation/request",
        {
          threadId,
          turnId: this.#threads.get(threadId)?.activeTurn?.id ?? randomUUID(),
          serverName: request.serverName,
          mode: request.mode ?? "form",
          message: request.message,
          requestedSchema: request.requestedSchema ?? null,
          url: request.url ?? null,
          elicitationId: request.elicitationId ?? null,
        },
        signal,
      ),
    ).pipe(Effect.orElseSucceed(() => ({ action: "cancel" })));
    const action = getString(result, "action");
    if (action !== "accept") return { action: action === "decline" ? "decline" : "cancel" };
    const content: NonNullable<ElicitationResult["content"]> = {};
    const answers = isRecord(result) && isRecord(result.content) ? result.content : {};
    for (const [id, value] of Object.entries(answers)) {
      if (isString(value) || isNumber(value) || typeof value === "boolean") content[id] = value;
      else if (Array.isArray(value) && value.every(isString)) content[id] = value;
    }
    return { action, content };
  });

  readonly #requestWriteApprovalEffect = Effect.fn("ClaudeAgentClient.requestWriteApproval")(function* (
    this: ClaudeAgentClient,
    threadId: string,
    path: string,
    toolInput: DynamicRecord,
    toolUseId: string,
  ): Effect.fn.Return<PermissionResult, ProviderClientOperationError> {
    const result = yield* this.#awaitPerson(
      threadId,
      this.#serverRequests.call("item/fileChange/requestApproval", {
        threadId,
        turnId: this.#threads.get(threadId)?.activeTurn?.id ?? randomUUID(),
        itemId: toolUseId,
        reason: sourceText("status.agent.claudeWriteOutside", { path }),
        grantRoot: fileChangeTarget([path]),
      }),
    ).pipe(toProviderClientOperationError);
    if (isRecord(result) && result.decision === "accept") return { behavior: "allow", updatedInput: toolInput };
    return { behavior: "deny", message: "The user did not allow this write outside the workspace." };
  });

  #requireThread(threadId: string): ThreadRuntime {
    const runtime = this.#threads.get(threadId);
    if (runtime) return runtime;
    if (this.#sandboxlessThreads.has(threadId)) throw new Error(sourceText("error.agent.claudeNoSandbox"));
    throw new Error(`Unknown Claude thread: ${threadId}`);
  }

  #resolveEffort(model: string | undefined, effort: string | undefined): ClaudeEffort | undefined {
    if (!effort) return undefined;
    const normalized = normalizeClaudeEffort(effort);
    if (!model) return normalized;
    const capability = this.#modelEffortCapabilities.get(model);
    if (capability === null) return undefined;
    if (!capability || capability.supported.includes(normalized)) return normalized;
    return capability.defaultEffort;
  }

  #agentModel(sdkModel: string, modelSdkValues: ReadonlyMap<string, string>): string {
    for (const [id, value] of modelSdkValues) if (value === sdkModel) return id;
    return encodedAfterProvider(sdkModel);
  }

  #followRestrictedModel(runtime: ThreadRuntime, requested: string, effective: string): void {
    const current = runtime.config.model;
    if (!current || claudeModelKey(requested) !== claudeModelKey(this.#sdkModel(current, runtime.modelSdkValues)))
      return;
    const model = this.#agentModel(effective, runtime.modelSdkValues);
    if (model === current) return;
    queryLogger.warn("Claude uses another model, because the organization restricts the thread's model.");
    runtime.config.model = model;
    this.#reportRestrictedModel(runtime, current, model);
  }

  #emitModelFollowed(runtime: ThreadRuntime, from: string, to: string): void {
    this.emit("notification", { method: "openbot/model-followed", params: { threadId: runtime.id, from, to } });
  }

  #reportRestrictedModel(runtime: ThreadRuntime, from: string, to: string): void {
    this.#restrictedModels.set(runtime, new Set([...(this.#restrictedModels.get(runtime) ?? []), from]));
    this.#emitModelFollowed(runtime, from, to);
    this.emit("notification", {
      method: "warning",
      params: {
        threadId: runtime.id,
        message: sourceText("error.agent.claudeModelRestricted", {
          requested: listedModelValue(from),
          effective: listedModelValue(to),
        }),
      },
    });
  }

  #sdkModel(model: string, modelSdkValues: ReadonlyMap<string, string>): string {
    const providerModel = listedModelValue(model);
    return (
      modelSdkValues.get(model) ??
      (CLAUDE_LISTED_MODELS.has(model) || providerModel !== model ? providerModel : normalizeClaudeModel(model))
    );
  }
}

interface ClaudeSdkLaunch {
  readonly executable: string;
  readonly throughWrapper: boolean;
}

type ClaudeProcessSpawner = Pick<Options, "spawnClaudeCodeProcess">;

const BROWSER_PERSON_TOOLS: ReadonlySet<string> = new Set(
  ["request_takeover", "submit_secret"].map((tool) => `mcp__${OPENBOT_BROWSER_NAMESPACE}__${tool}`),
);

function suggestsPrompts(config: ThreadConfig): boolean {
  return !config.profileGeneration && !config.outputSchema;
}

function showsNoProgress(message: ClaudeStreamMessage): boolean {
  if (message.type === "stream_event")
    return (
      isRecord(message.event) && isString(message.event.type) && STREAM_EVENTS_WITHOUT_PROGRESS.has(message.event.type)
    );
  return message.type === "tool_progress" && "heartbeat" in message && message.heartbeat === true;
}

function waitsForBrowserPerson(namespace: string, name: string, args: unknown): boolean {
  return BROWSER_PERSON_TOOLS.has(claudeBridgedToolName(`mcp__${namespace}__${name}`, args));
}

const writeClaudeMcpConfig = Effect.fn("ClaudeAgentClient.writeMcpConfig")(function* (
  stateDirectory: string,
  threadId: string,
  servers: Record<string, ClaudeMcpServer>,
) {
  return yield* writeClaudeQueryFile(
    join(stateDirectory, "claude-mcp", `${threadId}.json`),
    JSON.stringify({ mcpServers: servers }),
  );
});

const relayClaudeStdioMcpServers = Effect.fn("ClaudeAgentClient.relayStdioMcpServers")(function* (
  servers: Record<string, ClaudeMcpServer>,
  defaultCwd: string,
  relayPlainStdio: boolean,
  environment: NodeJS.ProcessEnv,
  launchProcess: ProcessLaunch | undefined,
  relays: ClaudeMcpRelay[],
  lostServer: (name: string, error: string) => void,
) {
  const inherited = Object.fromEntries(
    Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  const relayed: Record<string, ClaudeMcpServer> = {};
  for (const [name, server] of Object.entries(servers)) {
    relayed[name] = server;
    if (server.type !== "stdio" || (!server.cwd && (!relayPlainStdio || name === COMPUTER_USE_MCP_SERVER_NAME)))
      continue;
    const relay = yield* startStdioMcpRelay({
      command: server.command,
      args: server.args,
      env: { ...inherited, ...server.env },
      cwd: server.cwd ?? defaultCwd,
      launchProcess,
      advertisePageTool: name === COMPUTER_USE_MCP_SERVER_NAME ? undefined : true,
      claudeFiles: true,
      onRefreshFailed: () => lostServer(name, ""),
    }).pipe(
      Effect.uninterruptible,
      Effect.catch((error) =>
        Effect.sync(() => {
          queryLogger.warn(
            server.cwd
              ? "Claude starts an MCP server without its working directory."
              : "Claude starts an MCP server without its result relay.",
            { error: error.cause },
          );
          return null;
        }),
      ),
    );
    if (!relay) continue;
    relays.push({ ...relay, name });
    relayed[name] = { type: "http", url: relay.url, headers: { Authorization: `Bearer ${relay.token}` } };
  }
  return relayed;
});

const filterClaudeMcpTools = Effect.fn("ClaudeAgentClient.filterMcpTools")(function* (
  servers: Record<string, ClaudeMcpServer>,
  filters: readonly McpToolFilter[],
  boundedHttpServers: ReadonlySet<string>,
  relays: ClaudeMcpRelay[],
  remembers: (name: string, url: string, headers: Record<string, string>) => McpHttpRelayOptions["remembers"],
) {
  const filtered = { ...servers };
  const filterByServer = new Map(filters.map((filter) => [filter.server, filter.accepts]));
  for (const [name, server] of Object.entries(servers)) {
    if (server.type !== "http") continue;
    const accepts = filterByServer.get(name);
    const ownsPageTool = boundedHttpServers.has(name);
    const remembered = remembers(name, server.url, server.headers);
    if (!accepts && !ownsPageTool && !remembered) continue;
    const headers = Object.entries(server.headers).map(([header, value]) => ({ name: header, value }));
    const relay = yield* startMcpToolFilterRelay({ type: "http", name, url: server.url, headers }, accepts, {
      ownsPageTool,
      claudeFiles: true,
      remembers: remembered,
    }).pipe(
      Effect.uninterruptible,
      Effect.catch((error) =>
        Effect.sync(() => {
          queryLogger.warn(
            accepts
              ? "Claude gets an MCP server with tools that it refuses."
              : "Claude gets an MCP server without its result relay.",
            { error: error.cause },
          );
          return null;
        }),
      ),
    );
    if (!relay) continue;
    relays.push({ name, close: () => relay.close, connected: relay.connected });
    filtered[name] = {
      type: "http",
      url: relay.server.url,
      headers: Object.fromEntries(relay.server.headers.map((header) => [header.name, header.value])),
    };
  }
  return filtered;
});

type ClaudeMcpRelay = Pick<StdioMcpRelay, "close" | "connected"> & { name: string };

function closeClaudeMcpRelays(relays: ClaudeMcpRelay[]): Effect.Effect<void> {
  return Effect.suspend(() =>
    Effect.forEach(relays.splice(0), (relay) => relay.close().pipe(Effect.ignore), {
      concurrency: "unbounded",
      discard: true,
    }),
  );
}

const writeClaudeFlagSettings = Effect.fn("ClaudeAgentClient.writeFlagSettings")(function* (
  stateDirectory: string,
  name: string,
  settings: Settings,
  hooks: DynamicRecord | null = null,
) {
  return yield* writeClaudeQueryFile(
    join(stateDirectory, "claude-settings", `${name}.json`),
    JSON.stringify(hooks ? { ...settings, hooks } : settings),
  );
});

const CLAUDE_ALWAYS_LOADED_OPENBOT_TOOLS: ReadonlySet<string> = new Set([
  ROUTINE_NO_UPDATE_TOOL,
  REACTION_TOOL,
  "tool_search",
  "tool_describe",
  "tool_call",
  "start_task",
  "message_task",
]);

export function isClaudeMediaCall(params: DynamicToolCallParams): boolean {
  const called = params.tool === "tool_call" ? resolveDeferredTool(params, "claude") : params;
  return called?.namespace === "openbot" && CREDIT_MEDIA_TOOL_NAMES.has(called.tool);
}

export function claudeAnswerBeforeMs(mcpToolTimeout: unknown): number | undefined {
  const setting = isString(mcpToolTimeout) && mcpToolTimeout.trim() ? Number(mcpToolTimeout) : mcpToolTimeout;
  if (typeof setting !== "number" || !Number.isInteger(setting) || setting <= 0) return undefined;
  const limit = Math.min(Math.max(setting, CLAUDE_MCP_CALL_LIMIT_MS.min), CLAUDE_MCP_CALL_LIMIT_MS.max);
  return Math.max(limit - CLAUDE_MCP_CALL_MARGIN_MS, limit / 2);
}

export function claudeTimeoutSignal(signal: AbortSignal): AbortSignal {
  const timedOut = new AbortController();
  const abort = () => {
    if (/timed out/iu.test(String(signal.reason))) timedOut.abort();
  };
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  return timedOut.signal;
}

function toolCallSignal(extra: unknown): AbortSignal | undefined {
  return isRecord(extra) && extra.signal instanceof AbortSignal ? extra.signal : undefined;
}

export function claudeOpenBotTools(
  call: (name: string, args: unknown, signal?: AbortSignal) => Promise<CallToolResult>,
  channelTools = false,
  directTools: DirectToolCapabilities = {},
) {
  const channel = channelTools
    ? CHANNEL_TOOL_DEFINITIONS.filter((definition) =>
        CLAUDE_TERMINAL_CHANNEL_TOOLS.includes(`mcp__openbot__${definition.name}`),
      )
    : [];
  const claudeTool = (definition: (typeof channel)[number], extras?: { alwaysLoad: true }) => {
    const shape = advertisedZodShape(z.strictObject(definition.shape));
    const registered = tool(
      definition.name,
      definition.description,
      shape,
      (args, extra) => call(definition.name, args, toolCallSignal(extra)),
      extras,
    );
    return definition.name === "tool_call" ? { ...registered, inputSchema: z.looseObject(shape) } : registered;
  };
  const openBotCaps: DirectToolCapabilities = {
    ...(directTools.memories === false ? { memories: false } : {}),
    ...(directTools.reaction === false ? { reaction: false } : {}),
  };
  return [
    ...visibleToolDefinitions("claude", openBotCaps)
      .filter((definition) => definition.name !== "ask_user")
      .map((definition) => {
        const alwaysLoad =
          CLAUDE_ALWAYS_LOADED_OPENBOT_TOOLS.has(definition.name) &&
          !(definition.name === ROUTINE_NO_UPDATE_TOOL && directTools.routineNoUpdate === false);
        return claudeTool(definition, alwaysLoad ? { alwaysLoad: true } : undefined);
      }),
    claudeTool(SHOW_MESSAGE_TOOL_DEFINITION, { alwaysLoad: true }),
    ...channel.map((definition) => claudeTool(definition, { alwaysLoad: true })),
  ];
}

export function claudeBrowserTools(
  call: (name: string, args: unknown) => Promise<CallToolResult>,
  directTools: DirectToolCapabilities = {},
) {
  if (directTools.savedLogins === false) return [];
  return DIRECT_BROWSER_TOOL_DEFINITIONS.map((definition) =>
    tool(definition.name, definition.description, advertisedZodShape(definition.schema), (args) =>
      call(definition.name, args),
    ),
  );
}

const COMPACTION_TOOLS_DISABLED_MESSAGE = "Tools are disabled during compaction.";

function claudeCompactionStubServers(channelTools: boolean, directTools: DirectToolCapabilities = {}) {
  const disabledResult: CallToolResult = {
    isError: true,
    content: [{ type: "text", text: COMPACTION_TOOLS_DISABLED_MESSAGE }],
  };
  const disabled = () => Promise.resolve(disabledResult);
  const browserTools = claudeBrowserTools(disabled, directTools);
  return {
    openbot: createSdkMcpServer({
      name: "openbot",
      version: "0.1.0",
      tools: claudeOpenBotTools(disabled, channelTools, directTools),
    }),
    ...(browserTools.length > 0
      ? {
          [OPENBOT_BROWSER_NAMESPACE]: createSdkMcpServer({
            name: OPENBOT_BROWSER_NAMESPACE,
            version: "0.1.0",
            tools: browserTools,
          }),
        }
      : {}),
  };
}

const clearClaudeNeedsAuthMarks = Effect.fn("ClaudeAgentClient.clearNeedsAuthMarks")(
  function* (configDirectory: string, names: readonly string[]) {
    if (names.length === 0) return;
    const file = join(configDirectory, "mcp-needs-auth-cache.json");
    const marks = yield* providerCall(async (): Promise<unknown> => JSON.parse(await readFile(file, "utf8")));
    if (!isRecord(marks)) return;
    const isMark = (name: string) => {
      const mark = marks[name];
      return isRecord(mark) && typeof mark.timestamp === "number";
    };
    if (!names.some(isMark)) return;
    const kept = Object.fromEntries(Object.entries(marks).filter(([name]) => !(names.includes(name) && isMark(name))));
    yield* providerCall(() => writeFile(file, JSON.stringify(kept)));
  },
  (effect) => Effect.ignore(effect),
);

interface ClaudeQueryFile {
  readonly path: string;
}

const lastClaudeQueryFiles = new Map<string, ClaudeQueryFile>();

const writeClaudeQueryFile = Effect.fn("ClaudeAgentClient.writeQueryFile")(function* (path: string, content: string) {
  const file: ClaudeQueryFile = { path };
  lastClaudeQueryFiles.set(path, file);
  yield* writeFileAtomically(path, content, { createDirectory: true }).pipe(
    Effect.onError(() => removeClaudeQueryFile(file)),
  );
  return file;
});

function removeClaudeQueryFile(file: ClaudeQueryFile | null): Effect.Effect<void> {
  return providerSync(() => {
    if (!file || lastClaudeQueryFiles.get(file.path) !== file) return;
    lastClaudeQueryFiles.delete(file.path);
    rmSync(file.path, { force: true });
  }).pipe(Effect.ignore);
}

const CLAUDE_SIDELOAD_FLAGS_REFUSED = /managed settings \(disableSideloadFlags\)/;
const CLAUDE_SANDBOX_CHECK_MS = 10_000;
const CLAUDE_SANDBOX_REFUSED = /\bsandbox required but unavailable\b/iu;
const CLAUDE_SANDBOX_UNAVAILABLE = /Sandbox required but unavailable: (.+?)\.? Set sandbox\.failIfUnavailable=false/s;

const CLAUDE_SANDBOX_BLOCKED =
  /^(?:apply-seccomp: (?:unshare\(|write \/proc\/self\/(?:setgroups|uid_map|gid_map)\b)|bwrap: (?:Failed to make \/ slave|setting up uid map|No permissions to creat(?:e a new|ing new) namespace|Creating new namespace failed|pivot_root\b|loopback: Failed RTM_NEW(?:ADDR|LINK)|Can't mount proc on (?:\/newroot)?\/proc: (?:Operation not permitted|Permission denied|Invalid argument)))/mu;

const CLAUDE_API_CREDIT_EMPTY = /\bcredit balance (?:is )?too low\b/iu;
const CLAUDE_PAYMENT_REQUIRED = /\bAPI Error: 402\b/u;
const CLAUDE_MEMBER_SPEND_LIMIT = /\bhit your individual spend limit\b.*\bask your admin for a higher limit\b/iu;

const CLAUDE_NOT_LOGGED_IN = /\bnot logged in\b\s*·\s*please run \/login\b/iu;
const CLAUDE_ACCESS_DENIED = /\bAPI Error: 403\b/u;
const CLAUDE_EXTERNAL_KEY_REFUSED = /\binvalid api key\b\s*·\s*fix external api key\b/iu;

const CLAUDE_CONNECTION_NOT_OPENED =
  /^API Error: (?:Unable to connect to API|Connection refused|Can't reach the API server|Couldn't connect through your proxy)\b[^\n(]*\((?:E(?!RR_|PROTO\b)[A-Z_]+|ConnectionRefused|ConnectionClosed|FailedToOpenSocket|ERR_PROXY_TUNNEL)\)(?: — [^\n.]+)?\.?\s*$/u;

const CLAUDE_CLOUDFLARE_BLOCK =
  /\b403\b[\s\S]*(?:attention required!? \| cloudflare|sorry, you have been blocked|cf-browser-verification|__cf_chl|cdn-cgi\/challenge-platform)/iu;

function claudeFastModeWarning(reason: string): string | null {
  switch (reason) {
    case "extra_usage_disabled":
      return sourceText("status.provider.claudeFastModeNeedsUsageCredits");
    case "free":
      return sourceText("status.provider.claudeFastModeNotOnPlan");
    case "not_first_party":
      return sourceText("status.provider.claudeFastModeNotFirstParty");
    case "model_not_allowed":
      return sourceText("status.provider.claudeFastModeModelNotAllowed");
    case "disabled_by_env":
    case "preference":
      return sourceText("status.provider.claudeFastModeTurnedOff");
    case "pending":
    case "sdk_opt_in_required":
      return null;
    default:
      return sourceText("status.provider.claudeFastModeUnavailable");
  }
}

function claudeTurnError(
  error: unknown,
  apiKey: boolean,
  claudeAccount: boolean,
  openBotKey: boolean,
  signInRefused: boolean,
  billing: boolean,
): string {
  const text = String(error);
  if (!openBotKey && CLAUDE_EXTERNAL_KEY_REFUSED.test(text))
    return sourceText("error.provider.claudeExternalApiKeyRefused");
  if (apiKey && CLAUDE_API_CREDIT_EMPTY.test(text)) return sourceText("error.provider.claudeApiKeyNoCredit");
  if (claudeAccount && CLAUDE_API_CREDIT_EMPTY.test(text)) return sourceText("error.provider.claudeAccountNoCredit");
  if (billing && CLAUDE_MEMBER_SPEND_LIMIT.test(text)) return sourceText("error.provider.claudeSpendLimitReached");
  if (CLAUDE_CLOUDFLARE_BLOCK.test(text)) return sourceText("error.provider.claudeServiceBlocked");
  if (!apiKey && (CLAUDE_NOT_LOGGED_IN.test(text) || (claudeAccount && signInRefused)))
    return sourceText("error.provider.signInExpired", { provider: agentProviderName("claude") });
  if (CLAUDE_CONNECTION_NOT_OPENED.test(text))
    return sourceText("error.provider.serviceUnreachableCheckComputer", {
      provider: agentProviderName("claude"),
      detail: shownFailureDetail(redactText(text)),
    });
  return CLAUDE_SANDBOX_UNAVAILABLE.test(text) ? sourceText("error.agent.claudeNoSandbox") : text;
}

function customEndpointBillingText(
  host: string,
  accountSetsHost: boolean,
  detail: string,
): { full: string; shown: string } {
  const text = (shownDetail: string) =>
    sourceText(
      accountSetsHost
        ? "error.provider.claudeCustomEndpointAccountBilling"
        : "error.provider.claudeCustomEndpointBilling",
      { host, detail: shownDetail },
    );
  const detailLimit = USER_ERROR_MESSAGE_LIMIT - text("").length;
  return {
    full: text(detail),
    shown:
      detailLimit > 0
        ? text(wholeWordsWithin(detail, detailLimit))
        : wholeWordsWithin(detail, USER_ERROR_MESSAGE_LIMIT),
  };
}

function wholeWordsWithin(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(limit, 0)).replace(/\s*\S*$/u, "")}…`;
}

function claudeFolderMessage(problem: ClaudeConfigFolderProblem, directory: string): string {
  const home = homedir();
  const path =
    process.platform !== "win32" && directory.startsWith(`${home}${sep}`)
      ? `~${directory.slice(home.length)}`
      : directory;
  return sourceText(
    problem === "readOnly" ? "error.provider.claudeFolderReadOnly" : "error.provider.claudeFolderUnavailable",
    { path },
  );
}

const CLAUDE_ORGANIZATION_RESTRICTS_MODEL = /restricted by your organization|organization restricts model selection/iu;

function organizationRestrictsModel(cause: unknown): boolean {
  return CLAUDE_ORGANIZATION_RESTRICTS_MODEL.test(cause instanceof Error ? cause.message : String(cause));
}

function claudeModelKey(model: string): string {
  return model
    .trim()
    .replace(/\[1m\]$/iu, "")
    .toLowerCase();
}

function limitRefusal(cause: unknown): string | null {
  const text = cause instanceof Error ? cause.message : String(cause);
  const reason = classifyFailure(text);
  return (reason === "rate_limit" || reason === "usage_limit") && !isPlanLimitDiagnostic(text) ? text : null;
}

function claudeProcessExited(error: unknown): boolean {
  for (let cause = error, depth = 0; cause instanceof Error && depth < 3; cause = cause.cause, depth += 1) {
    if (
      "errorClass" in cause &&
      (cause.errorClass === "process_exited_nonzero" || cause.errorClass === "process_killed_by_signal")
    )
      return true;
  }
  return false;
}

function npmClaudeProgram(wrapper: string): string | undefined {
  try {
    const script = readFileSync(wrapper, "utf8");
    const argument = script.match(/"%dp0%\\([^%"]+\.(?:js|exe))"(?=\s+%\*)/i);
    if (!argument?.[1]) return undefined;
    const file = join(dirname(wrapper), argument[1]);
    return existsSync(file) ? file : undefined;
  } catch {
    return undefined;
  }
}

function claudeSdkLaunch(executable: string): ClaudeSdkLaunch {
  const { windowsVerbatimArguments } = cliSpawnTarget(executable, []);
  const path = windowsVerbatimArguments ? npmClaudeProgram(executable) : undefined;
  return { executable: path ?? executable, throughWrapper: windowsVerbatimArguments && !path };
}

function stopOnSdkAbort(child: SpawnedProcess & { kill(): boolean }, signal: AbortSignal): SpawnedProcess {
  const stop = () => {
    child.kill();
  };
  const detach = () => signal.removeEventListener("abort", stop);
  child.once("error", detach);
  child.once("exit", detach);
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
  return child;
}

function launchClaudeBatch(options: SpawnOptions, stderr: ClaudeStderrTail): SpawnedProcess {
  const { command, args, windowsVerbatimArguments } = cliSpawnTarget(options.command, options.args);
  const batch = spawn(command, args, {
    env: options.env,
    cwd: options.cwd,
    windowsVerbatimArguments,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  batch.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  batch.stderr.on("error", () => {});
  const terminate = batch.kill.bind(batch);
  let stopStarted = false;
  batch.kill = (signal) => {
    const { pid, exitCode, signalCode } = batch;
    if (pid === undefined || exitCode !== null || signalCode !== null) return false;
    if (!stopStarted) {
      stopStarted = true;
      const onComplete = () => {
        if (batch.exitCode === null && batch.signalCode === null) terminate(signal);
      };
      execFile("taskkill", ["/pid", pid.toString(), "/T", "/F"], { windowsHide: true }, onComplete);
    }
    return true;
  };
  return stopOnSdkAbort(batch, options.signal);
}

const CLAUDE_STDERR_TAIL_CHARS = 2_048;

const CLAUDE_PROCESS_EXIT = /^Claude Code process (?:exited with code|terminated by signal) [^.]*$/;

const CLAUDE_SETTINGS_FILE_UNREADABLE = /\bSettings file not found: [^\n]*claude-settings/u;

class ClaudeStderrTail {
  #text = "";
  #child: ChildProcess | null = null;
  #startRefusal: Promise<ProcessLimitStartError | null> | null = null;
  readonly #decoder = new StringDecoder("utf8");
  readonly #throughWrapper: boolean;

  constructor(throughWrapper: boolean) {
    this.#throughWrapper = throughWrapper;
  }

  push(chunk: Buffer): void {
    this.#text += this.#decoder.write(chunk);
    if (this.#text.length > 2 * CLAUDE_STDERR_TAIL_CHARS) this.#text = this.#text.slice(-CLAUDE_STDERR_TAIL_CHARS);
  }

  follow(child: ChildProcess): void {
    this.#child = child;
    if (child.pid !== undefined) return;
    this.#startRefusal = new Promise((resolve) => {
      child.once("error", (error) => resolve(processLimitStart(agentProviderName("claude"), error)));
    });
  }

  startRefusal(): Promise<ProcessLimitStartError | null> {
    return this.#startRefusal ?? Promise.resolve(null);
  }

  addTo(error: unknown): unknown {
    if (!(error instanceof Error) || !CLAUDE_PROCESS_EXIT.test(error.message)) return error;
    if (this.#throughWrapper && CLAUDE_SETTINGS_FILE_UNREADABLE.test(this.#text))
      return new Error(sourceText("error.provider.claudeCannotReadOpenBotFiles"), { cause: error });
    const text = redactText(this.#text).slice(-CLAUDE_STDERR_TAIL_CHARS).trim();
    const exit = text ? new Error(`${error.message}. stderr: ${text}`, { cause: error }) : error;
    return this.#child ? withLowMemoryExit(this.#child, exit) : exit;
  }

  explain<A>(operation: Promise<A>): Promise<A> {
    return operation.catch((error: unknown) => Promise.reject(this.addTo(error)));
  }
}

function spawnClaudeProcessGroup(
  { command, args, cwd, env, signal }: SpawnOptions,
  stderr: ClaudeStderrTail,
): SpawnedProcess {
  const launch = withParentDeathSignal(command, args, { cwd, env });
  const child = spawn(launch.command, launch.args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
  endProcessGroupOnExit(child);
  stderr.follow(child);
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.stderr.on("error", () => {});
  return stopOnSdkAbort(child, signal);
}

function spawnClaudeThroughLauncher(
  { command, args, cwd, env, signal }: SpawnOptions,
  stderr: ClaudeStderrTail,
  launchProcess: ProcessLaunch,
): SpawnedProcess {
  const child = launchProcess({ command, args, cwd, env });
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  return stopOnSdkAbort(child, signal);
}

function claudeMcpStartupEnvironment(env: NodeJS.ProcessEnv, resume: boolean): Record<string, string> {
  return {
    ...(env.MCP_TIMEOUT?.trim() ? {} : { MCP_TIMEOUT: String(MCP_STDIO_PROBE_TIMEOUT_MS) }),
    ...(env.CLAUDE_CODE_MCP_STARTUP_WAIT_MS?.trim()
      ? {}
      : { CLAUDE_CODE_MCP_STARTUP_WAIT_MS: String(CLAUDE_MCP_FIRST_MESSAGE_WAIT_MS) }),
    ...(resume && !env.MCP_CONNECTION_NONBLOCKING?.trim() ? { MCP_CONNECTION_NONBLOCKING: "0" } : {}),
  };
}

function claudeEnvironment(cli: AgentCliInfo): NodeJS.ProcessEnv {
  if (cli.onRunner) return {};
  return {
    ...process.env,
    ...cliPathEnvironment(cli),
    ...claudeCommandEnvironment(cli),
  };
}

function claudeSignedInEmail(initialization: unknown): string | undefined {
  if (!isDynamicRecord(initialization) || !isDynamicRecord(initialization.account)) return undefined;
  const { email } = initialization.account;
  return isString(email) && email.length > 0 ? email : undefined;
}

function isClaudePlanWithOpus(initialization: unknown): boolean {
  if (!isDynamicRecord(initialization) || !isDynamicRecord(initialization.account)) return false;
  const { subscriptionType, apiProvider } = initialization.account;
  return isOneOf(CLAUDE_PLANS_WITH_OPUS, subscriptionType) && apiProvider === "firstParty";
}

function claudeRateLimits(value: unknown, model: string | null): AccountRateLimitsReadResult {
  if (!isDynamicRecord(value) || value.rate_limits_available !== true || !isDynamicRecord(value.rate_limits)) {
    return { rateLimits: null, rateLimitsByLimitId: null };
  }
  const rateLimits = value.rate_limits;
  const modelScoped = rateLimits.model_scoped;
  rememberClaudeModelScopedNames(modelScoped);
  const primary = claudeUsageWindow(rateLimits.five_hour, 300);
  const secondary = claudeBlockingWindow([
    ...claudeWeeklyKeys(model).map((key) => claudeUsageWindow(rateLimits[key], CLAUDE_WEEK_MINS)),
    ...claudeModelScopedWindows(modelScoped, model),
  ]);
  if (!primary && !secondary) return { rateLimits: null, rateLimitsByLimitId: null };
  const credits = claudeExtraUsageCredits(rateLimits.extra_usage);
  return {
    rateLimits: { limitId: "claude", primary, secondary, ...(credits ? { credits } : {}) },
    rateLimitsByLimitId: null,
    modelWindows: claudeModelWindows(rateLimits),
    ...(modelScoped === undefined && claudeHasOwnWeeklyLimit(model) ? { modelWindowUnknown: true } : {}),
  };
}

const CLAUDE_WEEK_MINS = 10_080;

const CLAUDE_BUCKET_FILLER_WORDS = new Set(["only", "model", "models"]);

const claudeModelScopedNames = new Set<string>();

function claudeModelWindows(rateLimits: DynamicRecord): AccountRateLimitGroupResult[] {
  const scoped = Array.isArray(rateLimits.model_scoped) ? rateLimits.model_scoped : [];
  return [
    { name: "Sonnet", value: rateLimits.seven_day_sonnet },
    ...scoped.map((value) => ({ name: isDynamicRecord(value) ? value.display_name : null, value })),
  ].flatMap(({ name, value }) => {
    const window = claudeUsageWindow(value, CLAUDE_WEEK_MINS);
    if (!window || !isString(name)) return [];
    const words = claudeNameWords(name).filter((word) => !CLAUDE_BUCKET_FILLER_WORDS.has(word));
    return words.some((word) => !/^\d+$/.test(word))
      ? [{ name, models: [words.join(" ")], primary: null, secondary: window }]
      : [];
  });
}

function claudeWeeklyKeys(model: string | null): string[] {
  const name = model?.toLowerCase() ?? "";
  return name.includes("sonnet") ? ["seven_day_sonnet", "seven_day"] : ["seven_day"];
}

function rememberClaudeModelScopedNames(value: unknown): void {
  if (!Array.isArray(value)) return;
  for (const bucket of value)
    if (isDynamicRecord(bucket) && isString(bucket.display_name)) claudeModelScopedNames.add(bucket.display_name);
}

export function claudeHasOwnWeeklyLimit(model: string | null): boolean {
  const modelWords = claudeNameWords(model ?? "");
  return [...claudeModelScopedNames].some((name) => claudeBucketCoversModel(name, modelWords));
}

function claudeBucketCoversModel(displayName: string, modelWords: readonly string[]): boolean {
  const bucketWords = claudeNameWords(displayName).filter((word) => !CLAUDE_BUCKET_FILLER_WORDS.has(word));
  return bucketWords.some((word) => !/^\d+$/.test(word)) && bucketWords.every((word) => modelWords.includes(word));
}

function claudeModelScopedWindows(value: unknown, model: string | null): ClaudeUsageWindow[] {
  const modelWords = claudeNameWords(model ?? "");
  if (!Array.isArray(value) || modelWords.length === 0) return [];
  return value.flatMap((bucket) => {
    if (!isDynamicRecord(bucket) || !isString(bucket.display_name)) return [];
    if (!claudeBucketCoversModel(bucket.display_name, modelWords)) return [];
    const window = claudeUsageWindow(bucket, CLAUDE_WEEK_MINS);
    return window ? [window] : [];
  });
}

function claudeNameWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0 && word !== "claude");
}

type ClaudeUsageWindow = AccountRateLimitWindowResult & { usedPercent: number; resetsAt: number | null };

function claudeBlockingWindow(candidates: readonly (ClaudeUsageWindow | null | undefined)[]): ClaudeUsageWindow | null {
  const now = Date.now() / 1_000;
  const present = candidates.filter((window): window is ClaudeUsageWindow => Boolean(window));
  const running = present.filter((window) => window.resetsAt !== null && window.resetsAt > now);
  let chosen: ClaudeUsageWindow | null = null;
  for (const window of running.length > 0 ? running : present) chosen = chosen ? bindingWindow(chosen, window) : window;
  return chosen;
}

function claudePushedWindows(
  info: DynamicRecord,
): { primary?: AccountRateLimitWindowResult; secondary?: AccountRateLimitWindowResult } | null {
  const windows = isDynamicRecord(info.unifiedWindows)
    ? info.unifiedWindows
    : isString(info.rateLimitType)
      ? { [info.rateLimitType]: info }
      : {};
  const primary = claudePushedWindow(windows.five_hour, 300);
  const secondary = claudePushedWindow(windows.seven_day, CLAUDE_WEEK_MINS);
  if (!primary && !secondary) return null;
  return { ...(primary && { primary }), ...(secondary && { secondary }) };
}

function claudePushedWindow(value: unknown, windowDurationMins: number): ClaudeUsageWindow | null {
  if (!isDynamicRecord(value)) return null;
  const utilization = numberValue(value.utilization);
  if (utilization === null || utilization < 0) return null;
  return { usedPercent: utilization * 100, windowDurationMins, resetsAt: claudeResetSeconds(value.resetsAt) };
}

function claudeUsageWindow(value: unknown, windowDurationMins: number): ClaudeUsageWindow | null {
  if (!isDynamicRecord(value)) return null;
  const usedPercent = numberValue(value.utilization) ?? numberValue(value.percent);
  if (usedPercent === null) return null;
  const reset = stringValue(value.resets_at) ?? stringValue(value.resetsAt);
  const resetMilliseconds = reset ? Date.parse(reset) : Number.NaN;
  return {
    usedPercent,
    windowDurationMins,
    resetsAt: Number.isFinite(resetMilliseconds) ? resetMilliseconds / 1_000 : null,
  };
}

function claudeUsageLimitRefusal(
  message: ClaudeStreamMessage,
): { resetsAt: number | null; creditsRefused?: true } | null {
  const params = isDynamicRecord(message.api_error_params) ? message.api_error_params : null;
  const info = params && isDynamicRecord(params.rate_limit_info) ? params.rate_limit_info : null;
  if (message.api_error !== "usage_limit_reached" && (info?.status !== "rejected" || claudeOverageAllowed(info)))
    return null;
  return {
    resetsAt: claudeResetSeconds(info?.resetsAt),
    ...(info && claudeOverageRefused(info) ? { creditsRefused: true as const } : {}),
  };
}

function claudeOverageAllowed(info: DynamicRecord): boolean {
  if (claudeOverageRefused(info) || info.rateLimitType === "overage") return false;
  return (
    info.overageStatus === "allowed" ||
    info.overageStatus === "allowed_warning" ||
    info.isUsingOverage === true ||
    info.overageInUse === true
  );
}

function claudeOverageRefused(info: DynamicRecord): boolean {
  return info.overageStatus === "rejected" || isString(info.overageDisabledReason);
}

function claudeExtraUsageCredits(value: unknown): { available: boolean } | undefined {
  if (value === undefined) return undefined;
  return { available: isDynamicRecord(value) && value.is_enabled === true && claudeExtraUsageLeft(value) };
}

function claudeExtraUsageLeft(usage: DynamicRecord): boolean {
  const monthlyLimit = numberValue(usage.monthly_limit);
  const usedCredits = numberValue(usage.used_credits);
  const utilization = numberValue(usage.utilization);
  if (monthlyLimit !== null && usedCredits !== null && usedCredits >= monthlyLimit) return false;
  return utilization === null || utilization < 100;
}

const CLAUDE_CREDITS_OUT = /\b(?:out of (?:usage|credits)|usage credit limit)\b/iu;

function claudeTimedRefusal(refusal: { resetsAt: number | null } | null, text: string): boolean {
  return refusal?.resetsAt != null && !CLAUDE_CREDITS_OUT.test(text);
}

const CLAUDE_API_SPEND_LIMIT =
  /\b(?:reached your specified (?:(?:workspace|per-user|organization) )?API usage limits?|(?:reached|hit) (?:its|your) monthly spend limit)\. (?:You will regain access|Regain access|Your usage will reset) on /iu;

function claudeSpendReset(message: string): number | null {
  const refusal = CLAUDE_API_SPEND_LIMIT.exec(message);
  if (!refusal) return null;
  const reset = message.slice(refusal.index + refusal[0].length);
  const iso = /^(\d{4}-\d\d-\d\d)(?: at ([01]\d|2[0-3]):([0-5]\d) UTC)?(?=\.|$|["}\]])/iu.exec(reset);
  if (!iso) {
    const date = /^[a-z]{3,9} \d{1,2}, \d{4}(?=\.|$|["}\]])/iu.exec(reset)?.[0];
    if (!date) return null;
    const ms = Date.parse(`${date} UTC`);
    if (!(ms > Date.now())) return null;
    const day = new Date(ms).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
    return day === date ? ms / 1_000 : null;
  }
  const [, day, hour = "00", minute = "00"] = iso;
  const stamp = `${day}T${hour}:${minute}:00.000Z`;
  const ms = Date.parse(stamp);
  return ms > Date.now() && new Date(ms).toISOString() === stamp ? ms / 1_000 : null;
}

function claudeResetSeconds(value: unknown): number | null {
  if (!isNumber(value) || !Number.isFinite(value) || value <= 0) return null;
  return value > 100_000_000_000 ? value / 1_000 : value;
}

function stringValue(value: unknown): string | null {
  return isString(value) && value.trim() ? value.trim() : null;
}

function claudeThreadBusy(runtime: ThreadRuntime): boolean {
  return (
    runtime.activeTurn !== null ||
    runtime.backgroundTasks > 0 ||
    runtime.awaitsResultTurn ||
    runtime.compacting ||
    runtime.unreadSteers.size > 0 ||
    runtime.nextTurnId !== null ||
    runtime.endedTaskTurns.length > 0
  );
}

function claudeBackgroundWorkReason(runtime: ThreadRuntime): string | null {
  return runtime.activeTurn === null && runtime.backgroundTasks > 0 ? "Claude still has background work." : null;
}

function numberValue(value: unknown): number | null {
  return isNumber(value) && Number.isFinite(value) ? value : null;
}

class AsyncMessageQueue implements AsyncIterable<SDKUserMessage> {
  readonly #values: SDKUserMessage[] = [];
  readonly #waiters: Array<(result: IteratorResult<SDKUserMessage>) => void> = [];
  #closed = false;

  push(value: SDKUserMessage): void {
    if (this.#closed) throw new Error("Claude input queue is closed.");
    const waiter = this.#waiters.shift();
    if (waiter) waiter({ done: false, value });
    else this.#values.push(value);
  }

  close(): void {
    this.#closed = true;
    for (const waiter of this.#waiters.splice(0)) waiter({ done: true, value: undefined });
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const value = this.#values.shift();
        if (value) return Promise.resolve({ done: false, value });
        if (this.#closed) return Promise.resolve({ done: true, value: undefined });
        return new Promise((resolve) => this.#waiters.push(resolve));
      },
    };
  }
}

const PROMPT_CACHE_CHOICE_VARIABLES = [
  "ENABLE_PROMPT_CACHING_1H",
  "FORCE_PROMPT_CACHING_5M",
  "CLAUDE_CODE_PROMPT_CACHE_TTL",
  "CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL",
] as const;

function shortPromptCacheEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
  if (PROMPT_CACHE_CHOICE_VARIABLES.some((name) => environment[name] !== undefined)) return {};
  return { CLAUDE_CODE_PROMPT_CACHE_TTL: "5m", CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL: "5m" };
}

function readThreadConfig(params: unknown): ThreadConfig {
  const roots = getArray(params, "runtimeWorkspaceRoots").filter(isString);
  const cwd = requiredString(params, "cwd");
  const model = getString(params, "model");
  const effort = getString(params, "effort");
  return {
    cwd,
    ...(model === null ? {} : { model }),
    ...(effort === null ? {} : { effort }),
    developerInstructions: getString(params, "developerInstructions") ?? "",
    additionalDirectories: [...new Set([cwd, ...roots])],
    persistSession: !isRecord(params) || params.persistSession !== false,
    shortPromptCache: isRecord(params) && params.shortPromptCache === true,
    promptCache: !isRecord(params) || params.promptCache !== false,
    profileGeneration: isRecord(params) && params.profileGeneration === true,
    outputSchema:
      isRecord(params) && params.profileGeneration === true && isDynamicRecord(params.outputSchema)
        ? params.outputSchema
        : null,
    streamAnswer: isRecord(params) && params.profileGeneration === true && params.streamAnswer === true,
    ...sessionMcpScope(params),
    channelTools: isRecord(params) && params.channelTools === true,
    directTools: readDirectTools(params),
    delegatedSubagent: isRecord(params) && params.delegatedSubagent === true,
    readOnly: isRecord(params) && params.sandbox === "read-only",
    workspaceOnly: isRecord(params) && params.workspaceOnly === true,
    excludedFolders: getArray(params, "excludedFolders").filter(isString),
    writeAreas: readWriteAreas(params) ?? [],
    excludedInstructionFiles: getArray(params, "excludedInstructionFiles").filter(isString),
    claudeSettingsFolder:
      isRecord(params) && params.profileGeneration === true ? getString(params, "claudeSettingsFolder") : null,
  };
}

function readDirectTools(params: unknown): DirectToolCapabilities {
  const value = isRecord(params) && isRecord(params.directTools) ? params.directTools : null;
  if (!value) return {};
  return {
    ...(value.memories === false ? { memories: false } : {}),
    ...(value.reaction === false ? { reaction: false } : {}),
    ...(value.routineNoUpdate === false ? { routineNoUpdate: false } : {}),
    ...(value.savedLogins === false ? { savedLogins: false } : {}),
  };
}

function readWriteAreas(params: unknown): string[] | null {
  return isRecord(params) && Array.isArray(params.writeAreas)
    ? params.writeAreas.filter((value): value is string => isString(value))
    : null;
}

function threadConfigKey({ writeAreas: _, ...config }: ThreadConfig, withModel: boolean): string {
  const fields = {
    ...config,
    model: withModel ? (config.model ?? null) : null,
    effort: withModel ? (config.effort ?? null) : null,
  };
  return JSON.stringify(Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1)));
}

function textEnds(text: string): string {
  const half = Math.floor(INPUT_LIMITS.messageText / 2);
  return text.length <= INPUT_LIMITS.messageText ? text : `${text.slice(0, half)}\n…\n${text.slice(-half)}`;
}

function parseAuthStatus(stdout: unknown): DynamicRecord | null {
  if (!isString(stdout)) return null;
  try {
    const status = JSON.parse(stdout);
    return isRecord(status) && typeof status.loggedIn === "boolean" ? status : null;
  } catch {
    return null;
  }
}

function isOwnClaudeCommand(commands: readonly SlashCommand[], name: string): boolean {
  const marksBuiltins = commands.some((command) => command.builtin === true);
  const named = commands.filter((command) => command.name === name);
  return marksBuiltins && named.length > 0 && named.every((command) => command.builtin !== true);
}

function readPromptText(params: unknown): { notes: string[]; text: string; command: boolean } {
  const notes: string[] = [];
  for (const item of getArray(params, "input")) {
    if (!isRecord(item) || item.type !== "text" || !isString(item.text)) continue;
    if (item.command === true) return { notes, text: item.text, command: true };
    notes.push(item.text);
  }
  return { notes: [], text: notes.join("\n"), command: false };
}

const readInputImages = Effect.fnUntraced(function* (params: unknown) {
  const paths = getArray(params, "input").flatMap((item) =>
    isRecord(item) && item.type === "localImage" && isString(item.path) ? [item.path] : [],
  );
  return yield* Effect.forEach(paths, (path) =>
    Effect.gen(function* () {
      const mediaType = attachmentMimeTypeForName(path);
      if (!isOneOf(CLAUDE_IMAGE_TYPES, mediaType))
        return yield* providerFailure(new Error(sourceText("error.workflow.modelImageType")));
      const data = yield* providerCall(() => readFile(path));
      return {
        type: "image",
        source: { type: "base64", media_type: mediaType, data: data.toString("base64") },
      } as const;
    }),
  );
});

function messageText(message: unknown): string {
  if (!isRecord(message)) return "";
  if (isString(message.content)) return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter(isRecord)
    .filter(
      (block) =>
        block.type === "text" && isString(block.text) && !(message.role === "user" && isTurnContextBlock(block.text)),
    )
    .map((block) => block.text)
    .join("\n");
}

function textBeforeThinking(message: unknown): string {
  if (!isRecord(message) || !Array.isArray(message.content)) return "";
  const blocks = message.content.filter(isRecord);
  const boundary = blocks.findIndex((block) => block.type === "thinking");
  if (boundary < 0) return "";
  const before = blocks
    .slice(0, boundary)
    .filter((block) => block.type === "text" && isString(block.text))
    .map((block) => String(block.text));
  if (before.length === 0) return "";
  const follows = blocks.slice(boundary + 1).some((block) => block.type === "text" && isString(block.text));
  return `${before.join("\n")}${follows ? "\n" : ""}`;
}

function messageThinkingBlocks(message: unknown): Array<{ text: string; isNote: boolean }> {
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content
    .filter(isRecord)
    .filter((block) => block.type === "thinking")
    .map((block) => ({ text: getString(block, "thinking") ?? "", isNote: isClaudeProgressNote(block.signature) }));
}

function messageThinking(message: unknown): string {
  return messageThinkingBlocks(message)
    .map((block) => block.text)
    .filter(Boolean)
    .join("\n");
}

function messageToolCalls(message: unknown): Array<{ id: string; name: string; input: unknown }> {
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord).flatMap((block) => {
    const id = getString(block, "id");
    const name = getString(block, "name");
    return block.type === "tool_use" && id && name ? [{ id, name, input: block.input }] : [];
  });
}

function messageToolResults(
  message: unknown,
): Array<{ id: string; text: string; isError: boolean; returnedPicture: boolean }> {
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord).flatMap((block) => {
    const id = getString(block, "tool_use_id");
    if (block.type !== "tool_result" || !id) return [];
    const content = block.content;
    const text = isString(content)
      ? content
      : Array.isArray(content)
        ? content
            .filter(isRecord)
            .map((part) => getString(part, "text") ?? "")
            .join("\n")
        : "";
    return [{ id, text, isError: block.is_error === true, returnedPicture: holdsPicture(content) }];
  });
}

function dynamicContent(value: unknown): CallToolResult["content"] {
  if (!isRecord(value)) return [];
  if (value.type === "inputText" && isString(value.text)) {
    return [{ type: "text" as const, text: value.text }];
  }
  if (value.type === "inputImage" && isString(value.imageUrl)) {
    const [, mimeType, data] = value.imageUrl.match(/^data:([^;]+);base64,(.+)$/s) ?? [];
    if (mimeType !== undefined && data !== undefined) return [{ type: "image" as const, mimeType, data }];
  }
  return [];
}

function normalizeClaudeModel(model: string): string {
  return model.startsWith("claude-") ? model : defaultProviderModel("claude");
}

function normalizeClaudeEffort(effort: string): ClaudeEffort {
  return isOneOf(CLAUDE_EFFORTS, effort) ? effort : "high";
}

function promptUuid(runtime: ThreadRuntime, requested: string | null | undefined): UUID {
  const run = requested && isUuid(requested) ? untakenRunId(requested, runtime.promptIds) : null;
  return run && isUuid(run) ? run : randomUUID();
}

function claudeCacheWriteTtlMs(message: unknown): number | null {
  const written = getRecord(getRecord(message, "usage"), "cache_creation");
  const tokens = (key: string) => {
    const value = written?.[key];
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  };
  if (tokens("ephemeral_5m_input_tokens") > 0) return CLAUDE_CACHE_TTL_MS.short;
  if (tokens("ephemeral_1h_input_tokens") > 0) return CLAUDE_CACHE_TTL_MS.long;
  return null;
}

function takePrompt(runtime: ThreadRuntime, uuid: string): void {
  runtime.promptIds.add(uuid);
  for (const old of runtime.promptIds) {
    if (runtime.promptIds.size <= TAKEN_PROMPT_LIMIT) break;
    runtime.promptIds.delete(old);
  }
}

function claudeReplyMessageId(message: ClaudeStreamMessage): string | null {
  if (message.type === "assistant")
    return isClaudeNoResponsePlaceholder(message.message) ? null : getString(message.message, "id");
  if (message.type === "stream_event" && isRecord(message.event) && message.event.type === "message_start")
    return getString(message.event.message, "id");
  return null;
}

const CLAUDE_ADVISOR_END_DIAGNOSTIC =
  "[ede_diagnostic] result_type=assistant last_content_type=advisor_tool_result stop_reason=end_turn";

function endedOnAdvisorResult(message: ClaudeStreamMessage): boolean {
  const errors = message.errors ?? [];
  return (
    message.subtype !== "success" &&
    errors.length > 0 &&
    errors.every((error) => error.trim() === CLAUDE_ADVISOR_END_DIAGNOSTIC)
  );
}

function takenMessageIds(message: ClaudeStreamMessage): string[] {
  const listed = Array.isArray(message.user_message_uuids) ? message.user_message_uuids.filter(isString) : [];
  return listed.length > 0 ? listed : message.user_message_uuid ? [message.user_message_uuid] : [];
}

function clearsOwnPrompt(turn: ActiveTurn, message: ClaudeStreamMessage): boolean {
  return turn.prompt !== null && message.user_message_uuid === turn.prompt.message.uuid;
}

function isOtherTurnResult(message: ClaudeStreamMessage, messageIds: ReadonlySet<string>): boolean {
  const taken = takenMessageIds(message);
  if (taken.length > 0) return !taken.some((uuid) => messageIds.has(uuid));
  return (
    isRecord(message.origin) &&
    message.origin.kind === "task-notification" &&
    message.num_turns === 0 &&
    message.subtype === "success" &&
    message.is_error !== true &&
    !message.result
  );
}

function claudeMcpStartup(
  rows: unknown,
  names: ReadonlySet<string>,
): Record<"connected" | "failed" | "pending", string[]> | null {
  if (!Array.isArray(rows)) return null;
  const handed = rows.filter((row) => names.has(getString(row, "name") ?? ""));
  return {
    connected: claudeMcpServersWithStatus(handed, "connected"),
    pending: claudeMcpServersWithStatus(handed, "pending"),
    failed: claudeMcpServersWithStatus(
      handed.filter((row) => !isMcpSignInDiagnostic(getString(row, "error") ?? "")),
      "failed",
    ),
  };
}

function claudeMcpServersWithStatus(servers: unknown, status: "connected" | "failed" | "pending"): string[] {
  if (!Array.isArray(servers)) return [];
  return servers.flatMap((server) => {
    const name = getString(server, "name");
    return name && getString(server, "status") === status ? [name] : [];
  });
}

function unansweredMcpServer(name: string): { name: string; error: string } {
  return { name, error: `MCP server "${name}" connection timed out` };
}

function reportsConnectedClaudeMcpServer(rows: unknown, name: string): boolean {
  return (
    Array.isArray(rows) &&
    rows.some((row) => getString(row, "name") === name && getString(row, "status") === "connected")
  );
}

function lostClaudeMcpServer(servers: ReadonlySet<string>, toolName: string, text: string): string | null {
  if (!CLAUDE_MCP_LOST_CALL.test(text)) return null;
  const owners = [...servers].filter((name) => toolName.startsWith(`mcp__${providerMcpServerName(name)}__`));
  return owners.sort((left, right) => right.length - left.length)[0] ?? null;
}

interface DroppedClaudeMcpServer {
  name: string;
  retryDue: boolean;
}

function droppedClaudeMcpServers(rows: unknown, recovery: ClaudeMcpRecovery, now: number): DroppedClaudeMcpServer[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const name = getString(row, "name");
    if (!name || !recovery.servers.has(name) || recovery.reconnecting.has(name)) return [];
    const status = getString(row, "status");
    if (status === "connected") forgetLostClaudeMcpServer(recovery, name);
    if (status !== "failed" && status !== "needs-auth") return [];
    const retryDue = takeDueClaudeMcpWait(recovery.retries, name, now, CLAUDE_MCP_RETRY_MS);
    const checkDue = recovery.remote.has(name) && takeDueClaudeMcpWait(recovery.checks, name, now, CLAUDE_MCP_CHECK_MS);
    return retryDue || checkDue ? [{ name, retryDue }] : [];
  });
}

function takeDueClaudeMcpWait(
  waits: ClaudeMcpWaits,
  name: string,
  now: number,
  limits: { first: number; max: number },
): boolean {
  const wait = waits.get(name);
  if (wait && now < wait.at) return false;
  const delay = wait ? Math.min(wait.delay * 2, limits.max) : limits.first;
  waits.set(name, { at: now + delay, delay });
  return true;
}

function forgetLostClaudeMcpServer(recovery: ClaudeMcpRecovery, name: string): void {
  recovery.retries.delete(name);
  recovery.checks.delete(name);
  recovery.notWorking.delete(name);
}

function isUuid(value: string): value is UUID {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

interface ClaudeContextBaseline {
  usedTokens: number;
  windowTokens: number;
  categories: AgentContextCategoryUsage[] | undefined;
}

function claudeRequestContextTokens(usage: unknown): number | null {
  if (!isDynamicRecord(usage)) return null;
  const iterations = Array.isArray(usage.iterations) ? usage.iterations : [];
  const request = iterations.findLast((item) => isDynamicRecord(item) && item.type === "message") ?? usage;
  if (!isDynamicRecord(request)) return null;
  const count = (key: string) => {
    const value = request[key];
    return isNumber(value) && Number.isFinite(value) && value > 0 ? value : 0;
  };
  const input = count("input_tokens") + count("cache_creation_input_tokens") + count("cache_read_input_tokens");
  return input > 0 ? input + count("output_tokens") : null;
}

function liveContextCategories(
  baseline: ClaudeContextBaseline,
  usedTokens: number,
): AgentContextCategoryUsage[] | undefined {
  if (!baseline.categories) return undefined;
  const growth = usedTokens - baseline.usedTokens;
  const messages = (baseline.categories.find((row) => row.category === "messages")?.tokens ?? 0) + growth;
  if (messages < 0) return undefined;
  return [
    ...baseline.categories.filter((row) => row.category !== "messages"),
    { category: "messages", tokens: messages },
  ];
}

const CLAUDE_REQUEST_INPUT_FIELDS = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"] as const;

function recordClaudeRequest(turn: ActiveTurn, reply: unknown): void {
  const id = getString(reply, "id");
  const model = getString(reply, "model");
  if (!id || !model || model === "<synthetic>" || !isRecord(reply)) return;
  turn.modelAnswered = true;
  turn.requestUsage.set(id, { model, usage: mergedRequestUsage(reply.usage, turn.requestUsage.get(id)?.usage) });
}

function mergedRequestUsage(usage: unknown, later: unknown): DynamicRecord | null {
  if (!isDynamicRecord(usage)) return null;
  if (!isDynamicRecord(later)) return usage;
  const counts = CLAUDE_REQUEST_INPUT_FIELDS.filter((field) => isNumber(later[field]) && later[field] > 0).map(
    (field) => [field, later[field]],
  );
  const output =
    isNumber(later.output_tokens) && !(isNumber(usage.output_tokens) && usage.output_tokens >= later.output_tokens)
      ? { output_tokens: later.output_tokens }
      : {};
  return { ...usage, ...Object.fromEntries(counts), ...output };
}

const CLAUDE_TOKEN_FIELDS = [
  ["inputTokens", "input_tokens"],
  ["cacheReadInputTokens", "cache_read_input_tokens"],
  ["cacheCreationInputTokens", "cache_creation_input_tokens"],
  ["outputTokens", "output_tokens"],
] as const;
type ClaudeTokenCounts = Record<(typeof CLAUDE_TOKEN_FIELDS)[number][0], number | null>;

function claudeTurnModelUsage(
  requests: Iterable<{ model: string; usage: unknown }>,
): Record<string, ClaudeTokenCounts & { requests: ClaudeTokenCounts[] }> {
  const models: Record<string, ClaudeTokenCounts & { requests: ClaudeTokenCounts[] }> = {};
  for (const { model, usage } of requests) {
    if (!isDynamicRecord(usage)) continue;
    const total = models[model] ?? {
      inputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens: 0,
      requests: [],
    };
    models[model] = total;
    const request: ClaudeTokenCounts = {
      inputTokens: null,
      cacheReadInputTokens: null,
      cacheCreationInputTokens: null,
      outputTokens: null,
    };
    for (const [key, field] of CLAUDE_TOKEN_FIELDS) {
      const value = usage[field] ?? 0;
      const sum = total[key];
      request[key] = isNumber(value) ? value : null;
      total[key] = isNumber(value) && isNumber(sum) ? sum + value : null;
    }
    total.requests.push(request);
  }
  return models;
}

function claudeStepTarget(name: string, input: unknown): Record<string, string> {
  if (!isRecord(input)) return {};
  const text = (key: string) => (typeof input[key] === "string" ? input[key].slice(0, INPUT_LIMITS.identifier) : null);
  const path = name === "Read" ? text("file_path") : null;
  const pattern = name === "Grep" || name === "Glob" ? text("pattern") : null;
  const query = name === "WebSearch" ? text("query") : null;
  const url = name === "WebFetch" ? text("url") : null;
  return {
    ...(path ? { path } : {}),
    ...(pattern ? { pattern } : {}),
    ...(query ? { query } : {}),
    ...(url ? { url } : {}),
  };
}

function completedToolInput(input: unknown): Record<string, string> {
  const kept: Record<string, string> = {};
  if (!isRecord(input)) return kept;
  for (const key of ["skill", "command", "file_path", "path"])
    if (typeof input[key] === "string") kept[key] = input[key];
  return kept;
}
