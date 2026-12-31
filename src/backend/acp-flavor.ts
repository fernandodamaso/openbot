import { createHash } from "node:crypto";
import {
  type LoadSessionResponse,
  type NewSessionRequest,
  type PromptResponse,
  RequestError,
  type RequestPermissionRequest,
  type SessionNotification,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import { agentProviderName, customAgentCommandName } from "@openbot/contracts/agent-providers";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { type CauseCode, classifyFailure } from "@openbot/telemetry";
import type { Effect } from "effect";
import { NETWORK_FAILURE_TEXT } from "./acp-sign-in";
import type { GeneratedMediaKind } from "./agent/image-generation";
import { PLAN_APPROVE, PLAN_STOP, PLAN_UNANSWERED, planApprovalQuestion } from "./agent/plan-approval";
import type { PlanUpdateStep } from "./agent/plan-updates";
import { GOOGLE_TIMED_QUOTA, isSpentBalanceDiagnostic, isUsageLimitDiagnostic } from "./agent/provider-diagnostics";
import { reportsMissingKimiGitBash } from "./agent-client";
import { copilotReadPaths } from "./copilot-path-request";
import {
  type AcpSessionWork,
  COPILOT_CANCELLED_REPLY,
  COPILOT_CLIENT_META,
  copilotSessionEvent,
  copilotSessionWork,
  copilotUpdateAgentId,
} from "./copilot-session-events";
import { enableCursorMcpServers, trustCursorFolder } from "./cursor-mcp-disabled";
import { grokMediaItem, grokMediaKind, grokMediaToolKind } from "./grok-media";
import {
  HERMES_FAILURE_SUMMARY,
  hermesFailureMessage,
  hermesFailureReport,
  hermesReplyFailure,
} from "./hermes-turn-failure";
import { type InventedPromptMatch, matchAntigravityPrompt } from "./invented-prompt";
import { devinMcpServerName, grokMcpServerName } from "./mcp-provider-shapes";
import { isRecord, type ThreadItem } from "./protocol";
import { type AcpOwnWork, VIBE_OWN_WORK } from "./vibe-background-work";

interface AcpRetryAttempts {
  readonly attempt: number;
  readonly maxAttempts: number;
}

export interface AcpRetryNotice {
  readonly sessionId: string;
  readonly attempts: AcpRetryAttempts | null;
  readonly cause: AcpAgentRetryCause;
}

export type AcpAgentRetryCause = "unreachable" | "serverError" | "emptyAnswer";

export interface AcpCompactionNotice {
  readonly sessionId: string;
  readonly status: "running" | "completed" | "failed";
}

export type AcpRetryCause = "unreachable" | "outOfMemory" | "serverError" | "rateLimited";

export type AcpConnectionFailure = "notFound" | "refused" | "certificate" | "unknown";

export interface AcpRetryUpdate {
  readonly attempt: number;
  readonly cause: AcpRetryCause;
  readonly connection?: AcpConnectionFailure;
  readonly rateLimitFailure?: string;
  readonly nextRetryAt?: number;
  readonly retryAfterMs?: number;
}

export interface AcpReplyEvent {
  readonly sessionId: string;
  readonly reply: string;
  readonly failure: string | null;
  readonly planUsedUp: boolean;
  readonly declined?: true;
}

export interface AcpCustomEndpoint {
  readonly name: string;
  readonly host?: string;
  readonly hasCredentials: boolean;
  readonly stallMs?: number;
  readonly contextWindow?: number;
  readonly hosted?: boolean;
  readonly answers?: Effect.Effect<boolean>;
}

export interface AcpProviderRefusal {
  readonly type: "provider.auth" | "provider.invalid-request";
  readonly status: number | null;
  readonly reason: string | null;
  readonly body: string | null;
}

export interface AcpContextUse {
  readonly used: number;
  readonly size: number;
}

export type AcpSessionMcpState = "loaded" | "empty" | "failed" | "pending";

interface AcpSessionMcpList {
  readonly method: string;
  announcedReady(method: string, params: DynamicRecord): { sessionId: string; name: string } | null;
  state(answer: DynamicRecord, name: string): AcpSessionMcpState;
}

export interface AcpMcpServerFailure {
  readonly sessionId: string;
  readonly name: string;
  readonly reason: string;
}

interface AcpTaskTurns {
  readonly startsTask: (toolCallId: string, input: unknown) => boolean;
  readonly toolCallKey: (toolCallId: string) => string;
}

export interface AcpChatProcess {
  readonly pid: number | null;
  readonly shared: boolean;
}

export interface AcpFlavor {
  mediaTools?: {
    kind(update: {
      _meta?: unknown;
      title?: string | null;
      rawInput?: unknown;
      rawOutput?: unknown;
    }): GeneratedMediaKind | null;
    item(kind: GeneratedMediaKind, call: ThreadItem, content: unknown): ThreadItem;
    permitted(request: { _meta?: unknown; title?: string | null }): GeneratedMediaKind | null;
  };
  sessionNotFound?(error: RequestError, sessionId: string): boolean | null;
  authRequiredSignsOut?: boolean;
  sessionSignInRefusal?(argv: readonly string[], pid: number, since: number): "ended" | "unreachable" | null;
  turnFailure?(
    error: unknown,
    detail: string,
    redact: (text: string) => string,
    log: (text: string) => void,
    model: string | null,
    endpoint: AcpCustomEndpoint | null,
    savedKey: boolean,
    providerKeyStored: (provider: string) => boolean,
    label: string,
    refusal: () => AcpProviderRefusal | null,
    savedKeyShadowed: () => boolean,
    answer: string,
    contextUse: () => AcpContextUse | null,
    offersLowerEffort: boolean,
  ): string;
  shownFailure?: (error: unknown, message: string, redact: (text: string) => string) => string | null;
  failureCause?(error: unknown, answer: string, endpoint: AcpCustomEndpoint | null): CauseCode | null;
  planLimit?(error: unknown): boolean;
  planLimitResetsAt?(error: unknown): number | null;
  limitRetryAfter?(error: unknown): { retryAfterMs?: number };
  continuesAfterWork?(error: unknown): boolean;
  refusedRequest?(error: unknown, message: string, detail: string): boolean;
  keepsFailureCause?(error: RequestError, textCause: CauseCode): boolean;
  failureReport?: RegExp;
  failureFromReply?(
    answer: string,
    response: PromptResponse,
    redact: (text: string) => string,
  ): { causeCode: CauseCode; message: string } | null;
  emptyAnswerFailure?(
    turn: { reasoned: boolean; answered: boolean; showedPlanOrCompaction: boolean },
    label: string,
  ): string | null;
  emptyAnswerError?: RegExp;
  emptyReasonedReply?: RegExp;
  textToolCallFailure?(answer: string, ranTool: boolean): string | null;
  withoutLeftoverToolTags?(answer: string): string;
  withoutToolCallEnding?(answer: string): string;
  answerToolCall?: { mayStart(prefix: string): boolean; whole(answer: string): boolean };
  restoreFailure?(
    error: unknown,
    method: "load" | "resume",
  ): "wait-for-start" | "list-sessions" | "confirm-missing" | null;
  restoreRefusalReplaces?: true;
  stillStarting?(error: unknown): boolean;
  retryableSessionSetupFailure?(error: RequestError, detail: string): string | null;
  lostTurns?: { refusal: RegExp; unsent: RegExp; discard(sessionId: string): readonly string[] };
  refusesUntilRestart?(error: unknown): boolean;
  lostServerUntilRestart?(error: unknown): boolean;
  notReadyAtStart?(error: unknown): boolean;
  serverLost?(error: unknown): boolean;
  sessionBusy?(error: unknown): boolean;
  sessionStillActive?(error: unknown): boolean;
  sessionEnded?(error: unknown): boolean;
  configConflict?(error: unknown): boolean;
  staleSession?(error: unknown, sessionId: string): boolean;
  keepModelsOnRefreshFailure?: true;
  unloadableOnBareRestoreError?: true;
  partialModelsAtStart?: true;
  noModelsAfterRetry?(argv: readonly string[], process: { pid: number | null; startedAt: number }): string;
  accountWithoutModels?(reason: string): boolean;
  accountRefused?(reason: string): boolean;
  unreachableWithoutModels?(reason: string): boolean;
  processWideModel?: true;
  setsConfigOnlyOnChange?: true;
  modelSetUnsaved?(error: RequestError): boolean;
  modelNotOffered?(error: RequestError): boolean;
  unlistedModelReloadsListSince?: string;
  loadingRefusalMs?: number;
  listedModelRefused?(error: RequestError): boolean;
  modelRefusalMayEnd?(error: RequestError): boolean;
  confirmsUnlistedModel?(model: string): boolean;
  modelConfigId?: string;
  configSetUnsaved?(error: RequestError): boolean;
  closeKeepsSession?: true;
  probeCloseDelayMs?: number;
  sessionFiles?(argv: readonly string[], sessionId: string): readonly string[];
  sessionLastStep?(argv: readonly string[], sessionId: string): string | null | undefined;
  sessionDeleteCommand?: {
    argv(agentArgv: readonly string[], sessionId: string): readonly string[] | null;
    busy: RegExp;
    missing: RegExp;
  };
  subagentUsage?(argv: readonly string[], sessionId: string): readonly DynamicRecord[];
  effortCategories?: readonly string[];
  promptMediaBase64Bytes?: number;
  refusesDamagedPictures?: true;
  modelHearsAudio?(modelId: string): boolean;
  sessionProcesses?: true;
  detachedHelper?: (args: readonly string[]) => boolean;
  continuesCutSessionProcess?: true;
  modelsLoadWithSession?: true;
  listFixedAtStart?: true;
  sessionProcessesBefore?: string;
  estimatedContext?: { readonly agentBefore: string; readonly windowTokens: number };
  computerUseSessionProcesses?: true;
  sdkHarness?: {
    failedSession(stderrLine: string): string | undefined;
    answerIsFailure: RegExp;
    retryNotice?(text: string): number | null;
    emptyOutputFailure?: RegExp;
    textToolCall?: { starts: readonly string[]; whole: RegExp };
    turnFailure(text: string): string;
    fallbackCause?(text: string, reachedModel: boolean): CauseCode | null;
    accountLink?(text: string, argv: readonly string[], sessionId: string): string | null;
    accountVerification?: RegExp;
    accountDisabled?: RegExp;
    quota(text: string): string | null;
    mcpLoadFailure(text: string): { name: string; reason: string } | null;
    refusedMcpTools?(
      text: string,
      argv: readonly string[],
      sessionId: string,
      chatProcess: AcpChatProcess | null,
    ): string[];
    loggedFailure?(
      text: string,
      argv: readonly string[],
      sessionId: string,
      chatProcess: AcpChatProcess | null,
    ): string | null;
    silentFailure?(
      argv: readonly string[],
      sessionId: string,
      since: number,
      chatProcess: AcpChatProcess | null,
    ): string | null;
    sessionLost?: RegExp;
  };
  cancelLocallyThenResume?: true;
  restartsWhenStopStaysBusy?: true;
  steerByPromptSince?: string;
  steerByPromptCapability?: string;
  interruptToolsOnStop?: true;
  streamAnswerBeforePromptReturns?: true;
  usageUpdatePerResponse?: true;
  backgroundCallsStayOpen?: true;
  subagentToolCallId?: RegExp;
  commandBackgroundWaitMs?(argv: readonly string[], input: unknown): number | null;
  thoughtsInsideAnswer?: true;
  thoughtPartIds?: RegExp;
  leadingTaggedThoughts?: true;
  resumesAnswerAfterThought?: { report: RegExp };
  promptOpenForBackgroundTasks?: true;
  silentTurnLimitMs?: number;
  unsentBackgroundTurns?: true;
  steeringTellsRunningTurn?: true;
  modelResponseId?(notification: SessionNotification): string | null;
  modelResponseEnd?(method: string, params: DynamicRecord): string | null;
  backgroundJobTurns?: true;
  backgroundTurnsSentSince?: { tasks: string; jobs: string };
  unsentTaskTurns?: AcpTaskTurns;
  wakesAfterPromptEnds?: true;
  holdsTurnWhileAsking?: true;
  restartNoticeOnReload?: true;
  selfWakeTools?: RegExp;
  promptOutlastsSelfWakesSince?: string;
  ownWork?: AcpOwnWork;
  messagePerId?: true;
  resendsAnswer?: true;
  childSessionUpdates?: true;
  toolPlan?: (
    name: string,
    update: Extract<SessionUpdate, { sessionUpdate: "tool_call" | "tool_call_update" }>,
    input: unknown,
  ) => PlanUpdateStep[] | null;
  retryNotice?: (method: string, params: DynamicRecord) => AcpRetryNotice | null;
  compactionNotice?: (method: string, params: DynamicRecord) => AcpCompactionNotice | null;
  clientMeta?: DynamicRecord;
  replyEvent?: (method: string, params: DynamicRecord) => AcpReplyEvent | null;
  sessionWork?: (method: string, params: DynamicRecord) => AcpSessionWork | null;
  updateAgentId?: (update: unknown) => string | null;
  retryUpdate?: (update: SessionUpdate, redact: (text: string) => string) => AcpRetryUpdate | null;
  modelRetryUpdate?: (update: SessionUpdate) => boolean;
  modelStallFactor?: (modelId: string | null) => number;
  attemptRetry?: (update: SessionUpdate) => boolean;
  finishedCompaction?: (update: SessionUpdate) => string | null;
  compactionNoOp?: (update: SessionUpdate) => boolean;
  turnStallMs?: number;
  stallMovesToBackup?: true;
  openToolStallMs?: number;
  runsCommand?: (step: ThreadItem) => boolean;
  awaitedCommandStallMs?: number;
  startsSubagent?: (update: SessionUpdate) => boolean;
  subagentTools?: readonly string[];
  mcpServersPerDirectory?: true;
  mcpServersLoadWithSession?: true;
  opensWithoutRefusedMcp?: true;
  mcpConnectLimitMs?: number;
  mcpConnectsOneByOnePerUrl?: { acrossFoldersBefore: string };
  mcpListedBeforeOpenReply?: true;
  openWaitEnded?(error: unknown): boolean;
  refusedStart?: { refused(error: unknown, answer: string): boolean; loadedServers(notice: string): string[] | null };
  mcpListLimit?: { ms: number; since: string; confirmsSince: string };
  openBotToolsUnreached?(provider: string): string;
  relayStdioMcpServers?: true | "unconfined" | "unconfined-working-directory";
  retriesRefusedRequestsTyped?: true;
  mcpServerFailure?(method: string, params: DynamicRecord): AcpMcpServerFailure | null;
  mcpStartupRefusal?(text: string, names: readonly string[]): string | null;
  mcpStartupWait?: { ms: number; ready(method: string, params: DynamicRecord): string | null };
  sessionMcpList?: AcpSessionMcpList;
  mcpServerName?(name: string): string;
  ownMcpServerNames?(cwd: string, argv: readonly string[]): readonly string[];
  mcpServerLimit?: number;
  mcpToolCheck?: "kimi" | "kimi-cli";
  toolLoopRefusal?: { refused(error: unknown): boolean; sentBefore: string };
  sessionEffortGone?(error: unknown): boolean;
  enableMcpServers?(cwd: string, names: readonly string[]): void;
  trustFolder?(cwd: string, env: NodeJS.ProcessEnv): void;
  mcpToolCallLimitMs?: number;
  ignoresMcpProgress?: true;
  mcpResultsAsText?: true;
  cancelsMcpForms?: true;
  mcpToolsFixedAtStart?: true;
  catalogAsMcpTools?: true;
  toolCallRunsHiddenMcpTools?: true;
  quietAnswerMarker?: true;
  trailingAnswerMarkers?: readonly string[];
  inventedPrompt?(text: string, endedAfter?: string): InventedPromptMatch;
  openCodeExecute?: true;
  contextCompaction?: "handoff" | "events";
  compactsItself?: true;
  usageOnlyAtTurnEnd?: true;
  reopenKeepsPrompts?: true;
  keepsFailedPrompts?: true;
  noiseChunk?: RegExp;
  signInLostChunk?: RegExp;
  signInUnusable?(error: RequestError): string | null;
  startUnreachable?(error: RequestError): string | null;
  setupRequired?(error: RequestError): string | null;
  planUsedUpChunk?: RegExp;
  paymentNeededChunk?: RegExp;
  connectionLostChunk?: RegExp;
  emptyReplyChunk?: RegExp;
  stallCancelNotice?: RegExp;
  replyReasoningBlock?: RegExp;
  modelLimitChunk?: RegExp;
  providerFailedChunk?: RegExp;
  approvedEditSweep?: RegExp;
  mcpCallInputNamesServer?: true;
  bridgeToolsWithoutCard?: true;
  toolNameInTitle?: true;
  serverToolTitle?: true;
  webRequest?(toolCall: RequestPermissionRequest["toolCall"]): boolean;
  commandWithoutResult?: string;
  untrustedReadPaths?(toolCall: RequestPermissionRequest["toolCall"], cwd: string, command: string | null): string[];
  sessionMeta?: NewSessionRequest["_meta"];
  openedSessionNotice?: { method: string; params: DynamicRecord };
  workspaceAsAdditionalDirectory?: true;
  loadInsteadOfResume?: { missing(response: LoadSessionResponse): boolean };
  promptUsage?(response: PromptResponse): DynamicRecord | null;
  promptRun?(response: PromptResponse): string | undefined;
  userQuestions?: AcpUserRequest;
  planApproval?: AcpUserRequest;
  mcpElicitationMethod?: string;
  elicitationQuestionInTitle?: true;
}

interface AcpUserRequest {
  method: string;
  questions?(params: DynamicRecord): DynamicRecord[];
  reply(
    questions: readonly { id: string; question: string }[],
    answers: Readonly<Record<string, readonly string[]>>,
  ): DynamicRecord;
}

export const PARTIAL_LIST_RECHECK_MS = 5_000;

export const ACP_WORK_HOLD_MAX_MS = 4 * 60 * 60_000;

const logger = createOpenBotLogger("acp-client");

const COPILOT_PLAN_USED_UP =
  /^\s*(?:Add a payment method to continue\.?|Error: You have exceeded your monthly quota\b[^\n]*)\s*$/u;
const COPILOT_PLAN_USED_UP_TEXT = /\bAdd a payment method to continue\b|\bexceeded your monthly quota\b/u;
const COPILOT_ACCOUNT_REFUSED =
  /\bnot authorized to use this Copilot feature\b|\brequires an enterprise or organization policy to be enabled\b/u;

export const CLINE_ACP_FLAVOR: AcpFlavor = {
  subagentTools: ["spawn_agent"],
  sessionNotFound: (error, sessionId) =>
    error.code === -32603 ? isRecord(error.data) && error.data.details === `session not found: ${sessionId}` : null,
};

const COPILOT_LOST_SESSION =
  /\bsession event delivery failed: session not found\b|\bsession lock unavailable during is_session_generation_current\b/u;
const COPILOT_SESSION_EVENTS = {
  clientMeta: COPILOT_CLIENT_META,
  replyEvent: copilotReplyEvent,
  sessionWork: copilotSessionWork,
  updateAgentId: copilotUpdateAgentId,
  noiseChunk: new RegExp(`^${COPILOT_CANCELLED_REPLY}$`, "u"),
  refusesUntilRestart: (error) =>
    error instanceof RequestError && error.code === -32603 && COPILOT_LOST_SESSION.test(errorText(error)),
} satisfies Partial<AcpFlavor>;

const SILENT_REASONING_STALL_MS = 15 * 60_000;

export const COPILOT_ACP_FLAVOR: AcpFlavor = {
  turnStallMs: SILENT_REASONING_STALL_MS,
  relayStdioMcpServers: true,
  turnFailure: copilotTurnFailure,
  planUsedUpChunk: COPILOT_PLAN_USED_UP,
  failureCause: (error) => (COPILOT_PLAN_USED_UP_TEXT.test(errorText(error)) ? "usage_limit" : null),
  signInUnusable: (error) =>
    COPILOT_ACCOUNT_REFUSED.test(errorText(error)) ? sourceText("error.provider.copilotAccountRefused") : null,
  startUnreachable: (error) =>
    (isRecord(error.data) && error.data.category === "connection") || NETWORK_FAILURE_TEXT.test(error.message)
      ? sourceText("error.provider.serviceUnreachableTryAgain", { provider: agentProviderName("copilot") })
      : null,
  compactsItself: true,
  openToolStallMs: 30 * 60_000,
  ...COPILOT_SESSION_EVENTS,
  untrustedReadPaths: copilotReadPaths,
};

function copilotReplyEvent(method: string, params: DynamicRecord): AcpReplyEvent | null {
  const event = copilotSessionEvent(method, params);
  if (!event || event.agentId !== null) return null;
  const { sessionId, type, data } = event;
  if (typeof data.message !== "string") return null;
  if (type === "session.error")
    return {
      sessionId,
      reply: `Error: ${data.message}`,
      failure: data.message,
      planUsedUp: data.errorType === "quota",
    };
  if (type === "session.info" && data.infoType === "model_retry")
    return { sessionId, reply: `Info: ${data.message}`, failure: null, planUsedUp: false };
  if (type === "session.info" && data.infoType === "cancellation")
    return { sessionId, reply: COPILOT_CANCELLED_REPLY, failure: null, planUsedUp: false, declined: true };
  return null;
}

function copilotTurnFailure(_error: unknown, detail: string): string {
  if (COPILOT_PLAN_USED_UP_TEXT.test(detail))
    return sourceText("error.provider.acpPlanUsedUp", { provider: agentProviderName("copilot") });
  if (/\bmissing_finish_reason\b/u.test(detail)) return sourceText("error.provider.copilotAnswerIncomplete");
  return /"thinking\.type\.enabled" is not supported for this model/u.test(detail)
    ? sourceText("error.provider.copilotThinkingRejected")
    : detail;
}

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const data = isRecord(error) && "data" in error ? JSON.stringify(error.data) : undefined;
  return data ? `${error.message} ${data}` : error.message;
}

function noAnswerUnlessPlanOrCompaction(
  { showedPlanOrCompaction }: { showedPlanOrCompaction: boolean },
  label: string,
): string | null {
  return showedPlanOrCompaction ? null : sourceText("error.provider.acpNoAnswer", { provider: label });
}

function grokMcpServerFailure(method: string, params: DynamicRecord): AcpMcpServerFailure | null {
  if (method !== "x.ai/mcp/server_status" || params.status !== "unavailable" || params.reason !== "handshake_failed")
    return null;
  if (typeof params.sessionId !== "string" || typeof params.name !== "string") return null;
  const reason = typeof params.detail === "string" && params.detail.trim() ? params.detail.trim() : params.reason;
  return { sessionId: params.sessionId, name: params.name, reason };
}

function grokMcpServerReady(method: string, params: DynamicRecord): { sessionId: string; name: string } | null {
  if (method !== "x.ai/mcp/server_status" || params.status !== "ready" || params.reason !== "initialized") return null;
  if (typeof params.sessionId !== "string" || typeof params.name !== "string") return null;
  return { sessionId: params.sessionId, name: params.name };
}

function grokSessionMcpState(answer: DynamicRecord, name: string): AcpSessionMcpState {
  const { servers } = isRecord(answer.result) ? answer.result : answer;
  const server = Array.isArray(servers) ? servers.find((row) => isRecord(row) && row.name === name) : undefined;
  const session = isRecord(server) && isRecord(server.session) ? server.session : null;
  if (session?.enabled !== true) return "pending";
  if (session.status === "unavailable") return "failed";
  if (session.status !== "ready") return "pending";
  return Array.isArray(session.tools) && session.tools.length > 0 ? "loaded" : "empty";
}

const GROK_MCP_STARTUP_WAIT_MS = 10_000;

function grokMcpStartedSession(method: string, params: DynamicRecord): string | null {
  return method === "x.ai/mcp_initialized" && typeof params.sessionId === "string" ? params.sessionId : null;
}

function grokModelResponseId({ _meta }: SessionNotification): string | null {
  return isRecord(_meta) && typeof _meta.streamStartMs === "number" ? String(_meta.streamStartMs) : null;
}

function grokModelResponseEnd(method: string, params: DynamicRecord): string | null {
  if (method.replace(/^_/u, "") !== "x.ai/session_notification") return null;
  const { sessionId, update } = params;
  if (!isRecord(update) || update.sessionUpdate !== "response_completed") return null;
  return typeof sessionId === "string" ? sessionId : null;
}

const GROK_ASKS_OPENBOT = {
  method: "_x.ai/yolo_mode_changed",
  params: { yolo_mode: false, auto_mode: false },
};

export const GROK_ACP_FLAVOR: AcpFlavor = {
  openedSessionNotice: GROK_ASKS_OPENBOT,
  reopenKeepsPrompts: true,
  streamAnswerBeforePromptReturns: true,
  modelResponseId: grokModelResponseId,
  modelResponseEnd: grokModelResponseEnd,
  mediaTools: { kind: grokMediaKind, item: grokMediaItem, permitted: grokMediaToolKind },
  promptUsage: (response) => (isRecord(response._meta) && isRecord(response._meta.usage) ? response._meta.usage : null),
  emptyAnswerError: /\bempty response from model\b/u,
  emptyAnswerFailure: noAnswerUnlessPlanOrCompaction,
  mcpServerFailure: grokMcpServerFailure,
  mcpStartupWait: { ms: GROK_MCP_STARTUP_WAIT_MS, ready: grokMcpStartedSession },
  sessionMcpList: { method: "_x.ai/mcp/list", announcedReady: grokMcpServerReady, state: grokSessionMcpState },
  mcpServerName: grokMcpServerName,
  relayStdioMcpServers: "unconfined",
  restoreFailure: (error) =>
    error instanceof RequestError && error.code === -32603 && isRecord(error.data) && error.data.code === "FS_NOT_FOUND"
      ? "confirm-missing"
      : null,
  sessionNotFound: (error, sessionId) => (error.code === -32602 ? grokSessionNotLoaded(error, sessionId) : null),
  staleSession: grokSessionNotLoaded,
  userQuestions: {
    method: "x.ai/ask_user_question",
    reply: (questions, answers) => {
      const given = questions.flatMap((question): [string, string | readonly string[]][] => {
        const [first, ...more] = answers[question.id] ?? [];
        if (first === undefined) return [];
        return [[question.question, more.length > 0 ? [first, ...more] : first]];
      });
      return given.length > 0
        ? { outcome: "accepted", answers: Object.fromEntries(given), annotations: {} }
        : { outcome: "cancelled" };
    },
  },
  mcpElicitationMethod: "x.ai/mcp/elicit",
  planApproval: {
    method: "x.ai/exit_plan_mode",
    questions: (params) => [planApprovalQuestion(params.planContent)],
    reply: (questions, answers) => grokPlanReply(answers[questions[0]?.id ?? ""]?.[0]?.trim()),
  },
  retryNotice: grokRetryNotice,
  compactionNotice: grokCompactionNotice,
  holdsTurnWhileAsking: true,
  turnStallMs: 12 * 60_000,
  openToolStallMs: 30 * 60_000,
  turnFailure: grokTurnFailure,
  failureCause: (error) => (grokModelRefusal(error) ? "content_blocked" : null),
  planLimit: isGrokUsageLimit,
  refusedRequest: isGrokRefusedRequest,
};

const GROK_KEY_REFUSAL = /\bAPI[ _-]?key\b/iu;

function isGrokRefusedRequest(error: unknown, message: string, detail: string): boolean {
  return (
    error instanceof RequestError &&
    isRecord(error.data) &&
    error.data.http_status === 400 &&
    message === detail &&
    classifyFailure(detail) === "invalid_request" &&
    !GROK_KEY_REFUSAL.test(detail) &&
    !isGrokUsageLimit(error) &&
    !isSpentBalanceDiagnostic(detail)
  );
}

function isGrokUsageLimit(error: unknown): boolean {
  const text = errorText(error);
  return isUsageLimitDiagnostic(text) && !isSpentBalanceDiagnostic(text);
}

function grokSessionNotLoaded(error: unknown, sessionId: string): boolean {
  return (
    error instanceof RequestError &&
    error.code === -32602 &&
    typeof error.data === "string" &&
    error.data.startsWith(`unknown session id: session ${sessionId} is not loaded in this process;`)
  );
}

function grokPlanReply(answer: string | undefined): DynamicRecord {
  if (!answer) return { outcome: "abandoned", feedback: PLAN_UNANSWERED };
  if (answer === PLAN_APPROVE) return { outcome: "approved" };
  if (answer === PLAN_STOP) return { outcome: "abandoned" };
  return { outcome: "request_changes", feedback: answer };
}

const GROK_MODEL_REFUSAL =
  /\bstatus 403\b[^:\n]*:\s*permission-denied:\s*((?:I['’]m sorry|I (?:can(?:no|['’])t|won['’]t) (?:help|assist))[^\n]*)/iu;

function grokModelRefusal(error: unknown): string | null {
  if (!(error instanceof RequestError)) return null;
  const dataMessage = isRecord(error.data) && typeof error.data.message === "string" ? error.data.message : "";
  for (const text of [error.message, dataMessage]) {
    const refusal = GROK_MODEL_REFUSAL.exec(text)?.[1]?.trim();
    if (refusal) return refusal;
  }
  return null;
}

function grokTurnFailure(error: unknown, detail: string, redact: (text: string) => string): string {
  if (!(error instanceof RequestError)) return detail;
  const refusal = grokModelRefusal(error);
  if (refusal) return sourceText("error.provider.grokRefused", { detail: shownFailureDetail(redact(refusal)) });
  const cause = classifyFailure(detail);
  if (cause === "network") return sourceText("error.provider.grokConnectionFailed");
  if (cause === "provider_unavailable" || cause === "timeout")
    return sourceText("error.provider.modelServiceFailure", { provider: agentProviderName("grok") });
  return detail;
}

const GROK_RETRY_TYPES: ReadonlyMap<string, AcpAgentRetryCause> = new Map([
  ["api", "serverError"],
  ["idle_timeout", "serverError"],
  ["empty_response", "emptyAnswer"],
  ["http", "unreachable"],
]);

function grokRetryNotice(method: string, params: DynamicRecord): AcpRetryNotice | null {
  if (method.replace(/^_/u, "") !== "x.ai/session_notification") return null;
  const { sessionId, update } = params;
  if (!isRecord(update) || update.sessionUpdate !== "retry_state" || update.type !== "retrying") return null;
  const cause = typeof update.error_type === "string" ? GROK_RETRY_TYPES.get(update.error_type) : undefined;
  const { attempt, max_retries: maxAttempts } = update;
  if (cause === undefined || typeof sessionId !== "string") return null;
  if (typeof attempt !== "number" || typeof maxAttempts !== "number") return null;
  return { sessionId, attempts: { attempt, maxAttempts }, cause };
}

const GROK_COMPACTION_STATUS: ReadonlyMap<string, AcpCompactionNotice["status"]> = new Map([
  ["auto_compact_started", "running"],
  ["auto_compact_completed", "completed"],
  ["auto_compact_failed", "failed"],
  ["auto_compact_cancelled", "failed"],
]);

function grokCompactionNotice(method: string, params: DynamicRecord): AcpCompactionNotice | null {
  if (method.replace(/^_/u, "") !== "x.ai/session_notification") return null;
  const { sessionId, update } = params;
  if (typeof sessionId !== "string" || !isRecord(update) || typeof update.sessionUpdate !== "string") return null;
  const status = GROK_COMPACTION_STATUS.get(update.sessionUpdate);
  return status ? { sessionId, status } : null;
}

const HERMES_LOST_TURNS: NonNullable<AcpFlavor["lostTurns"]> = {
  refusal: /\bunknown_execution\b/u,
  unsent: /\(nothing was submitted\)/u,
  discard: (sessionId) => ["sessions", "discard", sessionId, "--yes"],
};

const HERMES_PROFILE_FLAG = /^(?:-p|--profile|--profile=.*)$/u;

function hermesProfileArgs(agentArgv: readonly string[]): readonly string[] {
  const index = agentArgv.findIndex((argument) => HERMES_PROFILE_FLAG.test(argument));
  if (index < 0) return [];
  return agentArgv.slice(index, index + (agentArgv[index]?.includes("=") ? 1 : 2));
}

const HERMES_SESSION_DELETE: NonNullable<AcpFlavor["sessionDeleteCommand"]> = {
  argv: (agentArgv, sessionId) =>
    agentArgv.includes("acp") ? [...hermesProfileArgs(agentArgv), "sessions", "delete", sessionId, "--yes"] : null,
  busy: /active turn lease|queued or running turn/u,
  missing: /^No session /mu,
};

function hermesTurnFailure(
  error: unknown,
  detail: string,
  redact: (text: string) => string,
  answer: string,
  label: string,
): string {
  if (hermesAdmittedTurnFailed(error)) {
    const report = hermesFailureReport(error.data, answer);
    return hermesFailureMessage(report.cause, report.detail ? shownFailureDetail(redact(report.detail)) : null);
  }
  if (hermesGatewayLost(error)) return sourceText("error.provider.hermesConnectionLost");
  if (error instanceof RequestError && hermesModelUnresolved(error))
    return sourceText("error.provider.hermesModelSwitchFailed");
  if (hermesRefusal(error)) return sourceText("error.provider.hermesRefused");
  if (hermesGatewayNotReady(error)) return sourceText("error.provider.acpNotReadyBeforeStart", { provider: label });
  return hermesOutcomeUnknown(error) ? sourceText("error.provider.hermesConnectionLost") : detail;
}

const hermesFlavorTurnFailure: NonNullable<AcpFlavor["turnFailure"]> = (
  error,
  detail,
  redact,
  _log,
  _model,
  _endpoint,
  _savedKey,
  _providerKeyStored,
  label,
  _refusal,
  _savedKeyShadowed,
  answer,
) => hermesTurnFailure(error, detail, redact, answer, label);

function hermesGatewayLost(error: unknown): boolean {
  const detail = hermesInternalDetail(error);
  return detail !== null && /^Gateway disconnected\b/u.test(detail);
}

function hermesOpenWaitEnded(error: unknown): boolean {
  return error instanceof RequestError && error.code === -32603 && isRecord(error.data) && error.data.details === "";
}

const HERMES_GATEWAY_NOT_READY = /^Gateway (?:starting:|draining:|disconnected before the request was sent\b)/u;

const HERMES_TIMED_OUT = /^timed out\b/iu;

function hermesInternalDetail(error: unknown): string | null {
  if (!(error instanceof RequestError) || error.code !== -32603) return null;
  if (error.data == null) return error.message === "Internal error" ? "" : null;
  return isRecord(error.data) && typeof error.data.details === "string" ? error.data.details.trim() : null;
}

function hermesGatewayNotReady(error: unknown): boolean {
  const detail = hermesInternalDetail(error);
  return detail !== null && HERMES_GATEWAY_NOT_READY.test(detail);
}

function hermesOutcomeUnknown(error: unknown): boolean {
  const detail = hermesInternalDetail(error);
  return detail === "" || (detail !== null && HERMES_TIMED_OUT.test(detail));
}

function hermesNotReadyAtStart(error: unknown): boolean {
  return hermesGatewayNotReady(error) || hermesOutcomeUnknown(error);
}

function hermesStartFailure(error: RequestError): string | null {
  const reason = /^Gateway inaccessible: (\w+)/iu.exec(hermesInternalDetail(error) ?? "")?.[1];
  if (!reason) return null;
  return reason === "service_disabled" && process.platform === "win32"
    ? sourceText("error.provider.hermesBackgroundTaskOff")
    : sourceText("error.provider.hermesBackgroundServiceUnavailable");
}

function hermesRefusal(error: unknown): boolean {
  return hermesInternalDetail(error) === "invalid_params";
}

function kimiStaleSession(error: unknown): boolean {
  return (
    error instanceof RequestError &&
    error.code === -32600 &&
    isRecord(error.data) &&
    error.data.code === "session.stale"
  );
}

function hermesSessionBusy(error: unknown): boolean {
  return hermesInternalDetail(error) === "session_busy";
}

function hermesRevisionConflict(error: unknown): boolean {
  return hermesInternalDetail(error) === "revision_conflict";
}

const hermesReportedFailure: NonNullable<AcpFlavor["failureFromReply"]> = (answer, response, redact) => {
  if (response.usage) return null;
  const report = hermesReplyFailure(answer);
  if (!report) return null;
  return {
    causeCode: report.cause,
    message: hermesFailureMessage(report.cause, shownFailureDetail(redact(report.detail))),
  };
};

function hermesAdmittedTurnFailed(error: unknown): error is { data: DynamicRecord } {
  return isRecord(error) && isRecord(error.data) && error.data.details === "admitted_turn_failed";
}

const HERMES_REFUSED_START_NOTICE = /^\s*⚠[^\n]*\n?[^\n]*\/retry\b[^\n]*\/new\b[^\n]*(?:\n\n[^\n]+)?\s*$/u;

const HERMES_LOADED_SERVERS = /^Editor MCP tools changed \(servers: ([^)\n]*)\)/u;

function hermesFailedWithoutReason(error: unknown, answer: string): boolean {
  if (!hermesAdmittedTurnFailed(error) || typeof error.data.failure_reason === "string") return false;
  const { cause, detail } = hermesFailureReport(error.data, answer);
  return cause === null && detail === null;
}

const HERMES_REFUSED_START: NonNullable<AcpFlavor["refusedStart"]> = {
  refused: (error, answer) =>
    hermesFailedWithoutReason(error, answer) && (answer.trim() === "" || HERMES_REFUSED_START_NOTICE.test(answer)),
  loadedServers: (notice) => HERMES_LOADED_SERVERS.exec(notice)?.[1]?.split(", ") ?? null,
};

function hermesFailureCause(error: unknown, answer: string): CauseCode | null {
  if (error instanceof RequestError && hermesModelUnresolved(error)) return "not_found";
  if (hermesGatewayLost(error)) return "network";
  if (hermesRefusal(error)) return "invalid_request";
  if (hermesSessionBusy(error) || hermesRevisionConflict(error)) return "conflict";
  return hermesAdmittedTurnFailed(error) ? hermesFailureReport(error.data, answer).cause : null;
}

function hermesModelUnresolved(error: RequestError): boolean {
  return error.code === -32603 && isRecord(error.data) && error.data.details === "model_resolution_failed";
}

const HERMES_ACCOUNT_CHECKED_MODEL = /^openai(?:-codex|-api)?:/u;

function hermesHidesUntilAccountCheck(model: string): boolean {
  return HERMES_ACCOUNT_CHECKED_MODEL.test(model);
}

const HERMES_TEMPORARY_MODEL_REFUSALS: ReadonlySet<unknown> = new Set([
  "provider_reauth_required",
  "model_switch_cancelled",
]);

function hermesModelRefusalMayEnd(error: RequestError): boolean {
  return error.code === -32603 && isRecord(error.data) && HERMES_TEMPORARY_MODEL_REFUSALS.has(error.data.details);
}

function hermesUnlistedModelRefused(error: RequestError): boolean {
  return hermesModelUnresolved(error) || hermesModelRefusalMayEnd(error);
}

const HERMES_CONTEXT_TOO_SMALL = /\bwhich is below the minimum 64,000 required by Hermes Agent\b/u;

function hermesContextTooSmall(error: RequestError): string | null {
  const details = isRecord(error.data) ? error.data.details : null;
  return error.code === -32603 && typeof details === "string" && HERMES_CONTEXT_TOO_SMALL.test(details)
    ? sourceText("error.provider.hermesContextTooSmall")
    : null;
}

const ANTIGRAVITY_UNKNOWN_MODEL_ID = /^Unknown model ID: \S+$/u;

export function antigravityModelRefused(error: RequestError): boolean {
  return error.code === -32602 && ANTIGRAVITY_UNKNOWN_MODEL_ID.test(error.message.trim());
}

function hermesSessionNotFound(error: RequestError): boolean | null {
  return error.code === -32603 && isRecord(error.data) && error.data.details === "not_found" ? true : null;
}

const HERMES_EMPTY_REPLY_NOTICE = /^\s*⚠[^\n]*`continue`[^\n]*\/model[^\n]*\s*$/u;

const HERMES_INTERRUPTED_NOTICE = /^\s*(?:⚠[^\n]*\/stop|Operation interrupted(?:: | during retry ))[^\n]*\s*$/u;

const HERMES_REPLY_REASONING_BLOCK =
  /^(?:💭 \*\*[^\n]*\*\*\n```\n[\s\S]*?\n```|> 💭 \*\*[^\n]*\*\*(?:\n>(?: [^\n]*)?)*|-# 💭 [^\n]*(?:\n-#(?: [^\n]*)?)*)\n\n(?=[ \t]*\S)/u;

export const HERMES_AGENT_NAME = "hermes-agent";

const HERMES_BACKGROUND_START =
  /^\{"status": "dispatched", "mode": "background"|^- \*\*notify_on_complete:\*\* True$/mu;

export function startsHermesBackgroundWork(resultText: string): boolean {
  return HERMES_BACKGROUND_START.test(resultText);
}

const HERMES_MCP_SERVER_LIMIT = 16;

const HERMES_EDITOR_MCP_CALL_LIMIT_MS = 30_000;

const HERMES_SESSION_MCP_SINCE = "0.22.3";

const HERMES_TURN_STALL_MS = 12 * 60_000;

const HERMES_SHARED_FLAVOR: AcpFlavor = {
  turnStallMs: HERMES_TURN_STALL_MS,
  reopenKeepsPrompts: true,
  lostTurns: HERMES_LOST_TURNS,
  sessionDeleteCommand: HERMES_SESSION_DELETE,
  refusesUntilRestart: hermesRefusal,
  lostServerUntilRestart: hermesGatewayLost,
  startUnreachable: hermesStartFailure,
  notReadyAtStart: hermesNotReadyAtStart,
  sessionBusy: hermesSessionBusy,
  restartsWhenStopStaysBusy: true,
  configConflict: hermesRevisionConflict,
  modelNotOffered: hermesUnlistedModelRefused,
  listedModelRefused: hermesModelUnresolved,
  modelRefusalMayEnd: hermesModelRefusalMayEnd,
  confirmsUnlistedModel: hermesHidesUntilAccountCheck,
  mcpServerLimit: HERMES_MCP_SERVER_LIMIT,
  mcpToolCallLimitMs: HERMES_EDITOR_MCP_CALL_LIMIT_MS,
  sessionProcessesBefore: HERMES_SESSION_MCP_SINCE,
  mcpListedBeforeOpenReply: true,
  openWaitEnded: hermesOpenWaitEnded,
  refusedStart: HERMES_REFUSED_START,
  setsConfigOnlyOnChange: true,
  resendsAnswer: true,
  failureReport: HERMES_FAILURE_SUMMARY,
  emptyReplyChunk: HERMES_EMPTY_REPLY_NOTICE,
  stallCancelNotice: HERMES_INTERRUPTED_NOTICE,
  stallMovesToBackup: true,
  replyReasoningBlock: HERMES_REPLY_REASONING_BLOCK,
  catalogAsMcpTools: true,
  quietAnswerMarker: true,
};

export const HERMES_ACP_FLAVOR: AcpFlavor = {
  ...HERMES_SHARED_FLAVOR,
  loadInsteadOfResume: { missing: (response) => response.modes == null },
  sessionNotFound: hermesSessionNotFound,
  setupRequired: hermesContextTooSmall,
  subagentTools: ["delegate_task"],
  turnFailure: hermesFlavorTurnFailure,
  failureCause: hermesFailureCause,
  failureFromReply: hermesReportedFailure,
};

const CURSOR_CONNECTION_STALLED = String.raw`Connection stalled(?: repeatedly)?|HTTP/2 keepalive ping timed out after \d+ms`;
const CURSOR_SSL_FAILURE = String.raw`\[internal\] [^\n]*:SSL routines:`;

const CURSOR_STREAM_FAILURE = new RegExp(
  String.raw`\bRetriableError: (?:\[(?:canceled|aborted|unavailable|deadline_exceeded)\] |${CURSOR_SSL_FAILURE}|(?:${CURSOR_CONNECTION_STALLED})\b)`,
  "u",
);
const CURSOR_MODEL_LIMIT = /\bRetriableError: \[resource_exhausted\] /u;
const CURSOR_PROVIDER_FAILURE = /\bNonRetriableError: Provider Error\b/u;

function cursorTurnFailure(error: unknown, detail: string): string {
  const text = errorText(error);
  if (CURSOR_STREAM_FAILURE.test(text))
    return sourceText("error.provider.acpServerLost", { provider: agentProviderName("cursor") });
  if (CURSOR_MODEL_LIMIT.test(text))
    return sourceText("error.provider.acpModelLimited", { provider: agentProviderName("cursor") });
  if (!CURSOR_PROVIDER_FAILURE.test(text)) return detail;
  logger.warn("Cursor refused a prompt with a provider error.", { message: detail });
  return sourceText("error.provider.acpProviderFailed", { provider: agentProviderName("cursor") });
}

function cursorFailureCause(error: unknown): CauseCode | null {
  const text = errorText(error);
  if (CURSOR_STREAM_FAILURE.test(text)) return "network";
  if (CURSOR_MODEL_LIMIT.test(text)) return "rate_limit";
  return CURSOR_PROVIDER_FAILURE.test(text) ? "provider_internal_error" : null;
}

function cursorWebRequest({ kind, title }: RequestPermissionRequest["toolCall"]): boolean {
  if (kind === "search") return title?.startsWith("Web search: ") === true;
  if (kind === "fetch") return title?.startsWith("Fetch ") === true;
  return kind === "other" && (title === "Allow web search?" || title === "Allow web fetch?");
}

const CURSOR_TURN_STALL_MS = 30 * 60_000;

export const CURSOR_ACP_FLAVOR: AcpFlavor = {
  turnStallMs: CURSOR_TURN_STALL_MS,
  sessionNotFound: (error, sessionId) =>
    error.code === -32602 ? isRecord(error.data) && error.data.message === `Session "${sessionId}" not found` : null,
  noiseChunk: /^\s*Error: (?:[\w$]+: )?WritableIterable is closed\s*$/u,
  signInLostChunk:
    /^\n\n(?:Please sign in to continue|Error: \[unauthenticated\] Backend rejected authentication\.[^\n]*)$/u,
  signInUnusable: (error) =>
    error.code === -32603 && isRecord(error.data) && error.data.message === "Failed to initialize session services"
      ? sourceText("error.provider.cursorSignInUnusable")
      : null,
  noModelsAfterRetry: () => sourceText("error.provider.cursorNoModels"),
  planUsedUpChunk: /^\n\nUpgrade your plan to continue$/u,
  paymentNeededChunk: /^\s*Add a payment method to continue\.?\s*$/u,
  connectionLostChunk: new RegExp(
    String.raw`^\s*Error: RetriableError: (?:\[(?:canceled|aborted|unavailable|deadline_exceeded)\] [^\n]*|${CURSOR_SSL_FAILURE}[^\n]*|${CURSOR_CONNECTION_STALLED})\s*$`,
    "u",
  ),
  modelLimitChunk: /^\s*Error: RetriableError: \[resource_exhausted\] [^\n]*\s*$/u,
  providerFailedChunk: /^\s*Error: NonRetriableError: Provider Error\b[^\n]*\s*$/u,
  turnFailure: cursorTurnFailure,
  failureCause: cursorFailureCause,
  processWideModel: true,
  mcpServersLoadWithSession: true,
  enableMcpServers: enableCursorMcpServers,
  trustFolder: trustCursorFolder,
  serverToolTitle: true,
  webRequest: cursorWebRequest,
  commandWithoutResult: sourceText("error.provider.cursorCommandNoResult"),
};

const KIMI_CODE_TOOL_CALL_TURN = /^\d+:/u;

const KIMI_TASK_TURNS: AcpTaskTurns = {
  startsTask: (toolCallId, input) =>
    KIMI_CODE_TOOL_CALL_TURN.test(toolCallId) &&
    isRecord(input) &&
    (input.run_in_background === true || typeof input.task_id === "string"),
  toolCallKey: (toolCallId) => toolCallId.replace(KIMI_CODE_TOOL_CALL_TURN, ""),
};

const KIMI_BACKGROUND_TURNS_SENT_SINCE = { tasks: "2.11.0", jobs: "2.11.0" };

function kimiUnknownSession(error: unknown): boolean {
  return (
    error instanceof RequestError &&
    error.code === -32602 &&
    isRecord(error.data) &&
    typeof error.data.sessionId === "string" &&
    error.message.includes("Unknown sessionId")
  );
}

function kimiNeedsGit(error: RequestError): string | null {
  const details = isRecord(error.data) ? error.data.details : null;
  return error.code === -32603 && typeof details === "string" && reportsMissingKimiGitBash(details)
    ? sourceText("error.provider.kimiNeedsGit")
    : null;
}

export const KIMI_ACP_FLAVOR: AcpFlavor = {
  mcpToolCheck: "kimi",
  sessionNotFound: (error, sessionId) =>
    error.code === -32602
      ? isRecord(error.data) && (error.data.session_id === "Session not found" || error.data.sessionId === sessionId)
      : null,
  restoreFailure: (error) => (kimiUnknownSession(error) ? "confirm-missing" : null),
  setupRequired: kimiNeedsGit,
  modelSetUnsaved: (error) =>
    error.code === -32603 &&
    isRecord(error.data) &&
    typeof error.data.details === "string" &&
    error.data.details.includes("config.toml"),
  subagentTools: ["Agent"],
  authRequiredSignsOut: true,
  emptyAnswerFailure: noAnswerUnlessPlanOrCompaction,
  mcpToolsFixedAtStart: true,
  turnStallMs: 12 * 60_000,
  staleSession: kimiStaleSession,
  unsentBackgroundTurns: true,
  unsentTaskTurns: KIMI_TASK_TURNS,
  backgroundTurnsSentSince: KIMI_BACKGROUND_TURNS_SENT_SINCE,
  messagePerId: true,
};

export const KIMI_CLI_ACP_FLAVOR: AcpFlavor = { ...KIMI_ACP_FLAVOR, mcpToolCheck: "kimi-cli", toolNameInTitle: true };

const DEVIN_TURN_STALL_MS = 12 * 60_000;

export const DEVIN_ACP_FLAVOR: AcpFlavor = {
  sessionNotFound: (error) =>
    error.code === -32016 ? isRecord(error.data) && error.data["cognition.ai/errorKind"] === "session_not_found" : null,
  steerByPromptCapability: "cognition.ai/midTurnPrompts",
  unloadableOnBareRestoreError: true,
  mcpServerName: devinMcpServerName,
  mcpToolCallLimitMs: 120_000,
  compactsItself: true,
  turnStallMs: DEVIN_TURN_STALL_MS,
  emptyAnswerError: /\bThe model ended its turn without a response\b/u,
  quietAnswerMarker: true,
  promptRun: (response) => {
    const run = isRecord(response._meta) ? response._meta["cognition.ai/userMessageId"] : undefined;
    return typeof run === "string" ? run : undefined;
  },
};

export const MISTRAL_ACP_FLAVOR: AcpFlavor = {
  sessionNotFound: (error, sessionId) =>
    error.code === -32602 ? isRecord(error.data) && error.data.session_id === sessionId : null,
  workspaceAsAdditionalDirectory: true,
  configSetUnsaved: (error) => error.code === -32602 && error.message.includes("cannot write config file"),
  effortCategories: ["thought_level", "thinking"],
  probeCloseDelayMs: 5_000,
  sessionProcesses: true,
  bridgeToolsWithoutCard: true,
  ownWork: VIBE_OWN_WORK,
  retryNotice: vibeRetryNotice,
  turnStallMs: 13 * 60_000,
  openToolStallMs: 30 * 60_000,
};

function vibeRetryNotice(method: string, params: DynamicRecord): AcpRetryNotice | null {
  if (method.replace(/^_/u, "") !== "session/retrying") return null;
  const { sessionId, category } = params;
  if (typeof sessionId !== "string") return null;
  return { sessionId, attempts: null, cause: category === "connection" ? "unreachable" : "serverError" };
}

function ompSessionNotFound(error: RequestError, sessionId: string): boolean | null {
  if (error.code !== -32603) return null;
  const details = isRecord(error.data) ? error.data.details : undefined;
  return details === `Unsupported ACP session: ${sessionId}` || details === `ACP session not found: ${sessionId}`;
}

function geminiCliSessionNotFound(error: RequestError, sessionId: string): true | null {
  if (error.code === -32602 && error.message === `Session not found: ${sessionId}`) return true;
  const details = error.code === -32603 && isRecord(error.data) ? error.data.details : undefined;
  return typeof details === "string" && details.startsWith(`Invalid session identifier "${sessionId}"`) ? true : null;
}

const HISTORY_ONLY_SESSION = /\bcould not be confirmed stopped\b[\s\S]*\bhistory-only\b/iu;

function customSessionEnded(error: unknown): boolean {
  return error instanceof RequestError && error.code === -32603 && HISTORY_ONLY_SESSION.test(errorText(error));
}

function customSessionNotFound(error: RequestError, sessionId: string): boolean | null {
  if (customSessionEnded(error)) return true;
  return geminiCliSessionNotFound(error, sessionId) ?? ompSessionNotFound(error, sessionId);
}

function droidSessionNotFound(error: RequestError, sessionId: string): boolean | null {
  if (error.code === -32602 && /\bUnknown session identifier\b/u.test(errorText(error))) return true;
  return customSessionNotFound(error, sessionId);
}

const SESSION_REFUSED_CODE = -32901;

function sessionRefused(error: unknown, reason: "session_already_open" | "session_busy"): boolean {
  return (
    error instanceof RequestError &&
    error.code === SESSION_REFUSED_CODE &&
    isRecord(error.data) &&
    error.data.reason === reason
  );
}

function customSessionStillActive(error: unknown): boolean {
  return (
    (error instanceof RequestError &&
      error.code === -32602 &&
      /\bsession is already active\b/iu.test(errorText(error))) ||
    sessionRefused(error, "session_already_open")
  );
}

function customSessionBusy(error: unknown): boolean {
  return sessionRefused(error, "session_busy") || hermesSessionBusy(error);
}

function customEmptyAnswerFailure({ answered }: { answered: boolean }, label: string): string | null {
  return answered ? null : sourceText("error.provider.acpNoAnswer", { provider: label });
}

function customRefusal(error: unknown, detail: string, label: string): string {
  return error === "refusal" ? sourceText("error.provider.acpRefusedNoReason", { provider: label }) : detail;
}

const customTurnFailure: NonNullable<AcpFlavor["turnFailure"]> = (
  error,
  detail,
  _redact,
  _log,
  _model,
  _endpoint,
  _savedKey,
  _providerKeyStored,
  label,
) => customRefusal(error, detail, label);

function customAgentFailure(error: unknown, detail: string, label: string): string {
  return customSessionEnded(error)
    ? sourceText("error.provider.acpTurnStuck", { provider: label })
    : customRefusal(error, detail, label);
}

const customAgentTurnFailure: NonNullable<AcpFlavor["turnFailure"]> = (
  error,
  detail,
  _redact,
  _log,
  _model,
  _endpoint,
  _savedKey,
  _providerKeyStored,
  label,
) => customAgentFailure(error, detail, label);

function customFailureCause(error: unknown): CauseCode | null {
  return error === "refusal" ? "unknown" : null;
}

const CUSTOM_NO_WORK_NOTICES: readonly { text: RegExp; causeCode: CauseCode }[] = [
  {
    text: /^No response was returned because static system messages and tool definitions exceed this model['’]s context budget\.?$/u,
    causeCode: "context_too_long",
  },
  {
    text: /^That content did not pass our automated check\. Try asking again\s*[-–—]\s*a small rephrase usually helps\.?$/u,
    causeCode: "content_blocked",
  },
];

const WARNING_LINE =
  /^\u26A0\uFE0F? (?:Agent execution error: )?(?:[^\n]*?RESOURCE_EXHAUSTED \(code 429\): )?([^\n]+)$/u;

const HEADED_QUOTA = /^(?:\u26A0\uFE0F? )?Usage Limit Reached\n\n([^\n]*\bquota\b[^\n]*)$/u;

function googleQuotaNotice(reply: string): string | null {
  const headed = HEADED_QUOTA.exec(reply)?.[1];
  if (headed !== undefined) return headed;
  const detail = WARNING_LINE.exec(reply)?.[1];
  return detail !== undefined && GOOGLE_TIMED_QUOTA.exec(detail)?.index === 0 ? detail : null;
}

const customReportedFailure: NonNullable<AcpFlavor["failureFromReply"]> = (answer, _response, redact) => {
  const reply = answer.trim();
  const quota = googleQuotaNotice(reply);
  if (quota !== null) {
    const key = GOOGLE_TIMED_QUOTA.test(quota)
      ? "error.provider.antigravityQuotaLocked"
      : "error.provider.antigravityQuotaReached";
    return { causeCode: "usage_limit", message: sourceText(key, { detail: shownFailureDetail(redact(quota)) }) };
  }
  const notice = CUSTOM_NO_WORK_NOTICES.find(({ text }) => text.test(reply));
  return notice ? { causeCode: notice.causeCode, message: shownFailureDetail(redact(reply)) } : null;
};

const OMP_ACP_FLAVOR: AcpFlavor = {
  turnStallMs: SILENT_REASONING_STALL_MS,
  relayStdioMcpServers: "unconfined-working-directory",
  reopenKeepsPrompts: true,
  opensWithoutRefusedMcp: true,
  sessionNotFound: ompSessionNotFound,
  emptyAnswerFailure: customEmptyAnswerFailure,
  turnFailure: customTurnFailure,
  failureCause: customFailureCause,
  failureFromReply: customReportedFailure,
};

const CUSTOM_ACP_FLAVOR: AcpFlavor = {
  turnStallMs: SILENT_REASONING_STALL_MS,
  relayStdioMcpServers: "unconfined-working-directory",
  retriesRefusedRequestsTyped: true,
  sessionNotFound: customSessionNotFound,
  sessionEnded: customSessionEnded,
  unloadableOnBareRestoreError: true,
  opensWithoutRefusedMcp: true,
  sessionStillActive: customSessionStillActive,
  sessionBusy: customSessionBusy,
  emptyAnswerFailure: customEmptyAnswerFailure,
  turnFailure: customAgentTurnFailure,
  failureCause: customFailureCause,
  failureFromReply: customReportedFailure,
  restoreRefusalReplaces: true,
};

function antigravityUsageWithCachedInput({ usage }: PromptResponse): DynamicRecord | null {
  if (!usage) return null;
  return {
    ...usage,
    inputTokens: usage.inputTokens + (usage.cachedReadTokens ?? 0) + (usage.cachedWriteTokens ?? 0),
  };
}

export const ANTIGRAVITY_GOAL_MARKERS: readonly string[] = ["<!-- GOAL_COMPLETE -->", "<!-- GOAL_CANCELLED -->"];

const CUSTOM_ANTIGRAVITY_FLAVOR: AcpFlavor = {
  ...CUSTOM_ACP_FLAVOR,
  backgroundCallsStayOpen: true,
  toolCallRunsHiddenMcpTools: true,
  promptUsage: antigravityUsageWithCachedInput,
  elicitationQuestionInTitle: true,
  trailingAnswerMarkers: ANTIGRAVITY_GOAL_MARKERS,
  inventedPrompt: matchAntigravityPrompt,
  modelsLoadWithSession: true,
  listedModelRefused: antigravityModelRefused,
};

function startsKiroSubagent(update: SessionUpdate): boolean {
  const mark = isRecord(update._meta) ? update._meta.kiro : undefined;
  return isRecord(mark) && (mark.toolName === "subagent" || mark.kind === "agent-subtask");
}

const KIRO_CLI_FLAVOR: AcpFlavor = {
  ...CUSTOM_ACP_FLAVOR,
  mcpToolCallLimitMs: 120_000,
  modelConfigId: "model",
  openToolStallMs: 30 * 60_000,
  startsSubagent: startsKiroSubagent,
};

const CUSTOM_HERMES_FLAVOR: AcpFlavor = {
  ...CUSTOM_ACP_FLAVOR,
  ...HERMES_SHARED_FLAVOR,
  sessionNotFound: (error, sessionId) => hermesSessionNotFound(error) ?? ompSessionNotFound(error, sessionId),
  turnFailure: (
    error,
    detail,
    redact,
    _log,
    _model,
    _endpoint,
    _savedKey,
    _providerKeyStored,
    label,
    _refusal,
    _savedKeyShadowed,
    answer,
  ) => customRefusal(error, hermesTurnFailure(error, detail, redact, answer, label), label),
  failureCause: (error, answer) => customFailureCause(error) ?? hermesFailureCause(error, answer),
  failureFromReply: (answer, response, redact) =>
    customReportedFailure(answer, response, redact) ?? hermesReportedFailure(answer, response, redact),
};

const GENERIC_CUSTOM_ACP_FLAVOR: AcpFlavor = {
  ...CUSTOM_ACP_FLAVOR,
  openBotToolsUnreached: (provider) => sourceText("error.provider.acpToolsUnreached", { provider }),
};

const WSL_CUSTOM_ACP_FLAVOR: AcpFlavor = {
  ...CUSTOM_ACP_FLAVOR,
  openBotToolsUnreached: (provider) => sourceText("error.provider.acpToolsUnreachedWsl", { provider }),
};

const DSH_MCP_STARTUP_REFUSAL =
  /\bmcp-client\(([A-Za-z0-9_-]{1,32})\): initial connection or tool synchronization failed\b/u;
const DSH_SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/u;

function dshServerName(name: string): string {
  if (DSH_SERVER_NAME.test(name)) return name;
  const slug =
    name
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9_-]+/gu, "_")
      .replace(/^_+|_+$/gu, "")
      .slice(0, 20) || "server";
  const digest = createHash("sha256").update(name).digest("hex").slice(0, 8);
  return `${slug}_${digest}`.slice(0, 32);
}

function dshMcpStartupRefusal(text: string, names: readonly string[]): string | null {
  const refused = DSH_MCP_STARTUP_REFUSAL.exec(text)?.[1];
  if (refused === undefined) return null;
  return names.find((name) => dshServerName(name) === refused) ?? null;
}

const CUSTOM_AGENT_FLAVORS: Readonly<Partial<Record<string, AcpFlavor>>> = {
  omp: OMP_ACP_FLAVOR,
  wsl: WSL_CUSTOM_ACP_FLAVOR,
  agy: CUSTOM_ANTIGRAVITY_FLAVOR,
  antigravity: CUSTOM_ANTIGRAVITY_FLAVOR,
  "antigravity-acp": CUSTOM_ANTIGRAVITY_FLAVOR,
  "agy-acp-server": CUSTOM_ANTIGRAVITY_FLAVOR,
  hermes: CUSTOM_HERMES_FLAVOR,
  "hermes-acp": CUSTOM_HERMES_FLAVOR,
  kimi: {
    ...CUSTOM_ACP_FLAVOR,
    mcpToolCheck: "kimi",
    mcpToolsFixedAtStart: true,
    staleSession: kimiStaleSession,
    unsentBackgroundTurns: true,
    unsentTaskTurns: KIMI_TASK_TURNS,
    backgroundTurnsSentSince: KIMI_BACKGROUND_TURNS_SENT_SINCE,
    messagePerId: true,
  },
  copilot: {
    ...CUSTOM_ACP_FLAVOR,
    ...COPILOT_SESSION_EVENTS,
    openToolStallMs: 30 * 60_000,
    sessionProcesses: true,
    continuesCutSessionProcess: true,
    untrustedReadPaths: copilotReadPaths,
  },
  "cursor-agent": { ...CUSTOM_ACP_FLAVOR, trustFolder: trustCursorFolder, turnStallMs: CURSOR_TURN_STALL_MS },
  devin: {
    ...CUSTOM_ACP_FLAVOR,
    mcpServerName: devinMcpServerName,
    mcpToolCallLimitMs: 120_000,
    compactsItself: true,
    turnStallMs: DEVIN_TURN_STALL_MS,
    quietAnswerMarker: true,
  },
  droid: { ...CUSTOM_ACP_FLAVOR, sessionNotFound: droidSessionNotFound },
  dsh: { ...GENERIC_CUSTOM_ACP_FLAVOR, mcpStartupRefusal: dshMcpStartupRefusal },
  "kiro-cli": KIRO_CLI_FLAVOR,
  opencode: { ...CUSTOM_ACP_FLAVOR, openCodeExecute: true },
};

const KIRO_TOP_LEVEL_SCHEMA_REFUSAL = /input_schema does not support oneOf, allOf, or anyOf at the top level/iu;

const KIRO_CLI_DEFAULT_ENGINE_FLAVOR: AcpFlavor = {
  ...KIRO_CLI_FLAVOR,
  turnFailure: (error, detail, _redact, _log, _model, _endpoint, _savedKey, _providerKeyStored, label) =>
    KIRO_TOP_LEVEL_SCHEMA_REFUSAL.test(detail)
      ? sourceText("error.provider.kiroNeedsV3Engine", { provider: label })
      : customAgentFailure(error, detail, label),
};

function choosesKiroEngine(args: readonly string[]): boolean {
  return args.some((arg) => arg === "--agent-engine" || arg.startsWith("--agent-engine="));
}

export function customAgentFlavor(command: string, args: readonly string[] = []): AcpFlavor {
  const name = customAgentCommandName(command);
  if (name === "kiro-cli" && !choosesKiroEngine(args)) return KIRO_CLI_DEFAULT_ENGINE_FLAVOR;
  return CUSTOM_AGENT_FLAVORS[name] ?? GENERIC_CUSTOM_ACP_FLAVOR;
}

const FAILURE_DETAIL_LIMIT = 200;

export function shownFailureDetail(text: string, limit = FAILURE_DETAIL_LIMIT): string {
  const characters = Array.from(text);
  return characters.length > limit ? `${characters.slice(0, limit - 1).join("")}…` : characters.join("");
}
