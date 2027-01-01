import { RequestError, type SessionUpdate } from "@agentclientprotocol/sdk";
import { CUSTOM_PROVIDER_REASONING_EFFORTS, isFreeOpencodeModel } from "@openbot/contracts/ipc";
import { type SourceMessages, sourceText, sourceTextValues } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import type { CauseCode } from "@openbot/telemetry";
import { userErrorMessage } from "@openbot/user-errors";
import {
  type AcpConnectionFailure,
  type AcpContextUse,
  type AcpCustomEndpoint,
  type AcpFlavor,
  type AcpProviderRefusal,
  type AcpRetryCause,
  type AcpRetryUpdate,
  shownFailureDetail,
} from "./acp-flavor";
import { acpToolPlanSteps } from "./agent/plan-updates";
import {
  isContextTooSmallFailure,
  isImageCountDiagnostic,
  isImageTooLargeDiagnostic,
  isImageTooSmallDiagnostic,
  isModelServerContextFull,
  isRequestBodyLimitDiagnostic,
  isUnreadableContentDiagnostic,
  isUsageLimitDiagnostic,
  requestOverTokensPerMinute,
  unreadableContentDiagnostic,
} from "./agent/provider-diagnostics";
import { refusedSessionFailure } from "./agent/thread-items";
import { thinkingTokensOverLimit } from "./opencode-thinking-limit-plugin";
import { isRecord, type ThreadItem } from "./protocol";
import { endsWithToolCall, mayStartToolText, withoutLeftoverToolTags, withoutToolCallEnding } from "./text-tool-call";

const logger = createOpenBotLogger("acp-client");

function isOpenCodeTimeoutRetry(update: SessionUpdate): boolean {
  if (update.sessionUpdate !== "session_info_update" || !isRecord(update._meta)) return false;
  if (!("opencode/retry" in update._meta)) return false;
  const retry = update._meta["opencode/retry"];
  if (retry === null) return true;
  return isRecord(retry) && isRecord(retry.error) && /\btimed out\b/iu.test(String(retry.error.message ?? ""));
}

const CODE_MODE_SHELL_CALL = /\btools\s*(?:\.\s*shell|\[\s*["'`]shell["'`]\s*\])\s*\(/u;

function runsOpenCodeCommand(step: ThreadItem): boolean {
  if (step.status !== "in_progress") return false;
  if (step.toolKind === "execute") return true;
  if (step.name !== "execute" || !isRecord(step.arguments)) return false;
  return typeof step.arguments.code === "string" && CODE_MODE_SHELL_CALL.test(step.arguments.code);
}

const OPENCODE_HEADER_WAIT_MS = 300_000;

const OPENCODE_LONG_HEADER_WAIT_MS = 600_000;

const OPENCODE_LONG_HEADER_MODELS = ["gemini", "deepseek"];

function openCodeHeaderWaitFactor(modelId: string | null): number {
  const parts = modelId?.toLowerCase().split("/") ?? [];
  return parts.some((part) => OPENCODE_LONG_HEADER_MODELS.some((prefix) => part.startsWith(prefix)))
    ? OPENCODE_LONG_HEADER_WAIT_MS / OPENCODE_HEADER_WAIT_MS
    : 1;
}

interface OpenCodeCompactionMarker {
  readonly status?: unknown;
  readonly messageId?: unknown;
  readonly error?: unknown;
}

function openCodeCompaction(update: SessionUpdate): OpenCodeCompactionMarker | null {
  if (update.sessionUpdate !== "session_info_update" || !isRecord(update._meta)) return null;
  const compaction = update._meta["opencode/compaction"];
  return isRecord(compaction) ? compaction : null;
}

function openCodeFinishedCompaction(update: SessionUpdate): string | null {
  const compaction = openCodeCompaction(update);
  if (compaction?.status !== "completed") return null;
  return typeof compaction.messageId === "string" && compaction.messageId ? compaction.messageId : null;
}

function isOpenCodeCompactionNoOp(update: SessionUpdate): boolean {
  const compaction = openCodeCompaction(update);
  return (
    compaction?.status === "failed" && isRecord(compaction.error) && compaction.error.type === "compaction.unavailable"
  );
}

function isOpenCodeAttemptRetry(update: SessionUpdate): boolean {
  if (update.sessionUpdate !== "session_info_update" || !isRecord(update._meta)) return false;
  const retry = update._meta["opencode/retry"];
  return isRecord(retry) && typeof retry.attempt === "number";
}

const OPENCODE_RETRY_CAUSES: ReadonlyMap<string, AcpRetryCause> = new Map([
  ["provider.internal", "serverError"],
  ["provider.timeout", "serverError"],
  ["provider.transport", "unreachable"],
  ["provider.rate-limit", "rateLimited"],
]);

const JSON_TOOL_CALL_OPENINGS = ["", "```", "```json"].flatMap((fence) =>
  ['{"function":', '{"name":', '{"arguments":'].map((key) => `${fence}${key}`),
);
const JSON_FENCE = /^```(?:json)?\s*([\s\S]*?)\s*```$/u;

function mayStartJsonToolCall(prefix: string): boolean {
  const compact = prefix.replace(/\s+/gu, "");
  return JSON_TOOL_CALL_OPENINGS.some((opening) => opening.startsWith(compact) || compact.startsWith(opening));
}

function isJsonToolCall(answer: string): boolean {
  const trimmed = answer.trim();
  const body = JSON_FENCE.exec(trimmed)?.[1] ?? trimmed;
  if (!body.startsWith("{")) return false;
  let call: unknown;
  try {
    call = JSON.parse(body);
  } catch {
    return false;
  }
  if (!isRecord(call) || Object.keys(call).length !== 2) return false;
  const name = "function" in call ? call.function : call.name;
  return (
    typeof name === "string" && name.trim() !== "" && (isRecord(call.arguments) || typeof call.arguments === "string")
  );
}

const OPENCODE_OUT_OF_MEMORY = /\bout of memory\b|\binsufficient memory\b|\bmemory limit exceeded\b/iu;

const CONNECTION_FAILURES = [
  ["certificate", /\bcertificate\b|_CERT\b|\bCERT_|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE/iu],
  ["notFound", /\bENOTFOUND\b/u],
  ["refused", /\bECONNREFUSED\b|\bConnectionRefused\b|\bECONNRESET\b|\bsocket hang up\b/u],
] as const satisfies readonly (readonly [AcpConnectionFailure, RegExp])[];

function connectionFailure(message: string): AcpConnectionFailure {
  return CONNECTION_FAILURES.find(([, pattern]) => pattern.test(message))?.[0] ?? "unknown";
}

const ENDPOINT_CONNECTION_FAILURE = {
  notFound: "error.provider.customEndpointNotFound",
  refused: "error.provider.customEndpointRefused",
  certificate: "error.provider.customEndpointCertificate",
  unknown: "error.provider.customEndpointUnreachable",
} as const satisfies Record<AcpConnectionFailure, keyof SourceMessages>;

export function endpointConnectionFailure(
  endpoint: { readonly name: string; readonly host: string },
  reason: string,
  detail: string,
): string {
  return sourceText(ENDPOINT_CONNECTION_FAILURE[connectionFailure(reason)], {
    provider: endpoint.name,
    host: endpoint.host,
    detail,
  });
}

export function contextOverflowText(endpoint: { readonly name: string; readonly hosted?: boolean } | null): string {
  const withoutName = sourceText("error.provider.contextOverflow");
  if (!endpoint) return withoutName;
  if (endpoint.hosted) return sourceText("error.provider.customEndpointContextTooSmall");
  return userErrorMessage(
    sourceText("error.provider.customEndpointContextOverflow", { provider: endpoint.name }),
    withoutName,
  );
}

function nextRetryTime(value: unknown): { nextRetryAt?: number } {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? { nextRetryAt: time } : {};
}

const LIMIT_ERRORS: ReadonlySet<unknown> = new Set(["provider.quota", "provider.rate-limit"]);
const SHORTEST_LIMIT_RESET_MS = 10 * 60_000;
const LONGEST_LIMIT_RESET_MS = 32 * 24 * 60 * 60_000;

function limitRetryAfter(errorType: unknown, retryAfterMs: unknown): { retryAfterMs?: number } {
  return LIMIT_ERRORS.has(errorType) &&
    typeof retryAfterMs === "number" &&
    retryAfterMs >= SHORTEST_LIMIT_RESET_MS &&
    retryAfterMs <= LONGEST_LIMIT_RESET_MS
    ? { retryAfterMs }
    : {};
}

function openCodeRetryUpdate(update: SessionUpdate, redact: (text: string) => string): AcpRetryUpdate | null {
  if (update.sessionUpdate !== "session_info_update" || !isRecord(update._meta)) return null;
  const retry = update._meta["opencode/retry"];
  if (!isRecord(retry) || !isRecord(retry.error) || typeof retry.attempt !== "number") return null;
  const type = retry.error.type;
  const cause = typeof type === "string" ? OPENCODE_RETRY_CAUSES.get(type) : undefined;
  if (cause === undefined) return null;
  const message = String(retry.error.message ?? "");
  if (thinkingTokensOverLimit(message) !== null) return null;
  const attempt = Math.max(1, retry.attempt - 1);
  if (cause === "unreachable") return { attempt, cause, connection: connectionFailure(message) };
  if (cause === "rateLimited")
    return {
      attempt,
      cause,
      rateLimitFailure: sourceText("error.provider.opencodeRateLimited", {
        detail: shownFailureDetail(redact(message)),
      }),
      ...nextRetryTime(retry.nextRetryAt),
      ...limitRetryAfter(type, retry.error.retryAfterMs),
    };
  return { attempt, cause: cause === "serverError" && OPENCODE_OUT_OF_MEMORY.test(message) ? "outOfMemory" : cause };
}

function hasOpenCodeErrorName(error: unknown, errorName: string): boolean {
  return (
    error instanceof RequestError && error.code === -32603 && isRecord(error.data) && error.data.errorName === errorName
  );
}

export function isOpenCodeStarting(error: unknown): boolean {
  return hasOpenCodeErrorName(error, "ServiceUnavailableError");
}

function isOpenCodeServiceFailure(error: unknown): boolean {
  return error instanceof RequestError && error.code === -32603 && /\bOpenCode service failure\b/.test(error.message);
}

const OPENCODE_PROMPT_MEDIA_BASE64_BYTES = 8 * 1024 * 1024;

const OPENCODE_LOADING_REFUSAL_MS = 4_000;

export const OPENCODE_INTERNAL_FAILURE = "Internal error: Internal service failure";

export function isOpenCodeInternalFailure(error: unknown): boolean {
  return error instanceof RequestError && error.code === -32603 && error.message === OPENCODE_INTERNAL_FAILURE;
}

const OPENCODE_STORAGE_FAILURE = /\bFailed to execute statement\b|\bdatabase is locked\b/u;
const OPENCODE_CREDENTIALS_REJECTED =
  /invalid api key|api key not valid|unauthori[sz]ed|token refresh failed|authentication failed/i;

function isOpenCodeStorageFailure(error: unknown, pattern = OPENCODE_STORAGE_FAILURE): boolean {
  if (!(error instanceof RequestError) || error.code !== -32603) return false;
  const data = isRecord(error.data) ? error.data : {};
  if (data.errorName !== undefined && data.errorName !== "unknown") return false;
  if (pattern.test(error.message)) return true;
  return typeof data.details === "string" && pattern.test(data.details);
}

const OPENCODE_CONNECTION_CLOSED = /\bwebsocket_connection_limit_reached\b|\bNo response\.create frame\b/u;

function isOpenCodeConnectionClosed(error: unknown, detail: string): boolean {
  return error instanceof RequestError && error.code === -32603 && OPENCODE_CONNECTION_CLOSED.test(detail);
}

function isOpenCodeEventTooLarge(error: unknown): boolean {
  return hasOpenCodeErrorName(error, "SseError");
}

function isOpenCodeServerLost(error: unknown): boolean {
  return hasOpenCodeErrorName(error, "ServerUnavailable");
}

const SIGN_IN_REQUIRED =
  /\b(?:authentication|authorization|(?<!\bno )api[ _-]?key)(?: is)? required\b|\brequires an api[ _-]?key\b|\bmissing (?:api[ _-]?key|authentication|authorization)\b|\bno api[ _-]?key (?:found|passed|provided|supplied)\b|\bunauth(?:ori[sz]ed|enticated)\b/iu;

function isKeylessEndpointRefusal(error: unknown, endpoint: AcpCustomEndpoint | null): boolean {
  if (!endpoint || endpoint.hasCredentials) return false;
  if (!(error instanceof RequestError) || error.code !== -32603 || !isRecord(error.data)) return false;
  const { errorName, status } = error.data;
  if (errorName === "provider.auth") return true;
  return errorName === "provider.quota" && status === 402 && SIGN_IN_REQUIRED.test(error.message);
}

const ENDPOINT_REFUSAL_ROOM = 125;

const OPENCODE_STATUS_PREFIX = /^Provider request failed with HTTP \d{3}: /u;

const NO_REFUSAL_REASON = /^(?:$|<|[{[]|Provider request failed with HTTP \d{3}\b)/u;

function readableRefusalReason(text: string): string | null {
  const reason = text.replace(/\s+/gu, " ").trim().replace(OPENCODE_STATUS_PREFIX, "");
  return NO_REFUSAL_REASON.test(reason) ? null : reason;
}

const CHAT_ERROR_LIMIT = 300;

const REFUSAL_REASON_ROOM = [
  ["error.provider.opencodeRateLimited", 139],
  ["error.provider.opencodeBilling", 71],
  ["error.provider.opencodeModelUnavailable", 200],
  ["error.provider.opencodeProviderFailed", 155],
] as const satisfies readonly (readonly [keyof SourceMessages, number])[];

function openCodeShownFailure(error: unknown, message: string, redact: (text: string) => string): string | null {
  if (!(error instanceof RequestError)) return null;
  const advice = REFUSAL_REASON_ROOM.find(([key]) => sourceTextValues(message, key) !== null);
  const reason = redact(error.message.replace(/^Internal error:\s*/u, ""));
  if (!advice || Array.from(reason).length <= advice[1]) return null;
  const readable = readableRefusalReason(reason);
  if (readable === null) return null;
  if (Array.from(readable).length <= advice[1]) return sourceText(advice[0], { detail: readable });
  const reasonAlone = shownFailureDetail(readable, CHAT_ERROR_LIMIT);
  return userErrorMessage(reasonAlone, message) === reasonAlone ? reasonAlone : null;
}

function endpointRefusal(provider: string, savedReason: string): string {
  const withoutReason = sourceText("error.provider.customEndpointAccessRefused", { provider });
  const reason = readableRefusalReason(savedReason);
  if (reason === null) return withoutReason;
  const withReason = sourceText("error.provider.customEndpointRefusalReason", {
    provider,
    detail: shownFailureDetail(reason, ENDPOINT_REFUSAL_ROOM - provider.length),
  });
  return userErrorMessage(withReason, withoutReason) === withReason ? withReason : withoutReason;
}

const PROVIDER_REFUSAL_ROOM = 140;

function storedKeyRefusal(
  provider: string,
  refused: AcpProviderRefusal | null,
  redact: (text: string) => string,
): string {
  const withoutReason = sourceText(
    refused?.status === 401 ? "error.provider.opencodeProviderKeyRefused" : "error.provider.opencodeProviderRefused",
    { provider },
  );
  const reason = readableRefusalReason(redact(refused?.reason ?? ""));
  if (reason === null || isOneWord(reason)) return withoutReason;
  const withReason = sourceText("error.provider.opencodeProviderRefusedReason", {
    provider,
    detail: shownFailureDetail(reason, PROVIDER_REFUSAL_ROOM - provider.length),
  });
  return userErrorMessage(withReason, withoutReason) === withReason ? withReason : withoutReason;
}

const GO_REFUSAL_ROOM = 175;

function isOneWord(text: string): boolean {
  return !text.includes(" ");
}

function goRefusal(savedReason: string, withoutReason: string): string {
  const reason = readableRefusalReason(savedReason);
  if (reason === null || isOneWord(reason)) return withoutReason;
  const withReason = sourceText("error.provider.opencodeGoRefusalReason", {
    detail: shownFailureDetail(reason, GO_REFUSAL_ROOM),
  });
  return userErrorMessage(withReason, withoutReason) === withReason ? withReason : withoutReason;
}

function ownGoKeyRefusal(
  refused: AcpProviderRefusal | null,
  hasKey: boolean,
  redact: (text: string) => string,
): string | null {
  const reason = refused?.reason ?? "";
  if (refused?.status === 403) return goRefusal(redact(reason), sourceText("error.provider.opencodeGoRequestRefused"));
  if (refused?.status !== 401 || (!hasKey && SIGN_IN_REQUIRED.test(reason))) return null;
  return goRefusal(redact(reason), sourceText("error.provider.opencodeKeyRefused"));
}

const ACCOUNT_RENEWAL_FAILED = /\/auth\/device\/token\b|^Operation timed out\b/iu;

function isAccountRenewalFailure(refused: AcpProviderRefusal | null): boolean {
  return refused !== null && refused.status === null && ACCOUNT_RENEWAL_FAILED.test(refused.reason ?? "");
}

function openCodeAuthRequired(
  error: unknown,
  model: string | null,
  endpoint: AcpCustomEndpoint | null,
  savedKey: boolean,
  providerKeyStored: (provider: string) => boolean,
  refusal: () => AcpProviderRefusal | null,
  savedKeyShadowed: () => boolean,
  redact: (text: string) => string,
): string | null {
  if (!(error instanceof RequestError)) return null;
  if (error.code !== -32000 && !isKeylessEndpointRefusal(error, endpoint)) return null;
  if (endpoint)
    return endpoint.hasCredentials
      ? endpointRefusal(endpoint.name, redact(refusal()?.reason ?? ""))
      : sourceText("error.provider.customEndpointKeyMissing", { provider: endpoint.name });
  if (model?.toLowerCase().startsWith("opencode/") && isFreeOpencodeModel(model, model))
    return sourceText("error.provider.opencodeFreeModelRefused");
  if (savedKey) {
    const refused = refusal();
    if (refused?.status === 403)
      return goRefusal(redact(refused.reason ?? ""), sourceText("error.provider.opencodeGoRequestRefused"));
    return sourceText(
      savedKeyShadowed() ? "error.provider.opencodeOwnGoKeyRefused" : "error.provider.opencodeKeyRefused",
    );
  }
  const provider = model?.includes("/") ? model.slice(0, model.indexOf("/")) : "";
  if (!provider) return sourceText("error.provider.opencodeAuthRequiredUnknown");
  const hasKey = providerKeyStored(provider);
  if (provider.toLowerCase() === "opencode-go" && isAccountRenewalFailure(refusal()))
    return sourceText("error.provider.opencodeAccountRenewalFailed");
  if (provider.toLowerCase() === "opencode-go")
    return (
      ownGoKeyRefusal(refusal(), hasKey, redact) ?? sourceText("error.provider.opencodeAuthRequired", { provider })
    );
  if (!hasKey) return sourceText("error.provider.opencodeAuthRequired", { provider });
  return storedKeyRefusal(provider, refusal(), redact);
}

const NVIDIA_MODEL_NOT_SERVED = /\bFunction '[^']*': Not found for account\b/u;
const NVIDIA_MODEL_DEGRADED = /\bDEGRADED function cannot be invoked\b/iu;
const NVIDIA_SAFETY_SCREENING = /\binput rejected by content safety screening\b/iu;

function isOpenCodeSafetyRefusal(error: unknown): boolean {
  return (
    error === "refusal" ||
    (error instanceof RequestError && error.code === -32603 && NVIDIA_SAFETY_SCREENING.test(error.message))
  );
}

function isReasoningEffortRefusal(error: unknown): error is RequestError {
  if (!(error instanceof RequestError) || error.code !== -32603) return false;
  if (chineseAcceptedEfforts(error.message) !== null) return true;
  return (
    /\b(?:reasoning|thinking)[_ .]?effort\b/iu.test(error.message) &&
    /\b(?:does not support|doesn't support|not supported|unsupported|unrecognized|unknown|unexpected|invalid|not allowed|not permitted|must be|should be|expected|supported only|only supported)\b/iu.test(
      error.message,
    )
  );
}

const ACCEPTED_EFFORT_LIST = new RegExp(
  `\\b(?:one of|(?:accepted|allowed|supported|valid) (?:efforts|levels|options|types|values)(?: are)?)\\b` +
    `((?:[ \\t,:|/'"\`\\\\()[]|\\b(?:and|or|off|default|${CUSTOM_PROVIDER_REASONING_EFFORTS.join("|")})\\b)+)` +
    `(?:$|[\\].;}\\r\\n]|\\b(?:but|got|received)\\b)`,
  "iu",
);

function namedEfforts(text: string): readonly string[] {
  const words = new Set(text.toLowerCase().match(/[\w-]+/gu));
  return CUSTOM_PROVIDER_REASONING_EFFORTS.filter((effort) => words.has(effort));
}

function acceptedEfforts(message: string): readonly string[] {
  const [phrase, list = ""] = ACCEPTED_EFFORT_LIST.exec(message) ?? [];
  if (!phrase || /\bverbosity\b/iu.test(message)) return [];
  return clearlyAcceptedEfforts(message, phrase, list);
}

const CHINESE_THINKING = /(?:思考|推理)(?!模型|服务|服務)/u;
const CHINESE_ACCEPTED_EFFORT_LIST = new RegExp(
  `(?:[请請](?:使用|选择|選擇|改用)|[仅僅只]支[持援])` +
    `((?:[\\s:：,，、/|'"\`“”「」\\\\]|[或和及与與]|${CUSTOM_PROVIDER_REASONING_EFFORTS.join("|")})+)` +
    `(?:$|[。.;；!！)）\\]}])`,
  "iu",
);

export function chineseAcceptedEfforts(message: string): readonly string[] | null {
  const [phrase, list = ""] = CHINESE_ACCEPTED_EFFORT_LIST.exec(message) ?? [];
  if (!phrase || namedEfforts(list).length === 0) return null;
  if (!CHINESE_THINKING.test(message) || /\bverbosity\b/iu.test(message)) return null;
  return clearlyAcceptedEfforts(message, phrase, list);
}

function clearlyAcceptedEfforts(message: string, phrase: string, list: string): readonly string[] {
  const accepted = namedEfforts(list);
  const otherwiseNamed = namedEfforts(message.replace(phrase, " "));
  const unclear =
    accepted.every((effort) => effort === "none") || accepted.some((effort) => otherwiseNamed.includes(effort));
  return unclear ? [] : accepted;
}

const TOOL_LOOP_REFUSED = /\brecursive JSON schemas are not (?:currently )?supported\b/iu;

function isToolLoopRefusal(error: unknown): boolean {
  return error instanceof RequestError && error.code === -32603 && TOOL_LOOP_REFUSED.test(error.message);
}

const OPENCODE_PROVIDER_OUTAGE =
  /\binternal server error\b|\bservice unavailable\b|\bendpoint is unavailable\b|\bbad gateway\b|\bgateway time-?out\b|\boverloaded\b/iu;

const OPENCODE_REQUEST_FAILURES = [
  [
    "error.provider.opencodeBilling",
    /\bno payment method\b|\binsufficient (?:account )?(?:funds|balance)\b|\bpayment required\b/iu,
  ],
  ["error.provider.opencodeRateLimited", /\brate[ _-]?limit|\btoo many requests\b/iu],
  ["error.provider.opencodeInvalidUpload", /\binvalid upload request\b/iu],
  ["error.provider.opencodeModelUnavailable", /\bmodel[_ ]not[_ ]found\b|\bmodel_not_supported\b|不支持模型/iu],
  [
    "error.provider.opencodeProviderFailed",
    new RegExp(`${OPENCODE_PROVIDER_OUTAGE.source}|\\bupstream request failed\\b`, "iu"),
  ],
  [
    "error.provider.opencodeNetwork",
    /\b(?:cannot|unable to|could not) connect\b|\bfetch failed\b|\bfailed to fetch\b|\bgetaddrinfo\b|\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT)\b|\bsocket hang up\b/iu,
  ],
] as const satisfies readonly (readonly [keyof SourceMessages, RegExp])[];

const FREE_LIMIT_LONGEST_RESET_MS = 7 * 86_400_000;
const LIMIT_MINUTES_SHOWN_BELOW = 120;

function shownLimitWait(
  retryAfterMs: unknown,
  longestMs: number,
): { unit: "minutes" | "hours"; amount: number } | null {
  if (
    typeof retryAfterMs !== "number" ||
    !Number.isFinite(retryAfterMs) ||
    retryAfterMs <= 0 ||
    retryAfterMs > longestMs
  )
    return null;
  const minutes = Math.ceil(retryAfterMs / 60_000);
  return minutes < LIMIT_MINUTES_SHOWN_BELOW
    ? { unit: "minutes", amount: minutes }
    : { unit: "hours", amount: Math.ceil(minutes / 60) };
}

function openCodeFreeLimitText(retryAfterMs: unknown): string {
  const wait = shownLimitWait(retryAfterMs, FREE_LIMIT_LONGEST_RESET_MS);
  if (!wait) return sourceText("error.provider.opencodeFreeLimit");
  return wait.unit === "minutes"
    ? sourceText("error.provider.opencodeFreeLimitResetMinutes", { count: wait.amount })
    : sourceText("error.provider.opencodeFreeLimitResetHours", { count: wait.amount });
}

const RATE_LIMIT_WAIT_REASON_ROOM = 103;

function openCodeRateLimitText(retryAfterMs: unknown, reason: string): string {
  const detail = shownFailureDetail(reason);
  const wait = shownLimitWait(retryAfterMs, LONGEST_LIMIT_RESET_MS);
  if (!wait || Array.from(reason).length > RATE_LIMIT_WAIT_REASON_ROOM)
    return sourceText("error.provider.opencodeRateLimited", { detail });
  return wait.unit === "minutes"
    ? sourceText("error.provider.opencodeRateLimitedMinutes", { minutes: wait.amount, detail })
    : sourceText("error.provider.opencodeRateLimitedHours", { hours: wait.amount, detail });
}

const FULL_CONTEXT_MIN_ROOM = 512;

const FULL_CONTEXT_ROOM_SHARE = 0.02;

function filledContextWindow(use: AcpContextUse | null): boolean {
  if (!use) return false;
  return use.size - use.used < Math.max(FULL_CONTEXT_MIN_ROOM, use.size * FULL_CONTEXT_ROOM_SHARE);
}

function outputLimitFailure(
  endpoint: AcpCustomEndpoint | null,
  contextUse: () => AcpContextUse | null,
  offersLowerEffort: boolean,
): string {
  if (filledContextWindow(contextUse())) return sourceText("error.provider.opencodeContextFull");
  if (endpoint)
    return sourceText(
      offersLowerEffort
        ? "error.provider.opencodeOutputLimitEndpoint"
        : "error.provider.opencodeOutputLimitEndpointNoLowerEffort",
    );
  return sourceText(
    offersLowerEffort ? "error.provider.opencodeOutputLimit" : "error.provider.opencodeOutputLimitNoLowerEffort",
  );
}

function savedRefusal(
  refusal: () => AcpProviderRefusal | null,
  type: AcpProviderRefusal["type"],
): AcpProviderRefusal | null {
  const saved = refusal();
  return saved?.type === type ? saved : null;
}

function savedContentRefusal(error: RequestError, refusal: () => AcpProviderRefusal | null): string | null {
  if (!isRecord(error.data) || error.data.errorName !== "provider.invalid-request") return null;
  const body = savedRefusal(refusal, "provider.invalid-request")?.body;
  return body ? unreadableContentDiagnostic(body) : null;
}

function isOpenCodeInvalidRequest(error: RequestError): boolean {
  return isRecord(error.data) && error.data.errorName === "provider.invalid-request";
}

function isOpenCodeNotFoundRequest(error: RequestError, textCause: CauseCode): boolean {
  return textCause === "not_found" && isOpenCodeInvalidRequest(error);
}

const MISSING_ADDRESS =
  /^(?:404:? )?(?:(?:the )?(?:requested )?(?:page|resource|route|path|url|endpoint) (?:was )?)?not found\b[.!]?(?:$|: \/)|^invalid url\b|^unknown request url\b|^cannot post \/|^no (?:matching )?route\b|^the api deployment for this resource does not exist\b/iu;

const MISSING_MODEL =
  /^(?:the )?(?:requested )?models?[:/ ]\s*\S+ (?:(?:is|was) not found|not found|does(?: not|n't) exist)\b|^model: \S+$|^(?:unknown|no such) model\b|^no endpoints found for \S/iu;

const API_PATH_START = String.raw`(?:(?:post|the|endpoint)\s+){0,3}["']?[\w.:/-]{0,120}`;
const OTHER_API_PATH = String.raw`${API_PATH_START}(?:\bv\d\w{0,8}/(?:messages|responses)|:(?:stream)?generateContent)\b`;
const ANY_API_PATH = String.raw`${API_PATH_START}(?:\bv\d\w{0,8}/(?:messages|responses)|\bchat/completions)\b`;

const MODEL_NEEDS_OTHER_API = [
  String.raw`\bmust (?:be (?:called|used|accessed|requested)|use)(?: (?:via|through|with|on|at|using))? ${OTHER_API_PATH}`,
  `(?:^|[.;,:] )(?:please )?(?:use|switch to|call) ${OTHER_API_PATH}`,
  String.raw`\b(?:is|are) (?:only )?(?:served|available|supported|accessible) (?:only )?(?:on|in|at|via|through) ${OTHER_API_PATH}`,
  String.raw`\bmodels?\b.{0,80}\bnot (?:served|available|supported|accessible) (?:on|in|at|via|through) ${ANY_API_PATH}`,
  String.raw`(?:改用|[请請]使用|[请請][调調]用)\s*${OTHER_API_PATH}`,
].map((pattern) => new RegExp(pattern, "iu"));

const NAMES_REQUEST_CONTENT =
  /\b(?:images?|files?|audio|videos?|pdfs?|documents?|attachments?|param(?:eter)?s?|fields?|propert(?:y|ies)|encrypted|reasoning\w*|call_id)\b|\b(?:messages|input|tools)(?:\[|\.)\d/iu;

function needsOtherApi(error: RequestError, reason: string): boolean {
  if (!isOpenCodeInvalidRequest(error)) return false;
  if (refusedSessionFailure("opencode", reason) !== null || REFUSED_CHAT_CONTENT.test(reason)) return false;
  return !NAMES_REQUEST_CONTENT.test(reason) && MODEL_NEEDS_OTHER_API.some((pattern) => pattern.test(reason));
}

const OTHER_API_REASON_LIMIT = 150;

const UNREAD_NOT_FOUND_BODY = /^Provider request failed with HTTP 404\b/u;

const REFUSED_CHAT_CONTENT = /\bwith id\b|\bno endpoints (?:found|available)\b(?! for\b)/iu;

function namesMissingModelOrAddress(error: RequestError, reason: string): boolean {
  if (!isOpenCodeInvalidRequest(error) || !isRecord(error.data) || error.data.status !== 404) return false;
  if (refusedSessionFailure("opencode", reason) !== null || REFUSED_CHAT_CONTENT.test(reason)) return false;
  return UNREAD_NOT_FOUND_BODY.test(reason) || MISSING_ADDRESS.test(reason) || MISSING_MODEL.test(reason);
}

const NOT_FOUND_REASON_LIMIT = 100;

function requestNotFound(detail: string, endpoint: AcpCustomEndpoint | null): string {
  const withoutEndpoint = sourceText("error.provider.opencodeRequestNotFound", { detail });
  if (!endpoint?.host) return withoutEndpoint;
  return userErrorMessage(
    sourceText("error.provider.customEndpointRequestNotFound", {
      provider: endpoint.name,
      host: endpoint.host,
      detail,
    }),
    withoutEndpoint,
  );
}

function requestFailureKey(reason: string) {
  return OPENCODE_REQUEST_FAILURES.find(([, pattern]) => pattern.test(reason))?.[0];
}

function isEndpointAnswer(error: RequestError): boolean {
  if (!isRecord(error.data)) return false;
  const { errorName, status } = error.data;
  if (errorName === "provider.transport") return false;
  return errorName === "provider.internal" || (typeof status === "number" && status >= 400);
}

function openCodeRequestFailure(
  error: unknown,
  detail: string,
  redact: (text: string) => string,
  log: (text: string) => void,
  endpoint: AcpCustomEndpoint | null,
  contextUse: () => AcpContextUse | null,
  refusal: () => AcpProviderRefusal | null,
  offersLowerEffort: boolean,
): string {
  if (isOpenCodeSafetyRefusal(error)) {
    logger.warn("A model provider's safety rules refused an OpenCode turn.", { detail });
    return sourceText("error.provider.opencodeSafetyBlocked");
  }
  if (!(error instanceof RequestError) || error.code !== -32603) return detail;
  const reason = error.message.replace(/^Internal error:\s*/u, "");
  if (isToolLoopRefusal(error)) {
    logger.warn("An OpenCode model refused the input format of a tool.", { reason: redact(reason) });
    return sourceText("error.provider.opencodeToolFormatRefused");
  }
  if (isRecord(error.data) && error.data.errorName === "provider.free-limit")
    return openCodeFreeLimitText(error.data.retryAfterMs);
  if (isRecord(error.data) && error.data.errorName === "provider.go-active")
    return sourceText("error.provider.opencodeFreeLimitWithGo");
  if (!endpoint && isRecord(error.data) && error.data.errorName === "provider.go-access")
    return goRefusal(redact(reason), sourceText("error.provider.opencodeGoRequestRefused"));
  if (/\bapi key has expired\b[\s\S]*\bopencode console\b/iu.test(detail))
    return sourceText("error.provider.opencodeKeyExpired");
  if (isUsageLimitDiagnostic(reason)) return redact(reason);
  if (isImageTooSmallDiagnostic(reason) || isImageTooLargeDiagnostic(reason) || isImageCountDiagnostic(reason))
    return redact(reason);
  if (isUnreadableContentDiagnostic(reason)) {
    log(`OpenCode model refused the chat content: ${reason}`);
    return redact(reason);
  }
  const refusedContent = savedContentRefusal(error, refusal);
  if (refusedContent) {
    logger.warn("An OpenCode model refused the chat content.", { reason: redact(refusedContent) });
    return redact(refusedContent);
  }
  if (isRecord(error.data) && error.data.errorName === "provider.invalid-output")
    return sourceText("error.provider.opencodeIncompleteReply", { detail: shownFailureDetail(redact(reason)) });
  if (isRecord(error.data) && error.data.errorName === "output-limit")
    return outputLimitFailure(endpoint, contextUse, offersLowerEffort);
  if (/\breasoning start before end\b/u.test(reason)) {
    log(`OpenCode could not read the model's reasoning stream: ${reason}`);
    return sourceText("error.provider.opencodeReasoningOverlap");
  }
  if (OPENCODE_OUT_OF_MEMORY.test(reason)) {
    logger.warn("A model server ran out of memory for an OpenCode request.", { reason: redact(reason) });
    return sourceText("error.provider.opencodeOutOfMemory");
  }
  if (isContextTooSmallFailure(reason)) {
    log(`OpenCode request does not fit the model's context window: ${reason}`);
    return contextOverflowText(endpoint);
  }
  if (isModelServerContextFull(reason)) {
    logger.warn("A model server had no free context for an OpenCode request.", { reason: redact(reason) });
    return sourceText("error.provider.modelServerContextFull");
  }
  const thinkingTokens = thinkingTokensOverLimit(reason);
  if (thinkingTokens) {
    logger.warn("A model's thinking does not fit its output limit.", { reason: redact(reason) });
    return endpoint
      ? sourceText("error.provider.customEndpointThinkingLimit", { provider: endpoint.name, tokens: thinkingTokens })
      : sourceText("error.provider.opencodeThinkingLimit", { tokens: thinkingTokens });
  }
  const tokensPerMinute = requestOverTokensPerMinute(reason);
  if (tokensPerMinute) {
    logger.warn("One OpenCode request is larger than the provider's tokens-per-minute limit.", {
      reason: redact(reason),
    });
    return sourceText("error.provider.opencodeTokensPerMinuteTooSmall", tokensPerMinute);
  }
  if (isRequestBodyLimitDiagnostic(reason)) return redact(reason);
  if (NVIDIA_MODEL_NOT_SERVED.test(reason)) {
    log(`The model provider does not serve this model to the account: ${reason}`);
    return sourceText("error.provider.opencodeModelNotServed");
  }
  if (NVIDIA_MODEL_DEGRADED.test(reason))
    return sourceText("error.provider.opencodeProviderFailed", { detail: shownFailureDetail(redact(reason)) });
  const errorName = isRecord(error.data) ? error.data.errorName : undefined;
  const matched = requestFailureKey(reason);
  if (endpoint && matched === "error.provider.opencodeNetwork" && isEndpointAnswer(error))
    return sourceText("error.provider.opencodeProviderFailed", { detail: shownFailureDetail(redact(reason)) });
  const connection = connectionFailure(reason);
  if (
    endpoint?.host &&
    (matched === "error.provider.opencodeNetwork" || (errorName === "provider.transport" && connection !== "unknown"))
  )
    return endpointConnectionFailure(
      { name: endpoint.name, host: endpoint.host },
      reason,
      shownFailureDetail(redact(reason)),
    );
  if (
    matched === "error.provider.opencodeRateLimited" ||
    (matched === undefined && errorName === "provider.rate-limit")
  )
    return openCodeRateLimitText(isRecord(error.data) ? error.data.retryAfterMs : undefined, redact(reason));
  if (needsOtherApi(error, reason)) {
    logger.warn("A model provider serves this model only with another API.", { reason: redact(reason) });
    return sourceText("error.provider.opencodeModelNeedsOtherApi", {
      detail: shownFailureDetail(redact(reason), OTHER_API_REASON_LIMIT),
    });
  }
  if (!matched && namesMissingModelOrAddress(error, reason))
    return requestNotFound(shownFailureDetail(redact(reason), NOT_FOUND_REASON_LIMIT), endpoint);
  const key =
    matched ??
    (errorName === "provider.internal" || errorName === "provider.unknown"
      ? "error.provider.opencodeProviderFailed"
      : errorName === "provider.no-route"
        ? "error.provider.opencodeModelUnavailable"
        : undefined);
  if (!key) return errorName === "provider.quota" ? redact(reason) : detail;
  return sourceText(key, { detail: shownFailureDetail(redact(reason)) });
}

function isGenericOpenCodeRefusal(error: unknown, message: string, detail: string): boolean {
  return (
    error instanceof RequestError &&
    error.code === -32603 &&
    isRecord(error.data) &&
    error.data.errorName === "provider.invalid-request" &&
    (message === detail ||
      (sourceTextValues(message, "error.provider.opencodeProviderFailed") !== null &&
        requestFailureKey(error.message) !== "error.provider.opencodeNetwork" &&
        !OPENCODE_PROVIDER_OUTAGE.test(error.message) &&
        !NVIDIA_MODEL_DEGRADED.test(error.message)))
  );
}

const OPENCODE_ERROR_CAUSES: Readonly<Record<string, CauseCode>> = {
  "provider.auth": "authentication",
  "provider.rate-limit": "rate_limit",
  "provider.free-limit": "usage_limit",
  "provider.go-active": "usage_limit",
  "provider.go-limit": "usage_limit",
  "provider.chatgpt-limit": "usage_limit",
  "provider.quota": "usage_limit",
  "provider.budget-limit": "usage_limit",
  "provider.model-budget-limit": "usage_limit",
  "provider.transport": "network",
  "provider.timeout": "timeout",
  "provider.internal": "provider_unavailable",
  "provider.invalid-output": "provider_internal_error",
  "output-limit": "provider_internal_error",
  "provider.invalid-request": "invalid_request",
  "provider.unsupported-operation": "invalid_request",
  "provider.no-route": "model_not_found",
  "permission.rejected": "permission",
  ServiceUnavailableError: "provider_unavailable",
  SseError: "provider_internal_error",
};

const OPENCODE_FREE_LIMITS: ReadonlySet<unknown> = new Set(["provider.free-limit", "provider.go-active"]);

const OPENCODE_PLAN_LIMITS: ReadonlySet<unknown> = new Set([
  ...OPENCODE_FREE_LIMITS,
  "provider.go-limit",
  "provider.budget-limit",
]);

function isOpenCodePlanLimit(error: unknown): boolean {
  return error instanceof RequestError && isRecord(error.data) && OPENCODE_PLAN_LIMITS.has(error.data.errorName);
}

function openCodeFreeLimitResetsAt(error: unknown): number | null {
  if (!(error instanceof RequestError) || !isRecord(error.data) || !OPENCODE_FREE_LIMITS.has(error.data.errorName))
    return null;
  const delay = error.data.retryAfterMs;
  if (typeof delay !== "number" || shownLimitWait(delay, FREE_LIMIT_LONGEST_RESET_MS) === null) return null;
  return Math.ceil((Date.now() + delay) / 1_000);
}

function openCodeFailureCause(error: unknown, endpoint: AcpCustomEndpoint | null): CauseCode | null {
  if (!(error instanceof RequestError)) return null;
  if (isKeylessEndpointRefusal(error, endpoint)) return "authentication";
  if (isOpenCodeSafetyRefusal(error)) return "content_blocked";
  if (isToolLoopRefusal(error)) return "invalid_request";
  if (NVIDIA_MODEL_NOT_SERVED.test(error.message)) return "model_not_found";
  if (NVIDIA_MODEL_DEGRADED.test(error.message)) return "provider_unavailable";
  if (!isRecord(error.data)) return null;
  const name = error.data.errorName;
  return typeof name === "string" && Object.hasOwn(OPENCODE_ERROR_CAUSES, name)
    ? (OPENCODE_ERROR_CAUSES[name] ?? null)
    : null;
}

function isOpenCodeEffortGone(error: unknown): boolean {
  return (
    error instanceof RequestError &&
    error.code === -32603 &&
    isRecord(error.data) &&
    error.data.errorName === "provider.no-route" &&
    /^(?:Internal error: )?Variant unavailable for /u.test(error.message)
  );
}

const OPENCODE_CALL_NAMES_SESSION_SINCE = "2.0.0";
const OPENCODE_REPLY_COUNTS_WHOLE_TURN_SINCE = "2.0.0";
const OPENCODE_DEFAULT_CONTEXT_WINDOW = 200_000;

export const OPENCODE_ACP_FLAVOR: AcpFlavor = {
  detachedHelper: (args) => args.includes("serve") && args.includes("--stdio"),
  sessionEffortGone: isOpenCodeEffortGone,
  toolPlan: (name, update) =>
    name === "todowrite" && update.status === "completed" ? acpToolPlanSteps(update.rawOutput) : null,
  sessionNotFound: (error, sessionId) =>
    error.code === -32602
      ? isRecord(error.data) &&
        error.data.sessionId === sessionId &&
        (error.message === `Invalid params: session not found: ${sessionId}` ||
          (typeof error.data.cwd === "string" &&
            error.message === `Invalid params: session ${sessionId} does not belong to cwd: ${error.data.cwd}`))
      : null,
  turnFailure: (
    error,
    detail,
    redact,
    log,
    model,
    endpoint,
    savedKey,
    providerKeyStored,
    _label,
    refusal,
    savedKeyShadowed,
    _answer,
    contextUse,
    offersLowerEffort,
  ) => {
    const authRequired = openCodeAuthRequired(
      error,
      model,
      endpoint,
      savedKey,
      providerKeyStored,
      () => savedRefusal(refusal, "provider.auth"),
      savedKeyShadowed,
      redact,
    );
    if (authRequired) return authRequired;
    if (OPENCODE_CREDENTIALS_REJECTED.test(detail))
      return sourceText("error.provider.opencodeCredentialsRejected", {
        detail: shownFailureDetail(detail.replace(/^RequestError:\s*Internal error:\s*/u, "")),
      });
    if (isOpenCodeEventTooLarge(error)) return sourceText("error.provider.opencodeEventTooLarge");
    if (isOpenCodeServiceFailure(error) || isOpenCodeInternalFailure(error) || isOpenCodeServerLost(error))
      return sourceText("error.provider.opencodeServiceFailure");
    if (isOpenCodeStorageFailure(error)) {
      logger.warn("OpenCode could not write its session storage.", { detail: redact(detail) });
      return sourceText("error.provider.opencodeStorageFailure");
    }
    if (!endpoint && isOpenCodeConnectionClosed(error, detail)) {
      logger.warn("The model provider closed the OpenCode connection before it answered.", { detail: redact(detail) });
      return sourceText("error.provider.opencodeConnectionClosed", {
        detail: shownFailureDetail(detail.replace(/^RequestError:\s*Internal error:\s*/u, "")),
      });
    }
    if (endpoint && isReasoningEffortRefusal(error)) {
      logger.warn("A custom endpoint refused the reasoning effort.", { detail });
      const levels = chineseAcceptedEfforts(error.message) ?? acceptedEfforts(error.message);
      return levels.length > 0
        ? sourceText("error.provider.customEndpointEffortNeeded", {
            levels: levels.join(", "),
            provider: endpoint.name,
          })
        : sourceText("error.provider.customEndpointEffortRefused", { provider: endpoint.name });
    }
    return openCodeRequestFailure(error, detail, redact, log, endpoint, contextUse, refusal, offersLowerEffort);
  },
  shownFailure: openCodeShownFailure,
  failureCause: (error, _answer, endpoint) => openCodeFailureCause(error, endpoint),
  planLimit: isOpenCodePlanLimit,
  planLimitResetsAt: openCodeFreeLimitResetsAt,
  limitRetryAfter: (error) =>
    error instanceof RequestError && isRecord(error.data)
      ? limitRetryAfter(error.data.errorName, error.data.retryAfterMs)
      : {},
  continuesAfterWork: (error) =>
    error instanceof RequestError && isRecord(error.data) && error.data.errorName === "output-limit",
  refusedRequest: isGenericOpenCodeRefusal,
  keepsFailureCause: isOpenCodeNotFoundRequest,
  serverLost: isOpenCodeServerLost,
  startUnreachable: (error) =>
    isOpenCodeServerLost(error) ? sourceText("error.provider.opencodeLocalServiceBlocked") : null,
  emptyAnswerFailure: ({ reasoned }) =>
    sourceText(reasoned ? "error.provider.opencodeReasoningWithoutAnswer" : "error.provider.opencodeNoAnswer"),
  emptyReasonedReply: /^[\p{Terminal_Punctuation}\p{Dash_Punctuation}…]{1,5}$/u,
  textToolCallFailure: (answer, ranTool) => {
    const reply = withoutLeftoverToolTags(answer);
    const failed = reply.trim() ? endsWithToolCall(reply) || isJsonToolCall(reply) : answer.trim() !== "" && !ranTool;
    return failed ? sourceText("error.provider.opencodeToolCallsAsText") : null;
  },
  withoutLeftoverToolTags,
  withoutToolCallEnding,
  answerToolCall: {
    mayStart: (prefix) => mayStartJsonToolCall(prefix) || mayStartToolText(prefix),
    whole: isJsonToolCall,
  },
  stillStarting: isOpenCodeStarting,
  retryableSessionSetupFailure: (error, detail) => {
    if (OPENCODE_CREDENTIALS_REJECTED.test(detail)) return null;
    if (isOpenCodeStorageFailure(error, /\bdatabase is locked\b/u))
      return sourceText("error.provider.opencodeStorageFailure");
    if (!isOpenCodeInternalFailure(error)) return null;
    const cause = openCodeFailureCause(error, null);
    return cause === null || cause === "provider_unavailable"
      ? sourceText("error.provider.opencodeServiceFailure")
      : null;
  },
  restoreFailure: (error, method) => {
    if (method === "resume" && isOpenCodeStarting(error)) return "wait-for-start";
    return isOpenCodeServiceFailure(error) ? "list-sessions" : null;
  },
  keepModelsOnRefreshFailure: true,
  partialModelsAtStart: true,
  loadingRefusalMs: OPENCODE_LOADING_REFUSAL_MS,
  modelNotOffered: (error) => error.code === -32602 && isRecord(error.data) && typeof error.data.modelId === "string",
  unlistedModelReloadsListSince: "2.0.0",
  streamAnswerBeforePromptReturns: true,
  thoughtsInsideAnswer: true,
  thoughtPartIds: /:reasoning:\d+$/u,
  leadingTaggedThoughts: true,
  unsentBackgroundTurns: true,
  steeringTellsRunningTurn: true,
  backgroundJobTurns: true,
  backgroundTurnsSentSince: { tasks: "2.4.0", jobs: "2.6.7" },
  contextCompaction: "events",
  usageOnlyAtTurnEnd: true,
  reopenKeepsPrompts: true,
  keepsFailedPrompts: true,
  modelRetryUpdate: isOpenCodeTimeoutRetry,
  modelStallFactor: openCodeHeaderWaitFactor,
  retryUpdate: openCodeRetryUpdate,
  attemptRetry: isOpenCodeAttemptRetry,
  finishedCompaction: openCodeFinishedCompaction,
  compactionNoOp: isOpenCodeCompactionNoOp,
  messagePerId: true,
  mcpServersPerDirectory: true,
  sessionProcessesBefore: OPENCODE_CALL_NAMES_SESSION_SINCE,
  estimatedContext: {
    agentBefore: OPENCODE_REPLY_COUNTS_WHOLE_TURN_SINCE,
    windowTokens: OPENCODE_DEFAULT_CONTEXT_WINDOW,
  },
  mcpConnectLimitMs: 30_000,
  mcpConnectsOneByOnePerUrl: { acrossFoldersBefore: "2.5.0" },
  openToolStallMs: 30 * 60_000,
  runsCommand: runsOpenCodeCommand,
  relayStdioMcpServers: true,
  toolLoopRefusal: { refused: isToolLoopRefusal, sentBefore: "2.0.0" },
  computerUseSessionProcesses: true,
  childSessionUpdates: true,
  promptMediaBase64Bytes: OPENCODE_PROMPT_MEDIA_BASE64_BYTES,
};
