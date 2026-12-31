import type { RoutineSchedule } from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { routineIntervalStarted, routineIntervalStartFormat } from "@openbot/team-client/routine-schedule-draft";
import {
  hasWorkflowSchedule,
  type ListedWorkflowChange,
  type ShownWorkflowField,
  shownWorkflowFields,
  WORKFLOW_CHANGE_LINES,
  WORKFLOW_CHANGES_SHOWN,
  type WorkflowChange,
  workflowChangesFold,
  workflowFieldText,
  workflowStepKind,
} from "@openbot/team-client/workflow-change-approval";
import { Button, Typography } from "heroui-native";
import { useState } from "react";
import { View } from "react-native";
import { routineClockText, routineScheduleParts } from "@/features/agents/components/agent-routines";
import { INTERVAL_TEXT } from "@/features/agents/components/routine-schedule-fields";
import { WorkflowKindTile } from "@/features/workflows/components/workflow-kind-tile";
import { kindLabel } from "@/features/workflows/model/workflow-steps";
import { type MobileText, useText } from "@/shared/lib/text";

const CHANGE_LABEL = {
  Added: "mobile.chat.approval.workflow.added",
  Changed: "mobile.chat.approval.workflow.changed",
  Removed: "mobile.chat.approval.workflow.removed",
} as const satisfies Record<WorkflowChange["change"], MobileTextKey>;

const OTHER_LABEL = {
  title: "mobile.chat.approval.workflow.name",
  connections: "mobile.chat.approval.workflow.connections",
  layout: "mobile.chat.approval.workflow.layout",
} as const satisfies Partial<Record<WorkflowChange["subject"], MobileTextKey>>;

const FIELD_LABEL: Readonly<Record<string, MobileTextKey>> = {
  trigger: "mobile.workflow.kind.trigger",
  timezone: "common.workflowField.timezone",
  repositories: "mobile.workflow.github.repositories",
  repository: "mobile.workflow.github.repository",
  event: "mobile.workflow.github.trigger.event",
  filters: "mobile.workflow.github.trigger.onlyWhen",
  labels: "mobile.workflow.github.output.labels",
  labelsFrom: "mobile.workflow.github.output.labels",
  titleText: "mobile.workflow.github.trigger.titleHas",
  branch: "mobile.workflow.github.trigger.baseBranch",
  connectionId: "common.workflowField.account",
  placeId: "mobile.workflow.discord.channel",
  channelId: "mobile.workflow.discord.channel",
  roles: "mobile.workflow.discord.roles",
  folder: "common.workflowField.folder",
  files: "common.workflowField.files",
  answer: "common.workflowField.answer",
  agentId: "mobile.workflow.step.agent",
  runIn: "common.workflowField.runIn",
  provider: "common.workflowField.provider",
  model: "mobile.workflow.step.model",
  effort: "mobile.workflow.step.effort",
  system: "mobile.workflow.step.system",
  check: "common.workflowField.check",
  target: "mobile.workflow.step.sendTo",
  item: "mobile.workflow.github.output.on",
  action: "mobile.workflow.github.output.action",
  to: "mobile.agent.record.to",
  mode: "common.workflowField.mode",
  person: "mobile.workflow.github.output.person",
  reason: "mobile.workflow.github.output.reason",
  title: "mobile.workflow.github.output.title",
  message: "mobile.workflow.trigger.message",
  emoji: "mobile.workflow.discord.emoji",
  fileId: "mobile.workflow.output.file",
  file: "mobile.workflow.output.file",
  media: "common.workflowField.type",
  account: "common.workflowField.account",
  aspect: "mobile.workflow.media.aspect",
  width: "common.workflowField.width",
  height: "common.workflowField.height",
  background: "common.workflowField.background",
  duration: "mobile.workflow.media.length",
  resolution: "mobile.workflow.media.resolution",
  firstFrame: "common.workflowField.firstFrame",
  lastFrame: "common.workflowField.lastFrame",
  voice: "common.workflowField.voice",
  options: "mobile.workflow.media.settings",
  batch: "common.workflowField.batch",
  stepName: "mobile.workflow.editor.name",
  from: "mobile.agent.record.from",
};

function scheduleText(schedule: RoutineSchedule, text: MobileText): string | null {
  const { t, format } = text;
  switch (schedule.kind) {
    case "advanced":
      return null;
    case "hourly":
      return t("mobile.chat.approval.workflow.schedule.hourly", { minute: String(schedule.minute).padStart(2, "0") });
    case "monthly":
      return t("mobile.chat.approval.workflow.schedule.monthly", {
        day: schedule.day,
        time: routineClockText(schedule.time, text),
      });
    case "interval":
      return [
        t(INTERVAL_TEXT[schedule.unit], { count: schedule.amount }),
        t(
          routineIntervalStarted(schedule, new Date())
            ? "mobile.agent.record.intervalStarted"
            : "mobile.agent.record.intervalFirstRun",
          { start: format.date(new Date(schedule.anchorAt), routineIntervalStartFormat(null)) },
        ),
      ].join(" · ");
    case "once":
      return [
        format.date(new Date(`${schedule.date}T12:00:00Z`), {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        }),
        routineClockText(schedule.time, text),
      ].join(" · ");
    case "custom":
      return t("mobile.chat.approval.workflow.schedule.cron", { expression: schedule.expression });
    default:
      return routineScheduleParts(schedule, text).join(" · ");
  }
}

export function WorkflowChangeRows({ changes }: { changes: readonly ListedWorkflowChange[] }) {
  const { t } = useText();
  const [expanded, setExpanded] = useState(false);
  const folds = workflowChangesFold(changes);
  const open = expanded || !folds;
  const shown = open ? changes : changes.slice(0, WORKFLOW_CHANGES_SHOWN);
  return (
    <View className="gap-3">
      {shown.map((change) => (
        <WorkflowChangeRow key={change.key} change={change} open={open} />
      ))}
      {folds ? (
        <Button
          size="sm"
          variant="ghost"
          className="self-start rounded-full px-0"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
        >
          <Button.Label className="font-sans text-text-secondary">
            {expanded ? t("mobile.chat.approval.workflow.showLess") : t("mobile.chat.approval.workflow.showAll")}
          </Button.Label>
        </Button>
      ) : null}
    </View>
  );
}

function WorkflowChangeRow({ change, open }: { change: WorkflowChange; open: boolean }) {
  const { t } = useText();
  const kind = workflowStepKind(change);
  const label = kind
    ? kindLabel(kind, t)
    : change.subject === "title" || change.subject === "connections" || change.subject === "layout"
      ? t(OTHER_LABEL[change.subject])
      : "";
  return (
    <View className="flex-row items-start gap-2">
      <WorkflowKindTile
        kind={kind ?? "shape"}
        trigger={hasWorkflowSchedule(change) ? "schedule" : undefined}
        size={22}
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row flex-wrap items-baseline gap-x-2">
          <Typography.Paragraph type="body-sm" weight="semibold">
            {change.name || label}
          </Typography.Paragraph>
          <Typography.Paragraph
            type="body-xs"
            className={change.change === "Removed" ? "text-danger-text" : "text-text-secondary"}
          >
            {t(CHANGE_LABEL[change.change])}
          </Typography.Paragraph>
        </View>
        {shownWorkflowFields(change).map((field) => (
          <WorkflowChangeField key={field.name} field={field} open={open} />
        ))}
      </View>
    </View>
  );
}

function WorkflowChangeField({ field, open }: { field: ShownWorkflowField; open: boolean }) {
  const text = useText();
  const { t } = text;
  const labelKey = FIELD_LABEL[field.name];
  const label = field.named ? `${labelKey ? t(labelKey) : field.name}: ` : "";
  const lines = open ? undefined : WORKFLOW_CHANGE_LINES;
  const shown = (value: string) => workflowFieldText(field, value, (schedule) => scheduleText(schedule, text));
  const before = field.before === undefined ? null : shown(field.before);
  const after = field.after === undefined ? null : shown(field.after);
  return (
    <>
      {before === null ? null : (
        <Typography.Paragraph
          type="body-sm"
          className="text-text-secondary"
          numberOfLines={lines}
          selectable
          accessibilityLabel={`${t("mobile.chat.approval.workflow.before")} ${label}${before}`}
        >
          {label}
          <Typography.Paragraph
            type="body-sm"
            className="text-text-secondary"
            style={{ textDecorationLine: "line-through" }}
          >
            {before}
          </Typography.Paragraph>
        </Typography.Paragraph>
      )}
      {after === null ? null : (
        <Typography.Paragraph
          type="body-sm"
          numberOfLines={lines}
          selectable
          accessibilityLabel={`${t("mobile.chat.approval.workflow.after")} ${label}${after}`}
        >
          {label}
          {after}
        </Typography.Paragraph>
      )}
    </>
  );
}
