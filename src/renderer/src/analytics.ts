import { isKeyOnlyProvider } from "@openbot/contracts/agent-providers";
import {
  BILLING_CURRENCIES,
  BILLING_INTERVALS,
  BILLING_PLAN_IDS,
  type BillingCurrency,
  type BillingInterval,
  type BillingPlanId,
} from "@openbot/contracts/billing";
import { HOSTED_SERVER_ENTRY_POINTS, type HostedServerEntryPoint } from "@openbot/contracts/hosted-servers";
import {
  AGENT_PROVIDERS,
  AGENT_REASONING_EFFORTS,
  type AgentModelId,
  type AgentProviderId,
  type AgentReasoningEffort,
  type AppInfo,
  AUTOMATIC_UPDATE_REFUSALS,
  type CentralAuthUser,
  GLIDE_INPUTS,
  type GlideInput,
  isAgentModel,
  type ServerConnectionState,
  SPEECH_VOICES,
  type SpeechVoice,
  WISPER_IDLE_BEHAVIORS,
  WISPER_MODES,
  WISPER_OVERLAY_STYLES,
  type WisperIdleBehavior,
  type WisperMode,
  type WisperOverlayStyle,
  WORKFLOW_NODE_KINDS,
  type WorkflowNodeKind,
} from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord, isFunction, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import { STUDIO_EXPLORE_CATEGORIES, type StudioExploreCategory } from "@openbot/contracts/studio-explore";
import { TINYASR_PACKS } from "@openbot/contracts/tinyasr-models";
import { normalizeEmailAddress } from "@openbot/contracts/validation";
import { ANALYTICS_GENERATIONS } from "@openbot/telemetry";
import {
  PAGE_RAIL_OPEN_SOURCES,
  PAGE_RAIL_PINNABLE_PAGES,
  type PageRailOpenSource,
  type PageRailPinnablePage,
} from "@openbot/ui/features/window/rail-pages";
import { OpenPanelBase } from "@openpanel/web";
import {
  ANALYTICS_SCHEMA_VERSION,
  configureDesktopReports,
  configureErrorReports,
  setReportsTelemetry,
  webAnalyticsInstallId,
} from "./error-reports";
import {
  GOAL_IDS,
  type GoalId,
  ONBOARDING_FOCUSES,
  type OnboardingFocus,
} from "./features/onboarding/first-run-profile";
import { isKnownMarketplacePluginSlug } from "./features/settings/marketplace-plugin-source";

const OPENPANEL_API_URL = "https://analytics.openbot.run/api";
const OPENPANEL_CLIENT_ID = "6c989975-87ef-4f0c-857e-ab449a65b5c2";
const MAX_PENDING_EVENTS = 100;
const CURATED_LISTING_PATTERN = /^openbot-curated-(?:skill|agent)-([a-z0-9][a-z0-9-]{0,63})$/u;

type ServerKind = "local" | "remote" | "unknown";
type AnalyticsResult = "succeeded" | "failed";
type AnalyticsOutcome = AnalyticsResult | "cancelled";
type TranscriptionKind = "local" | "cloud" | "server";

interface AgentAnalyticsProperties {
  provider: AgentProviderId;
  model: AgentModelId;
  reasoning_effort: AgentReasoningEffort;
  server_kind: ServerKind;
}

const CREDITS_CARD_ACTIONS = [
  "buy",
  "own",
  "enable",
  "continue",
  "skip",
  "mute",
  "unmute",
  "allow",
  "set_default",
] as const;
type CreditsCardAnalyticsAction = (typeof CREDITS_CARD_ACTIONS)[number];

const WORKFLOW_ACTIONS = [
  "create",
  "rename",
  "delete",
  "run",
  "run_step",
  "stop_step",
  "stop_run",
  "retry_step",
  "approve",
  "reject",
  "restore_version",
  "rotate_webhook_secret",
] as const;
export type WorkflowAnalyticsAction = (typeof WORKFLOW_ACTIONS)[number];

const TEAM_ACTIONS = [
  "server_selected",
  "server_joined",
  "server_left",
  "server_removed",
  "identity_saved",
  "published",
  "unpublished",
  "invite_created",
  "member_updated",
  "member_removed",
  "invite_revoked",
  "mcp_server_saved",
  "mcp_server_removed",
  "mcp_server_toggled",
  "mcp_server_tested",
  "invite_link_copied",
  "invite_qr_shown",
] as const;

const PROVIDER_ACTIONS = [
  "connect_started",
  "connect_completed",
  "refresh",
  "download_started",
  "download_completed",
  "download_cancelled",
  "cli_update_started",
  "cli_update_completed",
  "sign_in_cancelled",
  "api_key_saved",
  "custom_provider_saved",
  "custom_provider_removed",
] as const;

const HOSTED_SERVER_PLANS_ACTIONS = [
  "viewed",
  "currency_changed",
  "interval_changed",
  "plan_selected",
  "create_failed",
  "payment_open_failed",
  "retried",
  "closed",
  "join_opened",
] as const;

const LICENSE_ACTIONS = [
  "reminder_shown",
  "reminder_dismissed",
  "buy_dismissed",
  "checkout_clicked",
  "buy_opened",
  "checkout_opened",
  "users_change_requested",
  "plan_change_requested",
  "seat_assigned",
  "seat_removed",
  "seat_role_changed",
  "organization_renamed",
  "cancel_requested",
  "cancel_kept",
  "renewal_resumed",
  "over_limit_shown",
] as const;

const HELP_DESTINATIONS = [
  "discord",
  "feedback",
  "report-problem",
  "guides",
  "changelog",
  "credits-explainer",
  "credit-prices",
] as const;

const GLIDE_SETTINGS_KEYS = [
  "model",
  "fast_mode",
  "input",
  "screen",
  "reply_size",
  "reply_color",
  "speak_replies",
  "shortcut",
  "talk_key",
  "microphone_permission",
] as const;

const WISPER_SETTINGS_KEYS = [
  "enabled",
  "talk_key",
  "mode",
  "microphone",
  "keep_mic_warm",
  "overlay_style",
  "idle_behavior",
  "done_hold_ms",
  "press_enter",
  "keep_in_clipboard",
  "microphone_permission",
  "model",
  "language",
  "preferred_languages",
] as const;

const TALK_KEY_KINDS = ["fn", "modifier_chord", "key", "reset"] as const;
export type TalkKeyAnalyticsKind = (typeof TALK_KEY_KINDS)[number];
const TINYASR_PACK_IDS = TINYASR_PACKS.map((pack) => pack.id);

const GAME_STUDIO_ACTIONS = [
  "create",
  "copy",
  "first_app",
  "play",
  "restore_version",
  "share",
  "stop_share",
  "save_app",
  "delete",
  "explore_open",
  "explore_play",
  "explore_remix",
  "explore_publish",
  "explore_unpublish",
] as const;
const GAME_STUDIO_PROBLEMS = [
  "broken",
  "busy",
  "changed",
  "closed",
  "copied",
  "cover",
  "credits",
  "description",
  "empty",
  "engine",
  "failed",
  "large",
  "limit",
  "offline",
  "secret",
  "sign_in",
  "space",
] as const;

const FIRST_MORNING_ACTIONS = [
  "eligible",
  "offered",
  "accepted",
  "declined",
  "changed_time",
  "changed_weekly",
  "keep_awake",
  "phone",
  "undone",
  "run_finished",
  "opened",
] as const;
const FIRST_MORNING_GROUPS = ["treatment", "control"] as const;

interface DesktopAnalyticsEvents {
  desktop_app_opened: { setup_completed: boolean; signed_in: boolean };
  app_updated: { from_version: string; to_version: string; trigger?: "automatic" | "user" };
  account_sign_in_started: { result: "code_sent" | "company_sign_in" | "failed"; failure_code?: string };
  account_sign_in_completed: { result: AnalyticsResult; failure_code?: string };
  account_sign_out: { result: AnalyticsResult; failure_code?: string };
  onboarding_completed: { preferred_provider: AgentProviderId; path?: OnboardingPath; skipped?: boolean };
  onboarding_answers: {
    goals: readonly GoalId[];
    goal_count: number;
    goal_typed: boolean;
    weekly: OnboardingWeeklyChoice;
    weekly_focus?: OnboardingFocus;
    agent_count: number;
    resumed: boolean;
  };
  onboarding_step: { step: OnboardingStep; action: "viewed" | "next" | "back" | "skipped"; path?: OnboardingPath };
  agent_action:
    | ({ action: "create" } & Partial<AgentAnalyticsProperties> & {
          in_setup?: boolean;
          result: AnalyticsResult;
          failure_code?: string;
        })
    | (Partial<AgentAnalyticsProperties> & {
        action: "update";
        changed_fields: string[];
        result: AnalyticsResult;
        failure_code?: string;
      })
    | (Partial<AgentAnalyticsProperties> & {
        action: "delete" | "duplicate" | "branch";
        result: AnalyticsResult;
        failure_code?: string;
      });
  message_send: Partial<AgentAnalyticsProperties> & {
    channel: "agent" | "direct";
    attachment_count: number;
    attachment_kinds?: AttachmentKind[];
    is_reply: boolean;
    result: AnalyticsResult;
    delivery_count?: number;
    failure_code?: string;
  };
  agent_input_action: {
    kind: "prompt" | "approval";
    decision: "answered" | "accept" | "decline";
    result: AnalyticsResult;
    failure_code?: string;
  };
  queue_action: {
    action: "cancel" | "steer" | "send_now" | "edit" | "reorder" | "interrupt";
    result: AnalyticsResult;
    failure_code?: string;
  };
  credits_card_action: {
    card: "hold" | "approval";
    action: CreditsCardAnalyticsAction;
    server_kind: "local" | "remote" | "unknown";
    media_kind?: "image" | "video";
    still_short?: boolean;
    result: AnalyticsResult;
    failure_code?: string;
  };
  routine_action: {
    action: "create" | "update" | "delete" | "test";
    trigger_type: string;
    duration_ms: number;
    result: AnalyticsResult;
    failure_code?: string;
  };
  workflow_action: {
    action: WorkflowAnalyticsAction;
    node_kind?: WorkflowNodeKind;
    duration_ms: number;
    result: AnalyticsResult;
    failure_code?: string;
  };
  game_studio_action: {
    action: (typeof GAME_STUDIO_ACTIONS)[number];
    server_kind: ServerKind;
    result: AnalyticsResult;
    problem?: (typeof GAME_STUDIO_PROBLEMS)[number] | undefined;
    category?: StudioExploreCategory;
    duration_ms?: number;
  };
  first_morning_action: {
    action: (typeof FIRST_MORNING_ACTIONS)[number];
    group: (typeof FIRST_MORNING_GROUPS)[number];
    server_kind: ServerKind;
    result: AnalyticsResult;
  };
  server_opened: {
    server_kind: ServerKind;
    connection_state: ServerConnectionState;
    result: Exclude<AnalyticsOutcome, "failed">;
    duration_ms: number;
    saved_ms?: number;
  };
  team_action: {
    action: (typeof TEAM_ACTIONS)[number];
    result: AnalyticsResult;
    server_kind?: ServerKind;
    role?: "admin" | "member";
    email_bound?: boolean;
    entry_point?: "in_app" | "invite_deep_link";
    failure_code?: string;
  };
  browser_action: {
    action: "open" | "activate" | "reload" | "close";
    result: AnalyticsResult;
    failure_code?: string;
  };
  search_action: {
    scope: "global" | "agent";
    result: AnalyticsResult;
    result_count?: number;
    failure_code?: string;
  };
  remote_desktop_action: {
    action: "connect" | "disconnect" | "disconnect_unseen" | "select_display";
    result: AnalyticsResult;
    transport?: "unknown" | "p2p" | "relay";
    failure_code?: string;
  };
  update_action: {
    action: "check" | "download" | "install" | "automatic_install";
    result: AnalyticsResult;
    phase?: string;
    failure_code?: string;
  };
  marketplace_action: {
    entity: "skill" | "agent" | "plugin";
    action: "view" | "install" | "update" | "uninstall" | "publish" | "enable" | "disable";
    result: AnalyticsResult;
    failure_code?: string;
    listing_slug?: string;
  };
  memory_action: {
    action: "create" | "update" | "delete" | "clear";
    result: AnalyticsResult;
    failure_code?: string;
  };
  provider_action: {
    provider?: AgentProviderId;
    action: (typeof PROVIDER_ACTIONS)[number];
    result: AnalyticsOutcome;
    method?: "browser" | "code" | "api_key";
    failure_code?: string;
  };
  voice_transcription: {
    result: AnalyticsResult;
    audio_duration_seconds: number;
    duration_ms: number;
    failure_code?: string;
  };
  voice_conversation_action: {
    action: "start" | "end" | "interrupt" | "mute" | "unmute";
    server_kind: ServerKind;
    result: AnalyticsResult;
    trigger?: "button" | "voice";
    transcription?: TranscriptionKind;
    duration_ms?: number;
    turn_count?: number;
    failure_code?: string;
  };
  voice_turn: {
    server_kind: ServerKind;
    transcription: TranscriptionKind;
    result: AnalyticsResult;
    audio_duration_seconds: number;
    duration_ms?: number;
    recording_kept?: boolean;
    failure_code?: string;
  };
  speech_reply: {
    trigger: "voice_conversation" | "progress_update" | "dictation" | "read_aloud";
    result: AnalyticsResult;
    completed?: boolean;
    first_audio_ms?: number;
    audio_duration_seconds?: number;
    failure_code?: string;
  };
  speech_model_action: {
    action: "download";
    entry_point: "settings" | "voice_conversation";
    result: AnalyticsResult;
    duration_ms: number;
    failure_code?: string;
  };
  speech_settings_action: {
    action: "read_replies_on" | "read_replies_off" | "voice_changed";
    result: AnalyticsResult;
    voice?: SpeechVoice;
    failure_code?: string;
  };
  reaction_action: {
    action: "add" | "remove";
    result: AnalyticsResult;
    failure_code?: string;
  };
  hosted_site_action: {
    action: "publish" | "replace" | "delete";
    entry_point: "agent" | "settings";
    result: AnalyticsResult;
    failure_code?: string;
  };
  hosted_server_upsell: {
    action: "shown" | "see_plans" | "dismissed";
    entry_point: "routine_created" | "routines_list" | "server_offline";
  };
  payment_due_banner: {
    action: "shown" | "opened";
    product: "server" | "license" | "both";
  };
  hosted_server_plans_action: {
    action: (typeof HOSTED_SERVER_PLANS_ACTIONS)[number];
    entry_point?: HostedServerEntryPoint;
    plan?: BillingPlanId;
    interval?: BillingInterval;
    default_interval?: BillingInterval;
    currency?: BillingCurrency;
    failure_code?: string;
  };
  limit_reached: {
    kind: "servers" | "members" | "license_users";
    action: "shown" | "manage_clicked" | "confirmed" | "dismissed" | "contact_clicked";
    role?: "admin" | "member";
  };
  license_action: {
    entry_point?: "reminder";
    dismiss_method?: "not_now" | "escape" | "outside" | "other";
    action: (typeof LICENSE_ACTIONS)[number];
    result?: AnalyticsOutcome;
    direction?: "up" | "down";
    interval?: BillingInterval;
    default_interval?: BillingInterval;
    failure_code?: string;
  };
  sales_contact_clicked: { entry_point: "add_server" | "license" | "license_reminder" | "members" };
  billing_return_viewed: { outcome: "completed" | "cancelled"; kind?: "plan" | "license" | "portal" };
  usage_limit_action: {
    action: "shown" | "model_switched" | "waited";
    from_provider?: AgentProviderId;
    to_provider?: AgentProviderId;
    to_model?: AgentModelId;
  };
  agent_template_action: {
    action: "published" | "updated" | "unpublished" | "link_copied" | "installed";
    result: AnalyticsResult;
    entry_point?: "deep_link" | "in_app";
    failure_code?: string;
  };
  mobile_connect_action: {
    action: "code_shown" | "link_created" | "connected" | "cancelled" | "revoked" | "link_revoked";
    result: AnalyticsResult;
    failure_code?: string;
  };
  connector_action: {
    connector: "slack" | "discord" | "telegram" | "whatsapp" | "github" | "onepassword" | "bitwarden" | "protonpass";
    action: "connect_started" | "connected" | "disconnected" | "enabled" | "disabled";
    result: AnalyticsResult;
    failure_code?: string;
  };
  computer_use_action: { action: "permission_opened"; permission: "screen-recording" | "accessibility" };
  glide_settings_action: {
    setting: (typeof GLIDE_SETTINGS_KEYS)[number];
    input_mode?: GlideInput;
    on?: boolean;
    model?: AgentModelId | "automatic";
    reply_size?: number;
    talk_key_kind?: TalkKeyAnalyticsKind;
  };
  wisper_settings_action: {
    setting: (typeof WISPER_SETTINGS_KEYS)[number];
    on?: boolean;
    mode?: WisperMode;
    overlay_style?: WisperOverlayStyle;
    idle_behavior?: WisperIdleBehavior;
    done_hold_ms?: number;
    talk_key_kind?: TalkKeyAnalyticsKind;
    custom_microphone?: boolean;
    language_count?: number;
  };
  voice_pack_action: {
    action: "download" | "remove";
    pack_id: string;
    result: AnalyticsResult;
    language_count: number;
  };
  help_link_opened: {
    destination: (typeof HELP_DESTINATIONS)[number];
  };
  channel_action: {
    action: "created" | "archived" | "member_added";
    result: AnalyticsResult;
    failure_code?: string;
  };
  server_transfer_action: {
    action: "export" | "import" | "copy";
    result: AnalyticsOutcome;
    failure_code?: string;
  };
  rail_page_opened: { page: PageRailPinnablePage; source: PageRailOpenSource };
  usage_viewed: { scope: "agent" | "server"; range?: "7d" | "30d" | "90d" | "1y"; filtered?: boolean };
  analytics_preference_changed: { enabled: false };
}

type OnboardingStep =
  | "existing"
  | "choose"
  | "plan"
  | "computer"
  | "language"
  | "meet"
  | "work"
  | "name"
  | "weekly"
  | "phone"
  | "agents";
type OnboardingPath = "free" | "plan" | "existing" | "join";
const ONBOARDING_WEEKLY_CHOICES = ["offered", "typed", "skipped", "not_asked"] as const;
type OnboardingWeeklyChoice = (typeof ONBOARDING_WEEKLY_CHOICES)[number];
type AttachmentKind = "image" | "document" | "spreadsheet" | "zip" | "other";
const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["image", "document", "spreadsheet", "zip", "other"];

type AnalyticsEventName = keyof DesktopAnalyticsEvents;
export type DesktopAnalyticsProperties<Name extends AnalyticsEventName> = DesktopAnalyticsEvents[Name];
type OpenPanelClient = Pick<OpenPanelBase, "setGlobalProperties" | "track" | "identify" | "clear">;

type AnalyticsIdentity = Pick<CentralAuthUser, "id" | "email">;
type AnalyticsOperationKind = "clear" | "identify" | "track";
type AnalyticsOperation = { kind: AnalyticsOperationKind; run: () => unknown };
type AnalyticsOperationQueue = { active: boolean; operations: AnalyticsOperation[] };
export interface DesktopAnalyticsScope {
  track<Name extends AnalyticsEventName>(name: Name, properties: DesktopAnalyticsEvents[Name]): void;
}

const EVENT_PROPERTY_ALLOWLIST = {
  desktop_app_opened: ["setup_completed", "signed_in"],
  app_updated: ["from_version", "to_version", "trigger"],
  account_sign_in_started: ["result", "failure_code"],
  account_sign_in_completed: ["result", "failure_code"],
  account_sign_out: ["result", "failure_code"],
  onboarding_completed: ["preferred_provider", "path", "skipped"],
  onboarding_answers: ["goals", "goal_count", "goal_typed", "weekly", "weekly_focus", "agent_count", "resumed"],
  onboarding_step: ["step", "action", "path"],
  agent_action: [
    "action",
    "in_setup",
    "provider",
    "model",
    "reasoning_effort",
    "server_kind",
    "changed_fields",
    "result",
    "failure_code",
  ],
  message_send: [
    "provider",
    "model",
    "reasoning_effort",
    "server_kind",
    "channel",
    "attachment_count",
    "attachment_kinds",
    "is_reply",
    "result",
    "delivery_count",
    "failure_code",
  ],
  agent_input_action: ["kind", "decision", "result", "failure_code"],
  queue_action: ["action", "result", "failure_code"],
  credits_card_action: ["card", "action", "server_kind", "media_kind", "still_short", "result", "failure_code"],
  routine_action: ["action", "trigger_type", "duration_ms", "result", "failure_code"],
  workflow_action: ["action", "node_kind", "duration_ms", "result", "failure_code"],
  game_studio_action: ["action", "server_kind", "result", "problem", "category", "duration_ms"],
  first_morning_action: ["action", "group", "server_kind", "result"],
  team_action: ["action", "result", "server_kind", "role", "email_bound", "entry_point", "failure_code"],
  server_opened: ["server_kind", "connection_state", "result", "duration_ms", "saved_ms"],
  browser_action: ["action", "result", "failure_code"],
  search_action: ["scope", "result", "result_count", "failure_code"],
  remote_desktop_action: ["action", "result", "transport", "failure_code"],
  update_action: ["action", "result", "phase", "failure_code"],
  marketplace_action: ["entity", "action", "result", "failure_code", "listing_slug"],
  memory_action: ["action", "result", "failure_code"],
  provider_action: ["provider", "action", "result", "method", "failure_code"],
  voice_transcription: ["result", "audio_duration_seconds", "duration_ms", "failure_code"],
  voice_conversation_action: [
    "action",
    "server_kind",
    "result",
    "trigger",
    "transcription",
    "duration_ms",
    "turn_count",
    "failure_code",
  ],
  voice_turn: [
    "server_kind",
    "transcription",
    "result",
    "audio_duration_seconds",
    "duration_ms",
    "recording_kept",
    "failure_code",
  ],
  speech_reply: ["trigger", "result", "completed", "first_audio_ms", "audio_duration_seconds", "failure_code"],
  speech_model_action: ["action", "entry_point", "result", "duration_ms", "failure_code"],
  speech_settings_action: ["action", "result", "voice", "failure_code"],
  reaction_action: ["action", "result", "failure_code"],
  hosted_site_action: ["action", "entry_point", "result", "failure_code"],
  hosted_server_upsell: ["action", "entry_point"],
  payment_due_banner: ["action", "product"],
  hosted_server_plans_action: [
    "action",
    "entry_point",
    "plan",
    "interval",
    "default_interval",
    "currency",
    "failure_code",
  ],
  limit_reached: ["kind", "action", "role"],
  license_action: [
    "action",
    "entry_point",
    "dismiss_method",
    "result",
    "direction",
    "interval",
    "default_interval",
    "failure_code",
  ],
  sales_contact_clicked: ["entry_point"],
  billing_return_viewed: ["outcome", "kind"],
  usage_limit_action: ["action", "from_provider", "to_provider", "to_model"],
  agent_template_action: ["action", "result", "entry_point", "failure_code"],
  mobile_connect_action: ["action", "result", "failure_code"],
  connector_action: ["connector", "action", "result", "failure_code"],
  computer_use_action: ["action", "permission"],
  glide_settings_action: ["setting", "input_mode", "on", "model", "reply_size", "talk_key_kind"],
  wisper_settings_action: [
    "setting",
    "on",
    "mode",
    "overlay_style",
    "idle_behavior",
    "done_hold_ms",
    "talk_key_kind",
    "custom_microphone",
    "language_count",
  ],
  voice_pack_action: ["action", "pack_id", "result", "language_count"],
  help_link_opened: ["destination"],
  channel_action: ["action", "result", "failure_code"],
  server_transfer_action: ["action", "result", "failure_code"],
  rail_page_opened: ["page", "source"],
  usage_viewed: ["scope", "range", "filtered"],
  analytics_preference_changed: ["enabled"],
} as const satisfies Record<AnalyticsEventName, readonly string[]>;

type AnalyticsPropertyName = (typeof EVENT_PROPERTY_ALLOWLIST)[AnalyticsEventName][number];
type AnalyticsPropertyValue = string | number | boolean | readonly string[];
type SanitizedAnalyticsProperties = Partial<Record<AnalyticsPropertyName, AnalyticsPropertyValue>>;
type PendingEvent = {
  name: AnalyticsEventName;
  properties: SanitizedAnalyticsProperties;
  profileId: string | null;
  timestamp: string;
};

const SAFE_FAILURE_CODES = new Set<string>([
  ...AUTOMATIC_UPDATE_REFUSALS,
  "auth_api_error",
  "avatar_update_failed",
  "browser_activate_failed",
  "browser_close_failed",
  "browser_open_failed",
  "browser_reload_failed",
  "cancel_failed",
  "check_failed",
  "clear_failed",
  "code_recently_sent",
  "connect_failed",
  "connection_failed",
  "create_failed",
  "delete_failed",
  "disconnect_failed",
  "display_select_failed",
  "download_failed",
  "duplicate_failed",
  "edit_failed",
  "email_delivery_failed",
  "email_delivery_not_configured",
  "email_delivery_rate_limited",
  "email_undeliverable",
  "email_sign_in_failed",
  "email_sign_in_start_failed",
  "identity_save_failed",
  "install_failed",
  "interrupt_failed",
  "invalid_email",
  "invalid_sign_in_code",
  "invite_create_failed",
  "invite_revoke_failed",
  "join_failed",
  "load_failed",
  "member_remove_failed",
  "microphone_failed",
  "no_speech",
  "member_update_failed",
  "publish_failed",
  "rate_limited",
  "reaction_failed",
  "refresh_failed",
  "reorder_failed",
  "request_failed",
  "response_failed",
  "search_failed",
  "send_failed",
  "send_now_failed",
  "server_select_failed",
  "server_leave_failed",
  "sign_in_code_expired",
  "sign_out_failed",
  "speech_failed",
  "steer_failed",
  "too_many_code_attempts",
  "transcription_failed",
  "test_failed",
  "unauthorized",
  "uninstall_failed",
  "unknown",
  "unpublish_failed",
  "update_failed",
  "webhook_route_limit",
  "verification_failed",
  "hosted_site_failed",
  "cancelled",
  "interrupted",
  "mcp_server_test_failed",
  "mcp_server_save_failed",
  "mcp_server_remove_failed",
  "mcp_server_toggle_failed",
  "member_limit_reached",
  "organization_members_only",
  "organization_license_needed",
  "organization_licenses_full",
  "payment_open_failed",
  "checkout_failed",
  "export_failed",
  "import_failed",
  "copy_failed",
  "revoke_failed",
  "runtime_download_failed",
  "disk_space",
  "storage_limit",
  "download_http",
  "download_integrity",
  "download_size",
  "archive_invalid",
  "checksum_failed",
  "version_mismatch",
  "cpu_unsupported",
  "large_memory_pages",
  "ipv6_missing",
  "windows_blocked",
  "program_refused",
  "program_not_allowed",
  "runtime_install_failed",
  "runtime_start_timed_out",
  "runtime_setup_failed",
  "cli_update_failed",
  "cli_activate_failed",
  "cli_select_failed",
  "cli_signing_in",
  "provider_off",
  "download_stopped",
]);

const EVENT_ACTIONS: Partial<Record<AnalyticsEventName, readonly string[]>> = {
  agent_action: ["create", "update", "delete", "duplicate", "branch"],
  queue_action: ["cancel", "steer", "send_now", "edit", "reorder", "interrupt"],
  credits_card_action: CREDITS_CARD_ACTIONS,
  routine_action: ["create", "update", "delete", "test"],
  workflow_action: WORKFLOW_ACTIONS,
  game_studio_action: GAME_STUDIO_ACTIONS,
  first_morning_action: FIRST_MORNING_ACTIONS,
  team_action: TEAM_ACTIONS,
  browser_action: ["open", "activate", "reload", "close"],
  remote_desktop_action: ["connect", "disconnect", "disconnect_unseen", "select_display"],
  update_action: ["check", "download", "install", "automatic_install"],
  marketplace_action: ["view", "install", "update", "uninstall", "publish", "enable", "disable"],
  memory_action: ["create", "update", "delete", "clear"],
  provider_action: PROVIDER_ACTIONS,
  voice_conversation_action: ["start", "end", "interrupt", "mute", "unmute"],
  speech_model_action: ["download"],
  speech_settings_action: ["read_replies_on", "read_replies_off", "voice_changed"],
  reaction_action: ["add", "remove"],
  hosted_site_action: ["publish", "replace", "delete"],
  hosted_server_upsell: ["shown", "see_plans", "dismissed"],
  payment_due_banner: ["shown", "opened"],
  hosted_server_plans_action: HOSTED_SERVER_PLANS_ACTIONS,
  limit_reached: ["shown", "manage_clicked", "confirmed", "dismissed", "contact_clicked"],
  license_action: LICENSE_ACTIONS,
  onboarding_step: ["viewed", "next", "back", "skipped"],
  usage_limit_action: ["shown", "model_switched", "waited"],
  agent_template_action: ["published", "updated", "unpublished", "link_copied", "installed"],
  mobile_connect_action: ["code_shown", "link_created", "connected", "cancelled", "revoked", "link_revoked"],
  connector_action: ["connect_started", "connected", "disconnected", "enabled", "disabled"],
  computer_use_action: ["permission_opened"],
  voice_pack_action: ["download", "remove"],
  channel_action: ["created", "archived", "member_added"],
  server_transfer_action: ["export", "import", "copy"],
};

const EVENT_ENUMS: Partial<Record<AnalyticsEventName, Readonly<Record<string, readonly string[]>>>> = {
  account_sign_in_started: { result: ["code_sent", "company_sign_in", "failed"] },
  agent_input_action: { kind: ["prompt", "approval"] },
  app_updated: { trigger: ["automatic", "user"] },
  search_action: { scope: ["global", "agent"] },
  team_action: { entry_point: ["in_app", "invite_deep_link"] },
  server_opened: { connection_state: ["online", "connecting", "offline", "error", "incompatible"] },
  hosted_site_action: { entry_point: ["agent", "settings"] },
  hosted_server_upsell: { entry_point: ["routine_created", "routines_list", "server_offline"] },
  payment_due_banner: { product: ["server", "license", "both"] },
  speech_model_action: { entry_point: ["settings", "voice_conversation"] },
  voice_conversation_action: { trigger: ["button", "voice"] },
  hosted_server_plans_action: { entry_point: HOSTED_SERVER_ENTRY_POINTS },
  limit_reached: { kind: ["servers", "members", "license_users"] },
  license_action: { entry_point: ["reminder"], dismiss_method: ["not_now", "escape", "outside", "other"] },
  sales_contact_clicked: { entry_point: ["add_server", "license", "license_reminder", "members"] },
  billing_return_viewed: { kind: ["plan", "license", "portal"] },
  agent_template_action: { entry_point: ["deep_link", "in_app"] },
  rail_page_opened: { page: PAGE_RAIL_PINNABLE_PAGES, source: PAGE_RAIL_OPEN_SOURCES },
  usage_viewed: { scope: ["agent", "server"] },
  workflow_action: { node_kind: WORKFLOW_NODE_KINDS },
  game_studio_action: { problem: GAME_STUDIO_PROBLEMS, category: STUDIO_EXPLORE_CATEGORIES },
  first_morning_action: { group: FIRST_MORNING_GROUPS },
  credits_card_action: { card: ["hold", "approval"], media_kind: ["image", "video"] },
  glide_settings_action: { setting: GLIDE_SETTINGS_KEYS, input_mode: GLIDE_INPUTS, talk_key_kind: TALK_KEY_KINDS },
  wisper_settings_action: {
    setting: WISPER_SETTINGS_KEYS,
    mode: WISPER_MODES,
    overlay_style: WISPER_OVERLAY_STYLES,
    idle_behavior: WISPER_IDLE_BEHAVIORS,
    talk_key_kind: TALK_KEY_KINDS,
  },
  voice_pack_action: { pack_id: TINYASR_PACK_IDS },
};

const PROPERTY_ENUMS: Readonly<Record<string, readonly string[]>> = {
  result: ["succeeded", "failed", "cancelled"],
  channel: ["agent", "direct"],
  decision: ["answered", "accept", "decline"],
  entity: ["skill", "agent", "plugin"],
  role: ["admin", "member"],
  server_kind: ["local", "remote", "unknown"],
  transport: ["unknown", "p2p", "relay"],
  transcription: ["local", "cloud", "server"],
  trigger: ["voice_conversation", "dictation", "read_aloud", "progress_update"],
  voice: SPEECH_VOICES,
  plan: BILLING_PLAN_IDS,
  interval: BILLING_INTERVALS,
  default_interval: BILLING_INTERVALS,
  currency: BILLING_CURRENCIES,
  direction: ["up", "down"],
  outcome: ["completed", "cancelled"],
  step: ["existing", "choose", "plan", "computer", "language", "meet", "work", "name", "weekly", "phone", "agents"],
  path: ["free", "plan", "existing", "join"],
  weekly: ONBOARDING_WEEKLY_CHOICES,
  weekly_focus: ONBOARDING_FOCUSES,
  connector: ["slack", "discord", "telegram", "whatsapp", "github", "onepassword", "bitwarden", "protonpass"],
  permission: ["screen-recording", "accessibility"],
  method: ["browser", "code", "api_key"],
  destination: HELP_DESTINATIONS,
  range: ["7d", "30d", "90d", "1y"],
  from_provider: AGENT_PROVIDERS,
  to_provider: AGENT_PROVIDERS,
};

const CHANGED_FIELDS = new Map<string, string>([
  ["avatar", "avatar"],
  ["avatarHue", "avatar_hue"],
  ["avatarSeed", "avatar_seed"],
  ["description", "description"],
  ["model", "model"],
  ["name", "name"],
  ["notifications", "notifications"],
  ["provider", "provider"],
  ["providerAccountId", "provider_account"],
  ["backupModels", "backup_models"],
  ["reasoningEffort", "reasoning_effort"],
  ["title", "title"],
]);

const ROUTINE_TRIGGER_TYPES = new Set([
  "hourly",
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "interval",
  "advanced",
  "custom",
  "once",
  "webhook",
]);

const UPDATE_PHASES = new Set([
  "idle",
  "checking",
  "available",
  "downloading",
  "ready",
  "installing",
  "up-to-date",
  "error",
  "unsupported",
]);

function shouldEnableDesktopAnalytics(appInfo: AppInfo, productionBuild: boolean): boolean {
  return appInfo.analyticsCaptureUrl !== undefined || (productionBuild && appInfo.variant === "production");
}

function sanitizeDesktopAnalyticsEvent(
  name: AnalyticsEventName,
  properties: DesktopAnalyticsEvents[AnalyticsEventName],
): SanitizedAnalyticsProperties {
  const allowed = EVENT_PROPERTY_ALLOWLIST[name];
  const customAgent = "provider" in properties && properties.provider === "acp";
  const customTarget = "to_provider" in properties && properties.to_provider === "acp";
  return Object.fromEntries(
    Object.entries(properties).flatMap(([key, value]) => {
      if (value === undefined || !allowed.some((item) => item === key)) return [];
      const safeValue =
        (customAgent && key === "model") || (customTarget && key === "to_model")
          ? "custom"
          : sanitizeDesktopProperty(name, key, value);
      return safeValue === undefined ? [] : [[key, safeValue]];
    }),
  );
}

function reportedModel(value: string): string {
  if (value.startsWith("custom:")) return "custom";
  const separator = value.indexOf("/");
  if (separator < 0) return value;
  const prefix = value.slice(0, separator);
  return isOneOf(AGENT_PROVIDERS, prefix) && !isKeyOnlyProvider(prefix) ? value : "custom";
}

function sanitizeDesktopProperty(
  name: AnalyticsEventName,
  key: string,
  value: unknown,
): AnalyticsPropertyValue | undefined {
  if (key === "failure_code") return isString(value) && SAFE_FAILURE_CODES.has(value) ? value : "unknown";
  if (key === "action") return safeEnum(value, EVENT_ACTIONS[name]);
  if (key === "provider" || key === "preferred_provider") return safeEnum(value, AGENT_PROVIDERS);
  if (key === "reasoning_effort") return safeEnum(value, AGENT_REASONING_EFFORTS);
  if (key === "model" || key === "to_model") {
    if (name === "glide_settings_action" && value === "automatic") return value;
    return isAgentModel(value) ? reportedModel(value) : undefined;
  }
  if (key === "attachment_kinds") {
    if (!Array.isArray(value)) return undefined;
    return [...new Set(value.filter((item) => safeEnum(item, ATTACHMENT_KINDS) !== undefined))];
  }
  if (key === "goals") {
    if (!Array.isArray(value)) return undefined;
    return GOAL_IDS.filter((goal) => value.includes(goal));
  }
  if (key === "changed_fields") {
    if (!Array.isArray(value)) return undefined;
    return value.flatMap((item) => (isString(item) ? (CHANGED_FIELDS.get(item) ?? []) : [])).slice(0, 16);
  }
  if (key === "listing_slug") return isString(value) ? listingSlug(value) : undefined;
  if (key === "trigger_type") return isString(value) && ROUTINE_TRIGGER_TYPES.has(value) ? value : undefined;
  if (key === "phase") return isString(value) && UPDATE_PHASES.has(value) ? value : undefined;
  if (key === "from_version" || key === "to_version") {
    return isString(value) && /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/u.test(value) ? value : undefined;
  }
  if (key === "attachment_count" || key === "goal_count" || key === "agent_count") return safeInteger(value, 0, 100);
  if (key === "reply_size") return safeInteger(value, 10, 128);
  if (key === "done_hold_ms") return safeInteger(value, 500, 10_000);
  if (key === "language_count") return safeInteger(value, 0, 16);
  if (key === "delivery_count") return safeInteger(value, 0, 1_000);
  if (key === "result_count") return safeInteger(value, 0, 1_000_000);
  if (key === "turn_count") return safeInteger(value, 0, 100_000);
  if (key === "first_audio_ms") return safeNumber(value, 0, 10 * 60 * 1_000);
  if (key === "duration_ms" || key === "saved_ms") return safeNumber(value, 0, 7 * 24 * 60 * 60 * 1_000);
  if (key === "audio_duration_seconds") return safeNumber(value, 0, 24 * 60 * 60);
  if (key === "enabled") return value === false ? value : undefined;
  if (
    [
      "setup_completed",
      "signed_in",
      "is_reply",
      "email_bound",
      "recording_kept",
      "completed",
      "skipped",
      "filtered",
      "still_short",
      "goal_typed",
      "resumed",
      "in_setup",
      "on",
      "custom_microphone",
    ].includes(key)
  ) {
    return isBoolean(value) ? value : undefined;
  }
  return safeEnum(value, EVENT_ENUMS[name]?.[key] ?? PROPERTY_ENUMS[key]);
}

function listingSlug(value: string): string | undefined {
  if (isKnownMarketplacePluginSlug(value)) return value;
  return CURATED_LISTING_PATTERN.exec(value)?.[1];
}

function safeEnum(value: unknown, allowed: readonly string[] | undefined): string | undefined {
  return isString(value) && allowed?.includes(value) ? value : undefined;
}

function safeInteger(value: unknown, minimum: number, maximum: number): number | undefined {
  return isNumber(value) && Number.isInteger(value) && value >= minimum && value <= maximum ? value : undefined;
}

function safeNumber(value: unknown, minimum: number, maximum: number): number | undefined {
  return isNumber(value) && Number.isFinite(value) && value >= minimum && value <= maximum ? value : undefined;
}

class DesktopAnalytics {
  #client: OpenPanelClient | null = null;
  #anonymousClient: OpenPanelClient | null = null;
  #disabled = false;
  #telemetryKnown = false;
  #telemetryOff = false;
  #trackingEnabled = true;
  #installId: string | null = null;
  #identity: AnalyticsIdentity | null = null;
  #pending: PendingEvent[] = [];
  readonly #clientQueue: AnalyticsOperationQueue = { active: false, operations: [] };
  readonly #anonymousQueue: AnalyticsOperationQueue = { active: false, operations: [] };

  configure(appInfo: AppInfo): boolean {
    if (!this.#telemetryKnown) this.setTelemetryOff(appInfo.telemetryOff === true, appInfo.analyticsInstallId ?? null);
    configureDesktopReports(appInfo, this.#trackingEnabled, this.#identity);
    if (this.#client) return true;
    if (!shouldEnableDesktopAnalytics(appInfo, import.meta.env.PROD)) {
      this.#disabled = true;
      this.#pending = [];
      return false;
    }
    try {
      this.#start(appInfo.analyticsCaptureUrl ?? OPENPANEL_API_URL, {
        surface: "desktop",
        event_schema_version: ANALYTICS_SCHEMA_VERSION,
        app_version: appInfo.version,
        platform: appInfo.platform,
      });
      return true;
    } catch {
      return false;
    }
  }

  configureWeb(options: { version: string; user: AnalyticsIdentity | null; enabled: boolean }): boolean {
    if (!this.#client && (!import.meta.env.PROD || window.location.origin !== "https://openbot.run")) {
      this.#disabled = true;
      this.#pending = [];
      return false;
    }
    this.setTrackingEnabled(options.enabled);
    if (!this.#client) {
      try {
        this.#installId = webAnalyticsInstallId();
        this.#start(OPENPANEL_API_URL, {
          surface: "web",
          event_schema_version: ANALYTICS_GENERATIONS.web,
          app_version: options.version,
          platform: "web",
        });
      } catch {
        return false;
      }
    }
    this.setUser(options.user);
    return true;
  }

  #start(
    apiUrl: string,
    surface: { surface: string; event_schema_version: number; app_version: string; platform: string },
  ): void {
    const clientOptions = { apiUrl, clientId: OPENPANEL_CLIENT_ID };
    const client = new OpenPanelBase(clientOptions);
    const anonymousClient = new OpenPanelBase(clientOptions);
    const globalProperties = { __referrer: "", environment: "production", ...surface };
    client.setGlobalProperties(globalProperties);
    anonymousClient.setGlobalProperties(globalProperties);
    this.#client = client;
    this.#anonymousClient = anonymousClient;
    if (this.#trackingEnabled && this.#identity) this.#identifyClient(this.#identity);
    this.#flush();
  }

  setUser(user: AnalyticsIdentity | null): void {
    const previous = this.#identity;
    const normalized = user ? normalizeAnalyticsIdentity(user) : null;
    if (previous?.id === normalized?.id && previous?.email === normalized?.email) return;
    this.#identity = normalized;
    configureErrorReports(this.#trackingEnabled, normalized?.id ?? null);
    if (!this.#client || !this.#trackingEnabled) return;
    if (previous && previous.id !== normalized?.id) {
      this.#enqueue(this.#clientQueue, "clear", () => this.#client?.clear());
    }
    if (normalized) this.#identifyClient(normalized);
  }

  setTelemetryOff(off: boolean, installId: string | null): void {
    this.#telemetryKnown = true;
    this.#telemetryOff = off;
    this.#installId = off ? null : installId;
    setReportsTelemetry(off, this.#installId);
    if (!off) {
      if (this.#trackingEnabled && this.#identity) this.#identifyClient(this.#identity);
      return;
    }
    this.#pending = [];
    this.#clientQueue.operations = [];
    this.#anonymousQueue.operations = [];
    this.#enqueue(this.#clientQueue, "clear", () => this.#client?.clear());
    this.#enqueue(this.#anonymousQueue, "clear", () => this.#anonymousClient?.clear());
  }

  setTrackingEnabled(enabled: boolean, options: { recordOptOut?: boolean } = {}): void {
    if (this.#trackingEnabled === enabled) return;
    this.#trackingEnabled = enabled;
    configureErrorReports(enabled, this.#identity?.id ?? null);
    if (!enabled) {
      this.#pending = [];
      this.#clientQueue.operations = [];
      this.#anonymousQueue.operations = [];
      if (options.recordOptOut && !this.#disabled) {
        const profileId = this.#identity?.id ?? null;
        this.#send("analytics_preference_changed", { enabled: false }, profileId);
      }
      this.#enqueue(this.#clientQueue, "clear", () => this.#client?.clear());
      this.#enqueue(this.#anonymousQueue, "clear", () => this.#anonymousClient?.clear());
      return;
    }
    if (this.#identity) this.#identifyClient(this.#identity);
  }

  scope(): DesktopAnalyticsScope {
    const profileId = this.#identity?.id ?? null;
    return {
      track: <Name extends AnalyticsEventName>(name: Name, properties: DesktopAnalyticsEvents[Name]) => {
        this.#track(name, properties, profileId);
      },
    };
  }

  anonymousScope(): DesktopAnalyticsScope {
    return {
      track: <Name extends AnalyticsEventName>(name: Name, properties: DesktopAnalyticsEvents[Name]) => {
        this.#track(name, properties, null);
      },
    };
  }

  track<Name extends AnalyticsEventName>(name: Name, properties: DesktopAnalyticsEvents[Name]): void {
    this.#track(name, properties, this.#identity?.id ?? null);
  }

  #track<Name extends AnalyticsEventName>(
    name: Name,
    properties: DesktopAnalyticsEvents[Name],
    accountId: string | null,
  ): void {
    if (this.#disabled || this.#telemetryOff) return;
    const profileId = this.#trackingEnabled ? accountId : null;
    const sanitized = sanitizeDesktopAnalyticsEvent(name, properties);
    if (!this.#client) {
      this.#pending.push({ name, properties: sanitized, profileId, timestamp: new Date().toISOString() });
      if (this.#pending.length > MAX_PENDING_EVENTS) this.#pending.shift();
      return;
    }
    this.#send(name, sanitized, profileId);
  }

  #send(
    name: AnalyticsEventName,
    properties: SanitizedAnalyticsProperties,
    profileId: string | null,
    timestamp?: string,
  ): void {
    if (this.#telemetryOff) return;
    const subject = profileId ?? (this.#trackingEnabled ? null : this.#installId);
    if (!subject && !this.#trackingEnabled) return;
    const client = profileId ? this.#client : this.#anonymousClient;
    this.#enqueue(profileId ? this.#clientQueue : this.#anonymousQueue, "track", () =>
      client?.track(name, {
        ...properties,
        ...(timestamp ? { __timestamp: timestamp } : {}),
        ...(subject ? { profileId: subject } : {}),
      }),
    );
  }

  #flush(): void {
    const pending = this.#pending;
    this.#pending = [];
    for (const event of pending) {
      this.#send(event.name, event.properties, event.profileId, event.timestamp);
    }
  }

  #identifyClient(user: AnalyticsIdentity): void {
    if (this.#telemetryOff) return;
    this.#enqueue(this.#clientQueue, "identify", () =>
      this.#client?.identify({ profileId: user.id, email: user.email }),
    );
  }

  #enqueue(queue: AnalyticsOperationQueue, kind: AnalyticsOperationKind, run: () => unknown): void {
    const hasPendingTrack = queue.operations.some((operation) => operation.kind === "track");
    if (kind === "clear" && !hasPendingTrack) {
      queue.operations = [];
    } else if (kind === "identify" && !hasPendingTrack) {
      queue.operations = queue.operations.filter((operation) => operation.kind !== "identify");
    } else if (queue.operations.filter((operation) => operation.kind === "track").length >= MAX_PENDING_EVENTS) {
      const oldestTrack = queue.operations.findIndex((operation) => operation.kind === "track");
      if (oldestTrack >= 0) queue.operations.splice(oldestTrack, 1);
    }
    queue.operations.push({ kind, run });
    if (queue.active) return;
    queue.active = true;
    void this.#drain(queue);
  }

  async #drain(queue: AnalyticsOperationQueue): Promise<void> {
    while (queue.operations.length > 0) {
      const operation = queue.operations.shift();
      if (!operation) continue;
      try {
        const result = operation.run();
        if (isPromiseLike(result)) await result;
      } catch {}
    }
    queue.active = false;
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return isDynamicRecord(value) && isFunction(value.then);
}

function normalizeAnalyticsIdentity(user: AnalyticsIdentity): AnalyticsIdentity | null {
  const id = user.id.trim();
  const email = normalizeEmailAddress(user.email);
  return id && email ? { id, email } : null;
}

export const desktopAnalytics = new DesktopAnalytics();
