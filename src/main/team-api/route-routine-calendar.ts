import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  CHANNEL_CHATS_CAPABILITY,
  canAdministerServer,
  type RoutineCalendarOwner,
  withoutWorkflowBuilder,
} from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import {
  ROUTINE_CALENDAR_DAY_PARTS,
  ROUTINE_CALENDAR_OUTCOMES,
  ROUTINE_CALENDAR_OVERVIEW_LIMITS,
  type RoutineCalendarDayPart,
  type RoutineCalendarOverview,
  type RoutineCalendarOverviewKind,
} from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import {
  ROUTINE_CALENDAR_PAGE_ROUTE,
  ROUTINE_CALENDAR_PAGES_CAPABILITY,
  type RoutineCalendarPage,
} from "@openbot/contracts/team-protocol/routine-calendar-pages-v1";
import {
  encodeRoutineCalendarWire,
  ROUTINE_CALENDAR_CAPABILITY,
  ROUTINE_CALENDAR_LIMITS,
  ROUTINE_CALENDAR_ROUTES,
  ROUTINE_CALENDAR_TOO_LARGE,
} from "@openbot/contracts/team-protocol/routine-calendar-v1";
import {
  encodeRoutineCalendarWorkflowsWire,
  ROUTINE_CALENDAR_WORKFLOWS_CAPABILITY,
  ROUTINE_CALENDAR_WORKFLOWS_ROUTES,
  ROUTINE_CALENDAR_WORKFLOWS_TOO_LARGE,
} from "@openbot/contracts/team-protocol/routine-calendar-workflows-v1";
import { sourceText } from "@openbot/i18n/source";
import {
  buildWorkflowCalendar,
  type CalendarRange,
  calendarExpansion,
  type RoutineCalendarSource,
  visitRoutineCalendar,
} from "@openbot/team-client/routine-calendar";
import {
  type CalendarDayCursor,
  type CalendarOverviewFilter,
  parseCalendarDayCursor,
  routineCalendarDay,
  routineCalendarMonth,
} from "@openbot/team-client/routine-calendar-overview";
import { Effect } from "effect";
import type { ChannelService } from "../../backend/channel-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import { parseRoutineCalendar } from "../ipc/agent-inputs";
import { validTimezone } from "../valid-timezone";
import type { TeamApiAgents, TeamApiWorkflows } from "./dependencies";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { readJson, WEBRTC_FRAME_BODY_BUDGET } from "./request-helpers";
import { seesChannel } from "./route-channels";
import { parseCalendarPage, routineCalendarPage } from "./routine-calendar-page";
import { runWorkflowEffect, visibleWorkflowIds } from "./workflow-visibility";

export type RoutineCalendarAgents = Pick<
  TeamApiAgents,
  | "routineCalendarRows"
  | "listAgents"
  | "listRoutines"
  | "listRoutineRuns"
  | "listChannelRoutines"
  | "listChannelRoutineRuns"
>;

interface RoutineCalendarRequest {
  from: Date;
  to: Date;
  upcomingRunLimit: number | undefined;
  pausedDayTimeZone: string | undefined;
}

export async function routeRoutineCalendar(
  context: TeamApiRequestContext,
  agents: RoutineCalendarAgents,
  channels: ChannelService | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  const paged = url.pathname === ROUTINE_CALENDAR_PAGE_ROUTE;
  if (method !== "POST" || (!paged && url.pathname !== ROUTINE_CALENDAR_ROUTES.calendar)) return "unmatched";
  if (!capabilities.has(paged ? ROUTINE_CALENDAR_PAGES_CAPABILITY : ROUTINE_CALENDAR_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.routineCalendarUnsupported"));
  const body = await readJson(request);
  const input = calendarRequest(body);
  const pageInput = paged ? parseCalendarPage(body, input) : null;
  const owners = visibleOwners(context, agents, channels, hiddenAgentIds);
  if (paged && isDynamicRecord(body) && body.overview !== undefined) {
    const overview = await calendarOverview(agents, owners, overviewRequest(body.overview, body.timeZone));
    const page: RoutineCalendarPage = {
      routines: [],
      runs: [],
      total: 0,
      days: [],
      next: null,
      asOf: "asOf" in overview ? overview.asOf : Date.now(),
      overview,
    };
    return json(200, page);
  }
  const source = calendarSource(
    agents,
    owners.map(({ owner }) => owner),
  );
  if (pageInput) {
    const page = await runCauseEffect(routineCalendarPage(pageInput, source));
    if (Buffer.byteLength(JSON.stringify(page)) > WEBRTC_FRAME_BODY_BUDGET)
      throw new HttpError(413, sourceText("error.team.routineCalendarInvalid"));
    return json(200, page);
  }
  const now = new Date();
  const expand = calendarExpansion(input, now, input.upcomingRunLimit, input.pausedDayTimeZone);
  const wire = encodeRoutineCalendarWire({ routines: [], runs: [] });
  const envelope = Buffer.byteLength(JSON.stringify(wire));
  let bytes = envelope;
  let tooLarge = false;
  await runCauseEffect(
    visitRoutineCalendar(input, now, source, (row) => {
      const part = encodeRoutineCalendarWire({ routines: [row.routine], runs: expand(row) });
      bytes += Buffer.byteLength(JSON.stringify(part)) - envelope;
      if (wire.routines.length) bytes++;
      if (wire.scheduled.length && part.scheduled.length) bytes++;
      if (wire.history.length && part.history.length) bytes++;
      if (bytes > WEBRTC_FRAME_BODY_BUDGET || wire.routines.length >= ROUTINE_CALENDAR_LIMITS.routines) {
        tooLarge = true;
        return false;
      }
      wire.routines.push(row.routine);
      wire.history.push(...part.history);
      wire.scheduled.push(...part.scheduled);
      return true;
    }),
  );
  return json(200, tooLarge ? ROUTINE_CALENDAR_TOO_LARGE : wire);
}

async function calendarOverview(
  agents: RoutineCalendarAgents,
  owners: readonly VisibleOwner[],
  input: OverviewRequest,
): Promise<RoutineCalendarOverview> {
  if (input.kind === "agents") {
    const agentIdsByOwner = new Map(owners.map(({ owner, agentIds }) => [ownerKey(owner), agentIds]));
    const counts = new Map<string, number>();
    const now = new Date();
    const source = calendarSource(
      agents,
      owners.map(({ owner }) => owner),
    );
    await runCauseEffect(
      visitRoutineCalendar({ from: now, to: now }, now, source, ({ routine }) => {
        for (const agentId of agentIdsByOwner.get(ownerKey(routine.owner)) ?? [])
          counts.set(agentId, (counts.get(agentId) ?? 0) + 1);
        return true;
      }),
    );
    return {
      kind: "agents",
      agents: [...counts]
        .slice(0, ROUTINE_CALENDAR_OVERVIEW_LIMITS.agents)
        .map(([agentId, count]) => ({ agentId, count })),
    };
  }
  const { agentIds } = input;
  const wanted = agentIds ? owners.filter((item) => item.agentIds.some((id) => agentIds.has(id))) : owners;
  const source = calendarSource(
    agents,
    wanted.map(({ owner }) => owner),
  );
  const now = new Date(input.cursor?.asOf ?? Date.now());
  if (input.kind === "day") {
    const day = routineCalendarDay(input, now, input.filter);
    await runCauseEffect(
      visitRoutineCalendar(input, now, source, (row) => {
        day.add(row);
        return true;
      }),
    );
    return { kind: "day", ...day.result(input.part, input.cursor) };
  }
  const month = routineCalendarMonth(input, now, input.timeZone, input.filter);
  await runCauseEffect(
    visitRoutineCalendar(input, now, source, (row) => {
      month.add(row);
      return true;
    }),
  );
  return { kind: "month", ...month.result() };
}

export async function routeRoutineCalendarWorkflows(
  context: TeamApiRequestContext,
  workflows: Pick<TeamApiWorkflows, "get" | "listWithGraphs" | "scheduledTriggers"> | undefined,
  agents: Pick<TeamApiAgents, "listAgents">,
  hiddenAgentIds: ReadonlySet<string>,
): Promise<RouteOutcome> {
  const { method, url, capabilities, request, json } = context;
  if (method !== "POST" || url.pathname !== ROUTINE_CALENDAR_WORKFLOWS_ROUTES.workflows) return "unmatched";
  if (!workflows || !capabilities.has(ROUTINE_CALENDAR_WORKFLOWS_CAPABILITY))
    throw new HttpError(400, sourceText("error.team.routineCalendarUnsupported"));
  const input = calendarRequest(await readJson(request));
  const visible = await visibleWorkflowIds(context, workflows, agents, hiddenAgentIds);
  const triggers = (await runWorkflowEffect(workflows.scheduledTriggers())).filter((trigger) =>
    visible.has(trigger.workflowId),
  );
  const wire = encodeRoutineCalendarWorkflowsWire(
    buildWorkflowCalendar(triggers, { from: input.from, to: input.to }, new Date(), input.upcomingRunLimit),
  );
  return json(
    200,
    Buffer.byteLength(JSON.stringify(wire)) <= WEBRTC_FRAME_BODY_BUDGET ? wire : ROUTINE_CALENDAR_WORKFLOWS_TOO_LARGE,
  );
}

interface VisibleOwner {
  owner: RoutineCalendarOwner;
  agentIds: string[];
}

function visibleOwners(
  { capabilities, member }: TeamApiRequestContext,
  agents: Pick<RoutineCalendarAgents, "listAgents">,
  channels: ChannelService | undefined,
  hiddenAgentIds: ReadonlySet<string>,
): VisibleOwner[] {
  const channelHiddenAgentIds: ReadonlySet<string> = canAdministerServer(member.role) ? new Set() : hiddenAgentIds;
  const visibleChannels =
    channels && capabilities.has(CHANNEL_CHATS_CAPABILITY)
      ? channels.store
          .list(member.id)
          .filter((channel) => !channel.archived && seesChannel(channel.members, channelHiddenAgentIds))
      : [];
  return [
    ...withoutWorkflowBuilder(agents.listAgents())
      .filter((agent) => !hiddenAgentIds.has(agent.id))
      .map((agent): VisibleOwner => ({ owner: { kind: "agent", agentId: agent.id }, agentIds: [agent.id] })),
    ...visibleChannels.map(
      (channel): VisibleOwner => ({
        owner: { kind: "channel", channelId: channel.id },
        agentIds: channel.members.map(({ agentId }) => agentId).filter((id) => !hiddenAgentIds.has(id)),
      }),
    ),
  ];
}

function ownerKey(owner: RoutineCalendarOwner): string {
  return owner.kind === "agent" ? `agent:${owner.agentId}` : `channel:${owner.channelId}`;
}

function calendarSource(agents: RoutineCalendarAgents, owners: RoutineCalendarOwner[]): RoutineCalendarSource<never> {
  const source: RoutineCalendarSource<never> = {
    owners: () => Effect.succeed(owners),
    routines: (owner) =>
      Effect.sync(() =>
        owner.kind === "agent" ? agents.listRoutines(owner.agentId) : agents.listChannelRoutines(owner.channelId),
      ),
    runs: (owner, routineId, limit) =>
      Effect.sync(() =>
        owner.kind === "agent"
          ? agents.listRoutineRuns({ agentId: owner.agentId, routineId, limit })
          : agents.listChannelRoutineRuns({ channelId: owner.channelId, routineId, limit }),
      ),
  };
  if (agents.routineCalendarRows) source.batch = agents.routineCalendarRows.bind(agents);
  return source;
}

const LONGEST_DAY_MS = 48 * 3_600_000;

interface OverviewRequest extends CalendarRange {
  kind: RoutineCalendarOverviewKind;
  timeZone: string;
  agentIds: ReadonlySet<string> | null;
  filter: CalendarOverviewFilter;
  part: RoutineCalendarDayPart | null;
  cursor: CalendarDayCursor | null;
}

function overviewRequest(value: unknown, timeZone: unknown = "UTC"): OverviewRequest {
  try {
    if (!isDynamicRecord(value) || !isOneOf(["month", "day", "agents"] as const, value.kind))
      throw new Error("Invalid routine overview.");
    const { kind, agentIds, statuses, frequent, part, cursor } = value;
    const range = parseRoutineCalendar(value);
    const from = new Date(range.from);
    const to = new Date(range.to);
    if (kind === "day" && to.getTime() - from.getTime() > LONGEST_DAY_MS) throw new Error("Invalid routine day.");
    if (!(isString(timeZone) && validTimezone(timeZone))) throw new Error("Invalid time zone.");
    if (
      agentIds !== undefined &&
      !(
        Array.isArray(agentIds) &&
        agentIds.length <= ROUTINE_CALENDAR_OVERVIEW_LIMITS.filterAgents &&
        agentIds.every(isString)
      )
    )
      throw new Error("Invalid agent filter.");
    if (
      statuses !== undefined &&
      !(Array.isArray(statuses) && statuses.every((status) => isOneOf(ROUTINE_CALENDAR_OUTCOMES, status)))
    )
      throw new Error("Invalid status filter.");
    if (frequent !== undefined && !isBoolean(frequent)) throw new Error("Invalid frequent filter.");
    if (part !== undefined && !isOneOf(ROUTINE_CALENDAR_DAY_PARTS, part)) throw new Error("Invalid day part.");
    if (cursor !== undefined && !(isString(cursor) && cursor.length <= ROUTINE_CALENDAR_OVERVIEW_LIMITS.cursor))
      throw new Error("Invalid cursor.");
    const start = cursor === undefined ? null : parseCalendarDayCursor(cursor);
    if (start && (start.asOf > Date.now() + 60_000 || start.part !== part)) throw new Error("Invalid cursor.");
    return {
      kind,
      from,
      to,
      timeZone,
      agentIds: agentIds === undefined ? null : new Set(agentIds),
      filter: { statuses: statuses === undefined ? null : new Set(statuses), frequent: frequent ?? true },
      part: part ?? null,
      cursor: start,
    };
  } catch {
    throw new HttpError(400, sourceText("error.team.routineCalendarInvalid"));
  }
}

function calendarRequest(body: unknown): RoutineCalendarRequest {
  try {
    const range = parseRoutineCalendar(body);
    const limit = isDynamicRecord(body) ? body.upcomingRunLimit : undefined;
    if (
      limit !== undefined &&
      (!isNumber(limit) || !Number.isInteger(limit) || limit < 1 || limit > INPUT_LIMITS.routineRunsPage)
    )
      throw new Error("Invalid upcoming run limit.");
    const pausedDayTimeZone = isDynamicRecord(body) ? body.pausedDayTimeZone : undefined;
    if (pausedDayTimeZone !== undefined && !(isString(pausedDayTimeZone) && validTimezone(pausedDayTimeZone)))
      throw new Error("Invalid paused day time zone.");
    return { from: new Date(range.from), to: new Date(range.to), upcomingRunLimit: limit, pausedDayTimeZone };
  } catch {
    throw new HttpError(400, sourceText("error.team.routineCalendarInvalid"));
  }
}
