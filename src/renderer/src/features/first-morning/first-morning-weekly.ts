import type { RoutineSchedule } from "@openbot/contracts/ipc";
import { weeklyMorningPlan } from "./first-morning-plan";

interface Morning {
  id: string;
  active: boolean;
  timezone: string;
  endsAt?: string | null | undefined;
}

interface WeeklyMorningSource<Saved> {
  endTimeInSave?: boolean | undefined;
  setEndTime?: ((routineId: string, endsAt: string) => Promise<unknown>) | undefined;
  saveActive: (change: { schedule: RoutineSchedule; endsAt?: string }) => Promise<Saved>;
}

export async function saveWeeklyMorning<Saved extends Morning>(
  source: WeeklyMorningSource<Saved>,
  current: Morning,
  daily: RoutineSchedule,
  now: Date,
  savedBeforeEnd: (changed: Saved, endsAt: string) => void,
): Promise<Saved> {
  const { schedule, endsAt } = weeklyMorningPlan(daily, current.timezone, now);
  if (source.endTimeInSave || !source.setEndTime) {
    return { ...(await source.saveActive(source.endTimeInSave ? { schedule, endsAt } : { schedule })), endsAt };
  }
  const ended = !current.active && Boolean(current.endsAt) && Date.parse(current.endsAt ?? "") <= now.getTime();
  if (ended) {
    await source.setEndTime(current.id, endsAt);
    return { ...(await source.saveActive({ schedule })), endsAt };
  }
  const changed = await source.saveActive({ schedule });
  savedBeforeEnd(changed, endsAt);
  await source.setEndTime(current.id, endsAt);
  return { ...changed, endsAt };
}
