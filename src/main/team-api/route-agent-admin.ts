import {
  type AgentBackupModels,
  parseSetAgentDefaultChoiceInput,
  parseUpdateAgentAdminSettingsInput,
  parseUpdateAgentAutoContinueInput,
  parseUpdateAgentBackupModelsInput,
  parseUpdateAgentBuiltinMemoryInput,
  parseUpdateAgentCompactionSizeInput,
  parseUpdateAgentCyberAccessInput,
  parseUpdateAgentDefaultsInput,
  parseUpdateAgentEmailSendInput,
  parseUpdateAgentFastModeInput,
  parseUpdateAgentHostSettingsInput,
  parseUpdateAgentMemorySourceInput,
  parseUpdateAgentNewChatInput,
  parseUpdateAgentPlanCardInput,
  parseUpdateAgentSpeedInput,
  parseUpdateAgentTaskLimitInput,
  sameAgentModelChoice,
  withAgentBackupSwitchPercent,
} from "@openbot/contracts/ipc";
import { AGENT_ADMIN_CAPABILITY, AGENT_ADMIN_ROUTES } from "@openbot/contracts/team-protocol/agent-admin-v1";
import { AGENT_AUTO_CONTINUE_ROUTES } from "@openbot/contracts/team-protocol/agent-auto-continue-v1";
import {
  AGENT_BACKUP_MODEL_EFFORT_CAPABILITY,
  AGENT_BACKUP_MODELS_CAPABILITY,
  AGENT_BACKUP_MODELS_ROUTES,
  AGENT_BACKUP_SWITCH_PERCENT_CAPABILITY,
} from "@openbot/contracts/team-protocol/agent-backup-models-v1";
import {
  AGENT_BUILTIN_MEMORY_CAPABILITY,
  AGENT_BUILTIN_MEMORY_ROUTES,
} from "@openbot/contracts/team-protocol/agent-builtin-memory-v1";
import { AGENT_COMPACTION_SIZE_ROUTES } from "@openbot/contracts/team-protocol/agent-compaction-size-v1";
import { AGENT_CYBER_ACCESS_ROUTES } from "@openbot/contracts/team-protocol/agent-cyber-access-v1";
import { AGENT_DEFAULTS_CAPABILITY, AGENT_DEFAULTS_ROUTES } from "@openbot/contracts/team-protocol/agent-defaults-v1";
import {
  AGENT_EMAIL_SEND_CAPABILITY,
  AGENT_EMAIL_SEND_ROUTES,
} from "@openbot/contracts/team-protocol/agent-email-send-v1";
import {
  AGENT_FAST_MODE_CAPABILITY,
  AGENT_FAST_MODE_ROUTES,
} from "@openbot/contracts/team-protocol/agent-fast-mode-v1";
import {
  AGENT_AUTOMATION_LEVEL_CAPABILITY,
  AGENT_HOST_SETTINGS_CAPABILITY,
  AGENT_HOST_SETTINGS_ROUTES,
} from "@openbot/contracts/team-protocol/agent-host-settings-v1";
import {
  AGENT_MEMORY_SOURCE_CAPABILITY,
  AGENT_MEMORY_SOURCE_ROUTES,
  AGENT_MEMORY_SOURCE_SELF_HOSTED_CAPABILITY,
} from "@openbot/contracts/team-protocol/agent-memory-source-v1";
import { AGENT_NEW_CHAT_CAPABILITY, AGENT_NEW_CHAT_ROUTES } from "@openbot/contracts/team-protocol/agent-new-chat-v1";
import {
  AGENT_PLAN_CARD_CAPABILITY,
  AGENT_PLAN_CARD_ROUTES,
} from "@openbot/contracts/team-protocol/agent-plan-card-v1";
import { AGENT_SPEED_CAPABILITY, AGENT_SPEED_ROUTES } from "@openbot/contracts/team-protocol/agent-speed-v1";
import {
  AGENT_TASK_LIMIT_CAPABILITY,
  AGENT_TASK_LIMIT_ROUTES,
} from "@openbot/contracts/team-protocol/agent-task-limit-v1";
import { MODEL_STEERING_CAPABILITY, MODEL_STEERING_ROUTES } from "@openbot/contracts/team-protocol/model-steering-v1";
import { sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../../backend/effect-boundary";
import { AgentNotFoundError } from "../agent-admin-settings";
import { MemorySourceAccountError } from "../agent-host-settings";
import { EmailError } from "../email/email-operations";
import type { TeamApiAdmin, TeamApiProviderAccounts } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import {
  parsedInput,
  readJson,
  requireAdmin,
  requireAgentLevel,
  requireVisibleBodyAgent,
  stringField,
} from "./request-helpers";

export async function routeAgentAdmin(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_ADMIN_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_ADMIN_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agents;
  if (!settings || !capabilities.has(AGENT_ADMIN_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.read(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentAdminSettingsInput, body, "Invalid agent settings update.");
    return json(200, await runCauseEffect(settings.update(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentHostSettings(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_HOST_SETTINGS_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_HOST_SETTINGS_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_HOST_SETTINGS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    const withLevel = (value: ReturnType<typeof settings.read>) => {
      if (capabilities.has(AGENT_AUTOMATION_LEVEL_CAPABILITY)) return value;
      const { automationLevel: _omitted, ...rest } = value;
      return rest;
    };
    if (read) return json(200, withLevel(settings.read(stringField(body, "agentId"))));
    const input = parsedInput(parseUpdateAgentHostSettingsInput, body, "Invalid agent settings update.");
    if (input.automationLevel !== undefined && !capabilities.has(AGENT_AUTOMATION_LEVEL_CAPABILITY))
      throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
    return json(200, withLevel(await runCauseEffect(settings.update(input))));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

function keepSavedEfforts(next: AgentBackupModels | null, saved: AgentBackupModels | null): AgentBackupModels | null {
  if (!next || !saved) return next;
  return {
    ...next,
    order: next.order.map((choice) => {
      const reasoningEffort = saved.order.find((other) => sameAgentModelChoice(other, choice))?.reasoningEffort;
      return reasoningEffort === undefined ? choice : { ...choice, reasoningEffort };
    }),
  };
}

export async function routeAgentBackupModels(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_BACKUP_MODELS_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_BACKUP_MODELS_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_BACKUP_MODELS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readBackupModels(stringField(body, "agentId")));
    let input = parsedInput(parseUpdateAgentBackupModelsInput, body, "Invalid backup models.");
    if (!capabilities.has(AGENT_BACKUP_MODEL_EFFORT_CAPABILITY))
      input = {
        ...input,
        backupModels: keepSavedEfforts(input.backupModels, settings.readBackupModels(input.agentId).backupModels),
      };
    if (!capabilities.has(AGENT_BACKUP_SWITCH_PERCENT_CAPABILITY) && input.backupModels)
      input = {
        ...input,
        backupModels: withAgentBackupSwitchPercent(
          input.backupModels,
          settings.readBackupModels(input.agentId).backupModels?.switchAtPercentLeft,
        ),
      };
    return json(200, await runCauseEffect(settings.updateBackupModels(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentTaskLimit(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_TASK_LIMIT_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_TASK_LIMIT_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_TASK_LIMIT_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readTaskLimit(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentTaskLimitInput, body, "Invalid task limit.");
    return json(200, await runCauseEffect(settings.updateTaskLimit(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentNewChat(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_NEW_CHAT_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_NEW_CHAT_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_NEW_CHAT_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readNewChat(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentNewChatInput, body, "Invalid new chat setting.");
    return json(200, await runCauseEffect(settings.updateNewChat(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentPlanCard(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_PLAN_CARD_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_PLAN_CARD_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_PLAN_CARD_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readPlanCard(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentPlanCardInput, body, "Invalid plan card setting.");
    return json(200, await runCauseEffect(settings.updatePlanCard(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentAutoContinue(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_AUTO_CONTINUE_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_AUTO_CONTINUE_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings) throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readAutoContinue(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentAutoContinueInput, body, "Invalid auto continue setting.");
    return json(200, await runCauseEffect(settings.updateAutoContinue(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentCompactionSize(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_COMPACTION_SIZE_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_COMPACTION_SIZE_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings) throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readCompactionSize(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentCompactionSizeInput, body, "Invalid agent compaction size.");
    return json(200, await runCauseEffect(settings.updateCompactionSize(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentEmailSend(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_EMAIL_SEND_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_EMAIL_SEND_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_EMAIL_SEND_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, await runCauseEffect(settings.readEmailSend(stringField(body, "agentId"))));
    const input = parsedInput(parseUpdateAgentEmailSendInput, body, "Invalid email send setting.");
    return json(200, await runCauseEffect(settings.updateEmailSend(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    if (error instanceof EmailError) throw new HttpError(400, error.message);
    throw error;
  }
}

export async function routeAgentBuiltinMemory(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_BUILTIN_MEMORY_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_BUILTIN_MEMORY_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_BUILTIN_MEMORY_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readBuiltinMemory(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentBuiltinMemoryInput, body, "Invalid memory setting.");
    return json(200, await runCauseEffect(settings.updateBuiltinMemory(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentMemorySource(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_MEMORY_SOURCE_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_MEMORY_SOURCE_ROUTES.update;
  if (!read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_MEMORY_SOURCE_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  requireVisibleBodyAgent(body, hiddenAgentIds);
  try {
    if (read) return json(200, settings.readMemorySource(stringField(body, "agentId")));
    const input = parsedInput(parseUpdateAgentMemorySourceInput, body, "Invalid memory source.");
    if (input.bankId !== undefined && !capabilities.has(AGENT_MEMORY_SOURCE_SELF_HOSTED_CAPABILITY))
      throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
    return json(200, await runCauseEffect(settings.updateMemorySource(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    if (error instanceof MemorySourceAccountError) throw new HttpError(400, error.message);
    throw error;
  }
}

export async function routeAgentFastMode(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  const models = method === "POST" && url.pathname === AGENT_FAST_MODE_ROUTES.models;
  const read = method === "POST" && url.pathname === AGENT_FAST_MODE_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_FAST_MODE_ROUTES.update;
  if (!models && !read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_FAST_MODE_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  const body = await readJson(request);
  if (models) return json(200, { models: settings.listFastModels() });
  requireVisibleBodyAgent(body, hiddenAgentIds);
  const agentId = stringField(body, "agentId");
  requireAgentLevel(context, agentId, read ? "view" : "manage");
  try {
    if (read) return json(200, settings.readFastMode(agentId));
    const input = parsedInput(parseUpdateAgentFastModeInput, body, "Invalid fast mode setting.");
    return json(
      200,
      await runCauseEffect(settings.updateFastMode({ agentId: input.agentId, fastMode: input.fastMode })),
    );
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentSpeed(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  const models = method === "POST" && url.pathname === AGENT_SPEED_ROUTES.models;
  const read = method === "POST" && url.pathname === AGENT_SPEED_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_SPEED_ROUTES.update;
  if (!models && !read && !update) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(AGENT_SPEED_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  const body = await readJson(request);
  if (models) return json(200, { models: settings.listSpeedModels() });
  requireVisibleBodyAgent(body, hiddenAgentIds);
  const agentId = stringField(body, "agentId");
  requireAgentLevel(context, agentId, read ? "view" : "manage");
  try {
    if (read) return json(200, settings.readSpeed(agentId));
    const input = parsedInput(parseUpdateAgentSpeedInput, body, "Invalid speed setting.");
    return json(200, await runCauseEffect(settings.updateSpeed(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeAgentCyberAccess(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  accounts: TeamApiProviderAccounts | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, member, request, json } = context;
  const models = method === "POST" && url.pathname === AGENT_CYBER_ACCESS_ROUTES.models;
  const accountModels = method === "POST" && url.pathname === AGENT_CYBER_ACCESS_ROUTES.accountModels;
  const read = method === "POST" && url.pathname === AGENT_CYBER_ACCESS_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_CYBER_ACCESS_ROUTES.update;
  if (!models && !accountModels && !read && !update) return "unmatched";
  if (accountModels) {
    if (!accounts) throw new HttpError(400, sourceText("error.team.providersUnsupported"));
    requireAdmin(member);
    return json(200, accounts.cyberAccess());
  }
  const settings = admin?.agentHost;
  if (!settings) throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  const body = await readJson(request);
  if (models) return json(200, { models: settings.listCyberAccessModels() });
  requireVisibleBodyAgent(body, hiddenAgentIds);
  const agentId = stringField(body, "agentId");
  requireAgentLevel(context, agentId, read ? "view" : "manage");
  try {
    if (read) return json(200, settings.readCyberAccessProgram(agentId));
    const input = parsedInput(parseUpdateAgentCyberAccessInput, body, "Invalid Daybreak setting.");
    return json(200, await runCauseEffect(settings.updateCyberAccessProgram(input)));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}

export async function routeModelSteering(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || url.pathname !== MODEL_STEERING_ROUTES.list) return "unmatched";
  const settings = admin?.agentHost;
  if (!settings || !capabilities.has(MODEL_STEERING_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.modelVisibilityUnsupported"));
  await readJson(request);
  const models = settings.listSteeringModels();
  const visibility = admin?.modelVisibility;
  const listed = visibility ? await runCauseEffect(visibility.picker(models)) : models;
  return json(200, { models: listed.map(({ provider, id }) => ({ provider, id })) });
}

export async function routeAgentDefaults(
  context: TeamApiRequestContext,
  admin: TeamApiAdmin | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, member, request, json } = context;
  const read = method === "POST" && url.pathname === AGENT_DEFAULTS_ROUTES.settings;
  const update = method === "POST" && url.pathname === AGENT_DEFAULTS_ROUTES.update;
  const choice = method === "POST" && url.pathname === AGENT_DEFAULTS_ROUTES.choice;
  if (!read && !update && !choice) return "unmatched";
  const settings = admin?.agentDefaults;
  if (!settings || !capabilities.has(AGENT_DEFAULTS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  requireAdmin(member);
  const body = await readJson(request);
  const visible = (overview: ReturnType<typeof settings.read>) => {
    const agents = overview.agents.filter((agent) => !hiddenAgentIds.has(agent.agentId));
    if (capabilities.has(AGENT_AUTOMATION_LEVEL_CAPABILITY)) return { ...overview, agents };
    const { automationLevel: _omitted, ...defaults } = overview.defaults;
    return {
      ...overview,
      defaults,
      agents: agents.map(({ automationLevel: _level, ...agent }) => agent),
    };
  };
  if (read) return json(200, visible(settings.read()));
  if (update) {
    const input = parsedInput(parseUpdateAgentDefaultsInput, body, "Invalid agent defaults.");
    if (input.automationLevel !== undefined && !capabilities.has(AGENT_AUTOMATION_LEVEL_CAPABILITY))
      throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
    return json(200, visible(await runCauseEffect(settings.update(input))));
  }
  const input = parsedInput(parseSetAgentDefaultChoiceInput, body, "Invalid agent default choice.");
  if (input.choice === "view" && !capabilities.has(AGENT_AUTOMATION_LEVEL_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.agentSettingsUnsupported"));
  if (input.agentIds.some((agentId) => hiddenAgentIds.has(agentId)))
    throw new HttpError(404, sourceText("error.team.agentNotFound"));
  try {
    return json(200, visible(await runCauseEffect(settings.setChoice(input))));
  } catch (error) {
    if (error instanceof AgentNotFoundError) throw new HttpError(404, error.message);
    throw error;
  }
}
