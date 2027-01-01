import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  AGENT_ACCESS_MODES,
  AGENT_BACKUP_MODEL_LIMIT,
  AGENT_BACKUP_SWITCH_PERCENT_MAX,
  AGENT_PROVIDERS,
  AGENT_REASONING_EFFORTS,
  type AgentAccess,
  type AgentSummary,
  AVATAR_HUES,
  AVATAR_SEED_PATTERN,
  type AvatarHue,
  agentComputerUseEnabled,
  CYBER_ACCESS_PROGRAMS,
  isAgentProvider,
  isAvatarHue,
  isProviderAccountId,
  isReasoningEffort,
  type UpdateAgentInput,
  workspaceAccessEnforced,
} from "@openbot/contracts/ipc";
import { redactSecrets } from "@openbot/logging";
import { z } from "zod";
import { agentFoldersArgument } from "./agent-folders-tool";
import {
  assignAgentSectionToolSchema,
  createSectionToolSchema,
  deleteSectionToolSchema,
  moveSectionToolSchema,
  renameSectionToolSchema,
} from "./sidebar-tools";

const AVATAR_HUE_NAMES = {
  0: "red",
  30: "orange",
  55: "yellow",
  100: "lime",
  150: "green",
  185: "cyan",
  215: "blue",
  245: "indigo",
  280: "violet",
  320: "magenta",
} as const satisfies Record<AvatarHue, string>;
export const AVATAR_HUE_CHOICES = AVATAR_HUES.map((hue) => `${hue} ${AVATAR_HUE_NAMES[hue]}`).join(", ");

const profileFields = {
  name: z.string().trim().min(1).max(INPUT_LIMITS.agentName),
  title: z.string().max(INPUT_LIMITS.agentTitle),
  description: z.string().max(INPUT_LIMITS.agentDescription),
  avatarSeed: z.string().regex(AVATAR_SEED_PATTERN, "Invalid avatar seed."),
  avatarHue: z
    .number()
    .int()
    .refine(isAvatarHue, `Invalid avatar hue. Use the nearest of ${AVATAR_HUE_CHOICES}, or null for automatic.`)
    .nullable()
    .describe(`${AVATAR_HUES.join("/")} or null.`),
};

export const providerAccountId = z.string().refine(isProviderAccountId, "Use an account id from list_models.");

export const createAgentToolSchema = z
  .object({
    ...profileFields,
    title: profileFields.title.optional(),
    avatarSeed: profileFields.avatarSeed.optional(),
    avatarHue: profileFields.avatarHue.optional(),
    initialMessage: z.string().trim().min(1).max(INPUT_LIMITS.messageText),
    provider: z.enum(AGENT_PROVIDERS).describe("From list_models; omit for yours.").optional(),
    model: z.string().trim().min(1).max(INPUT_LIMITS.modelName).describe("From list_models.").optional(),
    reasoningEffort: z.enum(AGENT_REASONING_EFFORTS).describe("From list_models.").optional(),
    providerAccountId: providerAccountId
      .describe("Account id from list_models; omit for yours with your model, else provider sign-in/pool.")
      .optional(),
    folders: agentFoldersArgument.describe("Extra writable host folder paths (owner approves).").optional(),
  })
  .strict();

export const listModelsToolSchema = z
  .object({
    provider: z.enum(AGENT_PROVIDERS).optional(),
    query: z.string().trim().min(1).max(200).describe("Filter all models by id/name.").optional(),
  })
  .strict();

const backupModelFields = {
  provider: z.string().refine(isAgentProvider, "Use a provider from list_models."),
  model: z.string().trim().min(1).max(INPUT_LIMITS.modelName),
  providerAccountId: providerAccountId.optional(),
  reasoningEffort: z.string().refine(isReasoningEffort, "Use an effort from list_models."),
};
const backupModelsFields = {
  automatic: z.boolean(),
  switchAtPercentLeft: z.number().int().min(0).max(AGENT_BACKUP_SWITCH_PERCENT_MAX),
};

const backupModelToolSchema = z
  .object({
    ...backupModelFields,
    reasoningEffort: backupModelFields.reasoningEffort.optional(),
  })
  .strict();

const backupModelsToolSchema = z
  .object({
    automatic: backupModelsFields.automatic.describe("true: auto-switch on limit/error; false: ask."),
    order: z.array(backupModelToolSchema).max(AGENT_BACKUP_MODEL_LIMIT),
    switchAtPercentLeft: backupModelsFields.switchAtPercentLeft.describe("0=at limit.").optional(),
  })
  .strict();

const agentsBackupModelsToolSchema = z
  .object({
    automatic: backupModelsFields.automatic,
    order: z
      .array(z.object({ ...backupModelFields, reasoningEffort: backupModelFields.reasoningEffort.optional() }).strict())
      .max(AGENT_BACKUP_MODEL_LIMIT),
    switchAtPercentLeft: backupModelsFields.switchAtPercentLeft.optional(),
  })
  .strict();

export const updateProfileToolSchema = z
  .object({
    agentId: z.string().trim().min(1).max(INPUT_LIMITS.identifier),
    name: profileFields.name.optional(),
    title: profileFields.title.optional(),
    description: profileFields.description.optional(),
    avatarSeed: profileFields.avatarSeed.optional(),
    avatarHue: profileFields.avatarHue.optional(),
    avatarPath: z
      .string()
      .trim()
      .min(1)
      .max(INPUT_LIMITS.path)
      .describe("Local PNG/JPEG/WebP <=512 KB; not with avatarSeed.")
      .optional(),
    provider: z.enum(AGENT_PROVIDERS).describe("From list_models.").optional(),
    model: z.string().trim().min(1).max(INPUT_LIMITS.modelName).describe("From list_models.").optional(),
    reasoningEffort: z.enum(AGENT_REASONING_EFFORTS).describe("From list_models.").optional(),
    cyberAccessProgram: z
      .enum(CYBER_ACCESS_PROGRAMS)
      .describe("Codex Daybreak option from list_models (standard, daybreakBlue, daybreakRed).")
      .optional(),
    providerAccountId: providerAccountId
      .nullable()
      .describe("Account id from list_models ('default' or null for provider sign-in/pool).")
      .optional(),
    providerAccountEmail: z.string().trim().optional(),
    backupModels: backupModelsToolSchema.nullable().describe("Replaces list; null removes.").optional(),
    access: z.enum(AGENT_ACCESS_MODES).describe("workspace restricts writes; only user can set full.").optional(),
    computerUse: z.boolean().describe("false disables; only user can enable.").optional(),
    notifications: z.boolean().optional(),
  })
  .strict();

const UPDATE_AGENTS_LIMIT = 100;

const updateProfileFields = updateProfileToolSchema.shape;

export const updateAgentsToolSchema = z
  .object({
    agentIds: z
      .array(updateProfileFields.agentId)
      .min(1)
      .max(UPDATE_AGENTS_LIMIT)
      .refine((ids) => new Set(ids).size === ids.length, "Pass each agent id once.")
      .describe("Ids from list_agents."),
    provider: updateProfileFields.provider,
    model: updateProfileFields.model,
    reasoningEffort: updateProfileFields.reasoningEffort,
    cyberAccessProgram: updateProfileFields.cyberAccessProgram,
    backupModels: agentsBackupModelsToolSchema.nullable().optional(),
    access: z.enum(AGENT_ACCESS_MODES).optional(),
    computerUse: z.boolean().optional(),
    notifications: updateProfileFields.notifications,
  })
  .strict();

export const readAgentToolSchema = z
  .object({
    agentId: z.string().trim().min(1).max(INPUT_LIMITS.identifier).describe("Or self").optional(),
    path: z.string().optional(),
  })
  .strict();

const advertisedAvatarHue = z
  .number()
  .int()
  .nullable()
  .optional()
  .describe(`${AVATAR_HUES.join("/")} or null.`);
const advertisedBackupModels = z
  .object({
    automatic: z.boolean(),
    order: z.array(z.object({ provider: z.string(), model: z.string() }).catchall(z.unknown())),
    switchAtPercentLeft: z.number().int().optional(),
  })
  .nullable()
  .describe(
    "Replaces list ({automatic,order:[{provider,model,providerAccountId?,reasoningEffort?}],switchAtPercentLeft?}); null removes.",
  );

export const advertisedCreateAgentToolSchema = z.strictObject({
  name: z.string(),
  title: z.string().optional(),
  description: z.string(),
  avatarSeed: z.string().optional(),
  avatarHue: advertisedAvatarHue,
  initialMessage: z.string(),
  provider: z.string().optional().describe("From list_models; omit for yours."),
  model: z.string().optional().describe("From list_models."),
  reasoningEffort: z.string().optional().describe("From list_models."),
  providerAccountId: z.string().optional().describe("Account id from list_models."),
  folders: z.array(z.string()).optional().describe("Extra writable host folders (owner approves)."),
});

export const advertisedListModelsToolSchema = z.strictObject({
  provider: z.string().optional(),
  query: z.string().optional().describe("Filter all models by id/name."),
});

export const advertisedUpdateProfileToolSchema = z.strictObject({
  agentId: z.string(),
  name: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  avatarSeed: z.string().optional(),
  avatarHue: advertisedAvatarHue,
  avatarPath: z.string().optional().describe("Local PNG/JPEG/WebP <=512 KB; not with avatarSeed."),
  provider: z.string().optional().describe("From list_models."),
  model: z.string().optional().describe("From list_models."),
  reasoningEffort: z.string().optional().describe("From list_models."),
  providerAccountId: z.string().nullable().optional().describe("Account id, 'default', or null."),
  providerAccountEmail: z.string().optional(),
  backupModels: advertisedBackupModels.optional(),
  access: z.enum(AGENT_ACCESS_MODES).optional().describe("workspace only; user sets full."),
  computerUse: z.boolean().optional().describe("false disables; user enables."),
  notifications: z.boolean().optional(),
});

export const advertisedUpdateAgentsToolSchema = z.strictObject({
  agentIds: z.array(z.string()).describe("Ids from list_agents."),
  provider: z.string().optional().describe("From list_models."),
  model: z.string().optional().describe("From list_models."),
  reasoningEffort: z.string().optional().describe("From list_models."),
  backupModels: advertisedBackupModels.optional(),
  access: z.enum(AGENT_ACCESS_MODES).optional(),
  computerUse: z.boolean().optional(),
  notifications: z.boolean().optional(),
});

export const PROFILE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "list_models",
  "read_agent",
  "create_agent",
  "update_profile",
  "update_agents",
  "set_browser_profile",
  "add_agent_folders",
  "set_commit_co_author",
  "delete_agent",
]);

export function widensAgentSettings(
  target: AgentSummary,
  access: AgentAccess | undefined,
  computerUse: boolean | undefined,
): boolean {
  return (
    (access === "full" && workspaceAccessEnforced(target)) || (computerUse === true && !agentComputerUseEnabled(target))
  );
}

export function restrictionInput(
  access: AgentAccess | undefined,
  computerUse: boolean | undefined,
): Pick<UpdateAgentInput, "access" | "computerUse"> {
  return { ...(access === "workspace" ? { access } : {}), ...(computerUse === false ? { computerUse } : {}) };
}

const UNSUPPORTED_PROFILE_FIELDS = "Remove unsupported profile fields.";
const NAMED_REFUSED_FIELDS = 5;
const NAMEABLE_FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

function refusedFieldsText(keys: readonly string[]): string {
  const named = keys
    .filter((key) => NAMEABLE_FIELD.test(key) && redactSecrets(key) === key)
    .slice(0, NAMED_REFUSED_FIELDS);
  const others = keys.length - named.length;
  if (named.length === 0) return `Refused fields: ${others} (names hidden).`;
  return `Refused fields: ${named.join(", ")}${others > 0 ? ` and ${others} more` : ""}.`;
}

export function profileToolErrorMessage(
  error: unknown,
  unsupportedFields: (path: readonly PropertyKey[]) => string = () => UNSUPPORTED_PROFILE_FIELDS,
): string {
  if (!(error instanceof z.ZodError)) return error instanceof Error ? error.message : String(error);
  const details: string[] = [];
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      details.push(unsupportedFields(issue.path), refusedFieldsText(issue.keys));
      continue;
    }
    const field = issue.path.join(".") || "arguments";
    if (issue.code === "too_big" && issue.origin === "string" && typeof issue.input === "string") {
      details.push(`${field} has ${issue.input.length} characters. Reduce it to ${issue.maximum} characters or fewer.`);
    } else {
      details.push(`${field}: ${issue.message}`);
    }
  }
  return `${details.join(" ")} Correct the arguments and retry.`;
}

const PROFILE_TOOL_FIELDS: ReadonlyMap<string, readonly string[]> = new Map([
  ["create_agent", Object.keys(createAgentToolSchema.shape)],
  ["update_profile", Object.keys(updateProfileToolSchema.shape)],
  ["update_agents", Object.keys(updateAgentsToolSchema.shape)],
  ["create_section", Object.keys(createSectionToolSchema.shape)],
  ["move_section", Object.keys(moveSectionToolSchema.shape)],
  ["rename_section", Object.keys(renameSectionToolSchema.shape)],
  ["delete_section", Object.keys(deleteSectionToolSchema.shape)],
  ["assign_agent_section", Object.keys(assignAgentSectionToolSchema.shape)],
]);
const BACKUP_MODELS_FIELDS = Object.keys(backupModelsToolSchema.shape).join(", ");
const BACKUP_MODEL_FIELDS = Object.keys(backupModelToolSchema.shape).join(", ");

export function profileAgentToolErrorMessage(tool: string, error: unknown): string {
  return profileToolErrorMessage(error, (path) => {
    const toolFields = path.length === 0 ? PROFILE_TOOL_FIELDS.get(tool) : undefined;
    if (toolFields) return `${UNSUPPORTED_PROFILE_FIELDS} ${tool} takes only: ${toolFields.join(", ")}.`;
    if ((tool !== "update_profile" && tool !== "update_agents") || path[0] !== "backupModels")
      return UNSUPPORTED_PROFILE_FIELDS;
    const entryFields = `Each backupModels.order entry takes only: ${BACKUP_MODEL_FIELDS}.`;
    if (path.length === 1)
      return `${UNSUPPORTED_PROFILE_FIELDS} backupModels takes only: ${BACKUP_MODELS_FIELDS}. ${entryFields}`;
    if (path.length === 3 && path[1] === "order" && typeof path[2] === "number")
      return `${UNSUPPORTED_PROFILE_FIELDS} ${entryFields}`;
    return UNSUPPORTED_PROFILE_FIELDS;
  });
}
