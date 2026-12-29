import type { ServerSummary } from "@openbot/contracts/ipc";
import { plainTaskTitle } from "@openbot/team-client/agent-tasks";
import type { AgentMessage } from "@openbot/ui/data";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import type { ConversationRuntime } from "../conversation/conversation-runtime";
import { trackRoutineAction } from "../conversation/routine-analytics";
import { localTimeZone, routineActiveSaveInput, routineScheduleOf } from "../conversation/routine-summary";
import type { RoutineEditorRecord, RoutinesPort } from "../conversation/routines-port";
import { routineNameOf } from "../onboarding/first-run-weekly";
import { scheduleRoutinePorts } from "../schedule/schedule-routine-create";
import { trackFirstMorning } from "./first-morning-analytics";
import {
  type FirstMorningPlan,
  type FirstMorningTask,
  firstMorningPlan,
  firstMorningTask,
  lastMorning,
  nextMorning,
} from "./first-morning-plan";
import {
  type AcceptedFirstMorning,
  declineFirstMorning,
  firstMorningRecord,
  saveFirstMorning,
} from "./first-morning-store";
import { saveWeeklyMorning } from "./first-morning-weekly";

const TRACKED_RUNS = 20;

export interface FirstMorningChat {
  accountId: () => string | undefined;
  server: () => ServerSummary | undefined;
  agentId: () => string | undefined;
  messages: () => readonly AgentMessage[];
  isOwnSender: (senderId: string) => boolean;
  turnActive: () => boolean;
  seen: () => boolean;
  runtime?: ConversationRuntime | undefined;
}

export type FirstMorningController = ReturnType<typeof createFirstMorning>;

export function createFirstMorning(chat: FirstMorningChat) {
  const { t } = useText();
  const [routine, setRoutine] = createSignal<RoutineEditorRecord>();

  const record = createMemo(() => {
    const saved = firstMorningRecord();
    return saved && saved.accountId === chat.accountId() && saved.serverId === chat.server()?.id ? saved : undefined;
  });
  const accepted = createMemo((): AcceptedFirstMorning | undefined => {
    const saved = record();
    return saved && "routineId" in saved ? saved : undefined;
  });
  const agentId = createMemo(() => record()?.agentId);
  const inChat = createMemo(() => agentId() !== undefined && agentId() === chat.agentId());
  const port = createMemo((): RoutinesPort | undefined => {
    const id = agentId();
    return id === undefined ? undefined : scheduleRoutinePorts(chat.server(), chat.runtime)?.(id);
  });
  const serverKind = () => untrack(chat.server)?.kind;

  createEffect(
    () => {
      const saved = record();
      if (saved?.stage !== "waiting" || !inChat() || chat.turnActive() || !port()?.endTimes) return undefined;
      return firstMorningTask({
        messages: chat.messages(),
        setupTask: saved.setupTask,
        ignored: [t("onboarding.chat.tour")],
        isOwnSender: chat.isOwnSender,
      });
    },
    (found) => {
      const saved = untrack(record);
      if (found === undefined || saved?.stage !== "waiting") return;
      trackFirstMorning("eligible", saved.group, serverKind());
      saveFirstMorning(saved.group === "treatment" ? { ...saved, stage: "offered", ...found } : undefined);
    },
  );

  function saveMissingEnd(routineId: string, missingEnd: AcceptedFirstMorning["missingEnd"]): void {
    const saved = untrack(accepted);
    if (saved?.routineId !== routineId) return;
    const { missingEnd: _previous, ...rest } = saved;
    saveFirstMorning(missingEnd ? { ...rest, missingEnd } : rest);
  }

  async function setMissingEnd(
    source: RoutinesPort,
    current: RoutineEditorRecord,
    missing: NonNullable<AcceptedFirstMorning["missingEnd"]>,
  ): Promise<void> {
    if (!source.setEndTime) return;
    if ((current.endsAt ?? null) === missing.from) {
      try {
        if (Date.parse(missing.to) > Date.now()) {
          await source.setEndTime(current.id, missing.to);
          setRoutine({ ...current, endsAt: missing.to });
        } else setRoutine((await source.save(routineActiveSaveInput(current, false))).routine);
      } catch {
        return;
      }
    }
    saveMissingEnd(current.id, undefined);
  }

  async function refresh(source: RoutinesPort, routineId: string): Promise<void> {
    const routines = await source.list();
    const saved = untrack(accepted);
    if (saved?.routineId !== routineId) return;
    const current = routines.find(({ id }) => id === routineId);
    if (!current) {
      if (!saved.firstRunDone) trackFirstMorning("undone", saved.group, serverKind());
      declineFirstMorning(saved);
      return;
    }
    setRoutine(current);
    if (saved.missingEnd) await setMissingEnd(source, current, saved.missingEnd);
    if (saved.firstRunDone) return;
    const runs = await source.listRuns(routineId, TRACKED_RUNS);
    const latest = untrack(accepted);
    if (latest?.routineId !== routineId || latest.firstRunDone) return;
    const done = runs.find(
      ({ kind, status }) => kind === "scheduled" && (status === "succeeded" || status === "failed"),
    );
    if (!done) return;
    trackFirstMorning("run_finished", latest.group, serverKind(), done.status === "succeeded" ? "succeeded" : "failed");
    saveFirstMorning({ ...latest, firstRunDone: true });
  }

  const routineId = createMemo(() => accepted()?.routineId);
  createEffect(
    () => {
      const source = port();
      const id = routineId();
      return source && id !== undefined ? { source, id } : undefined;
    },
    (tracked) => {
      if (!tracked) return;
      const reload = () => void refresh(tracked.source, tracked.id).catch(() => undefined);
      reload();
      return tracked.source.subscribe(reload);
    },
  );

  createEffect(
    () => accepted()?.firstRunDone === true && !accepted()?.missingEnd && inChat() && chat.seen(),
    (opened) => {
      const saved = untrack(accepted);
      if (!opened || !saved) return;
      trackFirstMorning("opened", saved.group, serverKind());
      saveFirstMorning(undefined);
    },
  );

  async function create(
    source: RoutinesPort,
    { task, title }: FirstMorningTask,
    plan: FirstMorningPlan,
  ): Promise<{ created: RoutineEditorRecord; endFailure?: { cause: unknown } }> {
    const startedAt = performance.now();
    const analytics = desktopAnalytics.scope();
    const tracked = { triggerKind: "schedule", schedule: plan.schedule } as const;
    try {
      const { routine: created } = await source.save({
        routineId: null,
        name: routineNameOf(plainTaskTitle(title) || title),
        instruction: t("onboarding.chat.morning.instruction", { task }),
        active: true,
        timezone: plan.timezone,
        schedule: plan.schedule,
        trigger: { kind: "schedule", schedule: plan.schedule },
        ...(source.missedPolicy ? { missedPolicy: "run-once" } : {}),
        ...(source.runIn ? { runIn: "chat" } : {}),
        ...(source.endTimeInSave ? { endsAt: plan.endsAt } : {}),
      });
      let endFailure: { cause: unknown } | undefined;
      if (!source.endTimeInSave)
        try {
          await source.setEndTime?.(created.id, plan.endsAt);
        } catch (caught) {
          const removed = await source.remove(created.id).then(
            () => true,
            () => false,
          );
          if (removed) throw caught;
          endFailure = { cause: caught };
        }
      trackRoutineAction(analytics, "create", tracked, startedAt, "succeeded");
      return { created, ...(endFailure ? { endFailure } : {}) };
    } catch (caught) {
      trackRoutineAction(analytics, "create", tracked, startedAt, "failed", caught);
      throw caught;
    }
  }

  async function accept(shownPlan: FirstMorningPlan): Promise<void> {
    const saved = untrack(record);
    const source = untrack(port);
    if (saved?.stage !== "offered" || !source?.endTimes) return;
    const { accountId, serverId, agentId, group, startedAt, task, title } = saved;
    const now = new Date();
    const plan = Date.parse(shownPlan.firstRunAt) > now.getTime() ? shownPlan : firstMorningPlan(now, localTimeZone());
    const { created, endFailure } = await create(source, { task, title }, plan).catch((caught: unknown) => {
      trackFirstMorning("accepted", group, serverKind(), "failed");
      throw caught;
    });
    trackFirstMorning("accepted", group, serverKind());
    setRoutine(created);
    saveFirstMorning({
      accountId,
      serverId,
      agentId,
      group,
      startedAt,
      stage: "confirming",
      routineId: created.id,
      acceptedAt: new Date().toISOString(),
      ...(endFailure ? { missingEnd: { from: null, to: plan.endsAt } } : {}),
    });
    if (endFailure) throw endFailure.cause;
  }

  function decline(): void {
    const saved = untrack(record);
    if (saved?.stage !== "offered") return;
    trackFirstMorning("declined", saved.group, serverKind());
    declineFirstMorning(saved);
  }

  function shown(): void {
    const saved = untrack(record);
    if (saved?.stage !== "offered" || saved.seen) return;
    trackFirstMorning("offered", saved.group, serverKind());
    saveFirstMorning({ ...saved, seen: true });
  }

  function confirm(): void {
    const saved = untrack(accepted);
    if (saved) saveFirstMorning({ ...saved, stage: "running" });
  }

  async function undo(): Promise<void> {
    const saved = untrack(accepted);
    const source = untrack(port);
    if (!saved || !source) return;
    await source.remove(saved.routineId);
    if (untrack(accepted)?.routineId !== saved.routineId) return;
    trackFirstMorning("undone", saved.group, serverKind());
    declineFirstMorning(saved);
  }

  async function changeToWeekly(): Promise<void> {
    const saved = untrack(accepted);
    const source = untrack(port);
    if (!saved || !source?.endTimes) return;
    const current = (await source.list()).find(({ id }) => id === saved.routineId);
    if (!current) return;
    const changed = await saveWeeklyMorning(
      {
        endTimeInSave: source.endTimeInSave,
        setEndTime: source.setEndTime,
        saveActive: async (change) =>
          (
            await source.save({
              ...routineActiveSaveInput(current, true),
              ...change,
              trigger: { kind: "schedule", schedule: change.schedule },
            })
          ).routine,
      },
      current,
      routineScheduleOf(current),
      new Date(),
      (weekly, endsAt) => {
        saveMissingEnd(current.id, { from: current.endsAt ?? null, to: endsAt });
        setRoutine(weekly);
      },
    );
    saveMissingEnd(current.id, undefined);
    trackFirstMorning("changed_weekly", saved.group, serverKind());
    setRoutine(changed);
  }

  function trackChoice(action: "changed_time" | "phone" | "keep_awake"): void {
    const saved = untrack(accepted);
    if (saved) trackFirstMorning(action, saved.group, serverKind());
  }

  const card = createMemo(() => {
    const stage = record()?.stage;
    const source = port();
    if (!inChat() || !source || (stage === "offered" && !source.endTimes)) return undefined;
    return stage === "offered" || stage === "confirming" ? stage : undefined;
  });
  const planned = createMemo(() => {
    const current = routine();
    if (!current || current.id !== routineId()) return undefined;
    const { id, name, timezone, active } = current;
    const schedule = routineScheduleOf(current);
    const now = new Date();
    return {
      id,
      name,
      timezone,
      offersWeekly: schedule.kind !== "weekly" && port()?.endTimes === true,
      endMissing: accepted()?.missingEnd !== undefined,
      next: active ? nextMorning(schedule, timezone, now) : undefined,
      last: lastMorning(schedule, timezone, now, current.endsAt),
    };
  });

  return {
    card,
    planned,
    server: chat.server,
    accept,
    decline,
    shown,
    confirm,
    undo,
    changeToWeekly,
    trackChoice,
  };
}
