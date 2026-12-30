import { agentProviderName, isAgentProvider } from "../agent-providers";
import { expandChatTagReferences } from "../chat-tag-references";
import { type AgentEvent, isAgentEvent } from "../ipc-agent-events";
import { isTeamRealtimeEvent, type TeamRealtimeEvent } from "../ipc-team-host";
import { copyJsonValue } from "../json-value";
import { isBoolean, isDynamicRecord, isNumber, isString } from "../runtime-values";
import { withRuntimeSnapshotBackgroundWork } from "./agent-background-work-v1";
import { withRuntimeSnapshotChannelTurns } from "./agent-channel-turns-v1";
import { withAgentErrorLink } from "./agent-error-link-v1";
import { withEventAgentPendingRuntimes } from "./agent-pending-runtime-v1";
import { withRuntimeSnapshotPlanSteps } from "./agent-plan-steps-v1";
import { withEventAgentSetupGuide } from "./agent-setup-guide-v1";
import { withRuntimeSnapshotSilentTurns } from "./agent-silent-turns-v1";
import { withAgentTurnRetry } from "./agent-turn-retry-v1";
import { withRuntimeSnapshotWorkingAgents } from "./agent-working-list-v1";
import { restoreBrowserSecretMetadata } from "./browser-secret-v1";
import { restoreBrowserTakeoverReason } from "./browser-sign-in-v1";
import { restoreBrowserVaultSkip } from "./browser-vault-skip-v1";
import { withRuntimeSnapshotContextUsage } from "./context-usage-v1";
import { withConversationDeltaItemType } from "./conversation-delta-item-type-v1";
import { eventConversationKey, withConversationPlans } from "./conversation-plan-v4";
import { withConversationSenders } from "./conversation-sender-v5";
import {
  copyToWireAgentKeys,
  copyToWireAgentKeysForPath,
  toCurrentAgentKeys,
  toCurrentAgentKeysObjectForPath,
  toWireAgentKeys,
} from "./current-agent-keys";
import { withConversationMemoryChanges } from "./memory-changes-v1";
import { eventHasPromptQuestions, withEventPromptMultiSelect } from "./prompt-multi-select-v1";
import { withQueueEventHold } from "./queue-hold-v1";
import { withQueueEventWelcome } from "./queue-welcome-v1";
import { teamRoutePathname } from "./route-pathname";
import { withConversationSubagents } from "./subagents-v1";
import { withConversationTurnStarts } from "./turn-started-at-v1";
import { withConversationUiBlocks } from "./ui-blocks-v1";
import { withUsageEventGroups } from "./usage-groups-v1";
import { withUsageEventMoney } from "./usage-money-v1";
import { withUsageEventReadFailedReason } from "./usage-read-failed-reason-v1";
import { withUsageEventReadFailed } from "./usage-read-failed-v1";
import { withUsageEventTertiary } from "./usage-tertiary-v1";
import {
  decodeTeamProtocolV8BaseEvent,
  decodeTeamProtocolV8BaseHttpRequest,
  decodeTeamProtocolV8BaseHttpResponse,
  type TeamProtocolV8BaseEventDecodeResult,
  type TeamProtocolV8BaseJsonObject,
  type TeamProtocolV8BaseJsonValue,
} from "./v8-base";
import { withConversationVideoGeneration } from "./video-generation-v1";

export type TeamProtocolV8BaseCurrentEventDecodeResult =
  | { kind: "known"; event: AgentEvent | TeamRealtimeEvent }
  | Exclude<TeamProtocolV8BaseEventDecodeResult, { kind: "known" }>;

export function decodeTeamProtocolV8BaseCurrentEvent(value: unknown): TeamProtocolV8BaseCurrentEventDecodeResult {
  if (isDynamicRecord(value) && value.type === "turn-progress") {
    const wireValue: TeamProtocolV8BaseJsonValue = copyJsonValue(value);
    const current = toCurrentAgentKeys(wireValue);
    return isAgentEvent(current) ? { kind: "known", event: current } : { kind: "invalid", type: value.type };
  }
  if (isDynamicRecord(value) && value.type === "conversation-delta") {
    if (
      !isString(value.botId) ||
      !isString(value.threadId) ||
      !isString(value.turnId) ||
      !isString(value.messageId) ||
      !isString(value.delta) ||
      !isString(value.createdAt) ||
      !isNumber(value.revision) ||
      !Number.isFinite(value.revision)
    )
      return { kind: "invalid", type: value.type };
    let current: TeamProtocolV8BaseJsonValue = {
      type: "conversation-delta",
      agentId: value.botId,
      threadId: value.threadId,
      turnId: value.turnId,
      messageId: value.messageId,
      delta: value.delta,
      createdAt: value.createdAt,
      revision: value.revision,
    };
    try {
      current = withConversationDeltaItemType(current, value);
    } catch {
      return { kind: "invalid", type: value.type };
    }
    return isAgentEvent(current) ? { kind: "known", event: current } : { kind: "invalid", type: value.type };
  }
  const decoded = decodeTeamProtocolV8BaseEvent(value);
  if (decoded.kind !== "known") return decoded;
  let current: unknown;
  try {
    const decodedValue = withRuntimeSnapshotChannelTurns(
      withRuntimeSnapshotSilentTurns(
        withRuntimeSnapshotWorkingAgents(withEventAgentSetupGuide(copyJsonValue(decoded.event), value), value),
        value,
      ),
      value,
    );
    current = withEventPromptMultiSelect(
      withEventConversationPlans(
        restoreBrowserVaultSkip(
          restoreBrowserTakeoverReason(
            restoreBrowserSecretMetadata(
              toCurrentAgentKeys(
                withQueueEventHold(
                  withEventAgentPendingRuntimes(
                    withUsageEventMoney(
                      withUsageEventReadFailedReason(
                        withUsageEventReadFailed(
                          withUsageEventGroups(
                            withUsageEventTertiary(
                              withRuntimeSnapshotPlanSteps(
                                withRuntimeSnapshotBackgroundWork(
                                  withRuntimeSnapshotContextUsage(
                                    withConversationDeltaItemType(
                                      withAgentTurnRetry(withAgentErrorLink(decodedValue, value), value),
                                      value,
                                    ),
                                    value,
                                  ),
                                  value,
                                ),
                                value,
                              ),
                              value,
                            ),
                            value,
                          ),
                          value,
                        ),
                        value,
                      ),
                      value,
                    ),
                    value,
                  ),
                  value,
                ),
              ),
              value,
            ),
            value,
          ),
          value,
        ),
        value,
        value,
        value,
        value,
        value,
        value,
      ),
      value,
    );
  } catch {
    return { kind: "invalid", type: decoded.event.type };
  }
  return isAgentEvent(current) || isTeamRealtimeEvent(current)
    ? { kind: "known", event: current }
    : { kind: "invalid", type: decoded.event.type };
}

export interface TeamProtocolV8EventEncodeOptions {
  preserveSemanticTags?: boolean;
  preserveBrowserSecrets?: boolean;
  browserSignIn?: boolean;
  browserVaultSkip?: boolean;
  uiBlocks?: boolean;
  subagents?: boolean;
  promptMultiSelect?: boolean;
  videoGeneration?: boolean;
  contextUsage?: boolean;
  backgroundWork?: boolean;
  planSteps?: boolean;
  workingAgents?: boolean;
  silentTurns?: boolean;
  channelTurns?: boolean;
  usageTertiary?: boolean;
  usageGroups?: boolean;
  usageReadFailed?: boolean;
  usageReadFailedReason?: boolean;
  usageMoney?: boolean;
  agentPendingRuntime?: boolean;
  agentSetupGuide?: boolean;
  memoryChanges?: boolean;
  turnStartedAt?: boolean;
  queueHold?: boolean;
  queueHoldSignIn?: boolean;
  queueHoldWork?: boolean;
  queueWelcome?: boolean;
  errorLink?: boolean;
  turnRetry?: boolean;
  signInRetry?: boolean;
  deltaItemType?: boolean;
}

export function encodeTeamProtocolV8BaseCurrentEvent(
  event: AgentEvent | TeamRealtimeEvent,
  options: TeamProtocolV8EventEncodeOptions = {},
): string | null {
  const encoded = encodeTeamProtocolV8BaseEventOutput(event, options);
  return encoded === null ? null : JSON.stringify(encoded);
}

export function encodeTeamProtocolV8BaseCurrentEventValue(
  event: AgentEvent | TeamRealtimeEvent,
  options: TeamProtocolV8EventEncodeOptions = {},
): TeamProtocolV8BaseJsonValue | null {
  return encodeTeamProtocolV8BaseEventOutput(event, options);
}

function encodeTeamProtocolV8BaseEventOutput(
  event: AgentEvent | TeamRealtimeEvent,
  options: TeamProtocolV8EventEncodeOptions,
): TeamProtocolV8BaseJsonValue | null {
  if (event.type === "turn-progress") {
    const { retry, ...progress } = event;
    const sent = options.turnRetry === true && retry !== undefined ? { ...progress, retry } : progress;
    return copyToWireAgentKeys(sent);
  }
  if (event.type === "conversation-delta") {
    if (
      !isString(event.agentId) ||
      !isString(event.threadId) ||
      !isString(event.turnId) ||
      !isString(event.messageId) ||
      !isString(event.delta) ||
      !isString(event.createdAt) ||
      !isNumber(event.revision) ||
      !Number.isFinite(event.revision)
    )
      return null;
    const wire: TeamProtocolV8BaseJsonObject = {
      type: "conversation-delta",
      botId: event.agentId,
      threadId: event.threadId,
      turnId: event.turnId,
      messageId: event.messageId,
      delta: event.delta,
      createdAt: event.createdAt,
      revision: event.revision,
    };
    return options.deltaItemType === true ? withConversationDeltaItemType(wire, event, true) : wire;
  }
  const hasConversation = eventConversationKey(event.type) !== null;
  const promptMultiSelect = options.promptMultiSelect === true && eventHasPromptQuestions(event.type);
  const errorLink = options.errorLink === true && event.type === "error";
  const turnRetry = options.turnRetry === true && event.type === "error";
  const needsCurrentValue =
    event.type === "status" ||
    promptMultiSelect ||
    errorLink ||
    turnRetry ||
    (hasConversation &&
      Boolean(
        options.uiBlocks ||
          options.subagents ||
          options.videoGeneration ||
          options.memoryChanges ||
          options.turnStartedAt,
      ));
  let currentValue: TeamProtocolV8BaseJsonValue | null = null;
  let wireValue: TeamProtocolV8BaseJsonValue;
  if (needsCurrentValue) {
    const eventValue: TeamProtocolV8BaseJsonValue = copyJsonValue(event);
    currentValue =
      isDynamicRecord(eventValue) && event.type === "status" && eventValue.status !== undefined
        ? { ...eventValue, status: withProviderDisplayNames(eventValue.status) }
        : eventValue;
    wireValue = toWireAgentKeys(currentValue);
  } else {
    wireValue = copyToWireAgentKeys(event);
  }
  const downconvertedValue = options.preserveSemanticTags ? wireValue : downconvertCurrentTags(wireValue);
  const decoded = decodeTeamProtocolV8BaseEvent(downconvertedValue);
  if (decoded.kind !== "known") return null;
  const isBrowserTakeover = event.type === "browser-takeover-requested" || event.type === "runtime-snapshot";
  const preserveBrowserSecrets = options.preserveBrowserSecrets === true && isBrowserTakeover;
  const browserSignIn = options.browserSignIn === true && isBrowserTakeover;
  const browserVaultSkip = options.browserVaultSkip === true && isBrowserTakeover;
  const contextUsage = options.contextUsage === true && event.type === "runtime-snapshot";
  const backgroundWork = options.backgroundWork === true && event.type === "runtime-snapshot";
  const planSteps = options.planSteps === true && event.type === "runtime-snapshot";
  const workingAgents = options.workingAgents === true && event.type === "runtime-snapshot";
  const silentTurns = options.silentTurns === true && event.type === "runtime-snapshot";
  const channelTurns = options.channelTurns === true && event.type === "runtime-snapshot";
  const usageTertiary = options.usageTertiary === true && event.type === "usage-changed";
  const usageGroups = options.usageGroups === true && event.type === "usage-changed";
  const usageReadFailed = options.usageReadFailed === true && event.type === "usage-changed";
  const usageMoney = options.usageMoney === true && event.type === "usage-changed";
  const pendingRuntime = options.agentPendingRuntime === true && event.type === "agents-changed";
  const setupGuide = options.agentSetupGuide === true && event.type === "agents-changed";
  const queueHold = options.queueHold === true && event.type === "queue-changed";
  const queueWelcome = options.queueWelcome === true && event.type === "queue-changed";
  const projected: TeamProtocolV8BaseJsonValue = decoded.event;
  if (
    !preserveBrowserSecrets &&
    !browserSignIn &&
    !browserVaultSkip &&
    !hasConversation &&
    !promptMultiSelect &&
    !contextUsage &&
    !backgroundWork &&
    !planSteps &&
    !workingAgents &&
    !silentTurns &&
    !channelTurns &&
    !usageTertiary &&
    !usageGroups &&
    !usageReadFailed &&
    !usageMoney &&
    !pendingRuntime &&
    !setupGuide &&
    !queueHold &&
    !queueWelcome &&
    !errorLink &&
    !turnRetry
  )
    return projected;
  const withPlans = hasConversation
    ? withEventConversationPlans(
        projected,
        wireValue,
        options.uiBlocks ? currentValue : null,
        options.subagents ? currentValue : null,
        options.videoGeneration ? currentValue : null,
        options.memoryChanges ? currentValue : null,
        options.turnStartedAt ? currentValue : null,
      )
    : projected;
  const withMultiSelect = promptMultiSelect ? withEventPromptMultiSelect(withPlans, currentValue) : withPlans;
  const withContext = contextUsage
    ? withRuntimeSnapshotContextUsage(withMultiSelect, wireValue, true)
    : withMultiSelect;
  const withWork = backgroundWork ? withRuntimeSnapshotBackgroundWork(withContext, wireValue, true) : withContext;
  const withSteps = planSteps ? withRuntimeSnapshotPlanSteps(withWork, wireValue, true) : withWork;
  const withWorking = workingAgents ? withRuntimeSnapshotWorkingAgents(withSteps, wireValue, true) : withSteps;
  const withSilent = silentTurns ? withRuntimeSnapshotSilentTurns(withWorking, wireValue, true) : withWorking;
  const withTurns = channelTurns ? withRuntimeSnapshotChannelTurns(withSilent, wireValue, true) : withSilent;
  const withUsage = usageTertiary ? withUsageEventTertiary(withTurns, wireValue, true) : withTurns;
  const withGroups = usageGroups ? withUsageEventGroups(withUsage, wireValue, true) : withUsage;
  const withReadFailed = usageReadFailed ? withUsageEventReadFailed(withGroups, wireValue, true) : withGroups;
  const withReadFailedReason =
    usageReadFailed && options.usageReadFailedReason
      ? withUsageEventReadFailedReason(withReadFailed, wireValue)
      : withReadFailed;
  const withMoney = usageMoney ? withUsageEventMoney(withReadFailedReason, wireValue, true) : withReadFailedReason;
  const withPending = pendingRuntime ? withEventAgentPendingRuntimes(withMoney, wireValue, true) : withMoney;
  const withGuide = setupGuide ? withEventAgentSetupGuide(withPending, wireValue) : withPending;
  const held = queueHold
    ? withQueueEventHold(withGuide, wireValue, true, options.queueHoldSignIn === true, options.queueHoldWork === true)
    : withGuide;
  const output = queueWelcome ? withQueueEventWelcome(held, wireValue) : held;
  const withSecrets = preserveBrowserSecrets ? restoreBrowserSecretMetadata(output, wireValue) : output;
  const withReason = browserSignIn ? restoreBrowserTakeoverReason(withSecrets, wireValue) : withSecrets;
  const withVaultSkip = browserVaultSkip ? restoreBrowserVaultSkip(withReason, wireValue) : withReason;
  const withLink = errorLink ? withAgentErrorLink(withVaultSkip, currentValue, true) : withVaultSkip;
  return turnRetry ? withAgentTurnRetry(withLink, currentValue, true, options.signInRetry === true) : withLink;
}

function withEventConversationPlans(
  projected: TeamProtocolV8BaseJsonValue,
  source: unknown,
  uiBlockSource: unknown,
  subagentSource: unknown,
  videoSource: unknown,
  memorySource: unknown,
  turnStartSource: unknown,
): TeamProtocolV8BaseJsonValue {
  if (projected === null || Array.isArray(projected) || typeof projected !== "object") return projected;
  if (!isDynamicRecord(source)) return projected;
  const key = eventConversationKey(projected.type);
  const conversation = key ? projected[key] : undefined;
  if (!key || conversation === undefined) return projected;
  const withPlans = withConversationSenders(withConversationPlans(conversation, source[key]), source[key]);
  const withBlocks = isDynamicRecord(uiBlockSource)
    ? withConversationUiBlocks(withPlans, uiBlockSource[key])
    : withPlans;
  const withSubagents = isDynamicRecord(subagentSource)
    ? withConversationSubagents(withBlocks, subagentSource[key])
    : withBlocks;
  const withVideo = isDynamicRecord(videoSource)
    ? withConversationVideoGeneration(withSubagents, videoSource[key])
    : withSubagents;
  const withMemory = isDynamicRecord(memorySource)
    ? withConversationMemoryChanges(withVideo, memorySource[key])
    : withVideo;
  return {
    ...projected,
    [key]: isDynamicRecord(turnStartSource) ? withConversationTurnStarts(withMemory, turnStartSource[key]) : withMemory,
  };
}

export function encodeTeamProtocolV8BaseCurrentHttpRequestValue(
  method: string,
  path: string,
  value: unknown,
  options: { preserveSemanticTags?: boolean } = {},
): TeamProtocolV8BaseJsonObject {
  const wireValue = copyToWireAgentKeysForPath(path, value);
  const downconvertedValue = options.preserveSemanticTags ? wireValue : downconvertCurrentTags(wireValue);
  return decodeTeamProtocolV8BaseHttpRequest(method, path, downconvertedValue);
}

export function encodeTeamProtocolV8BaseCurrentHttpRequest(
  method: string,
  path: string,
  value: unknown,
  options: { preserveSemanticTags?: boolean } = {},
): string {
  return JSON.stringify(encodeTeamProtocolV8BaseCurrentHttpRequestValue(method, path, value, options));
}

export function decodeTeamProtocolV8BaseCurrentHttpRequest(
  method: string,
  path: string,
  value: unknown,
): TeamProtocolV8BaseJsonObject {
  return toCurrentAgentKeysObjectForPath(path, decodeTeamProtocolV8BaseHttpRequest(method, path, value));
}

export function encodeTeamProtocolV8BaseCurrentHttpResponseValue(
  method: string,
  path: string,
  status: number,
  value: unknown,
  options: { preserveSemanticTags?: boolean } = {},
): TeamProtocolV8BaseJsonValue {
  const wireValue =
    status < 400 && isAgentStatusRoute(method, path)
      ? toWireAgentKeys(withProviderDisplayNames(copyJsonValue(value)))
      : copyToWireAgentKeysForPath(path, value);
  if (status < 400 && isInstalledSkillsRoute(method, path)) return wireValue;
  const downconvertedValue = options.preserveSemanticTags ? wireValue : downconvertCurrentTags(wireValue);
  return decodeTeamProtocolV8BaseHttpResponse(method, path, status, downconvertedValue);
}

function downconvertCurrentTags(value: TeamProtocolV8BaseJsonValue, key = ""): TeamProtocolV8BaseJsonValue {
  if (isString(value)) return key === "text" || key === "preview" ? expandChatTagReferences(value) : value;
  if (Array.isArray(value)) return value.map((item) => downconvertCurrentTags(item));
  if (value === null || isBoolean(value) || isNumber(value)) return value;
  const result: TeamProtocolV8BaseJsonObject = {};
  for (const [entryKey, entryValue] of Object.entries(value)) {
    result[entryKey] = downconvertCurrentTags(entryValue, entryKey);
  }
  return result;
}

export function decodeTeamProtocolV8BaseCurrentHttpResponse(
  method: string,
  path: string,
  status: number,
  value: unknown,
): TeamProtocolV8BaseJsonValue {
  if (status < 400 && isInstalledSkillsRoute(method, path)) {
    const wireValue: TeamProtocolV8BaseJsonValue = copyJsonValue(value);
    return toCurrentAgentKeysForResponsePath(path, wireValue);
  }
  return toCurrentAgentKeysForResponsePath(path, decodeTeamProtocolV8BaseHttpResponse(method, path, status, value));
}

function isAgentStatusRoute(method: string, path: string): boolean {
  return method === "GET" && teamRoutePathname(path) === "/v1/agents/status";
}

function withProviderDisplayNames(status: TeamProtocolV8BaseJsonValue): TeamProtocolV8BaseJsonValue {
  if (!isDynamicRecord(status) || !Array.isArray(status.providers)) return status;
  return {
    ...status,
    providers: status.providers.map((row) =>
      isDynamicRecord(row) && row.displayName === undefined && isString(row.id) && isAgentProvider(row.id)
        ? { ...row, displayName: agentProviderName(row.id) }
        : row,
    ),
  };
}

function isInstalledSkillsRoute(method: string, path: string): boolean {
  return method === "GET" && /^\/v1\/agents\/[^/]+\/skills$/u.test(teamRoutePathname(path));
}

function toCurrentAgentKeysForResponsePath(
  path: string,
  value: TeamProtocolV8BaseJsonValue,
): TeamProtocolV8BaseJsonValue {
  return isDynamicRecord(value) ? toCurrentAgentKeysObjectForPath(path, value) : toCurrentAgentKeys(value);
}
