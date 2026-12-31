import {
  CHAT_VISUAL_CONTEXT_LIMIT,
  CHAT_VISUAL_HTML_LIMIT,
  CHAT_VISUAL_MAX_HEIGHT,
  CHAT_VISUAL_MIN_HEIGHT,
  CHAT_VISUAL_TITLE_LIMIT,
} from "@openbot/contracts/chat-visual";
import {
  BUG_REPORT_AREAS,
  BUG_REPORT_FREQUENCIES,
  BUG_REPORT_REGRESSIONS,
  BUG_REPORT_SEVERITIES,
  FEATURE_REQUEST_TYPES,
  FEEDBACK_FINDERS,
  FEEDBACK_SURFACES,
} from "@openbot/contracts/feedback";
import {
  HEALTH_INTERVALS,
  HEALTH_LIMITS,
  HEALTH_TYPES,
  HEALTH_WORKOUT_ACTIVITIES,
  HEALTH_WRITABLE_TYPES,
} from "@openbot/contracts/health";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { API_KEY_NAME_PATTERN, CONNECTOR_IDS, VAULT_API_KEY_LIMIT, VAULT_NOTES_LIMIT } from "@openbot/contracts/ipc";
import { OUTLOOK_CALENDAR_SLUG, OUTLOOK_MAIL_SLUG } from "@openbot/contracts/outlook-mcp";
import { isUiBlockId, UI_ACTION_STYLES, UI_BLOCK_LIMITS } from "@openbot/contracts/ui-blocks";
import { z } from "zod";
import pluginCatalog from "../../resources/plugin-catalog/catalog.json";
import { advertisedJsonSchema } from "./agent/advertised-json-schema";
import { addAgentFoldersToolSchema } from "./agent/agent-folders-tool";
import { interruptAgentToolSchema } from "./agent/agent-interrupt-tool";
import { setBrowserProfileToolSchema } from "./agent/browser-profile-tool";
import { createChannelToolSchema, listChannelsToolSchema, updateChannelToolSchema } from "./agent/channel-agent-tools";
import { USER_COMPUTER_ACTIONS, USER_COMPUTER_TOOL } from "./agent/client-computer-tools";
import { setCommitCoAuthorToolSchema } from "./agent/commit-co-author-tool";
import { CREDIT_MEDIA_TOOL_DEFINITIONS } from "./agent/credit-media-tools";
import { CRM_TOOL_DEFINITIONS } from "./agent/crm-tool";
import {
  CUSTOM_WIDGET_TOOL,
  CUSTOM_WIDGET_TOOL_DESCRIPTION,
  customWidgetToolSchema,
} from "./agent/custom-widget-tools";
import { DASHBOARD_PAGE_TOOL_DESCRIPTION, dashboardPageToolSchema } from "./agent/dashboard-page-tools";
import { dashboardToolSchema } from "./agent/dashboard-tools";
import { DATA_TOOL_DEFINITIONS } from "./agent/data-tools";
import { DELEGATE_TASK_TOOL, delegateTaskToolSchema } from "./agent/delegate-task-tool";
import { deleteAgentToolSchema } from "./agent/delete-agent-tool";
import { readDocumentToolShape } from "./agent/document-reader";
import { EMAIL_TOOL_DEFINITIONS } from "./agent/email-tool";
import { PLAYTEST_GAME_TOOL } from "./agent/game-playtest";
import { HISTORY_TOOL_DEFINITIONS } from "./agent/history-tools";
import { readImageToolShape } from "./agent/image-reader";
import {
  libraryFolderArgument,
  listLibraryFoldersToolSchema,
  organizeLibraryToolSchema,
} from "./agent/library-folder-tools";
import { MCP_SERVER_TOOL_DEFINITIONS } from "./agent/mcp-tools";
import { MEMORY_RECALL_TOOL_DEFINITIONS } from "./agent/memory-tool-inputs";
import { PROACTIVITY_TOOL, PROACTIVITY_TOOL_DESCRIPTION, proactivityToolSchema } from "./agent/proactivity-tools";
import {
  advertisedCreateAgentToolSchema,
  advertisedListModelsToolSchema,
  advertisedUpdateAgentsToolSchema,
  advertisedUpdateProfileToolSchema,
  createAgentToolSchema,
  listModelsToolSchema,
  readAgentToolSchema,
  updateAgentsToolSchema,
  updateProfileToolSchema,
} from "./agent/profile-tools";
import { ROUTINE_NO_UPDATE_TOOL, ROUTINE_REPORT_FAILURE_TOOL } from "./agent/routine-quiet-runs";
import { COMPLETE_ROUTINE_TOOL } from "./agent/routine-tools";
import { captureScreenToolShape } from "./agent/screen-capture";
import {
  assignAgentSectionToolSchema,
  createSectionToolSchema,
  deleteSectionToolSchema,
  moveSectionToolSchema,
  renameSectionToolSchema,
} from "./agent/sidebar-tools";
import { LOCAL_SKILL_TOOL_DEFINITIONS } from "./agent/skill-tools";
import { startNewChatToolSchema } from "./agent/start-new-chat-tool";
import { PREVIOUS_GAME_FILE_TOOL } from "./agent/studio-history";
import { STUDIO_VISITOR_DATA_TOOL } from "./agent/studio-visitor-data";
import { ANSWER_TEAMMATE_QUESTION_TOOL, answerTeammateQuestionToolSchema } from "./agent/teammate-question-relay";
import { READ_USAGE_TOOL, readUsageToolSchema } from "./agent/usage-tool";
import { readVideoToolShape } from "./agent/video-reader";
import { CREATE_WEBHOOK_ROUTINE_TOOL, UPDATE_WEBHOOK_ROUTINE_TOOL } from "./agent/webhook-routine-tool";
import {
  ARCHIVE_THREADS_TOOL,
  archiveThreadsToolSchema,
  CLOSE_TASK_TOOL,
  closeTaskToolSchema,
  MESSAGE_TASK_TOOL,
  messageTaskToolSchema,
  START_TASK_TOOL,
  startTaskToolSchema,
} from "./agent-tasks/agent-tasks";
import {
  AWAIT_EVENT_TOOL,
  awaitEventToolSchema,
  CLOSE_WAIT_TOOL,
  closeWaitToolSchema,
  LIST_WAITS_TOOL,
  listWaitsToolSchema,
} from "./agent-waits/agent-waits";
import { channelHistoryScopeSchema } from "./channel-history-scope";
import { CHANNEL_TOOL_DEFINITIONS } from "./channel-tools";
import { MESSAGING_TOOL_DEFINITIONS } from "./messaging/messaging-tools";
import { ROUTINE_FLOW_TOOL_DEFINITIONS } from "./routine-flows/routine-flow-tools";
import {
  advertisedRoutineScheduleZodSchema,
  ROUTINE_INSTRUCTION_RULE,
  routineCheckScriptUpdateZodSchema,
  routineCheckScriptZodSchema,
  routineInstructionZodSchema,
  routineLimitPolicyZodSchema,
  routineMissedPolicyUpdateZodSchema,
  routineMissedPolicyZodSchema,
  routineRunPlaceZodSchema,
  routineScheduleZodSchema,
  webhookEventTypeZodSchema,
  webhookFiltersZodSchema,
} from "./routine-tool-schema";
import { WORKFLOW_ANSWER_TOOL_DEFINITION, WORKFLOW_TOOL_DEFINITIONS } from "./workflows/workflow-tools";

interface OpenBotToolDefinition {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  advertisedSchema?: z.ZodType;
}

const VISUAL_PAGE_RULES = [
  "Single self-contained HTML (inline CSS/JS; no local paths/cookies/storage/popups; remote scripts wait for Run page).",
  "Fluid width (360px mobile), transparent html/body, fixed px chart heights, natural height (no 100vh/100%), borders not shadows.",
  ":root vars: --background, --foreground, --muted-foreground, --muted, --card, --card-foreground, --border, --accent, --destructive, --success, --chart-1..8, --radius, --font-sans, --font-mono.",
].join(" ");

const VISUAL_PAGE_ACTIONS = `Optional openbotPage helpers (check existence): sendMessage(text), copyText(text), setContext(text, <=${CHAT_VISUAL_CONTEXT_LIMIT} chars).`;

const userComputerToolShape = {
  action: z.enum(USER_COMPUTER_ACTIONS),
  machine: z.string().optional().describe("Computer name if multiple."),
  command: z.string().optional(),
  cwd: z.string().optional().describe("run: cwd (default home)."),
  timeoutMs: z.number().int().optional().describe("run: 1000-600000 (default 120000)."),
  path: z.string().optional().describe("File/folder path (~ = home)."),
  text: z.string().optional(),
  append: z.boolean().optional().describe("write_file: append."),
  target: z.string().optional().describe("open: URL or path."),
  name: z.string().optional().describe("rename_machine: new name."),
  tool: z.string().optional(),
  arguments: z.unknown().optional(),
};

export const htmlRenderToolSchema = z.object({
  html: z.string().min(1).max(CHAT_VISUAL_HTML_LIMIT).describe("Self-contained HTML document."),
  title: z.string().trim().min(1).max(CHAT_VISUAL_TITLE_LIMIT),
  height: z
    .number()
    .int()
    .min(CHAT_VISUAL_MIN_HEIGHT)
    .max(CHAT_VISUAL_MAX_HEIGHT)
    .optional()
    .describe(`Max frame px (${CHAT_VISUAL_MIN_HEIGHT}-${CHAT_VISUAL_MAX_HEIGHT}); omit to auto-fit.`),
});

const backdropBubbleColor = z.string().regex(/^#[0-9a-fA-F]{6}$/u, "Use a #rrggbb color.");

export const setBackdropToolSchema = z.object({
  html: z.string().min(1).max(CHAT_VISUAL_HTML_LIMIT).describe("Self-contained HTML document."),
  title: z.string().trim().min(1).max(CHAT_VISUAL_TITLE_LIMIT),
  bubbles: z
    .object({
      yours: backdropBubbleColor.optional(),
      agents: backdropBubbleColor.optional(),
    })
    .optional()
    .describe("Matching #rrggbb bubble colors."),
});

const CHAT_VISUAL_PREVIEW_MIN_WIDTH = 240;
const CHAT_VISUAL_PREVIEW_MAX_WIDTH = 1_600;
export const CHAT_VISUAL_PREVIEW_DEFAULT_WIDTH = 728;

export const htmlPreviewToolSchema = z.object({
  html: z.string().min(1).max(CHAT_VISUAL_HTML_LIMIT).describe("Self-contained HTML document."),
  width: z
    .number()
    .int()
    .min(CHAT_VISUAL_PREVIEW_MIN_WIDTH)
    .max(CHAT_VISUAL_PREVIEW_MAX_WIDTH)
    .optional()
    .describe(
      `CSS px (${CHAT_VISUAL_PREVIEW_MIN_WIDTH}-${CHAT_VISUAL_PREVIEW_MAX_WIDTH}; default ${CHAT_VISUAL_PREVIEW_DEFAULT_WIDTH}, phone 360).`,
    ),
  appearance: z.enum(["dark", "light"]).optional().describe("Theme (default dark)."),
});

const uiIdentifier = /^[A-Za-z0-9.:-][A-Za-z0-9_.:-]{0,63}$/;
const uiBlockIdSchema = z
  .string()
  .regex(uiIdentifier)
  .refine(isUiBlockId, "Use another id: botId, recipientBotId, recipientBotIds and senderBotId are reserved.");
function uiTextSchema(limit: number) {
  return z.string().nonempty().max(limit);
}

const uiLabelSchema = uiTextSchema(UI_BLOCK_LIMITS.label);
const actionStyle = z.enum(UI_ACTION_STYLES).optional().describe("Default: secondary.");
const uiActionSchema = z.strictObject({
  id: uiBlockIdSchema,
  label: uiLabelSchema,
  style: actionStyle,
  confirm: z.boolean().optional().describe("Require second click on desktop/web."),
});
const uiChoices = z.array(uiLabelSchema).min(1).max(UI_BLOCK_LIMITS.selectOptions);

export const routineNoUpdateToolSchema = z.object({ forNextAgent: z.string().trim().nullish() });

export const routineReportFailureToolSchema = z.object({
  reason: z.string().trim().max(INPUT_LIMITS.routineFailureReason).nullish(),
  withdraw: z.boolean().nullish(),
});

export const ACKNOWLEDGE_REQUEST_ACTIONS = { start: "start", alternative: "alternative", cancel: "cancel" } as const;

export const acknowledgeRequestToolSchema = z.object({
  message: uiTextSchema(UI_BLOCK_LIMITS.title).describe("Short plan intro sentence."),
  steps: z
    .array(
      z.strictObject({
        label: uiLabelSchema.describe("1-2 words."),
        step: uiTextSchema(UI_BLOCK_LIMITS.text).describe("One-line step."),
      }),
    )
    .min(1)
    .max(4),
  startLabel: uiLabelSchema,
  cancelLabel: uiLabelSchema,
  alternativeLabel: uiLabelSchema.optional().describe("Optional smaller alternative."),
});

const confirmationLine = z.strictObject({
  label: uiLabelSchema,
  value: z.string().max(UI_BLOCK_LIMITS.text),
});
const confirmationMenu = z.strictObject({
  label: uiLabelSchema,
  select: uiBlockIdSchema.describe("Key in values (not action)."),
  options: uiChoices.describe("Default first."),
});
const confirmationField = z.union([confirmationLine, confirmationMenu]);
const holdDuration = z.number().int().min(UI_BLOCK_LIMITS.holdMinMs).max(UI_BLOCK_LIMITS.holdMaxMs);
const confirmationSchema = z.strictObject({
  type: z.literal("confirm"),
  title: uiTextSchema(UI_BLOCK_LIMITS.title),
  danger: z.boolean().optional().describe("Require holding primary button."),
  confirmHold: holdDuration.optional(),
  fields: z.array(confirmationField).max(UI_BLOCK_LIMITS.confirmFields).optional(),
  preview: uiTextSchema(UI_BLOCK_LIMITS.preview).optional().describe("Markdown preview."),
  actions: z
    .array(uiActionSchema)
    .min(1)
    .max(UI_BLOCK_LIMITS.actions)
    .describe("No Hold/Later/Skip (Skip is built in)."),
});

export const askUiToolSchema = z.object({
  blockId: uiBlockIdSchema.optional(),
  block: confirmationSchema,
});

const apiKeyNameSchema = z.string().regex(API_KEY_NAME_PATTERN).describe("Env var name, e.g. OPENAI_API_KEY.");

export const requestApiKeyToolSchema = z.strictObject({
  name: apiKeyNameSchema,
  title: uiTextSchema(UI_BLOCK_LIMITS.title).describe("Purpose in user's language."),
  placeholder: uiLabelSchema.optional().describe("Hint, e.g. sk-… (never real key)."),
  submit: uiLabelSchema.optional(),
  replace: z
    .boolean()
    .optional()
    .describe(
      "For a saved key: true only if the user wants to change it or who can use it, or the service refused it. Never because its path cannot be read.",
    ),
});

export const removeApiKeyToolSchema = z.strictObject({
  name: z.string().regex(API_KEY_NAME_PATTERN),
  confirm: z.string().optional(),
});

export const sendGmailDraftToolSchema = z.strictObject({
  draftId: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .refine((value) => value !== "." && value !== ".." && !/\p{Cs}/u.test(value), "Invalid Gmail draft id.")
    .describe("Draft id from create_draft."),
});

export const sendOutlookDraftToolSchema = z.strictObject({
  draftId: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .refine((value) => value !== "." && value !== "..", "Invalid Outlook draft id.")
    .describe("Draft id from Outlook Mail create_draft."),
});

export const saveGmailAttachmentsToolSchema = z.strictObject({
  id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/u)
    .describe("Gmail thread or message id."),
});

export const requestLocationToolSchema = z.strictObject({
  reason: uiTextSchema(UI_BLOCK_LIMITS.title).describe("Purpose in user's language."),
});

const healthReasonSchema = uiTextSchema(UI_BLOCK_LIMITS.title).describe("Purpose in user's language.");
const healthTimeSchema = z.iso.datetime({ offset: true });

export const readHealthToolSchema = z.strictObject({
  reason: healthReasonSchema,
  types: z.array(z.enum(HEALTH_TYPES)).min(1).max(HEALTH_TYPES.length),
  start: healthTimeSchema,
  end: healthTimeSchema.optional().describe("Default: now."),
  interval: z.enum(HEALTH_INTERVALS).optional().describe("Default: day."),
});

export const writeHealthToolSchema = z.strictObject({
  reason: healthReasonSchema,
  entries: z
    .array(
      z.strictObject({
        type: z.enum(HEALTH_WRITABLE_TYPES),
        value: z.number().optional(),
        start: healthTimeSchema.optional(),
        end: healthTimeSchema.optional(),
        activity: z.enum(HEALTH_WORKOUT_ACTIVITIES).optional(),
        energyKcal: z.number().optional(),
        distanceMeters: z.number().optional(),
      }),
    )
    .min(1)
    .max(HEALTH_LIMITS.writeEntries),
});

export const saveApiKeyToolSchema = z.strictObject({
  name: apiKeyNameSchema,
  key: z.string().trim().min(1).max(VAULT_API_KEY_LIMIT),
  notes: z.string().max(VAULT_NOTES_LIMIT).optional().describe("Purpose (never secret); omit to keep."),
});

export const webSearchToolSchema = z.strictObject({
  query: z.string().trim().min(1).max(1_000),
});

export const serverInstallCommandToolSchema = z.strictObject({
  name: z.string().trim().min(INPUT_LIMITS.serverNameMin).max(INPUT_LIMITS.serverName),
});

export const sendToChannelToolSchema = z.strictObject({
  channelId: z.string().min(1).max(INPUT_LIMITS.identifier),
  text: z.string().trim().min(1).max(INPUT_LIMITS.messageText),
  recipientAgentIds: z.array(z.string().min(1).max(INPUT_LIMITS.identifier)).max(INPUT_LIMITS.hostAgents).optional(),
  paths: z.array(z.string().min(1).max(INPUT_LIMITS.path)).max(INPUT_LIMITS.attachments).optional(),
  historyScope: channelHistoryScopeSchema.describe("Optional history window/run filter.").optional(),
  note: z.boolean().optional(),
});

export const MARKETPLACE_APP_IDS: readonly string[] = [
  ...pluginCatalog.plugins.map((plugin) => plugin.slug),
  OUTLOOK_MAIL_SLUG,
  OUTLOOK_CALENDAR_SLUG,
  ...CONNECTOR_IDS,
];

export const OPENBOT_TOOL_DEFINITIONS: readonly OpenBotToolDefinition[] = [
  ...CHANNEL_TOOL_DEFINITIONS,
  ...MESSAGING_TOOL_DEFINITIONS,
  ...HISTORY_TOOL_DEFINITIONS,
  ...DATA_TOOL_DEFINITIONS,
  ...LOCAL_SKILL_TOOL_DEFINITIONS,
  ...ROUTINE_FLOW_TOOL_DEFINITIONS,
  ...WORKFLOW_TOOL_DEFINITIONS,
  WORKFLOW_ANSWER_TOOL_DEFINITION,
  ...CRM_TOOL_DEFINITIONS,
  ...EMAIL_TOOL_DEFINITIONS,
  ...CREDIT_MEDIA_TOOL_DEFINITIONS,
  ...MCP_SERVER_TOOL_DEFINITIONS,
  {
    name: "list_sites",
    description: "List static sites on this OpenBot server with limit and used slots.",
    shape: {},
  },
  {
    name: "publish_site",
    description: "Publish a new static site on explicit user request (source inside workspace or OpenBot Shared).",
    shape: {
      sourcePath: z.string().min(1).max(INPUT_LIMITS.path),
      title: z.string().min(1).max(120),
      description: z.string().min(1).max(500),
      spaFallback: z.boolean().optional(),
    },
  },
  {
    name: "replace_site",
    description: "Replace an owned static site on explicit request (keeps URL).",
    shape: {
      siteId: z.string().min(1).max(INPUT_LIMITS.identifier),
      sourcePath: z.string().min(1).max(INPUT_LIMITS.path),
      title: z.string().min(1).max(120),
      description: z.string().min(1).max(500),
      spaFallback: z.boolean().optional(),
    },
  },
  {
    name: "delete_site",
    description: "Delete an owned static site on explicit user request.",
    shape: { siteId: z.string().min(1).max(INPUT_LIMITS.identifier) },
  },
  {
    name: "attach_files_to_response",
    description: "Attach local files to reply (optional Library folder).",
    shape: {
      paths: z.array(z.string().min(1).max(INPUT_LIMITS.path)).min(1).max(INPUT_LIMITS.attachments),
      folder: libraryFolderArgument.optional(),
    },
  },
  {
    name: "list_library_folders",
    description: "List Library folders/files (ids and stored paths) and workflow files; pass folder for one folder.",
    shape: listLibraryFoldersToolSchema.shape,
  },
  {
    name: "organize_library",
    description:
      "Organize Library folders/files using ids/paths from list_library_folders (no disk changes): create (makes folder + places files), rename, move (into to or top level), delete (keeps files unfiled), place (into to or unfile). Only rename/delete on request.",
    shape: organizeLibraryToolSchema.shape,
  },
  {
    name: "dashboard",
    description:
      'Dashboard cards (add/remove on request). list returns summaries; list(cardId) returns full details/chart. add needs title, request, refresh {command,everySeconds:10-86400} (no model; exit 1 on failure), and chart|number|numbers(2-4)|text. buttons (<=3) replace set, [] clears; text takes [Approve](action:id "primary"). By cardId: update, move(before), resize(1-4), remove; refresh:null stops. tab: listed or new.',
    shape: dashboardToolSchema.shape,
  },
  {
    name: "dashboard_page",
    description: DASHBOARD_PAGE_TOOL_DESCRIPTION,
    shape: dashboardPageToolSchema.shape,
  },
  PLAYTEST_GAME_TOOL,
  PREVIOUS_GAME_FILE_TOOL,
  STUDIO_VISITOR_DATA_TOOL,
  {
    name: "html_preview",
    description: `Preview HTML privately before html_render; inspect screenshot/console and fix errors. ${VISUAL_PAGE_RULES}`,
    shape: htmlPreviewToolSchema.shape,
  },
  {
    name: "html_render",
    description: `Render HTML above reply (or inline via its link alone on a line). Do not repeat it. ${VISUAL_PAGE_RULES} ${VISUAL_PAGE_ACTIONS}`,
    shape: htmlRenderToolSchema.shape,
  },
  {
    name: "set_backdrop",
    description:
      "Set a full-screen sandboxed HTML backdrop behind the OpenBot window (on request only; replaces previous). No controls or text; plain center; follow resize; animate via requestAnimationFrame and honor prefers-reduced-motion.",
    shape: setBackdropToolSchema.shape,
  },
  {
    name: PROACTIVITY_TOOL,
    description: PROACTIVITY_TOOL_DESCRIPTION,
    shape: proactivityToolSchema.shape,
  },
  {
    name: CUSTOM_WIDGET_TOOL,
    description: CUSTOM_WIDGET_TOOL_DESCRIPTION,
    shape: customWidgetToolSchema.shape,
  },
  {
    name: "list_capture_sources",
    description: "List host displays (ids, bounds, scale) and windows (ids, titles) for capture_screen.",
    shape: {},
  },
  {
    name: "capture_screen",
    description:
      "Capture a display, window, or desktop-point region on this computer (user approves each capture). Call list_capture_sources first.",
    shape: captureScreenToolShape,
  },
  {
    name: USER_COMPUTER_TOOL,
    description:
      "Act on the requester's shared computer (run commands, files, open URLs, screenshots, list/rename machines; user may approve).",
    shape: userComputerToolShape,
  },
  {
    name: "web_search",
    description:
      "Search the web for current facts (one question; returns answer + URLs). Use openbot_browser to open pages.",
    shape: webSearchToolSchema.shape,
  },
  {
    name: "create_server_install_command",
    description:
      "Generate a one-time 15-min root SSH install command linking a Linux computer/VPS to the user's OpenBot account. Never save, show, or share it.",
    shape: serverInstallCommandToolSchema.shape,
  },
  {
    name: "read_video",
    description: "Read a public video URL (YouTube, X, TikTok, Instagram, Facebook): metadata, transcript, and frames.",
    shape: readVideoToolShape,
  },
  {
    name: "read_image",
    description: "Inspect a local PNG/JPEG image upright with its dimensions.",
    shape: readImageToolShape,
  },
  {
    name: "read_document",
    description: "Read text from a local PDF file (up to 30 pages/call, with page numbers; no OCR on scans).",
    shape: readDocumentToolShape,
  },
  {
    name: "list_sections",
    description: "List sidebar sections (folders) with stable ids and assigned agents/channels.",
    shape: {},
  },
  {
    name: "create_section",
    description: "Create a sidebar section (folder), optionally inside parentId. List sections first.",
    shape: createSectionToolSchema.shape,
  },
  {
    name: "move_section",
    description: "Move a sidebar section into parentId (null = top level).",
    shape: moveSectionToolSchema.shape,
  },
  {
    name: "rename_section",
    description: "Rename a custom sidebar section.",
    shape: renameSectionToolSchema.shape,
  },
  {
    name: "delete_section",
    description: "Delete a custom sidebar section; its agents and subfolders move up one level.",
    shape: deleteSectionToolSchema.shape,
  },
  {
    name: "assign_agent_section",
    description: "Assign an agent or channel (as agentId) to a sidebar section (null ungroups).",
    shape: assignAgentSectionToolSchema.shape,
  },
  {
    name: "list_channels",
    description: "List open channels (id, name, lead, members, instructions preview). Folders are not channels.",
    shape: listChannelsToolSchema.shape,
  },
  {
    name: "send_to_channel",
    description:
      "Post a request to a channel (write full brief; optional paths and recipientAgentIds; results return here). Set note: true for no-action notices. In channel tasks, use channel_assign/channel_transfer.",
    shape: sendToChannelToolSchema.shape,
  },
  {
    name: "create_channel",
    description: "Create a shared channel for member agents, with optional icon or image.",
    shape: createChannelToolSchema.shape,
  },
  {
    name: "update_channel",
    description: "Update or archive a channel from list_channels (pass only changed fields).",
    shape: updateChannelToolSchema.shape,
  },
  {
    name: "list_agents",
    description: "List local agents with id, name, title, description, status, queues, and waits. Read-only.",
    shape: {},
  },
  {
    name: "list_models",
    description:
      "List provider models (id, name, efforts, defaults) and accounts (default first); to change or switch an agent's or your own model/provider, call update_profile next. Pass query to search all models. Read-only.",
    shape: listModelsToolSchema.shape,
    advertisedSchema: advertisedListModelsToolSchema,
  },
  {
    name: DELEGATE_TASK_TOOL,
    description:
      "Run a scoped subagent job on any connected provider or model (from list_models). Pass a self-contained task with no secrets and a short task title (no provider/model prefix). Call in parallel for independent subtasks; set tools: false for pure reasoning.",
    shape: delegateTaskToolSchema.shape,
  },
  {
    name: READ_USAGE_TOOL,
    description: "Read provider account quota remaining (percent and reset per window; read-only).",
    shape: readUsageToolSchema.shape,
  },
  {
    name: "interrupt_agent",
    description:
      "Stop another agent's turn on your message, this chat's threads in it and queued requests (not user/routine/channel/other-agent work).",
    shape: interruptAgentToolSchema.shape,
  },
  {
    name: ANSWER_TEAMMATE_QUESTION_TOOL,
    description: "Answer a teammate's relayed question using only the user's words or your request (answers in order).",
    shape: answerTeammateQuestionToolSchema.shape,
  },
  {
    name: "read_agent",
    description:
      "Read one local agent's config (omit agentId for self): profile, provider/model/effort/account/backups, access, permissions, Computer Use, browser profile, skills, routines, MCP servers. Read-only.",
    shape: readAgentToolSchema.shape,
  },
  {
    name: "create_agent",
    description:
      "Create a persistent local agent with its profile and first task (inherits your provider/model/effort/account/access/Computer Use unless specified; call list_models first). Add skills/routines after; pass extra host folders if needed.",
    shape: createAgentToolSchema.shape,
    advertisedSchema: advertisedCreateAgentToolSchema,
  },
  {
    name: "update_profile",
    description:
      "Update a local agent's or your own profile, avatar (avatarHue/avatarPath), provider/model/effort/account, backupModels (replaces list), access (workspace only), computerUse (false only), or notifications. Call list_models before model/account/backup changes; runtime changes apply next turn. Batch: update_agents.",
    shape: updateProfileToolSchema.shape,
    advertisedSchema: advertisedUpdateProfileToolSchema,
  },
  {
    name: "update_agents",
    description:
      "Apply provider/model/effort/backupModels/access(workspace)/computerUse(false)/notifications to multiple agents in one call (per-agent results; report failures). Call list_models first.",
    shape: updateAgentsToolSchema.shape,
    advertisedSchema: advertisedUpdateAgentsToolSchema,
  },
  {
    name: "set_browser_profile",
    description: "Move local agents to a shared browser profile (owner approves; closes moved agents' open tabs).",
    shape: setBrowserProfileToolSchema.shape,
  },
  {
    name: "add_agent_folders",
    description:
      "Grant an agent write access to extra host folders (owner approves). For new agents, use create_agent.folders.",
    shape: addAgentFoldersToolSchema.shape,
  },
  {
    name: "set_commit_co_author",
    description: "Toggle the OpenBot git commit co-author trailer for all agents (owner approves).",
    shape: setCommitCoAuthorToolSchema.shape,
  },
  {
    name: "delete_agent",
    description: "Delete other idle local agents with their chats/files/history (owner approves; irreversible).",
    shape: deleteAgentToolSchema.shape,
  },
  {
    name: "start_new_chat",
    description:
      "Reset chat context for yourself or another allowed agentId after this turn ends (save memories/files first; earlier history remains searchable). Must be enabled in settings.",
    shape: startNewChatToolSchema.shape,
  },
  {
    name: "list_routines",
    description:
      "List scheduled (routines) and webhook (webhookRoutines) routines for self or agentId before updating/deleting.",
    shape: {
      agentId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
      routineId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
    },
  },
  {
    name: "create_routine",
    description:
      "Create an active scheduled routine for self or agentId (multi-step graphs: edit_workflow). Uses requester/server timezone; interval/advanced-every/custom >=3 min; once runs once then pauses.",
    shape: {
      agentId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
      name: z.string().min(1).max(INPUT_LIMITS.routineName),
      instruction: routineInstructionZodSchema,
      schedule: routineScheduleZodSchema,
      active: z.boolean().optional(),
      timezone: z.string().min(1).max(128).describe("IANA timezone, e.g. Europe/Warsaw.").optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyZodSchema.optional(),
      runIn: routineRunPlaceZodSchema.optional(),
      checkScript: routineCheckScriptZodSchema.optional(),
      endsAt: z
        .string()
        .min(1)
        .max(64)
        .describe("ISO 8601 with offset for temporary routines (not once); call complete_routine if met early.")
        .optional(),
    },
    advertisedSchema: z.strictObject({
      agentId: z.string().optional(),
      name: z.string(),
      instruction: routineInstructionZodSchema,
      schedule: advertisedRoutineScheduleZodSchema,
      active: z.boolean().optional(),
      timezone: z.string().optional().describe("IANA timezone."),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyZodSchema.optional(),
      runIn: routineRunPlaceZodSchema.optional(),
      checkScript: routineCheckScriptZodSchema.optional(),
      endsAt: z.string().optional().describe("ISO 8601 with offset (not once)."),
    }),
  },
  {
    name: CREATE_WEBHOOK_ROUTINE_TOOL,
    description:
      "Create an active signed-HTTP webhook routine for self or agentId (person turns only). Returns URL and request format; signing secret is in Routines settings (never ask for it).",
    shape: {
      agentId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
      name: z.string().min(1).max(INPUT_LIMITS.routineName),
      instruction: z
        .string()
        .min(1)
        .max(INPUT_LIMITS.routineInstruction)
        .describe(`Handle request body (untrusted). ${ROUTINE_INSTRUCTION_RULE}`),
      eventType: webhookEventTypeZodSchema.optional(),
      filters: webhookFiltersZodSchema.optional(),
      active: z.boolean().optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      runIn: routineRunPlaceZodSchema.optional(),
    },
  },
  {
    name: UPDATE_WEBHOOK_ROUTINE_TOOL,
    description:
      "Update, pause, or resume a webhook routine by routineId from list_routines (person turns only; omitted fields stay; filters replaces all, [] clears; URL/secret stay).",
    shape: {
      agentId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
      routineId: z.string().min(1).max(INPUT_LIMITS.identifier),
      name: z.string().min(1).max(INPUT_LIMITS.routineName).optional(),
      instruction: z.string().min(1).max(INPUT_LIMITS.routineInstruction).optional(),
      eventType: webhookEventTypeZodSchema.optional(),
      filters: webhookFiltersZodSchema.optional(),
      active: z.boolean().optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      runIn: routineRunPlaceZodSchema.optional(),
    },
  },
  {
    name: "update_routine",
    description:
      "Update, pause, or resume a scheduled routine (omitted fields stay; >=3 min; completed once needs new future once schedule). Webhooks: update_webhook_routine.",
    shape: {
      agentId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
      routineId: z.string().min(1).max(INPUT_LIMITS.identifier),
      name: z.string().min(1).max(INPUT_LIMITS.routineName).optional(),
      instruction: routineInstructionZodSchema.describe("New text").optional(),
      schedule: routineScheduleZodSchema.optional(),
      active: z.boolean().optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyUpdateZodSchema.optional(),
      runIn: routineRunPlaceZodSchema.optional(),
      checkScript: routineCheckScriptUpdateZodSchema.optional(),
      endsAt: z
        .string()
        .max(64)
        .nullable()
        .describe("ISO 8601 with offset; null removes (person turns only to extend/remove/resume).")
        .optional(),
    },
    advertisedSchema: z.strictObject({
      agentId: z.string().optional(),
      routineId: z.string(),
      name: z.string().optional(),
      instruction: z.string().optional(),
      schedule: advertisedRoutineScheduleZodSchema.optional(),
      active: z.boolean().optional(),
      limitPolicy: routineLimitPolicyZodSchema.optional(),
      missedPolicy: routineMissedPolicyUpdateZodSchema.optional(),
      runIn: routineRunPlaceZodSchema.optional(),
      checkScript: z.string().nullable().optional().describe("scripts/ executable name; null removes."),
      endsAt: z.string().nullable().optional().describe("ISO 8601 with offset; null removes."),
    }),
  },
  {
    name: "delete_routine",
    description: "Delete a routine for self or agentId.",
    shape: {
      agentId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
      routineId: z.string().min(1).max(INPUT_LIMITS.identifier),
    },
  },
  {
    name: "test_routine",
    description: "Queue one manual test run of a routine for self or agentId.",
    shape: {
      agentId: z.string().min(1).max(INPUT_LIMITS.identifier).optional(),
      routineId: z.string().min(1).max(INPUT_LIMITS.identifier),
    },
  },
  {
    name: COMPLETE_ROUTINE_TOOL,
    description: "Permanently stop a temporary routine (with endsAt) when met early; answer the user in the same turn.",
    shape: {
      routineId: z.string().min(1).max(INPUT_LIMITS.identifier),
    },
  },
  {
    name: ROUTINE_NO_UPDATE_TOOL,
    description:
      "Suppress reply/notification when nothing is reportable in a routine, teammate update, task report, or wait event (write no text with it; Test runs still show).",
    shape: { forNextAgent: z.string().optional() },
  },
  {
    name: ROUTINE_REPORT_FAILURE_TOOL,
    description:
      "Mark a routine run failed when a required service/file/server is unavailable (still write your answer; not for completed runs with bad news).",
    shape: {
      reason: z.string().max(INPUT_LIMITS.routineFailureReason).optional().describe("One-line reason."),
      withdraw: z.boolean().optional(),
    },
  },
  {
    name: AWAIT_EVENT_TOOL,
    description:
      "Open a wait for external work taking >15 min (woken by routine run or script event with waitId; pass routineId to restrict). Tell the user and end turn.",
    shape: awaitEventToolSchema.shape,
  },
  {
    name: CLOSE_WAIT_TOOL,
    description: "Close an open wait when done or impossible (pass agentId for another local agent).",
    shape: closeWaitToolSchema.shape,
  },
  {
    name: LIST_WAITS_TOOL,
    description: "List open waits for self or agentId. Read-only.",
    shape: listWaitsToolSchema.shape,
  },
  {
    name: START_TASK_TOOL,
    description:
      "Start a background task thread; final reply reports here. The brief must stand alone: it can't see this chat.",
    shape: startTaskToolSchema.shape,
  },
  {
    name: MESSAGE_TASK_TOOL,
    description: "Follow up on your task; expectsReply false: FYI.",
    shape: messageTaskToolSchema.shape,
  },
  {
    name: CLOSE_TASK_TOOL,
    description: "Stop and archive your task. Others: archive_threads.",
    shape: closeTaskToolSchema.shape,
  },
  {
    name: ARCHIVE_THREADS_TOOL,
    description: "Archive finished threads by history_search taskIds on user request (user approves).",
    shape: archiveThreadsToolSchema.shape,
  },
  ...MEMORY_RECALL_TOOL_DEFINITIONS,
  {
    name: "remember",
    description: "Stage durable memory (commits on turn end; optional memoryId/site).",
    shape: {
      text: z.string().min(1).max(INPUT_LIMITS.agentMemoryText),
      memoryId: z.string().optional(),
      inclusion: z.enum(["essential", "searchable"]).optional(),
      site: z.string().max(2048).optional(),
    },
  },
  {
    name: "forget_memory",
    description: "Stage deletion of a saved memory by memoryId (commits on turn end).",
    shape: { memoryId: z.string().min(1) },
  },
  {
    name: "ask_user",
    description: "Ask user 1–3 short questions and wait.",
    shape: {
      questions: z
        .array(
          z.strictObject({
            id: z.string().max(INPUT_LIMITS.identifier).optional(),
            header: z.string().max(INPUT_LIMITS.promptHeader).optional(),
            question: z.string().min(1).max(INPUT_LIMITS.promptQuestion),
            detail: z.string().max(INPUT_LIMITS.promptQuestion).optional(),
            isSecret: z.boolean().optional().describe("Mask input."),
            options: z
              .array(
                z.looseObject({
                  label: z.string().min(1).max(INPUT_LIMITS.promptOptionLabel),
                  description: z.string().max(INPUT_LIMITS.promptOptionDescription).optional(),
                }),
              )
              .max(INPUT_LIMITS.promptOptions)
              .optional(),
            multiSelect: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(3),
    },
  },
  {
    name: "acknowledge_request",
    description:
      'Only when plan card is enabled in instructions: show plan card first for >1 min work and wait (not quick/small/routine/teammate/approved work or external chats; user language). Result: {"status":"answered","actionId":"start"|"alternative"|"cancel"|"_text"}, skipped, or expired. skipped/expired: do not start.',
    shape: acknowledgeRequestToolSchema.shape,
  },
  {
    name: "ask_ui",
    description:
      "Show a confirm card with optional Markdown preview and 1-4 buttons and wait (use id edit_preview for editable draft). Result: answered(actionId,values|text), skipped, or expired (do not act on skip/expire). Skip is built in; owner/admin only for danger/confirm. Ids: 1-64 [A-Za-z0-9_.:-], no leading _.",
    shape: askUiToolSchema.shape,
  },
  {
    name: "request_api_key",
    description:
      'Request an API key/token/password via secure form and wait (list_api_keys first; owner/admin only; not external chats). Result: {"status":"saved","name","path"}, {"status":"skipped","next"}, {"status":"already_saved","path","next"} (no form), or expired. Use quoted path: KEY="$(cat \'<path>\')" cmd (never print/log/copy/store in workspace).',
    shape: requestApiKeyToolSchema.shape,
  },
  {
    name: "send_gmail_draft",
    description:
      'Send a Gmail draft from create_draft after owner/admin Send approval. Result: {"status":"sent","messageId","threadId"}, {"actionId":"cancel"}, or expired. Refuses modified drafts; not external chats.',
    shape: sendGmailDraftToolSchema.shape,
  },
  {
    name: "send_outlook_draft",
    description:
      'Send an Outlook draft from create_draft after owner/admin Send approval. Result: {"status":"sent","messageId","conversationId"}, {"actionId":"cancel"}, or expired. Refuses modified drafts; not external chats.',
    shape: sendOutlookDraftToolSchema.shape,
  },
  {
    name: "save_gmail_attachments",
    description:
      'Save Gmail thread/message attachments to workspace (<=10 files, 50 MB). Result: {"saved":[paths],"notSaved":[names]}. Not external chats.',
    shape: saveGmailAttachmentsToolSchema.shape,
  },
  {
    name: "request_location",
    description:
      'Ask the user for their current location (not in channels/external chats). Result: "shared" (lat/lng/accuracy/capturedAt or place), "declined", or "expired".',
    shape: requestLocationToolSchema.shape,
  },
  {
    name: "read_health",
    description: `Read iPhone Apple Health data (user approves; not channels/external chats; <=${HEALTH_LIMITS.values} values, ${HEALTH_LIMITS.rangeDays}d, ${HEALTH_LIMITS.workouts} workouts). Units: steps count; distance m; activeEnergy/dietaryEnergy kcal; heartRate/restingHeartRate bpm; heartRateVariability ms; sleep/mindfulMinutes min; weight kg; bodyFat %; water mL; caffeine mg; protein/carbohydrates/fat g. Result: "shared"|"declined"|"expired"|"waiting" (repeat call when later message says shared).`,
    shape: readHealthToolSchema.shape,
  },
  {
    name: "write_health",
    description:
      'Log entries to iPhone Apple Health on request (user approves; not channels/external chats). Units match read_health; start defaults to now; sleep/mindfulMinutes/workouts need start+end <=24h (workouts need activity); no future times. Result: "saved"|"declined"|"expired"|"waiting" (later message says what was saved; do not repeat).',
    shape: writeHealthToolSchema.shape,
  },
  {
    name: "list_api_keys",
    description: 'List usable API keys (name and path; source "vault" for Vault keys). Never returns values.',
    shape: {},
  },
  {
    name: "save_api_key",
    description:
      'Save a pasted key/token/password to OpenBot Vault for all agents (person OpenBot chat only; never repeat key). Returns {"status":"added"|"updated","name","path"}.',
    shape: saveApiKeyToolSchema.shape,
  },
  {
    name: "remove_api_key",
    description: "Delete a saved API key on user request.",
    shape: removeApiKeyToolSchema.shape,
  },
  {
    name: "suggest_marketplace_app",
    description:
      "Show a connect/fix card for an external service (e.g. notion, brave-search) when shell/browser cannot handle it. Unknown id returns app list.",
    shape: {
      app: z.string().min(1).max(63).describe("App id, e.g. notion."),
    },
  },
  {
    name: "show_setting",
    description:
      "Find an OpenBot/agent setting by keywords, then call again with one id to show a card that opens it (only user changes it).",
    shape: {
      setting: z.string().min(1).max(200).describe("Setting id or feature keywords."),
    },
  },
  {
    name: "send_feedback",
    description:
      "Preview an OpenBot bug/idea in English for public GitHub submission (diagnostics added; user approves). Set found_by=agent and verification for bugs you find; omit unknowns.",
    shape: {
      kind: z.enum(["bug", "idea"]),
      title: z.string().min(1).max(200).describe("Short summary (bugs: op, symptom, error; no private data)."),
      text: z.string().min(1).max(1000).describe("Expected vs actual + error, or desired feature."),
      details: z.string().min(1).max(1000).describe("Steps + last working version, or problem solved.").optional(),
      type: z.enum(FEATURE_REQUEST_TYPES).describe("Ideas only.").optional(),
      area: z.enum(BUG_REPORT_AREAS).optional(),
      severity: z.enum(BUG_REPORT_SEVERITIES).optional(),
      occurrences: z.number().int().positive().describe("Exact count (omit frequency).").optional(),
      frequency: z.enum(BUG_REPORT_FREQUENCIES).describe("Only if explicit.").optional(),
      regression: z.enum(BUG_REPORT_REGRESSIONS).optional(),
      verification: z
        .enum(["observed", "reproduced", "at_risk", "external", "uncertain"])
        .describe("observed: direct mismatch; reproduced: after safe check; at_risk: crash or possible lost work.")
        .optional(),
      operation: z.string().max(80).describe("Failed OpenBot tool name.").optional(),
      found_by: z.enum(FEEDBACK_FINDERS).optional(),
      surface: z.enum(FEEDBACK_SURFACES).optional(),
      same_as: z.number().int().positive().describe("User's existing issue number.").optional(),
    },
  },
  {
    name: "withdraw_feedback",
    description: "Remove a user's sent GitHub feedback report when asked (user approves).",
    shape: { issue: z.number().int().min(1) },
  },
  {
    name: "react_to_user_message",
    description: "Add one Unicode emoji reaction to the current user message for a clear emotional moment.",
    shape: { emoji: z.string().min(1).max(64) },
  },
  {
    name: "pin_message",
    description: "Pin or unpin a finished message in the chat header (cannot unpin user pins).",
    shape: {
      quote: z
        .string()
        .min(1)
        .max(500)
        .describe("Exact substring of target message (omit for current user message).")
        .optional(),
      pinned: z.boolean().describe("Default true; false unpins.").optional(),
    },
  },
  {
    name: "send_message",
    description: "Message OpenBot agents (optional local file paths). Pass replyToMessageId when replying.",
    shape: {
      recipientAgentIds: z.array(z.string()).min(1).max(32),
      text: z.string().min(1).max(100_000),
      paths: z.array(z.string()).max(10).optional(),
      replyToMessageId: z.string().nullable().optional(),
      newThreadTitle: z.string().describe("Start a new thread on one recipient.").optional(),
      expectsReply: z.boolean().describe("Default true; false for one-way updates.").optional(),
    },
  },
];

export const OPENBOT_DYNAMIC_TOOLS = {
  type: "namespace",
  name: "openbot",
  description:
    "Attach files to the current response, keep structured data in the shared SQLite database, and work with persistent OpenBot teammates.",
  tools: OPENBOT_TOOL_DEFINITIONS.map((definition) => ({
    type: "function" as const,
    name: definition.name,
    description: definition.description,
    inputSchema: advertisedJsonSchema(definition.advertisedSchema ?? z.strictObject(definition.shape)),
  })),
} as const;
