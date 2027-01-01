import {
  type AgentRuntimeSnapshot,
  type AgentTasksSnapshot,
  agentProviderName,
  isAgentProvider,
  type ServerSummary,
} from "@openbot/contracts/ipc";
import { matchingSourceKeys } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { redactText } from "@openbot/logging";
import { currentText } from "@openbot/ui/text";
import { userErrorKeepsDetails } from "@openbot/user-errors";
import { serverCanAdminister } from "../servers/server-capabilities";

const COMPACTION_RETRY_NOTICE_KEY = "error.backend.contextCompactionRetrying";

const RETRY_NOTICE_KEYS: ReadonlySet<string> = new Set([
  COMPACTION_RETRY_NOTICE_KEY,
  "error.backend.providerRetrying",
  "error.backend.providerRetryingNetwork",
  "error.backend.providerRetryingTimeout",
  "error.backend.providerRetryingRateLimited",
  "error.backend.providerRetryingServerError",
  "error.backend.providerRetryingSignIn",
  "error.backend.providerRetryingLargeContext",
  "error.backend.providerModelAtCapacity",
  "error.backend.turnStartUnconfirmed",
]);

const WAITING_NOTICE_KEYS: ReadonlySet<string> = new Set([
  "error.agent.lowMemory",
  "error.agent.lowMemoryServer",
  "error.agent.lowMemoryComputer",
]);

const REROUTE_NOTICE_KEYS: ReadonlySet<string> = new Set([
  "error.backend.providerModelRerouted",
  "error.backend.providerModelReroutedCyber",
]);

const MCP_WAIT_KEYS: ReadonlySet<string> = new Set([
  "error.backend.mcpServerRateLimitedInProvider",
  "error.backend.mcpServerTimedOutInProvider",
  "error.backend.mcpServerUnavailableInProvider",
]);

export function mcpFailureFixableInMarketplace(message: string): boolean {
  return !matchingSourceKeys(message.trim()).some((sourceKey) => MCP_WAIT_KEYS.has(sourceKey));
}

export function mcpToolsLeftOut(message: string): boolean {
  return matchingSourceKeys(message.trim()).includes("error.backend.mcpServerToolsLeftOut");
}

const COMPACTION_REFUSAL_KEYS: ReadonlySet<string> = new Set([
  "error.backend.contextCompactionRefused",
  "error.backend.contextCompactionRefusedStopped",
  "error.provider.codexCompactionRefused",
  "error.provider.codexCompactionRestarted",
  "error.provider.codexChatStopped",
  "error.provider.codexConversationStopped",
  "error.provider.codexLinkedChatStopped",
]);

export function isCompactionRefusal(message: string): boolean {
  return matchingSourceKeys(message.trim()).some((sourceKey) => COMPACTION_REFUSAL_KEYS.has(sourceKey));
}

const ERRORS_KEPT_THROUGH_NEXT_TURN: ReadonlySet<string> = new Set([
  "pending_runtime_switch_failed",
  "codex_tool_host_missing",
]);

function isRetryNotice(message: string): boolean {
  return matchingSourceKeys(message.trim()).some((sourceKey) => RETRY_NOTICE_KEYS.has(sourceKey));
}

function isWaitingNotice(message: string): boolean {
  return matchingSourceKeys(message.trim()).some((sourceKey) => WAITING_NOTICE_KEYS.has(sourceKey));
}

function isRerouteNotice(message: string): boolean {
  return matchingSourceKeys(message.trim()).some((sourceKey) => REROUTE_NOTICE_KEYS.has(sourceKey));
}

export function isWarningNotice(message: string): boolean {
  return isRetryNotice(message) || isRerouteNotice(message);
}

function isCompactionRetryNotice(message: string): boolean {
  return matchingSourceKeys(message.trim()).includes(COMPACTION_RETRY_NOTICE_KEY);
}

const SEEN_TURN_LIMIT = 1_000;

interface StartedTurn {
  agentId: string;
  turnId: string;
}

export function runningThreadTurns({ agentId, tasks }: AgentTasksSnapshot): StartedTurn[] {
  return tasks.flatMap(({ activeTurnId }) => (activeTurnId ? [{ agentId, turnId: activeTurnId }] : []));
}

export function createTurnErrorBanners() {
  const retryNotices = new Map<string, string>();
  const waitingNotices = new Map<string, string>();
  const errors = new Map<string, string>();
  const errorsBeforeTurn = new Map<string, string>();
  const compactions = new Map<string, { running: boolean; mainCompactionId: string | undefined }>();
  const compactionNotices = new Map<
    string,
    { readable: string; seenRunning: boolean; mainCompactionBefore: string | undefined }
  >();
  const keptThroughNextTurn = new Set<string>();
  const seenTurns = new Set<string>();
  function clearNotice<Run extends { message: string }>(
    notices: Map<string, string>,
    key: string,
    setErrors: BannerUpdate<string>,
    setRuns: BannerUpdate<Run>,
  ): void {
    const notice = notices.get(key);
    if (notice === undefined) return;
    notices.delete(key);
    if (errors.get(key) === notice) errors.delete(key);
    setErrors((current) => (current[key] === notice ? withoutBanner(current, key) : current));
    setRuns((current) => (current[key]?.message === notice ? withoutBanner(current, key) : current));
  }
  return {
    forgetErrors(): void {
      errors.clear();
      errorsBeforeTurn.clear();
    },
    userClosedReroute(key: string, message: string, readable: string, shown: string | undefined): boolean {
      return shown === undefined && errors.get(key) === readable && isRerouteNotice(message);
    },
    noteError(key: string, message: string, readable: string, code?: string): void {
      errors.set(key, readable);
      errorsBeforeTurn.delete(key);
      if (code !== undefined && ERRORS_KEPT_THROUGH_NEXT_TURN.has(code)) keptThroughNextTurn.add(key);
      else keptThroughNextTurn.delete(key);
      const compactionNotice = isCompactionRetryNotice(message);
      if (isRetryNotice(message) && !compactionNotice) retryNotices.set(key, readable);
      else retryNotices.delete(key);
      if (isWaitingNotice(message)) waitingNotices.set(key, readable);
      else waitingNotices.delete(key);
      if (!compactionNotice) {
        compactionNotices.delete(key);
        return;
      }
      const compaction = compactions.get(key);
      compactionNotices.set(key, {
        readable,
        seenRunning: compaction?.running ?? false,
        mainCompactionBefore: compaction?.running ? undefined : compaction?.mainCompactionId,
      });
    },
    clearAfterCompaction<Run extends { message: string }>(
      snapshot: AgentRuntimeSnapshot,
      keyOf: (agentId: string) => string,
      setErrors: BannerUpdate<string>,
      setRuns: BannerUpdate<Run>,
    ): void {
      if (snapshot.contextStates === undefined) return;
      const running = new Set<string>();
      for (const state of [...snapshot.contextStates, ...(snapshot.threadContextStates ?? [])])
        if (state.compaction?.status === "running") running.add(keyOf(state.agentId));
      const mainCompactionIds = new Map(
        snapshot.contextStates.map((state) => [keyOf(state.agentId), state.compaction?.id] as const),
      );
      for (const agent of snapshot.agents) {
        const key = keyOf(agent.id);
        const compaction = { running: running.has(key), mainCompactionId: mainCompactionIds.get(key) };
        compactions.set(key, compaction);
        const notice = compactionNotices.get(key);
        if (!notice) continue;
        if (compaction.running) {
          notice.seenRunning = true;
          continue;
        }
        const newerCompactionEnded =
          compaction.mainCompactionId !== undefined && compaction.mainCompactionId !== notice.mainCompactionBefore;
        if (!notice.seenRunning && !newerCompactionEnded) continue;
        compactionNotices.delete(key);
        if (errors.get(key) === notice.readable) errors.delete(key);
        setErrors((current) => (current[key] === notice.readable ? withoutBanner(current, key) : current));
        setRuns((current) => (current[key]?.message === notice.readable ? withoutBanner(current, key) : current));
      }
    },
    clearAtNewTurn<Run extends { message: string }>(
      turns: readonly StartedTurn[],
      keyOf: (agentId: string) => string,
      setErrors: BannerUpdate<string>,
      setRuns: BannerUpdate<Run>,
    ): void {
      for (const { agentId, turnId } of turns) {
        if (seenTurns.has(turnId)) continue;
        seenTurns.add(turnId);
        const [oldest] = seenTurns;
        if (oldest !== undefined && seenTurns.size > SEEN_TURN_LIMIT) seenTurns.delete(oldest);
        clearNotice(waitingNotices, keyOf(agentId), setErrors, setRuns);
      }
    },
    noteTurnStarted(key: string): void {
      if (keptThroughNextTurn.delete(key)) return;
      const error = errors.get(key);
      if (error !== undefined) errorsBeforeTurn.set(key, error);
    },
    clearAfterOutput<Run extends { message: string }>(
      key: string,
      setErrors: BannerUpdate<string>,
      setRuns: BannerUpdate<Run>,
    ): void {
      clearNotice(retryNotices, key, setErrors, setRuns);
    },
    clearAtTurnEnd<Run extends { message: string }>(
      key: string,
      newerTurnSucceeded: boolean,
      setErrors: BannerUpdate<string>,
      setRuns: BannerUpdate<Run>,
    ): void {
      const stale = new Set<string>();
      const notice = retryNotices.get(key);
      if (notice !== undefined) stale.add(notice);
      retryNotices.delete(key);
      const earlierError = newerTurnSucceeded ? errorsBeforeTurn.get(key) : undefined;
      if (earlierError !== undefined) {
        stale.add(earlierError);
        errorsBeforeTurn.delete(key);
        if (errors.get(key) === earlierError) errors.delete(key);
      }
      if (stale.size === 0) return;
      setErrors((current) => (stale.has(current[key] ?? "") ? withoutBanner(current, key) : current));
      setRuns((current) => (stale.has(current[key]?.message ?? "") ? withoutBanner(current, key) : current));
    },
  };
}

type BannerUpdate<T> = (update: (current: Record<string, T>) => Record<string, T>) => unknown;

function withoutBanner<T>(banners: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = banners;
  return rest;
}

const ERROR_DESCRIPTION_LIMIT = 300;
const ERROR_DETAILS_LIMIT = 2_000;
const ERROR_TOAST_DEDUPE_MS = 30_000;
const ERROR_TOAST_CACHE_LIMIT = 200;
const lastErrorToastAt = new Map<string, number>();

function canSetMaxOutput(server: ServerSummary | undefined): boolean {
  return (
    serverCanAdminister(server, "custom-provider-edit-v1") &&
    serverCanAdminister(server, "custom-provider-model-settings-v1")
  );
}

export function desktopAgentError(message: string, server: ServerSummary | undefined): string {
  return server ? agentErrorForServer(message, server) : message;
}

export function agentErrorForServer(message: string, server: ServerSummary | undefined): string {
  if (canSetMaxOutput(server)) return message;
  const keys = matchingSourceKeys(message.trim());
  if (keys.includes("error.provider.opencodeOutputLimitEndpoint"))
    return sourceText("error.provider.opencodeOutputLimit");
  if (keys.includes("error.provider.opencodeOutputLimitEndpointNoLowerEffort"))
    return sourceText("error.provider.opencodeOutputLimitNoLowerEffort");
  return message;
}

export function readableAgentError(message: string): string {
  const { t, errorMessage } = currentText();
  const readable = errorMessage(message, t("agent.error.continueFailed"));
  if (readable.length <= ERROR_DESCRIPTION_LIMIT) return readable;
  return `${readable.slice(0, ERROR_DESCRIPTION_LIMIT - 1).trimEnd()}…`;
}

export function agentErrorDetails(message: string, readable: string): string | null {
  const { t } = currentText();
  const raw = message.trim();
  if (!raw || (readable !== t("agent.error.continueFailed") && !userErrorKeepsDetails(raw))) return null;
  return redactText(raw).slice(0, ERROR_DETAILS_LIMIT);
}

export function providerErrorTitle(code: string): string {
  const { t } = currentText();
  if (code === "agent_folder_held") return t("agent.error.folderHeld");
  const provider = code.split("_", 1)[0];
  return isAgentProvider(provider)
    ? t("agent.error.providerNamed", { provider: agentProviderName(provider) })
    : t("agent.error.provider");
}

export function claimErrorToast(text: string): boolean {
  const now = Date.now();
  for (const [key, timestamp] of lastErrorToastAt) {
    if (timestamp + ERROR_TOAST_DEDUPE_MS < now) lastErrorToastAt.delete(key);
    else break;
  }
  if ((lastErrorToastAt.get(text) ?? 0) + ERROR_TOAST_DEDUPE_MS >= now) return false;
  lastErrorToastAt.delete(text);
  lastErrorToastAt.set(text, now);
  while (lastErrorToastAt.size > ERROR_TOAST_CACHE_LIMIT) {
    const oldest = lastErrorToastAt.keys().next().value;
    if (oldest === undefined) break;
    lastErrorToastAt.delete(oldest);
  }
  return true;
}
