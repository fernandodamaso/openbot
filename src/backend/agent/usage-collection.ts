import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { accountUsageCoversModel, isKeyOnlyProvider } from "@openbot/contracts/agent-providers";
import { type AgentSummary, isAgentModel, type UsageTokens, WORKFLOWS_USAGE_ID } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger } from "@openbot/logging";
import type { AgentUsage, UsageSample } from "../database/agent-usage";
import type { ProviderSession } from "../database/provider-sessions";
import { getRecord, getString } from "../protocol";

const logger = createOpenBotLogger("usage-collection");
const GROK_USD_TICKS = 10_000_000_000;

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function collectProviderUsage(
  usage: AgentUsage,
  agent: Pick<AgentSummary, "id" | "model">,
  session: Pick<ProviderSession, "id" | "provider" | "createdAt">,
  method: string,
  params: unknown,
): void {
  if (method === "turn/started") {
    const turnId = getString(getRecord(params, "turn"), "id");
    if (turnId) usage.startTurn(agent.id, session.id, turnId, session.provider, agent.model);
    if (session.provider === "antigravity" || session.provider === "opencode")
      usage.subagentUsageSince(session.provider);
    return;
  }
  if (method === "model/rerouted") {
    const turnId = getString(params, "turnId");
    const model = getString(params, "toModel");
    if (turnId && isAgentModel(model)) usage.reroute(agent.id, session.id, turnId, model);
    return;
  }
  if (method !== "thread/tokenUsage/updated" && method !== "openbot/usage") return;
  const turnId = getString(params, "turnId") ?? "baseline";
  if (session.provider === "codex") {
    recordCodexTokens(usage, params, {
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      model: () => usage.turnModel(agent.id, session.id, turnId) ?? agent.model,
      counterId: `${session.id}:codex:cache-writes`,
    });
    return;
  }
  if (session.provider === "claude") {
    const models = getRecord(params, "modelUsage");
    const counterId = getString(params, "counterId");
    if (!models || !counterId) return;
    const turnModels = getRecord(params, "turnModelUsage");
    const restarted = isDynamicRecord(params) ? params.restartedModels : null;
    const restartedModels = Array.isArray(restarted) ? restarted : [];
    for (const [model, value] of Object.entries(models)) {
      if (!isDynamicRecord(value) || !isAgentModel(model)) continue;
      const turnModel = turnModels && claudeTurnModel(turnModels, models, model);
      const tokens = {
        uncachedInput: count(value.inputTokens),
        cachedInput: count(value.cacheReadInputTokens),
        cacheCreation: count(value.cacheCreationInputTokens),
        output: count(value.outputTokens),
      };
      usage.record({
        agentId: agent.id,
        sessionId: session.id,
        turnId,
        provider: session.provider,
        model,
        counterId: `${session.id}:${counterId}:${model}`,
        previousTokens: turnModels && earlier(tokens, claudeTurnTokens(turnModel ?? null)),
        processTotals: true,
        restartedTotals: restartedModels.includes(model),
        requestTokens: Array.isArray(turnModel?.requests)
          ? turnModel.requests.filter(isDynamicRecord).map(claudeRequestTokens)
          : null,
        baseline: false,
        tokens,
        reportedCost: value.costBasis === "unknown" || value.costBasis === "managed" ? null : cost(value.costUSD),
      });
    }
    return;
  }
  const value = getRecord(params, "usage");
  if (!value) return;
  const model = usage.turnModel(agent.id, session.id, turnId) ?? agent.model;
  if (session.provider === "antigravity") {
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:antigravity:${getString(params, "promptId") ?? turnId}`,
      baseline: false,
      tokens: {
        uncachedInput: count(value.inputTokens),
        ...acpCacheUsage(value),
        output: count(value.outputTokens),
      },
    });
    recordAntigravitySubagents(usage, agent.id, session.id, turnId, params);
    return;
  }
  if (session.provider === "opencode") {
    const output = count(value.outputTokens);
    const costCounterId = `${session.id}:opencode:cost`;
    const treeCost = isDynamicRecord(params) ? cost(params.cost) : null;
    const treeGrowth =
      treeCost === null
        ? undefined
        : Math.max(0, treeCost - (cost(usage.savedCounter(agent.id, costCounterId)?.reportedCost) ?? 0));
    const subagents = openCodeSubagentSamples(usage, agent.id, session.id, turnId, params, treeGrowth);
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:opencode:${getString(params, "promptId") ?? turnId}`,
      costCounterId,
      reportedCost: treeCost,
      costLimit: accountUsageCoversModel("opencode", model) ? null : subagents.costLeft,
      baseline: false,
      tokens: {
        uncachedInput: count(value.inputTokens),
        ...acpCacheUsage(value),
        output: output === null ? null : output + (count(value.thoughtTokens ?? 0) ?? 0),
      },
    });
    for (const sample of subagents.samples) usage.record(sample);
    return;
  }
  if (session.provider === "grok") {
    const ticks = cost(value.costUsdTicks);
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:grok:${getString(params, "promptId") ?? turnId}`,
      baseline: false,
      tokens: acpTokens({ ...value, cachedWriteTokens: value.cacheCreationTokens }),
      reportedCost: ticks === null ? null : ticks / GROK_USD_TICKS,
    });
    return;
  }
  if (session.provider === "acp" || session.provider === "mistral") {
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:${session.provider}:${getString(params, "promptId") ?? turnId}`,
      costCounterId: `${session.id}:grok`,
      baseline: false,
      tokens: customAgentTokens(value),
      reportedCost: isDynamicRecord(params) ? cost(params.cost) : null,
      zeroCostUnpriced: true,
    });
    return;
  }
  if (session.provider === "hermes") {
    const previous = getRecord(params, "previousUsage");
    usage.record({
      agentId: agent.id,
      sessionId: session.id,
      turnId,
      provider: session.provider,
      model,
      counterId: `${session.id}:grok`,
      baseline: !previous && session.createdAt < usage.collectionStartedAt(),
      restartedTotals: previous !== null,
      previousTokens: previous && hermesTokens(previous),
      tokens: hermesTokens(value),
    });
    return;
  }
  const sessionCost = session.provider === "pi" || isKeyOnlyProvider(session.provider);
  const reportedCost = sessionCost && isDynamicRecord(params) ? cost(params.cost) : null;
  usage.record({
    agentId: agent.id,
    sessionId: session.id,
    turnId,
    provider: session.provider,
    model,
    counterId: `${session.id}:grok`,
    baseline: session.createdAt < usage.collectionStartedAt(),
    tokens: acpTokens(value),
    reportedCost,
    zeroCostUnpriced: sessionCost,
  });
}

function openCodeSubagentSamples(
  usage: AgentUsage,
  agentId: string,
  sessionId: string,
  turnId: string,
  params: unknown,
  treeGrowth: number | undefined,
): { samples: UsageSample[]; costLeft: number | undefined } {
  const entries = isDynamicRecord(params) && Array.isArray(params.subagentUsage) ? params.subagentUsage : [];
  const samples: UsageSample[] = [];
  let costLeft = treeGrowth;
  const since = Date.parse(usage.subagentUsageSince("opencode"));
  for (const entry of entries) {
    const childId = getString(entry, "sessionId");
    const model = getString(entry, "model");
    const total = getRecord(entry, "tokens");
    if (!isDynamicRecord(entry) || !childId || !isAgentModel(model) || !total) continue;
    const tokens = {
      uncachedInput: count(total.uncachedInput),
      cachedInput: count(total.cachedInput),
      cacheCreation: count(total.cacheCreation),
      output: count(total.output),
    };
    const reportedCost = cost(entry.cost);
    const counterId = `opencode:subagent:${childId}`;
    const saved = usage.savedCounter(agentId, counterId);
    if (saved && isDeepStrictEqual(saved, { ...tokens, reportedCost })) continue;
    const baseline = !(typeof entry.modifiedAt === "number" && entry.modifiedAt >= since);
    const covered = accountUsageCoversModel("opencode", model);
    samples.push({
      agentId,
      sessionId,
      turnId,
      provider: "opencode",
      model,
      counterId,
      baseline,
      skipEmpty: true,
      tokens,
      reportedCost,
      costLimit: covered ? null : costLeft,
    });
    if (costLeft !== undefined && (saved || !baseline))
      costLeft = Math.max(0, costLeft - Math.max(0, (reportedCost ?? 0) - (cost(saved?.reportedCost) ?? 0)));
  }
  return { samples, costLeft };
}

function recordAntigravitySubagents(
  usage: AgentUsage,
  agentId: string,
  sessionId: string,
  turnId: string,
  params: unknown,
): void {
  const entries = isDynamicRecord(params) && Array.isArray(params.subagentUsage) ? params.subagentUsage : [];
  if (entries.length === 0) return;
  const since = Date.parse(usage.subagentUsageSince("antigravity"));
  for (const entry of entries) {
    const conversationId = getString(entry, "conversationId");
    const model = getString(entry, "model");
    const tokens = getRecord(entry, "tokens");
    if (!conversationId || !isAgentModel(model) || !tokens) continue;
    usage.record({
      agentId,
      sessionId,
      turnId,
      provider: "antigravity",
      model,
      counterId: `antigravity:subagent:${conversationId}:${model}`,
      baseline: !(isDynamicRecord(entry) && typeof entry.modifiedAt === "number" && entry.modifiedAt >= since),
      skipEmpty: true,
      tokens: {
        uncachedInput: count(tokens.uncachedInput),
        cachedInput: count(tokens.cachedInput),
        cacheCreation: count(tokens.cacheCreation),
        output: count(tokens.output),
      },
    });
  }
}

export function collectCodexChildUsage(
  usage: AgentUsage,
  agent: Pick<AgentSummary, "id" | "model">,
  session: Pick<ProviderSession, "id" | "provider">,
  child: { threadId: string; turnId: string; model: string | null; spawned: boolean },
  params: unknown,
): void {
  if (session.provider !== "codex") return;
  recordCodexTokens(usage, params, {
    agentId: agent.id,
    sessionId: session.id,
    turnId: child.turnId,
    model: () =>
      isAgentModel(child.model) ? child.model : (usage.turnModel(agent.id, session.id, child.turnId) ?? agent.model),
    counterId: `${session.id}:codex:subagent:${child.threadId}`,
    startsAtZero: child.spawned,
  });
}

function recordCodexTokens(
  usage: AgentUsage,
  params: unknown,
  target: {
    agentId: string;
    sessionId: string;
    turnId: string;
    model: () => string;
    counterId: string;
    startsAtZero?: boolean;
  },
): void {
  const tokenUsage = getRecord(params, "tokenUsage");
  const tokens = codexTokens(getRecord(tokenUsage, "total"));
  if (!tokens) return;
  const last = codexTokens(getRecord(tokenUsage, "last"));
  const previousTokens = target.startsAtZero
    ? { uncachedInput: 0, cachedInput: 0, cacheCreation: 0, output: 0 }
    : last && before(tokens, last);
  usage.record({
    agentId: target.agentId,
    sessionId: target.sessionId,
    turnId: target.turnId,
    provider: "codex",
    model: target.model(),
    counterId: target.counterId,
    previousTokens,
    lastRequestInputTokens: last && sum(last),
    tokens,
    baseline: target.turnId === "baseline" || !previousTokens,
  });
}

export function workflowUsageObserver(
  usage: AgentUsage,
  provider: ProviderSession["provider"],
  model: AgentSummary["model"],
): (notification: { method: string; params?: unknown }) => void {
  const session = { id: `workflow:${randomUUID()}`, provider, createdAt: new Date().toISOString() };
  return ({ method, params }) => {
    try {
      collectProviderUsage(usage, { id: WORKFLOWS_USAGE_ID, model }, session, method, params);
    } catch (error) {
      logger.warn("Could not save the usage of a workflow step.", { provider, error });
    }
  };
}

export function sideSessionUsageObserver(
  kind:
    | "memory-review"
    | "assistance-review"
    | "assistance-investigation"
    | "follow-up"
    | "finish-check"
    | "routine-report-check"
    | "web-search"
    | "voice-summary"
    | "voice-layer"
    | "thread-title"
    | "meet-reply"
    | "screen-assistant"
    | "channel-routing"
    | "channel-summary",
  usage: AgentUsage,
  agentId: string,
  provider: ProviderSession["provider"],
  model: AgentSummary["model"],
  sessionId = `${kind}:${randomUUID()}`,
): (notification: { method: string; params?: unknown }) => void {
  const session = { id: sessionId, provider, createdAt: new Date().toISOString() };
  return ({ method, params }) => {
    try {
      collectProviderUsage(usage, { id: agentId, model }, session, method, params);
    } catch (error) {
      logger.warn("Could not save the usage of a side session.", { kind, provider, error });
    }
  };
}

function acpCacheUsage({ cachedReadTokens, cachedWriteTokens }: DynamicRecord) {
  return {
    cachedInput: count(cachedReadTokens ?? 0),
    cacheCreation: count(cachedWriteTokens ?? 0),
  };
}

function acpTokens(value: DynamicRecord): UsageTokens {
  const input = count(value.inputTokens);
  const { cachedInput: cached, cacheCreation: creation } = acpCacheUsage(value);
  return {
    uncachedInput:
      input !== null && cached !== null && creation !== null && input >= cached + creation
        ? input - cached - creation
        : null,
    cachedInput: cached,
    cacheCreation: creation,
    output: count(value.outputTokens),
  };
}

function hermesTokens(value: DynamicRecord): UsageTokens {
  const tokens = acpTokens(value);
  const total = count(value.totalTokens);
  const apart = (count(value.inputTokens) ?? 0) + (tokens.cachedInput ?? 0) + (tokens.output ?? 0);
  return total !== null && total >= apart ? { ...tokens, uncachedInput: count(value.inputTokens) } : tokens;
}

function customAgentTokens(value: DynamicRecord): UsageTokens {
  const tokens = acpTokens(value);
  return totalCountsCacheApartFromInput(value) ? { ...tokens, uncachedInput: count(value.inputTokens) } : tokens;
}

function totalCountsCacheApartFromInput(value: DynamicRecord): boolean {
  const total = count(value.totalTokens);
  const { cachedInput, cacheCreation } = acpCacheUsage(value);
  const parts = [count(value.inputTokens), cachedInput, cacheCreation, count(value.outputTokens)];
  if (total === null || parts.includes(null)) return false;
  const known = parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
  return total === known || total === known + (count(value.thoughtTokens) ?? 0);
}

function claudeTurnModel(turnModels: DynamicRecord, models: DynamicRecord, model: string): DynamicRecord | null {
  const plain = model.replace(/\[1m\]$/, "");
  return getRecord(turnModels, model) ?? (plain !== model && !(plain in models) ? getRecord(turnModels, plain) : null);
}

function claudeTurnTokens(value: DynamicRecord | null): UsageTokens {
  return {
    uncachedInput: count(value?.inputTokens ?? 0),
    cachedInput: count(value?.cacheReadInputTokens ?? 0),
    cacheCreation: count(value?.cacheCreationInputTokens ?? 0),
    output: count(value?.outputTokens ?? 0),
  };
}

function claudeRequestTokens(value: DynamicRecord): UsageTokens {
  return {
    uncachedInput: count(value.inputTokens),
    cachedInput: count(value.cacheReadInputTokens),
    cacheCreation: count(value.cacheCreationInputTokens),
    output: count(value.outputTokens),
  };
}
function earlier(total: UsageTokens, recent: UsageTokens): UsageTokens {
  const result = { ...total };
  for (const key of ["uncachedInput", "cachedInput", "cacheCreation", "output"] as const) {
    const all = total[key];
    const part = recent[key];
    result[key] = all === null || part === null ? null : Math.max(0, all - part);
  }
  return result;
}

function codexTokens(breakdown: DynamicRecord | null): UsageTokens | null {
  if (!breakdown) return null;
  const input = count(breakdown.inputTokens);
  const cached = count(breakdown.cachedInputTokens);
  const written = count(breakdown.cacheWriteInputTokens) ?? 0;
  return {
    uncachedInput: input !== null && cached !== null && cached + written <= input ? input - cached - written : null,
    cachedInput: cached,
    cacheCreation: written,
    output: count(breakdown.outputTokens),
  };
}

function before(total: UsageTokens, last: UsageTokens): UsageTokens | null {
  const { uncachedInput, cachedInput, cacheCreation, output } = total;
  if (uncachedInput === null || cachedInput === null || cacheCreation === null || output === null) return null;
  if (last.uncachedInput === null || last.cachedInput === null || last.cacheCreation === null || last.output === null)
    return null;
  const earlier = {
    uncachedInput: uncachedInput - last.uncachedInput,
    cachedInput: cachedInput - last.cachedInput,
    cacheCreation: cacheCreation - last.cacheCreation,
    output: output - last.output,
  };
  return Object.values(earlier).every((value) => value >= 0) ? earlier : null;
}

function sum(tokens: UsageTokens): number | null {
  return tokens.uncachedInput === null || tokens.cachedInput === null || tokens.cacheCreation === null
    ? null
    : tokens.uncachedInput + tokens.cachedInput + tokens.cacheCreation;
}
function cost(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
