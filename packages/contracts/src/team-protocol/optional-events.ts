import type { RoutineReportTarget } from "../ipc-agent-events";
import { isDynamicRecord, isString } from "../runtime-values";
import { type AgentAccessEvent, agentAccessEvent } from "./agent-access-v1";
import { type AgentColorsEvent, agentColorsEvent } from "./agent-colors-v1";
import { type AgentHiddenEvent, agentHiddenEvent } from "./agent-hidden-v1";
import { type AgentNotificationLevelsEvent, agentNotificationLevelsEvent } from "./agent-notification-levels-v1";
import { type AgentSessionSettingsEvent, agentSessionSettingsEvent } from "./agent-session-settings-v1";
import {
  type AgentTaskConversationChangeEvent,
  agentTaskConversationChangeEvent,
  splitAgentTaskConversationChange,
} from "./agent-task-conversation-changes-v1";
import { type AgentTaskStepEvent, agentTaskStepEvent } from "./agent-task-steps-v1";
import { withAgentTaskEventUiBlocks } from "./agent-task-ui-blocks-v1";
import { type AgentTasksEvent, agentTasksEvent } from "./agent-tasks-v1";
import { type AgentThreadReadsEvent, agentThreadReadsEvent } from "./agent-thread-reads-events-v1";
import { type AgentThreadRequestsEvent, agentThreadRequestsEvent } from "./agent-thread-requests-events-v1";
import { type AgentVoicesEvent, agentVoicesEvent } from "./agent-voices-v1";
import { type AgentWaitsInvalidatedEvent, agentWaitsInvalidatedEvent } from "./agent-waits-events-v1";
import { type BrowserAppLinksEvent, browserAppLinksEvent } from "./browser-app-links-v1";
import { type BrowserElementNotesEvent, browserElementNotesEvent } from "./browser-element-notes-v1";
import { type BrowserHttpSignInEvent, browserHttpSignInEvent } from "./browser-http-sign-in-v1";
import { type BrowserPageStateEvent, browserPageStateEvent } from "./browser-page-state-v1";
import { type BrowserPermissionsEvent, browserPermissionsEvent } from "./browser-permissions-v1";
import { type BrowserProfilesEvent, browserProfilesEvent } from "./browser-profiles-events-v1";
import { type BrowserUserControlEvent, browserUserControlEvent } from "./browser-user-control-v1";
import { type ChannelEvent, channelEvent } from "./channels-v1";
import { type ChatColorsEvent, chatColorsEvent } from "./chat-colors-v1";
import { type ClientBrowserCommandEvent, clientBrowserCommandEvent } from "./client-browser-v1";
import { type ClientComputerEvent, clientComputerEvent } from "./client-computer-v1";
import { withAgentTaskDeltaItemType } from "./conversation-delta-item-type-v1";
import { type CrmEvent, crmEvent } from "./crm-v1";
import { type CustomWidgetsEvent, customWidgetsEvent } from "./custom-widgets-v1";
import { type DashboardPagesEvent, dashboardPagesEvent } from "./dashboard-pages-v1";
import { type DashboardEvent, dashboardEvent } from "./dashboard-v1";
import {
  type EmailEvent,
  type EmailSyncEvent,
  type EmailTemplatesEvent,
  emailEvent,
  emailSyncEvent,
  emailTemplatesEvent,
} from "./email-v1";
import { type FollowUpsEvent, followUpsEvent } from "./follow-ups-v1";
import { type GeminiLiveVoiceEvent, geminiLiveVoiceEvent } from "./gemini-live-voice-v1";
import { type HostAppearanceEvent, hostAppearanceEvent } from "./host-appearance-v1";
import { type HostTurnLimitsEvent, hostTurnLimitsEvent } from "./host-turn-limits-events-v1";
import { type HostRestartEvent, hostRestartEvent } from "./host-update-v1";
import { type LayeredVoiceWireEvent, layeredVoiceWireEvent } from "./layered-voice-v1";
import { type LibraryFoldersEvent, libraryFoldersEvent } from "./library-folders-events-v1";
import { type LiveVoiceEvent, liveVoiceEvent } from "./live-voice-v1";
import { type MachineAlertEvent, machineAlertEvent } from "./machine-resources-v1";
import { type McpServersEvent, mcpServersEvent } from "./mcp-servers-events-v1";
import { type MemberLicensedEvent, memberLicensedEvent } from "./member-licensed-v1";
import { type MessagePinsEvent, messagePinsEvent } from "./message-pins-v1";
import { type ModelSwitchErrorEvent, modelSwitchErrorEvent } from "./model-switch-error-v1";
import { type NearWalletEvent, nearWalletEvent } from "./near-wallet-v1";
import { type NotificationRulesEvent, notificationRulesEvent } from "./notification-rules-v1";
import { type OpenBotCreditsEvent, openBotCreditsEvent } from "./openbot-credits-events-v1";
import { withAgentTaskEventPromptMultiSelect } from "./prompt-multi-select-v1";
import { type PromptSuggestionEvent, promptSuggestionEvent } from "./prompt-suggestion-v1";
import { type ProviderAccountsEvent, providerAccountsEvent } from "./provider-accounts-events-v1";
import { type QuietTurnCompletedEvent, quietTurnEvent } from "./quiet-turn-v1";
import { type RemoteChatContentEvent, remoteChatContentEvent } from "./remote-chat-content-v1";
import { routineCardTaskEvent, withRoutineCardThreadEvent } from "./routine-cards-v1";
import { type RoutineFlowsEvent, routineFlowsEvent } from "./routine-flows-v1";
import { type RoutinePausedEvent, routinePausedEvent } from "./routine-paused-event-v1";
import {
  type RoutineThreadTurnCompletedEvent,
  routineThreadTurnEvent,
  routineThreadTurnToCurrent,
} from "./routine-thread-turn-v1";
import { type RunningTurnStepsEvent, runningTurnStepsEvent } from "./running-turn-steps-v1";
import { type ScreenAssistantPreviewEvent, screenAssistantPreviewEvent } from "./screen-assistant-v1";
import { type SidebarFoldersEvent, sidebarFoldersEvent } from "./sidebar-folders-v1";
import { type SidebarPinsEvent, sidebarPinsEvent } from "./sidebar-pins-v1";
import { type SkillsEvent, skillsEvent } from "./skills-events-v1";
import { type SpokenReplyEvent, spokenReplyEvent } from "./spoken-reply-v1";
import { type UsageCreditsEvent, usageCreditsEvent } from "./usage-credits-v1";
import { type UsageLimitReachedEvent, usageLimitReachedEvent } from "./usage-limit-event-v1";
import { type UserAnswerTurnCompletedEvent, userAnswerTurnEvent, userAnswerTurnToCurrent } from "./user-answer-turn-v1";
import { type VaultEvent, vaultEvent } from "./vault-v1";
import { type WorkflowFoldersEvent, workflowFoldersEvent } from "./workflow-folders-v1";
import { type WorkflowSpotEvent, workflowSpotEvent } from "./workflow-presence-v1";
import { type WorkflowsEvent, workflowsEvent } from "./workflows-v1";

export type OptionalTeamEvent =
  | AgentAccessEvent
  | AgentColorsEvent
  | AgentHiddenEvent
  | AgentNotificationLevelsEvent
  | NotificationRulesEvent
  | FollowUpsEvent
  | AgentSessionSettingsEvent
  | AgentVoicesEvent
  | AgentThreadReadsEvent
  | AgentThreadRequestsEvent
  | ChatColorsEvent
  | MemberLicensedEvent
  | ClientBrowserCommandEvent
  | ClientComputerEvent
  | BrowserAppLinksEvent
  | BrowserElementNotesEvent
  | BrowserHttpSignInEvent
  | BrowserPageStateEvent
  | BrowserPermissionsEvent
  | BrowserProfilesEvent
  | BrowserUserControlEvent
  | AgentTasksEvent
  | AgentTaskConversationChangeEvent
  | AgentTaskStepEvent
  | RunningTurnStepsEvent
  | AgentWaitsInvalidatedEvent
  | ChannelEvent
  | DashboardEvent
  | DashboardPagesEvent
  | CustomWidgetsEvent
  | HostAppearanceEvent
  | RemoteChatContentEvent
  | HostRestartEvent
  | HostTurnLimitsEvent
  | LibraryFoldersEvent
  | LiveVoiceEvent
  | GeminiLiveVoiceEvent
  | LayeredVoiceWireEvent
  | SpokenReplyEvent
  | MachineAlertEvent
  | McpServersEvent
  | MessagePinsEvent
  | ModelSwitchErrorEvent
  | UsageLimitReachedEvent
  | RoutinePausedEvent
  | PromptSuggestionEvent
  | OpenBotCreditsEvent
  | ProviderAccountsEvent
  | SidebarPinsEvent
  | SidebarFoldersEvent
  | SkillsEvent
  | QuietTurnCompletedEvent
  | UserAnswerTurnCompletedEvent
  | (RoutineThreadTurnCompletedEvent & { routineReport?: RoutineReportTarget })
  | RoutineFlowsEvent
  | ScreenAssistantPreviewEvent
  | UsageCreditsEvent
  | VaultEvent
  | NearWalletEvent
  | WorkflowsEvent
  | WorkflowFoldersEvent
  | WorkflowSpotEvent
  | CrmEvent
  | EmailEvent
  | EmailSyncEvent
  | EmailTemplatesEvent;

export interface OptionalTeamEventOptions {
  routineCards?: boolean;
  agentTaskUiBlocks?: boolean;
  promptMultiSelect?: boolean;
  deltaItemType?: boolean;
}

type OptionalEventParser = (value: unknown, options?: OptionalTeamEventOptions) => OptionalTeamEvent | null;

const OPTIONAL_EVENT_PARSERS: Record<
  Exclude<OptionalTeamEvent["type"], "agent-task-conversation-change">,
  OptionalEventParser
> = {
  "agent-access-changed": agentAccessEvent,
  "agent-colors-changed": agentColorsEvent,
  "hidden-agents-changed": agentHiddenEvent,
  "agent-notification-levels-changed": agentNotificationLevelsEvent,
  "notification-rules-changed": notificationRulesEvent,
  "follow-ups-changed": followUpsEvent,
  "agent-session-settings-changed": agentSessionSettingsEvent,
  "agent-voices-changed": agentVoicesEvent,
  "chat-colors-changed": chatColorsEvent,
  "member-licensed-changed": memberLicensedEvent,
  "client-browser-command": clientBrowserCommandEvent,
  "client-computer-command": clientComputerEvent,
  "browser-app-links-changed": browserAppLinksEvent,
  "browser-element-notes-changed": browserElementNotesEvent,
  "browser-http-sign-in-changed": browserHttpSignInEvent,
  "browser-page-state-changed": browserPageStateEvent,
  "browser-permissions-changed": browserPermissionsEvent,
  "browser-profiles-changed": browserProfilesEvent,
  "browser-user-control-changed": browserUserControlEvent,
  "agent-tasks-changed": (value, options) =>
    options?.routineCards ? routineCardTaskEvent(value) : agentTasksEvent(value),
  "agent-task-conversation": agentTasksEvent,
  "agent-task-conversation-delta": agentTasksEvent,
  "agent-task-step": agentTaskStepEvent,
  "running-turn-steps": runningTurnStepsEvent,
  "waits-invalidated": agentWaitsInvalidatedEvent,
  "channels-changed": channelEvent,
  "channel-memories-changed": channelEvent,
  "channel-routines-changed": channelEvent,
  "dashboard-changed": dashboardEvent,
  "dashboard-pages-changed": dashboardPagesEvent,
  "custom-widgets-changed": customWidgetsEvent,
  "host-appearance": hostAppearanceEvent,
  "remote-chat-content": remoteChatContentEvent,
  "host-restart": hostRestartEvent,
  "host-turn-limits-changed": hostTurnLimitsEvent,
  "library-folders-changed": libraryFoldersEvent,
  "live-voice": liveVoiceEvent,
  "gemini-live-voice": geminiLiveVoiceEvent,
  "layered-voice": layeredVoiceWireEvent,
  "spoken-reply": spokenReplyEvent,
  "machine-alert": machineAlertEvent,
  "mcp-servers-changed": mcpServersEvent,
  "message-pins-changed": messagePinsEvent,
  "model-switch-error": modelSwitchErrorEvent,
  "usage-limit-reached": usageLimitReachedEvent,
  "routine-paused": routinePausedEvent,
  "prompt-suggestion": promptSuggestionEvent,
  "openbot-credits-changed": openBotCreditsEvent,
  "provider-accounts-changed": providerAccountsEvent,
  "sidebar-pins-changed": sidebarPinsEvent,
  "sidebar-folders-changed": sidebarFoldersEvent,
  "skills-changed": skillsEvent,
  "quiet-turn-completed": quietTurnEvent,
  "user-answer-turn-completed": userAnswerTurnEvent,
  "agent-thread-reads-changed": agentThreadReadsEvent,
  "agent-thread-requests-changed": agentThreadRequestsEvent,
  "routine-thread-turn-completed": routineThreadTurnEvent,
  "routine-flows-changed": routineFlowsEvent,
  "screen-assistant-ink": screenAssistantPreviewEvent,
  "screen-assistant-reply": screenAssistantPreviewEvent,
  "usage-credits-changed": usageCreditsEvent,
  "vault-changed": vaultEvent,
  "near-wallet-changed": nearWalletEvent,
  "workflows-changed": workflowsEvent,
  "workflow-folders-changed": workflowFoldersEvent,
  "workflow-spot-changed": workflowSpotEvent,
  "crm-changed": crmEvent,
  "email-changed": emailEvent,
  "email-sync-changed": emailSyncEvent,
  "email-templates-changed": emailTemplatesEvent,
};

const OPTIONAL_EVENT_PARSER_MAP = new Map<string, OptionalEventParser>(Object.entries(OPTIONAL_EVENT_PARSERS));

export function optionalTeamEvent(value: unknown, options?: OptionalTeamEventOptions): OptionalTeamEvent | null {
  if (!isDynamicRecord(value) || !isString(value.type)) return null;
  if (value.type === "agent-task-conversation-change") {
    const changed = splitAgentTaskConversationChange(value);
    if (!changed) return null;
    const conversation = optionalTeamEvent(changed.conversation, options);
    if (conversation?.type !== "agent-task-conversation") throw new Error("Invalid agent task conversation change.");
    return agentTaskConversationChangeEvent(conversation, changed.change);
  }
  const parser = OPTIONAL_EVENT_PARSER_MAP.get(value.type);
  if (!parser) return null;
  const event = parser(value, options);
  const withThreads = event && options?.routineCards ? withRoutineCardThreadEvent(event, value) : event;
  const withBlocks =
    withThreads && options?.agentTaskUiBlocks ? withAgentTaskEventUiBlocks(withThreads, value) : withThreads;
  const withMultiSelect =
    withBlocks && options?.promptMultiSelect ? withAgentTaskEventPromptMultiSelect(withBlocks, value) : withBlocks;
  return withMultiSelect && options?.deltaItemType
    ? withAgentTaskDeltaItemType(withMultiSelect, value)
    : withMultiSelect;
}

export function optionalTeamEventToCurrent(event: OptionalTeamEvent) {
  if (event.type === "sidebar-folders-changed")
    return { type: "sidebar-layout-changed" as const, layout: event.layout };
  if (event.type === "routine-thread-turn-completed") {
    const current = routineThreadTurnToCurrent(event);
    if (event.routineReport) current.turn.routineReport = event.routineReport;
    return current;
  }
  if (event.type === "user-answer-turn-completed") return userAnswerTurnToCurrent(event);
  return event.type === "quiet-turn-completed"
    ? { ...event, type: "turn-completed" as const, quiet: true as const }
    : event;
}

const SCALAR_EVENT_TYPES_WITHOUT_MESSAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "conversation-delta",
  "agent-task-conversation-delta",
  "turn-progress",
  "turn-started",
  "turn-completed",
  "quiet-turn-completed",
  "user-answer-turn-completed",
  "routine-thread-turn-completed",
  "running-turn-steps",
  "agent-task-step",
  "team-presence",
  "team-typing",
  "team-direct-typing",
  "status",
  "agents-changed",
  "usage-changed",
  "agent-input-resolved",
  "browser-takeover-resolved",
  "spoken-reply",
  "prompt-suggestion",
  "conversation-invalidated",
  "queue-invalidated",
  "waits-invalidated",
  "channels-changed",
  "channel-memories-changed",
  "channel-routines-changed",
  "memories-changed",
  "routines-changed",
  "skills-changed",
  "routine-flows-changed",
  "workflows-changed",
  "agent-colors-changed",
  "agent-voices-changed",
  "chat-colors-changed",
  "member-licensed-changed",
  "hidden-agents-changed",
  "sidebar-layout-changed",
  "sidebar-folders-changed",
  "sidebar-pins-changed",
  "agent-thread-reads-changed",
  "agent-access-changed",
  "browser-changed",
  "browser-control-changed",
  "browser-user-control-changed",
  "screen-assistant-ink",
  "screen-assistant-reply",
]);

export function eventSkipsMessageExtensions(type: string): boolean {
  return SCALAR_EVENT_TYPES_WITHOUT_MESSAGE_EXTENSIONS.has(type);
}
