import type { DatabaseSync } from "node:sqlite";
import {
  type AnalyticsProviderDay,
  type AnalyticsSkill,
  type AnalyticsTotals,
  analyticsDate,
  emptyAnalyticsTotals,
  type HostAnalytics,
  type HostAnalyticsInput,
  parseHostAnalyticsInput,
  type SentMessageStats,
  type UsageTokens,
} from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { estimateUsageCost } from "../agent/usage-pricing";
import {
  databaseRow,
  databaseRows,
  optionalNumberColumn,
  requiredNumberColumn,
  requiredStringColumn,
} from "./database-rows";

export const TOKEN_KEYS = ["uncachedInput", "cachedInput", "cacheCreation", "output"] as const;
const TIME_ZONE_OFFSET_STEP_MS = 15 * 60 * 1000;

export function usageCollectionStartedAt(connection: DatabaseSync): string {
  const row = databaseRow(connection.prepare("SELECT applied_at FROM schema_migrations WHERE version = 15").get());
  if (!row) throw new Error("Analytics schema is unavailable.");
  return requiredStringColumn(row, "applied_at");
}

export function readMemberMessageStats(connection: DatabaseSync): Map<string, SentMessageStats> {
  const rows = databaseRows(
    connection
      .prepare(`SELECT json_extract(message_json, '$.senderMember.id') AS sender_id,
      MIN(created_at) AS first_sent_at, COUNT(*) AS sent_count
    FROM projection_thread_messages
    WHERE author = 'user' AND COALESCE(item_type, '') NOT IN ('routine', 'agent_welcome')
      AND thread_id NOT IN (SELECT thread_id FROM projection_channel_contexts)
      AND thread_id NOT IN (SELECT thread_id FROM projection_messaging_threads)
      AND json_type(message_json, '$.senderMember.id') = 'text'
      AND COALESCE(json_extract(message_json, '$.source'), 'user') = 'user'
    GROUP BY sender_id`)
      .all(),
  );
  return new Map(
    rows.map((row) => [
      requiredStringColumn(row, "sender_id"),
      {
        firstSentAt: requiredStringColumn(row, "first_sent_at"),
        sentCount: requiredNumberColumn(row, "sent_count"),
      },
    ]),
  );
}

export function memberMessageStats(
  totals: ReadonlyMap<string, SentMessageStats>,
  senderIds: readonly string[],
): SentMessageStats {
  let firstSentAt: string | null = null;
  let sentCount = 0;
  for (const id of new Set(senderIds)) {
    const stats = totals.get(id);
    if (!stats) continue;
    sentCount += stats.sentCount;
    if (stats.firstSentAt && (!firstSentAt || stats.firstSentAt < firstSentAt)) firstSentAt = stats.firstSentAt;
  }
  return { firstSentAt, sentCount };
}

function slotExpression(alias: string, wholeHour: boolean): string {
  const col = `${alias}.occurred_at`;
  const normalized = `CASE WHEN substr(${col}, -1) = 'Z' THEN ${col} ELSE strftime('%Y-%m-%dT%H:%M:%fZ', ${col}) END`;
  return wholeHour
    ? `CASE WHEN substr(${col}, -1) = 'Z' THEN substr(${col}, 1, 13) ELSE substr(${normalized}, 1, 13) END`
    : `CASE WHEN substr(${col}, -1) = 'Z' THEN substr(${col}, 1, 14) || (CAST(substr(${col}, 15, 2) AS INTEGER) / 15) ELSE substr(${normalized}, 1, 14) || (CAST(substr(${normalized}, 15, 2) AS INTEGER) / 15) END`;
}

function buildSlotDateMap(
  startDate: string,
  endDate: string,
  timeZone: string,
): {
  readonly days: readonly string[];
  readonly wholeHour: boolean;
  readonly slotToDate: ReadonlyMap<string, string>;
} {
  const slotDates = new Map<number, string>();
  const dateAtSlot = (slot: number): string => {
    const known = slotDates.get(slot);
    if (known !== undefined) return known;
    const date = analyticsDate(new Date(slot * TIME_ZONE_OFFSET_STEP_MS), timeZone);
    slotDates.set(slot, date);
    return date;
  };
  const findStartSlot = (day: string, hint: number | null): number => {
    if (hint !== null && dateAtSlot(hint) === day && dateAtSlot(hint - 1) < day) return hint;
    const utcMs = Date.parse(day);
    let low = Math.floor((utcMs - 16 * 3_600_000) / TIME_ZONE_OFFSET_STEP_MS);
    let high = Math.ceil((utcMs + 16 * 3_600_000) / TIME_ZONE_OFFSET_STEP_MS);
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (dateAtSlot(mid) < day) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const days: string[] = [];
  for (let date = new Date(startDate); date.getTime() <= Date.parse(endDate); date.setUTCDate(date.getUTCDate() + 1))
    days.push(date.toISOString().slice(0, 10));
  const afterEnd = new Date(Date.parse(endDate) + 86_400_000).toISOString().slice(0, 10);
  const startSlots: number[] = [];
  let hint: number | null = null;
  for (const day of days) {
    const slot = findStartSlot(day, hint);
    startSlots.push(slot);
    hint = slot + 96;
  }
  const endSlot = findStartSlot(afterEnd, hint);
  const wholeHour = startSlots.every((slot) => slot % 4 === 0) && endSlot % 4 === 0;
  const slotToDate = new Map<string, string>();
  for (let index = 0; index < days.length; index += 1) {
    const day = days[index] ?? "";
    const from = startSlots[index] ?? 0;
    const to = startSlots[index + 1] ?? endSlot;
    if (wholeHour) {
      for (let slot = from; slot < to; slot += 4)
        slotToDate.set(new Date(slot * TIME_ZONE_OFFSET_STEP_MS).toISOString().slice(0, 13), day);
    } else {
      for (let slot = from; slot < to; slot += 1) {
        const iso = new Date(slot * TIME_ZONE_OFFSET_STEP_MS).toISOString();
        slotToDate.set(`${iso.slice(0, 14)}${Math.floor(Number(iso.slice(14, 16)) / 15)}`, day);
      }
    }
  }
  return { days, wholeHour, slotToDate };
}

function addNullable(current: number | null, delta: number | null): number | null {
  return delta === null ? current : (current ?? 0) + delta;
}

interface Bucket {
  readonly values: AnalyticsTotals;
  readonly sessions: Set<string>;
  readonly turns: Set<string>;
  readonly usageTurns: Set<string>;
}

function bucket(): Bucket {
  return { values: emptyAnalyticsTotals(), sessions: new Set(), turns: new Set(), usageTurns: new Set() };
}

function finish(item: Bucket): AnalyticsTotals {
  let missingUsageTurns = 0;
  for (const turn of item.turns) if (!item.usageTurns.has(turn)) missingUsageTurns += 1;
  return {
    ...item.values,
    sessions: item.sessions.size,
    turns: item.turns.size,
    missingUsageTurns,
  };
}

export function readUsageReport(connection: DatabaseSync, raw: HostAnalyticsInput): HostAnalytics {
  const input = parseHostAnalyticsInput(raw);
  const rangeStart = new Date(Date.parse(input.startDate) - 86400000).toISOString();
  const rangeEnd = new Date(Date.parse(input.endDate) + 2 * 86400000).toISOString();
  const {
    days: calendarDays,
    wholeHour,
    slotToDate,
  } = buildSlotDateMap(input.startDate, input.endDate, input.timeZone);
  const agentClause = (alias: string) => (input.agentId ? `${alias}.agent_id = ? AND ` : "");
  const rangeParams = (): (string | number)[] =>
    input.agentId ? [input.agentId, rangeStart, rangeEnd] : [rangeStart, rangeEnd];

  const totals = bucket();
  const days = new Map<string, Bucket>();
  for (const date of calendarDays) days.set(date, bucket());
  const models = new Map<string, { provider: string; model: string; bucket: Bucket }>();
  const agents = new Map<string, Bucket>();
  const providerDays = new Map<string, AnalyticsProviderDay>();
  let updatedAt: string | null = null;

  const noteUpdatedAt = (value: string | null) => {
    if (value && (!updatedAt || value > updatedAt)) updatedAt = value;
  };

  const ensureTargets = (
    date: string,
    agentId: string,
    provider: string,
    model: string,
  ): { targets: Bucket[]; cell: AnalyticsProviderDay | null } => {
    const day = days.get(date);
    if (!day) return { targets: [], cell: null };
    const modelKey = `${provider}\u0000${model}`;
    let modelEntry = models.get(modelKey);
    if (!modelEntry) {
      modelEntry = { provider, model, bucket: bucket() };
      models.set(modelKey, modelEntry);
    }
    let agentEntry = agents.get(agentId);
    if (!agentEntry) {
      agentEntry = bucket();
      agents.set(agentId, agentEntry);
    }
    const cellKey = `${date}\u0000${provider}`;
    let cell = providerDays.get(cellKey);
    if (!cell) {
      cell = { date, provider, processedTokens: 0, cachedInput: null, estimatedCostUsd: null };
      providerDays.set(cellKey, cell);
    }
    return { targets: [totals, day, modelEntry.bucket, agentEntry], cell };
  };

  const recordRows = databaseRows(
    connection
      .prepare(
        `SELECT
          ${slotExpression("r", wholeHour)} AS slot,
          r.agent_id AS agent_id,
          r.provider AS provider,
          r.model AS model,
          r.session_id AS session_id,
          r.turn_id AS turn_id,
          json_extract(r.tokens_json, '$.uncachedInput') AS uncached_input,
          json_extract(r.tokens_json, '$.cachedInput') AS cached_input,
          json_extract(r.tokens_json, '$.cacheCreation') AS cache_creation,
          json_extract(r.tokens_json, '$.output') AS output_tokens,
          r.estimated_cost_usd AS estimated_cost_usd,
          CASE WHEN r.estimated_cost_usd IS NULL THEN r.occurred_at ELSE NULL END AS occurred_at,
          COALESCE(r.recorded_at, r.occurred_at) AS updated_at
        FROM agent_usage_records r
        WHERE ${agentClause("r")} r.occurred_at >= ? AND r.occurred_at < ?`,
      )
      .all(...rangeParams()),
  );

  for (const row of recordRows) {
    const date = slotToDate.get(requiredStringColumn(row, "slot"));
    if (!date) continue;
    const agentId = requiredStringColumn(row, "agent_id");
    const provider = requiredStringColumn(row, "provider");
    const model = requiredStringColumn(row, "model");
    const scope = ensureTargets(date, agentId, provider, model);
    if (scope.targets.length === 0) continue;
    noteUpdatedAt(typeof row.updated_at === "string" ? row.updated_at : null);
    const sessionId = requiredStringColumn(row, "session_id");
    const turnId = requiredStringColumn(row, "turn_id");
    const sessionKey = `${agentId}\u0000${provider}\u0000${sessionId}`;
    const turnKey = `${sessionKey}\u0000${turnId}`;
    const uncachedInput = optionalNumberColumn(row, "uncached_input");
    const cachedInput = optionalNumberColumn(row, "cached_input");
    const cacheCreation = optionalNumberColumn(row, "cache_creation");
    const output = optionalNumberColumn(row, "output_tokens");
    const processed = (uncachedInput ?? 0) + (cachedInput ?? 0) + (cacheCreation ?? 0) + (output ?? 0);
    const incomplete =
      uncachedInput === null || cachedInput === null || cacheCreation === null || output === null ? 1 : 0;
    const reported = uncachedInput !== null || cachedInput !== null || cacheCreation !== null || output !== null;
    const storedCost = optionalNumberColumn(row, "estimated_cost_usd");
    const cost =
      storedCost !== null
        ? storedCost
        : estimateUsageCost(
            provider,
            model,
            { uncachedInput, cachedInput, cacheCreation, output },
            null,
            null,
            requiredStringColumn(row, "occurred_at"),
          ).cost;
    for (const target of scope.targets) {
      if (reported) target.usageTurns.add(turnKey);
      target.sessions.add(sessionKey);
      target.values.uncachedInput = addNullable(target.values.uncachedInput, uncachedInput);
      target.values.cachedInput = addNullable(target.values.cachedInput, cachedInput);
      target.values.cacheCreation = addNullable(target.values.cacheCreation, cacheCreation);
      target.values.output = addNullable(target.values.output, output);
      target.values.processedTokens += processed;
      target.values.incompleteRecords += incomplete;
      if (cost !== null) target.values.estimatedCostUsd = (target.values.estimatedCostUsd ?? 0) + cost;
      else target.values.unpricedRecords++;
    }
    if (scope.cell) {
      scope.cell.processedTokens += processed;
      scope.cell.cachedInput = addNullable(scope.cell.cachedInput ?? null, cachedInput);
      if (cost !== null) scope.cell.estimatedCostUsd = (scope.cell.estimatedCostUsd ?? 0) + cost;
    }
  }

  const messageActivityRows = databaseRows(
    connection
      .prepare(
        `SELECT
          ${slotExpression("a", wholeHour)} AS slot,
          a.agent_id AS agent_id,
          a.provider AS provider,
          a.model AS model,
          SUM(CASE WHEN a.kind = 'user' THEN 1 ELSE 0 END) AS user_messages,
          SUM(CASE WHEN a.kind = 'assistant' THEN 1 ELSE 0 END) AS assistant_messages,
          MAX(a.occurred_at) AS updated_at
        FROM agent_usage_activity a
        WHERE ${agentClause("a")} a.occurred_at >= ? AND a.occurred_at < ? AND a.kind <> 'turn'
        GROUP BY slot, a.agent_id, a.provider, a.model`,
      )
      .all(...rangeParams()),
  );

  for (const row of messageActivityRows) {
    const date = slotToDate.get(requiredStringColumn(row, "slot"));
    if (!date) continue;
    const agentId = requiredStringColumn(row, "agent_id");
    const provider = requiredStringColumn(row, "provider");
    const model = requiredStringColumn(row, "model");
    const scope = ensureTargets(date, agentId, provider, model);
    if (scope.targets.length === 0) continue;
    noteUpdatedAt(typeof row.updated_at === "string" ? row.updated_at : null);
    const userMessages = requiredNumberColumn(row, "user_messages");
    const assistantMessages = requiredNumberColumn(row, "assistant_messages");
    for (const target of scope.targets) {
      target.values.userMessages += userMessages;
      target.values.assistantMessages += assistantMessages;
    }
  }

  const turnActivityRows = databaseRows(
    connection
      .prepare(
        `SELECT
          ${slotExpression("a", wholeHour)} AS slot,
          a.agent_id AS agent_id,
          a.provider AS provider,
          a.model AS model,
          a.session_id AS session_id,
          a.turn_id AS turn_id,
          a.occurred_at AS updated_at
        FROM agent_usage_activity a
        WHERE ${agentClause("a")} a.occurred_at >= ? AND a.occurred_at < ? AND a.kind = 'turn'`,
      )
      .all(...rangeParams()),
  );

  for (const row of turnActivityRows) {
    const date = slotToDate.get(requiredStringColumn(row, "slot"));
    if (!date) continue;
    const agentId = requiredStringColumn(row, "agent_id");
    const provider = requiredStringColumn(row, "provider");
    const model = requiredStringColumn(row, "model");
    const scope = ensureTargets(date, agentId, provider, model);
    if (scope.targets.length === 0) continue;
    noteUpdatedAt(typeof row.updated_at === "string" ? row.updated_at : null);
    const sessionId = requiredStringColumn(row, "session_id");
    const turnId = requiredStringColumn(row, "turn_id");
    const sessionKey = `${agentId}\u0000${provider}\u0000${sessionId}`;
    const turnKey = `${sessionKey}\u0000${turnId}`;
    for (const target of scope.targets) {
      target.turns.add(turnKey);
      target.sessions.add(sessionKey);
    }
  }

  const summary = finish(totals);
  const skills = new Map<string, { row: AnalyticsSkill; agents: Set<string> }>();
  let skillTokens = 0;

  const skillRows = databaseRows(
    connection
      .prepare(
        `SELECT
          ${slotExpression("s", wholeHour)} AS slot,
          s.skill AS skill,
          s.agent_id AS agent_id,
          CASE WHEN s.estimated_cost_usd IS NULL AND s.tokens IS NOT NULL THEN s.provider ELSE NULL END AS unpriced_provider,
          CASE WHEN s.estimated_cost_usd IS NULL AND s.tokens IS NOT NULL THEN s.model ELSE NULL END AS unpriced_model,
          CASE WHEN s.estimated_cost_usd IS NULL AND s.tokens IS NOT NULL THEN s.occurred_at ELSE NULL END AS unpriced_at,
          COUNT(*) AS loads,
          SUM(COALESCE(s.tokens, 0)) AS tokens,
          SUM(s.estimated_cost_usd) AS estimated_cost_usd
        FROM agent_usage_skill_loads s
        WHERE ${agentClause("s")} s.occurred_at >= ? AND s.occurred_at < ?
        GROUP BY slot, s.skill, s.agent_id, unpriced_provider, unpriced_model, unpriced_at`,
      )
      .all(...rangeParams()),
  );

  for (const row of skillRows) {
    if (!slotToDate.has(requiredStringColumn(row, "slot"))) continue;
    const name = requiredStringColumn(row, "skill");
    let entry = skills.get(name);
    if (!entry) {
      entry = {
        row: { skill: name, loads: 0, tokens: 0, estimatedCostUsd: null, agents: 0, share: 0 },
        agents: new Set(),
      };
      skills.set(name, entry);
    }
    const loads = requiredNumberColumn(row, "loads");
    const tokens = requiredNumberColumn(row, "tokens");
    const storedCost = optionalNumberColumn(row, "estimated_cost_usd");
    const cost =
      storedCost !== null
        ? storedCost
        : typeof row.unpriced_provider === "string" &&
            typeof row.unpriced_model === "string" &&
            typeof row.unpriced_at === "string"
          ? estimateUsageCost(
              row.unpriced_provider,
              row.unpriced_model,
              { uncachedInput: tokens, cachedInput: 0, cacheCreation: 0, output: 0 },
              null,
              null,
              row.unpriced_at,
            ).cost
          : null;
    entry.row.loads += loads;
    entry.row.tokens += tokens;
    skillTokens += tokens;
    entry.row.estimatedCostUsd = addNullable(entry.row.estimatedCostUsd ?? null, cost);
    entry.agents.add(requiredStringColumn(row, "agent_id"));
  }

  return {
    ...input,
    collectionStartedAt: usageCollectionStartedAt(connection),
    updatedAt,
    totals: summary,
    daily: [...days].map(([date, item]) => ({ date, ...finish(item) })),
    models: [...models.values()]
      .map(({ provider, model, bucket: item }) => ({
        provider,
        model,
        ...finish(item),
        share: summary.processedTokens ? item.values.processedTokens / summary.processedTokens : 0,
      }))
      .sort((a, b) => b.processedTokens - a.processedTokens),
    agents: [...agents]
      .map(([agentId, item]) => ({
        agentId,
        ...finish(item),
        share: summary.processedTokens ? item.values.processedTokens / summary.processedTokens : 0,
      }))
      .sort((a, b) => b.processedTokens - a.processedTokens || a.agentId.localeCompare(b.agentId)),
    providerDaily: [...providerDays.values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.provider.localeCompare(b.provider),
    ),
    skills: [...skills.values()]
      .map(({ row, agents: loadedBy }) => ({
        ...row,
        agents: loadedBy.size,
        share: skillTokens ? row.tokens / skillTokens : 0,
      }))
      .sort((a, b) => b.tokens - a.tokens || b.loads - a.loads || a.skill.localeCompare(b.skill)),
  };
}
export function recordCost(row: DynamicRecord, tokens: UsageTokens): number | null {
  return (
    optionalNumberColumn(row, "estimated_cost_usd") ??
    estimateUsageCost(
      requiredStringColumn(row, "provider"),
      requiredStringColumn(row, "model"),
      tokens,
      null,
      null,
      requiredStringColumn(row, "occurred_at"),
    ).cost
  );
}
