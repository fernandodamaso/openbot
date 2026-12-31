import type { RoutineSchedule } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  hasWorkflowSchedule,
  type ListedWorkflowChange,
  type ShownWorkflowField,
  shownWorkflowFields,
  WORKFLOW_CHANGES_SHOWN,
  type WorkflowChange,
  workflowChangesFold,
  workflowFieldText,
  workflowStepKind,
} from "@openbot/team-client/workflow-change-approval";
import { Button, Workflow } from "@openbot/ui";
import { KIND_ICON, KIND_LABEL } from "@openbot/ui/features/workflows/workflow-kinds";
import { useText } from "@openbot/ui/text";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { workflowFieldLabel } from "../workflows/workflow-file-text";
import { routineIntervalStartText } from "./routine-schedule-draft";
import { routineScheduleSummary } from "./routine-schedule-ui";

const CHANGE_LABEL = {
  Added: "prompt.approval.workflow.added",
  Changed: "prompt.approval.workflow.changed",
  Removed: "prompt.approval.workflow.removed",
} as const satisfies Record<WorkflowChange["change"], AppTextKey>;

const SUBJECT_LABEL = {
  ...KIND_LABEL,
  title: "prompt.approval.workflow.name",
  connections: "prompt.approval.workflow.connections",
  layout: "prompt.approval.workflow.layout",
} as const satisfies Record<WorkflowChange["subject"], AppTextKey>;

export function WorkflowChangeList(props: { changes: readonly ListedWorkflowChange[] }) {
  const { t } = useText();
  const listId = createUniqueId();
  const [expanded, setExpanded] = createSignal(false);
  const folds = () => workflowChangesFold(props.changes);
  const open = () => expanded() || !folds();
  const shown = () => (open() ? props.changes : props.changes.slice(0, WORKFLOW_CHANGES_SHOWN));
  return (
    <>
      <ul id={listId} class="workflow-changes" data-folded={open() ? undefined : ""}>
        <For each={shown()} keyed={(change) => change.key}>
          {(change) => <WorkflowChangeRow change={change()} />}
        </For>
      </ul>
      <Show when={folds()}>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          class="ui-block-preview-toggle"
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={listId}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded() ? t("prompt.approval.workflow.showLess") : t("prompt.approval.workflow.showAll")}
        </Button>
      </Show>
    </>
  );
}

function WorkflowChangeRow(props: { change: WorkflowChange }) {
  const { t } = useText();
  const kind = () => workflowStepKind(props.change);
  const name = () =>
    props.change.name ||
    t(hasWorkflowSchedule(props.change) ? "workflow.trigger.type.schedule" : SUBJECT_LABEL[props.change.subject]);
  return (
    <li class="workflow-change">
      <span class="workflow-change-icon" data-kind={kind() ?? undefined} aria-hidden="true">
        <Show when={kind()} fallback={<Workflow />} keyed>
          {(value) => KIND_ICON[value]()}
        </Show>
      </span>
      <div class="workflow-change-text">
        <p class="workflow-change-name">
          <strong>{name()}</strong>
          <span class="workflow-change-type" data-change={props.change.change}>
            {t(CHANGE_LABEL[props.change.change])}
          </span>
        </p>
        <For each={shownWorkflowFields(props.change)}>{(field) => <WorkflowChangeField field={field} />}</For>
      </div>
    </li>
  );
}

function WorkflowChangeField(props: { field: ShownWorkflowField }) {
  const text = useText();
  const { t } = text;
  const label = () => (props.field.named ? `${workflowFieldLabel(t, props.field.name)}: ` : "");
  const scheduleText = (schedule: RoutineSchedule) => {
    if (schedule.kind === "advanced") return null;
    const summary = routineScheduleSummary(schedule, false, text);
    return schedule.kind === "interval"
      ? `${summary} · ${routineIntervalStartText(schedule, new Date(), undefined, text)}`
      : summary;
  };
  const shown = (value: string) => workflowFieldText(props.field, value, scheduleText);
  return (
    <>
      <Show when={props.field.before !== undefined}>
        <p class="workflow-change-before">
          <span class="sr-only">{t("prompt.approval.workflow.before")} </span>
          {label()}
          <del>{shown(props.field.before ?? "")}</del>
        </p>
      </Show>
      <Show when={props.field.after !== undefined}>
        <p class="workflow-change-after">
          <span class="sr-only">{t("prompt.approval.workflow.after")} </span>
          {label()}
          {shown(props.field.after ?? "")}
        </p>
      </Show>
    </>
  );
}
