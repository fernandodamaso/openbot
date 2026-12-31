import {
  WORKFLOW_STEP_NAME_FIELD,
  type WorkflowFileExportProblem,
  type WorkflowFileImportProblem,
  type WorkflowNode,
} from "@openbot/contracts/ipc";
import type { AppTextKey, AppTranslate } from "@openbot/i18n";
import { KIND_LABEL } from "./workflow-kinds";

const LISTED_FIELDS = 6;

type StepNode = Pick<WorkflowNode, "id" | "kind" | "fields">;

const FIELD_LABEL: Readonly<Record<string, AppTextKey>> = {
  [WORKFLOW_STEP_NAME_FIELD]: "workflow.node.name",
  prompt: "workflow.prompt.title",
  system: "workflow.llm.system",
  task: "workflow.agent.task",
  rule: "workflow.condition.rule",
  question: "workflow.approval.question",
  title: "workflow.output.notifyTitleRow",
  message: "workflow.output.message",
  path: "workflow.output.path",
  text: "workflow.text.title",
  trigger: "workflow.trigger.title",
  timezone: "common.workflowField.timezone",
  repositories: "workflow.github.repositories",
  repository: "workflow.github.repository",
  event: "workflow.github.trigger.event",
  filters: "workflow.github.trigger.onlyWhen",
  labels: "workflow.github.output.labels",
  labelsFrom: "workflow.row.whoChooses",
  titleText: "workflow.github.trigger.titleHas",
  branch: "workflow.github.trigger.baseBranch",
  connectionId: "common.workflowField.account",
  placeId: "workflow.node.place.channel",
  channelId: "workflow.node.place.channel",
  roles: "workflow.discord.roles",
  folder: "common.workflowField.folder",
  files: "common.workflowField.files",
  answer: "common.workflowField.answer",
  agentId: "workflow.agent.title",
  runIn: "common.workflowField.runIn",
  provider: "common.workflowField.provider",
  model: "workflow.builder.model",
  effort: "provider.picker.effort",
  check: "common.workflowField.check",
  target: "workflow.output.sendTo",
  item: "workflow.github.output.on",
  action: "workflow.github.output.action",
  to: "email.compose.to",
  mode: "common.workflowField.mode",
  person: "workflow.github.output.person",
  reason: "workflow.github.output.reason",
  emoji: "workflow.discord.emoji",
  fileId: "workflow.output.target.file",
  file: "workflow.output.target.file",
  media: "common.workflowField.type",
  account: "common.workflowField.account",
  aspect: "workflow.image.aspect",
  width: "common.workflowField.width",
  height: "common.workflowField.height",
  background: "common.workflowField.background",
  duration: "workflow.video.length",
  resolution: "workflow.video.resolution",
  firstFrame: "common.workflowField.firstFrame",
  lastFrame: "common.workflowField.lastFrame",
  voice: "common.workflowField.voice",
  options: "workflow.media.settings",
  batch: "common.workflowField.batch",
  from: "email.filter.from",
};

const APP_LABEL: Readonly<Record<string, AppTextKey>> = {
  discord: "workflow.trigger.type.discord",
  slack: "workflow.trigger.type.slack",
  telegram: "workflow.trigger.type.telegram",
  github: "workflow.trigger.type.github",
};

export function workflowStepLabel(t: AppTranslate, node: Pick<WorkflowNode, "kind" | "fields">): string {
  const name = node.fields[WORKFLOW_STEP_NAME_FIELD];
  return (typeof name === "string" && name.trim()) || t(KIND_LABEL[node.kind]);
}

export function workflowAppLabel(t: AppTranslate, app: string): string {
  const key = APP_LABEL[app];
  return key ? t(key) : app;
}

function stepText(t: AppTranslate, nodes: readonly StepNode[], id: string, fallback: string): string {
  const node = nodes.find((candidate) => candidate.id === id);
  return node ? workflowStepLabel(t, node) : fallback;
}

export function workflowFieldLabel(t: AppTranslate, field: string): string {
  const key = FIELD_LABEL[field];
  return key ? t(key) : field;
}

export function workflowExportProblemText(
  t: AppTranslate,
  problem: WorkflowFileExportProblem,
  nodes: readonly StepNode[],
): string {
  if (problem.kind === "secret") {
    const listed = problem.fields.slice(0, LISTED_FIELDS).map((field) =>
      field.node
        ? t("workflow.file.export.field", {
            step: stepText(t, nodes, field.node, field.step),
            field: workflowFieldLabel(t, field.field),
          })
        : workflowFieldLabel(t, field.field),
    );
    const more = problem.fields.length - listed.length;
    if (more > 0) listed.push(t("workflow.canvas.status.more", { count: more }));
    return t("workflow.file.export.secret", { fields: listed.join(", ") });
  }
  if (problem.kind === "asset-missing")
    return t("workflow.file.export.assetMissing", { step: stepText(t, nodes, problem.node, problem.step) });
  if (problem.kind === "asset-too-large")
    return t("workflow.file.export.assetTooLarge", { step: stepText(t, nodes, problem.node, problem.step) });
  return t("workflow.file.export.tooLarge");
}

export function workflowImportProblemText(t: AppTranslate, problem: WorkflowFileImportProblem): string {
  if (problem.kind === "not-file") return t("workflow.file.import.notFile");
  if (problem.kind === "invalid") return t("workflow.file.import.invalid");
  const version = problem.minAppVersion
    ? t("workflow.file.import.newer", { version: problem.minAppVersion })
    : t("workflow.file.import.newerUnknown");
  if (problem.steps.length === 0) return version;
  const listed = problem.steps.slice(0, LISTED_FIELDS);
  const more = problem.steps.length - listed.length;
  if (more > 0) listed.push(t("workflow.canvas.status.more", { count: more }));
  return `${version} ${t("workflow.file.import.newerSteps", { steps: listed.join(", ") })}`;
}
