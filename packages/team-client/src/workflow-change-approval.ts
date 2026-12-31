import {
  type AgentApproval,
  isRoutineSchedule,
  type RoutineSchedule,
  WORKFLOW_NODE_KINDS,
  type WorkflowNodeKind,
} from "@openbot/contracts/ipc";
import { isOneOf } from "@openbot/contracts/runtime-values";
import { sourceTextValues } from "@openbot/i18n/source";

const CHANGES = ["Removed", "Changed", "Added"] as const;
const SUBJECTS = [...WORKFLOW_NODE_KINDS, "title", "connections", "layout"] as const;

export type WorkflowChangeType = (typeof CHANGES)[number];
export type WorkflowChangeSubject = WorkflowNodeKind | "title" | "connections" | "layout";

export interface WorkflowChangedField {
  name: string;
  before?: string;
  after?: string;
}

export interface WorkflowChange {
  change: WorkflowChangeType;
  subject: WorkflowChangeSubject;
  name: string;
  fields: WorkflowChangedField[];
}

export interface ListedWorkflowChange extends WorkflowChange {
  key: string;
}

export interface WorkflowChangeApproval {
  title: string;
  creates: boolean;
  changes: ListedWorkflowChange[];
}

const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/u;
const HEADER = /^(\w+) ([a-z]+):(?: (.*))?$/u;
const FIELD = /^ {2}(\S+):$/u;

const oneLine = (text: string) => text.replace(/\s+/gu, " ").trim();
const marked = (mark: "-" | "+", text: string | undefined) =>
  text === undefined ? [] : text.split(LINE_BREAK).map((line) => `${mark} ${line}`);

export function workflowChangesText(changes: readonly WorkflowChange[]): string {
  return changes
    .map(({ change, subject, name, fields }) =>
      [
        `${change} ${subject}: ${oneLine(name)}`.trimEnd(),
        ...fields.flatMap((field) => [
          `  ${field.name.replace(/\s+/gu, "_") || "_"}:`,
          ...marked("-", field.before),
          ...marked("+", field.after),
        ]),
      ].join("\n"),
    )
    .join("\n\n");
}

const appended = (text: string | undefined, line: string) => (text === undefined ? line : `${text}\n${line}`);

function parseWorkflowChanges(text: string): ListedWorkflowChange[] | null {
  const changes: ListedWorkflowChange[] = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const current = changes.at(-1);
    const field = current?.fields.at(-1);
    if (line.startsWith("- ") || line.startsWith("+ ")) {
      if (!field) return null;
      if (line.startsWith("- ")) {
        if (field.after !== undefined) return null;
        field.before = appended(field.before, line.slice(2));
      } else field.after = appended(field.after, line.slice(2));
      continue;
    }
    const name = FIELD.exec(line)?.[1];
    if (name) {
      if (!current) return null;
      current.fields.push({ name });
      continue;
    }
    const [, change, subject, title = ""] = HEADER.exec(line) ?? [];
    if (!isOneOf(CHANGES, change) || !isOneOf(SUBJECTS, subject)) return null;
    changes.push({ key: String(changes.length), change, subject, name: title, fields: [] });
  }
  return changes.length > 0 ? changes : null;
}

export function workflowChangeApproval(
  approval: Pick<AgentApproval, "kind" | "command" | "reason">,
): WorkflowChangeApproval | null {
  const { kind, command, reason } = approval;
  if (kind !== "permissions" || !command || !reason) return null;
  const created = sourceTextValues(reason, "status.agent.workflowCreate");
  const title = (created ?? sourceTextValues(reason, "status.agent.workflowChange"))?.title;
  if (!title) return null;
  const changes = parseWorkflowChanges(command);
  return changes ? { title, creates: created !== null, changes } : null;
}

export const WORKFLOW_CHANGES_SHOWN = 4;
export const WORKFLOW_CHANGE_LINES = 5;
const FOLDED_TEXT = 200;

const MAIN_FIELDS: ReadonlySet<string> = new Set([
  "schedule",
  "task",
  "prompt",
  "rule",
  "question",
  "text",
  "connections",
]);

const folds = (text: string | undefined) =>
  text !== undefined && (text.length > FOLDED_TEXT || text.split("\n").length > WORKFLOW_CHANGE_LINES);

export function workflowChangesFold(changes: readonly WorkflowChange[]): boolean {
  return (
    changes.length > WORKFLOW_CHANGES_SHOWN ||
    changes.some(({ fields }) => fields.some(({ before, after }) => folds(before) || folds(after)))
  );
}

export function workflowStepKind({ subject }: WorkflowChange): WorkflowNodeKind | null {
  return subject === "title" || subject === "connections" || subject === "layout" ? null : subject;
}

export function hasWorkflowSchedule({ subject, fields }: WorkflowChange): boolean {
  return subject === "trigger" && fields.some(({ name }) => name === "schedule");
}

export interface ShownWorkflowField extends WorkflowChangedField {
  named: boolean;
}

export function shownWorkflowFields({ subject, name, fields }: WorkflowChange): ShownWorkflowField[] {
  return fields
    .filter((field) => field.name !== "agentId" || field.before !== undefined || field.after !== name)
    .map((field) => ({
      ...field,
      named: subject !== "title" && !MAIN_FIELDS.has(field.name),
    }));
}

function savedSchedule(value: string): RoutineSchedule | null {
  try {
    const schedule = JSON.parse(value);
    return isRoutineSchedule(schedule) ? schedule : null;
  } catch {
    return null;
  }
}

export function workflowFieldText(
  field: WorkflowChangedField,
  value: string,
  scheduleText: (schedule: RoutineSchedule) => string | null,
): string {
  const schedule = field.name === "schedule" ? savedSchedule(value) : null;
  if (!schedule) return value;
  return (
    scheduleText(schedule) ??
    Object.entries(schedule)
      .map(([key, part]) => `${key}: ${typeof part === "object" ? JSON.stringify(part) : part}`)
      .join(", ")
  );
}
