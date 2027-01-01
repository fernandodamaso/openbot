import { randomUUID } from "node:crypto";
import { type AgentProviderId, agentProviderName, KEY_ONLY_PROVIDERS } from "@openbot/contracts/agent-providers";
import { isNarrationItemId, isSameClaudeNote } from "@openbot/contracts/conversation-narration";
import { sortConversationMessages } from "@openbot/contracts/conversation-order";
import { isStudioProject } from "@openbot/contracts/game-studio";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentEvent,
  type AgentStepActivity,
  type AgentSummary,
  type AgentWait,
  agentAutoContinueEnabled,
  agentProviderDescriptor,
  agentStepActivity,
  type BrowserControlState,
  type BrowserTab,
  CONVERSATION_PLAN_ITEM_TYPE,
  CONVERSATION_SUBAGENT_LIMIT,
  CONVERSATION_SUBAGENTS_ITEM_TYPE,
  CONVERSATION_TRACE_TEXT_LIMIT,
  type ConversationMessage,
  type ConversationPlan,
  type ConversationSnapshot,
  type ConversationSubagent,
  type ConversationTraceStep,
  type ConversationTurnTrace,
  clampConversationSubagents,
  conversationPlanStep,
  conversationPlanText,
  conversationSubagentsText,
  isAgentAnswer,
  isAgentContextCategories,
  isAgentModel,
  isAgentReport,
  isReasoningEffort,
  isTeammateRequest,
  isTurnRetryWait,
  latestTurnAnswer,
  NO_ANSWER_NOTICE_ITEM_TYPE,
  PLAN_CONTINUATION_ITEM_TYPE,
  PLAN_STOPPED_ID_SUFFIX,
  type QueueDelivery,
  SIGN_IN_FAILURE_ITEM_TYPE_PREFIX,
  TURN_FAILURE_NOTICE_ITEM_TYPE,
  type TurnEndReason,
  type TurnRetryWait,
  withDashboardPageLinkTitles,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isString } from "@openbot/contracts/runtime-values";
import {
  RUNNING_TURN_STEP_LIMIT,
  type RunningTurnStepsEvent,
} from "@openbot/contracts/team-protocol/running-turn-steps-v1";
import { matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, redactText } from "@openbot/logging";
import { type CauseCode, classifyFailure, isCauseCode, isForbiddenReply } from "@openbot/telemetry";
import { classifyUserError, USER_ERROR_MESSAGE_LIMIT, userErrorMessage } from "@openbot/user-errors";
import { Cause, Deferred, Effect, Exit, Option, Result, Schedule, Schema, Scope } from "effect";
import type { AgentClient, AgentProvider, ScriptOutput, UnfinishedBackgroundWork } from "../agent-client";
import type { AgentStore } from "../agent-store";
import type { BrowserConnection } from "../browser-challenge";
import type { BrowserOperationError } from "../browser-effects";
import type { BrowserTabCloseReason } from "../browser-host";
import type { BrowserDynamicToolHooks, BrowserToolTurn, BrowserUserControlWait } from "../browser-tool-actions";
import {
  CLAUDE_REASONING_SUFFIX,
  isWrittenAnswer,
  newAssistantMessage,
  normalizeCompletionStatus,
} from "../conversation-snapshots";
import type { ProviderSession } from "../database/provider-sessions";
import { causeHelpers, reportOriginalFailure } from "../effect-boundary";
import {
  AUTO_RESULT_KEY_PREFIX,
  channelLane,
  type DeliveryContext,
  type FailedTurnEvidence,
  type MailboxStore,
  MESSAGING_LANE,
  type ReminderReference,
  type ReportBriefs,
  type UsageLimitContinuation,
} from "../mailbox-store";
import type { McpCallOrigin } from "../mcp-approval-relay";
import type { ModelTextMask } from "../mcp-redaction";
import { perfCount } from "../perf-probe-hooks";
import {
  type AppServerNotification,
  calledToolName,
  type DynamicToolCallParams,
  type DynamicToolResult,
  decodeAccountLoginCompletedResult,
  decodeRecordResponse,
  getArray,
  getRecord,
  getString,
  isRecord,
  type ThreadItem,
} from "../protocol";
import { rememberNewestEntry } from "../remember-newest";
import { shortMessageId, withShortItemId } from "../short-message-id";
import { isCompactCommand, isSlashCommand } from "../slash-command";
import { shortenDiagnostic } from "../stderr-diagnostics";
import { realRoots } from "../workspace-paths";
import { finiteNumberOrNull } from "./account-usage";
import type { AgentMemories } from "./agent-memories";
import { answerFilePaths } from "./answer-file-paths";
import type {
  AttentionBrowserHost,
  AttentionRegistry,
  CodexSubagentLookup,
  CodexSubagentParent,
} from "./attention-registry";
import type { BrowserUploadTarget } from "./browser-uploads";
import { USER_APPROVALS_REVIEWER } from "./codex-approvals-reviewer";
import { CAPACITY_CAUSE, modelAtCapacity, retryNoticeCause } from "./codex-error-cause";
import { repeatsTokenCount, type TokenCounter } from "./codex-token-count";
import { isOfflineDiagnostic } from "./connection-check";
import { type ContextCompaction, compactsOnRequest } from "./context-compaction";
import type { ConversationRuntime } from "./conversation-runtime";
import type { StoppedMediaJob, StoppedMediaNotMade } from "./credit-media-tools";
import {
  type AcknowledgedRequest,
  HANDOFF_START,
  informationalTaskTurn,
  isPastedTextFile,
  requestPreview,
} from "./delivery-content";
import type { DeltaBuffer } from "./delta-buffer";
import {
  type AgentStop,
  type OpenBotStop,
  openBotStopNote,
  RESTART_STOPPED_WORK_NOTE,
  type StopNote,
  stoppedMediaNote,
  stoppedSteersNote,
  unansweredPicturesNote,
} from "./developer-instructions";
import type { FailureContext, FailureSignal } from "./failure-signal";
import {
  browserPageSummary,
  completedFormLine,
  completedTakeoverStep,
  describesSharedFile,
  FINISH_CHECK_ABORT_POLL,
  FINISH_CHECK_CONTEXT_MESSAGES,
  FINISH_CHECK_DEADLINE_MS,
  type FinishCheckChatLine,
  type FinishCheckInput,
  type FinishCheckResult,
  finishCheckAwaitsWork,
  finishCheckGap,
  finishCheckNeedsUser,
  finishCheckScripts,
  historySearchSummary,
  namesRoutineOnlyTool,
  ROUTINE_RUN_AUTHOR,
  requestAttachmentLine,
  routineListSummary,
  routineResultSummary,
  shownCardText,
  shownFileNames,
  skippedFormLine,
  stepFolder,
  stepMustWait,
  waitsForApproval,
} from "./finish-check";
import { readCapturedSteps } from "./handoff-tool-steps";
import type { ImageGenRuntime } from "./image-gen-runtime";
import { markIncompleteMediaGeneration } from "./image-generation";
import { type InstructionsChanges, instructionsChangeMessage, writesInstructionFile } from "./instructions-changes";
import { hasNewWords } from "./live-voice-lines";
import type { MailboxSync } from "./mailbox-sync";
import { memoryChangesMessage } from "./memory-changes-message";
import {
  closesStepsAfterAnswer,
  isAnnouncement,
  moveAnnouncementsToSteps,
  turnAnswerOrAnnouncement,
} from "./next-step-note";
import { isNoUpdateCallText, mayBecomeNoUpdateCallText } from "./no-update-call-text";
import {
  asksAboveClosingList,
  asksOnlyForAnswer,
  continuationPlan,
  earlierPlanOf,
  type FinishCheckMode,
  type FinishCheckPending,
  leavesWorkUndone,
  onlyAcknowledgesRequest,
  type PlanContinuation,
  type TurnPlanMark,
  usedToolsInRecentRequests,
  waitsForUser,
} from "./plan-continuation";
import { isStepListTool, PLAN_UPDATED_METHOD, planFromNotification } from "./plan-updates";
import { PromptSuggestions, recentUserText } from "./prompt-suggestions";
import {
  APP_ACCESS_NOTE,
  codexAppNeedsAutoReview,
  codexAppStepNeedsAutoReview,
  codexToolFormShown,
  codexToolViewShown,
  isHostNoteId,
  TOOL_VIEW_NOTE_ID_PREFIX,
  toolFormNote,
  toolViewNote,
} from "./prompts";
import {
  codexWorkspaceCreditsText,
  GEMINI_CREDITS_DEPLETED,
  GEMINI_INVALID_CREDENTIALS,
  isBalanceDiagnostic,
  isCodexAccountSettingsFailure,
  isCodexToolHostMissing,
  isGeminiAccountDisabled,
  isGeminiKeyCreditsDepleted,
  isGeminiLocationRefusal,
  isImageCountDiagnostic,
  isLastingGeminiRefusal,
  isPlanLimitDiagnostic,
  isUsageLimitDiagnostic,
  isWorkspaceCreditsDiagnostic,
  providerResetDelayMs,
  reportedRetryAfter,
  usageLimitCause,
} from "./provider-diagnostics";
import {
  PROVIDER_BACKGROUND_WORK_WAIT_MS,
  type ProviderOperationFailed,
  type ProviderRuntime,
} from "./provider-runtime";
import { newestFiles, readFilePaths } from "./refused-files";
import { type FinishedReply, ReplyMask } from "./reply-mask";
import type { RestartStops, UnfinishedChatWork } from "./restart-stops";
import {
  answeredRequestId,
  dropNoUpdateAnswers,
  type FollowsUpOwnAnswer,
  isEmptyRunAnswer,
  isFillerAnswer,
  isNoResponseRequestedAnswer,
  isNoUpdateAnswer,
  isNoUpdateToolCall,
  keptQuietAnswer,
  mayBecomeNoResponseRequestedAnswer,
  mayBecomeNoUpdateAnswer,
  mayBecomeRoutineNoUpdateLookalike,
  QUIET_TURN_EMPTY_ANSWER_METHOD,
  quietRunStepsMessage,
  quietTeammateDelivery,
  quietTeammateTurnDelivery,
  type RoutineFailureReport,
  type RoutineFailureWithdrawal,
  settleQuietChannelTurn,
  settleQuietRoutineTurn,
  teammateRequest,
  teammateUpdate,
  writesNoAnswer,
  writesOnlyText,
} from "./routine-quiet-runs";
import {
  addReportToAnswer,
  chosenReportNotes,
  notesLongerThanAnswer,
  ROUTINE_REPORT_CHECK_DEADLINE_MS,
  type RoutineReportCheckInput,
  type RoutineReportCheckResult,
} from "./routine-report-check";
import type { RoutineReport } from "./routine-report-retries";
import { type ActiveRoutine, ROUTINE_REST_CHECK_DEADLINE_MS, type RoutineRestCheckInput } from "./routine-rest-check";
import { outcomeOfAction, outcomeOfTool, type RoutineRunOutcome, strongerOutcome } from "./routine-run-outcome";
import type { SilentTurnCandidate } from "./silent-turns";
import { type SkillLoad, skillLoads, skillLoadTokens } from "./skill-loads";
import { SoundFiles } from "./sound-files";
import { StoppedPrograms } from "./stopped-programs";
import {
  codexSubagentStatus,
  endCodexChild,
  endedSubagentsFromNotification,
  foldCodexChildItem,
  foldCodexSubagentActivity,
  foldCodexSubagentItem,
  mergeResumedSubagents,
  SUBAGENTS_UPDATED_METHOD,
  stopRunningSubagents,
  subagentsFromNotification,
} from "./subagent-updates";
import { fileChangePaths, shellReadPaths, shellWorkFolders, ThreadFileHistory } from "./thread-file-history";
import {
  cancelledImageRequestFailure,
  codexMcpCallResult,
  continuesInNewSession,
  isCodexCompactionError,
  isCodexContextOverflow,
  isCodexLiveSearchFallback,
  isCodexRefusedCompaction,
  isLostSessionRefusal,
  isNonActionableCodexWarning,
  isRequestTimeout,
  isSearchTool,
  isTextBeforeWake,
  isTimedWait,
  isToolItem,
  isToolLoading,
  isUnencodableAntigravityText,
  mcpSavedKeyAnswer,
  openBotTool,
  refusedRequestFailure,
  refusedSessionFailure,
  refusesSentPicture,
  refusesUnreadableFile,
  refusesUnreadableSound,
  TEXT_BEFORE_WAKE_ITEM_TYPE,
  type ToolUsageSignal,
  toolActivity,
  toolCallName,
  toolEvidence,
  toolFailed,
  toolFailureText,
  toolInputText,
  toolProgressText,
  toolResultText,
  toolReturnedPicture,
  toolTraceDetail,
  toolUsage,
  toThreadItem,
  WEB_SEARCH_STEP,
  webSearchText,
} from "./thread-items";
import type { SessionStart } from "./thread-lifecycle";
import { type ToolOutcome, TurnTraces, traceMessage } from "./turn-traces";
import {
  openWorkAfterMessageCheck,
  UNCLEAR_MESSAGE_CHECK_DEADLINE_MS,
  type UnclearMessageCheckInput,
  type UnclearMessageCheckResult,
} from "./unclear-message-check";
import { collectCodexChildUsage, collectProviderUsage } from "./usage-collection";
import {
  RATE_LIMIT_RETRY_METHOD,
  type RunAccount,
  readUsageLimitReset,
  runAccountOf,
  USAGE_LIMIT_METHOD,
  type UsageLimitGate,
  type UsageLimitKey,
  type UsageLimitReset,
} from "./usage-limit-gate";
import { isWelcomeAnswer } from "./welcome-answer";
import { codexSandboxMode } from "./workspace-sandbox";

const logger = createOpenBotLogger("turn-lifecycle");
const turnMetrics = createOpenBotLogger("provider-turn");
const UNFINISHED_TEXT_LIMIT = 50;
const RETRY_NOTICE_ATTEMPTS = 3;
const UNLINKED_CODEX_CHILD_USAGE_LIMIT = 64;
const LEFT_SUBAGENT_LIMIT = 256;
const RETRY_COUNTS = /\b(\d+)\/(\d+)\s*$/u;

function itemDurationMs(item: DynamicRecord): number | null {
  const startedAt = finiteNumberOrNull(item.startedAtMs);
  const completedAt = finiteNumberOrNull(item.completedAtMs);
  return startedAt === null || completedAt === null ? null : completedAt - startedAt;
}

function onStartedModel(agent: AgentSummary, params: unknown): AgentSummary {
  const model = getString(params, "model");
  if (!isAgentModel(model)) return agent;
  const effort = getString(params, "effort");
  return { ...agent, model, reasoningEffort: isReasoningEffort(effort) ? effort : agent.reasoningEffort };
}

function retryNotice(cause: CauseCode) {
  switch (cause) {
    case "network":
      return "error.backend.providerRetryingNetwork";
    case "timeout":
      return "error.backend.providerRetryingTimeout";
    case "rate_limit":
      return "error.backend.providerRetryingRateLimited";
    case "provider_unavailable":
      return "error.backend.providerRetryingServerError";
    case "authentication":
      return "error.backend.providerRetryingSignIn";
    default:
      return "error.backend.providerRetrying";
  }
}

function retryStatus(cause: CauseCode, provider: string, retry: TurnRetryWait | null): string {
  const counts = retry && { provider, attempt: retry.attempt, maxAttempts: retry.maxAttempts };
  switch (cause) {
    case "network":
      return counts
        ? sourceText("status.provider.retryUnreachable", counts)
        : sourceText("status.provider.retryUnreachableAgain", { provider });
    case "timeout":
    case "rate_limit":
    case "provider_unavailable":
      return counts
        ? sourceText("status.provider.retryServerError", counts)
        : sourceText("status.provider.retryServerErrorAgain", { provider });
    default:
      return sourceText("status.provider.retryNow", { provider });
  }
}

const ENDED_TURN_LIMIT = 256;
export const TURN_END_FIRST_RETRY_MS = 2_000;
export const TURN_END_LONGEST_RETRY_MS = 60_000;
const LOOP_RESTART_WINDOW_MS = 60 * 60_000;
const SELF_STARTED_ORIGIN_LIMIT = 4096;
const REQUEST_SEARCH_TURN_LIMIT = 64;

function keepNewest(turns: Set<string>, turnId: string): void {
  turns.add(turnId);
  if (turns.size <= ENDED_TURN_LIMIT) return;
  const [oldest] = turns;
  if (oldest !== undefined) turns.delete(oldest);
}
const SESSION_FAILURE_LIMIT = 2;
const UNEXPLAINED_CAUSES: ReadonlySet<CauseCode> = new Set([
  "provider_internal_error",
  "invalid_request",
  "context_too_long",
  "unknown",
]);
const GENERAL_OPENCODE_FAILURES: ReadonlySet<string> = new Set([
  "error.provider.opencodeProviderFailed",
  "error.provider.opencodeServiceFailure",
]);

function mayComeFromOpenCodeSession(cause: CauseCode | undefined, error: string | undefined): boolean {
  if (cause === undefined || error === undefined) return false;
  if (cause === "provider_unavailable") return true;
  return UNEXPLAINED_CAUSES.has(cause) && matchingSourceKeys(error).every((key) => GENERAL_OPENCODE_FAILURES.has(key));
}
const HANDOFF_COMPACTION_LIMIT = 3;
const HANDOFF_PROGRESS_TOOL_CALLS = 3;

export type BlockedBackups = "at-limit" | "workspace-only" | "provider-paused" | "starting" | "sign-in" | "unavailable";

const USAGE_LIMIT_BACKUPS_TEXT: Partial<
  Record<
    BlockedBackups,
    | "error.agent.backupModelsAtLimit"
    | "error.agent.backupModelsWorkspaceOnly"
    | "error.agent.backupModelsProviderPaused"
  >
> = {
  "at-limit": "error.agent.backupModelsAtLimit",
  "workspace-only": "error.agent.backupModelsWorkspaceOnly",
  "provider-paused": "error.agent.backupModelsProviderPaused",
};
const BACKUP_NOTES = {
  "at-limit": "error.agent.backupNoteAtLimit",
  "workspace-only": "error.agent.backupNoteWorkspaceOnly",
  "provider-paused": "error.agent.backupNoteProviderPaused",
  starting: "error.agent.backupNoteStarting",
  "sign-in": "error.agent.backupNoteSignIn",
  unavailable: "error.agent.backupNoteUnavailable",
} as const satisfies Record<BlockedBackups, string>;
const SENTENCE_END = /[\p{Terminal_Punctuation}…]["'”’»)\]]*$/u;
const OWN_ADVICE_KEYS: ReadonlySet<string> = new Set([
  "error.provider.opencodeKeyExpired",
  "error.provider.opencodeKeyRefused",
  "error.provider.opencodeOutputLimitEndpoint",
  "error.provider.opencodeOutputLimitEndpointNoLowerEffort",
]);
const QUIET_END_MS = 30_000;
const OFFLINE_RUN_LIMIT = 3;
const QUIET_END_MAX_MS = 2 * 60_000;
const QUIET_REPEAT_POLL_MS = 1_000;
const QUIET_REPEAT_REFUSALS = 3;
const WAITING_RESULT_REFUSAL_LIMIT = 2;
const WAKE_AFTER_WORK_WAIT_MS = 60_000;
const TURN_USAGE_MARGIN_MS = 60 * 60 * 1_000;
const TEXT_RESET_MARGIN_MS = 60_000;
export const FAILOVER_CAUSES: ReadonlySet<CauseCode> = new Set([
  "billing",
  "usage_limit",
  "provider_unavailable",
  "rate_limit",
  "authentication",
  "network",
  "timeout",
  "empty_answer",
  "model_not_found",
  "invalid_request",
  "provider_internal_error",
]);

export function failsOver(causeCode: CauseCode, params: unknown, message: string): boolean {
  if (FAILOVER_CAUSES.has(causeCode)) return true;
  return causeCode === "permission" && ((isRecord(params) && params.httpStatus === 403) || isForbiddenReply(message));
}

const CODEX_SAFETY_BLOCKS: ReadonlySet<string> = new Set(["cyberPolicy", "misalignmentPolicyViolation"]);
const CODEX_CYBER_REROUTE = "highRiskCyberActivity";
const OPENAI_CYBER_ACCESS_URL = "https://chatgpt.com/cyber";
const CODEX_USAGE_POLICY_REFUSAL = /\bflagged as potentially violating our usage policy\b/iu;
const CONTENT_BLOCKED_REPLY = /\bcontent[_-]blocked\b/iu;
const PROMPT_HOOK_PROVIDERS: ReadonlySet<AgentProviderId> = new Set(["codex", "claude"]);
const PROMPT_BLOCK_TEXT = /^UserPromptSubmit operation blocked by hook(?::|$)/u;
const PROMPT_BLOCK_ORIGINAL = "\n\nOriginal prompt: ";
const REVERT_TIMEOUT_MS = 10_000;
const SAFETY_BLOCK_REASON_LIMIT = 85;
const STOPPED_CONVERSATION_REASON_LIMIT = 160;

interface SafetyBlock {
  provider: AgentProviderId;
  stopsConversation: boolean;
  inCompaction: boolean;
}

const STOPPED_CONVERSATION_TEXT = {
  mainChat: "error.provider.codexChatStopped",
  sideThread: "error.provider.codexConversationStopped",
  channel: "error.provider.codexConversationStopped",
  linkedChat: "error.provider.codexLinkedChatStopped",
} as const;
type ConversationPlace = keyof typeof STOPPED_CONVERSATION_TEXT;
const CODEX_SAFETY_BLOCK_TEXT = {
  mainChat: "error.provider.codexSafetyBlockedAdvice",
  sideThread: "error.provider.codexSafetyBlockedThreadAdvice",
  channel: "error.provider.codexSafetyBlockedChannelAdvice",
  linkedChat: "error.provider.codexSafetyBlockedLinkedChatAdvice",
} as const;

function isCodexSafetyBlock(provider: AgentProviderId, error: DynamicRecord | null | undefined): boolean {
  if (provider !== "codex") return false;
  const errorInfo = error?.codexErrorInfo;
  return (
    (typeof errorInfo === "string" && CODEX_SAFETY_BLOCKS.has(errorInfo)) ||
    CODEX_USAGE_POLICY_REFUSAL.test(getString(error, "message") ?? "")
  );
}

function safetyBlock(provider: AgentProviderId, error: DynamicRecord | null | undefined): SafetyBlock {
  return {
    provider,
    stopsConversation: provider === "codex" && error?.codexErrorInfo === "misalignmentPolicyViolation",
    inCompaction: isCodexCompactionError(provider, getString(error, "message") ?? ""),
  };
}

function promptBlockReason(text: string): string {
  const original = text.indexOf(PROMPT_BLOCK_ORIGINAL);
  return (original < 0 ? text : text.slice(0, original)).trim();
}

function shortSafetyReason(reason: string, limit: number): string {
  const text = reason.trim().split("\n")[0]?.trim() ?? "";
  if (text.length <= limit) return text;
  const head = text.slice(0, limit);
  const sentenceEnd = head.lastIndexOf(". ");
  return sentenceEnd > 0 ? head.slice(0, sentenceEnd + 1) : `${head.slice(0, -1).trimEnd()}…`;
}

function userPictures(deliveries: readonly DeliveryContext[]): string[] {
  return deliveries.flatMap(({ delivery, managedAttachments }) =>
    delivery.sender.kind === "user"
      ? managedAttachments.filter((attachment) => attachment.kind === "image").map((attachment) => attachment.path)
      : [],
  );
}

function steeredMessageText({ delivery, managedAttachments }: DeliveryContext): string {
  return [
    delivery.sender.kind === "agent" ? `Message from your teammate ${delivery.sender.agentId}:` : null,
    requestPreview(delivery.text, managedAttachments, new Map()),
    ...managedAttachments.map(({ name, path }) => `- ${name}: ${path}`),
  ]
    .filter((line) => line !== null)
    .join("\n");
}

function carriesHandoff(item: DynamicRecord): boolean {
  return getArray(item, "content").some(
    (part) => isRecord(part) && isString(part.text) && part.text.startsWith(HANDOFF_START),
  );
}

function safetyBlockText(block: SafetyBlock, reason: string, dropped: boolean, place: ConversationPlace): string {
  const provider = agentProviderName(block.provider);
  if (block.provider === "claude") {
    if (place === "sideThread" || place === "channel")
      return sourceText("error.provider.claudeSafetyBlockedThreadAdvice", { provider });
    if (place === "linkedChat") return sourceText("error.provider.claudeSafetyBlockedLinkedChatAdvice", { provider });
    return dropped
      ? sourceText("error.provider.claudeSafetyBlockedDroppedAdvice", { provider })
      : sourceText("error.provider.claudeSafetyBlockedKeptAdvice", { provider });
  }
  if (block.stopsConversation)
    return sourceText(STOPPED_CONVERSATION_TEXT[place], {
      provider,
      reason: shortSafetyReason(reason, STOPPED_CONVERSATION_REASON_LIMIT),
    });
  return sourceText(CODEX_SAFETY_BLOCK_TEXT[place], {
    provider,
    reason: shortSafetyReason(reason, SAFETY_BLOCK_REASON_LIMIT),
  });
}

function isRefusedGeminiToken(provider: string | undefined, message: string): boolean {
  return provider === "antigravity" && GEMINI_INVALID_CREDENTIALS.test(message);
}

const CONTINUE_CAUSES: ReadonlySet<CauseCode> = new Set([
  "authentication",
  "billing",
  "provider_unavailable",
  "rate_limit",
  "network",
  "timeout",
]);
const SENT_MESSAGE_NOTE_LIMIT = 10;
const SENT_MESSAGE_TEXT_LIMIT = 500;
const POOL_PASS_OVER_CAUSES: ReadonlySet<CauseCode> = new Set([
  "usage_limit",
  "billing",
  "provider_unavailable",
  "authentication",
  "model_not_found",
]);

const COMPACTION_RETRY_CAUSES: ReadonlySet<CauseCode> = new Set(["network", "timeout"]);

const TEMPORARY_REQUEST_CAUSES: ReadonlySet<CauseCode> = new Set([
  "stalled",
  "timeout",
  "network",
  "provider_unavailable",
  "rate_limit",
  "empty_answer",
]);

interface HeldProviderError {
  message: string;
  shownMessage?: string;
  context: FailureContext & { causeCode: CauseCode };
  quiet?: boolean;
  link?: string;
  movesToBackup?: true;
  spendReset?: number;
  offline?: true;
  continuesAfterWork?: true;
  failedSilently?: true;
  retryAfterMs?: number;
}

interface OfflineWait {
  keys: Set<string>;
  shownFor: Set<string>;
}

interface ImageLimitChat {
  key: string;
  model: string | null;
}

export function usageLimitBackupsText(blocked: BlockedBackups, failure: string): string {
  return usageLimitText(blocked) ?? withBackupNote(blocked, failure) ?? failure;
}

function usageLimitText(blocked: BlockedBackups): string | null {
  const key = USAGE_LIMIT_BACKUPS_TEXT[blocked];
  return key ? sourceText(key) : null;
}

function withBackupNote(blocked: BlockedBackups, maskedFailure: string): string | null {
  if (matchingSourceKeys(maskedFailure).some((key) => OWN_ADVICE_KEYS.has(key))) return null;
  const readable = userErrorMessage(maskedFailure, "");
  if (!readable) return null;
  const detail = asSentence(readable);
  const note = sourceText(BACKUP_NOTES[blocked], { detail });
  if (note.length <= USER_ERROR_MESSAGE_LIMIT) return note;
  const shortNote = sourceText("error.agent.backupNoteShort", { detail });
  return shortNote.length <= USER_ERROR_MESSAGE_LIMIT ? shortNote : null;
}

function asSentence(text: string): string {
  if (SENTENCE_END.test(text)) return text;
  const sentence = `${text}.`;
  const keys = matchingSourceKeys(sentence);
  return matchingSourceKeys(text).every((key) => keys.includes(key)) ? sentence : text;
}

function shownFailoverMessage(failover: HeldProviderError): string {
  return (
    failover.shownMessage ??
    (failover.context.provider === "codex" ? codexWorkspaceCreditsText(failover.message) : null) ??
    failover.message
  );
}

function accountLink(params: unknown): string | undefined {
  const link = getString(params, "link");
  if (!link || !URL.canParse(link)) return undefined;
  const url = new URL(link);
  return url.protocol === "https:" && url.hostname === "accounts.google.com" ? link : undefined;
}

export interface AgentBrowserHost extends AttentionBrowserHost, BrowserUploadTarget {
  onChanged(listener: (tabs: BrowserTab[], activeTabId: string | null) => void): () => void;
  onControlChanged(listener: (state: BrowserControlState) => void): () => void;
  onDocumentChanged(listener: (tabId: string, documentIds: ReadonlySet<string>) => void): () => void;
  clearControls(): void;
  endControl(threadId: string, turnId: string): void;
  close(tabId: string, reason?: BrowserTabCloseReason): Effect.Effect<void, BrowserOperationError>;
  clearAgentSession(agentId: string): Effect.Effect<void, BrowserOperationError>;
  handleDynamicTool(
    params: DynamicToolCallParams,
    hooks?: BrowserDynamicToolHooks,
  ): Effect.Effect<DynamicToolResult, BrowserOperationError>;
  userControlTabFor(params: DynamicToolCallParams): string | null;
  awaitUserControlRelease(
    tabId: string,
    turn: BrowserToolTurn,
    answerBeforeMs?: number,
  ): Effect.Effect<BrowserUserControlWait>;
  shareTab(tabId: string, target: { agentId: string; threadId: string }): void;
  unshareThread(threadId: string): void;
  agentTab(tabId: string, agentId: string): { title: string; url: string } | null;
  agentConnection?(agentId: string): BrowserConnection;
  releaseIdleTabs?(runningThreadIds: ReadonlySet<string>): Effect.Effect<void>;
  contextCompacted?(threadId: string): void;
}

export interface TurnHooks {
  emitFailure(failure: FailureSignal): void;
  reportProviderFailure(agentId: string, failure: HeldProviderError): void;
  emit(event: AgentEvent): void;
  emitError(code: string, error: unknown, agentId?: string, context?: FailureContext, link?: string): void;
  emitRuntimeSnapshot(): void;
  scheduleDrain(agentId: string): void;
  releaseTaskQueue(agentId: string, taskId: string, turnDeliveryIds: readonly string[]): void;
  steerAgentMessage(recipientAgentId: string, deliveryId: string): Effect.Effect<void>;
  dropRefusedSession(
    agentId: string,
    externalThreadId: string,
    failedTurnImages?: readonly string[],
    refusedFiles?: readonly string[],
  ): Effect.Effect<void, TurnOperationFailed>;
  restoreHandoff(
    externalThreadId: string,
    sent: string | undefined,
    note: string | null,
  ): Effect.Effect<void, { readonly cause: unknown }>;
  contextRemoved(externalThreadId: string): void;
  forgetKeptToolPromises(agentId: string, externalThreadId: string): void;
  keepRefusedSound(agentId: string, externalThreadId: string): void;
  forgetRefusedInput(agentId: string, externalThreadId: string): void;
  listAgents(): AgentSummary[];
  approvalsReviewer(client: AgentClient): string;
  redactMcp(text: string): string;
  redactMcpKeepingUnscanned(text: string): string;
  modelTextMask(): ModelTextMask;
  finishGame(agent: AgentSummary, messageId: string | undefined): Effect.Effect<void>;
  checkFinish?(
    agentId: string,
    taskId: string | null,
    input: FinishCheckInput,
  ): Effect.Effect<FinishCheckResult | null>;
  checkRoutineReport?(
    agentId: string,
    taskId: string | null,
    input: RoutineReportCheckInput,
  ): Effect.Effect<RoutineReportCheckResult | null, unknown>;
  skipsFinishCheck?(agentId: string, taskId: string | null): boolean;
  repeatsSpokenPart?(deliveryId: string): boolean;
  answerHeard?(deliveryId: string): boolean;
  tellsNotes?(deliveryId: string): boolean;
  requestTimezone?(deliveryId: string): { timezone: string; userTimezone: boolean };
  activeRoutines?(agentId: string): readonly ActiveRoutine[];
  checkRoutineRest?(
    agentId: string,
    taskId: string | null,
    input: RoutineRestCheckInput,
  ): Effect.Effect<boolean, unknown>;
  checkUnclearMessage?(
    agentId: string,
    taskId: string | null,
    input: UnclearMessageCheckInput,
  ): Effect.Effect<UnclearMessageCheckResult | null, unknown>;
  awaitsChannelResult(agentId: string, taskId: string | null, turnIds: ReadonlySet<string> | null): boolean;
  briefedTaskWorks(agentId: string, taskId: string | null, turnIds: ReadonlySet<string> | null): boolean;
  workflowRunWorks(agentId: string, taskId: string | null, turnIds: ReadonlySet<string> | null): boolean;
  openWaitsInChat(agentId: string, taskId: string | null): readonly AgentWait[];
  waitServesRequests(agentId: string, deliveryIds: readonly string[]): boolean;
  routineRunEndedQuiet(agentId: string, turnId: string, nothingNew: boolean): void;
  routineRunFailed?(turnId: string): void;
  startedRoutineRun(deliveryId: string): boolean;
  workflowStepOwesAnswer(deliveryId: string): boolean;
  routineRunFailureCause?(deliveryId: string, cause: CauseCode): void;
  emitToolUsage(usage: ToolUsageSignal): void;
  noteMcpCall(externalThreadId: string, server: string, failed: boolean): void;
  forgetMcpCalls(externalThreadId: string): void;
  noteMcpKeyAnswer(provider: AgentProvider, externalThreadId: string, toolName: string, refused: boolean): void;
  turnModel(agentId: string, turnId: string): string | null;
  turnHearsAudio(agentId: string, turnId: string): boolean;
  followProviderModel(agentId: string, from: string, to: string): void;
  turnAccount(agentId: string, turnId: string): RunAccount | undefined;
  signInMissing(agentId: string, turnId: string): boolean;
  holdForSignIn(agentId: string, provider: AgentClient["provider"], deliveryIds: readonly string[]): void;
  mayFailOver(agentId: string, turnId: string | null): boolean;
  computerOffline(provider: AgentProviderId, agentId: string, turnId: string): Effect.Effect<boolean>;
  offlineBackupReady(agentId: string): boolean;
  waitForConnection(): Effect.Effect<void>;
  wakeChannels(): Effect.Effect<void>;
  threadAgent(agent: AgentSummary, threadId: string): AgentSummary;
  runsOnBackup(agentId: string, model: string | null, turnId: string): boolean;
  automaticBackupReady(agentId: string, turnId: string): boolean;
  backupReadyAt(agentId: string, turnId: string): number | null;
  blockedBackups(agentId: string, turnId: string | null): BlockedBackups | null;
  poolHasOtherAccount(agentId: string, turnId: string): boolean;
  poolMovesOffAccount(agentId: string, turnId: string): boolean;
  mayContinueOnBackup(agentId: string, turnId: string): boolean;
  channelResultPosted(deliveryId: string): boolean;
  channelAnswerMissing(deliveryId: string): boolean;
  channelMessagesUnread(
    agentId: string,
    threadId: string,
    turnId: string,
    messageIds: readonly string[],
  ): Effect.Effect<void>;
  channelFollowUpStopped(turnId: string, messageIds: readonly string[]): void;
  channelWaitsForMember(deliveryId: string): boolean;
  requeueChannelDelivery(deliveryId: string, continueWork?: boolean, backupWait?: boolean): Effect.Effect<boolean>;
  keepChannelDelivery(
    deliveryId: string,
    costUsd: number | null,
  ): Effect.Effect<"requeue" | "scheduled" | "stop" | false>;
  quietRoutineDelivery(deliveryId: string): boolean;
  noUpdateCallTextEndsRun(deliveryId: string): boolean;
  routineRunCancelled(deliveryId: string): boolean;
  taskForThread(threadId: string): string | null;
  inMessagingLane(agentId: string, threadId: string): boolean;
  sendChatAppHistoryAgain(threadId: string): void;
  promptSuggestions(): boolean;
  isRoutineThread(threadId: string): boolean;
  startedThread(agentId: string, taskId: string): boolean;
  taskOpen(taskId: string): boolean;
  deliveryThreadId(deliveryId: string): string | null;
  dropClosedTeammateQuestion(deliveryId: string): boolean;
  forgetRequeuedProviderExit(deliveryId: string): void;
  taskBackgroundLost(taskId: string): void;
  taskReportsLostWork(taskId: string): boolean;
  taskReporting(taskId: string): boolean;
  reportBriefs(agentId: string): ReportBriefs;
  keepTurnsRead(agentId: string, turnIds: readonly string[], waitingSince: string | null): void;
  keepThreadTurnsRead(agentId: string, threadId: string, turnIds: readonly string[], waitingSince: string | null): void;
  taskFailed(taskId: string, message: string, link?: string): void;
  followUpsFailed(taskId: string, deliveries: readonly QueueDelivery[], reason: string): ReadonlyMap<string, string>;
  followUpMessages(agentId: string, messages: readonly ConversationMessage[]): void;
  followUpResults(agentId: string, messages: readonly ConversationMessage[]): void;
  reminderFailed(ref: ReminderReference): void;
  stopDelegatedSubagents?(turnId: string): void;
  conversationTurnEnded(
    agentId: string,
    sideThreadId: string | null,
    counts: boolean,
    memoryCommitted: boolean,
  ): Effect.Effect<void>;
  turnStopped(agentId: string, taskId: string | null, turnId: string): boolean;
  turnInterrupted(agentId: string, taskId: string | null, turnId: string): boolean;
  endedByPerson(agentId: string, taskId: string | null, turnId: string): boolean;
  modelAnswered(agentId: string, threadId: string, turnId: string): void;
  stoppedMedia(threadId: string, turnId: string): readonly StoppedMediaJob[];
  userStoppedTask(taskId: string, turnId: string): boolean;
  isStopping(): boolean;
  newChatRequested(agentId: string): boolean;
  hasOpenWait(agentId: string, deliveryIds: readonly string[]): boolean;
  openedWait(agentId: string, deliveryIds: readonly string[]): boolean;
  nextTurnWaits(client: AgentClient, externalThreadId: string, turnId: string): boolean;
  continuesWait(deliveryId: string): boolean;
  runsInWaitThread(deliveryId: string): boolean;
  continuesClosedWait(deliveryId: string): boolean;
  closeRoutineSession(externalThreadId: string, archive?: boolean): Effect.Effect<void>;
  forgetRoutineSource(sessionId: string): void;
  routineReportDue(report: RoutineReport): void;
  answerStays(turnId: string): void;
  routineAnswered(
    agentId: string,
    deliveryId: string,
    answer: ConversationMessage,
    worker: ConversationSnapshot,
  ): Effect.Effect<string | null>;
  attachAnswerFiles(
    agentId: string,
    snapshot: ConversationSnapshot,
    answer: ConversationSnapshot["messages"][number],
    paths: string[],
  ): Effect.Effect<void>;
}

export interface DeliveryStart {
  pickedAt: number;
  providerStartMs: number | null;
  session: SessionStart | null;
  deliveryIds: readonly string[];
  removablePrompt?: {
    text: string;
    handoff: string | undefined;
    stopNote: string | undefined;
    onceNotes: readonly string[];
  };
}

export interface TurnTiming {
  queueWaitMs: number | null;
  startMs: number | null;
  providerStartMs: number | null;
  session: SessionStart | null;
  firstOutputMs: number | null;
  contextTokens: number | null;
  contextWindowTokens: number | null;
  compacted: boolean;
}

const TURN_TIMING_LIMIT = 64;

const MODEL_ANSWERED_METHODS: ReadonlySet<string> = new Set([
  "item/commandExecution/terminalInteraction",
  "thread/tokenUsage/updated",
]);

const STREAMING_DELTA_METHODS: ReadonlySet<string> = new Set([
  "item/reasoning/summaryTextDelta",
  "item/reasoning/textDelta",
  "item/reasoning/summaryPartAdded",
  "item/agentMessage/delta",
]);

export function isStreamingDelta(method: string): boolean {
  return STREAMING_DELTA_METHODS.has(method);
}

function keepBounded<V>(map: Map<string, V>, key: string, value: V): void {
  rememberNewestEntry(map, key, value, TURN_TIMING_LIMIT);
}

type FinishCheckOutcome =
  | { kind: "gap"; gap: string }
  | { kind: "noVerdict"; openWork?: readonly string[]; saysContinue?: true }
  | { kind: "ends" | "waitsForUser" };

const CHECK_ENDS: FinishCheckOutcome = { kind: "ends" };

const NO_VERDICT: FinishCheckOutcome = { kind: "noVerdict" };

const WAITS_FOR_USER: FinishCheckOutcome = { kind: "waitsForUser" };

type MissingAnswer = "report" | "answer" | "answerAfterTeammateReply";

interface HeldNoAnswerNotice {
  provider: AgentProviderId;
  model: string | null;
  afterTeammateReply: boolean;
  unfinished?: { reply: string; notice: string };
}

export interface TurnLifecycleOptions {
  store: AgentStore;
  mailbox: MailboxStore;
  mailboxSync: MailboxSync;
  conversation: ConversationRuntime;
  providers: ProviderRuntime;
  memories: AgentMemories;
  instructions: InstructionsChanges;
  attention: AttentionRegistry;
  browser: AgentBrowserHost;
  compaction: ContextCompaction;
  images: ImageGenRuntime;
  deltas: DeltaBuffer;
  usageLimits: UsageLimitGate;
  planContinuation: PlanContinuation;
  restartStops: RestartStops;
  hooks: TurnHooks;
}

interface HeldQuietAnswer {
  agentId: string;
  snapshotThreadId: string;
  message: ConversationMessage;
  readonly previousId: string | undefined;
}

export interface McpToolTurn {
  provider: AgentProvider;
  threadId: string;
  turnId: string;
}

interface CodexChildOwner {
  agentId: string;
  threadId: string;
  client: AgentClient;
  sawTurn: boolean;
  resumed: boolean;
  parentTurnId: string | null;
  rowTurnId: string;
  endsWithoutReport: number;
}

interface LeftSubagent {
  agentId: string;
  turnId: string;
  row: ConversationSubagent;
}

interface LimitFailure extends UsageLimitKey {
  turnId: string;
  startedModel: string;
}

type RevertOutcome = "removed" | "kept" | "unknown";

type ToolNoteKind = "form" | "view" | "access";

interface RunningTurn extends TokenCounter {
  client: AgentClient;
  agentId: string;
  threadId: string;
  startedAt: number;
  sentAt: number | null;
  start: DeliveryStart | null;
  firstOutputAt: number | null;
  produced: boolean;
  wroteOutput: boolean;
  acted: boolean;
  ranStep?: boolean;
  noModelAnswer?: boolean;
  promptBlock?: string;
  carriedHistory: boolean;
  workedBesidesReaction: boolean;
  workedBesidesStepList: boolean;
  compacted: boolean;
  handoffCompactions: number;
  toolsSinceCompaction: Set<string>;
  startedBackgroundWork: boolean;
  narration: string | null;
  lastNote: string | null;
  workedAfterNote: boolean;
  narrationStepKnown: boolean;
  narrationOpenTools: ReadonlySet<string>;
  narrationLaterTools: Set<string>;
  openTools: Map<string, OpenTool>;
  waitingResultRefusals: number;
  waitLines: Map<string, string>;
  timedWaits: Set<string>;
  modelResponses: number;
  lastToolResponse: number;
  lastProgress: TurnProgressEvent | null;
  openMcpTools: Map<string, string>;
  failureReports: Set<string>;
  readFiles: readonly string[];
  lastEventAt: number;
  ownFailureAt: number | null;
  credentialReplaced?: true;
  serverLost?: true;
  unprompted: boolean;
  startedOn: UsageLimitKey | null;
  openRetry?: { startedAt: number; detail: string; wait: TurnRetryWait | null };
  reports: Map<string, string>;
  continues: readonly string[];
  backgroundOrigin: string | null;
  taskReports: Map<string, string[]>;
  toolNotes: Set<ToolNoteKind>;
}

interface SelfStartedOrigins {
  origins: readonly string[];
  startedAt: string;
  state: "open" | "completed" | "stopped";
}

interface OpenTool {
  text: string;
  activity: AgentStepActivity;
  modelResponse: number;
  waitsForCommand: boolean;
}

type TurnProgressEvent = Extract<AgentEvent, { type: "turn-progress" }>;

function countedOpenTools(turn: RunningTurn): OpenTool[] {
  const signal = turn.client.modelResponseSignal?.(turn.threadId);
  if (signal?.precedesCalls && turn.modelResponses === 0) return [];
  return [...turn.openTools.values()].filter(
    (tool) => !tool.waitsForCommand && (!signal || tool.modelResponse === turn.lastToolResponse),
  );
}

function openCallsOf(tools: readonly OpenTool[]): Pick<TurnProgressEvent, "openCalls"> {
  const newest = tools.at(-1);
  return newest && newest.text.length <= INPUT_LIMITS.promptQuestion
    ? { openCalls: { count: tools.length, detail: newest.text, activity: newest.activity } }
    : {};
}

interface UnsavedTurnEnd {
  readonly deliveries: readonly DeliveryContext[];
  turnSaved: boolean;
}

export class TurnLifecycle {
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #mailboxSync: MailboxSync;
  readonly #conversation: ConversationRuntime;
  readonly #providers: ProviderRuntime;
  readonly #memories: AgentMemories;
  readonly #instructions: InstructionsChanges;
  readonly #attention: AttentionRegistry;
  readonly #browser: AgentBrowserHost;
  readonly #compaction: ContextCompaction;
  readonly #images: ImageGenRuntime;
  readonly #deltas: DeltaBuffer;
  readonly #usageLimits: UsageLimitGate;
  readonly #planContinuation: PlanContinuation;
  readonly #hooks: TurnHooks;
  readonly fileHistory = new ThreadFileHistory(() => this.#store.database);
  readonly soundFiles = new SoundFiles();
  readonly #failedTurns = new Map<string, string>();
  readonly #limitFailures = new Map<string, LimitFailure>();
  readonly #followedModels = new Map<string, { from: string; to: string }>();
  readonly #observedCompactions = new Map<string, string>();
  readonly #itemTurns = new Map<string, string>();
  readonly #traces = new TurnTraces();
  readonly #replyMask = new ReplyMask(() => this.#hooks.modelTextMask());
  readonly #promptSuggestions = new PromptSuggestions({
    enabled: () => this.#hooks.promptSuggestions(),
    emit: (event) => this.#hooks.emit(event),
    mask: (text) => this.#hooks.modelTextMask().mask(text),
  });
  #scope = Scope.makeUnsafe();
  readonly #turnAssociations = new Map<string, Deferred.Deferred<void, TurnOperationFailed>>();
  readonly #turnErrors = new Map<string, string>();
  readonly #shownTurnErrors = new Map<
    string,
    { readonly message: string; readonly shown: string; readonly saysWhyNoBackup?: true }
  >();
  readonly #turnCauses = new Map<string, CauseCode>();
  readonly #freshSessionTurns = new Set<string>();
  readonly #refusedRequestTurns = new Set<string>();
  readonly #contextFullTurns = new Set<string>();
  readonly #compactionRefusedTurns = new Set<string>();
  readonly #turnRetries = new Map<string, number>();
  readonly #retriedAnswers = new Map<string, Set<string>>();
  readonly #failedAttempts = new Map<string, string>();
  readonly #unfinishedTexts = new Set<string>();
  readonly #lastTurnItems = new Map<string, string>();
  readonly #capacityNotices = new Set<string>();
  readonly #toldAutoReviewRequired = new Set<string>();
  readonly #retryNotices = new Set<string>();
  readonly #gaveUpRetries = new Map<string, number>();
  readonly #signInRetries = new Set<string>();
  readonly #runningTurns = new Map<string, RunningTurn>();
  readonly #unreadReports = new Map<string, Map<string, string>>();
  readonly #selfStartedOrigins = new Map<string, SelfStartedOrigins>();
  readonly #lastResults = new Map<
    string,
    {
      turnIds: readonly string[];
      requests: readonly DeliveryContext[];
      skipped?: readonly DeliveryContext[];
      interim?: true;
    }
  >();
  readonly #interimReplies = new Map<string, string>();
  readonly #deliveryStarts = new Map<string, DeliveryStart>();
  readonly #turnTimings = new Map<string, TurnTiming>();
  readonly #limitedTurns = new Map<string, UsageLimitReset>();
  readonly #sideThreadSpendResets = new Map<string, number>();
  readonly #backupWaitTurns = new Set<string>();
  readonly #heldTurnTexts = new Map<string, string>();
  readonly #creditsRefusedTurns = new Set<string>();
  readonly #failoverTurns = new Map<string, HeldProviderError>();
  readonly #compactionFailures = new Map<string, HeldProviderError & { stalled?: true; loop?: true; exited?: true }>();
  readonly #compactionDeadlines = new Map<string, NodeJS.Timeout>();
  readonly #failoverRetries = new Map<string, Set<string>>();
  readonly #offlineRuns = new Map<string, number>();
  readonly #runnerAccounts = new Map<string, RunAccount>();
  readonly #offlineWaits = new Map<string, OfflineWait>();
  readonly #emptyAnswerRetries = new Set<string>();
  readonly #askedAgain = new Set<string>();
  readonly #refusedRetries = new Map<string, "together" | "alone">();
  readonly #greetingTurns = new Map<string, true>();
  readonly #stoppedTaskDeliveries = new Map<string, { agentId: string; threadId: string }>();
  readonly #safetyBlockedTurns = new Map<string, SafetyBlock>();
  readonly #sessionFailures = new Map<string, number>();
  readonly #imageLimitedChats = new Map<string, string | null>();
  readonly #loopRestartChats = new Map<string, Map<string, number>>();
  readonly #loopRestartTurns = new Set<string>();
  readonly #noUpdateTurns = new Set<string>();
  readonly #answeredBeforeNoUpdate = new Set<string>();
  readonly #turnOutcomes = new Map<string, RoutineRunOutcome>();
  readonly #reportChecks = new Map<string, { taskId: string | null; stopped: boolean }>();
  readonly #turnPlanMarks = new Map<string, TurnPlanMark>();
  readonly #heldQuietAnswers = new Map<string, Map<string, HeldQuietAnswer>>();
  readonly #taskStartTurns = new Set<string>();
  readonly #noUpdateSteps = new Map<string, Set<string>>();
  readonly #quietTurns = new Set<string>();
  readonly #followUpTurns = new Set<string>();
  readonly #quietChannelTurns = new Set<string>();
  readonly #quietEmptyAnswers = new Set<string>();
  readonly #unansweredChannelTurns = new Set<string>();
  readonly #heldNoAnswerNotices = new Map<string, HeldNoAnswerNotice>();
  readonly #unshownTraces = new Map<string, ConversationTurnTrace>();
  readonly #searchTurns = new Map<string, true>();
  readonly #shownMessages = new Map<string, readonly string[]>();
  readonly #handledCommandTurns = new Map<string, true>();
  readonly #takeoverTurns = new Map<string, true>();
  readonly #quietEndTimers = new Map<string, NodeJS.Timeout>();
  readonly #quietStops = new Set<string>();
  readonly #providerExitTurns = new Map<string, string | null>();
  readonly #skippedWelcomes = new Set<string>();
  readonly #openBotStops = new Map<string, OpenBotStop>();
  readonly #silentRetries = new Map<string, "stopping" | "queued">();
  readonly #stopNotes = new Map<string, StopNote & { agentId: string; media?: { turnId: string; text: string } }>();
  readonly #movedWorkNotes = new Map<string, StopNote & { agentId: string }>();
  readonly stoppedPrograms = new StoppedPrograms();
  readonly #restartStops: RestartStops;
  readonly #quietRepeats = new Set<string>();
  readonly #quietRepeatCounts = new Map<string, { deliveries: number; repeats: number }>();
  readonly #reportedFailures = new Map<string, string>();
  readonly #questionedFailures = new Map<string, string>();
  readonly #endedTurns = new Set<string>();
  readonly #channelResultNotes = new Map<string, Set<string>>();
  readonly #completingTurns = new Set<string>();
  readonly #retriedTurnEnds = new Map<string, UnsavedTurnEnd>();
  readonly #lastEventAt = new Map<string, number>();
  readonly #codexChildren = new Map<string, CodexSubagentParent>();
  readonly #codexOwners = new Map<string, CodexChildOwner>();
  readonly #codexChildUsage = new Map<string, CodexSubagentParent & { model: string | null; spawned: boolean }>();
  readonly #unlinkedCodexChildUsage = new Map<string, { params: unknown; source: AgentClient }>();
  readonly #codexChildTurns = new Map<string, { turnId: string; client: AgentClient }>();
  readonly #subagentTurns = new Map<string, Set<string>>();
  readonly #subagentThreads = new Map<string, string>();
  readonly #leftSubagents = new Map<string, LeftSubagent>();
  readonly #waitingThreads = new Map<string, { agentId: string; client: AgentClient; since: number }>();
  readonly #archivableRoutineSessions = new Set<string>();

  constructor(options: TurnLifecycleOptions) {
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#mailboxSync = options.mailboxSync;
    this.#conversation = options.conversation;
    this.#conversation.onThreadReleased((threadId) => {
      this.#forgetCodexSession(threadId);
      this.#hooks.forgetMcpCalls(threadId);
    });
    this.#providers = options.providers;
    this.#memories = options.memories;
    this.#instructions = options.instructions;
    this.#attention = options.attention;
    this.#browser = options.browser;
    this.#compaction = options.compaction;
    this.#images = options.images;
    this.#deltas = options.deltas;
    this.#usageLimits = options.usageLimits;
    this.#planContinuation = options.planContinuation;
    this.#restartStops = options.restartStops;
    this.#hooks = options.hooks;
    this.#mailbox.useTaskRunsInProvider((agentId, taskId) => this.#taskRunsInProvider(agentId, taskId));
  }

  failedTurns(): ReadonlyMap<string, string> {
    return this.#failedTurns;
  }

  subagentTurns(agentIds: ReadonlySet<string>): Array<{ agentId: string; turnId: string }> {
    const turns: Array<{ agentId: string; turnId: string }> = [];
    for (const [agentId, turnIds] of this.#subagentTurns) {
      const turnId = [...turnIds].at(-1);
      if (turnId && agentIds.has(agentId)) turns.push({ agentId, turnId });
    }
    return turns;
  }

  backgroundWork(agentIds: ReadonlySet<string>): Array<{ agentId: string; taskId: string | null; since: number }> {
    const work: Array<{ agentId: string; taskId: string | null; since: number }> = [];
    for (const [threadId, { agentId, since }] of this.#waitingThreads) {
      if (!agentIds.has(agentId)) continue;
      const taskId = this.#taskForThread(agentId, threadId);
      if (taskId !== null || this.#ownChatThread(agentId, threadId)) work.push({ agentId, taskId, since });
    }
    return work.slice(-INPUT_LIMITS.agents);
  }

  readonly stopBackgroundWork = Effect.fn("TurnLifecycle.stopBackgroundWork")(function* (
    this: TurnLifecycle,
    agentId: string,
  ) {
    const chatWork = [...this.#waitingThreads].filter(
      ([threadId, work]) =>
        work.agentId === agentId &&
        this.#taskForThread(agentId, threadId) === null &&
        this.#ownChatThread(agentId, threadId),
    );
    for (const [threadId, { client }] of chatWork)
      if (client.stopBackgroundWork) yield* client.stopBackgroundWork(threadId);
  });

  readonly stopThreadBackgroundWork = Effect.fn("TurnLifecycle.stopThreadBackgroundWork")(function* (
    this: TurnLifecycle,
    agentId: string,
    publicThreadId: string,
  ) {
    const threadWork = [...this.#waitingThreads].filter(
      ([threadId, work]) =>
        work.agentId === agentId && this.#conversation.publicThreadId(agentId, threadId) === publicThreadId,
    );
    for (const [threadId, { client }] of threadWork)
      if (client.stopBackgroundWork) yield* client.stopBackgroundWork(threadId);
  });

  #ownChatThread(agentId: string, threadId: string): boolean {
    return (
      !this.#conversation.isRoutineSession(threadId) &&
      this.#conversation.publicThreadId(agentId, threadId) === this.#store.get(agentId)?.threadId
    );
  }

  holdsRestartForBackgroundWork(now: number): boolean {
    return [...this.#waitingThreads.values()].some((work) => now - work.since < PROVIDER_BACKGROUND_WORK_WAIT_MS);
  }

  runsSubagents(agentId: string, turnId?: string): boolean {
    const turns = this.#subagentTurns.get(agentId);
    return turnId === undefined ? turns !== undefined : turns?.has(turnId) === true;
  }

  selfStartedTurn(turnId: string): boolean {
    const running = this.#runningTurns.get(turnId);
    return (
      running !== undefined && selfStartedTurn(running, this.#mailbox.findDeliveriesByTurn(running.agentId, turnId))
    );
  }

  selfStartedOrigins(turnId: string): readonly string[] | null {
    const running = this.#runningTurns.get(turnId);
    if (!running || !this.selfStartedTurn(turnId)) return null;
    const recorded = this.#selfStartedOrigins.get(turnId)?.origins ?? [];
    const origins = new Set([...running.reports.values(), ...running.continues, ...recorded]);
    for (const origin of origins) {
      if (origins.size >= REQUEST_SEARCH_TURN_LIMIT) break;
      for (const earlier of this.#selfStartedOrigins.get(origin)?.origins ?? []) origins.add(earlier);
    }
    return [...origins];
  }

  hasThreadBackgroundWork(agentId: string, threadId: string): boolean {
    const matches = (id: string) => this.#conversation.publicThreadId(agentId, id) === threadId;
    for (const [id, work] of this.#waitingThreads) if (work.agentId === agentId && matches(id)) return true;
    for (const child of this.#codexChildren.values())
      if (child.agentId === agentId && matches(child.threadId)) return true;
    for (const turnId of this.#subagentTurns.get(agentId) ?? []) {
      const id = this.#subagentThreads.get(turnId);
      if (id && matches(id)) return true;
    }
    return false;
  }

  forgetAgent(agentId: string): void {
    this.fileHistory.forgetAgent(agentId);
    this.soundFiles.forgetAgent(agentId);
    this.#failedTurns.delete(agentId);
    this.#limitFailures.delete(agentId);
    for (const turnId of this.#subagentTurns.get(agentId) ?? []) this.#subagentThreads.delete(turnId);
    this.#subagentTurns.delete(agentId);
    for (const [threadId, work] of this.#waitingThreads)
      if (work.agentId === agentId) this.#waitingThreads.delete(threadId);
    this.#lastEventAt.delete(agentId);
    for (const key of this.#lastResults.keys()) if (key.startsWith(`${agentId}\u0000`)) this.#lastResults.delete(key);
    for (const key of this.#imageLimitedChats.keys())
      if (key.startsWith(`${agentId}\u0000`)) this.#imageLimitedChats.delete(key);
    this.#loopRestartChats.delete(agentId);
    for (const [childId, parent] of this.#codexChildren)
      if (parent.agentId === agentId) this.#codexChildren.delete(childId);
    for (const [childId, owner] of this.#codexOwners) if (owner.agentId === agentId) this.#codexOwners.delete(childId);
    for (const [id, left] of this.#leftSubagents) if (left.agentId === agentId) this.#leftSubagents.delete(id);
    for (const [childId, parent] of this.#codexChildUsage)
      if (parent.agentId === agentId) this.#codexChildUsage.delete(childId);
    for (const notes of [this.#stopNotes, this.#movedWorkNotes])
      for (const [threadId, stop] of notes) if (stop.agentId === agentId) notes.delete(threadId);
    this.stoppedPrograms.forget(agentId);
    this.#restartStops.forgetAgent(agentId);
    for (const [deliveryId, stop] of this.#stoppedTaskDeliveries)
      if (stop.agentId === agentId) this.#stoppedTaskDeliveries.delete(deliveryId);
  }

  takeStoppedTaskThreads(agentId: string, waits: (deliveryId: string) => boolean): string[] {
    const threads = new Set<string>();
    for (const [deliveryId, stop] of this.#stoppedTaskDeliveries) {
      if (stop.agentId !== agentId) continue;
      this.#stoppedTaskDeliveries.delete(deliveryId);
      if (waits(deliveryId)) threads.add(stop.threadId);
    }
    return [...threads];
  }

  markAgentStop(turnId: string, stop: AgentStop): void {
    this.#openBotStops.set(turnId, stop);
  }

  isStoppedByAgent(turnId: string): boolean {
    return typeof this.#openBotStops.get(turnId) === "object";
  }

  forgetOpenBotStop(turnId: string): void {
    this.#openBotStops.delete(turnId);
  }

  hasRunningTurns(): boolean {
    return this.#runningTurns.size > 0;
  }

  silentTurns(): SilentTurnCandidate[] {
    const candidates: SilentTurnCandidate[] = [];
    for (const [turnId, running] of this.#runningTurns) {
      const { agentId, threadId } = running;
      if (running.openRetry || running.openMcpTools.size > 0 || this.#silentRetries.has(turnId)) continue;
      const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
      const channelId = this.#conversation.channelForThread(publicThreadId);
      if (channelId === null && publicThreadId !== this.#store.get(agentId)?.threadId) continue;
      if (this.#attention.hasAttentionForTurn(threadId, turnId) || this.#subagentsWork(agentId, turnId)) continue;
      const silence = running.client.turnSilence?.(threadId, turnId);
      if (!silence) continue;
      candidates.push({
        agentId,
        turnId,
        channelId,
        service: silence.service ?? agentProviderName(running.client.provider),
        since: Math.max(silence.since, running.lastEventAt),
        noticeAfterMs: silence.noticeAfterMs,
        retry:
          !this.#conversation.isRoutineSession(threadId) &&
          !this.#hooks.turnStopped(agentId, this.#taskForThread(agentId, threadId), turnId) &&
          this.#mayRunSilentTurnAgain(agentId, turnId, running),
      });
    }
    return candidates;
  }

  silentRetryAsked(turnId: string): boolean {
    return this.#silentRetries.has(turnId);
  }

  markSilentRetry(turnId: string): void {
    keepBounded(this.#silentRetries, turnId, "stopping");
  }

  forgetSilentRetry(turnId: string): void {
    if (this.#silentRetries.get(turnId) === "stopping") this.#silentRetries.delete(turnId);
  }

  #mayRunSilentTurnAgain(agentId: string, turnId: string, running: RunningTurn): boolean {
    if (running.acted || running.unprompted) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    return deliveries.length > 0 && deliveries.every(({ channelId }) => channelId === undefined);
  }

  #replaysStalledTurn(agentId: string, turnId: string): boolean {
    const running = this.#runningTurns.get(turnId);
    return (
      running !== undefined &&
      !running.produced &&
      this.#conversation.channelForThread(this.#conversation.publicThreadId(agentId, running.threadId)) === null &&
      this.#mayRunSilentTurnAgain(agentId, turnId, running)
    );
  }

  skipWelcomeReply(turnId: string): void {
    if (!this.#endedTurns.has(turnId) && !this.#completingTurns.has(turnId)) this.#skippedWelcomes.add(turnId);
  }

  keepWelcomeReply(turnId: string): void {
    this.#skippedWelcomes.delete(turnId);
  }

  #dropSkippedWelcomeReply(messages: ConversationMessage[], turnId: string): string[] {
    if (!this.#skippedWelcomes.has(turnId)) return [];
    const removed: string[] = [];
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index];
      if (!message) continue;
      const ownNotice = message.author === "system" && message.id.startsWith(`${turnId}:`);
      const ownReply =
        message.author === "assistant" &&
        (message.turnId === turnId ||
          this.#itemTurns.get(message.id) === turnId ||
          message.id.startsWith(`${turnId}:`));
      if (!ownNotice && !ownReply) continue;
      messages.splice(index, 1);
      removed.push(message.id);
    }
    return removed;
  }

  gaveUpRetries(turnId: string): number | undefined {
    return this.#gaveUpRetries.get(turnId);
  }

  offersSignInRetry(turnId: string): boolean {
    return this.#signInRetries.has(turnId);
  }

  #noteSignInFailure(agentId: string, turnId: string): void {
    const running = this.#runningTurns.get(turnId);
    if (
      !running ||
      this.#hooks.signInMissing(agentId, turnId) ||
      !this.#mayRunSilentTurnAgain(agentId, turnId, running)
    )
      return;
    keepNewest(this.#signInRetries, turnId);
  }

  stopNote(threadId: string): StopNote | undefined {
    const movedFrom = this.#movedWorkThread(threadId) ?? "";
    return this.#stopNotes.get(threadId) ?? this.#movedWorkNotes.get(movedFrom) ?? this.#restartStops.note(movedFrom);
  }

  runnerAccountOf(turnId: string): RunAccount | undefined {
    return this.#runnerAccounts.get(turnId);
  }

  unfinishedWorkAtQuit(): UnfinishedChatWork[] {
    const reported = this.#providers.runningClients().flatMap((client) =>
      (client.unfinishedWorkThreads?.() ?? []).flatMap((threadId) => {
        const agentId = this.#conversation.agentForThread(threadId);
        return agentId ? [[threadId, { agentId, client }] as const] : [];
      }),
    );
    return [...new Map([...this.#waitingThreads, ...reported])].flatMap(([threadId, { agentId, client }]) => {
      const chatId = this.#movedWorkThread(threadId);
      const taskId = this.#taskForThread(agentId, threadId);
      if (chatId === null || (taskId !== null && this.#hooks.taskReportsLostWork(taskId))) return [];
      const notes = client.unfinishedBackgroundWork
        ? client.unfinishedBackgroundWork(threadId, "openBotRestarted").map(({ note }) => note)
        : [RESTART_STOPPED_WORK_NOTE];
      return notes.length > 0 ? [{ agentId, threadId: chatId, text: notes.join("\n") }] : [];
    });
  }

  forgetMovedWork(threadId: string): void {
    this.#movedWorkNotes.delete(threadId);
    this.#restartStops.forget(threadId);
  }

  #movedWorkThread(threadId: string): string | null {
    const agentId = this.#conversation.agentForThread(threadId);
    if (!agentId || this.#conversation.isRoutineSession(threadId)) return null;
    return this.#conversation.publicThreadId(agentId, threadId);
  }

  runsAgainAfterEmptyAnswer(deliveryId: string): boolean {
    return this.#emptyAnswerRetries.has(deliveryId);
  }

  clearStopNote(threadId: string, sent: StopNote | undefined, turnId?: string): void {
    if (sent === undefined) return;
    if (this.#stopNotes.get(threadId) === sent) this.#stopNotes.delete(threadId);
    const movedFrom = this.#movedWorkThread(threadId);
    if (movedFrom && this.#movedWorkNotes.get(movedFrom) === sent) this.#movedWorkNotes.delete(movedFrom);
    if (movedFrom && turnId) this.#restartStops.sent(movedFrom, sent, turnId);
  }

  #leftForRestartRecovery(
    agentId: string,
    threadId: string,
    turnId: string,
    reported: string,
    quietStop: boolean,
  ): boolean {
    return (
      reported === "interrupted" &&
      !quietStop &&
      !this.#openBotStops.has(turnId) &&
      this.#hooks.isStopping() &&
      !this.#hooks.turnStopped(agentId, this.#taskForThread(agentId, threadId), turnId)
    );
  }

  #keepStopNote(agentId: string, threadId: string, turnId: string, status: string): TurnEndReason | null {
    const stop = this.#openBotStops.get(turnId);
    const taskId = this.#taskForThread(agentId, threadId);
    const byUser = this.#hooks.turnStopped(agentId, taskId, turnId);
    const endReason =
      byUser && status === "interrupted" && this.#hooks.endedByPerson(agentId, taskId, turnId) ? "user_stop" : null;
    if (byUser) this.#stopNotes.delete(threadId);
    if (this.#conversation.isRoutineSession(threadId)) return endReason;
    const stopText =
      !byUser && stop !== undefined && (status !== "completed" || stop === "quiet" || stop === "waiting")
        ? [openBotStopNote(stop)]
        : [];
    const unknown =
      status === "completed"
        ? []
        : this.#hooks
            .stoppedMedia(this.#conversation.publicThreadId(agentId, threadId), turnId)
            .filter(({ agentKnows }) => !agentKnows);
    const media = unknown.length > 0 ? { turnId, text: stoppedMediaNote(totalCredits(unknown)) } : undefined;
    const texts = [...stopText, ...(media ? [media.text] : [])];
    if (texts.length > 0)
      this.#stopNotes.set(threadId, {
        agentId,
        text: texts.join("\n"),
        ...(media ? { media } : {}),
      });
    return endReason;
  }

  stoppedMediaNotMade({ agentId, threadId, turnId, others, creditsUsed, reason }: StoppedMediaNotMade): void {
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    const line = snapshot.messages.find((message) => message.id === `${turnId}:stopped`);
    const unknown = others.filter(({ agentKnows }) => !agentKnows);
    const mediaText = stoppedMediaNote(unknown.length > 0 ? totalCredits(unknown) : null, {
      userTold: line !== undefined,
    });
    for (const [noteThreadId, note] of this.#stopNotes)
      if (note.media?.turnId === turnId)
        this.#stopNotes.set(noteThreadId, {
          ...note,
          text: note.text.replace(note.media.text, mediaText),
          media: { turnId, text: mediaText },
        });
    if (!line) return;
    putLine(snapshot.messages, { ...line, text: missingMediaText(others, creditsUsed, reason) });
    this.#conversation.emitConversation(snapshot, "turn.stopped-media-not-made", { turnId });
  }

  deliveriesStarting(deliveryIds: readonly string[], start: DeliveryStart): void {
    for (const id of deliveryIds) {
      keepBounded(this.#deliveryStarts, id, start);
      this.#stoppedTaskDeliveries.delete(id);
    }
  }

  isGreetingTurn(turnId: string): boolean {
    return this.#greetingTurns.get(turnId) === true;
  }

  #noteGreetingTurn(turnId: string, deliveryIds: readonly string[]): void {
    if (deliveryIds.length === 0) return;
    if (deliveryIds.every((id) => this.#mailbox.isWelcomeDelivery(id))) keepBounded(this.#greetingTurns, turnId, true);
    else this.#greetingTurns.delete(turnId);
  }

  takeTurnTiming(turnId: string): TurnTiming | null {
    const timing = this.#turnTimings.get(turnId) ?? null;
    this.#turnTimings.delete(turnId);
    return timing;
  }

  #keepTurnTiming(
    turnId: string,
    running: Pick<RunningTurn, "threadId" | "startedAt" | "sentAt" | "start" | "firstOutputAt" | "compacted">,
  ): void {
    const { start } = running;
    const context = this.#compaction.contextUsage(running.threadId);
    keepBounded(this.#turnTimings, turnId, {
      contextTokens: context?.contextTokens ?? null,
      contextWindowTokens: context?.contextWindowTokens ?? null,
      compacted: running.compacted,
      queueWaitMs: start === null || running.sentAt === null ? null : Math.max(0, start.pickedAt - running.sentAt),
      startMs: start === null ? null : Math.max(0, running.startedAt - start.pickedAt),
      providerStartMs: start?.providerStartMs ?? null,
      session: start?.session ?? null,
      firstOutputMs: running.firstOutputAt === null ? null : running.firstOutputAt - running.startedAt,
    });
  }

  showWaitLine(agentId: string, threadId: string, turnId: string, callId: string, text: string): void {
    this.#runningTurns.get(turnId)?.waitLines.set(callId, text);
    this.#repeatWaitLine(agentId, threadId, turnId);
  }

  endWaitLine(turnId: string, callId: string): void {
    this.#runningTurns.get(turnId)?.waitLines.delete(callId);
  }

  turnStartedAt(turnId: string): number | null {
    return this.#runningTurns.get(turnId)?.startedAt ?? null;
  }

  newestToolSteps(turnId: string, limit: number): readonly ConversationTraceStep[] {
    const redact = (text: string) => redactText(this.#hooks.redactMcp(text));
    return this.#traces.newestToolSteps(turnId, limit).map((step) => ({
      ...step,
      ...(step.text === undefined ? {} : { text: redact(step.text) }),
      ...(step.command === undefined ? {} : { command: redact(step.command) }),
      ...(step.error === undefined ? {} : { error: redact(step.error) }),
    }));
  }

  runningTurnSteps(): RunningTurnStepsEvent[] {
    return [...this.#runningTurns].flatMap(([turnId, { agentId, threadId }]) => {
      const steps = this.newestToolSteps(turnId, RUNNING_TURN_STEP_LIMIT).flatMap(({ id, text, startedAt, error }) =>
        text?.trim()
          ? [
              {
                callId: id,
                detail: text.slice(0, INPUT_LIMITS.agentTaskProgress),
                startedAt,
                ...(error ? { error: error.slice(0, CONVERSATION_TRACE_TEXT_LIMIT) } : {}),
              },
            ]
          : [],
      );
      return steps.length > 0
        ? [
            {
              type: "running-turn-steps" as const,
              agentId,
              threadId: this.#conversation.publicThreadId(agentId, threadId),
              turnId,
              steps,
            },
          ]
        : [];
    });
  }

  turnSession(turnId: string): string | undefined {
    return this.#runningTurns.get(turnId)?.threadId;
  }

  runsTurnsOf(client: AgentClient): boolean {
    return [...this.#runningTurns.values()].some((turn) => turn.client === client);
  }

  turnClient(turnId: string): AgentClient | undefined {
    return this.#runningTurns.get(turnId)?.client;
  }

  turnForMcpTool(agentId: string, tool: string, origin: McpCallOrigin): McpToolTurn | null {
    const turns = [...this.#runningTurns].filter(([, running]) => running.agentId === agentId);
    const exact = turns.filter(
      ([, running]) =>
        running.threadId === origin.threadId ||
        (origin.itemId !== null && running.openMcpTools.has(shortMessageId(origin.itemId))),
    );
    const calling = turns.filter(([, running]) => [...running.openMcpTools.values()].includes(tool));
    const candidates = [exact, calling, turns].find((group) => group.length > 0) ?? [];
    const [match] = candidates;
    if (!match || candidates.length > 1) return null;
    const [turnId, running] = match;
    return { provider: running.client.provider, threadId: running.threadId, turnId };
  }

  mcpToolCallLimitMs(agentId: string): number | null {
    const limits = [...this.#runningTurns.values()].flatMap(({ agentId: owner, client, threadId }) => {
      const limit = owner === agentId ? client.mcpToolCallLimitMs?.(threadId) : undefined;
      return limit === undefined ? [] : [limit];
    });
    return limits.length === 0 ? null : Math.min(...limits);
  }

  startedTask(turnId: string): void {
    if (this.#runningTurns.has(turnId)) this.#taskStartTurns.add(turnId);
  }

  earliestRunningTurnStartedAt(): number | null {
    let earliest: number | null = null;
    for (const turn of this.#runningTurns.values()) earliest = Math.min(earliest ?? turn.startedAt, turn.startedAt);
    return earliest;
  }

  runningTurnStarts(): Map<string, number> {
    const starts = new Map<string, number>();
    for (const { agentId, startedAt } of this.#runningTurns.values())
      starts.set(agentId, Math.min(starts.get(agentId) ?? startedAt, startedAt));
    return starts;
  }

  lastEventAt(agentId: string): number | null {
    return this.#lastEventAt.get(agentId) ?? null;
  }

  trackItem(itemId: string, turnId: string): void {
    if (this.#endedTurns.has(turnId) && !this.#completingTurns.has(turnId)) return;
    this.#itemTurns.set(itemId, turnId);
  }

  continuesAfterProviderExit(agentId: string, turnId: string, deliveryIds: readonly string[]): boolean {
    const contexts = deliveryIds.flatMap((id) => this.#mailbox.getDelivery(id) ?? []);
    return (
      contexts.length === deliveryIds.length &&
      this.#planContinues(agentId, null, turnId, contexts, undefined) === "allowed"
    );
  }

  markFailedTurn(agentId: string, turnId: string): void {
    this.#failedTurns.set(agentId, turnId);
    this.#hooks.emitRuntimeSnapshot();
  }

  acknowledgeFailedTurn(agentId: string, turnId: string): void {
    if (this.#failedTurns.get(agentId) !== turnId) return;
    this.#failedTurns.delete(agentId);
    this.#hooks.emitRuntimeSnapshot();
  }

  movedOffLimitedModel(agentId: string, left: UsageLimitKey, current: UsageLimitKey): void {
    const failure = this.#limitFailures.get(agentId);
    if (
      !failure ||
      (failure.provider === current.provider &&
        failure.model === current.model &&
        (failure.accountId === current.accountId || left.accountId === current.accountId))
    )
      return;
    this.#limitFailures.delete(agentId);
    this.acknowledgeFailedTurn(agentId, failure.turnId);
  }

  #limitFailureOf(
    agentId: string,
    turnId: string,
    model: string | null,
    run: RunAccount | undefined,
    startedOn: UsageLimitKey | null | undefined,
    followed: { from: string; to: string } | undefined,
  ): LimitFailure | null {
    const agent = this.#store.get(agentId);
    if (!agent) return null;
    const { provider, accountId } = run ?? startedOn ?? runAccountOf(agent);
    const startedModel = model ?? startedOn?.model ?? agent.model;
    const ranOn = followed?.from === startedModel ? followed.to : startedModel;
    return { turnId, provider, accountId, startedModel, model: ranOn };
  }

  #runsOn(agentId: string, limit: LimitFailure): boolean {
    const agent = this.#store.get(agentId);
    return (
      agent !== undefined &&
      runAccountOf(agent).provider === limit.provider &&
      (agent.model === limit.model || agent.model === limit.startedModel)
    );
  }

  readonly requeueFailedTurn = Effect.fn("TurnLifecycle.requeueFailedTurn")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string | null,
    turnId: string,
  ) {
    const deliveries = this.#mailbox.failedDeliveriesOfTurn(agentId, turnId);
    if (deliveries.length === 0) return false;
    for (const { delivery } of deliveries) yield* this.#mailbox.requeueFailed(delivery.id).pipe(toTurnOperationFailed);
    this.#gaveUpRetries.delete(turnId);
    this.#signInRetries.delete(turnId);
    this.acknowledgeFailedTurn(agentId, turnId);
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    for (const { delivery } of deliveries) this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.id);
    this.#conversation.emitConversation(snapshot);
    this.#mailboxSync.emitQueue(agentId);
    this.#hooks.scheduleDrain(agentId);
    return true;
  });

  readonly dispose = Effect.fn("TurnLifecycle.dispose")(function* (this: TurnLifecycle) {
    yield* Scope.close(this.#scope, Exit.void);
    this.#scope = Scope.makeUnsafe();
    this.fileHistory.clear();
    this.soundFiles.clear();
    this.#failedTurns.clear();
    this.#limitFailures.clear();
    this.#followedModels.clear();
    this.#turnAssociations.clear();
    this.#turnErrors.clear();
    this.#shownTurnErrors.clear();
    this.#turnCauses.clear();
    this.#freshSessionTurns.clear();
    this.#refusedRequestTurns.clear();
    this.#contextFullTurns.clear();
    this.#compactionRefusedTurns.clear();
    this.#turnRetries.clear();
    this.#retriedAnswers.clear();
    this.#failedAttempts.clear();
    this.#unfinishedTexts.clear();
    this.#lastTurnItems.clear();
    this.#capacityNotices.clear();
    this.#retryNotices.clear();
    this.#limitedTurns.clear();
    this.#sideThreadSpendResets.clear();
    this.#backupWaitTurns.clear();
    this.#heldTurnTexts.clear();
    this.#creditsRefusedTurns.clear();
    this.#unreadReports.clear();
    this.#selfStartedOrigins.clear();
    this.#lastResults.clear();
    this.#interimReplies.clear();
    this.#quietTurns.clear();
    this.#followUpTurns.clear();
    this.#failoverTurns.clear();
    this.#failoverRetries.clear();
    this.#offlineRuns.clear();
    this.#offlineWaits.clear();
    this.#emptyAnswerRetries.clear();
    this.#askedAgain.clear();
    this.#runningTurns.clear();
    this.#noUpdateTurns.clear();
    this.#answeredBeforeNoUpdate.clear();
    this.#turnOutcomes.clear();
    this.#reportChecks.clear();
    this.#turnPlanMarks.clear();
    this.#heldQuietAnswers.clear();
    this.#taskStartTurns.clear();
    this.#quietChannelTurns.clear();
    this.#quietEmptyAnswers.clear();
    this.#unansweredChannelTurns.clear();
    this.#heldNoAnswerNotices.clear();
    this.#unshownTraces.clear();
    this.#searchTurns.clear();
    this.#shownMessages.clear();
    this.#takeoverTurns.clear();
    for (const timer of this.#quietEndTimers.values()) clearTimeout(timer);
    this.#quietEndTimers.clear();
    this.#quietStops.clear();
    this.#providerExitTurns.clear();
    this.#skippedWelcomes.clear();
    this.#openBotStops.clear();
    this.#silentRetries.clear();
    this.#stopNotes.clear();
    this.#movedWorkNotes.clear();
    this.stoppedPrograms.clear();
    this.#quietRepeats.clear();
    this.#quietRepeatCounts.clear();
    this.#reportedFailures.clear();
    this.#questionedFailures.clear();
    this.#endedTurns.clear();
    this.#channelResultNotes.clear();
    this.#refusedRetries.clear();
    this.#safetyBlockedTurns.clear();
    this.#sessionFailures.clear();
    this.#imageLimitedChats.clear();
    this.#loopRestartChats.clear();
    this.#loopRestartTurns.clear();
    this.#lastEventAt.clear();
    this.#codexChildren.clear();
    this.#codexOwners.clear();
    this.#codexChildUsage.clear();
    this.#unlinkedCodexChildUsage.clear();
    this.#codexChildTurns.clear();
    this.#waitingThreads.clear();
    this.#itemTurns.clear();
    this.#traces.clear();
    this.#replyMask.clear();
    this.#noUpdateSteps.clear();
    this.#observedCompactions.clear();
    this.#compactionFailures.clear();
    for (const timer of this.#compactionDeadlines.values()) clearTimeout(timer);
    this.#compactionDeadlines.clear();
  }).bind(this);

  readonly interruptTurnsOf = Effect.fn("TurnLifecycle.interruptTurnsOf")(function* (
    this: TurnLifecycle,
    client: AgentClient,
    options: { keepRecoverable?: boolean; lowMemoryStop?: string | null } = {},
  ) {
    const endedChildren: string[] = [];
    for (const [childId, owner] of this.#codexOwners) if (owner.client === client) this.#codexOwners.delete(childId);
    for (const [threadId, live] of this.#codexChildTurns)
      if (live.client === client) {
        this.#codexChildTurns.delete(threadId);
        endedChildren.push(threadId);
      }
    const lostThreads = [...this.#waitingThreads].filter(([, work]) => work.client === client);
    for (const [threadId, work] of lostThreads) this.#loseBackgroundWork(threadId, work.agentId, client);
    if (lostThreads.length > 0) this.#hooks.emitRuntimeSnapshot();
    for (const [turnId, turn] of this.#runningTurns) {
      if (turn.client !== client) continue;
      this.#hooks.stopDelegatedSubagents?.(turnId);
      this.#runningTurns.delete(turnId);
      this.#turnRetries.delete(turnId);
      this.#forgetRetries(turnId);
      this.#lastTurnItems.delete(turnId);
      this.#capacityNotices.delete(turnId);
      this.#retryNotices.delete(turnId);
      const compactionFailure = this.#compactionFailures.get(turnId);
      this.#compactionFailures.delete(turnId);
      const quietStop = this.#endsAsCompleted(turnId) && !this.#turnErrors.has(turnId);
      this.#clearQuietEnd(turnId);
      if (
        options.keepRecoverable &&
        !this.#conversation.isRoutineSession(turn.threadId) &&
        this.#mailbox
          .findDeliveriesByTurn(turn.agentId, turnId)
          .some(({ delivery }) => delivery.status === "starting" || delivery.status === "running")
      ) {
        this.#traces.drop(turnId);
        this.#memories.dropReferences(turnId);
        this.#showFinishedReplies(this.#replyMask.finishTurn(turnId));
        this.#noUpdateSteps.delete(turnId);
        this.#heldQuietAnswers.delete(turnId);
        this.#instructions.dropTurn(turn.agentId, turnId);
        this.#browser.endControl(this.#conversation.publicThreadId(turn.agentId, turn.threadId), turnId);
        const failover = this.#failoverTurns.get(turnId);
        this.#failoverTurns.delete(turnId);
        if (failover) this.#showFailoverError(turn.agentId, turn.threadId, failover);
        else if (compactionFailure) this.#showFailoverError(turn.agentId, turn.threadId, compactionFailure);
        this.#showKeptSafetyBlock(turn.agentId, turn.threadId, turnId);
        this.#tellSkippedWhenIdle(turn.agentId, turn.threadId);
        continue;
      }
      this.#attention.clearForTurn(turn.threadId, turnId, false);
      if (this.#observedCompactions.get(turn.threadId) === turnId) {
        this.#observedCompactions.delete(turn.threadId);
        this.#clearCompactionDeadline(turn.threadId);
      }
      this.#compaction.abandonCompaction(turn.threadId);
      this.#keepTurnTiming(turnId, turn);
      if (options.keepRecoverable && !quietStop) this.#providerExitTurns.set(turnId, options.lowMemoryStop ?? null);
      yield* this.#completeTurn(
        turn.agentId,
        turn.threadId,
        turnId,
        quietStop ? "completed" : "interrupted",
        turn,
        [],
      ).pipe(
        Effect.catchCause((cause) =>
          reportOriginalFailure(cause, (failure) =>
            this.#hooks.emitError("turn_completion_failed", failure, turn.agentId),
          ),
        ),
      );
    }
    for (const threadId of endedChildren) this.#endCodexChild(threadId, "interrupted");
  }).bind(this);

  hasEnded(turnId: string): boolean {
    return this.#endedTurns.has(turnId);
  }

  forgetEnded(turnId: string): void {
    this.#endedTurns.delete(turnId);
  }

  isCompleting(turnId: string): boolean {
    return this.#completingTurns.has(turnId);
  }

  #routineRunStopped(deliveries: readonly DeliveryContext[]): boolean {
    return deliveries.some(({ delivery }) => delivery.sender.kind === "routine" && !this.#openRoutineRun(delivery.id));
  }

  #openRoutineRun(deliveryId: string): boolean {
    return this.#hooks.startedRoutineRun(deliveryId) && !this.#hooks.routineRunCancelled(deliveryId);
  }

  #closeRoutineSession(externalThreadId: string, archive: boolean): Effect.Effect<void> {
    const routine = this.#conversation.isRoutineSession(externalThreadId);
    return this.#hooks.closeRoutineSession(externalThreadId, archive).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (routine) this.forgetBackgroundWork(externalThreadId);
        }),
      ),
    );
  }

  forgetBackgroundWork(externalThreadId: string): void {
    const work = this.#waitingThreads.get(externalThreadId);
    if (!work) return;
    this.#waitingThreads.delete(externalThreadId);
    this.#tellSkippedWhenIdle(work.agentId, externalThreadId);
    this.#hooks.emitRuntimeSnapshot();
  }

  forgetDeletedThreadWork(externalThreadId: string): void {
    let untracked = false;
    for (const [turnId, threadId] of this.#subagentThreads) {
      if (threadId !== externalThreadId) continue;
      for (const [agentId, turns] of this.#subagentTurns)
        if (turns.has(turnId)) untracked = this.#trackSubagents(agentId, turnId, undefined) || untracked;
    }
    if (untracked) this.#hooks.emitRuntimeSnapshot();
    this.forgetBackgroundWork(externalThreadId);
  }

  endThreadWork(externalThreadId: string): void {
    const agentId = this.#conversation.agentForThread(externalThreadId);
    if (agentId) this.#stopThreadSubagents(agentId, externalThreadId);
    this.forgetBackgroundWork(externalThreadId);
  }

  #stopThreadSubagents(agentId: string, externalThreadId: string): void {
    const now = new Date().toISOString();
    for (const turnId of [...(this.#subagentTurns.get(agentId) ?? [])]) {
      if (this.#subagentThreads.get(turnId) !== externalThreadId) continue;
      const id = `${turnId}:subagents`;
      const snapshot = this.#conversation.ensureSnapshot(agentId, externalThreadId);
      const message =
        snapshot.messages.find((candidate) => candidate.id === id) ??
        this.#store.database.readConversationMessages(agentId, snapshot.threadId, [id])[0];
      const subagents = structuredClone(message?.subagents);
      stopRunningSubagents(this.#hiddenRunning(turnId), now, { background: true });
      if (subagents && stopRunningSubagents(subagents, now, { background: true }))
        this.#applySubagents(agentId, externalThreadId, turnId, subagents);
      else if (this.#trackSubagents(agentId, turnId, subagents)) this.#hooks.emitRuntimeSnapshot();
    }
  }

  #briefedThread(agentId: string, taskId: string | null, deliveries: readonly DeliveryContext[]): boolean {
    return (
      taskId !== null &&
      deliveries.length > 0 &&
      deliveries.every(({ delivery }) => delivery.sender.kind === "agent" && delivery.sender.agentId === agentId) &&
      (this.#hooks.startedThread(agentId, taskId) ||
        deliveries.every(({ delivery }) => this.#mailbox.isTaskFollowUp(delivery.messageId)))
    );
  }

  #servesTeammateThread(agentId: string, taskId: string | null): boolean {
    return taskId !== null && this.#mailbox.teammateStarter(agentId, taskId) !== null;
  }

  #taskForThread(agentId: string, externalThreadId: string): string | null {
    const threadId = this.#conversation.publicThreadId(agentId, externalThreadId);
    return this.#conversation.isTaskThread(threadId) ? this.#hooks.taskForThread(threadId) : null;
  }

  #teammateWorksInBackground(agentId: string, taskId: string | null): boolean {
    return [...this.#waitingThreads].some(([threadId, work]) => {
      const last = this.#lastResults.get(
        `${work.agentId}\u0000${this.#conversation.publicThreadId(work.agentId, threadId)}`,
      );
      return (
        last?.interim === true &&
        last.requests.some(
          ({ delivery, senderTaskId }) =>
            delivery.sender.kind === "agent" &&
            delivery.sender.agentId === agentId &&
            (senderTaskId ?? null) === taskId,
        )
      );
    });
  }

  #loseBackgroundWork(threadId: string, agentId: string, client: AgentClient, waker: AgentClient | null = null): void {
    this.#waitingThreads.delete(threadId);
    const taskId = this.#taskForThread(agentId, threadId);
    this.#tellSkippedWhenIdle(agentId, threadId, taskId === null && waker?.wakeAfterLostWork ? waker : null);
    if (taskId !== null || !waker?.wakeAfterLostWork) client.skipLostWorkWake?.(threadId);
    if (taskId !== null && this.#hooks.taskOpen(taskId)) {
      if (this.#hooks.taskReportsLostWork(taskId)) client.forgetBackgroundStop?.(threadId);
      this.#hooks.taskBackgroundLost(taskId);
    } else if (taskId === null && waker?.wakeAfterLostWork)
      Effect.runFork(
        waker.wakeAfterLostWork(threadId).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() =>
              logger.warn("The agent got no turn after its provider process stopped its background work.", {
                provider: waker.provider,
                error: Cause.squash(cause),
              }),
            ),
          ),
          Effect.ensuring(Effect.sync(() => this.#hooks.scheduleDrain(agentId))),
          Effect.forkIn(this.#scope, { startImmediately: true }),
        ),
      );
  }

  #taskRunsInProvider(agentId: string, taskId: string): boolean {
    if (!this.#hooks.taskOpen(taskId)) return false;
    if (this.#hooks.taskReporting(taskId)) return true;
    const threadIds = [
      ...[...this.#waitingThreads].flatMap(([threadId, work]) => (work.agentId === agentId ? [threadId] : [])),
      ...[...this.#runningTurns.values()].flatMap((turn) => (turn.agentId === agentId ? [turn.threadId] : [])),
    ];
    return threadIds.some((threadId) => this.#taskForThread(agentId, threadId) === taskId);
  }

  #laneForThread(agentId: string, externalThreadId: string): string | null {
    const taskId = this.#taskForThread(agentId, externalThreadId);
    if (taskId !== null) return taskId;
    const threadId = this.#conversation.publicThreadId(agentId, externalThreadId);
    const channelId = this.#conversation.channelForThread(threadId);
    if (channelId !== null) return channelLane(channelId);
    return this.#hooks.inMessagingLane(agentId, threadId) ? MESSAGING_LANE : null;
  }

  #continuesAlone(agentId: string): boolean {
    const agent = this.#store.get(agentId);
    return !agent || agentAutoContinueEnabled(agent);
  }

  #planContinues(
    agentId: string,
    taskId: string | null,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    answer: string | undefined,
    checksOwnWait = false,
  ): FinishCheckMode {
    if (deliveries.length === 0) return "no";
    if (deliveries.every(({ delivery }) => this.#mailbox.isReminderDelivery(delivery.id))) return "no";
    if (deliveries.every(({ workflowRunReport }) => workflowRunReport !== undefined)) return "no";
    if (
      !deliveries.every(
        ({ delivery, channelId }) =>
          channelId === undefined &&
          (delivery.sender.kind === "user" ||
            (delivery.sender.kind === "agent" &&
              (delivery.sender.agentId === agentId || this.#mailbox.answersRequestOf(agentId, delivery.messageId)))),
      )
    )
      return "no";
    if (this.#mayContinue(agentId, taskId, turnId, deliveries)) return waitsForUser(answer) ? "only" : "allowed";
    return checksOwnWait && this.#mayContinue(agentId, taskId, turnId, deliveries, true) ? "only" : "no";
  }

  #onlyWelcomed(
    snapshot: ConversationSnapshot,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    trace: ConversationTurnTrace | null,
  ): boolean {
    return (
      deliveries.length > 0 &&
      deliveries.every(({ delivery }) => this.#mailbox.isWelcomeDelivery(delivery.id)) &&
      !trace?.steps.some((step) => step.kind === "tool") &&
      !snapshot.messages.some((message) => message.turnId === turnId && isWelcomeAnswer(message))
    );
  }

  #userRequestOfReplies(
    agentId: string,
    deliveries: readonly DeliveryContext[],
    briefs?: ReportBriefs,
  ): DeliveryContext | null {
    const origins = deliveries.map(({ delivery, senderTaskId }) => {
      if (delivery.sender.kind !== "agent") return null;
      const own = delivery.sender.agentId === agentId;
      const request = own ? null : this.#mailbox.userRequestOfReply(agentId, delivery.messageId);
      if (request || !briefs || (own && senderTaskId === undefined)) return request;
      return this.#mailbox.userRequestThroughReport(agentId, delivery.messageId, briefs);
    });
    const first = origins[0] ?? null;
    return first !== null && origins.every((origin) => origin?.delivery.id === first.delivery.id) ? first : null;
  }

  #keepTeammateWorkRead(
    agentId: string,
    turnId: string,
    resultTurnIds: readonly string[],
    thread: { taskId: string; threadId: string } | null,
  ): void {
    const requestTurnId = resultTurnIds[0] ?? turnId;
    try {
      const worksForTeammate = this.#mailbox.turnWorksForTeammate(
        agentId,
        requestTurnId,
        turnId,
        this.#hooks.reportBriefs(agentId),
        (id) => this.#store.has(id),
      );
      if (!worksForTeammate) return;
      const turnIds = [...this.#mailbox.attemptTurnIds(agentId, requestTurnId), ...resultTurnIds, turnId];
      const waitingSince = this.#mailbox.oldestWaitingMessageAt(agentId, turnIds, thread?.taskId);
      if (thread) this.#hooks.keepThreadTurnsRead(agentId, thread.threadId, turnIds, waitingSince);
      else this.#hooks.keepTurnsRead(agentId, turnIds, waitingSince);
    } catch (error) {
      logger.warn("The read mark of a teammate's turn did not move.", { agentId, turnId, error });
    }
  }

  #answersUser(agentId: string, outcome: string, deliveries: readonly DeliveryContext[]): boolean {
    return (
      outcome === "completed" &&
      deliveries[0]?.delivery.sender.kind === "agent" &&
      !this.#mailbox.awaitsTeammate(agentId, null, null) &&
      this.#userRequestOfReplies(agentId, deliveries) !== null
    );
  }

  #mayContinue(
    agentId: string,
    taskId: string | null,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    checksOwnWait = false,
  ): boolean {
    return (
      this.#mayContinueNow(agentId, taskId, turnId, deliveries, checksOwnWait) &&
      this.#mailbox.laneQueuedIds(agentId, taskId).length === 0
    );
  }

  #mayContinueRoutineRun(
    agentId: string,
    taskId: string | null,
    turnId: string,
    deliveries: readonly DeliveryContext[],
  ): boolean {
    return (
      this.#hooks.checkFinish !== undefined &&
      this.#hooks.skipsFinishCheck?.(agentId, taskId) !== true &&
      routineRunTurn(deliveries) &&
      deliveries.every(({ delivery }) => this.#openRoutineRun(delivery.id)) &&
      !this.#otherRequestWorkOpen(agentId, taskId) &&
      this.#mayContinue(agentId, taskId, turnId, deliveries)
    );
  }

  #mayContinueNow(
    agentId: string,
    taskId: string | null,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    checksOwnWait = false,
  ): boolean {
    const deliveryIds = deliveries.map(({ delivery }) => delivery.id);
    return (
      !this.#hooks.turnStopped(agentId, taskId, turnId) &&
      !this.#routineRunStopped(deliveries) &&
      (!this.#hooks.hasOpenWait(agentId, deliveryIds) ||
        (checksOwnWait && this.#checksOwnWait(agentId, taskId, deliveryIds))) &&
      !this.#attention.hasAttentionFor(agentId, taskId)
    );
  }

  #checksOwnWait(agentId: string, taskId: string | null, deliveryIds: readonly string[]): boolean {
    return this.#hooks.openedWait(agentId, deliveryIds) && this.#hooks.openWaitsInChat(agentId, taskId).length > 0;
  }

  #acknowledgedRequest(
    agentId: string,
    turnId: string,
    snapshot: ConversationSnapshot,
    deliveries: readonly DeliveryContext[],
    toolSteps: readonly ConversationTraceStep[],
    answer: ConversationMessage | undefined,
  ): (AcknowledgedRequest & { deliveryId: string }) | null {
    const [context] = deliveries;
    if (!context || deliveries.length !== 1 || context.channelId !== undefined || context.planContinuation) return null;
    const { sender, id: deliveryId, messageId } = context.delivery;
    if (sender.kind !== "agent" || !teammateRequest(context.delivery, this.#followsUpOwnAnswer)) return null;
    if (asksOnlyForAnswer(context.delivery.text)) return null;
    const requesterId = sender.agentId;
    const requester = this.#store.get(requesterId);
    const onlyToRequester = (recipientIds: readonly string[] | undefined) =>
      recipientIds?.every((id) => id === requesterId) === true;
    const sent = this.#mailbox.sentFromTurn(agentId, turnId);
    if (
      !requester ||
      !this.#mailbox.expectsReply(messageId) ||
      this.#mailbox.heldByTask(agentId, messageId) ||
      this.#mailbox.isTeammateQuestion(deliveryId) ||
      this.#mailbox.steeredIntoOtherWork(deliveryId) ||
      this.#conversation.isExecutionThread(snapshot.threadId) ||
      (snapshot.threadId !== null && this.#hooks.inMessagingLane(agentId, snapshot.threadId)) ||
      !toolSteps.every((step) => onlyToRequester(step.recipientAgentIds)) ||
      !sent.every(
        ({ recipientAgentIds, text }) => onlyToRequester(recipientAgentIds) && onlyAcknowledgesRequest(text),
      ) ||
      (sent.length > 0 ? waitsForUser(answer?.text) : !answer || !acknowledgesOnly(answer)) ||
      !this.#mailbox.onlyAcknowledged(agentId, messageId)
    )
      return null;
    return { deliveryId, messageId, requesterId, requesterName: requester.name };
  }

  readonly relayUncontinuedAcknowledgement = Effect.fn("TurnLifecycle.relayUncontinuedAcknowledgement")(function* (
    this: TurnLifecycle,
    agentId: string,
    deliveryId: string,
  ) {
    const context = this.#mailbox.getDelivery(deliveryId);
    const turnId = context?.planContinuation?.turnIds.at(-1);
    if (!context || turnId === undefined || context.delivery.sender.kind !== "agent") return;
    const { messages } = this.#conversation.ensureSnapshot(agentId, null);
    const answer = latestTurnAnswer(messages, turnId);
    const acknowledged = this.#mailbox.hasReplyFrom(agentId, context.delivery.messageId);
    const handedOn = this.#mailbox.answersHandedOnRequest(deliveryId);
    if (!handedOn && !acknowledged && !(answer && acknowledgesOnly(answer))) return;
    const note = noResultNote(
      messages,
      turnId,
      null,
      undefined,
      (text) => redactText(this.#hooks.redactMcp(text)),
      null,
    );
    if (handedOn) yield* this.#relayHandedOnResults(agentId, turnId, [context], messages, answer?.text, note);
    else
      yield* this.#relayAgentResult(agentId, turnId, context, [context], acknowledged ? undefined : answer?.text, note);
  });

  #onlyRepliesToWaitedRequest(agentId: string, deliveries: readonly DeliveryContext[]): boolean {
    return (
      deliveries.length > 0 &&
      deliveries.every(({ delivery }) => {
        if (delivery.sender.kind !== "agent" || delivery.sender.agentId === agentId) return false;
        const requests = this.#mailbox.userRequestsOfReply(agentId, delivery.messageId);
        return this.#hooks.waitServesRequests(
          agentId,
          requests.map((request) => request.delivery.id),
        );
      })
    );
  }

  readonly #showDoneBeforeFinishCheck = Effect.fn("TurnLifecycle.showDoneBeforeFinishCheck")(function* (
    this: TurnLifecycle,
    agentId: string,
    snapshot: ConversationSnapshot,
    deliveries: readonly DeliveryContext[],
  ) {
    for (const { delivery } of deliveries) {
      yield* this.#mailbox.markTerminal(delivery.id, "completed").pipe(toTurnOperationFailed);
      this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.id);
    }
    this.#conversation.emitConversation(snapshot);
    this.#emitQueueOrRetry(agentId);
    this.#hooks.emitRuntimeSnapshot();
  }).bind(this);

  #emitQueueOrRetry(agentId: string): void {
    try {
      this.#mailboxSync.emitQueue(agentId);
    } catch (error) {
      this.#hooks.emitError("delivery_reconciliation_pending", error, agentId);
      this.#mailboxSync.retryDeliveryReconciliation(agentId);
    }
  }

  #workspaceRoots(agentId: string): Effect.Effect<readonly string[]> {
    const path = this.#store.get(agentId)?.workspacePath;
    if (path === undefined) return Effect.succeed([]);
    return realRoots([path]).pipe(Effect.map((roots) => [path, ...roots]));
  }

  #checkFinish(
    agentId: string,
    taskId: string | null,
    turnId: string,
    snapshot: ConversationSnapshot,
    deliveries: readonly DeliveryContext[],
    steps: readonly ConversationTraceStep[],
    outcomes: ReadonlyMap<string, ToolOutcome>,
    workspaceRoots: readonly string[],
    plan: ConversationPlan | null,
    answer: string,
    pending: FinishCheckPending,
    awaitsTeammate: boolean,
    origin: DeliveryContext | null,
    onlyStopsPlan: boolean,
    picturesNeedPaidPlan: boolean,
    nextTurnWaits: () => boolean,
    readScripts: ((turnIds: ReadonlySet<string>) => Effect.Effect<readonly ScriptOutput[]>) | undefined,
  ): Effect.Effect<FinishCheckOutcome> {
    const { continuations, earlierGaps, openSteps = [] } = pending;
    const openStep = openSteps[0];
    const check = this.#hooks.checkFinish;
    if (!check) return Effect.succeed(NO_VERDICT);
    const redact = (text: string) => redactText(this.#hooks.redactMcp(text));
    const redactAnswer = (text: string) => this.#hooks.redactMcpKeepingUnscanned(text);
    const texts = (contexts: readonly DeliveryContext[]) =>
      contexts.map(({ delivery }) => redact(delivery.text)).filter((text) => text.trim().length > 0);
    const originRequest = origin ? texts([origin]) : [];
    const linked = originRequest.length > 0;
    const isSpokenPart = ({ delivery }: DeliveryContext) => this.#hooks.repeatsSpokenPart?.(delivery.id) === true;
    const spoken = deliveries.flatMap((context) => (isSpokenPart(context) ? [] : [context.delivery.text])).join("\n");
    const isInOtherMessage = (context: DeliveryContext) =>
      isSpokenPart(context) && !hasNewWords(context.delivery.text, spoken);
    const request = linked ? originRequest : texts(deliveries.filter((context) => !isInOtherMessage(context)));
    if (request.length === 0) return Effect.succeed(NO_VERDICT);
    const requestDeliveries = linked && origin ? [origin] : deliveries;
    const requestFromUser = requestDeliveries.every(({ delivery }) => delivery.sender.kind === "user");
    const requestAttachments = requestDeliveries.flatMap(({ delivery, managedAttachments }) =>
      delivery.sender.kind === "user"
        ? managedAttachments
            .filter((attachment) => !isPastedTextFile(attachment))
            .map((attachment) => redact(requestAttachmentLine(attachment)))
        : [],
    );
    const firstRequest = requestDeliveries[0]?.delivery;
    const zone = firstRequest && this.#hooks.requestTimezone?.(firstRequest.id);
    const userTurn =
      requestFromUser && deliveries.length > 0 && deliveries.every(({ delivery }) => delivery.sender.kind === "user");
    const lineAuthor = (message: ConversationMessage): FinishCheckChatLine["author"] =>
      message.delivery && this.#mailbox.getDelivery(message.delivery.id)?.delivery.sender.kind === "routine"
        ? ROUTINE_RUN_AUTHOR
        : message.author;
    const isOwnReport = ({ delivery }: DeliveryContext) =>
      delivery.sender.kind === "agent" && delivery.sender.agentId === agentId;
    const replies = linked ? texts(deliveries.filter((context) => !isOwnReport(context))) : [];
    const reports = linked ? texts(deliveries.filter(isOwnReport)) : [];
    const indexOf = (contexts: readonly DeliveryContext[]) => {
      const ids = new Set(contexts.map(({ delivery }) => delivery.id));
      return snapshot.messages.findIndex((message) => message.delivery !== undefined && ids.has(message.delivery.id));
    };
    const chatLines = (messages: readonly ConversationMessage[]) =>
      messages
        .filter(
          (message) =>
            message.text.trim().length > 0 &&
            (message.author === "user" || (message.author === "assistant" && message.itemType !== "commentary")),
        )
        .slice(-FINISH_CHECK_CONTEXT_MESSAGES)
        .map((message): FinishCheckChatLine => {
          const author = lineAuthor(message);
          return {
            author,
            text: redact(message.text),
            ...(author === "user" && message.senderAgentId === undefined ? { fromPerson: true } : {}),
          };
        });
    const replyIndex = indexOf(deliveries);
    const requestIndex = linked && origin ? indexOf([origin]) : replyIndex;
    const context = chatLines(requestIndex < 0 ? [] : snapshot.messages.slice(0, requestIndex));
    const later = linked
      ? chatLines(snapshot.messages.slice(requestIndex + 1, replyIndex < 0 ? undefined : replyIndex))
      : [];
    const earlierTurnIds = new Set(
      deliveries.flatMap(({ planContinuation }) => planContinuation?.turnIds ?? []).filter((id) => id !== turnId),
    );
    const provider = this.#store.get(agentId)?.provider;
    const earlierAnswers = [...earlierTurnIds]
      .flatMap((id) => {
        const message = turnAnswerOrAnnouncement(snapshot.messages, id, provider);
        return message && message.text.trim().length > 0 ? [message] : [];
      })
      .sort((first, second) => snapshot.messages.indexOf(first) - snapshot.messages.indexOf(second))
      .map((message) => redactAnswer(message.text));
    const agent = this.#store.get(agentId);
    const appsRefuse = agent?.provider === "codex" && codexSandboxMode(agent) === "danger-full-access";
    const stepError = (step: ConversationTraceStep, error: string) =>
      appsRefuse && codexAppStepNeedsAutoReview(step) ? sourceText("error.backend.mcpAppAutoReview") : redact(error);
    const redactStep = (step: ConversationTraceStep) => ({
      ...step,
      ...(step.text === undefined ? {} : { text: redact(step.text) }),
      ...(step.toolName === undefined ? {} : { toolName: redact(step.toolName) }),
      ...(step.command === undefined ? {} : { command: redact(step.command) }),
      ...(step.error === undefined ? {} : { error: stepError(step, step.error) }),
    });
    const earlierSteps = [...earlierTurnIds]
      .flatMap((id) => traceMessage(snapshot.messages, id)?.trace ?? this.#unshownTraces.get(id) ?? [])
      .sort((first, second) => Date.parse(first.startedAt) - Date.parse(second.startedAt))
      .flatMap((earlier) => earlier.steps.filter((step) => step.kind === "tool"))
      .map(redactStep);
    const requestTurnIds = new Set([...earlierTurnIds, turnId]);
    const completedForms: string[] = [];
    const skippedForms: string[] = [];
    const shownCards: string[] = [];
    for (const message of snapshot.messages) {
      if (message.turnId === undefined || !requestTurnIds.has(message.turnId)) continue;
      const completed = completedFormLine(message);
      if (completed !== null) completedForms.push(redact(completed));
      const skipped = skippedFormLine(message);
      if (skipped !== null) skippedForms.push(redact(skipped));
      const card = requestFromUser ? shownCardText(message) : null;
      if (card !== null) shownCards.push(redactAnswer(card));
    }
    const shownFiles = snapshot.messages.flatMap((message) =>
      message.turnId !== undefined && requestTurnIds.has(message.turnId) ? shownFileNames(message).map(redact) : [],
    );
    const shownMessageIds = new Set([...requestTurnIds].flatMap((id) => this.#shownMessages.get(id) ?? []));
    const toldNotes =
      deliveries.filter(({ delivery }) => this.#hooks.tellsNotes?.(delivery.id)).length > 1
        ? snapshot.messages
            .filter(
              (message) =>
                message.turnId === turnId &&
                message.author === "assistant" &&
                message.itemType === "commentary" &&
                message.status === "completed" &&
                isNarrationItemId(message.id, provider),
            )
            .map((message) => redactAnswer(message.text))
            .join("\n")
        : "";
    const shownMessages = [
      ...(toldNotes.trim().length > 0 ? [toldNotes] : []),
      ...snapshot.messages
        .filter((message) => shownMessageIds.has(message.id))
        .map((message) => redactAnswer(message.text)),
    ];
    const turnModel = this.#hooks.turnModel(agentId, turnId);
    const stoppedPrograms = this.stoppedPrograms.toldRecently(agentId);
    const openWaits = this.#hooks
      .openWaitsInChat(agentId, taskId)
      .map(({ note, requestText }) => ({ note: redact(note), request: redact(requestText) }));
    const input: FinishCheckInput = {
      request,
      ...(requestAttachments.length > 0 ? { requestAttachments } : {}),
      ...(requestFromUser ? { requestFromUser } : {}),
      ...(requestDeliveries.some(({ delivery }) => this.#hooks.answerHeard?.(delivery.id))
        ? { answerHeard: true }
        : {}),
      ...(replies.length > 0 ? { replies } : {}),
      ...(reports.length > 0 ? { reports } : {}),
      ...(later.length > 0 ? { later } : {}),
      context,
      steps: steps.map((step) => {
        const outcome = outcomes.get(step.id);
        const folder = outcome?.folder ? stepFolder(outcome.folder, workspaceRoots) : null;
        return {
          ...redactStep(step),
          ...(outcome?.tool ? { tool: outcome.tool } : {}),
          ...(outcome?.input ? { input: redact(outcome.input) } : {}),
          ...(outcome?.result ? { result: redact(outcome.result) } : {}),
          ...(outcome?.picture ? { picture: true } : {}),
          ...(folder ? { folder: redact(folder) } : {}),
        };
      }),
      plan: plan && { ...plan, steps: plan.steps.map((step) => ({ ...step, text: redact(step.text) })) },
      answer: redactAnswer(answer),
      ...(earlierAnswers.length > 0 ? { earlierAnswers } : {}),
      ...(earlierSteps.length > 0 ? { earlierSteps } : {}),
      ...(earlierGaps.length > 0 ? { earlierGaps } : {}),
      ...(completedForms.length > 0 ? { completedForms } : {}),
      ...(skippedForms.length > 0 ? { skippedForms } : {}),
      ...(shownFiles.length > 0 ? { shownFiles } : {}),
      ...(shownMessages.length > 0 ? { shownMessages } : {}),
      ...(shownCards.length > 0 ? { shownCards } : {}),
      continuations,
      ...([...requestTurnIds].some((id) => this.#searchTurns.has(id)) ? { searched: true } : {}),
      ...(awaitsTeammate ? { awaitsTeammate } : {}),
      ...(openWaits.length > 0 ? { openWaits } : {}),
      ...(this.#briefedThread(agentId, taskId, deliveries) ? { briefedThread: true } : {}),
      ...(onlyStopsPlan ? { decidesOpenPlan: true } : {}),
      ...(onlyStopsPlan && openStep !== undefined ? { openStep: redact(openStep) } : {}),
      ...(turnModel ? { turnModel: redact(turnModel) } : {}),
      ...(stoppedPrograms.length > 0 ? { stoppedPrograms } : {}),
      ...(picturesNeedPaidPlan && requestFromUser ? { picturesNeedPaidPlan } : {}),
      ...([...requestTurnIds].some((id) => this.#takeoverTurns.has(id)) ? { takeoverFinished: true } : {}),
      ...(firstRequest && zone
        ? { clock: { now: new Date().toISOString(), requestedAt: firstRequest.createdAt, ...zone } }
        : {}),
    };
    const withScripts = (readScripts?.(requestTurnIds) ?? Effect.succeed([])).pipe(
      Effect.map((outputs) => {
        const scripts = readScripts && finishCheckScripts(outputs, turnId, steps, earlierSteps, redact);
        return scripts ? { ...input, scripts } : input;
      }),
    );
    const mayContinue = () =>
      !nextTurnWaits() &&
      this.#planContinuation.waitsForCheck(agentId, taskId) &&
      this.#mayContinue(agentId, taskId, turnId, deliveries, true);
    const aborted = Effect.sync(() => !mayContinue()).pipe(
      Effect.repeat({ until: (stop) => stop, schedule: Schedule.spaced(FINISH_CHECK_ABORT_POLL) }),
      Effect.as(null),
    );
    return Effect.raceFirst(
      withScripts.pipe(
        Effect.flatMap((complete) => check(agentId, taskId, complete)),
        Effect.timeoutOption(FINISH_CHECK_DEADLINE_MS),
        Effect.map((result) => (result._tag === "None" ? null : result.value)),
      ),
      aborted,
    ).pipe(
      Effect.map((result): FinishCheckOutcome => {
        if (!mayContinue()) return CHECK_ENDS;
        if (result === null) return NO_VERDICT;
        if (onlyStopsPlan) {
          if (finishCheckNeedsUser(result)) {
            logger.info("The agent needs the user, so its open plan waits.", {
              agentId,
              turnId,
              verdict: result.verdict,
            });
            return WAITS_FOR_USER;
          }
          if (finishCheckAwaitsWork(result, input)) {
            logger.info("The agent needs work that still runs, so its open plan waits for the result.", {
              agentId,
              turnId,
            });
            return CHECK_ENDS;
          }
          if (pending.elseStops || !awaitsTeammate || result.verdict !== "continue" || !stepMustWait(result))
            return {
              kind: "noVerdict",
              openWork: [...openSteps.map(redact), finishCheckGap(result)].filter((work) => work !== null),
              ...(result.verdict === "continue" ? { saysContinue: true as const } : {}),
            };
        }
        if (result.verdict === "continue" && result.otherSubject === true) {
          logger.info("A finish check asked for work on an earlier topic of the chat, so the request ends.", {
            agentId,
            turnId,
          });
          return CHECK_ENDS;
        }
        if (result.verdict === "continue" && result.onlyMoreSources === true) {
          logger.info("A finish check asked only for more sources after a wide search, so the request ends.", {
            agentId,
            turnId,
          });
          return CHECK_ENDS;
        }
        if (result.verdict === "continue" && describesSharedFile(result)) {
          logger.info("A finish check asked for work on a file that the user only shared, so the request ends.", {
            agentId,
            turnId,
          });
          return CHECK_ENDS;
        }
        if (result.verdict === "continue" && waitsForApproval(result)) {
          logger.info("The agent asked the user to approve its plan, so the request waits for the user.", {
            agentId,
            turnId,
          });
          return CHECK_ENDS;
        }
        const gap = finishCheckGap(result);
        if (gap === null) return CHECK_ENDS;
        if (!userTurn || !namesRoutineOnlyTool(gap)) return { kind: "gap", gap };
        logger.info("A finish check asked for a routine-only tool in a user's request, so the request ends.", {
          agentId,
          turnId,
        });
        return CHECK_ENDS;
      }),
      Effect.flatMap((outcome) =>
        outcome.kind === "gap" && requestFromUser
          ? Effect.raceFirst(
              this.#gapAfterMessageCheck(agentId, taskId, { request, answer: input.answer, openWork: outcome.gap }),
              aborted,
            ).pipe(
              Effect.map(
                (gap): FinishCheckOutcome => (gap === null || !mayContinue() ? CHECK_ENDS : { kind: "gap", gap }),
              ),
            )
          : Effect.succeed(outcome),
      ),
      Effect.flatMap((outcome) => {
        const openWork = outcome.kind === "gap" ? [outcome.gap] : outcome.kind === "noVerdict" ? outcome.openWork : [];
        if (!requestFromUser || !openWork?.length) return Effect.succeed(outcome);
        return Effect.raceFirst(this.#routineDoesRest(agentId, taskId, input, openWork), aborted).pipe(
          Effect.map((ends) => (ends || !mayContinue() ? CHECK_ENDS : outcome)),
        );
      }),
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          logger.warn("The finish check of a turn failed.", { error: Cause.squash(cause) });
          return mayContinue() ? NO_VERDICT : CHECK_ENDS;
        }),
      ),
    );
  }

  readonly #gapAfterMessageCheck = Effect.fn("TurnLifecycle.gapAfterMessageCheck")(
    function* (this: TurnLifecycle, agentId: string, taskId: string | null, input: UnclearMessageCheckInput) {
      const check = this.#hooks.checkUnclearMessage;
      const result = check
        ? yield* check(agentId, taskId, input).pipe(
            Effect.timeoutOrElse({ duration: UNCLEAR_MESSAGE_CHECK_DEADLINE_MS, orElse: () => Effect.succeed(null) }),
          )
        : null;
      return result === null ? input.openWork : openWorkAfterMessageCheck(result, input);
    },
    (effect, agentId, _taskId, input) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            logger.warn("Could not check if a message of the user has a mistake.", {
              agentId,
              error: Cause.squash(cause),
            });
            return input.openWork;
          }),
        ),
      ),
  ).bind(this);

  readonly #routineDoesRest = Effect.fn("TurnLifecycle.routineDoesRest")(
    function* (
      this: TurnLifecycle,
      agentId: string,
      taskId: string | null,
      { request, earlierAnswers, answer, clock }: FinishCheckInput,
      openWork: readonly string[],
    ) {
      const check = this.#hooks.checkRoutineRest;
      const active = yield* Effect.try(() => this.#hooks.activeRoutines?.(agentId) ?? []);
      if (!check || active.length === 0) return false;
      const redact = (text: string) => redactText(this.#hooks.redactMcp(text));
      const routines = active.map((routine) => ({
        ...routine,
        name: redact(routine.name),
        task: redact(routine.task),
      }));
      return yield* check(agentId, taskId, {
        request,
        ...(earlierAnswers ? { earlierAnswers } : {}),
        answer,
        openWork,
        routines,
        ...(clock ? { clock } : {}),
      }).pipe(Effect.timeoutOrElse({ duration: ROUTINE_REST_CHECK_DEADLINE_MS, orElse: () => Effect.succeed(false) }));
    },
    (effect, agentId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            logger.warn("Could not check if a routine does the rest of a request.", {
              agentId,
              error: Cause.squash(cause),
            });
            return false;
          }),
        ),
      ),
  ).bind(this);

  readonly #addHiddenRoutineReport = Effect.fn("TurnLifecycle.addHiddenRoutineReport")(function* (
    this: TurnLifecycle,
    agentId: string,
    taskId: string | null,
    turnId: string,
    snapshot: ConversationSnapshot,
    deliveries: readonly DeliveryContext[],
    provider: AgentProviderId,
  ) {
    const check = this.#hooks.checkRoutineReport;
    const answer = latestTurnAnswer(snapshot.messages, turnId);
    if (!check || !answer || isNoUpdateAnswer(answer.text)) return;
    const notes = notesLongerThanAnswer(snapshot.messages, answer, provider);
    if (notes.length === 0) return;
    const redact = (text: string) => redactText(this.#hooks.redactMcp(text));
    const input: RoutineReportCheckInput = {
      task: deliveries.map(({ delivery }) => redact(delivery.text)).join("\n\n"),
      answer: this.#hooks.redactMcpKeepingUnscanned(answer.text),
      notes: notes.map((note) => this.#hooks.redactMcpKeepingUnscanned(note.text)),
    };
    const stopped = () =>
      this.#reportChecks.get(turnId)?.stopped !== false ||
      this.#hooks.turnStopped(agentId, taskId, turnId) ||
      deliveries.some(({ delivery }) => {
        const status = this.#mailbox.getDelivery(delivery.id)?.delivery.status;
        return (status !== "starting" && status !== "running") || this.#hooks.routineRunCancelled(delivery.id);
      });
    this.#reportChecks.set(turnId, { taskId, stopped: false });
    const result = yield* Effect.raceFirst(
      Effect.suspend(() => check(agentId, taskId, input)).pipe(
        Effect.timeoutOption(ROUTINE_REPORT_CHECK_DEADLINE_MS),
        Effect.map(Option.getOrNull),
      ),
      Effect.sync(stopped).pipe(
        Effect.repeat({ until: (stop) => stop, schedule: Schedule.spaced(FINISH_CHECK_ABORT_POLL) }),
        Effect.as(null),
      ),
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          logger.warn("The report check of a routine run failed.", { error: Cause.squash(cause) });
          return null;
        }),
      ),
    );
    const ended = stopped();
    this.#reportChecks.delete(turnId);
    this.#takeMessagesOfReplacedSnapshot(agentId, turnId, snapshot);
    if (result === null || ended) return;
    const chosen = chosenReportNotes(result, notes.length).flatMap((index) => notes[index]?.id ?? []);
    if (!addReportToAnswer(snapshot.messages, answer.id, new Set(chosen))) return;
    this.#conversation.emitConversation(snapshot, "routine.report-added", { turnId });
    logger.info("A routine run's hidden report became part of its answer.", { agentId, turnId, provider });
  }).bind(this);

  checksReport(taskId: string): boolean {
    return [...this.#reportChecks.values()].some((check) => check.taskId === taskId);
  }

  endReportChecks(taskId: string): void {
    for (const check of this.#reportChecks.values()) if (check.taskId === taskId) check.stopped = true;
  }

  #takeMessagesOfReplacedSnapshot(agentId: string, turnId: string, snapshot: ConversationSnapshot): void {
    const live = this.#conversation.ensureSnapshot(agentId, snapshot.threadId);
    if (live === snapshot || live.threadId !== snapshot.threadId) return;
    snapshot.messages = [
      ...live.messages.filter((message) => message.turnId !== turnId),
      ...snapshot.messages.filter((message) => message.turnId === turnId),
    ];
    sortConversationMessages(snapshot.messages);
    snapshot.activeTurnId = live.activeTurnId === turnId ? null : live.activeTurnId;
    this.#conversation.emitConversation(snapshot);
  }

  #rememberPlanWait(agentId: string, deliveries: readonly DeliveryContext[]): Effect.Effect<void> {
    return this.#mailbox
      .savePlanWait(deliveries.map(({ delivery }) => delivery.id))
      .pipe(
        Effect.catch((failure) =>
          Effect.sync(() =>
            logger.warn("OpenBot could not save that a plan waits for the user.", { agentId, error: failure.cause }),
          ),
        ),
      );
  }

  #continuationAfterCheck(agentId: string, taskId: string | null, checked: FinishCheckOutcome) {
    if (checked.kind === "gap") return this.#planContinuation.afterFinishCheck(agentId, taskId, checked.gap);
    return checked.kind === "noVerdict" ? this.#planContinuation.continueReplacedStep(agentId, taskId) : null;
  }

  #armCompactionDeadline(agentId: string, threadId: string, turnId: string, client: AgentClient): void {
    this.#clearCompactionDeadline(threadId);
    const runMs = this.#compaction.runTimeoutMs(client, threadId);
    const timer = setTimeout(() => {
      this.#compactionDeadlines.delete(threadId);
      if (this.#observedCompactions.get(threadId) !== turnId || !this.#runningTurns.has(turnId)) return;
      logger.warn("A provider compaction did not end; OpenBot stops its turn.", { provider: client.provider, runMs });
      this.#holdCompactionFailure(
        turnId,
        {
          causeCode: "timeout",
          provider: client.provider,
          model: this.#hooks.turnModel(agentId, turnId),
          turnId,
          severity: "error",
        },
        true,
        client,
      );
      this.#interruptForOpenBot(client, threadId, turnId, "compaction");
    }, runMs);
    timer.unref?.();
    this.#compactionDeadlines.set(threadId, timer);
  }

  #countHandoffCompaction(agentId: string, threadId: string, client: AgentClient): void {
    for (const [turnId, running] of this.#runningTurns) {
      if (running.threadId !== threadId || running.client !== client) continue;
      if (this.#compaction.isCompactionTurn(threadId, turnId)) continue;
      const progressed = running.toolsSinceCompaction.size >= HANDOFF_PROGRESS_TOOL_CALLS;
      running.handoffCompactions = progressed ? 1 : running.handoffCompactions + 1;
      running.toolsSinceCompaction = new Set();
      if (running.handoffCompactions < HANDOFF_COMPACTION_LIMIT) continue;
      this.#stopCompactionLoop(
        agentId,
        threadId,
        turnId,
        client,
        sourceText("error.agent.compactionRepeatStopped", { provider: agentProviderName(client.provider) }),
      );
    }
  }

  #loopStopMessage(agentId: string, threadId: string, turnId: string, client: AgentClient): string {
    const provider = agentProviderName(client.provider);
    const restartedAt = this.#loopRestartChats.get(agentId)?.get(this.#conversation.publicThreadId(agentId, threadId));
    if (
      client.provider !== "codex" ||
      this.#hooks.listAgents().find((agent) => agent.id === agentId)?.provider !== "codex" ||
      this.#conversation.isRoutineSession(threadId) ||
      (restartedAt !== undefined && Date.now() - restartedAt < LOOP_RESTART_WINDOW_MS) ||
      this.#compactionFailures.get(turnId)?.loop
    )
      return sourceText("error.agent.compactionLoopStopped", { provider });
    keepNewest(this.#loopRestartTurns, turnId);
    return sourceText("error.agent.compactionLoopFreshSession", { provider });
  }

  #audioTrimLimit(agentId: string, threadId: string, turnId: string, client: AgentClient): number | null | undefined {
    return this.#hooks.turnHearsAudio(agentId, turnId) ? client.audioTrimLimit?.(threadId) : undefined;
  }

  #markLoopRestart(agentId: string, publicThreadId: string): void {
    const chats = this.#loopRestartChats.get(agentId) ?? new Map<string, number>();
    chats.delete(publicThreadId);
    chats.set(publicThreadId, Date.now());
    if (chats.size > ENDED_TURN_LIMIT) {
      const [oldest] = chats.keys();
      if (oldest !== undefined) chats.delete(oldest);
    }
    this.#loopRestartChats.set(agentId, chats);
  }

  #stopCompactionLoop(agentId: string, threadId: string, turnId: string, client: AgentClient, message: string): void {
    this.#clearCompactionDeadline(threadId);
    if (this.#compactionFailures.get(turnId)?.loop) return;
    logger.warn("A provider compacted again and again; OpenBot stops its turn.", { provider: client.provider });
    this.#holdCompactionFailure(
      turnId,
      {
        causeCode: "context_too_long",
        provider: client.provider,
        model: this.#hooks.turnModel(agentId, turnId),
        turnId,
        severity: "error",
      },
      false,
      client,
      message,
    );
    this.#interruptForOpenBot(client, threadId, turnId, "compactionLoop");
  }

  #noteToolView(client: AgentClient, threadId: string, turnId: string, item: unknown): void {
    const kind = codexToolFormShown(item) ? "form" : codexToolViewShown(item) ? "view" : null;
    if (!kind) return;
    const note = kind === "form" ? toolFormNote : toolViewNote;
    this.#steerToolNote(client, threadId, turnId, kind, note(getString(item, "server"), getString(item, "tool")));
  }

  #withSavedNoteId(agentId: string, threadId: string, item: DynamicRecord): DynamicRecord {
    const { id } = item;
    if (item.phase !== "commentary" || !isString(id)) return item;
    const saved = this.#conversation
      .ensureSnapshot(agentId, threadId)
      .messages.find((message) => isSameClaudeNote(message.id, id));
    return saved ? { ...item, id: saved.id } : item;
  }

  #steerToolNote(client: AgentClient, threadId: string, turnId: string, kind: ToolNoteKind, text: string): void {
    const running = this.#runningTurns.get(turnId);
    if (!running || running.toolNotes.has(kind)) return;
    running.toolNotes.add(kind);
    const steer = {
      threadId,
      expectedTurnId: turnId,
      clientUserMessageId: `${TOOL_VIEW_NOTE_ID_PREFIX}${randomUUID()}`,
      hostNote: true,
      input: [{ type: "text", text }],
    };
    Effect.runFork(
      client.request("turn/steer", steer, decodeRecordResponse).pipe(
        Effect.tapError(() => Effect.sync(() => running.toolNotes.delete(kind))),
        Effect.ignore,
      ),
    );
  }

  #interruptForOpenBot(client: AgentClient, threadId: string, turnId: string, stop: OpenBotStop): void {
    this.#openBotStops.set(turnId, stop);
    Effect.runFork(
      client.request("turn/interrupt", { threadId, turnId }, decodeRecordResponse).pipe(
        Effect.tapError(() => Effect.sync(() => this.forgetOpenBotStop(turnId))),
        Effect.ignore,
      ),
    );
  }

  #clearCompactionDeadline(threadId: string): void {
    const timer = this.#compactionDeadlines.get(threadId);
    if (timer) clearTimeout(timer);
    this.#compactionDeadlines.delete(threadId);
  }

  #holdCompactionFailure(
    turnId: string,
    context: FailureContext & { causeCode: CauseCode },
    stalled: boolean,
    client: AgentClient,
    loopMessage?: string,
  ): void {
    const held = this.#compactionFailures.get(turnId);
    if (held?.loop) return;
    const loop = loopMessage !== undefined;
    const variable = client.modelAddressVariable;
    const message =
      loopMessage ??
      (variable
        ? sourceText("error.agent.compactionConnectionLostAddress", {
            provider: agentProviderName(client.provider),
            variable,
          })
        : sourceText("error.agent.compactionConnectionLost"));
    const stopped = stalled || loop || held?.stalled === true;
    this.#compactionFailures.set(turnId, {
      message,
      context,
      ...(stopped ? { stalled: true as const } : {}),
      ...(loop ? { loop: true as const } : {}),
    });
    this.#turnErrors.set(turnId, message);
    this.#turnCauses.set(turnId, context.causeCode);
  }

  waitsForConnection(agentId: string, model: string, run: RunAccount): boolean {
    const key = this.#usageLimits.failureKey(agentId, model, run);
    return key !== null && this.#offlineWaits.get(agentId)?.keys.has(key) === true;
  }

  knownOffline(agentId: string): boolean {
    return this.#offlineWaits.has(agentId);
  }

  offlineWait(agentId: string, deliveryIds: readonly string[], provider: AgentProviderId, model: string | null): void {
    const wait = this.#offlineWaits.get(agentId);
    if (!wait || deliveryIds.every((id) => wait.shownFor.has(id))) return;
    for (const id of deliveryIds) wait.shownFor.add(id);
    this.#hooks.emitError(
      "agent_warning",
      sourceText("error.agent.offlineRunsAgain", { provider: agentProviderName(provider) }),
      agentId,
      { provider, model, causeCode: "network", severity: "warning" },
    );
  }

  holdUntilOnline(agentId: string, key: string): void {
    const waiting = this.#offlineWaits.size > 0;
    const { keys, shownFor } = this.#offlineWaits.get(agentId) ?? { keys: new Set(), shownFor: new Set() };
    this.#offlineWaits.set(agentId, { keys: keys.add(key), shownFor });
    if (waiting) return;
    const release = Effect.suspend(() => {
      const waiters = [...this.#offlineWaits.keys()];
      this.#offlineWaits.clear();
      for (const waiter of waiters) this.#hooks.scheduleDrain(waiter);
      return this.#hooks.wakeChannels();
    });
    this.#hooks
      .waitForConnection()
      .pipe(
        Effect.exit,
        Effect.andThen(release),
        Effect.forkIn(this.#scope, { startImmediately: true }),
        Effect.runFork,
      );
  }

  #showFailoverError(agentId: string, threadId: string, failover: HeldProviderError, showQuiet = false): void {
    const taskId = this.#taskForThread(agentId, threadId);
    const shown = shownFailoverMessage(failover);
    if (taskId === null && (!failover.quiet || showQuiet)) {
      this.#hooks.emitError("agent_error", shown, agentId, failover.context, failover.link);
      return;
    }
    this.#hooks.reportProviderFailure(agentId, failover);
    if (taskId !== null) this.#hooks.taskFailed(taskId, shown, failover.link);
  }

  #showsRefusedCredential(agentId: string, threadId: string, failover: HeldProviderError): boolean {
    return (
      failover.context.causeCode === "authentication" &&
      !failover.quiet &&
      !isGeminiAccountDisabled(failover.context.provider, failover.message) &&
      this.#taskForThread(agentId, threadId) === null
    );
  }

  #channelPromptBlocked(agentId: string, threadId: string, turnId: string, source: AgentClient): boolean {
    const running = this.#runningTurns.get(turnId);
    if (
      !PROMPT_HOOK_PROVIDERS.has(source.provider) ||
      running?.client !== source ||
      running.threadId !== threadId ||
      running.ranStep ||
      running.startedBackgroundWork ||
      running.compacted ||
      this.#turnErrors.has(turnId) ||
      this.#failoverTurns.has(turnId) ||
      this.#limitedTurns.has(turnId)
    )
      return false;
    const publicId = this.#conversation.publicThreadId(agentId, threadId);
    if (this.#conversation.channelForThread(publicId) === null) return false;
    const snapshot = this.#conversation.ensureSnapshot(agentId, publicId);
    const output = snapshot.messages.filter((message) => message.turnId === turnId && message.author === "assistant");
    const [reply] = output;
    if (
      output.length > 1 ||
      reply?.attachments?.length ||
      (reply && (reply.status !== "completed" || !isAgentAnswer(reply)))
    )
      return false;
    if (reply && reply.text !== running.promptBlock && !PROMPT_BLOCK_TEXT.test(reply.text.trim())) return false;
    const reason = reply ? promptBlockReason(reply.text) : running.promptBlock;
    if (!reason) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (deliveries.some(({ delivery }) => this.#hooks.channelResultPosted(delivery.id))) return false;
    if (reply) {
      const index = snapshot.messages.indexOf(reply);
      if (index !== -1) snapshot.messages[index] = { ...reply, status: "failed" };
    }
    running.promptBlock = this.#hooks.redactMcp(reason);
    this.#turnErrors.set(turnId, running.promptBlock);
    this.#turnCauses.set(turnId, "content_blocked");
    this.#hooks.emitFailure({
      code: "agent_error",
      agentId,
      turnId,
      provider: source.provider,
      model: this.#hooks.turnModel(agentId, turnId),
      causeCode: "content_blocked",
    });
    return true;
  }

  #tellAutoReviewRequired(agentId: string, turnId: string): void {
    if (this.#toldAutoReviewRequired.has(agentId)) return;
    this.#toldAutoReviewRequired.add(agentId);
    this.#hooks.emitError("codex_auto_review_required", sourceText("error.backend.codexAutoReviewRequired"), agentId, {
      turnId,
      severity: "warning",
    });
  }

  #holdNoAnswer(
    agentId: string,
    threadId: string,
    turnId: string,
    source: AgentClient,
    compactionFailure: string | null,
    mayBeFinished: boolean,
    workContinues: boolean,
    failedSilently: boolean,
  ): boolean {
    const running = this.#runningTurns.get(turnId);
    if (
      running === undefined ||
      this.#heldNoAnswerNotices.get(turnId)?.unfinished !== undefined ||
      this.#turnErrors.has(turnId) ||
      this.#failoverTurns.has(turnId) ||
      this.#limitedTurns.has(turnId) ||
      this.#compaction.isCompactionTurn(threadId, turnId) ||
      this.#hooks.turnStopped(agentId, this.#taskForThread(agentId, threadId), turnId)
    )
      return false;
    if (source.provider === "antigravity") this.#settleTextBeforeWake(agentId, threadId, turnId, running.lastNote);
    const waitsForWork = running.startedBackgroundWork && this.#waitingThreads.has(threadId);
    if (source.provider === "antigravity" && (waitsForWork || running.unprompted))
      this.#answerAroundBackgroundWork(agentId, threadId, turnId, running);
    if (waitsForWork) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (deliveries.length === 0) {
      if (!running.compacted) this.#noteSelfStartedNoAnswer(agentId, threadId, turnId, source, running);
      return false;
    }
    const continuesPlan = deliveries.some(({ planContinuation }) => planContinuation !== undefined);
    const repliesBeforeStepList = source.provider === "antigravity";
    if (
      (running.compacted && deliveries.every(({ delivery }) => isCompactCommand(delivery.text))) ||
      (continuesPlan && !repliesBeforeStepList) ||
      deliveries.every(({ delivery }) => this.#quietTeammateTurnDelivery(delivery)) ||
      (this.#noUpdateTurns.has(turnId) && this.#quietRoutineTurn(agentId, threadId, deliveries, true))
    )
      return false;
    const snapshot = this.#conversation.ensureSnapshot(agentId, this.#conversation.publicThreadId(agentId, threadId));
    const { messages } = snapshot;
    if (messages.some((message) => message.turnId === turnId && isAgentAnswer(message))) return false;
    if (!workContinues) {
      if (this.#answerChannelWithLastNote(agentId, turnId, source, deliveries, messages, running)) return false;
      if (this.#failChannelTurnAfterSteps(agentId, turnId, source, deliveries, messages, running)) return true;
    }
    const mayEndEmpty =
      continuesPlan || (!routineRunTurn(deliveries) && messages.some((message) => message.id === `${turnId}:plan`));
    if (mayEndEmpty && !repliesBeforeStepList) return false;
    const note = running.narration ?? noteBeforeLastSteps(source.provider, deliveries, running);
    const earlierTurnIds = deliveries.flatMap(({ planContinuation }) => planContinuation?.turnIds ?? []);
    if (closesStepsAfterAnswer(messages, note, earlierTurnIds, source.provider, !running.workedBesidesStepList))
      return false;
    if (
      this.#conversation.channelForThread(snapshot.threadId) === null &&
      deliveries.every(({ channelId }) => channelId === undefined) &&
      this.#answerWithNarration(messages, turnId, note)
    ) {
      logger.info("A turn's last narration became its answer.", { agentId, turnId, provider: source.provider });
      return false;
    }
    if (mayEndEmpty) return false;
    if (this.#noUpdateTurns.has(turnId) && this.#quietResultTurn(snapshot, turnId, deliveries)) {
      logger.info("A turn for a result ended quietly after the agent asked for no update.", {
        agentId,
        turnId,
        provider: source.provider,
      });
      return false;
    }
    if (
      this.#hooks.hasOpenWait(
        agentId,
        deliveries.map(({ delivery }) => delivery.id),
      )
    ) {
      logger.info("A turn that keeps a wait open ended with no answer.", {
        agentId,
        turnId,
        provider: source.provider,
      });
      return false;
    }
    const teammateResults = deliveries.every(({ delivery }) => teammateReply(delivery));
    if (teammateResults && this.#awaitsTeammateInOwnLane(agentId, threadId, snapshot.threadId)) {
      logger.info("A turn for a teammate result ended with no answer while a teammate still works.", {
        agentId,
        turnId,
        provider: source.provider,
      });
      dropEmptyAttempts(messages, turnId);
      return false;
    }
    const taskUpdate = informationalTaskTurn(deliveries);
    if (
      taskUpdate &&
      compactionFailure === null &&
      !failedSilently &&
      !running.acted &&
      !this.#reportedFailures.has(turnId)
    )
      return false;
    const notesSteps = taskUpdate || NO_ANSWER_CHECKED_PROVIDERS.has(source.provider);
    if (!notesSteps && source.provider !== "cursor") return false;
    if (deliveries.every(({ delivery }) => this.#mailbox.answersHandledRequest(delivery.id))) {
      logger.info("A turn for another teammate result to a handled request ended quietly.", {
        agentId,
        turnId,
        provider: source.provider,
      });
      dropEmptyAttempts(messages, turnId);
      return false;
    }
    if (deliveries.every(replaysStartedResult)) {
      logger.info("A turn for a teammate result that a restart gave again ended quietly.", {
        agentId,
        turnId,
        provider: source.provider,
      });
      return false;
    }
    const fullSession = this.#runsAgainAfterFullSession(
      agentId,
      turnId,
      source,
      snapshot.threadId,
      deliveries,
      compactionFailure,
    );
    if (running.acted) {
      const missing = notesSteps
        ? this.#missingAnswerAfterSteps(agentId, threadId, turnId, deliveries, messages, running.workedBesidesReaction)
        : null;
      if (fullSession && (missing || !mayBeFinished))
        return this.#failOnFullSession(agentId, turnId, source, compactionFailure);
      if (missing) this.#noteNoAnswerAfterSteps(agentId, threadId, turnId, source, messages, missing);
      return false;
    }
    if (deliveries.every((delivery) => this.#endsWithoutReply(agentId, delivery))) {
      logger.info("A turn for a teammate's unasked message or its no-reply note ended with no reply.", {
        agentId,
        turnId,
        provider: source.provider,
      });
      dropEmptyAttempts(messages, turnId);
      return false;
    }
    if (deliveries.every(({ delivery }) => this.#mailbox.isAgentSetupDelivery(delivery.id))) return false;
    if (this.#continuesOnlyClosedWaits(deliveries)) {
      logger.info("A turn for a closed wait ended quietly.", { agentId, turnId, provider: source.provider });
      dropEmptyAttempts(messages, turnId);
      return false;
    }
    if (this.#ownTaskReports(deliveries)) {
      logger.info("A turn for a task report ended quietly.", { agentId, turnId, provider: source.provider });
      dropEmptyAttempts(messages, turnId);
      return false;
    }
    const channelTask = this.#channelTask(snapshot.threadId, deliveries);
    if (channelTask && this.#answerWithNarration(messages, turnId, running.narration)) {
      logger.info("A channel turn's last narration became its answer.", {
        agentId,
        turnId,
        provider: source.provider,
      });
      return false;
    }
    if (fullSession) return this.#failOnFullSession(agentId, turnId, source, compactionFailure);
    const message = sourceText(
      channelTask
        ? "error.provider.channelNoAnswer"
        : teammateResults
          ? "error.provider.teammateResultsNoAnswer"
          : "error.provider.acpNoAnswer",
      { provider: agentProviderDescriptor(source.provider).displayName },
    );
    const context = {
      causeCode: "empty_answer" as const,
      provider: source.provider,
      model: this.#hooks.turnModel(agentId, turnId),
      turnId,
      severity: "error" as const,
    };
    logger.info("A turn ended with no answer.", { agentId, turnId, provider: source.provider });
    this.#turnErrors.set(turnId, message);
    this.#turnCauses.set(turnId, context.causeCode);
    this.#failoverTurns.set(turnId, { message, context, ...(failedSilently ? { failedSilently } : {}) });
    return true;
  }

  #runsAgainAfterFullSession(
    agentId: string,
    turnId: string,
    source: AgentClient,
    publicThreadId: string | null,
    deliveries: readonly DeliveryContext[],
    compactionFailure: string | null,
  ): compactionFailure is string {
    return (
      compactionFailure !== null &&
      continuesInNewSession(source.provider, refusedSessionFailure(source.provider, compactionFailure)) &&
      (this.#conversation.isTaskThread(publicThreadId) || !this.#conversation.isExecutionThread(publicThreadId)) &&
      deliveries.every(
        ({ channelId, delivery }) => channelId === undefined && !this.#refusedRetries.has(delivery.id),
      ) &&
      deliveries.some(({ delivery }) => !this.#answeredInTurn(agentId, turnId, delivery))
    );
  }

  #failOnFullSession(agentId: string, turnId: string, source: AgentClient, compactionFailure: string): true {
    logger.info("A turn with no answer runs again in a new session, because its session is full.", {
      agentId,
      turnId,
      provider: source.provider,
    });
    this.#turnErrors.set(turnId, compactionFailure);
    this.#turnCauses.set(turnId, "context_too_long");
    return true;
  }

  #awaitsTeammateInOwnLane(agentId: string, threadId: string, publicThreadId: string | null): boolean {
    const taskId = this.#taskForThread(agentId, threadId);
    if (taskId === null && this.#conversation.isExecutionThread(publicThreadId)) return false;
    return this.#mailbox.teammateStillWorks(agentId, taskId);
  }

  #ownTaskReports(deliveries: readonly DeliveryContext[]): boolean {
    return (
      deliveries.length > 0 &&
      deliveries.every(
        ({ delivery, senderTaskId, channelId }) =>
          senderTaskId !== undefined &&
          channelId === undefined &&
          delivery.sender.kind === "agent" &&
          delivery.sender.agentId === delivery.recipientAgentId &&
          this.#mailbox.heldRequestIdsOf(delivery.messageId).length === 0 &&
          (this.#mailbox.requesterIds(delivery.messageId).length === 0 || this.#mailbox.isShownTaskReport(delivery.id)),
      )
    );
  }

  #skippableTaskReports(deliveries: readonly DeliveryContext[]): boolean {
    return (
      deliveries.length > 0 && deliveries.every(({ delivery }) => this.#mailbox.isSkippableTaskReport(delivery.id))
    );
  }

  #continuesOnlyClosedWaits(deliveries: readonly DeliveryContext[]): boolean {
    return (
      deliveries.length > 0 &&
      deliveries.every(
        ({ delivery, resumeAfterUsageLimit, waitClosed }) =>
          resumeAfterUsageLimit === undefined && !waitClosed && this.#hooks.continuesClosedWait(delivery.id),
      )
    );
  }

  #silentTurn(turnId: string): boolean {
    const running = this.#runningTurns.get(turnId);
    return running?.acted === false && running.narration === null && !this.#reportsFailure(turnId);
  }

  #silentTaskReportTurn(agentId: string, turnId: string): boolean {
    return this.#silentTurn(turnId) && this.#ownTaskReports(this.#mailbox.findDeliveriesByTurn(agentId, turnId));
  }

  #silentClosedWaitTurn(agentId: string, turnId: string): boolean {
    return (
      this.#silentTurn(turnId) && this.#continuesOnlyClosedWaits(this.#mailbox.findDeliveriesByTurn(agentId, turnId))
    );
  }

  #runsInSideThread(agentId: string, threadId: string): boolean {
    const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
    return (
      this.#conversation.isExecutionThread(publicThreadId) &&
      !this.#conversation.isTaskThread(publicThreadId) &&
      this.#conversation.channelForThread(publicThreadId) === null
    );
  }

  #channelTask(threadId: string | null, deliveries: readonly DeliveryContext[]): boolean {
    return (
      this.#conversation.channelForThread(threadId) !== null ||
      deliveries.some(({ channelId }) => channelId !== undefined)
    );
  }

  #answerChannelWithLastNote(
    agentId: string,
    turnId: string,
    source: AgentClient,
    deliveries: readonly DeliveryContext[],
    messages: ConversationMessage[],
    running: RunningTurn,
  ): boolean {
    if (
      source.provider !== "antigravity" ||
      running.workedAfterNote ||
      this.#noUpdateTurns.has(turnId) ||
      !deliveries.every(
        ({ delivery, channelId }) => channelId !== undefined && this.#hooks.channelAnswerMissing(delivery.id),
      ) ||
      !this.#answerWithNarration(messages, turnId, running.lastNote)
    )
      return false;
    logger.info("A channel turn's last note became its answer.", { agentId, turnId, provider: source.provider });
    return true;
  }

  #failChannelTurnAfterSteps(
    agentId: string,
    turnId: string,
    source: AgentClient,
    deliveries: readonly DeliveryContext[],
    messages: readonly ConversationMessage[],
    running: RunningTurn,
  ): boolean {
    if (
      !running.workedBesidesReaction ||
      !CHANNEL_NO_ANSWER_CHECKED_PROVIDERS.has(source.provider) ||
      this.#noUpdateTurns.has(turnId) ||
      this.#hooks.hasOpenWait(
        agentId,
        deliveries.map(({ delivery }) => delivery.id),
      ) ||
      messages.some(
        (message) =>
          message.turnId === turnId &&
          (showsResult(message) ||
            (message.id === running.lastNote && !running.workedAfterNote && message.text.trim() !== "")),
      ) ||
      !deliveries.every(
        ({ delivery, channelId }) => channelId !== undefined && this.#hooks.channelAnswerMissing(delivery.id),
      )
    )
      return false;
    logger.info("A channel turn ended with no answer after its steps.", {
      agentId,
      turnId,
      provider: source.provider,
    });
    this.#turnErrors.set(
      turnId,
      sourceText("error.provider.channelStepsWithoutAnswer", {
        provider: agentProviderDescriptor(source.provider).displayName,
      }),
    );
    this.#turnCauses.set(turnId, "empty_answer");
    this.#unansweredChannelTurns.add(turnId);
    this.#hooks.emitFailure({
      code: "agent_error",
      agentId,
      turnId,
      provider: source.provider,
      model: this.#hooks.turnModel(agentId, turnId),
      causeCode: "empty_answer",
    });
    return true;
  }

  #missingAnswerAfterSteps(
    agentId: string,
    threadId: string,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    messages: readonly ConversationMessage[],
    workedBesidesReaction: boolean,
  ): MissingAnswer | null {
    if (routineRunTurn(deliveries))
      return this.#runMissesReport(agentId, threadId, turnId, deliveries, messages) ? "report" : null;
    const inTask = this.#conversation.isTaskThread(this.#conversation.publicThreadId(agentId, threadId));
    const ownRequest = deliveries.every(
      ({ delivery, channelId }) =>
        channelId === undefined &&
        (delivery.sender.kind === "user" ||
          (inTask && delivery.sender.kind === "agent" && delivery.sender.agentId === agentId)),
    );
    const afterTeammateReply =
      !ownRequest &&
      !inTask &&
      this.#userRequestOfReplies(agentId, deliveries) !== null &&
      !this.#onlyRepliesToWaitedRequest(agentId, deliveries) &&
      !this.#requestWorkOpen(agentId, threadId);
    if (
      !this.#noAnswerNoticeThread(agentId, threadId) ||
      !(ownRequest || afterTeammateReply) ||
      messages.some(
        (message) =>
          message.turnId === turnId &&
          showsOutput(message) &&
          !deliveries.some((item) => item.informationalTaskUpdate && item.delivery.id === message.id),
      ) ||
      (!workedBesidesReaction &&
        deliveries.some(
          ({ delivery }) => this.#mailbox.reactionFor(agentId, delivery.id, { kind: "agent", agentId }) !== null,
        ))
    )
      return null;
    return afterTeammateReply ? "answerAfterTeammateReply" : "answer";
  }

  #noteNoAnswerAfterSteps(
    agentId: string,
    threadId: string,
    turnId: string,
    source: AgentClient,
    messages: ConversationMessage[],
    missing: MissingAnswer,
  ): void {
    if (missing === "report") {
      this.#noteRunWithoutReport(agentId, turnId, source);
      return;
    }
    logger.info("A turn ended with no answer after its steps.", { agentId, turnId, provider: source.provider });
    if (this.#conversation.isTaskThread(this.#conversation.publicThreadId(agentId, threadId))) {
      this.#addNoAnswerNotice(turnId, source.provider, messages);
      return;
    }
    keepBounded(this.#heldNoAnswerNotices, turnId, {
      provider: source.provider,
      model: this.#hooks.turnModel(agentId, turnId),
      afterTeammateReply: missing === "answerAfterTeammateReply",
    });
  }

  #runMissesReport(
    agentId: string,
    threadId: string,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    messages: readonly ConversationMessage[],
  ): boolean {
    return !(
      this.#noUpdateTurns.has(turnId) ||
      this.#reportsFailure(turnId) ||
      !deliveries.every(
        ({ delivery, channelId }) =>
          channelId === undefined &&
          (this.#hooks.startedRoutineRun(delivery.id) || this.#hooks.workflowStepOwesAnswer(delivery.id)),
      ) ||
      messages.some((message) => message.turnId === turnId && showsResult(message)) ||
      this.#runOutcome(turnId, deliveries) !== null ||
      this.#runDeliveredOrWaits(agentId, threadId, turnId, deliveries, messages)
    );
  }

  #noteRunWithoutReport(agentId: string, turnId: string, source: AgentClient): void {
    const workflowStep = this.#mailbox
      .findDeliveriesByTurn(agentId, turnId)
      .some(({ delivery }) => this.#hooks.workflowStepOwesAnswer(delivery.id));
    logger.info("A run ended with no report after its steps.", {
      agentId,
      turnId,
      provider: source.provider,
      workflowStep,
    });
    this.#reportedFailures.set(
      turnId,
      sourceText(workflowStep ? "error.provider.workflowStepNoAnswer" : "error.provider.routineNoReport", {
        provider: agentProviderDescriptor(source.provider).displayName,
      }),
    );
  }

  toolSucceeded(turnId: string, tool: string, args: unknown): void {
    this.#noteOutcome(turnId, outcomeOfAction(tool, args));
  }

  #noteOutcome(turnId: string, outcome: RoutineRunOutcome | null): void {
    const strongest = strongerOutcome([outcome, this.#turnOutcomes.get(turnId)]);
    if (strongest) keepBounded(this.#turnOutcomes, turnId, strongest);
  }

  #runOutcome(turnId: string, deliveries: readonly DeliveryContext[]): RoutineRunOutcome | null {
    return strongerOutcome([
      this.#turnOutcomes.get(turnId),
      ...deliveries.map(({ resumeAfterUsageLimit }) => resumeAfterUsageLimit?.outcome),
    ]);
  }

  #runDeliveredOrWaits(
    agentId: string,
    threadId: string,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    messages: readonly ConversationMessage[],
  ): boolean {
    return (
      this.#ownWorkDeliveredOrWaits(agentId, threadId, turnId, deliveries, messages) ||
      this.#teammateWorksInBackground(agentId, this.#taskForThread(agentId, threadId)) ||
      this.#waitingThreads.get(threadId)?.agentId === agentId
    );
  }

  #ownWorkDeliveredOrWaits(
    agentId: string,
    threadId: string,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    messages: readonly ConversationMessage[],
  ): boolean {
    const taskId = this.#taskForThread(agentId, threadId);
    const turnIds = turnIdsOfRequest(turnId, deliveries);
    return (
      this.#runOutcome(turnId, deliveries) === "shown" ||
      messages.some(
        (message) =>
          message.author === "assistant" &&
          message.turnId !== undefined &&
          message.turnId !== turnId &&
          turnIds.has(message.turnId) &&
          showsResult(message),
      ) ||
      [...turnIds].some((id) => this.#mailbox.sentFromTurn(agentId, id).length > 0) ||
      this.#hooks.awaitsChannelResult(agentId, taskId, turnIds) ||
      this.#hooks.briefedTaskWorks(agentId, taskId, turnIds)
    );
  }

  #ownWorkWaits(agentId: string, threadId: string, turnId: string, deliveries: readonly DeliveryContext[]): boolean {
    const taskId = this.#taskForThread(agentId, threadId);
    const turnIds = turnIdsOfRequest(turnId, deliveries);
    return (
      this.#mailbox.awaitsTeammate(agentId, taskId, turnIds) ||
      this.#mailbox.answerQueuedFor(agentId, turnIds) ||
      this.#hooks.awaitsChannelResult(agentId, taskId, turnIds) ||
      this.#hooks.briefedTaskWorks(agentId, taskId, turnIds)
    );
  }

  #requestWorkOpen(agentId: string, threadId: string): boolean {
    const taskId = this.#taskForThread(agentId, threadId);
    return (
      this.#mailbox.laneQueuedIds(agentId, taskId).length > 0 ||
      this.#otherRequestWorkOpen(agentId, taskId) ||
      this.#waitingThreads.get(threadId)?.agentId === agentId
    );
  }

  #otherRequestWorkOpen(agentId: string, taskId: string | null): boolean {
    return (
      this.#mailbox.awaitsTeammate(agentId, taskId, null) ||
      this.#teammateWorksInBackground(agentId, taskId) ||
      this.#hooks.awaitsChannelResult(agentId, taskId, null) ||
      this.#hooks.briefedTaskWorks(agentId, taskId, null) ||
      this.#hooks.workflowRunWorks(agentId, taskId, null)
    );
  }

  #noteSelfStartedNoAnswer(
    agentId: string,
    threadId: string,
    turnId: string,
    source: AgentClient,
    running: RunningTurn,
  ): void {
    if (
      !running.unprompted ||
      !running.acted ||
      !NO_ANSWER_CHECKED_PROVIDERS.has(source.provider) ||
      this.#noUpdateTurns.has(turnId) ||
      this.#continuesQuietTurns(running.continues, []) ||
      this.#conversation.isRoutineSession(threadId) ||
      !this.#noAnswerNoticeThread(agentId, threadId)
    )
      return;
    const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
    const { messages } = this.#conversation.ensureSnapshot(agentId, publicThreadId);
    if (
      messages.some(
        (message) => message.turnId === turnId && (message.id === `${turnId}:plan` || showsOutput(message)),
      ) ||
      this.#awaitsTeammateInOwnLane(agentId, threadId, publicThreadId)
    )
      return;
    if (this.#answerWithNarration(messages, turnId, running.narration)) {
      logger.info("A turn's last narration became its answer.", { agentId, turnId, provider: source.provider });
      return;
    }
    logger.info("A turn that the agent started ended with no answer after its steps.", {
      agentId,
      turnId,
      provider: source.provider,
    });
    if (this.#conversation.isTaskThread(publicThreadId)) {
      this.#addNoAnswerNotice(turnId, source.provider, messages);
      return;
    }
    this.#showNoAnswerAfterSteps(
      agentId,
      turnId,
      { provider: source.provider, model: this.#hooks.turnModel(agentId, turnId), afterTeammateReply: false },
      messages,
    );
  }

  #noAnswerNoticeThread(agentId: string, threadId: string): boolean {
    const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
    return (
      this.#conversation.channelForThread(publicThreadId) === null &&
      (!this.#conversation.isExecutionThread(publicThreadId) || this.#conversation.isTaskThread(publicThreadId))
    );
  }

  #addNoAnswerNotice(
    turnId: string,
    provider: AgentProviderId,
    messages: ConversationMessage[],
    text = sourceText("error.provider.stepsWithoutAnswer", {
      provider: agentProviderDescriptor(provider).displayName,
    }),
  ): string {
    putLine(messages, systemNotice(`${turnId}:no-answer`, NO_ANSWER_NOTICE_ITEM_TYPE, text));
    return text;
  }

  #heldNoAnswerNotice(turnIds: readonly string[]): HeldNoAnswerNotice | undefined {
    return turnIds.map((id) => this.#heldNoAnswerNotices.get(id)).find((notice) => notice !== undefined);
  }

  #showNoAnswerAfterSteps(
    agentId: string,
    turnId: string,
    { provider, model, unfinished }: HeldNoAnswerNotice,
    messages: ConversationMessage[],
  ): void {
    const notice = this.#addNoAnswerNotice(turnId, provider, messages, unfinished?.notice);
    this.#hooks.emitError("agent_error", notice, agentId, {
      causeCode: "empty_answer",
      provider,
      model,
      turnId,
      severity: "warning",
    });
  }

  #showsTextBeforeWake(agentId: string, threadId: string, turnId: string): boolean {
    if (!this.#noAnswerNoticeThread(agentId, threadId)) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (deliveries.length === 0) return this.#lastRequestFromUser(agentId, threadId);
    return deliveries.every(
      ({ delivery, channelId, planContinuation }) =>
        delivery.sender.kind === "user" && channelId === undefined && planContinuation === undefined,
    );
  }

  #lastRequestFromUser(agentId: string, threadId: string): boolean {
    const request = this.#threadSnapshot(agentId, threadId).messages.findLast(
      (message) => message.author === "user" || message.exchange?.direction === "incoming",
    );
    return request?.author === "user" && !request.exchange && !request.routine;
  }

  #settleTextBeforeWake(agentId: string, threadId: string, turnId: string, lastNote: string | null): void {
    const { messages } = this.#threadSnapshot(agentId, threadId);
    let settled = false;
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (!message || message.turnId !== turnId || !isTextBeforeWake(message)) continue;
      messages[index] = { ...message, itemType: "final_answer" };
      settled = true;
    }
    if (!settled) return;
    dropEmptyAttempts(messages, turnId);
    if (lastNote !== null && this.#answerWithNarration(messages, turnId, lastNote)) sortConversationMessages(messages);
  }

  #answerAroundBackgroundWork(agentId: string, threadId: string, turnId: string, running: RunningTurn): void {
    if (
      this.#noUpdateTurns.has(turnId) ||
      this.#continuesQuietTurns(running.continues, []) ||
      this.#conversation.isRoutineSession(threadId) ||
      !this.#showsTextBeforeWake(agentId, threadId, turnId)
    )
      return;
    const { messages, threadId: publicThreadId } = this.#threadSnapshot(agentId, threadId);
    if (
      messages.some((message) => message.turnId === turnId && isAgentAnswer(message)) ||
      (running.unprompted && this.#awaitsTeammateInOwnLane(agentId, threadId, publicThreadId))
    )
      return;
    if (this.#answerWithNarration(messages, turnId, running.lastNote))
      logger.info("A Gemini turn around background work kept its last note as its answer.", { agentId, turnId });
  }

  #answerWithNarration(messages: ConversationMessage[], turnId: string, narrationId: string | null): boolean {
    const index = messages.findIndex((message) => message.id === narrationId && message.turnId === turnId);
    const narration = index === -1 ? undefined : messages[index];
    if (narration?.itemType !== "commentary" || !narration.text.trim()) return false;
    messages[index] = { ...narration, itemType: "final_answer" };
    dropEmptyAttempts(messages, turnId);
    return true;
  }

  #mayHoldError(agentId: string, turnId: string, causeCode: CauseCode): boolean {
    return (
      this.#hooks.mayFailOver(agentId, turnId) ||
      (causeCode === "usage_limit" &&
        this.#carriesWork(agentId, turnId, this.#runningTurns.get(turnId)) &&
        this.#hooks.mayContinueOnBackup(agentId, turnId))
    );
  }

  #channelsKeepDeliveries(deliveries: readonly DeliveryContext[], backupWait = false): Effect.Effect<boolean> {
    return Effect.gen({ self: this }, function* () {
      for (const { delivery, channelId } of deliveries)
        if (channelId && !(yield* this.#hooks.requeueChannelDelivery(delivery.id, true, backupWait))) return false;
      return true;
    });
  }

  #noteInterimReplies(agentId: string, threadId: string, requests: readonly DeliveryContext[]): void {
    if (!this.#waitingThreads.has(threadId)) return;
    for (const { delivery } of requests) {
      const replyId = this.#mailbox.lastReplyId(agentId, delivery.messageId);
      if (replyId) keepBounded(this.#interimReplies, delivery.id, replyId);
    }
  }

  #answeredInTurn(agentId: string, turnId: string, delivery: QueueDelivery): boolean {
    return (
      delivery.sender.kind === "agent" &&
      this.#mailbox.hasReplyFromTurn(agentId, turnId, delivery.messageId, delivery.sender.agentId)
    );
  }

  #sentMessagesNote(sent: readonly { recipientAgentIds: string[]; text: string }[]): string {
    if (sent.length === 0) return "";
    const lines = sent.slice(-SENT_MESSAGE_NOTE_LIMIT).map(({ recipientAgentIds, text }) => {
      const names = recipientAgentIds.map((id) => `${this.#store.get(id)?.name ?? "agent"} (${id})`).join(", ");
      return `- To ${names}: ${redactText(text).slice(0, SENT_MESSAGE_TEXT_LIMIT)}`;
    });
    return `Messages that this turn already sent with openbot.send_message. Do not send them again:\n${lines.join("\n")}`;
  }

  #carriesWork(agentId: string, turnId: string, running: { acted: boolean } | undefined): boolean {
    return (
      running !== undefined &&
      (running.acted ||
        this.#mailbox
          .findDeliveriesByTurn(agentId, turnId)
          .some((context) => context.resumeAfterUsageLimit !== undefined))
    );
  }

  #backgroundWork(
    agentId: string,
    turnId: string,
    snapshot: ConversationSnapshot,
    running: Pick<RunningTurn, "reports" | "continues" | "taskReports">,
  ): { deliveries: DeliveryContext[]; continuations: Map<string, UsageLimitContinuation> } | null {
    const reports = new Map<string, string[]>();
    for (const [subagentId, earlier] of running.reports) {
      const subagent = snapshot.messages
        .find((message) => message.id === `${earlier}:subagents`)
        ?.subagents?.find((candidate) => candidate.id === subagentId);
      if (!subagent) continue;
      const text = subagent.steps.findLast((step) => step.kind === "text")?.text ?? null;
      const report = subagent.status === "completed" ? text : (subagent.error ?? text);
      const line = `Background subagent "${subagent.title}" ${subagent.status}${report ? `: ${report}` : "."}`;
      reports.set(earlier, [...(reports.get(earlier) ?? []), this.#hooks.redactMcp(line)]);
    }
    for (const origin of new Set(running.continues)) {
      const lines = (running.taskReports.get(origin) ?? []).map((line) => this.#hooks.redactMcp(line));
      reports.set(origin, [...(reports.get(origin) ?? []), ...lines]);
    }
    return this.#continuationsOf(agentId, reports, turnId);
  }

  #continuationsOf(
    agentId: string,
    reports: ReadonlyMap<string, readonly string[]>,
    endedTurnId: string | null,
  ): { deliveries: DeliveryContext[]; continuations: Map<string, UsageLimitContinuation> } | null {
    const deliveries: DeliveryContext[] = [];
    const continuations = new Map<string, UsageLimitContinuation>();
    for (const [earlier, lines] of reports) {
      const { requests, turns } = this.#requestsBehindTurn(agentId, earlier);
      for (const context of requests) {
        if (context.channelId !== undefined || context.delivery.sender.kind === "routine") continue;
        const known = continuations.get(context.delivery.id);
        const interimReplyId = this.#interimReplyId(agentId, context);
        if (!known) deliveries.push(context);
        continuations.set(context.delivery.id, {
          turnId: known?.turnId ?? earlier,
          previousTurnIds: [
            ...new Set([
              ...(known?.previousTurnIds ?? [context.delivery.turnId ?? earlier]),
              ...turns,
              ...(endedTurnId === null ? [] : [endedTurnId]),
            ]),
          ],
          workSteps: [known?.workSteps, ...lines].filter(Boolean).join("\n\n").slice(-6000),
          ...(interimReplyId ? { interimReplyId } : {}),
        });
      }
    }
    return deliveries.length > 0 ? { deliveries, continuations } : null;
  }

  #interimReplyId(agentId: string, { delivery, resumeAfterUsageLimit }: DeliveryContext): string | undefined {
    const lastReplyId = this.#mailbox.lastReplyId(agentId, delivery.messageId);
    const interim = [this.#interimReplies.get(delivery.id), resumeAfterUsageLimit?.interimReplyId];
    return interim.includes(lastReplyId) ? lastReplyId : undefined;
  }

  readonly moveBackgroundWork = Effect.fn("TurnLifecycle.moveBackgroundWork")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    work: readonly UnfinishedBackgroundWork[],
  ) {
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    let continues = false;
    for (const { origin, note } of work) {
      const text = this.#hooks.redactMcp(note);
      const found = origin === null ? null : this.#continuationsOf(agentId, new Map([[origin, [text]]]), null);
      const unanswered = (found?.deliveries ?? []).flatMap(({ delivery, resumeAfterUsageLimit: earlier }) => {
        const continuation = found?.continuations.get(delivery.id);
        if (!continuation) return [];
        const previousTurnIds = [...new Set([...(earlier?.previousTurnIds ?? []), ...continuation.previousTurnIds])];
        const answered = delivery.sender.kind === "agent" && this.#mailbox.hasReplyFrom(agentId, delivery.messageId);
        if (answered && !continuation.interimReplyId) return [];
        const outcome = earlier?.outcome ? { outcome: earlier.outcome } : {};
        return [{ deliveryId: delivery.id, continuation: { ...continuation, previousTurnIds, ...outcome } }];
      });
      if (unanswered.length === 0) {
        const earlier = this.#movedWorkNotes.get(snapshot.threadId ?? threadId)?.text;
        keepBounded(this.#movedWorkNotes, snapshot.threadId ?? threadId, {
          agentId,
          text: earlier ? `${earlier}\n${text}` : text,
        });
        continue;
      }
      for (const { deliveryId, continuation } of unanswered) {
        yield* this.#mailbox.requeueRefused(deliveryId, continuation, true, true, true).pipe(toTurnOperationFailed);
        this.#mailboxSync.syncDeliveryMessage(snapshot, deliveryId);
        continues = true;
      }
    }
    this.#conversation.emitConversation(snapshot);
    this.#emitQueueOrRetry(agentId);
    return continues;
  }, Effect.uninterruptible).bind(this);

  readonly keepAnsweredInChat = Effect.fn("TurnLifecycle.keepAnsweredInChat")(
    function* (this: TurnLifecycle, agentId: string, threadId: string, taskId: string | null) {
      const kept = yield* this.#mailbox.keepAnsweredInChat(agentId, taskId).pipe(toTurnOperationFailed);
      if (kept.length === 0) return;
      const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
      for (const deliveryId of kept) this.#mailboxSync.syncDeliveryMessage(snapshot, deliveryId);
      this.#conversation.emitConversation(snapshot);
      this.#emitQueueOrRetry(agentId);
    },
    (keep, agentId) =>
      keep.pipe(
        Effect.catch(({ cause }) =>
          Effect.sync(() => logger.warn("Could not keep an answered message in its chat.", { agentId, error: cause })),
        ),
      ),
    Effect.uninterruptible,
  ).bind(this);

  requestsBehindSelfStartedTurn(agentId: string, turnId: string): DeliveryContext[] {
    const running = this.#runningTurns.get(turnId);
    if (!running?.unprompted) return [];
    const origins = new Set([...running.reports.values(), ...running.continues]);
    const found = [...origins].map((origin) => this.#requestsBehindTurn(agentId, origin).requests);
    return found.every((requests) => requests.length > 0) ? found.flat() : [];
  }

  #requestsBehindTurn(agentId: string, turnId: string): { requests: DeliveryContext[]; turns: string[] } {
    const requests: DeliveryContext[] = [];
    const turns = new Set<string>();
    let pending = [turnId];
    while (pending.length > 0 && turns.size < REQUEST_SEARCH_TURN_LIMIT) {
      const origins: string[] = [];
      for (const candidate of pending) {
        if (turns.has(candidate)) continue;
        turns.add(candidate);
        const found = this.#mailbox.completedDeliveriesOfTurn(agentId, candidate);
        if (found.length > 0) requests.push(...found);
        else origins.push(...(this.#selfStartedOrigins.get(candidate)?.origins ?? []));
      }
      pending = origins;
    }
    return { requests, turns: [...turns] };
  }

  #routineBackgroundOrigin(agentId: string, threadId: string, params: unknown): string | null {
    const origin = getString(params, "backgroundOrigin");
    return origin && this.#hooks.isRoutineThread(this.#conversation.publicThreadId(agentId, threadId)) ? origin : null;
  }

  #noteSelfStartedOrigins(turnId: string, origins: readonly string[]): void {
    const startedAt = this.#selfStartedOrigins.get(turnId)?.startedAt ?? new Date().toISOString();
    this.#selfStartedOrigins.delete(turnId);
    if (origins.length === 0) return;
    this.#selfStartedOrigins.set(turnId, { origins, startedAt, state: "open" });
    for (const oldest of this.#selfStartedOrigins.keys()) {
      if (this.#selfStartedOrigins.size <= SELF_STARTED_ORIGIN_LIMIT) break;
      this.#selfStartedOrigins.delete(oldest);
    }
  }

  selfStartedAfter(turnIds: ReadonlySet<string>): { turnId: string; startedAt: string }[] {
    const known = new Set(turnIds);
    return [...this.#selfStartedOrigins].flatMap(([turnId, { origins, startedAt, state }]) => {
      if (state === "stopped" || !origins.every((origin) => known.has(origin))) return [];
      known.add(turnId);
      return [{ turnId, startedAt }];
    });
  }

  selfStartedTurnOpen(turnId: string): boolean {
    return (
      this.#selfStartedOrigins.get(turnId)?.state === "open" &&
      (this.#runningTurns.has(turnId) || this.#completingTurns.has(turnId))
    );
  }

  #emitTurnCompleted(event: Extract<AgentEvent, { type: "turn-completed" }>): void {
    const selfStarted = this.#selfStartedOrigins.get(event.turnId);
    if (selfStarted) selfStarted.state = event.status === "completed" ? "completed" : "stopped";
    if (event.status === "completed" && !event.endReason && !this.#handledCommandTurns.has(event.turnId))
      this.#hooks.modelAnswered(event.agentId, event.threadId, event.turnId);
    this.#hooks.emit(event);
  }

  routineDeliveryBehindTurn(agentId: string, turnId: string): string | undefined {
    const own = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    const behind = own.length > 0 ? own : this.#requestsBehindTurn(agentId, turnId).requests;
    const sources = new Set(
      behind.map(({ delivery }) => (delivery.sender.kind === "routine" ? delivery.id : this.#routineRequest(delivery))),
    );
    return sources.size === 1 ? sources.values().next().value : undefined;
  }

  #withSpendReset(turnId: string, failure: HeldProviderError): HeldProviderError {
    const spendReset = this.#sideThreadSpendResets.get(turnId);
    return spendReset === undefined ? failure : { ...failure, spendReset };
  }

  #failureFlags(failover: HeldProviderError) {
    const resetDelayMs = providerResetDelayMs(failover.message, failover.retryAfterMs);
    const { causeCode, provider } = failover.context;
    return {
      resetDelayMs,
      spent:
        (failover.quiet === true && resetDelayMs === null && isBalanceDiagnostic(failover.message)) ||
        isGeminiKeyCreditsDepleted(provider, failover.message),
      refused: causeCode === "authentication",
      notOffered: causeCode === "model_not_found" && provider === "claude",
      unlicensed: isLastingGeminiRefusal(provider, failover.message),
      usageLimit: causeCode === "usage_limit",
    };
  }

  #spentWindowReset(
    agentId: string,
    model: string | null,
    run: RunAccount | undefined,
    failover: HeldProviderError,
  ): Effect.Effect<number | null> {
    if (failover.spendReset !== undefined) return Effect.succeed(failover.spendReset);
    const { spent, refused, notOffered } = this.#failureFlags(failover);
    return spent && !refused && !notOffered
      ? this.#usageLimits.spentWindowReset(agentId, model, run)
      : Effect.succeed(null);
  }

  readonly #markFailed = Effect.fn("TurnLifecycle.markFailed")(function* (
    this: TurnLifecycle,
    agentId: string,
    model: string | null,
    run: RunAccount | undefined,
    failover: HeldProviderError,
    windowReset: number | null,
    turn: RunningTurn | undefined,
  ) {
    if (turn?.credentialReplaced) return;
    const datedSpend = failover.spendReset !== undefined;
    if (windowReset !== null)
      yield* this.#usageLimits.reached(
        agentId,
        windowReset,
        model,
        run,
        false,
        !datedSpend,
        datedSpend ? failover.message : null,
        [],
        datedSpend,
      );
    else {
      const { resetDelayMs, spent, refused, notOffered, unlicensed, usageLimit } = this.#failureFlags(failover);
      const { causeCode, provider } = failover.context;
      this.#usageLimits.failed(
        agentId,
        model,
        resetDelayMs,
        spent,
        refused,
        notOffered,
        failover.message,
        unlicensed,
        usageLimit,
        run,
        isRefusedGeminiToken(provider, failover.message) ? "authentication" : causeCode,
      );
      const balanceEmpty = resetDelayMs === null && (spent || causeCode === "billing");
      this.#usageLimits.refused(agentId, causeCode, balanceEmpty, model, run);
    }
    if (turn) turn.ownFailureAt = Date.now();
  });

  #noteEvent(params: unknown): { threadId: string | null; agentId: string | undefined } {
    const threadId = getString(params, "threadId");
    const agentId = threadId ? this.#conversation.agentForThread(threadId) : undefined;
    if (agentId) this.#lastEventAt.set(agentId, Date.now());
    const eventTurn = this.#runningTurns.get(getString(params, "turnId") ?? "");
    if (eventTurn) eventTurn.lastEventAt = Date.now();
    return { threadId, agentId };
  }

  handleStreamingDelta(notification: AppServerNotification): void {
    perfCount("turn.streamingDelta");
    const params = notification.params;
    const { threadId, agentId } = this.#noteEvent(params);
    if (!threadId || !agentId) return;
    const turnId = getString(params, "turnId");
    const itemId = shortMessageId(getString(params, "itemId") ?? "");
    const delta = notification.method === "item/reasoning/summaryPartAdded" ? "\n\n" : getString(params, "delta");
    if (
      !turnId ||
      !itemId ||
      delta === null ||
      this.#endedTurns.has(turnId) ||
      this.#compaction.isCompactionTurn(threadId, turnId)
    )
      return;
    this.#capacityNotices.delete(turnId);
    this.#retryNotices.delete(turnId);
    this.#itemTurns.set(itemId, turnId);
    const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
    this.#clearRetryWait(agentId, threadId, turnId);
    const snapshot = this.#conversation.ensureSnapshot(agentId, publicThreadId);
    const held = this.#heldQuietAnswers.get(turnId)?.get(itemId)?.message;
    let message = held ?? snapshot.messages.findLast((candidate) => candidate.id === itemId);
    const fresh = message === undefined;
    if (!message) {
      message = newAssistantMessage(itemId, turnId);
      snapshot.messages.push(message);
    }
    if (!this.#isClaudeReasoning(turnId, itemId))
      this.#markProduced(
        turnId,
        notification.method === "item/agentMessage/delta" && delta.trim() !== "" && message.itemType !== "commentary",
        delta.trim() !== "",
      );
    this.#traces.observe(
      turnId,
      itemId,
      notification.method.startsWith("item/reasoning/") || message.itemType === "commentary" ? "reasoning" : "message",
      { completed: false },
    );
    if (notification.method.startsWith("item/reasoning/")) {
      if (message.itemType !== "commentary") {
        message.itemType = "commentary";
        this.#conversation.emitConversation(snapshot);
      }
      if (notification.method === "item/reasoning/summaryPartAdded" && !message.text) return;
    }
    const {
      text,
      delta: shown,
      rewritten,
    } = this.#replyMask.appendDelta({ agentId, threadId, turnId }, itemId, message.text, delta);
    if (rewritten) this.#deltas.flush(`${threadId}:${turnId}:${itemId}`);
    message.text = text;
    message.status = "streaming";
    if (
      (held !== undefined || notification.method === "item/agentMessage/delta") &&
      this.#holdsQuietAnswer(agentId, threadId, publicThreadId, turnId, snapshot, message, fresh)
    )
      return;
    if (held !== undefined || rewritten) {
      this.#conversation.emitConversation(snapshot);
      return;
    }
    this.#deltas.buffer({
      agentId,
      externalThreadId: threadId,
      publicThreadId,
      turnId,
      messageId: itemId,
      text: shown,
      createdAt: message.createdAt,
      ...(message.itemType === undefined ? {} : { itemType: message.itemType }),
    });
  }

  #showFinishedReplies(replies: readonly FinishedReply[]): void {
    for (const reply of replies) this.#showFinishedReply(reply);
  }

  #showFinishedReply(reply: FinishedReply): void {
    const publicThreadId = this.#conversation.publicThreadId(reply.agentId, reply.threadId);
    const snapshot = this.#conversation.ensureSnapshot(reply.agentId, publicThreadId);
    const index = snapshot.messages.findIndex((candidate) => candidate.id === reply.messageId);
    const message = index === -1 ? undefined : snapshot.messages[index];
    if (!message || message.text === reply.text) return;
    this.#deltas.flush(`${reply.threadId}:${reply.turnId}:${reply.messageId}`);
    snapshot.messages[index] = { ...message, text: reply.text };
    this.#conversation.emitConversation(snapshot);
  }

  #holdsQuietAnswer(
    agentId: string,
    threadId: string,
    snapshotThreadId: string,
    turnId: string,
    snapshot: ConversationSnapshot,
    message: ConversationMessage,
    fresh: boolean,
  ): boolean {
    const answers = this.#heldQuietAnswers.get(turnId);
    const held = answers?.has(message.id) === true;
    const hold =
      (held || fresh) &&
      this.#runningTurns.has(turnId) &&
      this.#mayBecomeQuietAnswer(agentId, threadId, turnId, message.text);
    if (hold && !held) {
      const index = snapshot.messages.indexOf(message);
      const previousId = snapshot.messages[index - 1]?.id;
      if (index >= 0) snapshot.messages.splice(index, 1);
      this.#heldQuietAnswers.set(
        turnId,
        (answers ?? new Map()).set(message.id, { agentId, snapshotThreadId, message, previousId }),
      );
    } else if (!hold && held) {
      const previousId = answers?.get(message.id)?.previousId;
      answers?.delete(message.id);
      if (answers?.size === 0) this.#heldQuietAnswers.delete(turnId);
      putBack(snapshot.messages, message, previousId);
    }
    return hold;
  }

  #mayBecomeQuietAnswer(agentId: string, threadId: string, turnId: string, text: string): boolean {
    const marker = mayBecomeNoUpdateAnswer(text);
    const noResponse = mayBecomeNoResponseRequestedAnswer(text);
    const lookalike = mayBecomeRoutineNoUpdateLookalike(text);
    const callText = mayBecomeNoUpdateCallText(text);
    if (!marker && !noResponse && !lookalike && !callText) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (noResponse && selfStartedTurn(this.#runningTurns.get(turnId), deliveries)) return true;
    if (!marker && !noResponse && !lookalike) return this.#callTextEndsRun(agentId, threadId, deliveries);
    if (marker && answersPersonInChat(deliveries)) return true;
    return (
      (marker || routineRunTurn(deliveries)) &&
      this.#quietRoutineTurn(agentId, threadId, deliveries, this.#noUpdateTurns.has(turnId))
    );
  }

  #mayAskAgain(deliveries: readonly DeliveryContext[]): boolean {
    return (
      deliveries.some(({ delivery }) => !this.#askedAgain.has(delivery.id)) &&
      deliveries.every(
        ({ delivery, planContinuation, resumeAfterUsageLimit, restartedResult }) =>
          delivery.sender.kind === "user" &&
          !this.#refusedRetries.has(delivery.id) &&
          this.#mailbox.messagingOrigin(delivery.id) === null &&
          !isSlashCommand(delivery.text) &&
          planContinuation === undefined &&
          resumeAfterUsageLimit === undefined &&
          restartedResult === undefined,
      )
    );
  }

  #callTextEndsRun(agentId: string, threadId: string | null, deliveries: readonly DeliveryContext[]): boolean {
    return (
      routineRunTurn(deliveries) &&
      deliveries.every(({ delivery }) => this.#hooks.noUpdateCallTextEndsRun(delivery.id)) &&
      this.#quietRoutineTurn(agentId, threadId, deliveries)
    );
  }

  endsQuietWithCallText(threadId: string, turnId: string, answer: string): boolean {
    if (!isNoUpdateCallText(answer) || this.#reportsFailure(turnId)) return false;
    const agentId = this.#conversation.agentForThread(threadId);
    return (
      agentId !== undefined &&
      this.#callTextEndsRun(agentId, threadId, this.#mailbox.findDeliveriesByTurn(agentId, turnId))
    );
  }

  #hasNothingToAdd(
    agentId: string,
    threadId: string,
    turnId: string,
    snapshot: ConversationSnapshot,
    deliveries: readonly DeliveryContext[],
  ): boolean {
    return (
      deliveries.length === 0 ||
      deliveries.every(({ delivery }) => this.#quietTeammateTurnDelivery(delivery)) ||
      deliveries.every(({ delivery }) => this.#mailbox.answersHandledRequest(delivery.id)) ||
      deliveries.every(({ delivery }) => this.#mailbox.isAgentSetupDelivery(delivery.id)) ||
      deliveries.every((delivery) => this.#endsWithoutReply(agentId, delivery)) ||
      deliveries.every(replaysStartedResult) ||
      this.#quietResultTurn(snapshot, turnId, deliveries) ||
      this.#continuesOnlyClosedWaits(deliveries) ||
      this.#ownTaskReports(deliveries) ||
      this.#hooks.hasOpenWait(
        agentId,
        deliveries.map(({ delivery }) => delivery.id),
      ) ||
      (deliveries.every(({ delivery }) => teammateReply(delivery)) &&
        this.#awaitsTeammateInOwnLane(agentId, threadId, snapshot.threadId))
    );
  }

  judgeUnfinishedReply(threadId: string, turnId: string, reply: string, notice: string): "keep" | "check" | "fail" {
    const running = this.#runningTurns.get(turnId);
    if (!running) return "fail";
    const { agentId } = running;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (this.#hasNothingToAdd(agentId, threadId, turnId, this.#threadSnapshot(agentId, threadId), deliveries))
      return "keep";
    return this.#holdUnfinishedReply(running, turnId, deliveries, { reply, notice }) ? "check" : "fail";
  }

  #holdUnfinishedReply(
    { agentId, client, threadId }: RunningTurn,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    unfinished: { reply: string; notice: string },
  ): boolean {
    const taskId = this.#taskForThread(agentId, threadId);
    if (
      this.#hooks.checkFinish === undefined ||
      this.#hooks.skipsFinishCheck?.(agentId, taskId) === true ||
      !this.#continuesAlone(agentId) ||
      !this.#noAnswerNoticeThread(agentId, threadId)
    )
      return false;
    if (
      routineRunTurn(deliveries) ||
      this.#planContinues(agentId, taskId, turnId, deliveries, unfinished.reply) === "no"
    )
      return false;
    const fromUser = deliveries.every(({ delivery }) => delivery.sender.kind === "user");
    const checked = fromUser
      ? deliveries.some(({ planContinuation }) => planContinuation !== undefined) ||
        usedToolsInRecentRequests(this.#threadSnapshot(agentId, threadId).messages)
      : this.#userRequestOfReplies(agentId, deliveries, this.#hooks.reportBriefs(agentId)) !== null;
    if (!checked) return false;
    keepBounded(this.#heldNoAnswerNotices, turnId, {
      provider: client.provider,
      model: this.#hooks.turnModel(agentId, turnId),
      afterTeammateReply: !fromUser,
      unfinished,
    });
    return true;
  }

  #releaseQuietAnswers(turnId: string): void {
    const answers = this.#heldQuietAnswers.get(turnId);
    if (!answers) return;
    this.#heldQuietAnswers.delete(turnId);
    for (const { agentId, snapshotThreadId, message, previousId } of [...answers.values()].reverse()) {
      const snapshot = this.#conversation.ensureSnapshot(agentId, snapshotThreadId);
      if (!snapshot.messages.some((candidate) => candidate.id === message.id))
        putBack(snapshot.messages, message, previousId);
    }
  }

  readonly handleNotification: (
    notification: AppServerNotification,
    source: AgentClient,
  ) => Effect.Effect<void, ProviderOperationFailed> = Effect.fn("TurnLifecycle.handleNotification")(function* (
    this: TurnLifecycle,
    notification: AppServerNotification,
    source: AgentClient,
  ) {
    if (isStreamingDelta(notification.method)) {
      this.handleStreamingDelta(notification);
      return;
    }
    const params = notification.params;
    const { threadId, agentId } = this.#noteEvent(params);

    if (
      threadId &&
      agentId &&
      ["turn/started", "thread/tokenUsage/updated", "openbot/usage", "model/rerouted"].includes(notification.method)
    ) {
      if (notification.method === "openbot/usage" && isRecord(params) && typeof params.turnId === "string")
        this.#traces.observeModelRequests(params.turnId, params.modelRequests);
      const usage = this.#usageSession(agentId, threadId, source);
      if (usage) {
        if (notification.method === "turn/started") usage.agent = onStartedModel(usage.agent, params);
        try {
          collectProviderUsage(this.#store.database.usage, usage.agent, usage.session, notification.method, params);
        } catch {
          this.#hooks.emitError("usage_collection_failed", new Error("Usage data could not be saved."), agentId);
        }
        if (notification.method === "turn/started" && "threadId" in usage.session)
          this.#recordSessionModel(usage.agent, usage.session);
      }
    }
    if (threadId && notification.method === source.modelResponseSignal?.(threadId)?.method)
      for (const turn of this.#runningTurns.values())
        if (turn.threadId === threadId && turn.client === source) turn.modelResponses += 1;
    if (threadId && !agentId && notification.method === "thread/tokenUsage/updated")
      this.#collectCodexChildUsage(threadId, params, source);
    if (threadId && agentId && MODEL_ANSWERED_METHODS.has(notification.method)) {
      const turnId = getString(params, "turnId") ?? "";
      const running = this.#runningTurns.get(turnId);
      if (running && !repeatsTokenCount(running, params)) this.#clearRetryWait(agentId, threadId, turnId);
    }

    switch (notification.method) {
      case "account/login/completed": {
        yield* this.#providers.completeCodexLogin(params, source, decodeAccountLoginCompletedResult);
        return;
      }
      case "turn/started": {
        if (threadId && !agentId && source.provider === "codex") {
          const childTurnId = getString(getRecord(params, "turn"), "id");
          if (childTurnId) this.#startCodexChild(threadId, childTurnId, source);
          return;
        }
        if (!threadId || !agentId) return;
        this.#promptSuggestions.withdraw(threadId);
        const turn = getRecord(params, "turn");
        const turnId = getString(turn, "id");
        if (!turnId) return;
        if (this.#compaction.claimTurn(agentId, threadId, turnId)) return;
        this.forgetEnded(turnId);
        this.#compaction.beginTurn(threadId);
        const unprompted = isRecord(params) && params.unprompted === true;
        const laneId = this.#laneForThread(agentId, threadId);
        const starting = unprompted
          ? undefined
          : (
              this.#mailbox.findDeliveriesByTurn(agentId, turnId)[0] ??
              this.#mailbox.startingDeliveryForAgent(agentId, laneId)
            )?.delivery;
        const sentAt = starting ? Date.parse(starting.createdAt) : Number.NaN;
        const start = starting ? (this.#deliveryStarts.get(starting.id) ?? null) : null;
        for (const [id, candidate] of this.#deliveryStarts) if (candidate === start) this.#deliveryStarts.delete(id);
        this.#attention.takeUserDecline(agentId, threadId);
        const owner = this.#store.get(agentId);
        const startedBy =
          owner && source.onRunner
            ? this.#hooks.threadAgent(owner, this.#conversation.publicThreadId(agentId, threadId))
            : owner;
        if (startedBy?.runnerId) keepBounded(this.#runnerAccounts, turnId, runAccountOf(startedBy));
        const backgroundOrigin = unprompted ? this.#routineBackgroundOrigin(agentId, threadId, params) : null;
        this.#runningTurns.set(turnId, {
          client: source,
          agentId,
          threadId,
          startedAt: Date.now(),
          sentAt: Number.isFinite(sentAt) ? sentAt : null,
          start,
          firstOutputAt: null,
          produced: false,
          wroteOutput: false,
          acted: false,
          carriedHistory: false,
          workedBesidesReaction: false,
          workedBesidesStepList: false,
          compacted: false,
          handoffCompactions: 0,
          toolsSinceCompaction: new Set(),
          startedBackgroundWork: false,
          narration: null,
          lastNote: null,
          workedAfterNote: false,
          narrationStepKnown: false,
          narrationOpenTools: new Set(),
          narrationLaterTools: new Set(),
          openTools: new Map(),
          waitingResultRefusals: 0,
          waitLines: new Map(),
          timedWaits: new Set(),
          modelResponses: 0,
          lastToolResponse: 0,
          lastProgress: null,
          openMcpTools: new Map(),
          failureReports: new Set(),
          readFiles: [],
          lastEventAt: Date.now(),
          ownFailureAt: null,
          unprompted,
          startedOn: startedBy ? { ...runAccountOf(startedBy), model: onStartedModel(startedBy, params).model } : null,
          reports: new Map(),
          continues: backgroundOrigin
            ? [backgroundOrigin]
            : unprompted
              ? getArray(params, "continues").filter(isString)
              : [],
          backgroundOrigin,
          taskReports: unprompted ? startedTaskReports(params) : new Map(),
          toolNotes: new Set(),
        });
        this.#traces.begin(turnId, new Date().toISOString(), source.provider);
        const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
        const reportsKey = `${agentId}\u0000${publicThreadId}`;
        const reports = this.#unreadReports.get(reportsKey);
        this.#unreadReports.delete(reportsKey);
        const started = this.#runningTurns.get(turnId);
        if (started && reports && unprompted) started.reports = reports;
        if (started?.unprompted) this.#noteSelfStartedOrigins(turnId, started.continues);
        const snapshot = this.#conversation.ensureSnapshot(agentId, publicThreadId);
        snapshot.activeTurnId = turnId;
        if (laneId === null || laneId === MESSAGING_LANE) {
          this.#failedTurns.delete(agentId);
          this.#limitFailures.delete(agentId);
        }
        const origin = starting?.sender.kind ?? "unknown";
        if (!unprompted) {
          const association = Deferred.makeUnsafe<void, TurnOperationFailed>();
          this.#turnAssociations.set(turnId, association);
          yield* Effect.gen({ self: this }, function* () {
            const exit = yield* Effect.exit(this.#associateStartedTurn(agentId, laneId, turnId, snapshot));
            yield* Deferred.done(association, exit);
            if (this.#turnAssociations.get(turnId) === association) this.#turnAssociations.delete(turnId);
          }).pipe(Effect.forkIn(this.#scope, { startImmediately: true }));
        } else {
          const moved = yield* this.#mailbox.moveSteerToTurn(agentId, turnId).pipe(
            Effect.catch((failure) =>
              Effect.sync(() => {
                this.#hooks.emitError("delivery_turn_association_failed", failure.cause, agentId);
                return false;
              }),
            ),
          );
          if (moved) {
            this.#mailboxSync.syncDeliveryMessage(snapshot, turnId);
            this.#mailboxSync.syncMailboxMessages(snapshot);
          }
        }
        if (this.hasEnded(turnId)) return;
        const workspace = this.#store.get(agentId)?.workspacePath;
        if (workspace) yield* this.#instructions.startTurn(agentId, turnId, workspace);
        if (this.hasEnded(turnId)) {
          this.#instructions.dropTurn(agentId, turnId);
          return;
        }
        if (starting) this.#noteGreetingTurn(turnId, [starting.id]);
        this.#hooks.emit({ type: "turn-started", agentId, threadId: publicThreadId, turnId, origin });
        this.#conversation.emitConversation(snapshot, "turn.started", { turnId });
        if (source.provider === "codex" && this.#hooks.approvalsReviewer(source) !== USER_APPROVALS_REVIEWER)
          this.#tellAutoReviewRequired(agentId, turnId);
        return;
      }
      case "item/started":
      case "item/completed": {
        if (threadId && !agentId) {
          this.#applyCodexChildItem(threadId, getRecord(params, "item"));
          return;
        }
        if (!threadId || !agentId) return;
        const turnId = getString(params, "turnId");
        const reported = withShortItemId(getRecord(params, "item"));
        if (!turnId || !reported) return;
        const sentDuringWork =
          reported.beforeWake === true ||
          (source.provider === "codex" && reported.type === "agentMessage" && reported.delivery === "async");
        const showsText = sentDuringWork && this.#showsTextBeforeWake(agentId, threadId, turnId);
        if (reported.keptNote === true && !showsText) return;
        const item: DynamicRecord = showsText
          ? { ...reported, phase: TEXT_BEFORE_WAKE_ITEM_TYPE }
          : source.provider === "claude"
            ? this.#withSavedNoteId(agentId, threadId, reported)
            : source.provider === "codex" && notification.method === "item/completed" && isAnswerWithoutPhase(reported)
              ? { ...reported, phase: "final_answer" }
              : reported;
        if (notification.method === "item/completed" && source.provider === "codex") {
          this.#noteToolView(source, threadId, turnId, item);
          this.soundFiles.note(agentId, item);
          const mcpCall = codexMcpCallResult(item);
          if (mcpCall) this.#hooks.noteMcpCall(threadId, mcpCall.server, mcpCall.failed);
        }
        const keyAnswer = notification.method === "item/completed" ? mcpSavedKeyAnswer(source.provider, item) : null;
        if (keyAnswer) this.#hooks.noteMcpKeyAnswer(source.provider, threadId, keyAnswer.toolName, keyAnswer.refused);
        const workspace = this.#store.get(agentId)?.workspacePath;
        if (notification.method === "item/completed" && item.status === "completed" && workspace) {
          const written = writesFiles(item) ? getArray(params, "filePaths").filter(isString) : [];
          if (written.length > 0) yield* this.#instructions.agentWrote(agentId, workspace, written);
          else if (runsCommand(item) && writesInstructionFile(commandLine(item), workspace))
            yield* this.#instructions.agentRanCommand(agentId, workspace);
        }
        this.fileHistory.record(
          agentId,
          this.#conversation.publicThreadId(agentId, threadId),
          [...getArray(params, "filePaths"), ...fileChangePaths(item), ...shellReadPaths(item)],
          [...getArray(params, "folderPaths"), ...shellWorkFolders(item)],
        );
        if (notification.method === "item/completed" && source.provider === "codex" && codexAppNeedsAutoReview(item)) {
          const agent = this.#store.get(agentId);
          if (agent && codexSandboxMode(agent) === "danger-full-access") {
            this.#hooks.emitError("mcp_app_auto_review", sourceText("error.backend.mcpAppAutoReview"), agentId);
            this.#steerToolNote(source, threadId, turnId, "access", APP_ACCESS_NOTE);
          }
        }
        const itemId = getString(item, "id");
        if (itemId) this.trackItem(itemId, turnId);
        if (itemId && item.failureReport === true) this.#runningTurns.get(turnId)?.failureReports.add(itemId);
        const running = this.#runningTurns.get(turnId);
        if (running && item.type === "userMessage" && carriesHandoff(item)) running.carriedHistory = true;
        if (running)
          running.readFiles = newestFiles(running.readFiles, readFilePaths(item, getArray(params, "filePaths")));
        if (
          item.type !== "userMessage" &&
          (notification.method !== "item/completed" || !isEmptyAnswer(item)) &&
          !this.#isClaudeReasoning(turnId, itemId)
        ) {
          const acted = isRepeatedWork(item);
          if (running && acted && item.type !== "agentMessage") running.ranStep = true;
          if (running && acted && !isStepListTool(item.name)) running.workedBesidesStepList = true;
          this.#markProduced(
            turnId,
            acted,
            acted,
            acted && isUserReactionCall(item),
            item.type !== "contextCompaction",
          );
        }
        if (
          running?.narration &&
          !running.narrationStepKnown &&
          !(itemId !== null && running.narrationOpenTools.has(itemId))
        ) {
          const step = channelNoteStep(item);
          if (step === "result") this.#keepChannelResultNote(turnId, running.narration);
          if (step !== null) running.narrationStepKnown = true;
        }
        if (running && item.type === "agentMessage" && item.phase === "commentary") {
          if (
            notification.method === "item/completed" &&
            itemId !== null &&
            isNarrationItemId(itemId, source.provider) &&
            isString(item.text) &&
            item.text.trim()
          ) {
            running.narration = itemId;
            running.lastNote = itemId;
            running.workedAfterNote = false;
            running.narrationStepKnown = false;
            running.narrationOpenTools = new Set(running.openTools.keys());
            running.narrationLaterTools.clear();
          }
        } else if (running && isRepeatedWork(item)) {
          const completed = notification.method === "item/completed";
          if (!keepsNarration(item, completed) && !waitsForStepEnd(running, item, completed)) running.narration = null;
          if (!(itemId !== null && running.narrationOpenTools.has(itemId)) && !keepsChannelNote(item, completed))
            running.workedAfterNote = true;
        }
        if (running && notification.method === "item/completed" && isTextAnswerItem(item)) running.lastNote = null;
        if (item.type === "contextCompaction") {
          if (running) running.compacted = true;
          if (this.#conversation.openClientFor(threadId) !== source) return;
          if (notification.method === "item/started") this.#observedCompactions.set(threadId, turnId);
          else this.#observedCompactions.delete(threadId);
          if (
            notification.method === "item/started" &&
            source.contextCompaction === "events" &&
            this.#runningTurns.has(turnId) &&
            !this.#compaction.isCompactionTurn(threadId, turnId)
          ) {
            if (this.#compaction.repeatsCompaction(threadId, this.#audioTrimLimit(agentId, threadId, turnId, source)))
              this.#stopCompactionLoop(
                agentId,
                threadId,
                turnId,
                source,
                this.#loopStopMessage(agentId, threadId, turnId, source),
              );
            else this.#armCompactionDeadline(agentId, threadId, turnId, source);
          } else this.#clearCompactionDeadline(threadId);
          if (!this.#compaction.isCompactionTurn(threadId, turnId))
            this.#compaction.observeCompaction(
              threadId,
              notification.method === "item/completed" ? "completed" : "running",
            );
          if (notification.method === "item/completed") {
            this.#compaction.markCompacted(threadId, itemDurationMs(item));
          }
          return;
        }
        if (this.#compaction.isCompactionTurn(threadId, turnId)) return;
        if (notification.method === "item/completed" && itemId) {
          this.#deltas.flush(`${threadId}:${turnId}:${itemId}`);
          const loads = skillLoads(item, getArray(params, "filePaths"));
          if (loads.length > 0)
            yield* this.#recordSkillLoads(
              agentId,
              threadId,
              turnId,
              itemId,
              getString(item, "cwd"),
              loads,
              source,
            ).pipe(Effect.forkIn(this.#scope, { startImmediately: true }));
        }
        if (item.type === "collabAgentToolCall") this.#applyCodexSubagents(agentId, threadId, turnId, item, source);
        if (
          item.type === "subAgentActivity" &&
          (notification.method === "item/completed" || item.kind === "started" || item.kind === "interacted")
        )
          this.#applyCodexSubagentActivity(agentId, threadId, turnId, item, source);
        const threadItem = toThreadItem(item);
        if (!threadItem) return;
        yield* this.#applyItem(agentId, threadId, turnId, threadItem, notification.method === "item/completed");
        return;
      }
      case PLAN_UPDATED_METHOD: {
        if (!threadId || !agentId) return;
        const turnId = getString(params, "turnId");
        const plan = planFromNotification(params);
        if (!turnId || !this.#runningTurns.has(turnId)) return;
        if (plan) {
          this.#turnPlanMarks.delete(turnId);
          this.#applyPlan(agentId, threadId, turnId, plan);
        } else if (isRecord(params) && Array.isArray(params.plan)) {
          this.#turnPlanMarks.set(turnId, "cleared");
          this.#clearPlan(agentId, threadId, turnId);
        } else if (isRecord(params) && params.untracked === true) this.#turnPlanMarks.set(turnId, "untracked");
        return;
      }
      case SUBAGENTS_UPDATED_METHOD: {
        if (!threadId || !agentId) return;
        const updated = subagentsFromNotification(params);
        if (!updated) return;
        const ownTurnId = getString(params, "turnId");
        const change = ownTurnId
          ? { turnId: ownTurnId, subagents: updated }
          : this.#resumedSubagents(agentId, threadId, updated);
        if (!change) return;
        const { turnId, subagents } = change;
        const resumed = isRecord(params) && Array.isArray(params.resumed) ? params.resumed.filter(isString) : [];
        const ended = endedSubagentsFromNotification(params);
        const nativeIds = new Set(subagents.map((row) => row.id));
        const delegated = this.#withHiddenRunning(turnId, this.#subagentRows(agentId, threadId, turnId)).filter(
          (row) => row.id.startsWith("delegate:") && !nativeIds.has(row.id),
        );
        const merged =
          delegated.length > 0
            ? (clampConversationSubagents(
                [...subagents, ...delegated].sort(
                  (left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt),
                ),
              ) ?? subagents)
            : subagents;
        this.#applySubagents(agentId, threadId, turnId, merged, {
          resumed: new Set(resumed),
          ended,
          ...(delegated.length > 0 ? { hidden: [...subagents, ...delegated] } : {}),
        });
        if (this.#subagentTurns.get(agentId)?.has(turnId)) this.#subagentThreads.set(turnId, threadId);
        return;
      }
      case "hook/completed": {
        if (source.provider !== "codex" || !threadId || !agentId) return;
        const run = getRecord(params, "run");
        if (run?.eventName !== "userPromptSubmit" || run.status !== "blocked") return;
        const publicId = this.#conversation.publicThreadId(agentId, threadId);
        if (this.#conversation.channelForThread(publicId) === null) return;
        const turnId =
          isRecord(params) && params.turnId === null
            ? this.#conversation.ensureSnapshot(agentId, publicId).activeTurnId
            : getString(params, "turnId");
        const running = turnId ? this.#runningTurns.get(turnId) : undefined;
        if (running?.client !== source || running.threadId !== threadId || running.produced) return;
        const reason = getArray(run, "entries")
          .filter((entry) => getString(entry, "kind") === "feedback")
          .map((entry) => getString(entry, "text")?.trim())
          .filter(Boolean)
          .join("\n");
        running.promptBlock = this.#hooks.redactMcp(reason || sourceText("error.backend.channelPromptBlocked"));
        return;
      }
      case "turn/completed": {
        if (threadId && !agentId) {
          const turn = getRecord(params, "turn");
          const live = this.#codexChildTurns.get(threadId);
          if (live?.client === source && live.turnId === getString(turn, "id")) {
            this.#codexChildTurns.delete(threadId);
            const owner = this.#codexOwners.get(threadId);
            const status = getString(turn, "status");
            if (owner && status === "completed") owner.endsWithoutReport += 1;
            if (owner && status === "interrupted") owner.parentTurnId = null;
            this.#endCodexChild(threadId, status, owner?.resumed);
          }
          return;
        }
        if (!threadId || !agentId) return;
        const turn = getRecord(params, "turn");
        const turnId = getString(turn, "id");
        if (!turnId || this.#completingTurns.has(turnId) || this.#endedTurns.has(turnId)) return;
        this.#releaseQuietAnswers(turnId);
        if (turn?.handledCommand === true) keepBounded(this.#handledCommandTurns, turnId, true);
        const reported = getString(turn, "status") ?? "completed";
        if (this.#leftForRestartRecovery(agentId, threadId, turnId, reported, turn?.quietStop === true)) return;
        const resultError = getRecord(turn, "error");
        const safetyBlocked = isCodexSafetyBlock(source.provider, resultError);
        if (
          reported === "failed" &&
          source.provider === "codex" &&
          this.#runningTurns.has(turnId) &&
          getString(resultError, "message") &&
          !safetyBlocked &&
          !this.#turnErrors.has(turnId)
        ) {
          yield* this.handleNotification(
            { method: "error", params: { threadId, turnId, error: resultError, willRetry: false } },
            source,
          );
          if (this.#completingTurns.has(turnId) || this.#endedTurns.has(turnId)) return;
        }
        const silentFailure =
          reported === "failed" &&
          !safetyBlocked &&
          this.#runningTurns.get(turnId)?.produced === false &&
          !this.#quietEmptyAnswers.has(turnId) &&
          this.#hooks.mayFailOver(agentId, turnId);
        if (
          reported === "interrupted" &&
          turn?.quietStop === true &&
          this.#quietAfterNoUpdate(agentId, threadId, turnId)
        ) {
          this.#quietStops.add(turnId);
          this.#openBotStops.set(turnId, "quiet");
        }
        const ending = this.#runningTurns.get(turnId);
        if (ending && ending.narrationLaterTools.size > 0) ending.narration = null;
        const rejected =
          (reported === "completed" || silentFailure) &&
          turn?.handledCommand !== true &&
          ((reported === "completed" &&
            turn?.modelAnswered !== true &&
            this.#channelPromptBlocked(agentId, threadId, turnId, source)) ||
            this.#holdNoAnswer(
              agentId,
              threadId,
              turnId,
              source,
              getString(turn, "compactionFailure"),
              turn?.mayBeFinished === true,
              turn?.workContinues === true,
              silentFailure,
            ));
        const status =
          ((reported === "failed" && this.#quietEmptyAnswers.has(turnId)) ||
            (reported === "interrupted" && this.#endsAsCompleted(turnId))) &&
          !this.#turnErrors.has(turnId)
            ? "completed"
            : (reported === "interrupted" &&
                  (this.#compactionFailures.get(turnId)?.stalled || this.#failoverTurns.get(turnId)?.movesToBackup) &&
                  !this.#hooks.turnStopped(agentId, this.#taskForThread(agentId, threadId), turnId)) ||
                rejected
              ? "failed"
              : reported;
        if (status !== "failed") this.#dropCapacityHandOff(turnId);
        const endError = getRecord(turn, "error");
        const endMessage = getString(endError, "message");
        if (
          status === "failed" &&
          !this.#turnErrors.has(turnId) &&
          this.#runningTurns.has(turnId) &&
          endMessage &&
          isCodexSafetyBlock(source.provider, endError)
        ) {
          this.#turnErrors.set(turnId, endMessage);
          if (isCodexRefusedCompaction(source.provider, endMessage, getString(endError, "codexErrorInfo")))
            this.#compactionRefusedTurns.add(turnId);
          else this.#safetyBlockedTurns.set(turnId, safetyBlock(source.provider, endError));
        }
        if (status === "failed" && !this.#turnErrors.has(turnId)) {
          this.#hooks.emitFailure({
            code: "agent_error",
            agentId,
            turnId,
            provider: source.provider,
            model: this.#hooks.turnModel(agentId, turnId),
            causeCode: classifyFailure(getRecord(turn, "error")),
          });
        }
        this.#attention.clearForTurn(threadId, turnId, status === "completed");
        if (this.#observedCompactions.get(threadId) === turnId) {
          this.#observedCompactions.delete(threadId);
          this.#clearCompactionDeadline(threadId);
          this.#compaction.observeCompaction(threadId, status === "completed" ? "completed" : "failed");
        }
        this.#compaction.threadTurnEnded(threadId);
        if (this.#compaction.isCompactionTurn(threadId, turnId)) {
          this.#runningTurns.delete(turnId);
          this.#memories.dropReferences(turnId);
          this.#forgetItemTurns(turnId);
          this.#noteRefusedCompaction(agentId, threadId, turnId, source.provider, endError);
          this.#compaction.finish(agentId, threadId, status, turn?.nothingToCompact === true);
          return;
        }
        const running = this.#runningTurns.get(turnId);
        if (running && source.provider === "claude" && turn?.modelAnswered !== true) running.noModelAnswer = true;
        this.#runningTurns.delete(turnId);
        this.#compaction.threadIdle(agentId, threadId, source);
        yield* this.#requeueUnreadSteers(agentId, threadId, turnId, getArray(turn, "unreadSteers").filter(isString));
        const followUps = getArray(turn, "followUpSteers")
          .filter(isString)
          .filter((messageId) => !this.#mailbox.getDelivery(messageId));
        if (followUps.length > 0) this.#hooks.channelFollowUpStopped(turnId, followUps);
        const stoppedSteers = getArray(turn, "stoppedSteers").filter(isString);
        yield* this.#completeTurn(agentId, threadId, turnId, status, running, stoppedSteers).pipe(
          Effect.catchCause((cause) =>
            reportOriginalFailure(cause, (failure) =>
              this.#hooks.emitError("turn_completion_failed", failure, agentId),
            ),
          ),
        );
        return;
      }
      case "thread/tokenUsage/updated": {
        if (!threadId || !agentId) return;
        if (this.#conversation.openClientFor(threadId) !== source) return;
        const usage = getRecord(params, "tokenUsage");
        const last = getRecord(usage, "last");
        const windowAssumed = usage?.windowAssumed === true;
        if (windowAssumed) this.#compaction.forgetBudget(threadId);
        else this.#compaction.updateBudget(threadId, params, agentId, source);
        this.#compaction.noteProviderLimit(threadId, source.autoCompactTokenLimit?.(threadId));
        if (typeof last?.totalTokens === "number" && typeof usage?.modelContextWindow === "number")
          this.#compaction.observeUsage(
            threadId,
            last.totalTokens,
            usage.modelContextWindow,
            source.contextCompaction === "native" || source.compactsItself?.(threadId) === true,
            !windowAssumed && compactsOnRequest(source.contextCompaction)
              ? this.#compaction.autoCompactAt(threadId, source.provider, usage.modelContextWindow, agentId)
              : null,
            usage.estimated === true,
            isAgentContextCategories(usage.categories) ? usage.categories : undefined,
          );
        else if (last?.totalTokens === null && windowAssumed) this.#compaction.showUnknownSize(threadId);
        else if (last?.totalTokens === null) this.#compaction.forgetUsage(threadId);
        return;
      }
      case "openbot/auto-compact-limit": {
        if (!threadId || !agentId || this.#conversation.openClientFor(threadId) !== source) return;
        this.#compaction.noteProviderLimit(threadId, source.autoCompactTokenLimit?.(threadId));
        return;
      }
      case "openbot/turn-continues": {
        const turnId = getString(params, "turnId") ?? "";
        const running = this.#runningTurns.get(turnId);
        if (!running) return;
        const origin = isRecord(params) && isString(params.continues) ? params.continues : null;
        running.continues = origin !== null && running.continues.length > 0 ? [...running.continues, origin] : [];
        const report = getString(params, "report");
        if (origin !== null && report !== null && running.continues.length > 0)
          running.taskReports.set(origin, [...(running.taskReports.get(origin) ?? []), report]);
        else if (running.continues.length === 0) running.taskReports.clear();
        if (origin !== null)
          this.#noteSelfStartedOrigins(turnId, [...(this.#selfStartedOrigins.get(turnId)?.origins ?? []), origin]);
        return;
      }
      case "openbot/unread-steers": {
        const turnId = getString(params, "turnId");
        if (!threadId || !agentId || !turnId) return;
        yield* this.#requeueUnreadSteers(agentId, threadId, turnId, getArray(params, "unreadSteers").filter(isString));
        this.#hooks.scheduleDrain(agentId);
        return;
      }
      case "openbot/stopped-steers": {
        const turnId = getString(params, "turnId");
        if (!threadId || !agentId || !turnId) return;
        if (this.#hooks.endedByPerson(agentId, this.#taskForThread(agentId, threadId), turnId))
          yield* this.#noteStoppedSteers(agentId, threadId, getArray(params, "stoppedSteers").filter(isString));
        return;
      }
      case "openbot/background-work": {
        if (!threadId || !agentId) return;
        const runs = isRecord(params) && params.running === true;
        if (runs)
          for (const turn of this.#runningTurns.values())
            if (turn.threadId === threadId && turn.client === source) turn.startedBackgroundWork = true;
        const waited = this.#waitingThreads.has(threadId);
        if (!runs && isRecord(params) && params.closed === true)
          this.#loseBackgroundWork(threadId, agentId, source, params.lost === true ? source : null);
        if (runs !== waited) {
          if (runs) this.#waitingThreads.set(threadId, { agentId, client: source, since: Date.now() });
          else if (this.#waitingThreads.delete(threadId)) this.#tellSkippedWhenIdle(agentId, threadId, source);
          this.#hooks.emitRuntimeSnapshot();
        }
        if (!runs) this.#hooks.scheduleDrain(agentId);
        return;
      }
      case "openbot/context-compaction": {
        if (!threadId || !agentId || this.#conversation.openClientFor(threadId) !== source) return;
        const status = getString(params, "status");
        if (status !== "running" && status !== "completed" && status !== "failed" && status !== "stopped") return;
        if (status === "completed")
          for (const turn of this.#runningTurns.values())
            if (turn.threadId === threadId && turn.client === source) turn.compacted = true;
        if (this.#compaction.requested(threadId)) {
          if (source.contextCompaction === "events" && status === "completed") this.#compaction.markCompacted(threadId);
          if (source.compactsOnDemand === true || source.contextCompaction === "events") return;
        }
        if (status === "stopped") {
          this.#compaction.clearRunningCompaction(threadId);
          return;
        }
        const runningSince = isRecord(params) && typeof params.startedAt === "number" ? params.startedAt : undefined;
        this.#compaction.observeCompaction(threadId, status, "none", runningSince);
        if (status === "completed" && getString(params, "compactionId"))
          this.#countHandoffCompaction(agentId, threadId, source);
        return;
      }
      case "openbot/model-followed": {
        const from = getString(params, "from");
        const to = getString(params, "to");
        if (!threadId || !agentId || !from || !to || !isAgentModel(to)) return;
        if (this.#conversation.loadedClientFor(threadId) !== source) return;
        this.#followedModels.set(threadId, { from, to });
        this.#hooks.followProviderModel(agentId, from, to);
        return;
      }
      case "openbot/prompt-suggestion": {
        const turnId = getString(params, "turnId");
        const text = getString(params, "text");
        if (!threadId || !agentId || !turnId || !text) return;
        if (this.#conversation.loadedClientFor(threadId) !== source) return;
        this.#promptSuggestions.received(threadId, turnId, text);
        return;
      }
      case "openbot/turn-progress": {
        const turnId = getString(params, "turnId");
        const detail = getString(params, "detail");
        if (!threadId || !agentId || !turnId || !detail || !this.#runningTurns.has(turnId)) return;
        if (this.#conversation.loadedClientFor(threadId) !== source) return;
        const retry = isRecord(params) && isTurnRetryWait(params.retry) ? params.retry : null;
        this.#emitTurnProgress(
          agentId,
          this.#conversation.publicThreadId(agentId, threadId),
          turnId,
          detail,
          agentStepActivity(getString(params, "activity") ?? undefined),
          null,
          retry,
          isRecord(params) && params.running === true,
        );
        return;
      }
      case "thread/closed":
        if (threadId && source.provider === "codex") this.#forgetCodexSession(threadId, source);
        return;
      case QUIET_TURN_EMPTY_ANSWER_METHOD: {
        const turnId = getString(params, "turnId");
        if (!threadId || !agentId || !turnId || !this.#runningTurns.has(turnId)) return;
        if (this.#conversation.loadedClientFor(threadId) !== source || this.#quietStops.has(turnId)) return;
        if (this.#quietEndTimers.has(turnId)) {
          this.#armQuietEnd(agentId, turnId, "emptyAnswer");
          return;
        }
        const detail = getString(params, "detail");
        if (detail)
          this.#emitTurnProgress(
            agentId,
            this.#conversation.publicThreadId(agentId, threadId),
            turnId,
            detail,
            null,
            null,
            null,
          );
        return;
      }
      case "thread/archived": {
        if (threadId && source.provider === "codex") this.#forgetCodexSession(threadId, source);
        if (threadId && this.#conversation.loadedClientFor(threadId) === source)
          this.#conversation.unloadThread(threadId);
        return;
      }
      case "account/rateLimits/updated": {
        this.#providers.applyPushedUsage(source, params);
        return;
      }
      case RATE_LIMIT_RETRY_METHOD: {
        const turnId = getString(params, "turnId");
        const message = getString(params, "message");
        if (!threadId || !agentId || !turnId || !message || !this.#runningTurns.has(turnId)) return;
        if (this.#conversation.loadedClientFor(threadId) !== source) return;
        const association = this.#turnAssociations.get(turnId);
        if (association) yield* Deferred.await(association).pipe(Effect.catch(() => Effect.void));
        this.#movesToBackupOnRetry(
          agentId,
          threadId,
          turnId,
          source.provider,
          message,
          "rate_limit",
          reportedRetryAfter(params),
        );
        return;
      }
      case USAGE_LIMIT_METHOD: {
        const turnId = getString(params, "turnId");
        const running = turnId ? this.#runningTurns.get(turnId) : undefined;
        if (turnId && running) {
          const limit = readUsageLimitReset(params);
          if (
            limit.spendLimit &&
            limit.resetsAt !== null &&
            agentId &&
            threadId &&
            this.#runsInSideThread(agentId, threadId)
          )
            this.#sideThreadSpendResets.set(turnId, limit.resetsAt);
          else this.#limitedTurns.set(turnId, limit);
          this.#backupWaitTurns.delete(turnId);
          if (isRecord(params) && params.creditsRefused === true) this.#creditsRefusedTurns.add(turnId);
          const continues = getArray(params, "continues").filter(isString);
          if (continues.length > 0) running.continues = continues;
        }
        return;
      }
      case "model/rerouted": {
        if (
          agentId &&
          threadId &&
          source.provider === "codex" &&
          this.#conversation.loadedClientFor(threadId) === source
        )
          this.#noteReroute(agentId, params);
        return;
      }
      case "error":
      case "warning": {
        const error = getRecord(params, "error");
        const message = getString(params, "message") ?? getString(error, "message") ?? "";
        const reportedCause = isRecord(params) && isCauseCode(params.causeCode) ? params.causeCode : null;
        const causeCode = usageLimitCause(reportedCause ?? classifyFailure(error ?? message), message);
        if (
          notification.method === "warning" &&
          isCodexToolHostMissing(message) &&
          this.#providers.noteCodexToolHostMissing(source)
        ) {
          logger.warn("The installed Codex has no code-mode host, so its commands fail.", {
            message: this.#hooks.redactMcp(message),
          });
          this.#emitMissingToolHost(agentId, threadId);
          return;
        }
        if (
          notification.method === "warning" &&
          (isNonActionableCodexWarning(message) || (source.provider === "codex" && isCodexLiveSearchFallback(message)))
        ) {
          logger.info("A provider warning needs no action.", {
            provider: source.provider,
            message: this.#hooks.redactMcp(message),
          });
          return;
        }
        if (isRecord(params) && params.willRetry === true) {
          const retriedTurnId = getString(params, "turnId");
          if (agentId && threadId && retriedTurnId && source.provider === "codex")
            this.#noteRetriedAnswers(agentId, threadId, retriedTurnId);
          if (
            agentId &&
            threadId &&
            retriedTurnId &&
            this.#compaction.providerRetried(agentId, threadId, retriedTurnId)
          )
            return;
          const details = getString(error, "additionalDetails");
          this.#providerRetried(
            agentId,
            threadId,
            getString(params, "turnId"),
            source.provider,
            details ?? message,
            retryNoticeCause(error, message),
            modelAtCapacity(error, details),
            message,
          );
          return;
        }
        const errorTurnId = getString(params, "turnId");
        const retryAfter = reportedRetryAfter(params);
        if (notification.method === "error" && causeCode === "empty_answer" && agentId && errorTurnId) {
          const quietEnd = this.#quietEmptyEnd(agentId, threadId, errorTurnId);
          if (quietEnd) {
            this.#quietEmptyAnswers.add(errorTurnId);
            logger.info(quietEnd, { agentId, turnId: errorTurnId, provider: source.provider });
            return;
          }
        }
        const compactionRefused =
          notification.method === "error" &&
          isCodexRefusedCompaction(source.provider, message, getString(error, "codexErrorInfo"));
        if (
          compactionRefused ||
          (notification.method === "error" &&
            isCodexCompactionError(source.provider, message) &&
            isCodexSafetyBlock(source.provider, error))
        ) {
          logger.warn("The provider refused to compact a chat.", {
            agentId,
            provider: source.provider,
            message: shortenDiagnostic(this.#hooks.redactMcp(message)),
          });
          if (
            agentId &&
            threadId &&
            errorTurnId &&
            this.#noteRefusedCompaction(agentId, threadId, errorTurnId, source.provider, error)
          )
            return;
        }
        const accountSettingsFailure =
          notification.method === "error" && source.provider === "codex" && isCodexAccountSettingsFailure(message);
        if (accountSettingsFailure)
          logger.warn("Codex could not load the settings of its ChatGPT account.", {
            message: this.#hooks.redactMcp(message),
          });
        const workspaceCredits =
          notification.method === "error" && source.provider === "codex" ? codexWorkspaceCreditsText(message) : null;
        if (workspaceCredits !== null)
          logger.warn("ChatGPT reported that its workspace is out of credits.", {
            message: this.#hooks.redactMcp(message),
          });
        const shownMessage = accountSettingsFailure
          ? sourceText("error.provider.codexAccountSettingsUnreadable")
          : (workspaceCredits ?? message);
        const providerShownMessage = getString(params, "shownMessage");
        if (notification.method === "error" && errorTurnId && this.#runningTurns.has(errorTurnId)) {
          if (isRecord(params) && typeof params.retryAttempts === "number" && params.retryAttempts > 0)
            keepBounded(this.#gaveUpRetries, errorTurnId, Math.round(params.retryAttempts));
          if (causeCode === "authentication" && agentId) this.#noteSignInFailure(agentId, errorTurnId);
          this.#turnErrors.set(errorTurnId, shownMessage);
          if (providerShownMessage !== null)
            this.#shownTurnErrors.set(errorTurnId, { message: shownMessage, shown: providerShownMessage });
          this.#turnCauses.set(errorTurnId, causeCode);
          if (causeCode === "stalled" || (isRecord(params) && params.stoppedBy === "openbot"))
            this.#openBotStops.set(errorTurnId, openBotStopOf(params, causeCode));
          if (isRecord(params) && params.freshSession === true) this.#freshSessionTurns.add(errorTurnId);
          const failedTurn = this.#runningTurns.get(errorTurnId);
          if (failedTurn && isRecord(params) && params.credentialReplaced === true)
            failedTurn.credentialReplaced = true;
          if (failedTurn && isRecord(params) && params.serverLost === true) failedTurn.serverLost = true;
          if (
            isRecord(params) &&
            params.refusedRequest === true &&
            !(agentId && this.#hooks.mayFailOver(agentId, errorTurnId))
          )
            this.#refusedRequestTurns.add(errorTurnId);
          if (
            isCodexContextOverflow(source.provider, message, getString(error, "codexErrorInfo")) &&
            !(threadId && this.#compaction.isCompactionTurn(threadId, errorTurnId))
          ) {
            this.#contextFullTurns.add(errorTurnId);
            return;
          }
          if (compactionRefused) {
            this.#compactionRefusedTurns.add(errorTurnId);
            return;
          }
          if (
            refusedSessionFailure(source.provider, message) !== null ||
            this.#refusedRequestTurns.has(errorTurnId) ||
            (agentId !== undefined &&
              threadId !== null &&
              this.#endsOnStoppedImage(agentId, threadId, errorTurnId, message, causeCode))
          )
            return;
          if (
            isCodexSafetyBlock(source.provider, error) ||
            (source.provider === "claude" && isRecord(params) && params.contentBlocked === true)
          ) {
            this.#safetyBlockedTurns.set(errorTurnId, safetyBlock(source.provider, error));
            return;
          }
        }
        const usageLimitError =
          (errorTurnId !== null && this.#sideThreadSpendResets.has(errorTurnId)) ||
          error?.codexErrorInfo === "usageLimitExceeded" ||
          (isUsageLimitDiagnostic(message) &&
            ((source.provider !== "antigravity" &&
              source.provider !== "cursor" &&
              source.provider !== "opencode" &&
              source.provider !== "kimi" &&
              agentProviderDescriptor(source.provider).reportsUsage) ||
              isPlanLimitDiagnostic(message)));
        if (
          notification.method === "error" &&
          (causeCode === "rate_limit" ||
            GEMINI_CREDITS_DEPLETED.test(message) ||
            (source.provider === "antigravity" && causeCode === "usage_limit" && !usageLimitError)) &&
          agentId &&
          errorTurnId !== null &&
          this.#runningTurns.has(errorTurnId) &&
          !this.#limitedTurns.has(errorTurnId)
        ) {
          const backupReadyAt = this.#hooks.backupReadyAt(agentId, errorTurnId);
          if (backupReadyAt !== null) {
            this.#limitedTurns.set(errorTurnId, { resetsAt: backupReadyAt });
            this.#backupWaitTurns.add(errorTurnId);
          }
        }
        if (usageLimitError || (errorTurnId !== null && this.#limitedTurns.has(errorTurnId))) {
          if (usageLimitError && notification.method === "error" && errorTurnId)
            this.#backupWaitTurns.delete(errorTurnId);
          const planLimit =
            isPlanLimitDiagnostic(message) ||
            (error?.codexErrorInfo === "usageLimitExceeded" && !isBalanceDiagnostic(message));
          if (planLimit && notification.method === "error" && errorTurnId && this.#runningTurns.has(errorTurnId)) {
            const readsReset =
              agentProviderDescriptor(source.provider).reportsUsage && source.provider !== "antigravity";
            const resetDelayMs = providerResetDelayMs(readsReset ? "" : message, retryAfter.retryAfterMs);
            const namedReset =
              resetDelayMs === null ? null : Math.ceil((Date.now() + resetDelayMs + TEXT_RESET_MARGIN_MS) / 1_000);
            if (this.#limitedTurns.get(errorTurnId)?.resetsAt == null)
              this.#limitedTurns.set(errorTurnId, { resetsAt: namedReset });
          }
          const context = {
            turnId: errorTurnId,
            provider: source.provider,
            model: agentId && errorTurnId ? this.#hooks.turnModel(agentId, errorTurnId) : null,
            causeCode,
            severity: notification.method === "warning" ? ("warning" as const) : ("error" as const),
          };
          yield* this.#providers.refreshUsageAfterLimit(source);
          const runningLimit =
            notification.method === "error" &&
            agentId !== undefined &&
            errorTurnId !== null &&
            this.#runningTurns.has(errorTurnId);
          const creditsPassOver =
            runningLimit &&
            source.provider === "codex" &&
            error?.codexErrorInfo === "usageLimitExceeded" &&
            !planLimit &&
            isWorkspaceCreditsDiagnostic(message) &&
            this.#hooks.poolMovesOffAccount(agentId, errorTurnId);
          if (creditsPassOver)
            yield* this.#markFailed(
              agentId,
              context.model,
              this.#hooks.turnAccount(agentId, errorTurnId),
              { message, context, quiet: true },
              null,
              this.#runningTurns.get(errorTurnId),
            );
          if (
            runningLimit &&
            !this.#limitedTurns.has(errorTurnId) &&
            this.#mayHoldError(agentId, errorTurnId, causeCode)
          ) {
            const link = accountLink(params);
            this.#failoverTurns.set(errorTurnId, {
              message,
              ...(providerShownMessage === null ? {} : { shownMessage: providerShownMessage }),
              context,
              quiet: true,
              ...retryAfter,
              ...(link ? { link } : {}),
            });
            return;
          }
          if (
            runningLimit &&
            !creditsPassOver &&
            !this.#limitedTurns.has(errorTurnId) &&
            this.#hooks.runsOnBackup(agentId, context.model, errorTurnId)
          ) {
            const failure = this.#withSpendReset(errorTurnId, { message, context, quiet: true, ...retryAfter });
            const run = this.#hooks.turnAccount(agentId, errorTurnId);
            yield* this.#markFailed(
              agentId,
              context.model,
              run,
              failure,
              yield* this.#spentWindowReset(agentId, context.model, run, failure),
              this.#runningTurns.get(errorTurnId),
            );
          }
          const held = planLimit || (errorTurnId !== null && this.#limitedTurns.has(errorTurnId));
          if (held && notification.method === "error" && errorTurnId && this.#runningTurns.has(errorTurnId)) {
            this.#heldTurnTexts.set(errorTurnId, shownMessage);
            logger.warn("A provider limit holds the agent's model.", {
              agentId,
              provider: source.provider,
              causeCode,
              backupWait: this.#backupWaitTurns.has(errorTurnId),
              reason: redactText(this.#hooks.redactMcp(shownMessage)),
            });
          }
          const missed =
            !held && runningLimit && threadId && failsOver(causeCode, params, message)
              ? this.#missedBackup(agentId, threadId, errorTurnId, causeCode, providerShownMessage ?? shownMessage)
              : null;
          const shown = missed?.note ?? workspaceCredits ?? providerShownMessage ?? message;
          if (runningLimit && missed?.note)
            this.#shownTurnErrors.set(errorTurnId, {
              message: shownMessage,
              shown: missed.note,
              saysWhyNoBackup: true,
            });
          const taskId =
            !held && notification.method === "error" && agentId && threadId
              ? this.#taskForThread(agentId, threadId)
              : null;
          if (
            taskId === null &&
            !held &&
            notification.method === "error" &&
            agentId &&
            errorTurnId !== null &&
            this.#runningTurns.has(errorTurnId)
          ) {
            this.#hooks.emitError("agent_error", shown, agentId, context, accountLink(params));
            return;
          }
          this.#hooks.emitFailure({ code: "agent_error", ...(agentId !== undefined ? { agentId } : {}), ...context });
          if (taskId !== null) this.#hooks.taskFailed(taskId, shown, accountLink(params));
          return;
        }
        const context = {
          causeCode,
          provider: source.provider,
          model: agentId && errorTurnId ? this.#hooks.turnModel(agentId, errorTurnId) : null,
          turnId: errorTurnId,
          severity: notification.method === "warning" ? ("warning" as const) : ("error" as const),
        };
        const link = notification.method === "error" ? accountLink(params) : undefined;
        if (
          notification.method === "error" &&
          agentId &&
          threadId &&
          errorTurnId !== null &&
          this.#runningTurns.has(errorTurnId) &&
          this.#observedCompactions.get(threadId) === errorTurnId &&
          COMPACTION_RETRY_CAUSES.has(context.causeCode) &&
          !(this.#runningTurns.get(errorTurnId)?.acted === false && this.#hooks.mayFailOver(agentId, errorTurnId))
        ) {
          logger.warn("A provider compaction failed.", {
            provider: source.provider,
            causeCode: context.causeCode,
            message: this.#hooks.redactMcp(message),
          });
          this.#holdCompactionFailure(errorTurnId, context, false, source);
          return;
        }
        const userErrorKind = notification.method === "error" ? classifyUserError(message) : null;
        const answerCutOff = userErrorKind === "cut-off";
        const processCutAnswer = isRecord(params) && params.answerCut === true;
        const lowMemoryStop = isRecord(params) && params.lowMemory === true;
        const streamDroppedAfterOutput =
          userErrorKind === "interrupted" &&
          source.provider === "codex" &&
          agentId !== undefined &&
          errorTurnId !== null &&
          this.#runningTurns.get(errorTurnId)?.produced === true &&
          !this.#mayHoldError(agentId, errorTurnId, context.causeCode);
        if (
          notification.method === "error" &&
          agentId &&
          errorTurnId !== null &&
          this.#runningTurns.has(errorTurnId) &&
          ((source.provider === "claude" && context.causeCode === "provider_exited") ||
            processCutAnswer ||
            answerCutOff ||
            streamDroppedAfterOutput)
        ) {
          const held = this.#compactionFailures.get(errorTurnId);
          const reason =
            held?.message ??
            (answerCutOff || streamDroppedAfterOutput || lowMemoryStop
              ? message
              : sourceText("error.agent.answerCutOff"));
          if (!held) this.#compactionFailures.set(errorTurnId, { message: reason, context, exited: true });
          this.#turnErrors.set(errorTurnId, reason);
          return;
        }
        const runningFailure =
          notification.method === "error" &&
          agentId !== undefined &&
          errorTurnId !== null &&
          this.#runningTurns.has(errorTurnId);
        const passedOver =
          runningFailure &&
          POOL_PASS_OVER_CAUSES.has(context.causeCode) &&
          !isRefusedGeminiToken(source.provider, message) &&
          ((context.causeCode === "authentication" && this.#hooks.mayFailOver(agentId, errorTurnId)) ||
            this.#hooks.poolHasOtherAccount(agentId, errorTurnId));
        if (passedOver)
          yield* this.#markFailed(
            agentId,
            context.model,
            this.#hooks.turnAccount(agentId, errorTurnId),
            { message, context, ...retryAfter },
            null,
            this.#runningTurns.get(errorTurnId),
          );
        const failoverCause =
          failsOver(context.causeCode, params, message) ||
          (context.causeCode === "stalled" &&
            ((isRecord(params) && params.silentWithoutWork === true) ||
              (agentId !== undefined && errorTurnId !== null && this.#replaysStalledTurn(agentId, errorTurnId))));
        const missedBackup =
          runningFailure && failoverCause && threadId
            ? this.#missedBackup(
                agentId,
                threadId,
                errorTurnId,
                context.causeCode,
                providerShownMessage ?? shownMessage,
              )
            : null;
        const backupNote =
          missedBackup && !(context.causeCode === "usage_limit" && usageLimitText(missedBackup.blocked))
            ? missedBackup.note
            : null;
        const notedMessage = backupNote ?? providerShownMessage;
        if (runningFailure && backupNote !== null)
          this.#shownTurnErrors.set(errorTurnId, { message: shownMessage, shown: backupNote, saysWhyNoBackup: true });
        if (
          notification.method === "error" &&
          agentId &&
          errorTurnId !== null &&
          this.#runningTurns.has(errorTurnId) &&
          failoverCause &&
          ((context.causeCode === "empty_answer" &&
            !(threadId && this.#compaction.isCompactionTurn(threadId, errorTurnId))) ||
            isRefusedGeminiToken(source.provider, message) ||
            (context.causeCode === "stalled" && this.#replaysStalledTurn(agentId, errorTurnId)) ||
            this.#mayHoldError(agentId, errorTurnId, context.causeCode))
        ) {
          const offline =
            isOfflineDiagnostic(shownMessage) &&
            (yield* this.#hooks.computerOffline(source.provider, agentId, errorTurnId));
          this.#failoverTurns.set(errorTurnId, {
            message: workspaceCredits === null ? shownMessage : message,
            ...(notedMessage === null ? {} : { shownMessage: notedMessage }),
            context,
            ...retryAfter,
            ...(link ? { link } : {}),
            ...(isRecord(params) && params.continuesAfterWork === true ? { continuesAfterWork: true as const } : {}),
            ...(offline ? { offline } : {}),
          });
          return;
        }
        if (
          runningFailure &&
          !passedOver &&
          !this.#limitedTurns.has(errorTurnId) &&
          context.causeCode !== "empty_answer" &&
          failoverCause &&
          this.#hooks.runsOnBackup(agentId, context.model, errorTurnId)
        )
          yield* this.#markFailed(
            agentId,
            context.model,
            this.#hooks.turnAccount(agentId, errorTurnId),
            { message, context, ...retryAfter },
            null,
            this.#runningTurns.get(errorTurnId),
          );
        if (notification.method === "warning" && userErrorMessage(message, "") === "") {
          logger.info("A provider warning has no text to show.", {
            provider: source.provider,
            message: this.#hooks.redactMcp(message),
          });
          this.#hooks.emitFailure({ code: "agent_warning", ...(agentId ? { agentId } : {}), ...context });
          return;
        }
        const taskId =
          notification.method === "error" && agentId && threadId ? this.#taskForThread(agentId, threadId) : null;
        const blockedBackups =
          notification.method === "error" && context.causeCode === "usage_limit" && agentId !== undefined
            ? this.#hooks.blockedBackups(agentId, errorTurnId)
            : null;
        if (blockedBackups)
          logger.warn("A usage limit stopped an agent, and no backup model can take over.", {
            agentId,
            provider: source.provider,
            model: context.model,
            reason: blockedBackups,
            message: this.#hooks.redactMcp(message),
          });
        const shown = (blockedBackups && usageLimitText(blockedBackups)) ?? notedMessage ?? shownMessage;
        if (taskId !== null) {
          this.#hooks.emitFailure({ code: "agent_error", ...(agentId ? { agentId } : {}), ...context });
          this.#hooks.taskFailed(taskId, shown, link);
        } else this.#hooks.emitError(`agent_${notification.method}`, shown, agentId, context, link);
      }
    }
  }).bind(this);

  #missedBackup(
    agentId: string,
    threadId: string,
    turnId: string,
    causeCode: CauseCode,
    failure: string,
  ): { blocked: BlockedBackups; note: string | null } | null {
    if (
      causeCode === "authentication" ||
      this.#limitedTurns.has(turnId) ||
      this.#hooks.inMessagingLane(agentId, this.#conversation.publicThreadId(agentId, threadId))
    )
      return null;
    const blocked = this.#hooks.blockedBackups(agentId, turnId);
    return blocked && { blocked, note: withBackupNote(blocked, redactText(this.#hooks.redactMcp(failure))) };
  }

  #turnAnswers(snapshot: ConversationSnapshot, turnId: string): ConversationMessage[] {
    const held = [...(this.#heldQuietAnswers.get(turnId)?.values() ?? [])].map(({ message }) => message);
    return [...snapshot.messages.filter((message) => message.turnId === turnId), ...held];
  }

  #noteRetriedAnswers(agentId: string, threadId: string, turnId: string): void {
    if (!this.#runningTurns.has(turnId)) return;
    const snapshot = this.#conversation.ensureSnapshot(agentId, this.#conversation.publicThreadId(agentId, threadId));
    const lastItemId = this.#lastTurnItems.get(turnId);
    const answer = this.#turnAnswers(snapshot, turnId).find((message) => message.id === lastItemId);
    if (!answer) return;
    if (isWrittenAnswer(answer)) this.#noteUnfinishedText(answer.id);
    if (!isReplyAnswer(answer) && !isCutAnswer(answer)) return;
    this.#retriedAnswers.set(turnId, (this.#retriedAnswers.get(turnId) ?? new Set<string>()).add(answer.id));
  }

  isUnfinishedText(messageId: string): boolean {
    return this.#unfinishedTexts.has(messageId);
  }

  #noteUnfinishedText(messageId: string): void {
    this.#unfinishedTexts.add(messageId);
    for (const id of this.#unfinishedTexts) {
      if (this.#unfinishedTexts.size <= UNFINISHED_TEXT_LIMIT) break;
      this.#unfinishedTexts.delete(id);
    }
  }

  isFailedAttempt(messageId: string): boolean {
    return this.#failedAttempts.has(messageId);
  }

  #forgetRetries(turnId: string): void {
    this.#retriedAnswers.delete(turnId);
    for (const [messageId, attemptTurnId] of this.#failedAttempts)
      if (attemptTurnId === turnId) this.#failedAttempts.delete(messageId);
  }

  #dropRetriedAnswers(agentId: string, snapshot: ConversationSnapshot, turnId: string, replacementId: string): void {
    const retried = this.#retriedAnswers.get(turnId);
    if (!retried || (retried.size === 1 && retried.has(replacementId))) return;
    this.#retriedAnswers.delete(turnId);
    const replaced = this.#turnAnswers(snapshot, turnId)
      .filter(
        (answer) =>
          answer.id !== replacementId && retried.has(answer.id) && (isReplyAnswer(answer) || isCutAnswer(answer)),
      )
      .map((answer) => answer.id);
    if (replaced.length === 0) return;
    this.#deleteReplacedTexts(agentId, snapshot, turnId, replaced, replacementId);
  }

  #deleteReplacedTexts(
    agentId: string,
    snapshot: ConversationSnapshot,
    turnId: string,
    replaced: readonly string[],
    replacementId: string | null,
  ): void {
    const threadId = snapshot.threadId;
    if (!threadId) return;
    this.#deltas.flushTurn(turnId);
    const held = this.#heldQuietAnswers.get(turnId);
    for (const id of replaced) held?.delete(id);
    const revision = this.#store.database.persistConversationChanges({
      agentId,
      threadId,
      activeTurnId: snapshot.activeTurnId,
      changedMessages: snapshot.messages.filter((message) => message.id === replacementId),
      deletedMessageIds: replaced,
      eventType: "conversation.retried-answer-replaced",
      detail: { turnId, messageIds: replaced },
    });
    for (let index = snapshot.messages.length - 1; index >= 0; index -= 1)
      if (replaced.includes(snapshot.messages[index]?.id ?? "")) snapshot.messages.splice(index, 1);
    for (const id of replaced) this.#conversation.forgetDeletedMessage(agentId, threadId, id, revision);
    snapshot.revision = Math.max(snapshot.revision, revision);
  }

  #providerRetried(
    agentId: string | null | undefined,
    threadId: string | null | undefined,
    turnId: string | null,
    provider: AgentClient["provider"],
    message: string,
    causeCode: CauseCode,
    atCapacity: boolean,
    retryText: string,
  ): void {
    if (!agentId || !threadId || !turnId || !this.#runningTurns.has(turnId)) return;
    if (this.#failoverTurns.get(turnId)?.movesToBackup) return;
    const attempts = (this.#turnRetries.get(turnId) ?? 0) + 1;
    this.#turnRetries.set(turnId, attempts);
    logger.info("A provider retries a request.", {
      provider,
      attempts,
      atCapacity,
      causeCode,
      message: shortenDiagnostic(this.#hooks.redactMcp(message)),
      usedPercent: this.#compaction.usedPercent(threadId),
    });
    if (atCapacity) {
      const noticed = this.#capacityNotices.has(turnId);
      this.#capacityNotices.add(turnId);
      if (!noticed && this.#movesToBackupOnRetry(agentId, threadId, turnId, provider, message, CAPACITY_CAUSE)) return;
      if (this.#conversationPlace(agentId, threadId) === "sideThread")
        this.#showRetryWait(agentId, threadId, turnId, provider, retryText, CAPACITY_CAUSE);
      if (noticed) return;
    } else {
      this.#showRetryWait(agentId, threadId, turnId, provider, retryText, causeCode);
      if (attempts < RETRY_NOTICE_ATTEMPTS || this.#retryNotices.has(turnId)) return;
      this.#retryNotices.add(turnId);
    }
    this.#deltas.flushTurn(turnId);
    const compacts = !atCapacity && this.#compaction.retrying(threadId);
    const percent = this.#compaction.usedPercent(threadId);
    this.#emitRetryNotice(
      agentId,
      threadId,
      atCapacity
        ? sourceText("error.backend.providerModelAtCapacity")
        : compacts && percent !== null
          ? sourceText("error.backend.providerRetryingLargeContext", {
              attempts: String(attempts),
              percent: String(percent),
            })
          : sourceText(retryNotice(causeCode), { attempts: String(attempts) }),
      {
        provider,
        model: this.#hooks.turnModel(agentId, turnId),
        turnId,
        severity: "warning",
        causeCode,
      },
    );
  }

  #emitRetryNotice(
    agentId: string,
    threadId: string,
    message: string,
    context: FailureContext & { causeCode: CauseCode },
  ): void {
    if (this.#conversationPlace(agentId, threadId) === "mainChat")
      this.#hooks.emitError("agent_warning", message, agentId, context);
    else this.#hooks.emitFailure({ code: "agent_warning", agentId, ...context });
  }

  #emitMissingToolHost(agentId: string | undefined, threadId: string | null | undefined): void {
    const context = { provider: "codex", causeCode: "not_found", severity: "warning" } as const;
    if (agentId && threadId && this.#conversationPlace(agentId, threadId) === "mainChat")
      this.#hooks.emitError(
        "codex_tool_host_missing",
        sourceText("error.provider.codexToolHostMissing"),
        agentId,
        context,
      );
    else this.#hooks.emitFailure({ code: "codex_tool_host_missing", ...(agentId ? { agentId } : {}), ...context });
  }

  #noteReroute(agentId: string, params: unknown): void {
    const fromModel = getString(params, "fromModel");
    const toModel = getString(params, "toModel");
    if (!fromModel || !toModel || fromModel === toModel) return;
    const cyber = getString(params, "reason") === CODEX_CYBER_REROUTE;
    this.#hooks.emitError(
      "agent_warning",
      sourceText(cyber ? "error.backend.providerModelReroutedCyber" : "error.backend.providerModelRerouted", {
        fromModel,
        toModel,
      }),
      agentId,
      { provider: "codex", model: toModel, turnId: getString(params, "turnId"), severity: "warning" },
      cyber ? OPENAI_CYBER_ACCESS_URL : undefined,
    );
  }

  #showRetryWait(
    agentId: string,
    threadId: string,
    turnId: string,
    provider: AgentClient["provider"],
    retryText: string,
    causeCode: CauseCode,
  ): void {
    const running = this.#runningTurns.get(turnId);
    if (!running) return;
    const now = Date.now();
    const startedAt = running.openRetry?.startedAt ?? now;
    const counts = RETRY_COUNTS.exec(retryText);
    const wait = counts
      ? { attempt: Number(counts[1]), maxAttempts: Number(counts[2]), nextAttemptAt: now, startedAt }
      : null;
    const retry = wait && isTurnRetryWait(wait) ? wait : null;
    const detail = retryStatus(causeCode, agentProviderName(provider), retry);
    this.#emitTurnProgress(
      agentId,
      this.#conversation.publicThreadId(agentId, threadId),
      turnId,
      detail,
      null,
      null,
      retry,
    );
    running.openRetry = { startedAt, detail, wait: retry };
  }

  #clearRetryWait(agentId: string, threadId: string, turnId: string): void {
    const running = this.#runningTurns.get(turnId);
    if (!running?.openRetry) return;
    delete running.openRetry;
    this.#emitTurnProgress(
      agentId,
      this.#conversation.publicThreadId(agentId, threadId),
      turnId,
      sourceText("status.provider.retryRecovered", { provider: agentProviderName(running.client.provider) }),
    );
  }

  #movesToBackupOnRetry(
    agentId: string,
    threadId: string,
    turnId: string,
    provider: AgentClient["provider"],
    message: string,
    causeCode: CauseCode,
    retryAfter: { retryAfterMs?: number } = {},
  ): boolean {
    const running = this.#runningTurns.get(turnId);
    const model = this.#hooks.turnModel(agentId, turnId);
    const failedKey = this.#usageLimits.failureKey(agentId, model, this.#hooks.turnAccount(agentId, turnId));
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (
      running === undefined ||
      failedKey === null ||
      deliveries.length === 0 ||
      this.#limitedTurns.has(turnId) ||
      this.#failoverTurns.has(turnId) ||
      this.#observedCompactions.get(threadId) === turnId ||
      this.#compaction.isCompactionTurn(threadId, turnId) ||
      this.#channelTask(this.#conversation.publicThreadId(agentId, threadId), deliveries) ||
      deliveries.some(({ delivery }) => this.#failoverRetries.get(delivery.id)?.has(failedKey)) ||
      this.#hooks.turnStopped(agentId, this.#taskForThread(agentId, threadId), turnId) ||
      !this.#hooks.mayFailOver(agentId, turnId)
    )
      return false;
    const atCapacity = causeCode === CAPACITY_CAUSE;
    logger.info("A provider retries a model request, so OpenBot moves the turn to a backup model.", {
      provider,
      model,
      causeCode,
    });
    this.#turnErrors.set(turnId, message);
    this.#turnCauses.set(turnId, causeCode);
    this.#failoverTurns.set(turnId, {
      message,
      context: { causeCode, provider, model, turnId, severity: "error" },
      movesToBackup: true,
      ...retryAfter,
    });
    this.#openBotStops.set(turnId, atCapacity ? "capacity" : "rateLimit");
    Effect.runFork(
      running.client.request("turn/interrupt", { threadId, turnId }, decodeRecordResponse).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!this.#dropCapacityHandOff(turnId) || !this.#runningTurns.has(turnId)) return;
            logger.warn("OpenBot could not stop a turn for a backup model, so the provider tries again.", {
              provider,
              causeCode,
              error,
            });
            if (!atCapacity) return;
            if (this.#conversationPlace(agentId, threadId) === "sideThread")
              this.#showRetryWait(agentId, threadId, turnId, provider, "", CAPACITY_CAUSE);
            this.#emitRetryNotice(agentId, threadId, sourceText("error.backend.providerModelAtCapacity"), {
              provider,
              model,
              turnId,
              severity: "warning",
              causeCode: CAPACITY_CAUSE,
            });
          }),
        ),
      ),
    );
    return true;
  }

  #dropCapacityHandOff(turnId: string): boolean {
    if (!this.#failoverTurns.get(turnId)?.movesToBackup) return false;
    this.forgetOpenBotStop(turnId);
    this.#failoverTurns.delete(turnId);
    this.#turnErrors.delete(turnId);
    this.#shownTurnErrors.delete(turnId);
    this.#turnCauses.delete(turnId);
    this.#refusedRequestTurns.delete(turnId);
    return true;
  }

  requestNoUpdate(
    agentId: string,
    threadId: string,
    turnId: string,
    channelRun = false,
  ): "quiet" | "repeated" | "shown" | "unanswered" | "wait-closed" | null {
    if (this.#questionedFailures.has(turnId)) return "shown";
    if (channelRun) {
      this.#quietChannelTurns.add(turnId);
      if (this.#reportedFailures.has(turnId)) return "shown";
      return this.#armQuietEnd(agentId, turnId);
    }
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (deliveries.some(({ waitClosed }) => waitClosed)) return "wait-closed";
    const running = this.#runningTurns.get(turnId);
    if (
      this.#continuesQuietTurns(running?.continues, deliveries) ||
      this.#quietResultTurn(this.#threadSnapshot(agentId, threadId), turnId, deliveries)
    ) {
      this.#acceptNoUpdate(agentId, threadId, turnId);
      if (this.#reportedFailures.has(turnId)) return "shown";
      return this.#armQuietEnd(agentId, turnId);
    }
    if (this.#ownTaskReports(deliveries)) return "shown";
    if (deliveries.length === 0 && running?.unprompted && running.continues.length > 0) return "shown";
    if (
      !deliveries.some(
        ({ delivery }) =>
          delivery.sender.kind === "routine" ||
          quietTeammateDelivery(delivery, this.#followsUpOwnAnswer) ||
          teammateRequest(delivery, this.#followsUpOwnAnswer) ||
          this.#continuesQuietRun(delivery),
      )
    )
      return null;
    this.#acceptNoUpdate(agentId, threadId, turnId);
    if (this.#reportedFailures.has(turnId)) return "shown";
    if (this.#quietRoutineTurn(agentId, threadId, deliveries, true)) return this.#armQuietEnd(agentId, turnId);
    return this.#quietRoutineTurn(agentId, threadId, deliveries, true, () => true) ? "unanswered" : "shown";
  }

  wokenWaitClosed(agentId: string, turnId: string, wakeDeliveryId: string): "answer-due" | null {
    const wokeTurn = this.#mailbox
      .findDeliveriesByTurn(agentId, turnId)
      .some(({ delivery }) => delivery.id === wakeDeliveryId);
    if (!wokeTurn) return null;
    this.#mailbox.noteClosedWait(wakeDeliveryId);
    if (this.#quietStops.has(turnId) || !this.#noUpdateTurns.delete(turnId)) return null;
    this.#answeredBeforeNoUpdate.delete(turnId);
    this.#clearQuietEnd(turnId);
    return "answer-due";
  }

  #acceptNoUpdate(agentId: string, threadId: string, turnId: string): void {
    if (!this.#noUpdateTurns.has(turnId)) this.#noteAnswerBeforeNoUpdate(agentId, threadId, turnId);
    this.#noUpdateTurns.add(turnId);
  }

  #noteAnswerBeforeNoUpdate(agentId: string, threadId: string, turnId: string): void {
    if (
      !this.#noUpdateSteps.has(turnId) &&
      this.#threadSnapshot(agentId, threadId).messages.some(
        (message) => message.author === "assistant" && message.turnId === turnId && keptQuietAnswer(message),
      )
    )
      this.#answeredBeforeNoUpdate.add(turnId);
  }

  #quietEmptyEnd(agentId: string, threadId: string | null | undefined, turnId: string): string | null {
    if (threadId && this.#quietAfterNoUpdate(agentId, threadId, turnId))
      return "A quiet turn ended with no answer after its no-update call.";
    if (this.#answeredTeammateTurn(agentId, turnId) || this.#unaskedTeammateTurn(agentId, turnId))
      return "A turn that answered its teammate requests ended with no text.";
    if (this.#silentClosedWaitTurn(agentId, turnId)) return "A turn for a closed wait ended quietly.";
    if (this.#silentTaskReportTurn(agentId, turnId)) return "A turn for a task report ended quietly.";
    return null;
  }

  #quietAfterNoUpdate(agentId: string, threadId: string, turnId: string): boolean {
    const running = this.#runningTurns.get(turnId);
    if (!running || this.#reportsFailure(turnId)) return false;
    if (this.#quietChannelTurns.has(turnId)) return true;
    if (!this.#noUpdateTurns.has(turnId)) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    return (
      this.#continuesQuietTurns(running.continues, deliveries) ||
      this.#quietRoutineTurn(agentId, threadId, deliveries, true) ||
      this.#quietResultTurn(this.#threadSnapshot(agentId, threadId), turnId, deliveries)
    );
  }

  #answeredTeammateTurn(agentId: string, turnId: string): boolean {
    if (!this.#runningTurns.has(turnId) || this.#reportsFailure(turnId)) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    return deliveries.length > 0 && this.#answeredEachTeammateRequest(deliveries);
  }

  #answeredEachTeammateRequest(deliveries: readonly DeliveryContext[]): boolean {
    return deliveries.every(
      ({ delivery }) =>
        teammateRequest(delivery, this.#followsUpOwnAnswer) && this.#mailbox.hasOwnReplyFrom(delivery.id),
    );
  }

  #placeholderRule(
    running: RunningTurn | undefined,
    deliveries: readonly DeliveryContext[],
  ): ((text: string) => boolean) | null {
    if (selfStartedTurn(running, deliveries)) return isNoResponseRequestedAnswer;
    if (!deliveries.some(({ delivery }) => delivery.sender.kind === "agent")) return null;
    if (this.#answeredEachTeammateRequest(deliveries)) return (text) => hasNoWords(text) || isFillerAnswer(text);
    if (deliveries.every(({ delivery }) => teammateUpdate(delivery)) || this.#ownTaskReports(deliveries))
      return (text) => hasNoWords(text) || isNoResponseRequestedAnswer(text);
    return hasNoWords;
  }

  #unaskedTeammateTurn(agentId: string, turnId: string): boolean {
    if (!this.#runningTurns.has(turnId) || this.#reportsFailure(turnId)) return false;
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    return deliveries.length > 0 && deliveries.every((delivery) => this.#endsWithoutReply(agentId, delivery));
  }

  #endsWithoutReply(agentId: string, context: DeliveryContext): boolean {
    return isNoReplyNote(context.delivery) || this.#unaskedTeammateMessage(agentId, context);
  }

  #unaskedTeammateMessage(agentId: string, { delivery, channelId }: DeliveryContext): boolean {
    return (
      channelId === undefined &&
      delivery.sender.kind === "agent" &&
      teammateRequest(delivery, this.#followsUpOwnAnswer) &&
      this.#mailbox.isFirstRequestSinceAsked(agentId, delivery.sender.agentId, delivery.messageId)
    );
  }

  #continuesQuietTurns(continues: readonly string[] | undefined, deliveries: readonly DeliveryContext[]): boolean {
    return (
      deliveries.length === 0 &&
      continues !== undefined &&
      continues.length > 0 &&
      continues.every((turnId) => this.#quietTurns.has(turnId) || this.#followUpTurns.has(turnId))
    );
  }

  #armQuietEnd(
    agentId: string,
    turnId: string,
    trigger: "noUpdate" | "emptyAnswer" = "noUpdate",
  ): "quiet" | "repeated" {
    const armed = this.#quietEndTimers.get(turnId);
    const repeats = this.#countQuietRepeat(agentId, turnId);
    if (armed) {
      if (this.#endKillsBackgroundWork(turnId) && repeats <= QUIET_REPEAT_REFUSALS)
        return repeats === 0 ? "quiet" : "repeated";
      if (this.#quietRepeats.has(turnId)) return "quiet";
      this.#quietRepeats.add(turnId);
      clearTimeout(armed);
    }
    const repeated = armed !== undefined;
    const quietFor = repeated ? 0 : QUIET_END_MS;
    let calledAt = Date.now();
    const check = () => {
      this.#quietEndTimers.delete(turnId);
      const running = this.#runningTurns.get(turnId);
      if (!running || this.#quietStops.has(turnId)) return;
      const { client, threadId } = running;
      if (
        !this.#quietAfterNoUpdate(agentId, threadId, turnId) ||
        this.#hooks.turnInterrupted(agentId, this.#taskForThread(agentId, threadId), turnId)
      )
        return;
      const repeats = this.#quietRepeatCounts.get(turnId)?.repeats ?? 0;
      if (this.#stopKillsBackgroundWork(client, threadId) && repeats <= QUIET_REPEAT_REFUSALS) {
        calledAt = Date.now();
        wait(QUIET_END_MS);
        return;
      }
      const silentFor = Date.now() - Math.max(calledAt, running.lastEventAt);
      if (running.openTools.size > 0 || this.#attention.hasAttentionForTurn(threadId, turnId)) {
        wait(repeated ? QUIET_REPEAT_POLL_MS : QUIET_END_MS);
        return;
      }
      const sinceCall = Date.now() - calledAt;
      if (silentFor < quietFor && sinceCall < QUIET_END_MAX_MS) {
        wait(Math.min(quietFor - silentFor, QUIET_END_MAX_MS - sinceCall));
        return;
      }
      this.#quietStops.add(turnId);
      logger.info(
        trigger === "emptyAnswer"
          ? "A quiet turn got an empty model reply after its no-update call; OpenBot ends it."
          : repeated
            ? "A quiet turn called the no-update tool again; OpenBot ends it."
            : silentFor < quietFor
              ? "A quiet turn did not end in time after its no-update call; OpenBot ends it."
              : "A quiet turn sent nothing after its no-update call; OpenBot ends it.",
        { agentId, turnId, provider: client.provider, refusedRepeats: Math.min(repeats, QUIET_REPEAT_REFUSALS) },
      );
      this.#interruptForOpenBot(client, threadId, turnId, "quiet");
    };
    const wait = (ms: number) => {
      const timer = setTimeout(check, ms);
      timer.unref?.();
      this.#quietEndTimers.set(turnId, timer);
    };
    wait(quietFor);
    return "quiet";
  }

  #countQuietRepeat(agentId: string, turnId: string): number {
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId).length;
    const last = this.#quietRepeatCounts.get(turnId);
    const repeats = last?.deliveries === deliveries ? last.repeats + (this.#endKillsBackgroundWork(turnId) ? 1 : 0) : 0;
    this.#quietRepeatCounts.set(turnId, { deliveries, repeats });
    return repeats;
  }

  #endKillsBackgroundWork(turnId: string): boolean {
    const running = this.#runningTurns.get(turnId);
    return running !== undefined && this.#stopKillsBackgroundWork(running.client, running.threadId);
  }

  channelResultMustWait(turnId: string): void {
    const running = this.#runningTurns.get(turnId);
    if (running) running.waitingResultRefusals += 1;
  }

  dropWaitingStop(turnId: string): void {
    this.#restartWaitingResultCount(turnId);
    if (this.#openBotStops.get(turnId) === "waiting") this.#openBotStops.delete(turnId);
  }

  #restartWaitingResultCount(turnId: string): void {
    const running = this.#runningTurns.get(turnId);
    if (running) running.waitingResultRefusals = 0;
  }

  #endsAsCompleted(turnId: string): boolean {
    return this.#quietStops.has(turnId) || this.#openBotStops.get(turnId) === "waiting";
  }

  #endWaitingChannelTurn(agentId: string, turnId: string): void {
    const running = this.#runningTurns.get(turnId);
    if (!running || running.waitingResultRefusals < WAITING_RESULT_REFUSAL_LIMIT || running.openTools.size > 0) return;
    const { client, threadId } = running;
    if (
      this.#quietStops.has(turnId) ||
      this.#openBotStops.has(turnId) ||
      this.#turnErrors.has(turnId) ||
      this.#attention.hasAttentionForTurn(threadId, turnId) ||
      this.#hooks.turnInterrupted(agentId, this.#taskForThread(agentId, threadId), turnId) ||
      this.#stopKillsBackgroundWork(client, threadId) ||
      !this.#mailbox
        .findDeliveriesByTurn(agentId, turnId)
        .some(({ delivery }) => this.#hooks.channelWaitsForMember(delivery.id))
    )
      return;
    logger.info("A channel turn sent its result again while it must wait for another member; OpenBot ends it.", {
      agentId,
      turnId,
      provider: client.provider,
    });
    this.#interruptForOpenBot(client, threadId, turnId, "waiting");
  }

  #waitsOnOwnSubagent(agentId: string, threadId: string, running: RunningTurn | undefined): Effect.Effect<boolean> {
    const work = this.#waitingThreads.get(threadId);
    if (running === undefined || work?.agentId !== agentId || work.client !== running.client)
      return Effect.succeed(false);
    return (running.client.waitsOnBackgroundSubagent?.(threadId) ?? Effect.succeed(false)).pipe(
      Effect.orElseSucceed(() => false),
    );
  }

  #stopKillsBackgroundWork(client: AgentClient, threadId: string): boolean {
    return client.provider === "claude" && this.#waitingThreads.get(threadId)?.client === client;
  }

  #clearQuietEnd(turnId: string): void {
    const timer = this.#quietEndTimers.get(turnId);
    if (timer) clearTimeout(timer);
    this.#quietEndTimers.delete(turnId);
    this.#quietStops.delete(turnId);
    this.#quietRepeats.delete(turnId);
    this.#quietRepeatCounts.delete(turnId);
  }

  quietChannelTurn(turnId: string): boolean {
    return this.#quietChannelTurns.has(turnId) && !this.#reportsFailure(turnId);
  }

  channelNote(turnId: string, messageId: string): "result" | "pending" | "running" | null {
    if (this.#channelResultNotes.get(turnId)?.has(messageId)) return "result";
    const running = this.#runningTurns.get(turnId);
    if (!running) return null;
    return running.narration === messageId && !running.narrationStepKnown ? "pending" : "running";
  }

  #keepChannelResultNote(turnId: string, messageId: string): void {
    const notes = this.#channelResultNotes.get(turnId);
    if (notes) {
      notes.add(messageId);
      return;
    }
    this.#channelResultNotes.set(turnId, new Set([messageId]));
    if (this.#channelResultNotes.size > ENDED_TURN_LIMIT) {
      const [oldest] = this.#channelResultNotes.keys();
      if (oldest !== undefined) this.#channelResultNotes.delete(oldest);
    }
  }

  keepChannelTurnAnswers(turnId: string): void {
    this.#quietChannelTurns.delete(turnId);
    this.#restartWaitingResultCount(turnId);
  }

  reportRoutineFailure(
    agentId: string,
    turnId: string,
    reason: string,
    channelRun: boolean,
    alreadyAsked: boolean,
  ): RoutineFailureReport | null {
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (!channelRun && !deliveries.some(({ delivery }) => delivery.sender.kind === "routine")) return null;
    if (!alreadyAsked && !this.#reportsFailure(turnId)) {
      this.#questionedFailures.set(turnId, reason);
      this.#noUpdateTurns.delete(turnId);
      this.#quietChannelTurns.delete(turnId);
      return "questioned";
    }
    this.#reportedFailures.set(turnId, reason);
    return "failed";
  }

  withdrawRoutineFailure(agentId: string, turnId: string, channelRun: boolean): RoutineFailureWithdrawal | null {
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    if (!channelRun && !deliveries.some(({ delivery }) => delivery.sender.kind === "routine")) return null;
    if (this.#reportedFailures.has(turnId)) return "failed";
    this.#questionedFailures.delete(turnId);
    return "withdrawn";
  }

  #reportsFailure(turnId: string): boolean {
    return this.#reportedFailures.has(turnId) || this.#questionedFailures.has(turnId);
  }

  #quietRoutineTurn(
    agentId: string,
    threadId: string | null,
    deliveries: readonly DeliveryContext[],
    noUpdateCalled = false,
    answered: (delivery: QueueDelivery) => boolean = () => false,
  ): boolean {
    const publicThreadId = threadId === null ? null : this.#conversation.publicThreadId(agentId, threadId);
    const quietWake = ({ id }: QueueDelivery) => noUpdateCalled && this.#hooks.continuesWait(id);
    return (
      deliveries.length > 0 &&
      (!this.#conversation.isExecutionThread(publicThreadId) ||
        (publicThreadId !== null && this.#hooks.isRoutineThread(publicThreadId)) ||
        deliveries.every(({ delivery }) => quietWake(delivery) || this.#hooks.runsInWaitThread(delivery.id))) &&
      deliveries.every(
        ({ delivery }) =>
          quietWake(delivery) ||
          (teammateRequest(delivery, this.#followsUpOwnAnswer) && answered(delivery)) ||
          this.#quietTeammateTurnDelivery(delivery) ||
          (delivery.sender.kind === "routine" && this.#hooks.quietRoutineDelivery(delivery.id)) ||
          (noUpdateCalled && this.#continuesQuietRun(delivery)),
      )
    );
  }

  #threadSnapshot(agentId: string, threadId: string): ConversationSnapshot {
    return this.#conversation.ensureSnapshot(agentId, this.#conversation.publicThreadId(agentId, threadId));
  }

  #quietResultTurn(snapshot: ConversationSnapshot, turnId: string, deliveries: readonly DeliveryContext[]): boolean {
    return (
      this.#resultsAfterAnswer(snapshot, turnId, deliveries) ||
      this.#channelReturnTurn(snapshot, deliveries) ||
      this.#skippableTaskReports(deliveries)
    );
  }

  #channelReturnTurn(snapshot: ConversationSnapshot, deliveries: readonly DeliveryContext[]): boolean {
    return (
      deliveries.length > 0 &&
      !this.#conversation.isExecutionThread(snapshot.threadId) &&
      deliveries.every(({ delivery }) => this.#mailbox.isChannelReturn(delivery))
    );
  }

  #resultsAfterAnswer(snapshot: ConversationSnapshot, turnId: string, deliveries: readonly DeliveryContext[]): boolean {
    if (deliveries.length === 0 || deliveries.some(({ channelId }) => channelId !== undefined)) return false;
    if (this.#conversation.channelForThread(snapshot.threadId) !== null) return false;
    return deliveries.every(({ delivery }) => {
      const request = this.#mailbox.ownRequestOfResult(delivery);
      if (request === null) return false;
      const { threadId } = snapshot;
      const storedTurn = (id: string) =>
        threadId ? this.#store.database.readTurnConversation(snapshot.agentId, threadId, id).messages : [];
      if (
        !snapshot.messages.some((message) => message.turnId === request.turnId) &&
        storedTurn(request.turnId).length === 0
      )
        return false;
      const requestedAt = Date.parse(request.createdAt);
      const answersLater = (message: ConversationMessage) =>
        Date.parse(message.createdAt) > requestedAt && isAgentAnswer(message);
      const otherTurn = (id: string | undefined): id is string =>
        id !== undefined && id !== request.turnId && id !== turnId;
      return (
        snapshot.messages.some(
          (message) =>
            otherTurn(message.turnId) &&
            answersLater(message) &&
            this.#tookTeammateResult(snapshot.agentId, message.turnId),
        ) ||
        this.#mailbox
          .resultTurnsSince(snapshot.agentId, request.createdAt)
          .some((id) => otherTurn(id) && storedTurn(id).some(answersLater))
      );
    });
  }

  #tookTeammateResult(agentId: string, turnId: string): boolean {
    return this.#mailbox
      .completedDeliveriesOfTurn(agentId, turnId)
      .some(({ delivery }) => this.#mailbox.ownRequestOfResult(delivery) !== null);
  }

  #routineRequest(delivery: QueueDelivery): string | undefined {
    return isAgentReport(delivery) ? this.#mailbox.routineDeliveryOfAnswer(delivery)?.delivery.id : undefined;
  }

  #routineReplySource(deliveries: readonly DeliveryContext[]): string | undefined {
    const sources = new Set(
      deliveries.map(({ delivery }) =>
        delivery.sender.kind === "user" || isAgentReport(delivery)
          ? this.#mailbox.routineDeliveryOfAnswer(delivery, true)?.delivery.id
          : undefined,
      ),
    );
    return sources.size === 1 ? sources.values().next().value : undefined;
  }

  #continuesQuietRun(delivery: DeliveryContext["delivery"]): boolean {
    const deliveryId = this.#routineRequest(delivery);
    return deliveryId !== undefined && this.#hooks.quietRoutineDelivery(deliveryId);
  }

  #quietTeammateTurnDelivery(delivery: QueueDelivery): boolean {
    return quietTeammateTurnDelivery(
      delivery,
      (request) => this.#mailbox.hasOwnReplyFrom(request.id),
      this.#followsUpOwnAnswer,
    );
  }

  readonly #followsUpOwnAnswer = (delivery: QueueDelivery): boolean => this.#mailbox.followsUpOwnAnswer(delivery);

  readonly #completeTurn = Effect.fn("TurnLifecycle.completeTurn")(
    function* (
      this: TurnLifecycle,
      agentId: string,
      threadId: string,
      turnId: string,
      status: string,
      preRemovedRunning: RunningTurn | undefined,
      stoppedSteers: readonly string[],
    ) {
      const lowMemoryStop = this.#providerExitTurns.get(turnId) ?? null;
      const providerExited = this.#providerExitTurns.delete(turnId);
      if (this.#completingTurns.has(turnId) || this.#endedTurns.has(turnId)) return;
      this.#releaseQuietAnswers(turnId);
      const running = preRemovedRunning ?? this.#runningTurns.get(turnId);
      this.#hooks.stopDelegatedSubagents?.(turnId);
      this.#runningTurns.delete(turnId);
      this.#markEnded(turnId);
      this.#completingTurns.add(turnId);
      const stopReason = this.#keepStopNote(agentId, threadId, turnId, status);
      if (this.#hooks.turnStopped(agentId, this.#taskForThread(agentId, threadId), turnId))
        this.#silentRetries.delete(turnId);
      const silentRetry = this.#silentRetries.has(turnId) && status !== "completed";
      const userDeclined = this.#attention.takeUserDecline(agentId, threadId);
      const toolOutcomes = this.#traces.toolOutcomes(turnId);
      const trace = this.#finishTrace(
        agentId,
        turnId,
        status,
        running?.sentAt ?? null,
        running?.start?.session ?? null,
      );
      this.#showFinishedReplies(this.#replyMask.finishTurn(turnId));
      const noUpdateSteps = this.#noUpdateSteps.get(turnId);
      this.#noUpdateSteps.delete(turnId);
      const noUpdateCalled = this.#noUpdateTurns.delete(turnId);
      const answeredBeforeNoUpdate = this.#answeredBeforeNoUpdate.delete(turnId);
      const taskStarted = this.#taskStartTurns.delete(turnId);
      const planMark = this.#turnPlanMarks.get(turnId);
      this.#turnPlanMarks.delete(turnId);
      const quietChannelRun = this.#quietChannelTurns.has(turnId);
      this.#quietEmptyAnswers.delete(turnId);
      this.#clearQuietEnd(turnId);
      const confirmedFailure = this.#reportedFailures.get(turnId);
      this.#reportedFailures.delete(turnId);
      const questionedFailure = this.#questionedFailures.get(turnId);
      this.#questionedFailures.delete(turnId);
      if (questionedFailure !== undefined && status !== "completed") this.#hooks.routineRunFailed?.(turnId);
      if (running) {
        this.#keepTurnTiming(turnId, running);
        logger.info("A turn finished.", {
          provider: running.client.provider,
          model: this.#hooks.turnModel(agentId, turnId),
          status,
          waitMs: running.sentAt === null ? null : Math.max(0, running.startedAt - running.sentAt),
          firstOutputMs: running.firstOutputAt === null ? null : running.firstOutputAt - running.startedAt,
          durationMs: Date.now() - running.startedAt,
        });
      }
      const reportedError = this.#turnErrors.get(turnId);
      const shownError = this.#shownTurnErrors.get(turnId);
      this.#shownTurnErrors.delete(turnId);
      const saysWhyNoBackup = shownError?.saysWhyNoBackup === true && shownError.message === reportedError;
      this.#turnErrors.delete(turnId);
      const failureCause = isGeminiLocationRefusal(running?.client.provider, reportedError ?? "")
        ? "unknown"
        : this.#turnCauses.get(turnId);
      this.#turnCauses.delete(turnId);
      const followed = this.#followedModels.get(threadId);
      this.#followedModels.delete(threadId);
      const needsFreshSession = this.#freshSessionTurns.delete(turnId);
      const refusedRequest = this.#refusedRequestTurns.delete(turnId);
      this.#turnRetries.delete(turnId);
      this.#forgetRetries(turnId);
      this.#lastTurnItems.delete(turnId);
      this.#capacityNotices.delete(turnId);
      this.#retryNotices.delete(turnId);
      const imageLimitChat = this.#imageLimitChat(agentId, threadId, turnId);
      const imageLimitRepeated =
        imageLimitChat !== null && this.#imageLimitedChats.get(imageLimitChat.key) === imageLimitChat.model;
      const contextFull = this.#contextFullTurns.delete(turnId) && running !== undefined && status === "failed";
      const compactionRefused =
        this.#compactionRefusedTurns.delete(turnId) && running !== undefined && status === "failed";
      const knownRefusal = contextFull
        ? sourceText("error.provider.codexContextFull", { provider: agentProviderName("codex") })
        : compactionRefused
          ? sourceText("error.provider.codexCompactionRefused", { provider: agentProviderName("codex") })
          : running !== undefined &&
              status === "failed" &&
              reportedError !== undefined &&
              reportedError !== running.promptBlock
            ? refusedSessionFailure(
                running.client.provider,
                reportedError,
                {
                  contextWindow: running.client.contextWindow?.(threadId) ?? null,
                  localServer: running.client.servesLocalModel?.(threadId) ?? false,
                },
                imageLimitRepeated,
              )
            : null;
      const cancelledImageFailure =
        knownRefusal === null &&
        running !== undefined &&
        status === "failed" &&
        reportedError !== undefined &&
        reportedError !== running.promptBlock
          ? this.#cancelledImageRequest(agentId, turnId, running.client.provider, reportedError)
          : null;
      const earlierImageFailure =
        knownRefusal === null &&
        status === "failed" &&
        reportedError !== undefined &&
        this.#stopsOnEarlierImage(agentId, threadId, turnId, running, reportedError)
          ? sourceText("error.provider.opencodeInputRefused")
          : null;
      const generalRefusal =
        refusedRequest &&
        running !== undefined &&
        status === "failed" &&
        reportedError !== undefined &&
        reportedError !== running.promptBlock
          ? refusedRequestFailure(running.client.provider, reportedError)
          : null;
      const refusedFailure = knownRefusal ?? cancelledImageFailure ?? earlierImageFailure ?? generalRefusal;
      const refused = running !== undefined && refusedFailure !== null;
      const refusedPicture = running !== undefined && refusesSentPicture(running.client.provider, reportedError ?? "");
      const refusedFiles =
        !refusedPicture && refusesUnreadableFile(running?.client.provider, refusedFailure)
          ? (running?.readFiles ?? [])
          : [];
      const refusedSound = refusesUnreadableSound(running?.client.provider, refusedFailure);
      if (status === "completed") this.#hooks.forgetRefusedInput(agentId, threadId);
      else if (refusedSound) this.#hooks.keepRefusedSound(agentId, threadId);
      this.#hooks.forgetKeptToolPromises(agentId, threadId);
      const block = this.#safetyBlockedTurns.get(turnId);
      this.#safetyBlockedTurns.delete(turnId);
      const safetyFailure = block
        ? yield* this.#dropSafetyBlockedTurn(
            block,
            agentId,
            running &&
              (!running.acted || (block.provider === "claude" && !running.compacted)) &&
              !running.carriedHistory &&
              !block.inCompaction
              ? running.client
              : null,
            threadId,
            turnId,
            reportedError ?? "",
          )
        : null;
      const limited = status === "failed" && this.#limitedTurns.has(turnId);
      const { resetsAt = null, spendLimit } = this.#limitedTurns.get(turnId) ?? {};
      this.#limitedTurns.delete(turnId);
      const backupWait = this.#backupWaitTurns.delete(turnId);
      const heldText = this.#heldTurnTexts.get(turnId) ?? null;
      this.#heldTurnTexts.delete(turnId);
      const creditsRefused = this.#creditsRefusedTurns.delete(turnId);
      const heldError = this.#failoverTurns.get(turnId);
      this.#failoverTurns.delete(turnId);
      const failover = heldError && this.#withSpendReset(turnId, heldError);
      this.#sideThreadSpendResets.delete(turnId);
      const compactionFailure = this.#compactionFailures.get(turnId);
      this.#compactionFailures.delete(turnId);
      this.#deltas.flushTurn(turnId);
      yield* this.#images.waitForOperations(threadId, turnId);
      const association = this.#turnAssociations.get(turnId);
      if (association) yield* Deferred.await(association).pipe(Effect.catch(() => Effect.void));
      const memoryStatus = this.#unansweredChannelTurns.delete(turnId) ? "completed" : status;
      const memoryChanges = this.#memories.finishTurn(turnId, memoryStatus).get(agentId) ?? [];
      yield* this.#store.studioHistory.finishTurn(agentId, turnId);
      const workspace = this.#store.get(agentId)?.workspacePath;
      const instructionsChange = yield* this.#instructions.finishTurn(agentId, turnId, workspace);
      const transientRoutine = this.#conversation.isRoutineSession(threadId);
      const failedOnProvider = failover !== undefined && !limited && status === "failed" && running !== undefined;
      const sentMessages =
        failedOnProvider || (limited && running !== undefined) || refused
          ? this.#mailbox.sentFromTurn(agentId, turnId)
          : [];
      const mayRunAgain = failedOnProvider && !running.acted;
      const tokenRefused = failover !== undefined && isRefusedGeminiToken(failover.context.provider, failover.message);
      const stoppedAfterWork =
        failedOnProvider && (sentMessages.length > 0 || this.#carriesWork(agentId, turnId, running));
      const spentAfterWork = stoppedAfterWork && failover.context.causeCode === "usage_limit";
      const failedAfterWork =
        stoppedAfterWork &&
        (CONTINUE_CAUSES.has(failover.context.causeCode) ||
          (failover.continuesAfterWork === true && this.#hooks.automaticBackupReady(agentId, turnId)));
      const mayContinue = spentAfterWork || failedAfterWork;
      const freshAfterLoop = this.#loopRestartTurns.delete(turnId) && compactionFailure?.loop === true;
      const failingSession =
        running !== undefined &&
        !refused &&
        (freshAfterLoop ||
          this.#countSessionFailure(
            running,
            threadId,
            status,
            !limited &&
              !running.serverLost &&
              (running.client.provider !== "opencode" || mayComeFromOpenCodeSession(failureCause, reportedError)) &&
              failover?.context.causeCode !== "usage_limit" &&
              compactionFailure === undefined &&
              !transientRoutine,
            needsFreshSession,
          ));
      const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
      const newChatFollows =
        this.#hooks.newChatRequested(agentId) && publicThreadId === this.#store.get(agentId)?.threadId;
      const shouldCompact =
        !refused &&
        !failingSession &&
        !limited &&
        !silentRetry &&
        !mayRunAgain &&
        !mayContinue &&
        !transientRoutine &&
        !newChatFollows &&
        (yield* this.#compaction.reserveAtLimit(agentId, threadId, turnId));
      this.#browser.endControl(publicThreadId, turnId);
      if (status === "completed") this.#loopRestartChats.get(agentId)?.delete(publicThreadId);
      const snapshot = this.#conversation.ensureSnapshot(agentId, publicThreadId);
      if (snapshot.activeTurnId === turnId || !this.#runningTurns.has(snapshot.activeTurnId ?? ""))
        snapshot.activeTurnId = null;
      const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
      const taskTurn = this.#conversation.isTaskThread(snapshot.threadId);
      const laneTaskId = taskTurn ? this.#taskForThread(agentId, threadId) : null;
      const releaseTaskQueue = () => {
        if (laneTaskId === null || !running?.unprompted || status === "interrupted") return;
        this.#hooks.releaseTaskQueue(
          agentId,
          laneTaskId,
          deliveries.map(({ delivery }) => delivery.id),
        );
      };
      releaseTaskQueue();
      const routineRun =
        transientRoutine || (taskTurn && routineRunTurn(deliveries) && this.#hooks.isRoutineThread(publicThreadId));
      const runsAgainAfterRefusal =
        refused &&
        cancelledImageFailure === null &&
        deliveries.length > 0 &&
        (taskTurn || !this.#conversation.isExecutionThread(snapshot.threadId)) &&
        (deliveries.every(({ delivery }) => !this.#refusedRetries.has(delivery.id)) ||
          this.#mayRetryAlone(deliveries)) &&
        !(refusedPicture && userPictures(deliveries).length > 0);
      const unencodableInNewSession =
        refused &&
        !running.produced &&
        deliveries.length > 0 &&
        deliveries.every(({ delivery }) => this.#refusedRetries.has(delivery.id)) &&
        isUnencodableAntigravityText(running.client.provider, reportedError ?? "");
      const keepsNewSession =
        unencodableInNewSession &&
        deliveries.every(({ delivery }) => this.#refusedRetries.get(delivery.id) === "together");
      if (runsAgainAfterRefusal && !(compactionRefused ? running.wroteOutput : running.produced)) {
        if ((contextFull || compactionRefused) && !taskTurn)
          this.#hooks.emitError(
            "agent_warning",
            sourceText(
              contextFull ? "error.provider.codexContextRestarted" : "error.provider.codexCompactionRestarted",
              {
                provider: agentProviderName(running.client.provider),
              },
            ),
            agentId,
            {
              provider: running.client.provider,
              model: this.#hooks.turnModel(agentId, turnId),
              turnId,
              severity: "warning",
            },
          );
        yield* this.#retryRefusedTurn(agentId, threadId, turnId, snapshot, deliveries);
        this.#forgetItemTurns(turnId);
        return;
      }
      const refusedInGeneral = generalRefusal !== null && refusedFailure === generalRefusal;
      const channelMayRunAgain =
        deliveries.length === 1 &&
        deliveries.every(
          ({ channelId, delivery }) =>
            channelId !== undefined &&
            !this.#refusedRetries.has(delivery.id) &&
            !this.#hooks.channelResultPosted(delivery.id),
        );
      const lostSession =
        refused && reportedError !== undefined && isLostSessionRefusal(running.client.provider, reportedError);
      const chatAppRunsInNewSession =
        lostSession &&
        !running.produced &&
        deliveries.length > 0 &&
        deliveries.every(
          ({ delivery }) =>
            this.#mailbox.messagingOrigin(delivery.id) !== null && !this.#refusedRetries.has(delivery.id),
        );
      const channelRunsInNewSession =
        refused &&
        !running.produced &&
        reportedError !== undefined &&
        (refusedInGeneral || refusedSound || lostSession) &&
        channelMayRunAgain &&
        (yield* this.#channelsKeepDeliveries(deliveries, true));
      if (chatAppRunsInNewSession || channelRunsInNewSession) {
        if (chatAppRunsInNewSession) this.#hooks.sendChatAppHistoryAgain(publicThreadId);
        yield* this.#retryRefusedTurn(agentId, threadId, turnId, snapshot, deliveries);
        this.#forgetItemTurns(turnId);
        return;
      }
      const answeredBeforeRefusal = runsAgainAfterRefusal
        ? deliveries.filter(({ delivery }) => this.#answeredInTurn(agentId, turnId, delivery))
        : [];
      let continuesAfterRefusal =
        refused &&
        (runsAgainAfterRefusal || (refusedSound && channelMayRunAgain)) &&
        answeredBeforeRefusal.length < deliveries.length &&
        !limited &&
        failover === undefined &&
        compactionFailure === undefined &&
        reportedError !== undefined &&
        (isImageCountDiagnostic(reportedError)
          ? !imageLimitRepeated
          : continuesInNewSession(running.client.provider, refusedFailure));
      this.#noteImageLimit(imageLimitChat, status, reportedError);
      const channelTurn = !taskTurn && this.#conversation.isExecutionThread(snapshot.threadId);
      const compactionContinuation =
        compactionFailure !== undefined &&
        !compactionFailure.loop &&
        failover === undefined &&
        status === "failed" &&
        running !== undefined &&
        !limited &&
        !channelTurn &&
        !routineRun &&
        (!taskTurn || laneTaskId !== null) &&
        this.#planContinues(agentId, laneTaskId, turnId, deliveries, undefined) === "allowed"
          ? this.#planContinuation[compactionFailure.exited ? "afterProviderExit" : "afterFailedCompaction"]({
              agentId,
              taskId: laneTaskId,
              deliveryIds: deliveries.map(({ delivery }) => delivery.id),
              plan: continuationPlan(
                snapshot.messages.find((message) => message.id === `${turnId}:plan`)?.plan ?? null,
                planMark,
              ),
              earlierPlan: earlierPlanOf(snapshot.messages, turnId, (planTurnId) =>
                this.#mailbox.planWaitedForUser(agentId, planTurnId),
              ),
              briefedThread: this.#briefedThread(agentId, laneTaskId, deliveries),
            })
          : null;
      const carriesWork = sentMessages.length > 0 || this.#carriesWork(agentId, turnId, running);
      const waitsHere = channelTurn
        ? deliveries.some(({ channelId }) => channelId !== undefined)
        : deliveries.every(({ channelId }) => channelId === undefined);
      const continuing =
        limited &&
        carriesWork &&
        deliveries.length > 0 &&
        (waitsHere || this.#hooks.mayContinueOnBackup(agentId, turnId)) &&
        (yield* this.#channelsKeepDeliveries(deliveries, backupWait));
      if (continuesAfterRefusal) continuesAfterRefusal = yield* this.#channelsKeepDeliveries(deliveries, true);
      const repeatable = limited && deliveries.length > 0 && running !== undefined && (continuing || !running.acted);
      const answeredAtLimit = repeatable
        ? deliveries.filter(({ delivery }) => this.#answeredInTurn(agentId, turnId, delivery))
        : [];
      const requeue = repeatable && answeredAtLimit.length < deliveries.length && (!channelTurn || continuing);
      const resumed =
        limited && running?.unprompted === true && deliveries.length === 0 && !channelTurn && !transientRoutine
          ? this.#backgroundWork(agentId, turnId, snapshot, running)
          : null;
      const model = this.#hooks.turnModel(agentId, turnId);
      const run = this.#hooks.turnAccount(agentId, turnId);
      const failedKey = this.#usageLimits.failureKey(agentId, model, run);
      const channelTask = this.#channelTask(snapshot.threadId, deliveries);
      const localOutage =
        failedOnProvider && !tokenRefused && failedKey !== null && deliveries.length > 0 && failover.offline === true;
      const movedUp = this.#usageLimits.movedUpTo(agentId, model, run);
      const backupTakes = () =>
        ((mayRunAgain || failedAfterWork) && this.#hooks.mayFailOver(agentId, turnId)) ||
        (spentAfterWork && this.#hooks.mayContinueOnBackup(agentId, turnId));
      const asksAgain =
        mayRunAgain &&
        failedKey !== null &&
        !channelTask &&
        failover.context.causeCode === "empty_answer" &&
        failover.failedSilently !== true &&
        this.#mayAskAgain(deliveries);
      const movesToBackup =
        !asksAgain &&
        !localOutage &&
        (mayRunAgain || mayContinue) &&
        failedKey !== null &&
        deliveries.length > 0 &&
        (!channelTask || movedUp) &&
        deliveries.every(({ delivery }) => !this.#failoverRetries.get(delivery.id)?.has(failedKey)) &&
        backupTakes();
      const answeredDeliveries =
        movesToBackup || localOutage
          ? deliveries.filter(({ delivery }) => this.#answeredInTurn(agentId, turnId, delivery))
          : [];
      const openDeliveries = deliveries.filter((context) => !answeredDeliveries.includes(context));
      const failedOver =
        movesToBackup &&
        openDeliveries.length > 0 &&
        (!channelTask || (yield* this.#channelsKeepDeliveries(openDeliveries, true)));
      const answeredOnly = movesToBackup && openDeliveries.length === 0;
      const sentFinalResults =
        answeredOnly &&
        deliveries.every(
          ({ delivery }) =>
            isTeammateRequest(delivery) && this.#mailbox.hasFinalResultFrom(agentId, delivery.messageId),
        );
      const mayRunHere =
        !movesToBackup &&
        (mayRunAgain || (failedOnProvider && tokenRefused)) &&
        failedKey !== null &&
        deliveries.length > 0 &&
        deliveries.every(({ delivery }) => !this.#failoverRetries.get(delivery.id)?.has(failedKey));
      const [onlyDelivery] = deliveries;
      const channelRetry =
        mayRunHere &&
        channelTask &&
        deliveries.length === 1 &&
        onlyDelivery !== undefined &&
        failover.context.causeCode === "empty_answer" &&
        (yield* this.#hooks.keepChannelDelivery(onlyDelivery.delivery.id, trace?.costUsd ?? null));
      const channelRunsAgain = channelRetry === "requeue";
      const offlineRunsAgain =
        localOutage &&
        openDeliveries.length > 0 &&
        this.#conversation.channelForThread(snapshot.threadId) === null &&
        deliveries.every(({ delivery }) => (this.#offlineRuns.get(delivery.id) ?? 0) < OFFLINE_RUN_LIMIT);
      const runsAgainHere =
        asksAgain ||
        channelRunsAgain ||
        offlineRunsAgain ||
        (mayRunHere &&
          this.#conversation.channelForThread(snapshot.threadId) === null &&
          (tokenRefused ||
            (failover.context.causeCode === "stalled" && !running.produced) ||
            (failover.context.causeCode === "empty_answer" &&
              deliveries.every(({ delivery }) => teammateReply(delivery)))));
      const runsSilentAgain =
        silentRetry &&
        !refused &&
        !limited &&
        !failedOver &&
        !runsAgainHere &&
        !channelTurn &&
        !transientRoutine &&
        deliveries.length > 0;
      const silentEnd = silentRetry || this.#openBotStops.get(turnId) === "stalled";
      const removedPictures =
        status !== "completed" && !refused && running && (silentEnd || stopReason === "user_stop")
          ? yield* this.#removeUnansweredPictures(running, turnId, deliveries, {
              stoppedByUser: !silentEnd,
              runsAgain: runsSilentAgain || runsAgainHere || failedOver,
            })
          : false;
      if (stopReason === "user_stop" && !removedPictures)
        yield* this.#noteStoppedSteers(agentId, threadId, stoppedSteers);
      const waitsForSignIn =
        status === "failed" &&
        failureCause === "authentication" &&
        !limited &&
        !failedOver &&
        !runsAgainHere &&
        running?.acted === false &&
        !channelTurn &&
        !taskTurn &&
        !transientRoutine &&
        !this.#hooks.inMessagingLane(agentId, publicThreadId) &&
        deliveries.length > 0 &&
        deliveries.every(({ delivery }) => delivery.sender.kind === "user") &&
        this.#hooks.signInMissing(agentId, turnId);
      const continuedWork = Effect.gen({ self: this }, function* () {
        let workSteps: string | undefined;
        if (running) {
          const history = yield* readCapturedSteps(running.client, threadId, turnId).pipe(
            Effect.timeout("2 seconds"),
            Effect.result,
          );
          if (Result.isSuccess(history)) workSteps = history.success.get(turnId);
          else logger.warn("Could not read the interrupted turn's work steps.", { error: history.failure });
        }
        if (trace) this.#attachTrace(snapshot.messages, turnId, trace);
        const traceSteps = trace
          ? trace.steps
              .filter((step) => step.kind === "tool")
              .map(
                (step) =>
                  `${step.command ?? step.text ?? "tool"} (${step.endedAt === null ? "interrupted" : step.failed ? "failed" : "completed"})`,
              )
              .join("\n")
          : "";
        const steps =
          workSteps || (traceSteps ? `Full tool results are unavailable. Verify the saved work.\n${traceSteps}` : "");
        return {
          turnId,
          previousTurnIds: [turnId],
          workSteps: this.#hooks.redactMcp([steps, this.#sentMessagesNote(sentMessages)].filter(Boolean).join("\n\n")),
        };
      });
      const subagents = snapshot.messages.find((message) => message.id === `${turnId}:subagents`);
      const turnAgent = this.#store.get(agentId);
      const ownChat = !transientRoutine && snapshot.threadId === turnAgent?.threadId;
      const keepsHelpers = ownChat || (taskTurn && routineRun);
      const working = new Set(
        keepsHelpers ? this.#workingCodexChildren(turnId).map(({ threadId: child }) => child) : [],
      );
      for (const rows of [subagents?.subagents, this.#hiddenRunning(turnId)])
        stopRunningSubagents(rows, new Date().toISOString(), { background: false, keep: working });
      if (this.#trackSubagents(agentId, turnId, subagents?.subagents)) this.#hooks.emitRuntimeSnapshot();
      if (transientRoutine && !this.#subagentsWork(agentId, turnId)) this.#archivableRoutineSessions.add(threadId);
      for (const [childId, parent] of this.#codexChildren)
        if (parent.turnId === turnId && !working.has(childId)) this.#codexChildren.delete(childId);
      if (!keepsHelpers || status === "interrupted")
        for (const owner of this.#codexOwners.values()) if (owner.parentTurnId === turnId) owner.parentTurnId = null;
      for (const [childId, parent] of this.#codexChildUsage)
        if (parent.turnId === turnId && !working.has(childId)) this.#codexChildUsage.delete(childId);
      for (const message of snapshot.messages) {
        if (message.status !== "streaming") continue;
        if (message.turnId !== turnId && this.#itemTurns.get(message.id) !== turnId) continue;
        if (isCutText(message)) this.#noteUnfinishedText(message.id);
        message.status = normalizeCompletionStatus(
          repeatable ||
            resumed ||
            failedOver ||
            runsAgainHere ||
            runsSilentAgain ||
            waitsForSignIn ||
            compactionContinuation ||
            continuesAfterRefusal
            ? "interrupted"
            : status,
        );
        markIncompleteMediaGeneration(message, message.status);
      }
      this.#dropSkippedWelcomeReply(snapshot.messages, turnId);
      this.#forgetItemTurns(turnId);
      if (resumed) {
        const steps = running?.acted ? (yield* continuedWork).workSteps : "";
        if (steps)
          for (const continuation of resumed.continuations.values())
            continuation.workSteps = `${continuation.workSteps}\n\n${steps}`.slice(-6000);
        yield* this.#requeueTurn(
          agentId,
          threadId,
          turnId,
          snapshot,
          resumed.deliveries,
          "usage_limit",
          undefined,
          undefined,
          resumed.continuations,
        );
        releaseTaskQueue();
        if (!running?.credentialReplaced)
          yield* this.#usageLimits.reached(
            agentId,
            resetsAt,
            model,
            run,
            backupWait,
            creditsRefused,
            heldText,
            resumed.deliveries.map(({ delivery }) => delivery.id),
            spendLimit,
          );
        this.#hooks.scheduleDrain(agentId);
        return;
      }
      if (continuesAfterRefusal) {
        yield* this.#closeAnswered(snapshot, answeredBeforeRefusal);
        yield* this.#retryRefusedTurn(
          agentId,
          threadId,
          turnId,
          snapshot,
          deliveries.filter((context) => !answeredBeforeRefusal.includes(context)),
          yield* continuedWork,
          refusedFiles,
        );
        return;
      }
      if (requeue) {
        yield* this.#closeAnswered(snapshot, answeredAtLimit);
        const answered = new Set(answeredAtLimit);
        const waiting = deliveries.filter((delivery) => !answered.has(delivery));
        const resume = continuing ? yield* continuedWork : undefined;
        yield* this.#requeueTurn(
          agentId,
          threadId,
          turnId,
          snapshot,
          waiting,
          "usage_limit",
          resume,
          running?.failureReports,
        );
        if (!running?.credentialReplaced)
          yield* this.#usageLimits.reached(
            agentId,
            resetsAt,
            model,
            run,
            backupWait,
            creditsRefused,
            heldText,
            waiting.map(({ delivery }) => delivery.id),
            spendLimit,
          );
        this.#hooks.scheduleDrain(agentId);
        return;
      }
      if (waitsForSignIn) {
        if (failover) this.#showFailoverError(agentId, threadId, failover, true);
        const { provider } = running.client;
        const failure = reportedError ?? failover?.message;
        snapshot.messages.push(
          signInHasExpired(provider, failure)
            ? signInFailureNotice(turnId, provider, failure)
            : turnFailureNotice(turnId, this.#hooks.redactMcp(failure ?? ""), provider),
        );
        this.#hooks.holdForSignIn(
          agentId,
          provider,
          deliveries.map(({ delivery }) => delivery.id),
        );
        yield* this.#requeueTurn(
          agentId,
          threadId,
          turnId,
          snapshot,
          deliveries,
          "sign_in",
          undefined,
          running.failureReports,
        );
        this.#compaction.dropReservation(agentId, threadId, turnId);
        this.#hooks.scheduleDrain(agentId);
        return;
      }
      if (runsSilentAgain) {
        this.#silentRetries.set(turnId, "queued");
        const answered = deliveries.filter(({ delivery }) => this.#answeredInTurn(agentId, turnId, delivery));
        yield* this.#closeAnswered(snapshot, answered);
        yield* this.#requeueTurn(
          agentId,
          threadId,
          turnId,
          snapshot,
          deliveries.filter((delivery) => !answered.includes(delivery)),
          "silent_retry",
          carriesWork ? yield* continuedWork : undefined,
          running?.failureReports,
        );
        this.#hooks.scheduleDrain(agentId);
        return;
      }
      if (localOutage) this.holdUntilOnline(agentId, failedKey);
      if (failover && (failedOver || runsAgainHere) && failedKey !== null) {
        if (failedOver && this.#showsRefusedCredential(agentId, threadId, failover))
          this.#hooks.emitError("agent_error", failover.message, agentId, failover.context, failover.link);
        else this.#hooks.reportProviderFailure(agentId, failover);
        const runAgain = failedOver || localOutage ? openDeliveries : deliveries;
        if (failover.context.causeCode === "empty_answer") {
          if (mayRunAgain) dropSilentRun(snapshot.messages, turnId);
          else dropEmptyAttempts(snapshot.messages, turnId);
        }
        for (const { delivery } of runAgain) {
          if (localOutage) {
            this.#offlineRuns.set(delivery.id, (this.#offlineRuns.get(delivery.id) ?? 0) + 1);
            continue;
          }
          if (asksAgain) {
            this.#askedAgain.add(delivery.id);
            this.#emptyAnswerRetries.add(delivery.id);
            continue;
          }
          const failed = this.#failoverRetries.get(delivery.id) ?? new Set<string>();
          this.#failoverRetries.set(delivery.id, failed.add(failedKey));
          if (failover.context.causeCode === "empty_answer" && !channelTask && teammateReply(delivery))
            this.#emptyAnswerRetries.add(delivery.id);
          else this.#emptyAnswerRetries.delete(delivery.id);
        }
        if (failedOver || localOutage) yield* this.#closeAnswered(snapshot, answeredDeliveries);
        const marksFailure = failedOver || (channelRunsAgain && backupTakes());
        const windowReset = marksFailure ? yield* this.#spentWindowReset(agentId, model, run, failover) : null;
        yield* this.#requeueTurn(
          agentId,
          threadId,
          turnId,
          snapshot,
          runAgain,
          failedOver ? "moved_to_backup" : "ran_again",
          ((failedOver || localOutage) && (mayContinue || sentMessages.length > 0)) || (runsAgainHere && !mayRunAgain)
            ? yield* continuedWork
            : undefined,
          running?.failureReports,
        );
        if (marksFailure) yield* this.#markFailed(agentId, model, run, failover, windowReset, running);
        if (failingSession) yield* this.#dropFailingSession(agentId, threadId, running.client.provider);
        if (earlierImageFailure !== null) yield* this.#hooks.dropRefusedSession(agentId, threadId);
        if (failingSession && freshAfterLoop) this.#markLoopRestart(agentId, publicThreadId);
        if (localOutage && !this.#hooks.offlineBackupReady(agentId))
          this.offlineWait(
            agentId,
            runAgain.map(({ delivery }) => delivery.id),
            running.client.provider,
            model,
          );
        this.#hooks.scheduleDrain(agentId);
        return;
      }
      if (
        failover &&
        failedKey !== null &&
        !localOutage &&
        ((mayRunAgain && taskTurn && this.#hooks.mayFailOver(agentId, turnId)) ||
          (channelTask && channelRetry !== "scheduled" && backupTakes()) ||
          (movedUp && status === "failed") ||
          answeredOnly)
      )
        yield* this.#markFailed(
          agentId,
          model,
          run,
          failover,
          yield* this.#spentWindowReset(agentId, model, run, failover),
          running,
        );
      if (movedUp && status === "failed" && !limited && !localOutage)
        this.#usageLimits.moveUpFailed(agentId, model, run);
      if (failover && channelRetry !== "scheduled" && cancelledImageFailure === null && earlierImageFailure === null)
        this.#showFailoverError(agentId, threadId, failover, status === "failed" && !limited);
      if (compactionFailure && compactionContinuation) this.#hooks.reportProviderFailure(agentId, compactionFailure);
      else if (compactionFailure && status === "failed" && !failover)
        this.#showFailoverError(agentId, threadId, compactionFailure);
      if (limited) {
        if (!running?.credentialReplaced)
          yield* this.#usageLimits.reached(
            agentId,
            resetsAt,
            model,
            run,
            backupWait,
            creditsRefused,
            heldText,
            [],
            spendLimit,
          );
      } else if (status === "completed")
        yield* this.#usageLimits.completed(
          agentId,
          model,
          run,
          running ? (running.ownFailureAt ?? running.startedAt) : null,
        );
      let requeued = repeatable && channelTurn;
      for (const { delivery } of requeued ? deliveries : []) {
        if (yield* this.#hooks.requeueChannelDelivery(delivery.id)) continue;
        requeued = false;
        break;
      }
      const outcome = requeued || compactionContinuation ? "interrupted" : status;
      const stoppedProvider = running?.client.provider ?? this.#store.get(agentId)?.provider;
      const routineStopReason =
        providerExited &&
        status === "interrupted" &&
        !requeued &&
        stoppedProvider !== undefined &&
        deliveries.some(({ delivery }) => this.#openRoutineRun(delivery.id))
          ? (lowMemoryStop ??
            sourceText("error.agent.routineProviderStopped", { provider: agentProviderName(stoppedProvider) }))
          : null;
      const ownLane = !taskTurn && this.#conversation.channelForThread(snapshot.threadId) === null;
      const accountLimit =
        limited ||
        failureCause === "usage_limit" ||
        failureCause === "billing" ||
        (reportedError !== undefined && isUsageLimitDiagnostic(reportedError));
      const limitFailure =
        ownLane && outcome === "failed" && accountLimit
          ? this.#limitFailureOf(agentId, turnId, model, run, running?.startedOn, followed)
          : null;
      const staleLimitFailure = limitFailure !== null && !this.#runsOn(agentId, limitFailure);
      if (ownLane && outcome === "failed" && !staleLimitFailure) {
        this.#failedTurns.set(agentId, turnId);
        if (limitFailure) this.#limitFailures.set(agentId, limitFailure);
      } else if (ownLane) {
        this.#failedTurns.delete(agentId);
        this.#limitFailures.delete(agentId);
      }
      const failure = unencodableInNewSession
        ? sourceText("error.provider.antigravityStoppedInNewSession")
        : (refusedFailure ??
          safetyFailure ??
          (shownError !== undefined && shownError.message === reportedError ? shownError.shown : reportedError));
      if (refused && !keepsNewSession)
        yield* this.#hooks.dropRefusedSession(agentId, threadId, undefined, refusedFiles);
      if (refused || safetyFailure !== null) {
        const refusedContext =
          refused && failureCause === "context_too_long"
            ? { causeCode: failureCause, provider: running.client.provider, model, turnId }
            : undefined;
        const context =
          safetyFailure === null || block === undefined
            ? refusedContext
            : { causeCode: "content_blocked" as const, provider: block.provider, model, turnId };
        if (laneTaskId !== null && failure !== undefined) {
          this.#hooks.emitFailure({ code: "agent_error", agentId, causeCode: classifyFailure(failure), ...context });
          this.#hooks.taskFailed(laneTaskId, failure);
        } else this.#hooks.emitError("agent_error", failure, agentId, context);
      }
      if (failingSession)
        yield* this.#dropFailingSession(agentId, threadId, running.client.provider, userPictures(deliveries));
      if (failingSession && freshAfterLoop) this.#markLoopRestart(agentId, publicThreadId);
      const writtenAnswer = latestTurnAnswer(snapshot.messages, turnId)?.text;
      const isPlaceholder = this.#placeholderRule(running, deliveries);
      if (isPlaceholder) dropPlaceholderAnswers(snapshot, turnId, isPlaceholder);
      const answerText = latestTurnAnswer(snapshot.messages, turnId)?.text;
      const writtenText = latestTurnAnswer(
        snapshot.messages.filter((message) => !isNoUpdateAnswer(message.text)),
        turnId,
      )?.text;
      const resultSent = (delivery: QueueDelivery) =>
        !this.#conversation.isExecutionThread(snapshot.threadId) &&
        this.#sendsResult(agentId, turnId, delivery, deliveries, writtenText);
      const runWaits =
        questionedFailure !== undefined &&
        (deliveries.some(({ delivery }) => this.#hooks.channelWaitsForMember(delivery.id)) ||
          (running?.startedBackgroundWork === true && this.#waitingThreads.get(threadId)?.agentId === agentId) ||
          this.#ownWorkWaits(agentId, threadId, turnId, deliveries));
      const reportedFailure = confirmedFailure ?? (runWaits ? undefined : questionedFailure);
      if (outcome === "completed" && confirmedFailure === undefined && reportedFailure !== undefined)
        this.#hooks.routineRunFailed?.(turnId);
      const settles = outcome === "completed" && reportedFailure === undefined;
      if (routineRun && !settles) this.#hooks.forgetRoutineSource(threadId);
      const lateResult =
        settles &&
        noUpdateCalled &&
        ((writesNoAnswer(snapshot, turnId) && this.#quietResultTurn(snapshot, turnId, deliveries)) ||
          (!answeredBeforeNoUpdate &&
            !deliveries.some(({ delivery }) => this.#mailbox.steeredIntoOtherWork(delivery.id)) &&
            writesOnlyText(snapshot, turnId) &&
            this.#resultsAfterAnswer(snapshot, turnId, deliveries)));
      const quietTurn =
        settles &&
        (this.#continuesQuietTurns(running?.continues, deliveries) ||
          this.#quietRoutineTurn(agentId, snapshot.threadId, deliveries, noUpdateCalled, resultSent) ||
          (routineRun && routineRunTurn(deliveries) && (noUpdateCalled || isNoUpdateAnswer(answerText ?? ""))) ||
          lateResult);
      const silentUpdate =
        settles &&
        running?.acted === false &&
        writesNoAnswer(snapshot, turnId) &&
        (this.#ownTaskReports(deliveries) ||
          this.#continuesOnlyClosedWaits(deliveries) ||
          (reportedError === undefined && running.narration === null && informationalTaskTurn(deliveries)));
      if (silentUpdate) dropEmptyAttempts(snapshot.messages, turnId);
      const includesRoutine = deliveries.some(({ delivery }) => delivery.sender.kind === "routine");
      const heldAnswer = routineRun ? answerBeforeContinuation(snapshot.messages, deliveries, turnId) : undefined;
      const quiet =
        silentUpdate ||
        (settles &&
          (quietTurn
            ? settleQuietRoutineTurn(
                snapshot,
                turnId,
                noUpdateCalled || answeredRequestTurn(deliveries, snapshot, turnId, this.#followsUpOwnAnswer),
                running?.client.provider ?? this.#store.get(agentId)?.provider,
                routineRunTurn(deliveries),
                this.#callTextEndsRun(agentId, snapshot.threadId, deliveries),
              )
            : quietChannelRun
              ? settleQuietChannelTurn(snapshot, turnId)
              : !channelTurn && !includesRoutine && dropNoUpdateAnswers(snapshot, turnId)));
      if (quiet && quietTurn) {
        keepNewest(this.#quietTurns, turnId);
        if (includesRoutine && heldAnswer === undefined)
          this.#hooks.routineRunEndedQuiet(
            agentId,
            turnId,
            !this.#runDeliveredOrWaits(agentId, threadId, turnId, deliveries, snapshot.messages),
          );
      }
      if (settles && running?.unprompted && deliveries.length === 0 && running.continues.length > 0)
        for (const id of [turnId, running.backgroundOrigin]) if (id) keepNewest(this.#followUpTurns, id);
      if (!quiet) this.#quietChannelTurns.delete(turnId);
      if (routineRun && settles && !quiet && running)
        yield* this.#addHiddenRoutineReport(agentId, laneTaskId, turnId, snapshot, deliveries, running.client.provider);
      let latestAssistant = latestTurnAnswer(snapshot.messages, turnId);
      const hiddenAnswer =
        !quiet &&
        latestAssistant === undefined &&
        writtenAnswer !== undefined &&
        isNoResponseRequestedAnswer(writtenAnswer)
          ? writtenAnswer
          : undefined;
      const judgedAnswer = latestAssistant?.text ?? hiddenAnswer;
      const markerAnswer = includesRoutine && latestAssistant !== undefined && isNoUpdateAnswer(latestAssistant.text);
      let routineDelivery = routineRun ? deliveries[0]?.delivery.id : undefined;
      if (!routineRun && laneTaskId && this.#hooks.isRoutineThread(publicThreadId)) {
        if (deliveries.length) routineDelivery = this.#routineReplySource(deliveries);
        else if (running?.unprompted && running.continues.length)
          routineDelivery = this.#mailbox.routineDeliveryOfTurns(agentId, running.continues, laneTaskId, true)?.delivery
            .id;
      }
      const requestTurns = turnIdsOfRequest(turnId, deliveries);
      const mayContinueTurn =
        outcome === "completed" &&
        this.#continuesAlone(agentId) &&
        !userDeclined &&
        reportedFailure === undefined &&
        running !== undefined &&
        !silentUpdate &&
        !channelTurn &&
        !this.#onlyWelcomed(snapshot, turnId, deliveries, trace) &&
        (!taskTurn || laneTaskId !== null) &&
        !this.#mailbox.awaitsTeammate(agentId, laneTaskId, requestTurns) &&
        !this.#hooks.awaitsChannelResult(agentId, laneTaskId, requestTurns) &&
        !this.#hooks.briefedTaskWorks(agentId, laneTaskId, requestTurns) &&
        !this.#hooks.workflowRunWorks(agentId, laneTaskId, requestTurns) &&
        !this.#onlyRepliesToWaitedRequest(agentId, deliveries);
      const mayContinueAlone = mayContinueTurn && !routineRun;
      const mayContinueRoutineRun =
        mayContinueTurn &&
        routineRun &&
        !transientRoutine &&
        !quiet &&
        !markerAnswer &&
        latestAssistant !== undefined &&
        !taskStarted &&
        running.startedBackgroundWork !== true &&
        this.#mayContinueRoutineRun(agentId, laneTaskId, turnId, deliveries) &&
        !(yield* this.#waitsOnOwnSubagent(agentId, threadId, running));
      const planMode: FinishCheckMode = mayContinueAlone
        ? this.#planContinues(agentId, laneTaskId, turnId, deliveries, judgedAnswer, true)
        : "no";
      const continueMode: FinishCheckMode =
        planMode !== "no" &&
        (taskStarted ||
          (running?.startedBackgroundWork === true &&
            (yield* (running.client.wakesAfterBackgroundWork?.(threadId) ?? Effect.succeed(false)).pipe(
              Effect.orElseSucceed(() => false),
            ))))
          ? "no"
          : planMode;
      const awaitsEarlierRequest =
        continueMode !== "no" &&
        (this.#otherRequestWorkOpen(agentId, laneTaskId) ||
          (yield* this.#waitsOnOwnSubagent(agentId, threadId, running)));
      const turnPlan = continuationPlan(
        snapshot.messages.find((message) => message.id === `${turnId}:plan`)?.plan ?? null,
        planMark,
      );
      const toolSteps = trace?.steps.filter((step) => step.kind === "tool") ?? [];
      const origin =
        continueMode === "no"
          ? null
          : this.#userRequestOfReplies(agentId, deliveries, this.#hooks.reportBriefs(agentId));
      const requestTurnIds = [turnId, ...deliveries.flatMap(({ planContinuation }) => planContinuation?.turnIds ?? [])];
      const turnShowsResult =
        latestAssistant !== undefined ||
        snapshot.messages.some((message) => message.turnId === turnId && showsOutput(message));
      const requestShowsResult = snapshot.messages.some(
        (message) =>
          message.turnId !== undefined &&
          requestTurnIds.includes(message.turnId) &&
          message.author === "assistant" &&
          showsResult(message),
      );
      if (turnShowsResult) for (const id of requestTurnIds) this.#heldNoAnswerNotices.delete(id);
      const heldNoAnswerNotice = turnShowsResult ? undefined : this.#heldNoAnswerNotice(requestTurnIds);
      const consideredAnswer = judgedAnswer ?? heldNoAnswerNotice?.unfinished?.reply;
      const checkedAnswer =
        consideredAnswer ?? (heldNoAnswerNotice !== undefined && toolSteps.length > 0 ? "" : undefined);
      const continuesRecentWork =
        checkedAnswer !== undefined &&
        !waitsForUser(checkedAnswer) &&
        deliveries.length > 0 &&
        deliveries.every(({ delivery }) => delivery.sender.kind === "user") &&
        usedToolsInRecentRequests(snapshot.messages);
      const finishCheck: FinishCheckMode =
        checkedAnswer === undefined ||
        this.#hooks.checkFinish === undefined ||
        this.#hooks.skipsFinishCheck?.(agentId, laneTaskId) === true ||
        (toolSteps.length === 0 &&
          instructionsChange === null &&
          !leavesWorkUndone(checkedAnswer) &&
          !awaitsEarlierRequest &&
          origin === null &&
          !continuesRecentWork)
          ? "no"
          : continueMode;
      const canCheckFinish =
        this.#hooks.checkFinish !== undefined && this.#hooks.skipsFinishCheck?.(agentId, laneTaskId) !== true;
      const eventWaitOpen = this.#hooks.openWaitsInChat(agentId, laneTaskId).length > 0;
      const proposed =
        mayContinueRoutineRun && latestAssistant
          ? this.#planContinuation.considerRoutineRun({
              agentId,
              taskId: laneTaskId,
              deliveryIds: deliveries.map(({ delivery }) => delivery.id),
              plan: turnPlan,
              answer: latestAssistant.text,
              worked: toolSteps.length > 0,
            })
          : continueMode === "no" || (continueMode === "only" && finishCheck === "no")
            ? null
            : this.#planContinuation.consider({
                agentId,
                taskId: laneTaskId,
                deliveryIds: deliveries.map(({ delivery }) => delivery.id),
                plan: turnPlan,
                earlierPlan: earlierPlanOf(snapshot.messages, turnId, (planTurnId) =>
                  this.#mailbox.planWaitedForUser(agentId, planTurnId),
                ),
                answer: consideredAnswer,
                finishCheck,
                briefedThread: this.#briefedThread(agentId, laneTaskId, deliveries),
                nextStep: !awaitsEarlierRequest && (instructionsChange === null || finishCheck === "no"),
                checkFirst: canCheckFinish && eventWaitOpen,
                checkPlan: canCheckFinish && consideredAnswer !== undefined,
                ownWait: this.#hooks.openedWait(
                  agentId,
                  deliveries.map(({ delivery }) => delivery.id),
                ),
                origin: origin?.delivery.id,
                worked: toolSteps.length > 0,
                evidence: toolSteps.map((step) =>
                  step.endedAt === null ? null : (toolOutcomes.get(step.id)?.evidence ?? null),
                ),
              });
      const provider = running?.client.provider;
      if (outcome === "completed" && latestAssistant)
        moveAnnouncementsToSteps(
          snapshot.messages,
          requestTurnIds.filter((id) => id !== turnId),
          provider,
        );
      const doneBeforeCheck =
        proposed?.kind === "check" &&
        proposed.replaces !== "plan" &&
        checkedAnswer !== undefined &&
        latestAssistant !== undefined &&
        outcome === "completed" &&
        ownLane &&
        !transientRoutine &&
        !this.#hooks.inMessagingLane(agentId, publicThreadId) &&
        deliveries.length > 0 &&
        deliveries.every(({ delivery, channelId }) => delivery.sender.kind === "user" && channelId === undefined);
      if (doneBeforeCheck) {
        if (trace) {
          this.#attachTrace(snapshot.messages, turnId, trace);
          latestAssistant = latestTurnAnswer(snapshot.messages, turnId);
        }
        this.#mailbox.holdMainLaneForFinishCheck(
          turnId,
          agentId,
          deliveries.map(({ delivery }) => delivery.id),
        );
        yield* this.#showDoneBeforeFinishCheck(agentId, snapshot, deliveries);
      }
      const scriptClient = running?.client;
      const readScripts =
        scriptClient?.scriptOutputs &&
        ((turnIds: ReadonlySet<string>) => scriptClient.scriptOutputs?.(threadId, turnIds) ?? Effect.succeed([]));
      const checked: FinishCheckOutcome =
        proposed?.kind === "check" &&
        (proposed.earlierGaps.length === 0 ||
          (awaitsEarlierRequest && proposed.replaces === "plan") ||
          !this.#briefedThread(agentId, laneTaskId, deliveries))
          ? yield* this.#checkFinish(
              agentId,
              laneTaskId,
              turnId,
              snapshot,
              deliveries,
              toolSteps,
              toolOutcomes,
              yield* this.#workspaceRoots(agentId),
              turnPlan,
              checkedAnswer ?? "",
              proposed,
              awaitsEarlierRequest,
              origin,
              proposed.replaces === "plan" && (proposed.elseStops === true || !eventWaitOpen),
              running?.client.pictureToolNeedsPaidPlan?.() === true,
              () => running !== undefined && this.#hooks.nextTurnWaits(running.client, threadId, turnId),
              readScripts,
            )
          : NO_VERDICT;
      const planUndecided =
        proposed?.kind === "check"
          ? proposed.replaces === "plan" && checked.kind === "noVerdict" && checked.saysContinue !== true
          : proposed?.kind === "plan" || proposed?.kind === "stopped";
      const planWaits = checked.kind === "waitsForUser" || (planUndecided && asksAboveClosingList(consideredAnswer));
      if (planWaits) yield* this.#rememberPlanWait(agentId, deliveries);
      const considered = planWaits
        ? null
        : proposed?.kind !== "check"
          ? proposed
          : this.#continuationAfterCheck(agentId, laneTaskId, checked);
      const acknowledged =
        mayContinueAlone &&
        !taskStarted &&
        running.startedBackgroundWork !== true &&
        !this.#otherRequestWorkOpen(agentId, laneTaskId) &&
        this.#mayContinueNow(agentId, laneTaskId, turnId, deliveries) &&
        !(yield* this.#waitsOnOwnSubagent(agentId, threadId, running))
          ? this.#acknowledgedRequest(agentId, turnId, snapshot, deliveries, toolSteps, latestAssistant)
          : null;
      const continuation =
        compactionContinuation ??
        (considered && considered.kind !== "stopped" && considered.kind !== "limitReached" ? considered : null) ??
        (acknowledged &&
          this.#planContinuation.continueAcknowledged(agentId, laneTaskId, acknowledged.deliveryId, acknowledged));
      const stoppedInCheck = mayContinueRoutineRun && this.#routineRunStopped(deliveries);
      const planStopped = considered?.kind === "stopped";
      const limitReached = considered?.kind === "limitReached";
      if (!continuation) {
        this.#planContinuation.cancel(
          agentId,
          laneTaskId ?? (this.#laneForThread(agentId, threadId) === MESSAGING_LANE ? MESSAGING_LANE : null),
        );
        for (const id of requestTurnIds) {
          this.#heldNoAnswerNotices.delete(id);
          this.#unshownTraces.delete(id);
        }
        if (
          outcome === "completed" &&
          heldNoAnswerNotice !== undefined &&
          !(heldNoAnswerNotice.afterTeammateReply && this.#requestWorkOpen(agentId, threadId)) &&
          !this.#hooks.turnStopped(agentId, laneTaskId, turnId)
        ) {
          if (this.#conversation.isTaskThread(snapshot.threadId))
            this.#addNoAnswerNotice(
              turnId,
              heldNoAnswerNotice.provider,
              snapshot.messages,
              heldNoAnswerNotice.unfinished?.notice,
            );
          else this.#showNoAnswerAfterSteps(agentId, turnId, heldNoAnswerNotice, snapshot.messages);
        }
      }
      if (continuation && latestAssistant && isAnnouncement(latestAssistant, provider))
        this.#planContinuation.hideAnswer(agentId, laneTaskId);
      if (continuation && continuation.kind !== "providerExit") this.#hooks.answerStays(turnId);
      const reportsRoutineRun = outcome === "completed" && !continuation && !quiet && !markerAnswer;
      const ownReport = reportsRoutineRun
        ? (latestAssistant ??
          snapshot.messages.findLast(
            (message) => message.turnId === turnId && message.author === "assistant" && message.attachments?.length,
          ))
        : undefined;
      const heldReport =
        !continuation && (outcome !== "interrupted" || routineStopReason !== null) ? heldAnswer : undefined;
      const runReport =
        ownReport && !(heldReport && isEmptyRunAnswer(ownReport.text) && !ownReport.attachments?.length)
          ? ownReport
          : heldReport;
      if (routineDelivery && (reportsRoutineRun || runReport))
        this.#hooks.routineReportDue({ agentId, deliveryId: routineDelivery, turnId: runReport?.turnId ?? turnId });
      const resultsKey = `${agentId}\u0000${publicThreadId}`;
      let laterResultOf: readonly string[] = [];
      if (deliveries.length > 0) {
        const terminal = outcome === "failed" ? "failed" : outcome === "interrupted" ? "interrupted" : "completed";
        const resulted: DeliveryContext[] = [];
        const followUpFailures =
          terminal === "failed" && laneTaskId !== null && !continuation
            ? this.#hooks.followUpsFailed(
                laneTaskId,
                deliveries.map(({ delivery }) => delivery),
                failure ??
                  failover?.message ??
                  compactionFailure?.message ??
                  sourceText("error.backend.taskMessageFailed"),
              )
            : null;
        for (const delivery of deliveries) {
          this.#refusedRetries.delete(delivery.delivery.id);
          this.#failoverRetries.delete(delivery.delivery.id);
          this.#offlineRuns.delete(delivery.delivery.id);
          this.#emptyAnswerRetries.delete(delivery.delivery.id);
          this.#askedAgain.delete(delivery.delivery.id);
          if (continuation) {
            yield* this.#mailbox
              .requeueForPlan(delivery.delivery.id, turnId, doneBeforeCheck ? ["completed"] : undefined)
              .pipe(toTurnOperationFailed);
            if (doneBeforeCheck) this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.delivery.id);
            continue;
          }
          const reason =
            followUpFailures?.get(delivery.delivery.id) ??
            (terminal === "failed" && failure
              ? this.#hooks.redactMcp(failure)
              : terminal === "completed" &&
                  reportedFailure !== undefined &&
                  (delivery.delivery.sender.kind === "routine" || delivery.channelId !== undefined)
                ? this.#hooks.redactMcp(reportedFailure)
                : terminal === "interrupted" && this.#openRoutineRun(delivery.delivery.id)
                  ? routineStopReason
                  : null);
          if (terminal === "failed" && delivery.delivery.sender.kind === "routine")
            this.#hooks.routineRunFailureCause?.(delivery.delivery.id, failureCause ?? classifyFailure(failure));
          yield* this.#mailbox.markTerminal(delivery.delivery.id, terminal, reason).pipe(toTurnOperationFailed);
          this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.delivery.id);
        }
        const stoppedForGood = terminal === "interrupted" && !continuation && !requeued;
        if (terminal === "completed" || stoppedForGood) this.#restartStops.turnEnded(publicThreadId, turnId);
        this.#mailbox.releaseMainLaneAfterFinishCheck(turnId);
        if (
          !continuation &&
          (!this.#conversation.isExecutionThread(snapshot.threadId) ||
            this.#servesTeammateThread(agentId, laneTaskId)) &&
          terminal === "completed"
        ) {
          const resultText = quiet || markerAnswer ? writtenText : latestAssistant?.text;
          const noResultFor = (withoutEvidence: string | null) =>
            noResultNote(
              snapshot.messages,
              turnId,
              trace,
              subagents?.subagents,
              (text) => redactText(this.#hooks.redactMcp(text)),
              withoutEvidence,
            );
          const noResult = noResultFor(null);
          const newResultFor = ({ delivery }: DeliveryContext) =>
            resultText !== undefined &&
            addsNoResult(resultText) &&
            this.#mailbox.hasReplyFrom(agentId, delivery.messageId)
              ? undefined
              : resultText;
          for (const delivery of deliveries)
            if (
              yield* this.#relayAgentResult(
                agentId,
                turnId,
                delivery,
                deliveries,
                newResultFor(delivery),
                resultText === undefined && this.#unaskedTeammateMessage(agentId, delivery)
                  ? noResultFor(NO_REPLY_NOTE)
                  : noResult,
              )
            )
              resulted.push(delivery);
          yield* this.#relayTaskResults(agentId, turnId, deliveries, resultText ?? noResult);
          resulted.push(
            ...(yield* this.#relayHandedOnResults(
              agentId,
              turnId,
              deliveries,
              snapshot.messages,
              resultText,
              noResult,
            )),
          );
        }
        yield* this.#tellSkipped(
          resultsKey,
          agentId,
          this.#waitingThreads.has(threadId) ? LATER_RESULT_NOT_SENT_NOTE : undefined,
          turnId,
        );
        this.#noteInterimReplies(agentId, threadId, resulted);
        if (resulted.length > 0)
          keepBounded(this.#lastResults, resultsKey, {
            turnIds: [turnId],
            requests: resulted,
            ...(running?.startedBackgroundWork ? { interim: true as const } : {}),
          });
        else this.#lastResults.delete(resultsKey);
        if (!continuation && (terminal === "failed" || terminal === "interrupted")) {
          const temporary =
            !refused &&
            !limited &&
            (tokenRefused || (failureCause !== undefined && TEMPORARY_REQUEST_CAUSES.has(failureCause)));
          const evidence = turnEvidence(snapshot.messages, turnId, trace, subagents?.subagents, (text) =>
            redactText(this.#hooks.redactMcp(text)),
          );
          const stoppedByUser =
            terminal === "interrupted" &&
            laneTaskId !== null &&
            this.#servesTeammateThread(agentId, laneTaskId) &&
            this.#hooks.userStoppedTask(laneTaskId, turnId);
          const blocked =
            !refused &&
            (block
              ? !block.stopsConversation
              : failureCause === "content_blocked" || CONTENT_BLOCKED_REPLY.test(reportedError ?? ""));
          for (const { delivery } of deliveries) {
            const { id } = delivery;
            if (failureCause === "empty_answer" && this.#mailbox.answersHandedOnRequest(id)) {
              const redact = (text: string) => redactText(this.#hooks.redactMcp(text));
              const noResult = noResultNote(snapshot.messages, turnId, trace, subagents?.subagents, redact, null);
              yield* this.#relayHandedOnResults(agentId, turnId, deliveries, snapshot.messages, undefined, noResult);
              continue;
            }
            const note = this.#answerFailedRequest(agentId, id, temporary, evidence, stoppedByUser, blocked);
            yield* this.relayHeldAnswers(id, note);
          }
          yield* this.#relayTaskResults(
            agentId,
            turnId,
            deliveries,
            endedTaskReportNote(
              terminal === "failed" && failure ? this.#hooks.redactMcp(failure) : null,
              terminal === "failed" ? "The provider gave no reason." : "The turn was stopped.",
            ),
          );
        }
        for (const { delivery } of deliveries) {
          if (delivery.sender.kind === "agent") this.#hooks.scheduleDrain(delivery.sender.agentId);
        }
      } else if (
        running?.unprompted &&
        outcome === "completed" &&
        !continuation &&
        !noUpdateCalled &&
        (answerText?.trim() || hiddenAnswer !== undefined)
      ) {
        const laterText = writtenText?.trim() ? writtenText : undefined;
        const stillWorks = this.#waitingThreads.has(threadId);
        const last = this.#lastResults.get(resultsKey);
        if (last && (running.continues.length === 0 || running.continues.some((id) => last.turnIds.includes(id)))) {
          laterResultOf = last.turnIds;
          const kept: DeliveryContext[] = [];
          const skipped: DeliveryContext[] = [];
          for (const request of last.requests) {
            const relayed = yield* this.#relayLaterResult(agentId, turnId, request, laterText, stillWorks);
            if (relayed === "sent") this.#noteInterimReplies(agentId, threadId, [request]);
            if (relayed !== "none") kept.push(request);
            if (relayed === "skipped") skipped.push(request);
          }
          if (kept.length > 0)
            this.#lastResults.set(resultsKey, {
              turnIds: [...last.turnIds, turnId],
              requests: kept,
              ...(skipped.length > 0 ? { skipped } : {}),
              ...(running.startedBackgroundWork || skipped.length > 0 ? { interim: true as const } : {}),
            });
          else this.#lastResults.delete(resultsKey);
        }
      }
      if (deliveries.length === 0 && !continuation && !this.#waitingThreads.has(threadId))
        yield* this.#tellSkipped(resultsKey, agentId);
      if (latestAssistant && !markerAnswer) {
        if (!this.#conversation.isExecutionThread(snapshot.threadId)) {
          yield* this.#store
            .updatePreview(agentId, withDashboardPageLinkTitles(latestAssistant.text))
            .pipe(toTurnOperationFailed);
          this.#hooks.emit({ type: "agents-changed", agents: this.#hooks.listAgents() });
        }
        if (!quiet && outcome === "completed") {
          const paths = answerFilePaths(latestAssistant.text);
          if (paths.length) {
            yield* this.#hooks.attachAnswerFiles(agentId, snapshot, latestAssistant, paths);
            latestAssistant = latestTurnAnswer(snapshot.messages, turnId);
          }
        }
      }
      const quietRunSteps =
        trace && quiet && quietTurn && includesRoutine && traceMessage(snapshot.messages, turnId) === undefined
          ? quietRunStepsMessage(turnId, trace, noUpdateSteps)
          : null;
      if (quietRunSteps) snapshot.messages.push(quietRunSteps);
      if (trace && !this.#attachTrace(snapshot.messages, turnId, trace) && continuation)
        keepBounded(this.#unshownTraces, turnId, trace);
      if (latestAssistant) latestAssistant = latestTurnAnswer(snapshot.messages, turnId);
      const memoryLine = memoryChangesMessage(turnId, memoryChanges, (text) => this.#hooks.redactMcp(text));
      if (memoryLine) putLine(snapshot.messages, memoryLine);
      if (instructionsChange) putLine(snapshot.messages, instructionsChangeMessage(turnId, instructionsChange));
      if (continuation) {
        if (continuation.kind !== "finishCheck")
          putLine(
            snapshot.messages,
            systemNotice(
              `${turnId}:plan-continuation`,
              PLAN_CONTINUATION_ITEM_TYPE,
              continuation.kind === "compaction"
                ? sourceText("status.agent.compactionContinues")
                : continuation.kind === "providerExit"
                  ? sourceText("status.agent.providerExitContinues")
                  : sourceText(
                      continuation.kind === "plan" ? "status.agent.planContinues" : "status.agent.nextStepContinues",
                      {
                        current: continuation.current,
                        limit: continuation.limit,
                      },
                    ),
            ),
          );
      } else if (planStopped || limitReached) {
        putLine(
          snapshot.messages,
          systemNotice(
            `${turnId}${PLAN_STOPPED_ID_SUFFIX}`,
            PLAN_CONTINUATION_ITEM_TYPE,
            sourceText(planStopped ? "status.agent.planStopped" : "status.agent.continuationLimitReached"),
          ),
        );
      } else if (routineStopReason !== null) {
        if (!snapshot.messages.some((message) => message.id === `${turnId}:stopped`))
          snapshot.messages.push({ ...turnStoppedNotice(turnId), text: routineStopReason });
      } else if (
        outcome === "interrupted" &&
        !requeued &&
        ownLane &&
        !routineRun &&
        !this.#hooks.inMessagingLane(agentId, publicThreadId) &&
        (deliveries.length > 0 || snapshot.messages.some((message) => message.turnId === turnId))
      ) {
        putLine(
          snapshot.messages,
          turnStoppedNotice(turnId, stoppedText(this.#hooks.stoppedMedia(publicThreadId, turnId))),
        );
      }
      if (status === "interrupted") dropEmptyAttempts(snapshot.messages, turnId, { keepsNotes: true });
      const signInExpired = provider !== undefined && signInHasExpired(provider, failure);
      const needsFailureNotice =
        outcome === "failed" &&
        (ownLane || (taskTurn && !this.#hooks.isRoutineThread(publicThreadId))) &&
        !this.#hooks.inMessagingLane(agentId, publicThreadId) &&
        !routineRun &&
        !continuation &&
        !limited &&
        !answerText?.trim() &&
        deliveries.length > 0 &&
        (deliveries.every(({ delivery }) => delivery.sender.kind === "user") ||
          this.#briefedThread(agentId, laneTaskId, deliveries));
      const failedReminder =
        needsFailureNotice && deliveries.length === 1 && deliveries[0]
          ? this.#mailbox.reminderReference(deliveries[0].delivery.id)
          : undefined;
      if (failedReminder) this.#hooks.reminderFailed(failedReminder);
      const failedProvider = provider ?? this.#store.get(agentId)?.provider;
      if (needsFailureNotice && !failedReminder && !signInExpired && failedProvider !== undefined) {
        const reason =
          taskTurn && failureCause === "network" && !saysWhyNoBackup
            ? sourceText("error.kind.network")
            : this.#hooks.redactMcp(
                failover ? shownFailoverMessage(failover) : (compactionFailure?.message ?? failure ?? ""),
              );
        putLine(snapshot.messages, turnFailureNotice(turnId, reason, failedProvider));
      }
      if (ownLane && outcome === "failed" && !this.#hooks.inMessagingLane(agentId, publicThreadId) && signInExpired)
        putLine(snapshot.messages, signInFailureNotice(turnId, provider, failure));
      const signInWorks =
        ownLane &&
        outcome === "completed" &&
        !this.#handledCommandTurns.has(turnId) &&
        running?.noModelAnswer !== true &&
        !this.#hooks.signInMissing(agentId, turnId) &&
        !this.#hooks.runsOnBackup(agentId, model, turnId);
      if (signInWorks && provider !== undefined) this.#removeSignInNotices(agentId, turnId, provider, snapshot);
      this.#dropSkippedWelcomeReply(snapshot.messages, turnId);
      this.#skippedWelcomes.delete(turnId);
      let reportedTo: string | null = null;
      if (routineDelivery && runReport)
        reportedTo = yield* this.#hooks.routineAnswered(agentId, routineDelivery, runReport, snapshot);
      this.#conversation.emitConversation(snapshot, "turn.completed", { turnId, status: outcome });
      const teammateThread =
        laneTaskId !== null && this.#servesTeammateThread(agentId, laneTaskId)
          ? { taskId: laneTaskId, threadId: publicThreadId }
          : null;
      if (
        (ownLane || teammateThread) &&
        !quiet &&
        outcome === "completed" &&
        (deliveries.length > 0 || laterResultOf.length > 0)
      )
        this.#keepTeammateWorkRead(agentId, turnId, laterResultOf, teammateThread);
      if (deliveries.length > 0) {
        try {
          this.#mailboxSync.emitQueue(agentId);
        } catch (error) {
          this.#hooks.emitError("delivery_reconciliation_pending", error, agentId);
          this.#mailboxSync.retryDeliveryReconciliation(agentId);
        }
      }
      const answersUser =
        !quiet &&
        (hiddenAnswer === undefined || requestShowsResult) &&
        !continuation &&
        !taskTurn &&
        !channelTurn &&
        !transientRoutine &&
        this.#answersUser(agentId, outcome, deliveries);
      const onlyHiddenAnswer =
        settles &&
        !continuation &&
        hiddenAnswer !== undefined &&
        !turnShowsResult &&
        selfStartedTurn(running, deliveries) &&
        !(laneTaskId !== null && this.#hooks.startedThread(agentId, laneTaskId));
      const answeredBeforeHandOff = ownLane && sentFinalResults && failover?.movesToBackup;
      this.#noteGreetingTurn(
        turnId,
        deliveries.map(({ delivery }) => delivery.id),
      );
      this.#emitTurnCompleted({
        type: "turn-completed",
        agentId,
        threadId: publicThreadId,
        turnId,
        status: outcome,
        origin: deliveries[0]?.delivery.sender.kind ?? "unknown",
        ...(stopReason ? { endReason: stopReason } : {}),
        ...((quiet && heldAnswer === undefined) ||
        failedReminder ||
        onlyHiddenAnswer ||
        stoppedInCheck ||
        answeredBeforeHandOff
          ? { quiet: true as const }
          : {}),
        ...(continuation ? { continues: true as const } : {}),
        ...(answersUser ? { answersUser: true as const } : {}),
        ...(reportedTo
          ? { routineReport: { threadId: reportedTo, taskId: this.#hooks.taskForThread(reportedTo) } }
          : {}),
      });
      if (staleLimitFailure) this.#hooks.emitRuntimeSnapshot();
      const mainChat =
        outcome === "completed" &&
        ownLane &&
        !quiet &&
        !continuation &&
        !taskTurn &&
        !channelTurn &&
        !transientRoutine &&
        deliveries.length > 0 &&
        !this.#hooks.inMessagingLane(agentId, publicThreadId);
      const directChat =
        mainChat &&
        deliveries.every(({ delivery }) => delivery.sender.kind === "user") &&
        deliveries.some(({ delivery }) => !this.#mailbox.isReminderDelivery(delivery.id));
      if (mainChat && deliveries.every(({ delivery }) => delivery.sender.kind === "agent")) {
        const ids = new Set(deliveries.map(({ delivery }) => delivery.id));
        this.#hooks.followUpResults(agentId, [
          ...snapshot.messages.filter((message) => ids.has(message.id)),
          ...(latestAssistant ? [latestAssistant] : []),
        ]);
      }
      const joinsSubagentWork =
        running?.unprompted === true &&
        deliveries.length === 0 &&
        ownLane &&
        !continuation &&
        !channelTurn &&
        !transientRoutine &&
        !this.#hooks.inMessagingLane(agentId, publicThreadId);
      if ((directChat || joinsSubagentWork) && ownChat && settles && turnAgent && isStudioProject(turnAgent)) {
        const request =
          deliveries.at(-1)?.delivery.id ?? snapshot.messages.findLast((message) => message.author === "user")?.id;
        yield* this.#hooks.finishGame(turnAgent, request).pipe(Effect.forkIn(this.#scope, { startImmediately: true }));
      }
      if (directChat) {
        const ids = new Set(deliveries.map(({ delivery }) => delivery.id));
        this.#hooks.followUpMessages(
          agentId,
          snapshot.messages.filter((message) => ids.has(message.id)),
        );
      }
      if (
        directChat &&
        this.#promptSuggestions.offer(threadId, {
          agentId,
          publicThreadId,
          turnId,
          userText: recentUserText(snapshot.messages),
        })
      ) {
        if (running && this.#promptSuggestions.samples(running.client))
          Effect.runFork(
            this.#promptSuggestions
              .sample(running.client, threadId, turnId)
              .pipe(Effect.forkIn(this.#scope, { startImmediately: true })),
          );
      } else this.#promptSuggestions.withdraw(threadId, turnId);
      if (proposed?.kind === "check") this.#hooks.emitRuntimeSnapshot();
      if (!channelTurn && !routineRun) {
        const counts = outcome === "completed" && !quiet && !continuation && !includesRoutine;
        const memoryCommitted = memoryChanges.some((change) => change.action !== "notChanged");
        const sideThreadId = taskTurn ? snapshot.threadId : null;
        yield* this.#hooks.conversationTurnEnded(agentId, sideThreadId, counts, memoryCommitted);
      }
      releaseTaskQueue();
      if (shouldCompact) yield* this.#compaction.request(agentId, threadId);
      else this.#hooks.scheduleDrain(agentId);
    },
    Effect.uninterruptible,
    (completion, agentId, threadId, turnId, status, _preRemovedRunning, _stoppedSteers) =>
      Effect.suspend(() => {
        if (this.#completingTurns.has(turnId) || this.#endedTurns.has(turnId)) return Effect.void;
        return completion.pipe(
          Effect.onError((cause) =>
            Effect.andThen(
              Effect.sync(() => this.#compaction.dropReservation(agentId, threadId, turnId)),
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : this.settleOrphanedTurn(agentId, threadId, turnId, status === "failed" ? "failed" : "interrupted"),
            ),
          ),
          Effect.ensuring(
            Effect.andThen(
              Effect.sync(() => {
                this.#completingTurns.delete(turnId);
                this.#memories.dropReferences(turnId);
                this.#openBotStops.delete(turnId);
                this.#forgetItemTurns(turnId);
                this.#quietChannelTurns.delete(turnId);
                if (!this.#mailbox.releaseMainLaneAfterFinishCheck(turnId)) return;
                this.#emitQueueOrRetry(agentId);
                this.#hooks.scheduleDrain(agentId);
              }),
              () => this.#closeRoutineSession(threadId, this.#archivableRoutineSessions.delete(threadId)),
            ),
          ),
        );
      }),
  );

  #retryUnsavedTurnEnd(
    agentId: string,
    threadId: string | null,
    turnId: string,
    terminal: "failed" | "interrupted",
    end: UnsavedTurnEnd,
  ): void {
    const unsaved = () =>
      this.#store.has(agentId) &&
      !this.#runningTurns.has(turnId) &&
      (!end.turnSaved || this.#mailbox.findDeliveriesByTurn(agentId, turnId).length > 0);
    if (!unsaved()) return;
    this.#retriedTurnEnds.set(turnId, end);
    const retry = Effect.gen({ self: this }, function* () {
      let waitMs = TURN_END_FIRST_RETRY_MS;
      while (true) {
        yield* Effect.sleep(waitMs);
        if (!unsaved()) return;
        if (!this.#completingTurns.has(turnId))
          yield* this.settleOrphanedTurn(agentId, threadId, turnId, terminal, "retry");
        waitMs = Math.min(waitMs * 2, TURN_END_LONGEST_RETRY_MS);
      }
    });
    Effect.runFork(
      retry.pipe(
        Effect.ensuring(Effect.sync(() => this.#retriedTurnEnds.delete(turnId))),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      ),
    );
  }

  #activeSessionOf(agentId: string, threadId: string | null) {
    const saved = this.#store.get(agentId);
    if (!saved || threadId === null || !this.#conversation.isTaskThread(threadId))
      return this.#store.activeProviderSession(agentId);
    return this.#store.database.activeProviderSession(threadId, this.#hooks.threadAgent(saved, threadId).provider);
  }

  readonly settleOrphanedTurn = Effect.fn("TurnLifecycle.settleOrphanedTurn")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string | null,
    turnId: string,
    terminal: "failed" | "interrupted",
    attempt: "first" | "retry" = "first",
  ) {
    const report = (cause: Cause.Cause<TurnOperationFailed>) =>
      reportOriginalFailure(cause, (failure) => {
        if (attempt === "first") this.#hooks.emitError("turn_completion_failed", failure, agentId);
        else logger.warn("Could not save the end of a turn yet.", { agentId, turnId, error: failure });
      });
    this.#releaseQuietAnswers(turnId);
    const running = this.#runningTurns.get(turnId);
    const runningThreadId = running?.threadId ?? threadId;
    const stoppedSession = running?.threadId ?? this.#activeSessionOf(agentId, threadId)?.externalSessionId;
    if (stoppedSession && this.isStoppedByAgent(turnId)) this.#keepStopNote(agentId, stoppedSession, turnId, terminal);
    if (running) this.#keepTurnTiming(turnId, running);
    this.#showKeptSafetyBlock(agentId, runningThreadId, turnId);
    this.#hooks.stopDelegatedSubagents?.(turnId);
    this.#runningTurns.delete(turnId);
    this.#turnPlanMarks.delete(turnId);
    this.#turnRetries.delete(turnId);
    this.#forgetRetries(turnId);
    this.#lastTurnItems.delete(turnId);
    this.#capacityNotices.delete(turnId);
    this.#retryNotices.delete(turnId);
    this.#reportedFailures.delete(turnId);
    if (this.#questionedFailures.delete(turnId)) this.#hooks.routineRunFailed?.(turnId);
    this.#quietEmptyAnswers.delete(turnId);
    this.#clearQuietEnd(turnId);
    this.#markEnded(turnId);
    this.#memories.dropReferences(turnId);
    this.#instructions.dropTurn(agentId, turnId);
    const trace = this.#finishTrace(
      agentId,
      turnId,
      terminal,
      running?.sentAt ?? null,
      running?.start?.session ?? null,
    );
    this.#showFinishedReplies(this.#replyMask.finishTurn(turnId));
    this.#noUpdateSteps.delete(turnId);
    yield* this.#store.studioHistory.finishTurn(agentId, turnId);
    const openDeliveries = yield* turnStep(() => this.#mailbox.findDeliveriesByTurn(agentId, turnId)).pipe(
      Effect.catchCause((cause) => report(cause).pipe(Effect.as([]))),
    );
    const retriedEnd = this.#retriedTurnEnds.get(turnId);
    const deliveries = retriedEnd?.deliveries ?? openDeliveries;
    for (const [index, { delivery }] of openDeliveries.entries()) {
      const saved = yield* this.#mailbox.markTerminal(delivery.id, terminal, null).pipe(
        toTurnOperationFailed,
        Effect.as(true),
        Effect.catchCause((cause) => report(cause).pipe(Effect.as(false))),
      );
      if (!saved && attempt === "retry" && index === 0) return;
    }
    const owner = this.#conversation.snapshotWithTurn(agentId, turnId);
    const turnSaved = yield* turnStep(() => {
      if (
        !retriedEnd &&
        !owner &&
        deliveries.length === 0 &&
        (threadId === null ||
          this.#store.database.readActiveTurnId(agentId, this.#conversation.publicThreadId(agentId, threadId)) !==
            turnId)
      )
        return;
      const snapshot = owner ?? this.#conversation.ensureSnapshot(agentId, threadId);
      const publicThreadId = snapshot.threadId;
      if (!publicThreadId) return;
      if (attempt === "retry" && threadId !== null && publicThreadId !== threadId) return;
      const closed: ConversationSnapshot = { ...snapshot, messages: [...snapshot.messages] };
      const changedIds = new Set<string>();
      const status = normalizeCompletionStatus(terminal);
      const now = new Date().toISOString();
      for (let index = 0; index < closed.messages.length; index += 1) {
        const candidate = closed.messages[index];
        if (candidate?.status !== "streaming") continue;
        if (candidate.turnId !== turnId && this.#itemTurns.get(candidate.id) !== turnId) continue;
        const message = structuredClone(candidate);
        closed.messages[index] = message;
        for (const rows of [message.subagents, this.#hiddenRunning(turnId)])
          stopRunningSubagents(rows, now, { background: false });
        if (message.subagents && this.#trackSubagents(agentId, turnId, message.subagents))
          this.#hooks.emitRuntimeSnapshot();
        if (isCutText(message)) this.#noteUnfinishedText(message.id);
        message.status = status;
        markIncompleteMediaGeneration(message, status);
        changedIds.add(message.id);
      }
      for (const { delivery } of deliveries) {
        this.#mailboxSync.syncDeliveryMessage(closed, delivery.id);
        changedIds.add(delivery.id);
      }
      const traced = trace && this.#attachTrace(closed.messages, turnId, trace);
      if (traced) changedIds.add(traced.id);
      const removedMessageIds = this.#dropSkippedWelcomeReply(closed.messages, turnId);
      if (closed.activeTurnId === turnId) closed.activeTurnId = null;
      if (this.#store.database.keepNewMessagesAfterStored(publicThreadId, closed.messages)) {
        sortConversationMessages(closed.messages);
      }
      closed.revision = this.#store.database.persistConversationChanges({
        agentId,
        threadId: publicThreadId,
        activeTurnId: closed.activeTurnId,
        changedMessages: closed.messages.filter((message) => changedIds.has(message.id)),
        removedMessageIds,
        eventType: "turn.completed",
        detail: { turnId, status: terminal },
        timestampsNormalized: true,
      });
      this.#conversation.setSnapshot(agentId, closed);
      this.#conversation.publishConversation(closed);
      if (retriedEnd?.turnSaved) return;
      this.#noteGreetingTurn(
        turnId,
        deliveries.map(({ delivery }) => delivery.id),
      );
      this.#emitTurnCompleted({
        type: "turn-completed",
        agentId,
        threadId: publicThreadId,
        turnId,
        status: terminal,
        origin: deliveries[0]?.delivery.sender.kind ?? "unknown",
      });
    }).pipe(
      Effect.as(true),
      Effect.catchCause((cause) => report(cause).pipe(Effect.as(false))),
    );
    if (retriedEnd) retriedEnd.turnSaved ||= turnSaved;
    else {
      const chatId = owner?.threadId ?? (threadId && this.#conversation.publicThreadId(agentId, threadId));
      this.#retryUnsavedTurnEnd(agentId, chatId, turnId, terminal, { deliveries, turnSaved });
    }
    this.#forgetItemTurns(turnId);
    this.#forgetTurnState(turnId);
    this.#skippedWelcomes.delete(turnId);
    if (runningThreadId && this.#conversation.isRoutineSession(runningThreadId))
      yield* this.#closeRoutineSession(runningThreadId, !this.#subagentsWork(agentId, turnId));
    yield* turnStep(() => this.#mailboxSync.emitQueue(agentId)).pipe(Effect.catchCause(report));
    yield* turnStep(() => {
      for (const { delivery } of deliveries) {
        if (delivery.sender.kind === "agent") this.#hooks.scheduleDrain(delivery.sender.agentId);
      }
      this.#hooks.scheduleDrain(agentId);
    }).pipe(Effect.catchCause(report));
  }, Effect.uninterruptible);

  #countSessionFailure(
    running: { client: AgentClient },
    threadId: string,
    status: string,
    count: boolean,
    needsFreshSession: boolean,
  ): boolean {
    if (running.client.provider !== "antigravity" && running.client.provider !== "opencode") return false;
    if (status === "completed") this.#sessionFailures.delete(threadId);
    if (status !== "failed" || !count) return false;
    const failures = (this.#sessionFailures.get(threadId) ?? 0) + 1;
    if (needsFreshSession || failures >= SESSION_FAILURE_LIMIT) {
      this.#sessionFailures.delete(threadId);
      return true;
    }
    this.#sessionFailures.set(threadId, failures);
    if (this.#sessionFailures.size > ENDED_TURN_LIMIT) {
      const [oldest] = this.#sessionFailures.keys();
      if (oldest !== undefined) this.#sessionFailures.delete(oldest);
    }
    return false;
  }

  #cancelledImageRequest(
    agentId: string,
    turnId: string,
    provider: AgentClient["provider"],
    message: string,
  ): string | null {
    const failure = cancelledImageRequestFailure(provider, message);
    if (failure === null) return null;
    return userPictures(this.#mailbox.findDeliveriesByTurn(agentId, turnId)).length > 0 ? failure : null;
  }

  #endsOnStoppedImage(
    agentId: string,
    threadId: string,
    turnId: string,
    message: string,
    causeCode: CauseCode,
  ): boolean {
    const running = this.#runningTurns.get(turnId);
    if (!running) return false;
    const backupTakes = FAILOVER_CAUSES.has(causeCode) && this.#hooks.mayFailOver(agentId, turnId);
    if (this.#cancelledImageRequest(agentId, turnId, running.client.provider, message) !== null) return !backupTakes;
    if (!this.#stopsOnEarlierImage(agentId, threadId, turnId, running, message)) return false;
    const inChannel =
      this.#conversation.channelForThread(this.#conversation.publicThreadId(agentId, threadId)) !== null;
    return !inChannel || !backupTakes;
  }

  #stopsOnEarlierImage(
    agentId: string,
    threadId: string,
    turnId: string,
    running: RunningTurn | undefined,
    message: string,
  ): boolean {
    if (!running || running.produced || running.acted) return false;
    if (cancelledImageRequestFailure(running.client.provider, message) === null) return false;
    const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
    const deliveries = this.#mailbox.findDeliveriesByTurn(agentId, turnId);
    return (
      deliveries.length > 0 &&
      userPictures(deliveries).length === 0 &&
      deliveries.every(({ delivery }) => !this.#refusedRetries.has(delivery.id)) &&
      this.#conversation
        .ensureSnapshot(agentId, publicThreadId)
        .messages.some((item) => item.attachments?.some((attachment) => attachment.kind === "image"))
    );
  }

  forgetImageLimit(agentId: string, threadId: string): void {
    this.#imageLimitedChats.delete(`${agentId}\u0000${threadId}`);
  }

  #imageLimitChat(agentId: string, threadId: string, turnId: string): ImageLimitChat | null {
    const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
    if (this.#conversation.isExecutionThread(publicThreadId) || this.#conversation.isRoutineSession(threadId))
      return null;
    return { key: `${agentId}\u0000${publicThreadId}`, model: this.#hooks.turnModel(agentId, turnId) ?? null };
  }

  #noteImageLimit(chat: ImageLimitChat | null, status: string, reportedError: string | undefined): void {
    if (chat === null) return;
    if (status === "completed") this.#imageLimitedChats.delete(chat.key);
    if (status !== "failed" || reportedError === undefined || !isImageCountDiagnostic(reportedError)) return;
    this.#imageLimitedChats.delete(chat.key);
    this.#imageLimitedChats.set(chat.key, chat.model);
    if (this.#imageLimitedChats.size > ENDED_TURN_LIMIT) {
      const [oldest] = this.#imageLimitedChats.keys();
      if (oldest !== undefined) this.#imageLimitedChats.delete(oldest);
    }
  }

  readonly #dropFailingSession = Effect.fn("TurnLifecycle.dropFailingSession")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    provider: AgentClient["provider"],
    images: readonly string[] = [],
  ) {
    logger.warn("A provider session cannot answer; OpenBot opens a new one.", {
      provider,
      images: images.length,
    });
    yield* this.#hooks.dropRefusedSession(agentId, threadId, images);
  });

  #forgetItemTurns(turnId: string): void {
    for (const [itemId, itemTurnId] of this.#itemTurns) if (itemTurnId === turnId) this.#itemTurns.delete(itemId);
  }

  #forgetTurnState(turnId: string): void {
    this.#turnErrors.delete(turnId);
    this.#shownTurnErrors.delete(turnId);
    this.#turnCauses.delete(turnId);
    this.#freshSessionTurns.delete(turnId);
    this.#refusedRequestTurns.delete(turnId);
    this.#limitedTurns.delete(turnId);
    this.#sideThreadSpendResets.delete(turnId);
    this.#backupWaitTurns.delete(turnId);
    this.#heldTurnTexts.delete(turnId);
    this.#creditsRefusedTurns.delete(turnId);
    this.#failoverTurns.delete(turnId);
    this.#compactionFailures.delete(turnId);
    this.#contextFullTurns.delete(turnId);
    this.#compactionRefusedTurns.delete(turnId);
    this.#noUpdateTurns.delete(turnId);
    this.#answeredBeforeNoUpdate.delete(turnId);
    this.#taskStartTurns.delete(turnId);
  }

  #markEnded(turnId: string): void {
    keepNewest(this.#endedTurns, turnId);
  }

  readonly #dropSafetyBlockedTurn = Effect.fn("TurnLifecycle.dropSafetyBlockedTurn")(function* (
    this: TurnLifecycle,
    block: SafetyBlock,
    agentId: string,
    client: AgentClient | null,
    threadId: string,
    turnId: string,
    reason: string,
  ) {
    const dropped = client !== null && (yield* this.#revertTurn(client, threadId, turnId)) === "removed";
    if (dropped && block.provider === "claude") this.#hooks.contextRemoved(threadId);
    return safetyBlockText(block, reason, dropped, this.#conversationPlace(agentId, threadId));
  });

  #revertTurn(client: AgentClient, threadId: string, turnId: string): Effect.Effect<RevertOutcome> {
    const removed: RevertOutcome = "removed";
    return client
      .request("thread/revert", { threadId, beforeTurnId: turnId }, decodeRecordResponse, REVERT_TIMEOUT_MS)
      .pipe(
        Effect.as(removed),
        Effect.catch((error): Effect.Effect<RevertOutcome> => {
          logger.warn("A provider did not confirm that it removed a turn.", {
            provider: client.provider,
            error: this.#hooks.redactMcp(String(error.cause ?? error.message)),
          });
          return Effect.succeed(isRequestTimeout(error.cause, "thread/revert") ? "unknown" : "kept");
        }),
      );
  }

  readonly #removeUnansweredPictures = Effect.fn("TurnLifecycle.removeUnansweredPictures")(function* (
    this: TurnLifecycle,
    { client, agentId, threadId, start, produced, acted }: RunningTurn,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    { stoppedByUser, runsAgain }: { stoppedByUser: boolean; runsAgain: boolean },
  ) {
    const prompt = start?.removablePrompt;
    if (!prompt || produced || acted || userPictures(deliveries).length === 0) return false;
    if ((yield* this.#revertTurn(client, threadId, turnId)) === "kept") return false;
    const steered = deliveries.filter(({ delivery }) => !start.deliveryIds.includes(delivery.id));
    const note = runsAgain
      ? null
      : unansweredPicturesNote(stoppedByUser, [prompt.text, ...steered.map(steeredMessageText)]);
    yield* this.#hooks
      .restoreHandoff(threadId, prompt.handoff, note)
      .pipe(
        Effect.catch((error) =>
          Effect.sync(() => logger.warn("Could not save the text of a removed turn.", { agentId, error: error.cause })),
        ),
      );
    const kept = this.#stopNotes.get(threadId);
    const notes = [prompt.stopNote, kept?.text, ...(runsAgain ? prompt.onceNotes : [])].filter(Boolean);
    if (notes.length > 0) this.#stopNotes.set(threadId, { ...kept, agentId, text: notes.join("\n") });
    return true;
  });

  readonly #noteStoppedSteers = Effect.fn("TurnLifecycle.noteStoppedSteers")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    deliveryIds: readonly string[],
  ) {
    if (deliveryIds.length === 0 || this.#conversation.isRoutineSession(threadId)) return;
    const messages = deliveryIds.flatMap((deliveryId) => {
      const context = this.#mailbox.getDelivery(deliveryId);
      return context?.delivery.sender.kind === "user" && this.#mailbox.steeredIntoOtherWork(deliveryId)
        ? [steeredMessageText(context)]
        : [];
    });
    if (messages.length === 0) return;
    yield* this.#hooks
      .restoreHandoff(threadId, undefined, stoppedSteersNote(messages))
      .pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            logger.warn("Could not save a message that a stopped turn did not read.", { agentId, error: error.cause }),
          ),
        ),
      );
  });

  #conversationPlace(agentId: string, threadId: string | null): ConversationPlace {
    const publicThreadId = threadId === null ? null : this.#conversation.publicThreadId(agentId, threadId);
    if (this.#conversation.isTaskThread(publicThreadId)) return "sideThread";
    if (this.#conversation.channelForThread(publicThreadId) !== null) return "channel";
    return this.#conversation.isExecutionThread(publicThreadId) ? "linkedChat" : "mainChat";
  }

  #noteRefusedCompaction(
    agentId: string,
    threadId: string,
    turnId: string,
    provider: AgentProviderId,
    error: DynamicRecord | null | undefined,
  ): boolean {
    const message = getString(error, "message") ?? "";
    if (isCodexRefusedCompaction(provider, message, getString(error, "codexErrorInfo"))) {
      const name = agentProviderName(provider);
      return this.#compaction.providerRefused(threadId, turnId, {
        notice: sourceText("error.backend.contextCompactionRefused", { provider: name }),
        stoppedNotice: sourceText("error.backend.contextCompactionRefusedStopped", { provider: name }),
      });
    }
    const block = safetyBlock(provider, error);
    if (!block.inCompaction || !block.stopsConversation) return false;
    const notice = safetyBlockText(block, message, false, this.#conversationPlace(agentId, threadId));
    return this.#compaction.providerRefused(threadId, turnId, { notice, stoppedNotice: notice });
  }

  #showKeptSafetyBlock(agentId: string, threadId: string | null, turnId: string): void {
    const block = this.#safetyBlockedTurns.get(turnId);
    if (!block) return;
    this.#safetyBlockedTurns.delete(turnId);
    this.#hooks.emitError(
      "agent_error",
      safetyBlockText(block, this.#turnErrors.get(turnId) ?? "", false, this.#conversationPlace(agentId, threadId)),
      agentId,
      {
        causeCode: "content_blocked",
        provider: block.provider,
        turnId,
      },
    );
  }

  #mayRetryAlone(deliveries: readonly DeliveryContext[]): boolean {
    const retries = deliveries.map(({ delivery }) => this.#refusedRetries.get(delivery.id));
    return deliveries.length > 1 && retries.includes("together") && !retries.includes("alone");
  }

  readonly #retryRefusedTurn = Effect.fn("TurnLifecycle.retryRefusedTurn")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    turnId: string,
    snapshot: ConversationSnapshot,
    deliveries: readonly DeliveryContext[],
    continuation?: UsageLimitContinuation,
    refusedFiles?: readonly string[],
  ) {
    const alone = deliveries.some(({ delivery }) => this.#refusedRetries.has(delivery.id));
    for (const { delivery } of deliveries) this.#refusedRetries.set(delivery.id, alone ? "alone" : "together");
    yield* this.#requeueTurn(
      agentId,
      threadId,
      turnId,
      snapshot,
      deliveries,
      "session_refused",
      continuation,
      undefined,
      undefined,
      !alone,
    );
    yield* this.#hooks.dropRefusedSession(agentId, threadId, undefined, refusedFiles);
    this.#hooks.scheduleDrain(agentId);
  }, Effect.uninterruptible);

  readonly #closeAnswered = Effect.fn("TurnLifecycle.closeAnswered")(function* (
    this: TurnLifecycle,
    snapshot: ConversationSnapshot,
    answered: readonly DeliveryContext[],
  ) {
    for (const { delivery } of answered) {
      this.#refusedRetries.delete(delivery.id);
      this.#failoverRetries.delete(delivery.id);
      this.#offlineRuns.delete(delivery.id);
      this.#emptyAnswerRetries.delete(delivery.id);
      this.#askedAgain.delete(delivery.id);
      yield* this.#mailbox.markTerminal(delivery.id, "completed", null).pipe(toTurnOperationFailed);
      this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.id);
    }
  }, Effect.uninterruptible);

  #removeSignInNotices(
    agentId: string,
    turnId: string,
    provider: AgentProviderId,
    snapshot: ConversationSnapshot,
  ): void {
    const { threadId } = snapshot;
    if (!threadId) return;
    const removed = this.#store.database
      .readConversationMessagesOfItemType(agentId, threadId, `${SIGN_IN_FAILURE_ITEM_TYPE_PREFIX}${provider}`)
      .map(({ id }) => id);
    if (removed.length === 0) return;
    const revision = this.#store.database.persistConversationChanges({
      agentId,
      threadId,
      activeTurnId: snapshot.activeTurnId,
      changedMessages: [],
      removedMessageIds: removed,
      eventType: "conversation.sign-in-notices-removed",
      detail: { turnId, messageIds: removed },
    });
    snapshot.messages = snapshot.messages.filter(({ id }) => !removed.includes(id));
    snapshot.revision = Math.max(snapshot.revision, revision);
  }

  readonly #requeueTurn = Effect.fn("TurnLifecycle.requeueTurn")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    turnId: string,
    snapshot: ConversationSnapshot,
    deliveries: readonly DeliveryContext[],
    endReason: TurnEndReason,
    resumeAfterUsageLimit?: UsageLimitContinuation,
    failureReports?: ReadonlySet<string>,
    finished?: ReadonlyMap<string, UsageLimitContinuation>,
    startsTogether = true,
  ) {
    const taskThread = this.#conversation.publicThreadId(agentId, threadId);
    const stoppedTask =
      this.#taskForThread(agentId, threadId) !== null && this.#conversation.channelForThread(taskThread) === null
        ? taskThread
        : null;
    const reasoningId = `${turnId}${CLAUDE_REASONING_SUFFIX}`;
    const onlyReasoned = !snapshot.messages.some(
      (message) =>
        message.turnId === turnId &&
        message.author === "assistant" &&
        message.id !== reasoningId &&
        !isEmptyAttemptText(message, turnId),
    );
    if (!resumeAfterUsageLimit)
      for (let index = snapshot.messages.length - 1; index >= 0; index -= 1) {
        const message = snapshot.messages[index];
        if (
          isEmptyAttemptText(message, turnId) ||
          (message && failureReports?.has(message.id)) ||
          (onlyReasoned && message?.id === reasoningId && !message.trace?.steps.some((step) => step.kind === "tool"))
        )
          snapshot.messages.splice(index, 1);
      }
    for (const { delivery, resumeAfterUsageLimit: earlier } of deliveries) {
      const finishedWork = finished?.get(delivery.id);
      const resume = finishedWork ?? resumeAfterUsageLimit;
      let continuation: UsageLimitContinuation | undefined;
      if (resume) {
        const ids = new Set(earlier?.previousTurnIds);
        for (const id of resume.previousTurnIds) ids.add(id);
        const outcome = strongerOutcome([earlier?.outcome, this.#turnOutcomes.get(turnId)]);
        continuation = {
          ...(earlier?.interimReplyId ? { interimReplyId: earlier.interimReplyId } : {}),
          ...resume,
          previousTurnIds: [...ids],
          ...(outcome ? { outcome } : {}),
        };
        if (!finishedWork)
          continuation.workSteps = [earlier?.workSteps, resume.workSteps].filter(Boolean).join("\n\n").slice(-6000);
      }
      yield* this.#mailbox
        .requeueRefused(delivery.id, continuation, finishedWork !== undefined, startsTogether)
        .pipe(toTurnOperationFailed);
      this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.id);
      if (stoppedTask) keepBounded(this.#stoppedTaskDeliveries, delivery.id, { agentId, threadId: stoppedTask });
    }
    this.#conversation.emitConversation(snapshot, "turn.completed", { turnId, status: "interrupted" });
    try {
      this.#mailboxSync.emitQueue(agentId);
    } catch (error) {
      this.#hooks.emitError("delivery_reconciliation_pending", error, agentId);
      this.#mailboxSync.retryDeliveryReconciliation(agentId);
    }
    this.#noteGreetingTurn(
      turnId,
      deliveries.map(({ delivery }) => delivery.id),
    );
    this.#emitTurnCompleted({
      type: "turn-completed",
      agentId,
      threadId: this.#conversation.publicThreadId(agentId, threadId),
      turnId,
      status: "interrupted",
      origin: deliveries[0]?.delivery.sender.kind ?? "unknown",
      endReason,
    });
  }, Effect.uninterruptible);

  #isClaudeReasoning(turnId: string, itemId: string | null): boolean {
    return (
      this.#runningTurns.get(turnId)?.client.provider === "claude" && itemId?.endsWith(CLAUDE_REASONING_SUFFIX) === true
    );
  }

  #markProduced(turnId: string, acted: boolean, streamed = acted, reaction = false, wroteOutput = true): void {
    const running = this.#runningTurns.get(turnId);
    if (!running) return;
    running.produced = true;
    if (wroteOutput) running.wroteOutput = true;
    if (acted) running.acted = true;
    if (acted && !reaction) running.workedBesidesReaction = true;
    if (streamed) running.firstOutputAt ??= Date.now();
  }

  readonly #associateStartedTurn = Effect.fn("TurnLifecycle.associateStartedTurn")(function* (
    this: TurnLifecycle,
    agentId: string,
    laneId: string | null,
    turnId: string,
    snapshot: ConversationSnapshot,
  ) {
    const deliveries = yield* turnStep(() => this.#mailbox.startingDeliveriesForAgent(agentId, laneId));
    if (deliveries.length === 0) return;
    const startedAt = new Date().toISOString();
    yield* Effect.gen({ self: this }, function* () {
      for (const { delivery } of deliveries) {
        yield* this.#mailbox.markRunning(delivery.id, turnId, startedAt).pipe(toTurnOperationFailed);
        yield* turnStep(() => this.#mailboxSync.syncDeliveryMessage(snapshot, delivery.id));
      }
      yield* turnStep(() => this.#mailboxSync.emitQueue(agentId));
    }).pipe(
      Effect.catch((failure) =>
        Effect.sync(() => this.#hooks.emitError("delivery_turn_association_failed", failure.cause, agentId)),
      ),
    );
  }, Effect.uninterruptible);

  readonly #requeueUnreadSteers = Effect.fn("TurnLifecycle.requeueUnreadSteers")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    turnId: string,
    reported: readonly string[],
  ) {
    const channelMessageIds = reported.filter((messageId) => !this.#mailbox.getDelivery(messageId));
    if (channelMessageIds.length > 0)
      yield* this.#hooks.channelMessagesUnread(
        agentId,
        this.#conversation.publicThreadId(agentId, threadId),
        turnId,
        channelMessageIds,
      );
    const deliveryIds = reported.filter((deliveryId) => this.#mailbox.steeredIntoOtherWork(deliveryId));
    if (deliveryIds.length === 0) return;
    for (const deliveryId of deliveryIds)
      yield* this.#mailbox
        .restoreUnsteered(deliveryId, turnId)
        .pipe(
          Effect.catch((failure) =>
            Effect.sync(() => this.#hooks.emitError("delivery_turn_association_failed", failure.cause, agentId)),
          ),
        );
    yield* turnStep(() => {
      const restored = new Set(
        deliveryIds.filter((deliveryId) => this.#mailbox.getDelivery(deliveryId)?.delivery.status === "queued"),
      );
      if (restored.size === 0) return;
      for (const deliveryId of restored) {
        this.#hooks.forgetRequeuedProviderExit(deliveryId);
        this.#hooks.dropClosedTeammateQuestion(deliveryId);
      }
      const snapshot = this.#conversation.ensureSnapshot(agentId, this.#conversation.publicThreadId(agentId, threadId));
      for (let index = snapshot.messages.length - 1; index >= 0; index -= 1)
        if (restored.has(snapshot.messages[index]?.id ?? "")) snapshot.messages.splice(index, 1);
      this.#mailboxSync.syncMailboxMessages(snapshot);
      this.#mailboxSync.emitQueue(agentId);
    }).pipe(
      Effect.catchCause((cause) =>
        reportOriginalFailure(cause, (failure) => this.#hooks.emitError("turn_completion_failed", failure, agentId)),
      ),
    );
  });

  #answerFailedRequest(
    agentId: string,
    deliveryId: string,
    temporary: boolean,
    evidence: FailedTurnEvidence,
    stoppedByUser: boolean,
    blocked: boolean,
  ): Effect.Effect<void> {
    return this.#mailbox
      .answerFailedRequest(
        deliveryId,
        (taskId) => this.#hooks.taskOpen(taskId),
        (id) => this.#store.has(id),
        false,
        temporary,
        evidence,
        stoppedByUser,
        blocked,
      )
      .pipe(
        Effect.match({
          onFailure: (failure) => this.#hooks.emitError("failed_request_answer_failed", failure.cause, agentId),
          onSuccess: (requesterIds) => {
            for (const requesterId of requesterIds) {
              this.#mailboxSync.emitQueue(requesterId);
              this.#hooks.scheduleDrain(requesterId);
            }
          },
        }),
      );
  }

  #sendsResult(
    agentId: string,
    turnId: string,
    delivery: QueueDelivery,
    turnDeliveries: readonly DeliveryContext[],
    text: string | undefined,
  ): boolean {
    if (delivery.sender.kind !== "agent") return false;
    const messageId = delivery.messageId;
    const originAgentId = this.#mailbox.chainOriginAgentId(messageId);
    const recipientAgentId = delivery.sender.agentId;
    if (!this.#store.has(recipientAgentId)) return false;
    const requestIds = new Set(
      turnDeliveries
        .filter(
          ({ delivery: other }) =>
            other.sender.kind === "agent" &&
            other.sender.agentId === recipientAgentId &&
            this.#mailbox.expectsReply(other.messageId),
        )
        .map(({ delivery: other }) => other.messageId),
    );
    return !(
      !originAgentId ||
      originAgentId === agentId ||
      !this.#mailbox.expectsReply(messageId) ||
      this.#mailbox.hasResultFrom(agentId, messageId) ||
      this.#mailbox.heldByTask(agentId, messageId) ||
      this.#mailbox.hasAgentReplyOrRequestFromTurnTo(agentId, turnId, recipientAgentId, requestIds) ||
      (text === undefined && this.#mailbox.hasRequestFromTurn(agentId, turnId)) ||
      this.#mailbox.steeredIntoOtherWork(delivery.id)
    );
  }

  readonly #relayAgentResult = Effect.fn("TurnLifecycle.relayAgentResult")(function* (
    this: TurnLifecycle,
    agentId: string,
    turnId: string,
    delivery: DeliveryContext,
    turnDeliveries: readonly DeliveryContext[],
    text: string | undefined,
    noResult: string,
  ) {
    if (!this.#sendsResult(agentId, turnId, delivery.delivery, turnDeliveries, text)) return false;
    if (delivery.delivery.sender.kind !== "agent") return false;
    yield* this.#sendResult(
      agentId,
      turnId,
      delivery.delivery.messageId,
      delivery.delivery.sender.agentId,
      text ?? noResult,
    );
    return true;
  });

  readonly #relayLaterResult = Effect.fn("TurnLifecycle.relayLaterResult")(function* (
    this: TurnLifecycle,
    agentId: string,
    turnId: string,
    { delivery }: DeliveryContext,
    text: string | undefined,
    stillWorks: boolean,
  ): Effect.fn.Return<"sent" | "skipped" | "none", TurnOperationFailed> {
    if (delivery.sender.kind !== "agent" || !this.#store.has(delivery.sender.agentId)) return "none";
    if (this.#mailbox.hasAgentMessageFromTurnTo(agentId, turnId, delivery.sender.agentId, new Set())) return "none";
    const addsNothing =
      text === undefined || this.#mailbox.lastReplyText(agentId, delivery.messageId)?.trim() === text.trim();
    if (stillWorks && addsNothing) return "skipped";
    yield* this.#sendResult(agentId, turnId, delivery.messageId, delivery.sender.agentId, text ?? nothingToAddNote());
    return "sent";
  });

  readonly #tellSkipped = Effect.fn("TurnLifecycle.tellSkipped")(function* (
    this: TurnLifecycle,
    resultsKey: string,
    agentId: string,
    note = nothingToAddNote(),
    endedTurnId?: string,
  ) {
    const last = this.#lastResults.get(resultsKey);
    const skippedTurnId = last?.turnIds.at(-1);
    if (!last?.skipped || !skippedTurnId) return;
    this.#lastResults.set(resultsKey, { turnIds: last.turnIds, requests: last.requests });
    for (const { delivery } of last.skipped) {
      if (this.#mailbox.getDelivery(delivery.id)?.delivery.status !== "completed") continue;
      if (delivery.sender.kind !== "agent" || !this.#store.has(agentId) || !this.#store.has(delivery.sender.agentId))
        continue;
      const requesterId = delivery.sender.agentId;
      if (endedTurnId && this.#mailbox.hasAgentMessageFromTurnTo(agentId, endedTurnId, requesterId, new Set()))
        continue;
      yield* this.#sendResult(agentId, skippedTurnId, delivery.messageId, requesterId, note);
    }
  });

  #tellSkippedWhenIdle(agentId: string, threadId: string, waker: AgentClient | null = null): void {
    const resultsKey = `${agentId}\u0000${this.#conversation.publicThreadId(agentId, threadId)}`;
    const last = this.#lastResults.get(resultsKey);
    if (!last?.skipped) return;
    const wakes = (waker?.wakesAfterBackgroundWork?.(threadId) ?? Effect.succeed(false)).pipe(
      Effect.orElseSucceed(() => false),
    );
    const tell = Effect.gen({ self: this }, function* () {
      if (yield* wakes) return;
      if (this.#lastResults.get(resultsKey) !== last || this.#waitingThreads.has(threadId)) return;
      if ([...this.#runningTurns.values()].some((turn) => turn.threadId === threadId)) return;
      yield* this.#tellSkipped(resultsKey, agentId);
    });
    Effect.runFork(
      (waker ? Effect.delay(tell, WAKE_AFTER_WORK_WAIT_MS) : tell).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => this.#hooks.emitError("turn_completion_failed", Cause.squash(cause), agentId)),
        ),
        Effect.forkIn(this.#scope, { startImmediately: true }),
      ),
    );
  }

  readonly #relayTaskResults = Effect.fn("TurnLifecycle.relayTaskResults")(function* (
    this: TurnLifecycle,
    agentId: string,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    text: string,
  ) {
    const reportedTaskIds = new Set(
      deliveries.flatMap(({ delivery, senderTaskId }) =>
        senderTaskId && delivery.sender.kind === "agent" && delivery.sender.agentId === agentId ? [senderTaskId] : [],
      ),
    );
    const finishedTaskIds = new Set(
      [...reportedTaskIds].filter((taskId) => !this.#mailbox.taskStillWorks(agentId, taskId)),
    );
    const requestIds = new Set(
      [...finishedTaskIds].flatMap((taskId) => this.#mailbox.requestsHeldByTask(agentId, taskId)),
    );
    const turnRequestIds = new Set(deliveries.map(({ delivery }) => delivery.messageId));
    for (const requestId of requestIds) {
      const requesterId = this.#mailbox.requestSenderAgentId(requestId);
      if (
        !requesterId ||
        !this.#store.has(requesterId) ||
        this.#mailbox.hasResultFrom(agentId, requestId) ||
        this.#mailbox.hasAgentMessageFromTurnTo(agentId, turnId, requesterId, turnRequestIds) ||
        this.#mailbox.heldByTask(agentId, requestId, finishedTaskIds)
      )
        continue;
      yield* this.#sendResult(agentId, turnId, requestId, requesterId, text);
    }
  });

  readonly relayHeldAnswers = Effect.fn("TurnLifecycle.relayHeldAnswers")(function* (
    this: TurnLifecycle,
    deliveryId: string,
    note: Effect.Effect<void>,
  ) {
    const beforeNote = this.#mailbox.answersHandedOnRequest(deliveryId);
    if (!beforeNote) yield* note;
    for (const { agentId, requestId, requesterId, heldTurnIds } of this.#mailbox.heldResultsAfter(deliveryId)) {
      const turnId = heldTurnIds.at(-1);
      const request = this.#mailbox.deliveryForMessage(requestId, agentId);
      if (!turnId || !request || !this.#store.has(requesterId)) continue;
      const threadId = this.#hooks.deliveryThreadId(request.delivery.id) ?? this.#store.get(agentId)?.threadId ?? null;
      const answers = writtenAnswers(this.#store.database.readConversation(agentId, threadId).messages, heldTurnIds);
      if (answers.length > 0) yield* this.#sendResult(agentId, turnId, requestId, requesterId, answers.join("\n\n"));
    }
    if (beforeNote) yield* note;
  });

  readonly #relayHandedOnResults = Effect.fn("TurnLifecycle.relayHandedOnResults")(function* (
    this: TurnLifecycle,
    agentId: string,
    turnId: string,
    deliveries: readonly DeliveryContext[],
    messages: readonly ConversationMessage[],
    text: string | undefined,
    noResult: string,
  ) {
    const messageIds = deliveries.map(({ delivery }) => delivery.messageId);
    const relayed: DeliveryContext[] = [];
    for (const { requestId, requesterId, heldTurnIds } of this.#mailbox.handedOnResults(agentId, messageIds)) {
      if (!this.#store.has(requesterId) || this.#mailbox.wroteTo(agentId, turnId, requesterId)) continue;
      const earlierTurnIds = heldTurnIds.filter((id) => id !== turnId);
      const answers = writtenAnswers(messages, earlierTurnIds);
      if (text && !addsNoResult(text)) answers.push(text);
      const answered = this.#mailbox.hasReplyFrom(agentId, requestId);
      const result = answers.join("\n\n") || (answered ? nothingToAddNote("other work for your request") : noResult);
      yield* this.#sendResult(agentId, turnId, requestId, requesterId, result);
      const request = this.#mailbox.deliveryForMessage(requestId, agentId);
      if (request) relayed.push(request);
    }
    return relayed;
  });

  readonly #sendResult = Effect.fn("TurnLifecycle.sendResult")(function* (
    this: TurnLifecycle,
    agentId: string,
    turnId: string,
    messageId: string,
    recipientAgentId: string,
    text: string,
  ) {
    const answerTaskId = this.#mailbox.answerTaskId(agentId, messageId, [recipientAgentId]);
    const taskId = answerTaskId && this.#hooks.taskOpen(answerTaskId) ? answerTaskId : undefined;
    const senderTaskId = this.#mailbox.teammateThreadOfRequest(agentId, messageId);
    const receipt = yield* this.#mailbox
      .enqueue({
        sender: { kind: "agent", agentId },
        requesterIds: this.#mailbox.requesterIds(messageId),
        recipientAgentIds: [recipientAgentId],
        text,
        replyToMessageId: messageId,
        ...(taskId ? { taskId } : {}),
        ...(senderTaskId ? { senderTaskId } : {}),
        expectsReply: false,
        idempotencyKey: `${AUTO_RESULT_KEY_PREFIX}${turnId}:${messageId}`,
      })
      .pipe(toTurnOperationFailed);
    const senderSnapshot = this.#conversation.snapshot(agentId);
    if (senderSnapshot) {
      this.#mailboxSync.syncMailboxMessages(senderSnapshot);
      this.#conversation.emitConversation(senderSnapshot);
    }
    for (const queued of receipt.deliveries) yield* this.#hooks.steerAgentMessage(recipientAgentId, queued.id);
    this.#mailboxSync.emitQueue(recipientAgentId);
    this.#hooks.scheduleDrain(recipientAgentId);
  }, Effect.uninterruptible);

  #usageSession(agentId: string, threadId: string, source: AgentClient) {
    const saved = this.#store.get(agentId);
    if (!saved) return undefined;
    const agent = this.#hooks.threadAgent(saved, threadId);
    const session =
      this.#store.database
        .listProviderSessions(this.#conversation.publicThreadId(agentId, threadId))
        .find((entry) => entry.externalSessionId === threadId && entry.provider === source.provider) ??
      (this.#conversation.isRoutineSession(threadId)
        ? { id: `routine:${threadId}`, provider: source.provider, createdAt: new Date().toISOString() }
        : undefined);
    return session ? { agent, session } : undefined;
  }

  #recordSessionModel(agent: AgentSummary, session: Pick<ProviderSession, "id" | "threadId" | "provider">): void {
    if (agent.provider !== session.provider) return;
    try {
      this.#store.database.updateProviderSessionConfig(
        session.id,
        session.threadId,
        agent.model,
        agent.reasoningEffort,
      );
    } catch (error) {
      logger.warn("OpenBot could not save the model of a provider session.", { agentId: agent.id, error });
    }
  }

  readonly #recordSkillLoads = Effect.fn("TurnLifecycle.recordSkillLoads")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    turnId: string,
    itemId: string,
    cwd: string | null,
    loads: readonly SkillLoad[],
    source: AgentClient,
  ) {
    const found = this.#usageSession(agentId, threadId, source);
    if (!found) return;
    const sizes: (number | null)[] = [];
    for (const load of loads)
      sizes.push(
        yield* skillLoadTokens(load, {
          cwd,
          workspace: found.agent.workspacePath ?? null,
          provider: found.session.provider,
          skillFolders: source.skillFolders?.(found.agent.model),
        }),
      );
    const owner = this.#usageSession(agentId, threadId, source);
    if (!owner) return;
    const { agent, session } = owner;
    const usage = this.#store.database.usage;
    const model = usage.turnModel(agent.id, session.id, turnId) ?? agent.model;
    const occurredAt = new Date().toISOString();
    try {
      for (const [index, load] of loads.entries())
        usage.recordSkillLoad({
          agentId: agent.id,
          sessionId: session.id,
          turnId,
          itemId,
          provider: session.provider,
          model,
          skill: load.skill,
          tokens: sizes[index] ?? null,
          occurredAt,
        });
    } catch {
      this.#hooks.emitError("usage_collection_failed", new Error("Usage data could not be saved."), agentId);
    }
  });

  readonly #applyItem = Effect.fn("TurnLifecycle.applyItem")(function* (
    this: TurnLifecycle,
    agentId: string,
    threadId: string,
    turnId: string,
    item: ThreadItem,
    completed: boolean,
  ) {
    if (!completed && this.#endedTurns.has(turnId)) return;
    if (isString(item.id)) this.#lastTurnItems.set(turnId, item.id);
    if (item.type === "userMessage" && item.clientId && isHostNoteId(item.clientId)) return;
    if (item.type === "userMessage") this.#retriedAnswers.delete(turnId);
    const usage = completed ? toolUsage(item) : null;
    if (usage) this.#hooks.emitToolUsage({ ...usage, agentId, turnId });
    if (!completed && item.type !== "userMessage") this.#clearRetryWait(agentId, threadId, turnId);
    if (yield* this.#images.handleItem(agentId, threadId, turnId, item, completed)) return;
    if (isTimedWait(item)) {
      this.#applyTimedWait(agentId, this.#conversation.publicThreadId(agentId, threadId), turnId, item, completed);
      return;
    }
    const toolProgress = toolProgressText(item, completed, (text) => this.#hooks.redactMcp(text));
    const running = this.#runningTurns.get(turnId);
    const openTools = running?.openTools;
    const waitsForCommand = openBotTool(item) === "wait_for_command";
    let toolClosed = false;
    if (openTools && isToolItem(item) && isString(item.id)) {
      running.toolsSinceCompaction.add(item.id);
      if (completed) toolClosed = openTools.delete(item.id);
      else {
        const modelResponse = openTools.get(item.id)?.modelResponse ?? running.modelResponses;
        if (!waitsForCommand) running.lastToolResponse = Math.max(running.lastToolResponse, modelResponse);
        openTools.set(item.id, {
          text: toolProgress ?? sourceText("status.agent.toolStepWorking"),
          activity: toolActivity(item, false) ?? "working",
          modelResponse,
          waitsForCommand,
        });
      }
      const mcpTool = completed ? undefined : toolUsage(item)?.tool;
      if (completed) running.openMcpTools.delete(item.id);
      else if (mcpTool) running.openMcpTools.set(item.id, mcpTool);
    }
    if (toolClosed) this.#endWaitingChannelTurn(agentId, turnId);
    const failure = completed ? toolFailureText(item, (text) => this.#hooks.redactMcp(text)) : null;
    if (isToolItem(item) && isNoUpdateToolCall(item)) this.#noteAnswerBeforeNoUpdate(agentId, threadId, turnId);
    this.#observeTraceStep(turnId, item, { completed, toolProgress, failure });
    if (toolClosed && !toolProgress && running && running.openTools.size > 0) {
      const waits = this.#repeatWaitLine(agentId, this.#conversation.publicThreadId(agentId, threadId), turnId);
      if (!waitsForCommand && !waits) this.#repeatTurnProgress(running);
      return;
    }
    const progress = toolProgress ?? (toolClosed ? sourceText("status.agent.toolResultReviewing") : null);
    if (progress) {
      const activity = toolProgress ? toolActivity(item, completed) : "reviewing";
      const publicThreadId = this.#conversation.publicThreadId(agentId, threadId);
      const openRetry = running?.openRetry;
      const error = toolProgress ? failure : null;
      const callId = completed || waitsForCommand || !isString(item.id) ? null : item.id;
      this.#emitTurnProgress(
        agentId,
        publicThreadId,
        turnId,
        progress,
        activity,
        error,
        openRetry?.wait,
        undefined,
        callId,
      );
      if (openRetry && !openRetry.wait) this.#emitTurnProgress(agentId, publicThreadId, turnId, openRetry.detail);
      else if (toolClosed && !this.#repeatWaitLine(agentId, publicThreadId, turnId))
        this.#showTimedWait(agentId, publicThreadId, turnId);
      return;
    }
    if (completed && item.type !== "agentMessage" && isString(item.id)) {
      const reply = this.#replyMask.finish(item.id);
      if (reply) this.#showFinishedReply(reply);
    }
    if (item.type !== "agentMessage" || !isString(item.id)) return;
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    if (item.replacedAttempt === true) {
      this.#deleteReplacedTexts(agentId, snapshot, turnId, [item.id], null);
      this.#conversation.emitConversation(snapshot);
      return;
    }
    const heldEntry = this.#heldQuietAnswers.get(turnId)?.get(item.id);
    const index = heldEntry ? -1 : snapshot.messages.findIndex((candidate) => candidate.id === item.id);
    let message = heldEntry?.message ?? (index === -1 ? undefined : snapshot.messages[index]);
    const fresh = message === undefined;
    if (!message) {
      message = newAssistantMessage(item.id, turnId);
      snapshot.messages.push(message);
    } else {
      message = { ...message };
      if (heldEntry) heldEntry.message = message;
      else if (index !== -1) snapshot.messages[index] = message;
    }
    if (isString(item.text)) message.text = this.#replyMask.complete(item.id, item.text);
    if (isString(item.phase)) message.itemType = item.phase;
    message.status = completed ? "completed" : "streaming";
    this.trackItem(item.id, turnId);
    const held = this.#holdsQuietAnswer(agentId, threadId, threadId, turnId, snapshot, message, fresh);
    if (item.failedAttempt === true) this.#failedAttempts.set(item.id, turnId);
    else this.#failedAttempts.delete(item.id);
    if (item.failedAttempt === true) this.#noteUnfinishedText(item.id);
    else if (completed) this.#unfinishedTexts.delete(item.id);
    const replacedAnswerIds = getArray(item, "replacedAnswerIds").filter(isString);
    if (replacedAnswerIds.length > 0) this.#retriedAnswers.set(turnId, new Set(replacedAnswerIds));
    if (completed && isReplyAnswer(message)) this.#dropRetriedAnswers(agentId, snapshot, turnId, item.id);
    if (held) return;
    this.#conversation.emitConversation(snapshot);
  });

  #applyPlan(agentId: string, threadId: string, turnId: string, plan: ConversationPlan): void {
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    const id = `${turnId}:plan`;
    const index = snapshot.messages.findIndex((candidate) => candidate.id === id);
    const existing = index >= 0 ? snapshot.messages[index] : undefined;
    const previousStep = conversationPlanStep(existing?.plan);
    const message: ConversationMessage = {
      ...(existing ?? newAssistantMessage(id, turnId)),
      itemType: CONVERSATION_PLAN_ITEM_TYPE,
      text: conversationPlanText(plan),
      plan,
      status: "streaming",
    };
    if (index >= 0) snapshot.messages[index] = message;
    else snapshot.messages.push(message);
    this.trackItem(id, turnId);
    this.#conversation.emitConversation(snapshot);
    const step = conversationPlanStep(plan);
    if (previousStep?.current !== step?.current || previousStep?.total !== step?.total) {
      this.#hooks.emitRuntimeSnapshot();
    }
  }

  #resumedSubagents(
    agentId: string,
    threadId: string,
    resumed: readonly ConversationSubagent[],
  ): { turnId: string; subagents: ConversationSubagent[] } | null {
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    const ids = new Set(resumed.map(({ id }) => id));
    const shows = (message: ConversationMessage) => message.subagents?.some(({ id }) => ids.has(id)) === true;
    const message =
      snapshot.messages.find(shows) ??
      (snapshot.threadId
        ? this.#store.database
            .readConversationMessagesOfItemType(agentId, snapshot.threadId, CONVERSATION_SUBAGENTS_ITEM_TYPE)
            .find(shows)
        : undefined);
    if (message?.turnId && message.subagents)
      return { turnId: message.turnId, subagents: mergeResumedSubagents(message.subagents, resumed) };
    const left =
      resumed.map(({ id }) => this.#leftSubagent(agentId, id)).find((candidate) => candidate !== undefined) ??
      this.#savedLeftSubagent(agentId, snapshot.threadId, resumed);
    if (!left) return null;
    const rows = [...this.#subagentRows(agentId, threadId, left.turnId), left.row];
    const subagents = clampConversationSubagents(mergeResumedSubagents(rows, resumed));
    return subagents && { turnId: left.turnId, subagents };
  }

  upsertDelegatedSubagent(agentId: string, threadId: string, turnId: string, row: ConversationSubagent): void {
    const existing = this.#withHiddenRunning(turnId, this.#subagentRows(agentId, threadId, turnId));
    const index = existing.findIndex((candidate) => candidate.id === row.id);
    const merged =
      index >= 0 ? existing.map((candidate, position) => (position === index ? row : candidate)) : [...existing, row];
    const clamped = clampConversationSubagents(merged);
    if (!clamped) return;
    this.#applySubagents(agentId, threadId, turnId, clamped, { hidden: merged });
    if (this.#subagentTurns.get(agentId)?.has(turnId)) this.#subagentThreads.set(turnId, threadId);
  }

  #applySubagents(
    agentId: string,
    threadId: string,
    turnId: string,
    subagents: ConversationSubagent[],
    {
      resumed,
      ended,
      hidden,
    }: {
      resumed?: ReadonlySet<string>;
      ended?: readonly ConversationSubagent[] | undefined;
      hidden?: readonly ConversationSubagent[];
    } = {},
  ): void {
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    const id = `${turnId}:subagents`;
    let index = snapshot.messages.findIndex((candidate) => candidate.id === id);
    let message = index >= 0 ? snapshot.messages[index] : undefined;
    if (!message && !this.#runningTurns.has(turnId)) {
      message = this.#store.database.readConversationMessages(agentId, snapshot.threadId, [id])[0];
      if (!message) {
        if (this.#subagentTurns.get(agentId)?.has(turnId) && this.#trackSubagents(agentId, turnId, subagents))
          this.#hooks.emitRuntimeSnapshot();
        return;
      }
      index = snapshot.messages.length;
      snapshot.messages.push(message);
    }
    if (!message) {
      message = newAssistantMessage(id, turnId);
      index = snapshot.messages.length;
      snapshot.messages.push(message);
      this.trackItem(id, turnId);
    }
    const previous = message.subagents;
    const before = new Map(previous?.map((subagent) => [subagent.id, subagent.status]));
    const justEnded =
      ended ??
      subagents.filter(({ id, status }) => status !== "running" && (before.get(id) ?? "running") === "running");
    if (
      ![...this.#runningTurns.values()].some(
        (running) =>
          running.agentId === agentId &&
          this.#conversation.publicThreadId(agentId, running.threadId) === snapshot.threadId,
      )
    ) {
      const key = `${agentId}\u0000${snapshot.threadId}`;
      for (const subagent of justEnded)
        if (subagent.background && !resumed?.has(subagent.id))
          this.#unreadReports.set(key, (this.#unreadReports.get(key) ?? new Map()).set(subagent.id, turnId));
    }
    this.#keepLeftSubagents(agentId, turnId, subagents, hidden ?? [...(previous ?? []), ...justEnded]);
    snapshot.messages[index] = {
      ...message,
      itemType: CONVERSATION_SUBAGENTS_ITEM_TYPE,
      text: conversationSubagentsText(subagents),
      subagents,
    };
    if (previous && subagentStates(previous) === subagentStates(subagents))
      this.#conversation.emitReplacedMessage(snapshot, id, "turn.subagents-updated");
    else {
      this.#conversation.emitConversation(snapshot);
      if (this.#trackSubagents(agentId, turnId, subagents)) this.#hooks.emitRuntimeSnapshot();
    }
    const publicThreadId = snapshot.threadId;
    if (!publicThreadId) return;
    for (const subagent of justEnded)
      if (subagent.status === "failed")
        this.#hooks.emit({
          type: "subagent-failed",
          agentId,
          threadId: publicThreadId,
          turnId,
          subagentId: subagent.id,
          title: subagent.title,
        });
  }

  #hiddenRunning(turnId: string): ConversationSubagent[] {
    return [...this.#leftSubagents.values()]
      .filter((left) => left.turnId === turnId && left.row.status === "running")
      .map(({ row }) => row);
  }

  #withHiddenRunning(turnId: string, card: readonly ConversationSubagent[]): readonly ConversationSubagent[] {
    const hidden = this.#hiddenRunning(turnId);
    if (hidden.length === 0) return card;
    return [...card, ...hidden].sort((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt));
  }

  #applyCodexRows(
    { agentId, threadId, turnId }: CodexSubagentParent,
    before: readonly ConversationSubagent[],
    rows: readonly ConversationSubagent[],
  ): void {
    const shown = clampConversationSubagents(rows);
    if (!shown) return;
    const endedBefore = new Set(before.filter(({ status }) => status !== "running").map(({ id }) => id));
    const ended = rows.filter(({ id, status }) => status !== "running" && !endedBefore.has(id));
    const shownIds = new Set(shown.map(({ id }) => id));
    const hidden = rows.filter(({ id }) => !shownIds.has(id));
    this.#applySubagents(agentId, threadId, turnId, shown, { ended, hidden });
  }

  #savedLeftSubagent(
    agentId: string,
    threadId: string | null,
    resumed: readonly ConversationSubagent[],
  ): LeftSubagent | undefined {
    if (!threadId) return undefined;
    const cards = this.#store.database.readConversationMessagesOfItemType(
      agentId,
      threadId,
      CONVERSATION_SUBAGENTS_ITEM_TYPE,
    );
    for (const { turnId, subagents } of cards.reverse()) {
      if (!turnId || subagents?.length !== CONVERSATION_SUBAGENT_LIMIT) continue;
      const steps = this.#store.database.readTurnTrace(threadId, turnId)?.steps ?? [];
      const row = resumed.find(({ id }) => steps.some((step) => step.id === id));
      if (row) return { agentId, turnId, row };
    }
    return undefined;
  }

  #keepLeftSubagents(
    agentId: string,
    turnId: string,
    shown: readonly ConversationSubagent[],
    known: readonly ConversationSubagent[],
  ): void {
    for (const { id } of [...shown, ...known]) this.#leftSubagents.delete(id);
    const shownIds = new Set(shown.map(({ id }) => id));
    for (const row of known) if (!shownIds.has(row.id)) this.#leftSubagents.set(row.id, { agentId, turnId, row });
    for (const id of this.#leftSubagents.keys()) {
      if (this.#leftSubagents.size <= LEFT_SUBAGENT_LIMIT) break;
      this.#leftSubagents.delete(id);
    }
  }

  #leftSubagent(agentId: string, id: string): LeftSubagent | undefined {
    const left = this.#leftSubagents.get(id);
    return left?.agentId === agentId ? left : undefined;
  }

  #trackSubagents(agentId: string, turnId: string, subagents: readonly ConversationSubagent[] | undefined): boolean {
    const running = subagents?.some((subagent) => subagent.status === "running") === true;
    const turns = this.#subagentTurns.get(agentId);
    if (running === (turns?.has(turnId) === true)) return false;
    if (running) this.#subagentTurns.set(agentId, (turns ?? new Set()).add(turnId));
    else if (turns) {
      turns.delete(turnId);
      this.#subagentThreads.delete(turnId);
      if (turns.size === 0) this.#subagentTurns.delete(agentId);
    }
    return true;
  }

  #subagentsWork(agentId: string, turnId: string): boolean {
    if (this.#subagentTurns.get(agentId)?.has(turnId)) return true;
    for (const parent of this.#codexChildren.values()) if (parent.turnId === turnId) return true;
    return false;
  }

  #applyCodexSubagents(
    agentId: string,
    threadId: string,
    turnId: string,
    item: DynamicRecord,
    client: AgentClient,
  ): void {
    const followsUp = item.tool === "sendInput" || item.tool === "resumeAgent";
    const ended = new Set<string>();
    if (!followsUp)
      for (const [child, state] of Object.entries(getRecord(item, "agentsStates") ?? {}))
        if (codexSubagentStatus(getString(state, "status"))) ended.add(child);
    for (const child of ended) if (this.#codexChildren.get(child)?.turnId === turnId) this.#codexChildren.delete(child);
    for (const receiver of getArray(item, "receiverThreadIds").filter(isString)) {
      if (followsUp) this.#noteCodexFollowUp(receiver, { agentId, threadId, turnId }, client);
      this.#linkCodexChildUsage(
        receiver,
        { agentId, threadId, turnId },
        getString(item, "model"),
        item.tool === "spawnAgent",
      );
    }
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    const card = snapshot.messages.find((candidate) => candidate.id === `${turnId}:subagents`)?.subagents ?? [];
    const current = this.#withHiddenRunning(turnId, card);
    const reported = followsUp ? { ...item, agentsStates: {} } : item;
    const subagents = foldCodexSubagentItem(current, reported, new Date().toISOString());
    if (!subagents) return;
    for (const subagent of subagents)
      if (subagent.status === "running") {
        this.#trackCodexChild(subagent.id, { agentId, threadId, turnId }, client);
        this.#linkCodexChildUsage(subagent.id, { agentId, threadId, turnId }, subagent.agentType, false);
      } else {
        if (ended.has(subagent.id)) this.#codexChildren.delete(subagent.id);
        if (!this.#runningTurns.has(turnId)) this.#codexChildUsage.delete(subagent.id);
      }
    this.#applyCodexRows({ agentId, threadId, turnId }, current, subagents);
  }

  #applyCodexSubagentActivity(
    agentId: string,
    threadId: string,
    turnId: string,
    item: DynamicRecord,
    client: AgentClient,
  ): void {
    const childThreadId = getString(item, "agentThreadId");
    if (!childThreadId) return;
    const kind = getString(item, "kind");
    const starts = kind === "started" || kind === "interacted";
    if (kind === "completed" && this.#reportsEarlierCodexTurn(childThreadId)) return;
    const tracked = kind === "started" ? undefined : this.#codexChildren.get(childThreadId);
    if (starts && (!tracked || !this.#codexOwners.has(childThreadId)))
      this.#trackCodexChild(childThreadId, tracked ?? { agentId, threadId, turnId }, client);
    if (starts) this.#noteCodexFollowUp(childThreadId, { agentId, threadId, turnId }, client);
    const parent = this.#codexChildren.get(childThreadId) ?? { agentId, threadId, turnId };
    if (starts) this.#linkCodexChildUsage(childThreadId, parent, getString(item, "model"), kind === "started");
    else if (!this.#runningTurns.has(parent.turnId)) this.#codexChildUsage.delete(childThreadId);
    const snapshot = this.#conversation.ensureSnapshot(parent.agentId, parent.threadId);
    const id = `${parent.turnId}:subagents`;
    const card =
      snapshot.messages.find((candidate) => candidate.id === id)?.subagents ??
      this.#store.database.readConversationMessages(parent.agentId, snapshot.threadId, [id])[0]?.subagents ??
      [];
    const current = this.#withHiddenRunning(parent.turnId, card);
    const subagents = foldCodexSubagentActivity(current, item, new Date().toISOString());
    if (subagents) this.#applyCodexRows(parent, current, subagents);
    if (!starts) this.#codexChildren.delete(childThreadId);
  }

  #reportsEarlierCodexTurn(child: string): boolean {
    const owner = this.#codexOwners.get(child);
    if (!owner) return false;
    owner.endsWithoutReport -= 1;
    return owner.endsWithoutReport >= 0 && this.#codexChildTurns.has(child);
  }

  workingCodexChildren(
    agentId: string,
    turnId: string,
  ): Array<{ threadId: string; turnId: string; client: AgentClient }> {
    const turnIds = new Set(
      [...this.#codexChildren.values()]
        .filter((parent) => parent.agentId === agentId && !this.#runningTurns.has(parent.turnId))
        .map((parent) => parent.turnId),
    );
    if (!turnIds.has(turnId)) return [];
    const children = [...turnIds].flatMap((ended) => this.#workingCodexChildren(ended));
    return children.some((child) => this.#codexChildren.get(child.threadId)?.turnId === turnId) ? children : [];
  }

  #workingCodexChildren(turnId: string): Array<{ threadId: string; turnId: string; client: AgentClient }> {
    return [...this.#codexChildren]
      .filter(([, parent]) => parent.turnId === turnId)
      .flatMap(([threadId]) => {
        const live = this.#codexChildTurns.get(threadId);
        return live ? [{ threadId, ...live }] : [];
      });
  }

  #endCodexChild(childThreadId: string, turnStatus: string | null, endsInParentTurn = false): void {
    const parent = this.#codexChildren.get(childThreadId);
    if (!parent || (!endsInParentTurn && this.#runningTurns.has(parent.turnId))) return;
    this.#codexChildren.delete(childThreadId);
    if (!this.#runningTurns.has(parent.turnId)) this.#codexChildUsage.delete(childThreadId);
    const snapshot = this.#conversation.ensureSnapshot(parent.agentId, parent.threadId);
    const id = `${parent.turnId}:subagents`;
    const card =
      snapshot.messages.find((candidate) => candidate.id === id)?.subagents ??
      this.#store.database.readConversationMessages(parent.agentId, snapshot.threadId, [id])[0]?.subagents;
    if (!card) {
      const working = this.#workingCodexChildren(parent.turnId).length > 0;
      if (!working && this.#trackSubagents(parent.agentId, parent.turnId, [])) this.#hooks.emitRuntimeSnapshot();
      return;
    }
    const current = this.#withHiddenRunning(parent.turnId, card);
    const subagents = endCodexChild(current, childThreadId, turnStatus, new Date().toISOString());
    if (subagents) this.#applyCodexRows(parent, current, subagents);
  }

  #noteCodexFollowUp(child: string, parent: CodexSubagentParent, client: AgentClient): void {
    const owner = this.#codexOwners.get(child);
    if (owner?.client !== client || owner.threadId !== parent.threadId || owner.agentId !== parent.agentId) return;
    owner.parentTurnId = parent.turnId;
    if (owner.sawTurn && this.#codexChildTurns.has(child) && !this.#codexChildren.has(child))
      this.#resumeCodexChild(child, parent, owner);
  }

  #resumeCodexChild(child: string, parent: CodexSubagentParent, owner: CodexChildOwner): void {
    const { agentId, threadId, turnId } = parent;
    const now = new Date().toISOString();
    const rows = this.#withHiddenRunning(turnId, this.#subagentRows(agentId, threadId, turnId));
    const row = rows.find(({ id }) => id === child);
    const earlier =
      row ??
      this.#subagentRows(agentId, threadId, owner.rowTurnId).find(({ id }) => id === child) ??
      this.#leftSubagent(agentId, child)?.row;
    const resumed: ConversationSubagent = {
      id: child,
      title: earlier?.title ?? child,
      provider: earlier?.provider ?? "codex",
      agentType: earlier?.agentType ?? null,
      prompt: earlier?.prompt ?? null,
      status: "running",
      startedAt: row?.startedAt ?? now,
      endedAt: null,
      steps: row?.steps ?? [],
      error: null,
    };
    this.#codexChildren.set(child, parent);
    owner.rowTurnId = turnId;
    owner.resumed = true;
    this.#linkCodexChildUsage(child, parent, resumed.agentType, false);
    if (row?.status === "running") return;
    this.#applyCodexRows(
      parent,
      rows,
      row ? rows.map((other) => (other === row ? resumed : other)) : [...rows, resumed],
    );
  }

  #subagentRows(agentId: string, threadId: string, turnId: string): readonly ConversationSubagent[] {
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    const id = `${turnId}:subagents`;
    const message =
      snapshot.messages.find((candidate) => candidate.id === id) ??
      this.#store.database.readConversationMessages(agentId, snapshot.threadId, [id])[0];
    return message?.subagents ?? [];
  }

  #forgetCodexSession(threadId: string, client?: AgentClient): void {
    for (const [child, owner] of this.#codexOwners) {
      if (client && owner.client !== client) continue;
      const works = this.#codexChildTurns.get(child)?.client === owner.client;
      if (child === threadId || (owner.threadId === threadId && !works)) this.#codexOwners.delete(child);
    }
  }

  #trackCodexChild(child: string, parent: CodexSubagentParent, client: AgentClient): void {
    const { agentId, threadId } = parent;
    if (client.provider !== "codex" || this.#conversation.openClientFor(threadId) !== client) return;
    if (this.#conversation.agentForThread(child)) return;
    const owner = this.#codexOwners.get(child);
    if (owner && (owner.client !== client || owner.threadId !== threadId || owner.agentId !== agentId)) return;
    if (!owner) {
      const sawTurn = this.#codexChildTurns.get(child)?.client === client;
      this.#codexOwners.set(child, {
        agentId,
        threadId,
        client,
        sawTurn,
        resumed: false,
        parentTurnId: parent.turnId,
        rowTurnId: parent.turnId,
        endsWithoutReport: 0,
      });
    } else owner.rowTurnId = parent.turnId;
    this.#codexChildren.set(child, parent);
  }

  #startCodexChild(child: string, turnId: string, client: AgentClient): void {
    const owner = this.#codexOwners.get(child);
    const previous = this.#codexChildTurns.get(child);
    if (previous?.client === client && previous.turnId === turnId) return;
    this.#codexChildTurns.set(child, { turnId, client });
    if (!owner || owner.client !== client) return;
    owner.endsWithoutReport = Math.max(0, owner.endsWithoutReport);
    const resumed = owner.sawTurn || !this.#codexChildren.has(child);
    owner.sawTurn = true;
    if (!resumed) return;
    const { agentId, threadId } = owner;
    const running = [...this.#runningTurns].flatMap(([id, parent]) =>
      parent.client === client && parent.threadId === threadId && parent.agentId === agentId ? [id] : [],
    );
    const parentTurnId = running.length === 1 ? running[0] : owner.parentTurnId;
    if (parentTurnId) this.#resumeCodexChild(child, { agentId, threadId, turnId: parentTurnId }, owner);
  }

  readonly codexSubagentParent: CodexSubagentLookup = (child, turnId, client) => {
    const owner = this.#codexOwners.get(child);
    if (!owner || owner.client !== client) return;
    const { agentId, threadId } = owner;
    const openClient = this.#conversation.openClientFor(threadId);
    if (this.#conversation.agentForThread(threadId) !== agentId || (openClient && openClient !== client)) {
      this.#codexOwners.delete(child);
      return;
    }
    const live = this.#codexChildTurns.get(child);
    if (live ? live.client !== client || live.turnId !== turnId : owner.sawTurn) return;
    const active = this.#codexChildren.get(child);
    return active?.agentId === agentId && active.threadId === threadId ? active : undefined;
  };

  #linkCodexChildUsage(
    childThreadId: string,
    parent: CodexSubagentParent,
    model: string | null,
    spawned: boolean,
  ): void {
    const known = this.#codexChildUsage.get(childThreadId);
    this.#codexChildUsage.set(childThreadId, {
      ...parent,
      model: model ?? known?.model ?? null,
      spawned: spawned || (known?.spawned ?? false),
    });
    const unlinked = this.#unlinkedCodexChildUsage.get(childThreadId);
    if (!unlinked) return;
    this.#unlinkedCodexChildUsage.delete(childThreadId);
    this.#collectCodexChildUsage(childThreadId, unlinked.params, unlinked.source);
  }

  #collectCodexChildUsage(childThreadId: string, params: unknown, source: AgentClient): void {
    const child = this.#codexChildUsage.get(childThreadId);
    if (!child) {
      this.#unlinkedCodexChildUsage.delete(childThreadId);
      this.#unlinkedCodexChildUsage.set(childThreadId, { params, source });
      const oldest = this.#unlinkedCodexChildUsage.keys().next().value;
      if (this.#unlinkedCodexChildUsage.size > UNLINKED_CODEX_CHILD_USAGE_LIMIT && oldest !== undefined)
        this.#unlinkedCodexChildUsage.delete(oldest);
      return;
    }
    const usage = this.#usageSession(child.agentId, child.threadId, source);
    if (!usage) return;
    try {
      collectCodexChildUsage(
        this.#store.database.usage,
        usage.agent,
        usage.session,
        { threadId: childThreadId, turnId: child.turnId, model: child.model, spawned: child.spawned },
        params,
      );
    } catch {
      this.#hooks.emitError("usage_collection_failed", new Error("Usage data could not be saved."), child.agentId);
    }
  }

  #applyCodexChildItem(childThreadId: string, item: DynamicRecord | null): void {
    const parent = this.#codexChildren.get(childThreadId);
    if (!parent || !item) return;
    this.#lastEventAt.set(parent.agentId, Date.now());
    this.soundFiles.note(parent.agentId, item);
    const snapshot = this.#conversation.ensureSnapshot(parent.agentId, parent.threadId);
    const card = snapshot.messages.find((candidate) => candidate.id === `${parent.turnId}:subagents`)?.subagents;
    const current = card && this.#withHiddenRunning(parent.turnId, card);
    const subagents = current && foldCodexChildItem(current, childThreadId, item);
    if (subagents) this.#applyCodexRows(parent, current, subagents);
  }

  #clearPlan(agentId: string, threadId: string, turnId: string): void {
    const snapshot = this.#conversation.ensureSnapshot(agentId, threadId);
    const index = snapshot.messages.findIndex((candidate) => candidate.id === `${turnId}:plan`);
    if (index < 0) return;
    snapshot.messages.splice(index, 1);
    this.#itemTurns.delete(`${turnId}:plan`);
    this.#conversation.emitConversation(snapshot);
  }

  #observeTraceStep(
    turnId: string,
    item: ThreadItem,
    step: {
      completed: boolean;
      toolProgress: string | null;
      failure: string | null;
    },
  ): void {
    const { toolProgress, failure } = step;
    const completed = step.completed && getString(item, "status") !== "interrupted";
    if (!isString(item.id)) return;
    if (isToolItem(item)) {
      if (item.type === "dynamicToolCall" && openBotTool(item) === "wait_for_command") return;
      if (isNoUpdateToolCall(item))
        this.#noUpdateSteps.set(turnId, (this.#noUpdateSteps.get(turnId) ?? new Set()).add(item.id));
      if (this.#hooks.checkFinish !== undefined && isSearchTool(item)) keepBounded(this.#searchTurns, turnId, true);
      const failed = completed && toolFailed(item);
      if (completed && !failed) this.#noteOutcome(turnId, outcomeOfItem(item));
      this.#traces.observe(turnId, item.id, "tool", {
        completed,
        durationMs: item.toolDurationMs,
        failed,
        shell: toolUsage(item)?.kind === "command",
        text: toolProgress,
        error: failure,
        ...toolTraceDetail(item, (text) => this.#hooks.redactMcp(text)),
        ...(this.#hooks.checkFinish === undefined
          ? {}
          : {
              tool: item.type === "webSearch" ? WEB_SEARCH_STEP : toolCallName(item),
              input: completed ? toolInputText(item, (text) => redactText(this.#hooks.redactMcp(text))) : null,
              result: completed
                ? (webSearchText(item, (text) => redactText(this.#hooks.redactMcp(text))) ??
                  toolResultText(
                    item,
                    (text) => redactText(this.#hooks.redactMcp(text)),
                    (text) => {
                      const tool = toolCallName(item);
                      const input = toolInputText(item, (sent) => sent);
                      return (
                        routineResultSummary(tool, text) ??
                        routineListSummary(tool, input, text) ??
                        historySearchSummary(tool, input, text) ??
                        browserPageSummary(tool, text)
                      );
                    },
                  ))
                : null,
              evidence: completed ? toolEvidence(item) : null,
              picture: completed && toolReturnedPicture(item),
              folder: item.type === "commandExecution" && isString(item.cwd) ? item.cwd : null,
            }),
      });
      const outcome = completed ? this.#traces.toolOutcomes(turnId).get(item.id) : undefined;
      if (
        outcome !== undefined &&
        completedTakeoverStep({
          failed: failed || undefined,
          tool: outcome.tool ?? undefined,
          result: outcome.result ?? undefined,
        })
      )
        keepBounded(this.#takeoverTurns, turnId, true);
    } else if (item.type === "agentMessage") {
      if (this.#hooks.checkFinish !== undefined && item.shownByTool === true)
        keepBounded(this.#shownMessages, turnId, [...(this.#shownMessages.get(turnId) ?? []), item.id]);
      this.#traces.observe(turnId, item.id, item.phase === "commentary" ? "reasoning" : "message", { completed });
    }
  }

  #finishTrace(
    agentId: string,
    turnId: string,
    status: string,
    sentAt: number | null,
    session: SessionStart | null,
  ): ConversationTurnTrace | null {
    const end = new Date();
    const finished = this.#traces.take(turnId, end.toISOString());
    if (!finished) return null;
    const { trace, metrics } = finished;
    let usage = null;
    try {
      const since = new Date(Date.parse(trace.startedAt) - TURN_USAGE_MARGIN_MS).toISOString();
      usage = this.#store.database.usage.readTurnTotals(agentId, turnId, since);
    } catch (error) {
      logger.warn("The usage of a turn could not be read for its trace.", { error });
    }
    const modelRequests = metrics.provider === "codex" ? (usage?.codexRequests ?? null) : metrics.modelRequests;
    if (modelRequests !== null) trace.modelRequests = modelRequests;
    turnMetrics.info("Turn", {
      ...metrics,
      platform: process.platform,
      session,
      elapsedMs: sentAt === null ? null : Math.max(metrics.turnMs, end.getTime() - sentAt),
      status: status === "completed" || status === "interrupted" ? status : "failed",
      modelRequests,
      cachedInput: usage?.cachedInputKnown ? usage.cachedInput : null,
      uncachedInput: usage?.uncachedInput ?? null,
      cacheCreation: usage?.cacheCreation ?? null,
      costUsd: usage?.costUsd ?? null,
      costSource: usage?.costSource ?? null,
    });
    return usage ? { ...trace, tokens: usage.tokens, cachedInput: usage.cachedInput, costUsd: usage.costUsd } : trace;
  }

  #attachTrace(
    messages: ConversationMessage[],
    turnId: string,
    trace: ConversationTurnTrace,
  ): ConversationMessage | undefined {
    const message = traceMessage(messages, turnId);
    if (!message) return undefined;
    const index = messages.indexOf(message);
    if (index === -1) {
      message.trace = trace;
      return message;
    }
    const next = { ...message, trace };
    messages[index] = next;
    return next;
  }

  #emitTurnProgress(
    agentId: string,
    threadId: string,
    turnId: string,
    text: string,
    activity: AgentStepActivity | null = null,
    error: string | null = null,
    retry: TurnRetryWait | null = null,
    writesCall = false,
    callId: string | null = null,
  ): void {
    const turn = this.#runningTurns.get(turnId);
    const running = writesCall || (turn !== undefined && turn.openTools.size > 0);
    const open = turn && activity ? countedOpenTools(turn) : [];
    const event: TurnProgressEvent = {
      type: "turn-progress",
      agentId,
      threadId,
      turnId,
      detail: text,
      ...(running ? { running } : {}),
      ...(activity ? { activity } : {}),
      ...(error ? { error } : {}),
      ...(retry ? { retry } : {}),
      ...(callId && callId.length <= INPUT_LIMITS.identifier ? { callId } : {}),
      ...(open.length > 1 || activity === "reviewing" ? openCallsOf(open) : {}),
    };
    this.noteTurnProgress(event);
    this.#hooks.emit(event);
  }

  #repeatWaitLine(agentId: string, threadId: string, turnId: string): boolean {
    const text = [...(this.#runningTurns.get(turnId)?.waitLines.values() ?? [])].at(-1);
    if (!text) return false;
    this.#emitTurnProgress(agentId, threadId, turnId, text, null, null, null, true);
    return true;
  }

  #applyTimedWait(agentId: string, threadId: string, turnId: string, item: ThreadItem, completed: boolean): void {
    const running = this.#runningTurns.get(turnId);
    if (!running || !isString(item.id)) return;
    if (!completed) {
      running.timedWaits.add(item.id);
      this.#showTimedWait(agentId, threadId, turnId);
      return;
    }
    if (!running.timedWaits.delete(item.id) || running.timedWaits.size > 0) return;
    if (running.openTools.size > 0 || running.openRetry) return;
    this.#emitTurnProgress(agentId, threadId, turnId, sourceText("status.agent.thinkingAgain"));
  }

  #showTimedWait(agentId: string, threadId: string, turnId: string): void {
    const running = this.#runningTurns.get(turnId);
    if (!running || running.timedWaits.size === 0 || running.openTools.size > 0 || running.openRetry) return;
    this.#emitTurnProgress(
      agentId,
      threadId,
      turnId,
      sourceText("status.agent.nextStepWaiting"),
      null,
      null,
      null,
      true,
    );
  }

  noteTurnProgress(event: TurnProgressEvent): void {
    const turn = this.#runningTurns.get(event.turnId);
    if (turn) turn.lastProgress = event;
  }

  #repeatTurnProgress(turn: RunningTurn): void {
    if (!turn.lastProgress || turn.lastProgress.retry || turn.openRetry) return;
    const { openCalls: _before, ...event } = turn.lastProgress;
    this.#hooks.emit({ ...event, running: true, ...openCallsOf(countedOpenTools(turn)) });
  }
}

function answeredRequestTurn(
  deliveries: readonly DeliveryContext[],
  snapshot: ConversationSnapshot,
  turnId: string,
  followsUpOwnAnswer: FollowsUpOwnAnswer,
): boolean {
  return (
    deliveries.length > 0 &&
    deliveries.every(({ delivery }) => teammateRequest(delivery, followsUpOwnAnswer)) &&
    writesNoAnswer(snapshot, turnId)
  );
}

function writtenAnswers(messages: readonly ConversationMessage[], turnIds: readonly string[]): string[] {
  return turnIds.flatMap((turnId) => {
    const text = latestTurnAnswer(messages, turnId)?.text;
    return text && !addsNoResult(text) ? [text] : [];
  });
}

function addsNoResult(text: string): boolean {
  return isFillerAnswer(text) || isNoUpdateAnswer(text) || onlyAcknowledgesRequest(text);
}

function acknowledgesOnly(answer: ConversationMessage): boolean {
  return (
    !answer.attachments?.length &&
    !answer.imageGeneration &&
    !answer.videoGeneration &&
    onlyAcknowledgesRequest(answer.text)
  );
}

function turnIdsOfRequest(turnId: string, deliveries: readonly DeliveryContext[]): ReadonlySet<string> {
  return new Set([
    turnId,
    ...deliveries.flatMap(({ resumeAfterUsageLimit, planContinuation }) => [
      ...(resumeAfterUsageLimit?.previousTurnIds ?? []),
      ...(planContinuation?.turnIds ?? []),
    ]),
  ]);
}

function answerBeforeContinuation(
  messages: ConversationMessage[],
  deliveries: readonly DeliveryContext[],
  turnId: string,
): ConversationMessage | undefined {
  return deliveries
    .flatMap(({ planContinuation }) => planContinuation?.turnIds ?? [])
    .filter((id) => id !== turnId)
    .map((id) => latestTurnAnswer(messages, id))
    .findLast((message) => message !== undefined && !isEmptyRunAnswer(message.text));
}

function routineRunTurn(deliveries: readonly DeliveryContext[]): boolean {
  return deliveries.length > 0 && deliveries.every(({ delivery }) => delivery.sender.kind === "routine");
}

function selfStartedTurn(running: RunningTurn | undefined, deliveries: readonly DeliveryContext[]): boolean {
  return running?.unprompted === true && deliveries.length === 0;
}

function hasNoWords(text: string): boolean {
  return !/[\p{L}\p{N}]/u.test(text);
}

function dropPlaceholderAnswers(
  snapshot: ConversationSnapshot,
  turnId: string,
  isPlaceholder: (text: string) => boolean,
): void {
  for (let index = snapshot.messages.length - 1; index >= 0; index -= 1) {
    const message = snapshot.messages[index];
    if (message?.author !== "assistant" || message.turnId !== turnId) continue;
    if (
      message.itemType === "commentary" ||
      message.itemType === "question_prompt" ||
      message.itemType === CONVERSATION_PLAN_ITEM_TYPE ||
      message.itemType === CONVERSATION_SUBAGENTS_ITEM_TYPE
    )
      continue;
    if (message.attachments?.length || message.imageGeneration || message.videoGeneration) continue;
    if (!message.text.trim() || !isPlaceholder(message.text)) continue;
    snapshot.messages.splice(index, 1);
  }
}

function putBack(messages: ConversationMessage[], message: ConversationMessage, previousId: string | undefined): void {
  const previous = previousId === undefined ? -1 : messages.findIndex((candidate) => candidate.id === previousId);
  const index = previous < 0 ? messages.length : previous + 1;
  const next = messages[index];
  if (next && next.turnId === message.turnId && next.createdAt <= message.createdAt)
    message.createdAt = new Date(Date.parse(next.createdAt) - 1).toISOString();
  messages.splice(index, 0, message);
}

function answersPersonInChat(deliveries: readonly DeliveryContext[]): boolean {
  return (
    deliveries.length > 0 &&
    deliveries.every(({ delivery, channelId }) => delivery.sender.kind === "user" && channelId === undefined)
  );
}

function teammateReply(delivery: QueueDelivery): boolean {
  return delivery.sender.kind === "agent" && Boolean(delivery.replyToMessageId);
}

function dropEmptyAttempts(messages: ConversationMessage[], turnId: string, { keepsNotes = false } = {}): void {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (keepsNotes && message?.itemType === "commentary") continue;
    const row = message?.itemType === "final_answer" ? { ...message, itemType: "agentMessage" } : message;
    if (isEmptyAttemptText(row, turnId)) messages.splice(index, 1);
  }
}

const WRITTEN_ITEM_TYPES: ReadonlySet<string | undefined> = new Set(["agentMessage", "commentary", "final_answer"]);

function dropSilentRun(messages: ConversationMessage[], turnId: string): void {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (
      message?.author === "assistant" &&
      message.turnId === turnId &&
      WRITTEN_ITEM_TYPES.has(message.itemType) &&
      !message.attachments?.length
    )
      messages.splice(index, 1);
  }
}

function isEmptyAttemptText(message: ConversationMessage | undefined, turnId: string): boolean {
  return (
    message?.author === "assistant" &&
    message.turnId === turnId &&
    (message.itemType === "agentMessage" || message.itemType === "commentary") &&
    !message.text.trim() &&
    !message.attachments?.length &&
    !message.imageGeneration &&
    !message.videoGeneration
  );
}

export class TurnOperationFailed extends Schema.TaggedError<TurnOperationFailed>()("TurnOperationFailed", {
  cause: Schema.Defect(),
}) {}

const { sync: turnStep, rewrap: toTurnOperationFailed } = causeHelpers(TurnOperationFailed);

const NO_RESULT_STEP_LIMIT = 6;
const NO_RESULT_FILE_LIMIT = 8;
const NO_RESULT_TEXT_LIMIT = 160;
const NO_REPLY_NOTE = [
  "Status: no reply",
  "Result: OpenBot note, not written by this teammate: the teammate read your message and ended its turn without a reply. Do not send this message again.",
  "Evidence: none",
].join("\n");

function nothingToAddNote(work = "a background job of this teammate"): string {
  return [
    "Status: nothing to add",
    `Result: OpenBot note, not written by this teammate: ${work} ended, and the teammate added nothing to its earlier answer.`,
    "Evidence: none",
    "Unblock: If the earlier answer does not have the result that you need, ask the teammate for the result.",
  ].join("\n");
}

const LATER_RESULT_NOT_SENT_NOTE = [
  "Status: nothing to add",
  "Result: OpenBot note, not written by this teammate: the teammate got a new message. Its background work for your request still runs, but OpenBot does not send you the later result.",
  "Evidence: none",
  "Unblock: When you need the result, ask the teammate for it later.",
].join("\n");

function isNoReplyNote(delivery: QueueDelivery): boolean {
  return (
    delivery.sender.kind === "agent" &&
    delivery.expectsReply === false &&
    delivery.replyToMessageId !== null &&
    delivery.text === NO_REPLY_NOTE
  );
}

function noResultNote(
  messages: readonly ConversationMessage[],
  turnId: string,
  trace: ConversationTurnTrace | null,
  subagents: readonly ConversationSubagent[] | undefined,
  redact: (text: string) => string,
  withoutEvidence: string | null,
): string {
  const { lines, unblock } = turnEvidence(messages, turnId, trace, subagents, redact);
  if (lines.length === 0 && withoutEvidence !== null) return withoutEvidence;
  return [
    "Status: blocked",
    "Result: OpenBot note, not written by this teammate: the teammate's turn ended with no written result and no error. The requested work can be unfinished.",
    `Evidence: ${lines.length > 0 ? lines.join(" ") : "none"}`,
    `Unblock: ${unblock}`,
  ].join("\n");
}

function turnEvidence(
  messages: readonly ConversationMessage[],
  turnId: string,
  trace: ConversationTurnTrace | null,
  subagents: readonly ConversationSubagent[] | undefined,
  redact: (text: string) => string,
): FailedTurnEvidence {
  const line = (text: string) => redact(text).replace(/\s+/gu, " ").trim().slice(0, NO_RESULT_TEXT_LIMIT);
  const steps = trace?.steps.filter((step) => step.kind === "tool") ?? [];
  const files = messages
    .filter((message) => message.author === "assistant" && message.turnId === turnId)
    .flatMap((message) => message.attachments ?? [])
    .map((file) => line(file.name));
  const running = (subagents ?? []).filter((subagent) => subagent.status === "running");
  const evidence: string[] = [];
  if (steps.length > 0) {
    const failed = steps.filter((step) => step.failed).length;
    const shown = steps
      .slice(-NO_RESULT_STEP_LIMIT)
      .map(
        (step) =>
          `${line(step.command ?? step.text ?? "") || "tool"} (${step.endedAt === null ? "not finished" : step.failed ? "failed" : "completed"})`,
      );
    evidence.push(`Tool steps in the turn: ${steps.length}, failed: ${failed}. Last steps: ${shown.join("; ")}.`);
  }
  if (files.length > 0)
    evidence.push(`Files that the turn made (${files.length}): ${files.slice(-NO_RESULT_FILE_LIMIT).join(", ")}.`);
  if (running.length > 0)
    evidence.push(
      `Background work of the turn still runs (${running.length}): ${running
        .slice(0, NO_RESULT_STEP_LIMIT)
        .map((subagent) => line(subagent.title) || "subagent")
        .join("; ")}.`,
    );
  const unblock =
    running.length > 0
      ? "Do not send the same request again while the background work runs. Wait for it, or ask the teammate for its state."
      : evidence.length > 0
        ? "Do not send the same request again. Check the steps and files above first, then finish the rest yourself or ask the teammate only for the part that is missing."
        : "Check what is done, then finish the rest yourself or send the teammate a narrower request.";
  return { lines: evidence, unblock };
}

function isRepeatedWork(item: { type?: unknown; phase?: unknown; text?: unknown; failureReport?: unknown }): boolean {
  if (item.type === "userMessage" || item.type === "reasoning" || item.type === "contextCompaction") return false;
  if (item.type !== "agentMessage") return true;
  if (item.failureReport === true) return false;
  return item.phase !== "commentary" && hasText(item);
}

function putLine(messages: ConversationMessage[], line: ConversationMessage): void {
  const index = messages.findIndex((message) => message.id === line.id);
  if (index === -1) messages.push(line);
  else messages[index] = line;
}

function systemNotice(id: string, itemType: string, text: string): ConversationMessage {
  return {
    id,
    author: "system",
    source: "system",
    status: "completed",
    createdAt: new Date().toISOString(),
    itemType,
    text,
  };
}

function totalCredits(jobs: readonly StoppedMediaJob[]): number {
  return Math.round(jobs.reduce((total, { cost }) => total + cost, 0) * 100) / 100;
}

function stoppedText(jobs: readonly StoppedMediaJob[]): string {
  const [job] = jobs;
  if (!job) return sourceText("status.agent.turnStopped");
  const credits = totalCredits(jobs);
  if (jobs.length > 1) return sourceText("status.agent.turnStoppedMedia", { files: jobs.length, credits });
  return sourceText(job.kind === "image" ? "status.agent.turnStoppedImage" : "status.agent.turnStoppedVideo", {
    credits,
  });
}

function missingMediaText(others: readonly StoppedMediaJob[], creditsUsed: boolean, reason: string): string {
  if (others.length > 0) return sourceText("status.agent.turnStoppedMediaPart", { detail: stoppedText(others) });
  return creditsUsed
    ? sourceText("status.agent.turnStoppedMediaMissing", { reason })
    : sourceText("status.agent.turnStoppedMediaNotMade");
}

export function turnStoppedNotice(turnId: string, text = stoppedText([])): ConversationMessage {
  return {
    ...systemNotice(`${turnId}:stopped`, NO_ANSWER_NOTICE_ITEM_TYPE, text),
    turnId,
  };
}

function signInHasExpired(provider: AgentProviderId, failure: string | undefined): failure is string {
  return failure === sourceText("error.provider.signInExpired", { provider: agentProviderName(provider) });
}

function signInFailureNotice(turnId: string, provider: AgentProviderId, failure: string): ConversationMessage {
  return systemNotice(`${turnId}:sign-in-failure`, `${SIGN_IN_FAILURE_ITEM_TYPE_PREFIX}${provider}`, failure);
}

function turnFailureNotice(turnId: string, failure: string, provider: AgentProviderId): ConversationMessage {
  const fallback = sourceText("error.provider.acpRefusedNoReason", {
    provider: agentProviderDescriptor(provider).displayName,
  });
  return systemNotice(
    `${turnId}:turn-failure`,
    TURN_FAILURE_NOTICE_ITEM_TYPE,
    redactText(userErrorMessage(failure, fallback)),
  );
}

function noteBeforeLastSteps(
  provider: AgentProviderId,
  deliveries: readonly DeliveryContext[],
  running: RunningTurn,
): string | null {
  const userRequest = deliveries.every(({ delivery }) => delivery.sender.kind === "user");
  return provider === "antigravity" && userRequest ? running.lastNote : null;
}

const NO_ANSWER_CHECKED_PROVIDERS: ReadonlySet<AgentProviderId> = new Set([
  "codex",
  "claude",
  "pi",
  "opencode",
  ...KEY_ONLY_PROVIDERS,
]);

const CHANNEL_NO_ANSWER_CHECKED_PROVIDERS: ReadonlySet<AgentProviderId> = new Set([
  ...NO_ANSWER_CHECKED_PROVIDERS,
  "antigravity",
]);

const NARRATION_KEEPING_TOOLS = new Set([
  "messaging_history",
  "messaging_list_places",
  "messaging_remember",
  "messaging_forget_memory",
  "remember",
  "forget_memory",
  "search_memories",
  "history_read",
  "history_search",
  "react_to_user_message",
]);

function waitsForStepEnd(running: RunningTurn, item: DynamicRecord, completed: boolean): boolean {
  const step = toThreadItem(item);
  if (step === null || step.id === undefined || !isToolItem(step)) return false;
  if (!completed) {
    running.narrationLaterTools.add(step.id);
    return true;
  }
  running.narrationLaterTools.delete(step.id);
  return getString(step, "status") === "interrupted";
}

const CHANNEL_NOTE_KEEPING_TOOLS = new Set([
  ...NARRATION_KEEPING_TOOLS,
  "channel_history",
  "channel_remember",
  "channel_forget_memory",
  "send_message",
]);

const PLAN_TOOL_NAMES = new Set(["todowrite", "todoread", "taskcreate", "taskupdate", "tasklist", "taskget"]);

function keepsChannelNote(item: DynamicRecord, completed: boolean): boolean {
  const threadItem = toThreadItem(item);
  if (threadItem === null) return false;
  if (isToolLoading(threadItem, openBotTool(threadItem))) return true;
  if (threadItem.type === "toolCall") {
    const name = getString(threadItem, "name") ?? "";
    if (isStepListTool(name) || PLAN_TOOL_NAMES.has(name.toLowerCase())) return true;
  }
  return keepsNarration(item, completed, CHANNEL_NOTE_KEEPING_TOOLS);
}

function keepsNarration(
  item: DynamicRecord,
  completed: boolean,
  tools: ReadonlySet<string> = NARRATION_KEEPING_TOOLS,
): boolean {
  const threadItem = toThreadItem(item);
  if (threadItem === null) return false;
  const tool = openBotTool(threadItem);
  if (tool !== null) return tools.has(tool);
  if (threadItem.type !== "toolCall" || getString(threadItem, "name") !== "execute") return false;
  if (!completed) return true;
  const calls = codeModeCalls(threadItem);
  return calls.length > 0 && calls.every((call) => tools.has(codeModeOpenBotTool(call) ?? ""));
}

const CHANNEL_RESULT_NAME = /(?:^|[._])channel_result$/u;
const BRIDGE_TOOL = /(?:^|[._])(?:tool_call|use_tool)$/u;
const CODE_CHANNEL_RESULT_CALL = /\bchannel_result\s*\(|["'`]openbot\.channel_result["'`]/u;

function channelNoteStep(item: DynamicRecord): "result" | "other" | null {
  const threadItem = toThreadItem(item);
  if (threadItem === null || !isToolItem(threadItem)) return null;
  if (openBotTool(threadItem) === "channel_result") return "result";
  if (threadItem.type !== "toolCall") return "other";
  const name = getString(threadItem, "name") ?? "";
  if (name === "execute") {
    const code = getString(getRecord(threadItem, "arguments"), "code");
    if (!code) return null;
    return CODE_CHANNEL_RESULT_CALL.test(code) ? "result" : "other";
  }
  if (!BRIDGE_TOOL.test(name)) return CHANNEL_RESULT_NAME.test(name) ? "result" : "other";
  const args = threadItem.arguments;
  const called = calledToolName(args) ?? getString(args, "tool_name");
  if (called === null) return null;
  return CHANNEL_RESULT_NAME.test(called) ? "result" : "other";
}

function codeModeCalls(item: ThreadItem): readonly unknown[] {
  if (item.type !== "toolCall" || getString(item, "name") !== "execute") return [];
  return getArray(getRecord(getRecord(item, "result"), "metadata"), "toolCalls");
}

function outcomeOfItem(item: ThreadItem): RoutineRunOutcome | null {
  const codeCalls = codeModeCalls(item).filter((call) => getString(call, "status") !== "error");
  return strongerOutcome([openBotTool(item), ...codeCalls.map(codeModeOpenBotTool)].map(outcomeOfTool));
}

function codeModeOpenBotTool(call: unknown): string | null {
  const tool = getString(call, "tool");
  const name = tool === "openbot.tool_call" ? calledToolName(getRecord(call, "input")) : tool;
  return name?.startsWith("openbot.") ? name.slice("openbot.".length) : null;
}

function isUserReactionCall(item: DynamicRecord): boolean {
  const threadItem = toThreadItem(item);
  return threadItem !== null && openBotTool(threadItem) === "react_to_user_message";
}

const FILE_WRITE_TOOL_KINDS: readonly unknown[] = ["edit", "delete", "move"];

function writesFiles(item: DynamicRecord): boolean {
  return item.type === "fileChange" || (item.type === "toolCall" && FILE_WRITE_TOOL_KINDS.includes(item.toolKind));
}

function commandLine(item: DynamicRecord): string {
  return getString(item, "command") ?? getString(getRecord(item, "arguments"), "command") ?? "";
}

function runsCommand(item: DynamicRecord): boolean {
  return item.type === "commandExecution" || (item.type === "toolCall" && item.toolKind === "execute");
}

function isTextAnswerItem(item: { type?: unknown; phase?: unknown; text?: unknown }): boolean {
  return item.type === "agentMessage" && item.phase !== "commentary" && hasText(item);
}

function isAnswerWithoutPhase(item: DynamicRecord): boolean {
  return item.type === "agentMessage" && !isString(item.phase);
}

function isEmptyAnswer(item: { type?: unknown; phase?: unknown; text?: unknown }): boolean {
  return item.type === "agentMessage" && item.phase !== "commentary" && !hasText(item);
}

function isReplyAnswer(message: ConversationMessage): boolean {
  return (
    message.author === "assistant" &&
    message.itemType === "final_answer" &&
    message.status === "completed" &&
    message.text.trim() !== ""
  );
}

function isCutAnswer(message: ConversationMessage): boolean {
  return (
    message.author === "assistant" &&
    message.itemType === "final_answer" &&
    message.status === "streaming" &&
    message.text.trim() !== ""
  );
}

function isCutText(message: ConversationMessage): boolean {
  return message.status === "streaming" && (isWrittenAnswer(message) || message.itemType === "commentary");
}

function hasText(item: { text?: unknown }): boolean {
  return isString(item.text) && item.text.trim() !== "";
}

function replaysStartedResult({ delivery, restartedResult, restartedTurnId }: DeliveryContext): boolean {
  return restartedResult === true && restartedTurnId !== undefined && answeredRequestId(delivery) !== null;
}

function showsResult(message: ConversationMessage): boolean {
  return (
    message.itemType !== CONVERSATION_PLAN_ITEM_TYPE &&
    message.itemType !== CONVERSATION_SUBAGENTS_ITEM_TYPE &&
    showsOutput(message)
  );
}

function showsOutput(message: ConversationMessage): boolean {
  return (
    message.author !== "user" &&
    message.delivery === undefined &&
    message.itemType !== "commentary" &&
    (message.text.trim() !== "" ||
      (message.attachments?.length ?? 0) > 0 ||
      message.imageGeneration !== undefined ||
      message.videoGeneration !== undefined ||
      message.questionPrompt !== undefined ||
      message.uiBlock !== undefined)
  );
}

function subagentStates(subagents: readonly ConversationSubagent[]): string {
  return subagents.map((subagent) => `${subagent.id}:${subagent.status}`).join("\n");
}

const ENDED_TASK_REPORT_REASON_LIMIT = 2_000;

function openBotStopOf(params: unknown, causeCode: CauseCode): OpenBotStop {
  if (isRecord(params) && params.openBotStop === "repetition") return "repetition";
  return causeCode === "turn_limit" ? "toolLoop" : "stalled";
}

function endedTaskReportNote(reason: string | null, fallback: string): string {
  return [
    "Status: blocked",
    `Result: OpenBot note, not written by this teammate: the task for this request ended, but the teammate's turn that read its result ended before the teammate answered. ${(reason ?? fallback).slice(0, ENDED_TASK_REPORT_REASON_LIMIT)}`,
    "Evidence: none",
    "Unblock: The teammate's chat has the task result. Send the request again if you still need the answer.",
  ].join("\n");
}

function startedTaskReports(params: unknown): Map<string, string[]> {
  const reports = new Map<string, string[]>();
  const listed = isRecord(params) && Array.isArray(params.taskReports) ? params.taskReports : [];
  for (const entry of listed) {
    const origin = getString(entry, "origin");
    const text = getString(entry, "text");
    if (origin !== null && text !== null) reports.set(origin, [...(reports.get(origin) ?? []), text]);
  }
  return reports;
}
