import type {
  RoutineCalendarFilter,
  RoutineCalendarOutcome,
} from "@openbot/contracts/team-protocol/routine-calendar-overview-v1";
import type { CalendarDay } from "@openbot/team-client/routine-calendar-dates";
import { create } from "zustand";

export type ScheduleRange = "month" | "week";

export interface ScheduleFilter {
  agentIds: readonly string[];
  statuses: readonly RoutineCalendarOutcome[];
  frequent: boolean;
}

interface ScheduleView {
  range: ScheduleRange;
  filter: ScheduleFilter;
}

const NO_FILTER: ScheduleFilter = { agentIds: [], statuses: [], frequent: true };
const FIRST_VIEW: ScheduleView = { range: "month", filter: NO_FILTER };

const useScheduleViews = create<{ views: Readonly<Record<string, ScheduleView>> }>(() => ({ views: {} }));

export function useScheduleView(serverId: string): ScheduleView {
  return useScheduleViews((state) => state.views[serverId] ?? FIRST_VIEW);
}

function change(serverId: string, update: (view: ScheduleView) => ScheduleView): void {
  useScheduleViews.setState(({ views }) => ({
    views: { ...views, [serverId]: update(views[serverId] ?? FIRST_VIEW) },
  }));
}

export function setScheduleRange(serverId: string, range: ScheduleRange): void {
  change(serverId, (view) => (view.range === range ? view : { ...view, range }));
}

export function setScheduleFilter(serverId: string, next: Partial<ScheduleFilter>): void {
  change(serverId, (view) => ({ ...view, filter: { ...view.filter, ...next } }));
}

type SchedulePick = { month: CalendarDay } | { day: CalendarDay };
type PickListener = (serverId: string, pick: SchedulePick) => void;

const pickListeners = new Set<PickListener>();

export function onSchedulePick(listener: PickListener): () => void {
  pickListeners.add(listener);
  return () => {
    pickListeners.delete(listener);
  };
}

export function pickInSchedule(serverId: string, pick: SchedulePick): void {
  for (const listener of pickListeners) listener(serverId, pick);
}

export function resetScheduleFilter(serverId: string): void {
  change(serverId, (view) => ({ ...view, filter: NO_FILTER }));
}

export function scheduleFilterCount({ agentIds, statuses, frequent }: ScheduleFilter): number {
  return (agentIds.length > 0 ? 1 : 0) + statuses.length + (frequent ? 0 : 1);
}

export function hostScheduleFilter({ agentIds, statuses, frequent }: ScheduleFilter): RoutineCalendarFilter {
  return {
    ...(agentIds.length > 0 ? { agentIds: [...agentIds].sort() } : {}),
    ...(statuses.length > 0 ? { statuses: [...statuses] } : {}),
    ...(frequent ? {} : { frequent }),
  };
}
