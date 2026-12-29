import type { RoutineFailureHold, RoutineFailureKind, RoutineFixAction } from "@openbot/contracts/ipc";
import type { AppMessages, Translate } from "@openbot/i18n";

const CAUSE_TEXT = {
  "sign-in": "status.agent.routineCauseSignIn",
  billing: "status.agent.routineCauseBilling",
  model: "status.agent.routineCauseModel",
  temporary: "status.agent.routineCauseTemporary",
  reported: "status.agent.routineCauseReported",
  other: "status.agent.routineCauseOther",
} as const satisfies Record<RoutineFailureKind, string>;

const FIX_TEXT = {
  "sign-in": "status.agent.routineFixSignIn",
  "change-model": "status.agent.routineFixModel",
  open: "status.agent.routineFixOpen",
  resume: "status.agent.routineFixResume",
} as const satisfies Record<RoutineFixAction, string>;

const ACTION_TEXT = {
  "sign-in": "status.agent.routineActionSignIn",
  "change-model": "status.agent.routineActionModel",
  open: "status.agent.routineActionOpen",
  resume: "status.agent.routineActionResume",
} as const satisfies Record<RoutineFixAction, string>;

type RoutineFailureTextKey =
  | (typeof CAUSE_TEXT)[RoutineFailureKind]
  | (typeof FIX_TEXT)[RoutineFixAction]
  | (typeof ACTION_TEXT)[RoutineFixAction]
  | "status.agent.routinePausedNotice"
  | "status.agent.routinePausedAlert"
  | "status.agent.routinePausedHold"
  | "status.agent.routineSlowedHold"
  | "status.agent.routineSlowedNext";

export type RoutineFailureTranslate = Translate<Pick<AppMessages, RoutineFailureTextKey>>;

const FIX_ACTIONS: Record<RoutineFailureKind, RoutineFixAction> = {
  "sign-in": "sign-in",
  billing: "change-model",
  model: "change-model",
  temporary: "resume",
  reported: "open",
  other: "open",
};

export function routineFixAction(kind: RoutineFailureKind): RoutineFixAction {
  return FIX_ACTIONS[kind];
}

export function routineFixLabel(t: RoutineFailureTranslate, action: RoutineFixAction): string {
  return t(ACTION_TEXT[action]);
}

export function routinePausedAlert(t: RoutineFailureTranslate, name: string | null, kind: RoutineFailureKind): string {
  const notice = name ? t("status.agent.routinePausedNotice", { name }) : t("status.agent.routinePausedAlert");
  return `${notice} ${t(CAUSE_TEXT[kind])}`;
}

export function routinePausedText(t: RoutineFailureTranslate, name: string, kind: RoutineFailureKind): string {
  return `${routinePausedAlert(t, name, kind)} ${t(FIX_TEXT[routineFixAction(kind)])}`;
}

export function routineHoldText(
  t: RoutineFailureTranslate,
  hold: RoutineFailureHold,
  timeText: (at: string) => string | undefined,
): string {
  const cause = t(CAUSE_TEXT[hold.kind]);
  if (hold.state === "paused")
    return `${t("status.agent.routinePausedHold")} ${cause} ${t(FIX_TEXT[routineFixAction(hold.kind)])}`;
  const time = hold.nextAt === null ? undefined : timeText(hold.nextAt);
  const next = time ? ` ${t("status.agent.routineSlowedNext", { time })}` : "";
  return `${t("status.agent.routineSlowedHold")} ${cause}${next}`;
}
