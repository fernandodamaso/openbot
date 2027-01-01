import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  canGiveWorkflowAnswer,
  isGitHubRepositoryName,
  isRoutineSchedule,
  isWorkflowGraph,
  lastJsonObject,
  WORKFLOW_ANSWER_FIELD,
  WORKFLOW_BRANCHES,
  WORKFLOW_DISCORD_EVENTS,
  WORKFLOW_GITHUB_EVENTS,
  WORKFLOW_GROUP_FIELDS,
  WORKFLOW_MAX_COORDINATE,
  WORKFLOW_MEDIA_MODELS,
  WORKFLOW_NODE_KINDS,
  WORKFLOW_PORT_TYPES,
  WORKFLOW_PORTS,
  WORKFLOW_RUNTIME_FIELDS,
  WORKFLOW_SLACK_EVENTS,
  WORKFLOW_STEP_NAME_FIELD,
  WORKFLOW_TELEGRAM_EVENTS,
  type WorkflowAnswerProblem,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
  type WorkflowNodeKind,
  type WorkflowPoint,
  type WorkflowRunDetail,
  type WorkflowStep,
  type WorkflowStepSettings,
  workflowAnswerProblems,
  workflowAnswerProblemText,
  workflowCatalogSource,
  workflowGitHubTriggerRepositoryFields,
  workflowGraphProblemAt,
  workflowInputAnswerFields,
  workflowListField,
  workflowLiteralTemplateText,
  workflowMediaKind,
  workflowUnknownFields,
} from "@openbot/contracts/ipc";

import { isOneOf } from "@openbot/contracts/runtime-values";
import { redactSecretsKeepingUnscanned } from "@openbot/logging";
import { RoutineInputError } from "@openbot/team-client/routine-schedule";
import { workflowChangesText } from "@openbot/team-client/workflow-change-approval";
import { Effect } from "effect";
import { z } from "zod";
import { savesReadMask } from "../agent/agent-profile-text";
import { type QueuedWait, queuedStepNote } from "../agent/delivery-content";
import { isNearId, isNearUuid } from "../agent/near-id";
import { openBotToolFailure, openBotToolResult } from "../agent/openbot-tool-result";
import { ToolOperationFailed, toolStep } from "../agent/tool-operation";
import { capHeadTailText } from "../model-text-limit";
import { githubTriggerRepositories } from "./github-matching";
import {
  memberCanUseWorkflow,
  memberSeesWorkflow,
  type WorkflowMemberAccess,
  workflowChangeNeedsAdmin,
} from "./workflow-access";
import { hasTypedAnswerSource, WORKFLOW_ANSWER_TOOL } from "./workflow-answers";
import { distinctName, type WorkflowIdName, workflowChangeList } from "./workflow-change-list";
import {
  changedEmailNodes,
  changesEmailSend,
  emailFieldProblem,
  emailMailboxProblem,
  type WorkflowEmailAccess,
} from "./workflow-email-checks";
import type { WorkflowGitHubAccess } from "./workflow-github-api";
import { nodeTimezone, runtimeFields, stepNameOf } from "./workflow-graph";
import type { WorkflowRunStarter } from "./workflow-run-starter";
import { isOpenRun, retriedStepIds } from "./workflow-run-store";
import { WorkflowStoreError } from "./workflow-store";
import type { WorkflowFailed, WorkflowsHandle } from "./workflows";

export type WorkflowTools = Pick<
  WorkflowsHandle,
  | "list"
  | "listWithGraphs"
  | "get"
  | "create"
  | "rename"
  | "remove"
  | "saveGraph"
  | "startRun"
  | "requestRuns"
  | "agentRunWorks"
  | "runStep"
  | "runs"
  | "run"
  | "stepSettings"
  | "runGraph"
  | "stepRanAs"
  | "stepWait"
  | "giveAnswer"
  | "githubAccess"
>;

const identifier = z.string().min(1).max(INPUT_LIMITS.identifier);
const point = z.object({ x: z.number(), y: z.number() }).strict();
const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const schedule = z.object({ kind: z.string() }).catchall(z.unknown());
const AGENT_NODE_KINDS = WORKFLOW_NODE_KINDS.filter((kind) => kind !== "asset");
const MEDIA_KINDS = ["image", "video"] as const;

const OPS = ["add", "update", "move", "remove", "connect", "disconnect"] as const;
const opSchema = z
  .object({
    op: z.enum(OPS),
    ref: z.string().optional().describe("add: name for later ops"),
    node: z.string().optional().describe("id or ref"),
    kind: z.enum(AGENT_NODE_KINDS).optional(),
    fields: z.object({}).catchall(fieldValue).optional().describe("merged; null removes"),
    schedule: schedule.optional(),
    at: point.optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    branch: z.enum(WORKFLOW_BRANCHES).optional(),
    type: z.enum(WORKFLOW_PORT_TYPES).optional(),
  })
  .strict();
export type WorkflowOp = z.infer<typeof opSchema>;

const listSchema = z.object({}).strict();
const readSchema = z
  .object({
    workflowId: identifier,
    layout: z.boolean().optional(),
    nodeId: identifier.optional(),
    field: z.string().min(1).max(64).optional(),
  })
  .strict();
const editSchema = z
  .object({
    workflowId: identifier.optional(),
    title: z.string().trim().min(1).max(INPUT_LIMITS.workflowTitle).optional(),
    ops: z.array(opSchema).max(INPUT_LIMITS.workflowNodes).optional(),
    tidy: z.boolean().optional(),
  })
  .strict();
const deleteSchema = z.object({ workflowId: identifier }).strict();
const runSchema = z
  .object({
    workflowId: identifier,
    fromNodeId: identifier.optional(),
    only: z.boolean().optional(),
    input: z.string().trim().min(1).max(INPUT_LIMITS.workflowStepInput).optional(),
  })
  .strict();
const runsSchema = z
  .object({ workflowId: identifier, runId: identifier.optional(), limit: z.number().int().min(1).max(5).optional() })
  .strict();

export const WORKFLOW_TOOL_DEFINITIONS = [
  {
    name: "list_workflows",
    description: "List workflows: id, title, steps, last run.",
    shape: listSchema.shape,
  },
  {
    name: "read_workflow",
    description:
      "Read a workflow: nodes with run fields (e.g. github repositories), edges, manual/schedule/webhook triggers. layout adds positions, sizes; nodeId (and optional field) reads full fields.",
    shape: readSchema.shape,
  },
  {
    name: "edit_workflow",
    description:
      "Create a workflow, a canvas of steps (no workflowId, title required), or change one: rename, and apply ops in order to nodes and edges. A trigger is optional: without one, run_workflow runs all steps. One agent's scheduled task is a routine.",
    shape: editSchema.shape,
  },
  {
    name: "delete_workflow",
    description: "Delete a workflow, its runs and versions. Stops its open steps.",
    shape: deleteSchema.shape,
  },
  {
    name: "run_workflow",
    description:
      "Run a workflow, from one node with the newest answers before it, or only that node. Triggers output input.",
    shape: runSchema.shape,
  },
  {
    name: "read_workflow_runs",
    description:
      "Read the newest runs of a workflow, or one run, with the kind, label, status and output of each step.",
    shape: runsSchema.shape,
  },
] as const;

const answerToolSchema = z
  .object({
    answer: z
      .union([z.object({}).catchall(z.unknown()), z.string().max(INPUT_LIMITS.workflowStepInput)])
      .describe("the answer fields of the step as one JSON object"),
  })
  .strict();

export const WORKFLOW_ANSWER_TOOL_DEFINITION = {
  name: WORKFLOW_ANSWER_TOOL,
  description:
    "Only in a workflow step that asks for answer fields: give them as one JSON object. OpenBot checks them at once and tells you what to correct; then call it again. The last answer that fits is the result of the step.",
  shape: answerToolSchema.shape,
} as const;

export const handleWorkflowAnswerTool = Effect.fn("WorkflowTools.answer")(function* (
  args: unknown,
  workflows: Pick<WorkflowTools, "giveAnswer"> | null,
  deliveryIds: readonly string[],
) {
  const input = yield* toolStep(() => answerToolSchema.parse(args ?? {}));
  if (!workflows) return yield* new ToolOperationFailed({ cause: new Error("Workflows are unavailable.") });
  const value = typeof input.answer === "string" ? (lastJsonObject(input.answer) ?? input.answer) : input.answer;
  const result = yield* workflows
    .giveAnswer(deliveryIds, value)
    .pipe(Effect.mapError((failure) => new ToolOperationFailed({ cause: failure.cause })));
  switch (result.kind) {
    case "saved":
      return openBotToolResult({
        status: "saved",
        note: "OpenBot keeps this answer as the result of the step. Finish your turn.",
      });
    case "problems":
      return openBotToolFailure(result.text);
    case "free":
      return openBotToolFailure("This workflow step asks for no answer fields. Give your answer as text.");
    case "several":
      return openBotToolFailure(
        "This turn has more than one workflow step. End your reply with one JSON object with the answer fields.",
      );
    case "none":
      return openBotToolFailure(
        "Use this tool only in a workflow step that asks for answer fields. Give your answer as usual.",
      );
  }
});

export const WORKFLOW_TOOL_NAMES: ReadonlySet<string> = new Set(WORKFLOW_TOOL_DEFINITIONS.map((tool) => tool.name));

export const WORKFLOW_CHANGE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "edit_workflow",
  "delete_workflow",
  "run_workflow",
]);

const LABEL_FIELD: Partial<Record<WorkflowNodeKind, string>> = {
  trigger: "trigger",
  agent: "agentId",
  llm: "prompt",
  condition: "rule",
  approval: "question",
  output: "target",
  prompt: "text",
  image: "prompt",
};
const LABEL_CHARS = 40;
const STEP_MODEL_FIELDS = ["provider", "model", "effort"] as const;

const CARD_SIZE: Record<WorkflowNodeKind, { width: number; height: number }> = {
  trigger: { width: 320, height: 210 },
  agent: { width: 350, height: 230 },
  llm: { width: 350, height: 230 },
  condition: { width: 300, height: 200 },
  approval: { width: 300, height: 180 },
  output: { width: 320, height: 170 },
  prompt: { width: 296, height: 151 },
  image: { width: 300, height: 300 },
  asset: { width: 240, height: 240 },
  note: { width: 240, height: 240 },
  shape: { width: 208, height: 128 },
  text: { width: 240, height: 48 },
};
const COLUMN_GAP = 120;
const ROW_GAP = 64;
const ANNOTATION_KINDS: ReadonlySet<WorkflowNodeKind> = new Set(["text", "note", "shape"]);
const GROUP_FIELDS: ReadonlySet<string> = new Set(Object.values(WORKFLOW_GROUP_FIELDS));
const CANVAS_FIELDS: Partial<Record<WorkflowNodeKind, readonly string[]>> = {
  image: ["batch"],
  asset: ["file"],
  trigger: ["repository"],
};
const OUTPUT_CHARS = 600;
const READ_WORKFLOW_MAX_BYTES = 32_000;
const READ_WORKFLOW_MIN_FIELD_CHARS = 160;
const READ_TRUNCATION_NOTICE = /\.\.\.\[truncated \d+ chars\]\.\.\./u;

class WorkflowEditRefused extends Error {}

function refuse(message: string): never {
  throw new WorkflowEditRefused(message);
}

function savesReadArtifact(saved: unknown, next: unknown): boolean {
  if (typeof next !== "string") return false;
  const prior = typeof saved === "string" ? saved : "";
  if (READ_TRUNCATION_NOTICE.test(next) && !READ_TRUNCATION_NOTICE.test(prior)) return true;
  return savesReadMask(prior, next, redactSecretsKeepingUnscanned);
}

function checkEditedFields(existing: WorkflowNode["fields"], patch: WorkflowOp["fields"], op: number): void {
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (savesReadArtifact(existing[key], value)) {
      refuse(
        `Op ${op}: ${key} contains a read mask or truncation notice that would overwrite existing text. Call read_workflow with nodeId and field to read the full value first, and leave unchanged secrets untouched.`,
      );
    }
  }
}

function readFields(node: WorkflowNode) {
  const name = stepNameOf(node);
  const fields = name ? { ...runtimeFields(node), [WORKFLOW_STEP_NAME_FIELD]: name } : runtimeFields(node);
  const redacted: WorkflowNode["fields"] = {};
  for (const [key, value] of Object.entries(fields)) {
    redacted[key] = typeof value === "string" ? redactSecretsKeepingUnscanned(value) : value;
  }
  if (node.kind !== "trigger" || node.fields.trigger !== "github") return redacted;
  const repositories = githubTriggerRepositories(node).join("\n");
  delete redacted.repositories;
  return repositories ? { ...redacted, repositories: redactSecretsKeepingUnscanned(repositories) } : redacted;
}

function compactGraph(graph: WorkflowGraph, layout: boolean) {
  return {
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      fields: readFields(node),
      ...(node.schedule ? { schedule: node.schedule } : {}),
      ...(node.locked ? { locked: true } : {}),
      ...(layout ? { at: node.at, size: cardSize(node) } : {}),
    })),
    edges: graph.edges.map((edge) => ({
      from: edge.from,
      to: edge.to,
      ...(edge.type === "text" ? {} : { type: edge.type }),
      ...(edge.branch ? { branch: edge.branch } : {}),
    })),
  };
}

function boundedReadWorkflowPayload(
  base: {
    title: string;
    revision: number;
    paused?: true;
    editing?: string;
    triggers: readonly { nodeId: string; type: string; nextDueAt?: string; webhookUrl?: string }[];
  },
  graph: ReturnType<typeof compactGraph>,
) {
  const full = { ...base, ...graph };
  if (Buffer.byteLength(JSON.stringify(full)) <= READ_WORKFLOW_MAX_BYTES) return full;
  const capNodes = (limit: number) => {
    let truncatedFields = 0;
    const nodes = graph.nodes.map((node) => {
      const fields: WorkflowNode["fields"] = {};
      for (const [key, value] of Object.entries(node.fields)) {
        if (typeof value === "string" && value.length > limit) {
          fields[key] = capHeadTailText(value, limit);
          truncatedFields += 1;
        } else {
          fields[key] = value;
        }
      }
      return { ...node, fields };
    });
    return {
      payload: {
        ...base,
        nodes,
        edges: graph.edges,
        truncated: true,
        truncatedFields,
        note: "Long workflow field values were truncated to fit the size limit. Call read_workflow with nodeId (and field if needed) to read full text before editing.",
      },
      nodes,
      truncatedFields,
    };
  };
  let low = READ_WORKFLOW_MIN_FIELD_CHARS;
  let high = Math.max(
    low,
    ...graph.nodes.flatMap((node) =>
      Object.values(node.fields).map((value) => (typeof value === "string" ? value.length : 0)),
    ),
  );
  let best = capNodes(low);
  if (Buffer.byteLength(JSON.stringify(best.payload)) <= READ_WORKFLOW_MAX_BYTES) {
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = capNodes(mid);
      if (Buffer.byteLength(JSON.stringify(candidate.payload)) <= READ_WORKFLOW_MAX_BYTES) {
        best = candidate;
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    return best.payload;
  }
  const keptNodes: typeof best.nodes = [];
  const note = "Workflow response truncated to fit the size limit.";
  const skeletonBytes = Buffer.byteLength(
    JSON.stringify({
      ...base,
      nodes: [],
      edges: [],
      truncated: true,
      omittedNodes: best.nodes.length,
      note,
    }),
  );
  let used = skeletonBytes;
  for (const node of best.nodes) {
    const nodeBytes = Buffer.byteLength(JSON.stringify(node)) + (keptNodes.length === 0 ? 0 : 1);
    if (used + nodeBytes > READ_WORKFLOW_MAX_BYTES) break;
    keptNodes.push(node);
    used += nodeBytes;
  }
  const keptIds = new Set(keptNodes.map((node) => node.id));
  const keptEdges: typeof graph.edges = [];
  for (const edge of graph.edges) {
    if (!keptIds.has(edge.from) || !keptIds.has(edge.to)) continue;
    const edgeBytes = Buffer.byteLength(JSON.stringify(edge)) + (keptEdges.length === 0 ? 0 : 1);
    if (used + edgeBytes > READ_WORKFLOW_MAX_BYTES) break;
    keptEdges.push(edge);
    used += edgeBytes;
  }
  return {
    ...base,
    nodes: keptNodes,
    edges: keptEdges,
    truncated: true,
    omittedNodes: best.nodes.length - keptNodes.length,
    note,
  };
}

const clampCoordinate = (value: number) => Math.max(-WORKFLOW_MAX_COORDINATE, Math.min(WORKFLOW_MAX_COORDINATE, value));

function cardSize(node: WorkflowNode): { width: number; height: number } {
  const usual = CARD_SIZE[node.kind];
  return { width: node.size?.width ?? usual.width, height: node.size?.height ?? usual.height };
}

function crowds(node: WorkflowNode, at: WorkflowPoint, other: WorkflowNode): boolean {
  const size = cardSize(node);
  const near = cardSize(other);
  return (
    at.x < other.at.x + near.width + COLUMN_GAP &&
    other.at.x < at.x + size.width + COLUMN_GAP &&
    at.y < other.at.y + near.height + ROW_GAP &&
    other.at.y < at.y + size.height + ROW_GAP
  );
}

function freePlace(node: WorkflowNode, at: WorkflowPoint, others: readonly WorkflowNode[]): WorkflowPoint {
  let y = at.y;
  for (let block = others.find((other) => crowds(node, { x: at.x, y }, other)); block; ) {
    y = block.at.y + cardSize(block).height + ROW_GAP;
    block = others.find((other) => crowds(node, { x: at.x, y }, other));
  }
  return { x: clampCoordinate(at.x), y: clampCoordinate(y) };
}

function placeNode(
  nodes: readonly WorkflowNode[],
  node: WorkflowNode,
  upstream: WorkflowNode | undefined,
  branch: WorkflowEdge["branch"] | undefined,
): WorkflowPoint {
  const others = nodes.filter((other) => other.id !== node.id);
  if (upstream) {
    const x = upstream.at.x + cardSize(upstream).width + COLUMN_GAP;
    const y = upstream.at.y + (branch === "no" ? cardSize(node).height + ROW_GAP : 0);
    return freePlace(node, { x, y }, others);
  }
  if (others.length === 0) return { x: 0, y: 0 };
  const x = Math.min(...others.map((other) => other.at.x));
  const y = Math.max(...others.map((other) => other.at.y + cardSize(other).height)) + ROW_GAP;
  return freePlace(node, { x, y }, others);
}

function layoutNodes(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  moving: ReadonlySet<string>,
): WorkflowNode[] {
  const flow = nodes.filter((node) => moving.has(node.id));
  if (flow.length === 0) return [...nodes];
  const inner = edges.filter((edge) => moving.has(edge.from) && moving.has(edge.to) && edge.from !== edge.to);
  const inputs = (id: string) => inner.filter((edge) => edge.to === id);
  const layer = new Map<string, number>();
  while (layer.size < flow.length) {
    const open = flow.filter((node) => !layer.has(node.id));
    const ready = open.filter((node) => inputs(node.id).every((edge) => layer.has(edge.from)));
    for (const node of ready.length > 0 ? ready : open.slice(0, 1))
      layer.set(node.id, Math.max(-1, ...inputs(node.id).map((edge) => layer.get(edge.from) ?? -1)) + 1);
  }
  for (const node of flow) {
    if (node.kind === "trigger" || inputs(node.id).length > 0) continue;
    const next = inner.filter((edge) => edge.from === node.id).map((edge) => layer.get(edge.to) ?? 0);
    if (next.length > 0) layer.set(node.id, Math.max(0, Math.min(...next) - 1));
  }

  const columns = Math.max(...layer.values()) + 1;
  const left = Math.min(...flow.map((node) => node.at.x));
  const top = Math.min(...flow.map((node) => node.at.y));
  const xs: number[] = [];
  for (let column = 0, x = left; column < columns; column += 1) {
    xs.push(x);
    const widths = flow.filter((node) => layer.get(node.id) === column).map((node) => cardSize(node).width);
    x += Math.max(0, ...widths) + COLUMN_GAP;
  }

  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const kept = nodes.filter((node) => !moving.has(node.id));
  const done = new Map<string, WorkflowNode>();
  for (let column = 0; column < columns; column += 1) {
    const ranked = flow
      .filter((node) => layer.get(node.id) === column)
      .map((node) => {
        const placed = inputs(node.id).flatMap((edge) => {
          const from = done.get(edge.from);
          return from ? [{ y: from.at.y, branch: edge.branch === "no" ? 1 : 0 }] : [];
        });
        const first = placed.sort((a, b) => a.y - b.y || a.branch - b.branch)[0];
        return { node, y: first?.y ?? top, branch: first?.branch ?? 0 };
      })
      .sort((a, b) => a.y - b.y || a.branch - b.branch || (order.get(a.node.id) ?? 0) - (order.get(b.node.id) ?? 0));
    let below = Number.NEGATIVE_INFINITY;
    for (const { node, y } of ranked) {
      const at = freePlace(node, { x: xs[column] ?? left, y: Math.max(y, below) }, [...kept, ...done.values()]);
      done.set(node.id, { ...node, at });
      below = at.y + cardSize(node).height + ROW_GAP;
    }
  }
  return nodes.map((node) => done.get(node.id) ?? node);
}

function mergeFields(fields: WorkflowNode["fields"], patch: WorkflowOp["fields"]): WorkflowNode["fields"] {
  const next = { ...fields };
  for (const [name, value] of Object.entries(patch ?? {})) {
    if (value === null || value === undefined) delete next[name];
    else next[name] = value;
  }
  return next;
}

function withRepositoryList(
  kind: WorkflowNodeKind,
  fields: WorkflowNode["fields"],
  patch: WorkflowOp["fields"],
  op: number,
): WorkflowNode["fields"] {
  const value = patch?.repositories;
  if (kind !== "trigger" || value === undefined) return fields;
  const repositories = workflowListField(value);
  const wrong = repositories.find((name) => !isGitHubRepositoryName(name));
  if (wrong !== undefined) refuse(`Op ${op}: "${wrong}" is not a repository name (owner/name).`);
  return { ...fields, ...workflowGitHubTriggerRepositoryFields(repositories) };
}

const TRIGGER_EVENTS = new Map<string, readonly string[]>([
  ["github", WORKFLOW_GITHUB_EVENTS],
  ["discord", WORKFLOW_DISCORD_EVENTS],
  ["telegram", WORKFLOW_TELEGRAM_EVENTS],
  ["slack", WORKFLOW_SLACK_EVENTS],
]);

function changesTriggerEvent(patch: WorkflowOp["fields"]): boolean {
  return patch?.trigger !== undefined || patch?.event !== undefined;
}

function checkTriggerEvent(node: WorkflowNode, op: number): void {
  const { trigger, event } = node.fields;
  const events = node.kind === "trigger" && typeof trigger === "string" ? TRIGGER_EVENTS.get(trigger) : undefined;
  if (!events || isOneOf(events, event)) return;
  const given = event === undefined ? "has no event" : `has event "${String(event)}", which is unknown`;
  refuse(`Op ${op}: the ${trigger} trigger ${given}. Set event to one of: ${events.join(", ")}.`);
}

function checkKnownValues(node: WorkflowNode, op: number, names: ReadonlySet<string>): void {
  const unknown = workflowUnknownFields(node.kind, node.fields).find((field) => names.has(field.name));
  if (!unknown) return;
  refuse(
    `Op ${op}: ${unknown.name} "${String(node.fields[unknown.name])}" is unknown. Set ${unknown.name} to one of: ${unknown.values.join(", ")}.`,
  );
}

function fieldNameProblem(kind: WorkflowNodeKind, patch: WorkflowOp["fields"], op: number): string | null {
  if (ANNOTATION_KINDS.has(kind)) return null;
  const known = [...WORKFLOW_RUNTIME_FIELDS[kind], ...(CANVAS_FIELDS[kind] ?? []), WORKFLOW_STEP_NAME_FIELD];
  const unknown = Object.entries(patch ?? {})
    .filter(([name, value]) => value !== null && value !== "" && !known.includes(name) && !GROUP_FIELDS.has(name))
    .map(([name]) => name);
  if (unknown.length === 0) return null;
  return `Op ${op}: ${unknown.join(", ")} ${unknown.length === 1 ? "is not a field" : "are not fields"} of ${kind} steps. Use: ${known.join(", ")}.`;
}

function checkAgentStepModel(kind: WorkflowNodeKind, patch: WorkflowOp["fields"], op: number): void {
  if (kind !== "agent") return;
  const given = STEP_MODEL_FIELDS.filter((name) => {
    const value = patch?.[name];
    return value !== undefined && value !== null && value !== "";
  });
  if (given.length > 0)
    refuse(
      `Op ${op}: an agent step runs on its agent's model, so it has no ${given.join(", ")}. For another model, add an llm step.`,
    );
}

function checkedSchedule(value: WorkflowOp["schedule"]) {
  if (value === undefined) return undefined;
  if (!isRoutineSchedule(value)) refuse("The schedule is not a valid routine schedule.");
  return value;
}

function withSchedule(
  node: WorkflowNode,
  scheduled: ReturnType<typeof checkedSchedule>,
  scheduleTimezone: string | undefined,
): WorkflowNode {
  if (node.kind !== "trigger") return node;
  const triggerFields =
    scheduled && node.fields.trigger === "manual" ? { ...node.fields, trigger: "schedule" } : node.fields;
  const schedule =
    scheduled ?? node.schedule ?? (triggerFields.trigger === "schedule" ? { kind: "daily", time: "09:00" } : undefined);
  const scheduleChanged = schedule !== undefined && (scheduled !== undefined || node.schedule === undefined);
  const fields =
    scheduleChanged && scheduleTimezone && !nodeTimezone({ ...node, fields: triggerFields })
      ? { ...triggerFields, timezone: scheduleTimezone }
      : triggerFields;
  return { ...node, fields, ...(schedule ? { schedule } : {}) };
}

function newNodeFields(kind: WorkflowNodeKind): WorkflowNode["fields"] {
  if (kind === "trigger") return { trigger: "manual" };
  if (kind === "output") return { target: "notify" };
  return {};
}

function checkMedia(node: WorkflowNode, op: number): void {
  if (node.kind !== "image") return;
  const { media, model } = node.fields;
  if (media !== undefined && !isOneOf(MEDIA_KINDS, media))
    refuse(`Op ${op}: media "${String(media)}" is unknown. Set media to one of: ${MEDIA_KINDS.join(", ")}.`);
  if (model === undefined || model === "") return;
  if (typeof model === "string" && workflowCatalogSource(model)) return;
  const kind = workflowMediaKind(node.fields);
  const known = WORKFLOW_MEDIA_MODELS.filter((item) => item.kinds.includes(kind)).map((item) => item.id);
  if (typeof model === "string" && known.includes(model)) return;
  refuse(
    `Op ${op}: model "${String(model)}" cannot make ${kind}. Leave out model, or set one of: ${known.join(", ")}.`,
  );
}

function edgeId(from: string, to: string, type: string, branch: string | undefined): string {
  return `${from}${branch ? `.${branch}` : ""}>${to}:${type}`;
}

interface AppliedOps {
  graph: WorkflowGraph;
  ids: Record<string, string>;
  edgeOps: ReadonlyMap<string, number>;
  badFieldNames: string | null;
}

function applyWorkflowOps(
  graph: WorkflowGraph,
  ops: readonly WorkflowOp[],
  agentIds: ReadonlySet<string>,
  tidy: boolean,
  scheduleTimezone: string | undefined,
): AppliedOps {
  let badFieldNames: string | null = null;
  let nodes = graph.nodes.map((node) => ({ ...node }));
  let edges = [...graph.edges];
  const ids: Record<string, string> = {};
  const edgeOps = new Map<string, number>();
  const addEdge = (edge: WorkflowEdge, op: number) => {
    edges.push(edge);
    edgeOps.set(edge.id, op);
  };
  const resolve = (ref: string | undefined, op: number) => {
    if (ref === undefined) refuse(`Op ${op}: name the node.`);
    const id = ids[ref] ?? ref;
    const node = nodes.find((item) => item.id === id);
    if (!node) refuse(`Op ${op}: no node ${ref}.`);
    return node;
  };
  const checkAgent = (fields: WorkflowNode["fields"], op: number) => {
    const agentId = fields.agentId;
    if (typeof agentId === "string" && agentId.length > 0 && !agentIds.has(agentId))
      refuse(`Op ${op}: unknown agent ${agentId}.`);
  };
  const replace = (next: WorkflowNode) => {
    nodes = nodes.map((node) => (node.id === next.id ? next : node));
  };
  const placed: { id: string; withFrom: boolean }[] = [];
  const pinned = new Set<string>();
  const eventChanges = new Map<string, number>();
  const valueChanges = new Map<string, { op: number; names: ReadonlySet<string> }>();
  const noteValues = (id: string, op: number, patch: WorkflowOp["fields"]) => {
    if (!patch) return;
    const before = valueChanges.get(id)?.names ?? [];
    valueChanges.set(id, { op, names: new Set([...before, ...Object.keys(patch)]) });
  };

  ops.forEach((op, index) => {
    const n = index + 1;
    switch (op.op) {
      case "add": {
        if (!op.kind) refuse(`Op ${n}: add needs kind.`);
        if (op.ref !== undefined && ids[op.ref] !== undefined) refuse(`Op ${n}: ref ${op.ref} is already used.`);
        checkAgentStepModel(op.kind, op.fields, n);
        badFieldNames ??= fieldNameProblem(op.kind, op.fields, n);
        const id = `${op.kind}-${crypto.randomUUID()}`;
        const fields = withRepositoryList(op.kind, mergeFields(newNodeFields(op.kind), op.fields), op.fields, n);
        checkAgent(fields, n);
        const scheduled = checkedSchedule(op.schedule);
        if (scheduled && op.kind !== "trigger") refuse(`Op ${n}: only a trigger has a schedule.`);
        const node = withSchedule({ id, kind: op.kind, at: { x: 0, y: 0 }, fields }, scheduled, scheduleTimezone);
        checkMedia(node, n);
        if (changesTriggerEvent(op.fields)) eventChanges.set(id, n);
        noteValues(id, n, op.fields);
        const upstream = op.from === undefined ? undefined : resolve(op.from, n);
        node.at = op.at
          ? { x: clampCoordinate(op.at.x), y: clampCoordinate(op.at.y) }
          : placeNode(nodes, node, upstream, op.branch);
        nodes.push(node);
        if (op.at) pinned.add(id);
        else placed.push({ id, withFrom: upstream !== undefined });
        if (op.ref !== undefined) ids[op.ref] = id;
        if (upstream) addEdge(newEdge(upstream, node, op.type, op.branch, n), n);
        return;
      }
      case "update": {
        const node = resolve(op.node, n);
        checkEditedFields(node.fields, op.fields, n);
        checkAgentStepModel(node.kind, op.fields, n);
        badFieldNames ??= fieldNameProblem(node.kind, op.fields, n);
        const fields = withRepositoryList(node.kind, mergeFields(node.fields, op.fields), op.fields, n);
        checkAgent(fields, n);
        const scheduled = checkedSchedule(op.schedule);
        if (scheduled && node.kind !== "trigger") refuse(`Op ${n}: only a trigger has a schedule.`);
        const next = withSchedule({ ...node, fields }, scheduled, scheduleTimezone);
        if (op.fields && ("media" in op.fields || "model" in op.fields)) checkMedia(next, n);
        replace(next);
        if (changesTriggerEvent(op.fields)) eventChanges.set(node.id, n);
        noteValues(node.id, n, op.fields);
        return;
      }
      case "move": {
        const node = resolve(op.node, n);
        if (node.locked) refuse(`Op ${n}: node ${node.id} is locked.`);
        if (!op.at) refuse(`Op ${n}: move needs at.`);
        replace({ ...node, at: { x: clampCoordinate(op.at.x), y: clampCoordinate(op.at.y) } });
        pinned.add(node.id);
        return;
      }
      case "remove": {
        const node = resolve(op.node, n);
        if (node.locked) refuse(`Op ${n}: node ${node.id} is locked.`);
        nodes = nodes.filter((item) => item.id !== node.id);
        edges = edges.filter((edge) => edge.from !== node.id && edge.to !== node.id);
        return;
      }
      case "connect": {
        const from = resolve(op.from, n);
        const to = resolve(op.to, n);
        const edge = newEdge(from, to, op.type, op.branch, n);
        if (!edges.some((item) => item.id === edge.id)) addEdge(edge, n);
        return;
      }
      case "disconnect": {
        const before = edges.length;
        const from = resolve(op.from, n).id;
        const to = resolve(op.to, n).id;
        edges = edges.filter((edge) => edge.from !== from || edge.to !== to);
        if (edges.length === before) refuse(`Op ${n}: no edge from ${op.from} to ${op.to}.`);
        return;
      }
    }
  });
  for (const node of nodes) {
    const op = eventChanges.get(node.id);
    if (op !== undefined) checkTriggerEvent(node, op);
    const changed = valueChanges.get(node.id);
    if (changed !== undefined) {
      checkKnownValues(node, changed.op, changed.names);
      const problem = emailFieldProblem(node, changed.names);
      if (problem) refuse(`Op ${changed.op}: ${problem}`);
    }
  }
  const empty = graph.nodes.every((node) => ANNOTATION_KINDS.has(node.kind));
  if (tidy || empty) {
    const fixed = (node: WorkflowNode) =>
      ANNOTATION_KINDS.has(node.kind) || node.locked === true || pinned.has(node.id);
    const moving = new Set(
      nodes
        .filter((node) => !fixed(node) && (tidy || placed.some((item) => item.id === node.id)))
        .map((node) => node.id),
    );
    nodes = layoutNodes(nodes, edges, moving);
  } else nodes = arrangeInserted(nodes, edges, placed, pinned);
  return { graph: { ...graph, nodes, edges }, ids, edgeOps, badFieldNames };
}

function arrangeInserted(
  start: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
  placed: readonly { id: string; withFrom: boolean }[],
  pinned: ReadonlySet<string>,
): WorkflowNode[] {
  let nodes = [...start];
  const added = new Set(placed.map((item) => item.id));
  const byId = (id: string) => nodes.find((node) => node.id === id);
  for (const { id, withFrom } of placed) {
    const node = byId(id);
    const source = edges.find((edge) => edge.to === id);
    const upstream = source ? byId(source.from) : undefined;
    if (!node || !upstream) continue;
    const later = edges.filter((edge) => edge.from === id && !added.has(edge.to)).map((edge) => edge.to);
    if (withFrom && later.length === 0) continue;
    const column = upstream.at.x + cardSize(upstream).width + COLUMN_GAP;
    const nearest = Math.min(...later.map((target) => byId(target)?.at.x ?? Number.POSITIVE_INFINITY));
    const shift = column + cardSize(node).width + COLUMN_GAP - nearest;
    if (shift > 0) {
      const moving = new Set<string>();
      const queue = [...later];
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        if (next === id || moving.has(next)) continue;
        moving.add(next);
        queue.push(...edges.filter((edge) => edge.from === next).map((edge) => edge.to));
      }
      nodes = nodes.map((item) =>
        moving.has(item.id) && !item.locked && !pinned.has(item.id)
          ? { ...item, at: { x: clampCoordinate(item.at.x + shift), y: item.at.y } }
          : item,
      );
    }
    const at = placeNode(nodes, node, upstream, source?.branch);
    nodes = nodes.map((item) => (item.id === id ? { ...item, at } : item));
  }
  return nodes;
}

function newEdge(
  from: WorkflowNode,
  to: WorkflowNode,
  type: WorkflowEdge["type"] | undefined,
  branch: WorkflowEdge["branch"] | undefined,
  op: number,
): WorkflowEdge {
  if (from.id === to.id) refuse(`Op ${op}: a node cannot connect to itself.`);
  const port =
    type ?? WORKFLOW_PORTS[from.kind].out.find((candidate) => WORKFLOW_PORTS[to.kind].in.includes(candidate));
  if (!port) refuse(`Op ${op}: ${from.kind} cannot connect to ${to.kind}.`);
  return {
    id: edgeId(from.id, to.id, port, branch),
    from: from.id,
    to: to.id,
    type: port,
    ...(branch ? { branch } : {}),
  };
}

const PROBLEM_TEXT: Record<string, string> = {
  annotation: "text, note and shape nodes cannot connect",
  port: "the nodes have no matching port of this type",
  "condition-branch": "an edge from a condition needs branch yes or no",
  branch: "only an edge from a condition has a branch",
  duplicate: "the edge is there twice",
};

function nodeRef(ids: Record<string, string>, nodeId: string): string {
  return Object.entries(ids).find(([, id]) => id === nodeId)?.[0] ?? nodeId;
}

function limitProblem({ nodes, edges }: WorkflowGraph, ids: Record<string, string>): string | null {
  const { workflowNodes, workflowEdges, workflowNodeFields, workflowNodeText } = INPUT_LIMITS;
  if (nodes.length > workflowNodes)
    return `A workflow holds at most ${workflowNodes} nodes, and this edit makes ${nodes.length}. Notes, texts and shapes count.`;
  if (edges.length > workflowEdges)
    return `A workflow holds at most ${workflowEdges} edges, and this edit makes ${edges.length}.`;
  for (const node of nodes) {
    const fields = Object.entries(node.fields);
    if (fields.length > workflowNodeFields)
      return `Node ${nodeRef(ids, node.id)}: a node holds at most ${workflowNodeFields} fields, and this edit makes ${fields.length}.`;
    for (const [name, value] of fields)
      if (typeof value === "string" && value.length > workflowNodeText)
        return `Node ${nodeRef(ids, node.id)}: ${name} holds at most ${workflowNodeText} characters, and this edit gives ${value.length}.`;
  }
  return null;
}

function graphProblem({ graph, ids, edgeOps, badFieldNames }: AppliedOps): string | null {
  const overLimit = limitProblem(graph, ids);
  if (overLimit) return overLimit;
  if (!isWorkflowGraph(graph)) return "The workflow has an invalid node or field.";
  if (badFieldNames) return badFieldNames;
  const found = workflowGraphProblemAt(graph);
  if (!found) return null;
  const { id, from, to } = found.edge;
  const op = edgeOps.get(id);
  const edge = `${op === undefined ? "Edge" : `Op ${op}: edge`} ${nodeRef(ids, from)} -> ${nodeRef(ids, to)}`;
  return `${edge}: ${PROBLEM_TEXT[found.problem] ?? found.problem}.`;
}

const MANUAL_INPUT_HINT =
  'A manual run gives its input as plain text. To test it, use a condition with a rule, like "The input is empty", or use a webhook trigger for typed fields.';

const triggerTypeOf = (node: WorkflowNode) =>
  typeof node.fields.trigger === "string" ? node.fields.trigger : "manual";

const answerSpecOf = (node: WorkflowNode) => {
  const spec = node.fields[WORKFLOW_ANSWER_FIELD];
  return typeof spec === "string" ? spec.trim() : "";
};

function newUnusedTriggerAnswer(before: WorkflowGraph, graph: WorkflowGraph): WorkflowNode | undefined {
  const earlier = new Map(before.nodes.map((node) => [node.id, node]));
  return graph.nodes.find((node) => {
    if (node.kind !== "trigger" || canGiveWorkflowAnswer(node) || !answerSpecOf(node)) return false;
    const previous = earlier.get(node.id);
    return !previous || canGiveWorkflowAnswer(previous) || answerSpecOf(previous) !== answerSpecOf(node);
  });
}

function unusedTriggerAnswerText(node: WorkflowNode): string {
  const type = triggerTypeOf(node);
  const text = `a ${type} trigger has no answer fields. Only agent, llm and webhook trigger steps take an answer.`;
  return type === "manual" ? `${text} ${MANUAL_INPUT_HINT}` : text;
}

function stepsBefore(graph: WorkflowGraph, nodeId: string): WorkflowNode[] {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const seen = new Set([nodeId]);
  const queue = [nodeId];
  const before: WorkflowNode[] = [];
  for (const id of queue)
    for (const edge of graph.edges) {
      if (edge.to !== id || edge.type !== "text" || seen.has(edge.from)) continue;
      seen.add(edge.from);
      const node = nodes.get(edge.from);
      if (!node) continue;
      before.push(node);
      if (node.kind === "condition" || node.kind === "approval") queue.push(node.id);
    }
  return before;
}

const hasManualTrigger = (steps: readonly WorkflowNode[]) =>
  steps.some((node) => node.kind === "trigger" && triggerTypeOf(node) === "manual");

const RUN_INPUT_TEXT: Partial<Record<WorkflowNodeKind, string>> = {
  agent: "The agent gets the run input as plain text below the task.",
  llm: "The model gets the run input as plain text below the prompt.",
  approval: "The step after the approval gets the run input as plain text.",
  output: "To send the run input, leave message empty: a message replaces it.",
};

function manualTemplateText(problem: { field: string; name: string }, kind: WorkflowNodeKind | undefined): string {
  const placeholder = `{{${problem.name}}}`;
  const text = `${problem.field} uses ${placeholder}, but a manual trigger has no named fields, so ${placeholder} stays as literal text. Remove it.`;
  const input = kind && RUN_INPUT_TEXT[kind];
  return input ? `${text} ${input}` : text;
}

function lostFieldText(name: string): string {
  return ` This edit takes ${name} away from the check, so nothing was saved. Put the full change in one edit_workflow call: also connect a step that gives ${name}, or change or clear the check (null clears it).`;
}

function newAnswerProblems(
  before: WorkflowGraph,
  applied: { graph: WorkflowGraph; ids: Record<string, string> },
): { refusal: string | null; notes: string[] } {
  const known = new Set(workflowAnswerProblems(before).map((problem) => JSON.stringify(problem)));
  const found = workflowAnswerProblems(applied.graph).filter((problem) => !known.has(JSON.stringify(problem)));
  const literalText = (problem: { nodeId: string; field: string; name: string }) => {
    const steps = stepsBefore(applied.graph, problem.nodeId);
    if (!hasManualTrigger(steps) || steps.some(canGiveWorkflowAnswer)) return workflowLiteralTemplateText(problem);
    return manualTemplateText(problem, applied.graph.nodes.find((node) => node.id === problem.nodeId)?.kind);
  };
  const named = (problem: WorkflowAnswerProblem) => {
    const text =
      problem.code === "template" && !hasTypedAnswerSource(applied.graph, problem.nodeId)
        ? literalText(problem)
        : workflowAnswerProblemText(problem);
    const hint =
      problem.code === "field" && hasManualTrigger(stepsBefore(applied.graph, problem.nodeId))
        ? ` ${MANUAL_INPUT_HINT}`
        : "";
    const lost =
      problem.code === "field" && workflowInputAnswerFields(before, problem.nodeId).has(problem.name)
        ? lostFieldText(problem.name)
        : "";
    return `Node ${nodeRef(applied.ids, problem.nodeId)}: ${text}${lost}${hint}`;
  };
  const unused = newUnusedTriggerAnswer(before, applied.graph);
  const refused = found.find((problem) => problem.code !== "template");
  return {
    refusal: unused
      ? `Node ${nodeRef(applied.ids, unused.id)}: ${unusedTriggerAnswerText(unused)}`
      : refused
        ? named(refused)
        : null,
    notes: found.filter((problem) => problem.code === "template").map(named),
  };
}

function newGitHubRepositories(before: WorkflowGraph, after: WorkflowGraph): string[] | null {
  const known = new Map(before.nodes.map((node) => [node.id, node]));
  const changes = after.nodes.flatMap((node) => {
    if (node.kind !== "trigger" || node.fields.trigger !== "github") return [];
    const old = known.get(node.id);
    const watched = new Set(old ? githubTriggerRepositories(old).map((name) => name.toLowerCase()) : []);
    const added = githubTriggerRepositories(node).filter((name) => !watched.has(name.toLowerCase()));
    return old?.fields.trigger === "github" && added.length === 0 ? [] : [added];
  });
  return changes.length > 0 ? [...new Set(changes.flat())] : null;
}

function gitHubAccessNotes(access: WorkflowGitHubAccess | null): string[] {
  if (!access) return [];
  const press = (button: string) =>
    `tell the user to open this workflow in OpenBot on a computer, select the GitHub trigger and click ${button}.`;
  if (!access.connected)
    return [`GitHub is not connected, so the GitHub trigger does not start runs: ${press("Connect GitHub")}`];
  const notes: string[] = [];
  if (access.missing.length > 0)
    notes.push(
      `OpenBot cannot see ${access.missing.join(", ")} on GitHub, so events there do not start runs. Check the owner and the name. When they are correct, ${press("Choose repositories")}`,
    );
  if (access.eventsOff.length > 0)
    notes.push(
      `GitHub does not send events from ${access.eventsOff.join(", ")} yet, so they do not start runs: ${press("Choose repositories or Open GitHub, the one that it shows")}`,
    );
  return notes;
}

function stepLabel(node: StepNode | undefined) {
  if (!node) return {};
  const field = LABEL_FIELD[node.kind];
  const value = field === undefined ? undefined : node.fields[field];
  const text = (stepNameOf(node) || (typeof value === "string" ? value : "")).replace(/\s+/g, " ").trim();
  return text
    ? { kind: node.kind, label: text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS)}…` : text }
    : { kind: node.kind };
}

const cut = (text: string) => (text.length > OUTPUT_CHARS ? `${text.slice(0, OUTPUT_CHARS)}… (cut)` : text);

function compactSettings(saved: WorkflowStepSettings | undefined) {
  if (!saved?.settings) return {};
  const settings = Object.fromEntries(
    Object.entries(saved.settings).map(([key, value]) => [key, typeof value === "string" ? cut(value) : value]),
  );
  const inputs = (saved.sources ?? []).map((source) => ({
    from: source.from,
    type: source.type,
    ...(source.stepId ? { stepId: source.stepId } : {}),
  }));
  return { settings, ...(inputs.length > 0 ? { inputs } : {}) };
}

type SavedSettings = ReadonlyMap<string, WorkflowStepSettings>;
type StepWaits = ReadonlyMap<string, QueuedWait | null>;
type StepNode = Pick<WorkflowNode, "kind" | "fields">;
type StepNodes = ReadonlyMap<string, StepNode>;

const nodeMap = (graph: WorkflowGraph): StepNodes => new Map(graph.nodes.map((node) => [node.id, node]));

function stepOutput(step: WorkflowStep, node: StepNode | undefined) {
  if (step.output) return { output: cut(step.output) };
  return step.status === "done" && node?.kind === "agent" ? { output: "", noOutput: true } : {};
}

const waitsWithoutStartReason = (step: WorkflowStep) => step.waiting === true && !step.startWait;

function queueReason(wait: QueuedWait | null) {
  return {
    ...(wait ? { queuedBecause: wait.reason } : {}),
    ...(wait && wait.endsAt !== null ? { limitResetsAt: new Date(wait.endsAt).toISOString() } : {}),
    note: queuedStepNote(wait),
  };
}

function compactStep(step: WorkflowStep, stepNodes: StepNodes, saved: SavedSettings, waits: StepWaits) {
  const node = stepNodes.get(step.id);
  return {
    stepId: step.id,
    nodeId: step.nodeId,
    ...stepLabel(node),
    status: step.status,
    ...(step.waiting ? { waitsInAgentQueue: true } : {}),
    ...(step.startWait ? { providerDidNotStart: step.startWait } : {}),
    ...(waitsWithoutStartReason(step) ? queueReason(waits.get(step.id) ?? null) : {}),
    ...(step.branch ? { branch: step.branch } : {}),
    ...(step.error ? { error: step.error } : {}),
    ...stepOutput(step, node),
    ...compactSettings(saved.get(step.id)),
  };
}

function compactRun(detail: WorkflowRunDetail, stepNodes: StepNodes, saved: SavedSettings, waits: StepWaits) {
  return {
    runId: detail.run.id,
    number: detail.run.number,
    status: detail.run.status,
    ...(detail.run.error ? { error: detail.run.error } : {}),
    startedAt: detail.run.startedAt,
    steps: detail.steps.map((step) => compactStep(step, stepNodes, saved, waits)),
  };
}

interface WorkflowEditProposal {
  title: string;
  creates: boolean;
  changes: string;
  revision: number | null;
}

export interface WorkflowEditApproval {
  idName: WorkflowIdName;
  ask: (proposal: WorkflowEditProposal) => Effect.Effect<boolean, ToolOperationFailed>;
}

const EDIT_DECLINED = "The user did not approve these changes, so nothing was saved. Do not try again unless they ask.";
const EDIT_OUTDATED =
  "The workflow changed while the card waited for an answer, so nothing was saved. Read the workflow and call edit_workflow again with the changes that still fit: OpenBot shows a new card.";
const EDIT_WITHOUT_CHANGE = "This edit changes nothing in the workflow, so nothing was saved.";
const EDIT_NEEDS_CARD =
  "In this turn, edit_workflow shows the owner a card with the exact changes and an Approve button. First write your full report as a chat message, because the card waits below it. Then call edit_workflow once with all changes. Do not ask for approval in chat or with ask_ui.";
const EDIT_TOO_LARGE =
  "These changes are too long for one approval card, so nothing was saved. Make them in smaller edit_workflow calls.";

const RUN_REPORT_FOLLOWS =
  "OpenBot starts a new turn for you when this run ends. Do not poll it. Do what does not need its result, tell the user that the workflow runs, and end your turn. Do the steps that need its result in the new turn.";

export const handleWorkflowTool = Effect.fn("WorkflowTools.handle")(function* (
  tool: string,
  args: unknown,
  workflows: WorkflowTools | null,
  callerId: string,
  callKey: string,
  agentIds: ReadonlySet<string>,
  scheduleTimezone: string | undefined,
  confirmDelete: (title: string) => Effect.Effect<boolean, ToolOperationFailed>,
  member: WorkflowMemberAccess | null = null,
  starter?: WorkflowRunStarter,
  reportedRunIds?: readonly string[],
  email: WorkflowEmailAccess | null = null,
  approval: WorkflowEditApproval | null = null,
  outsideWork: () => boolean = () => false,
) {
  if (!WORKFLOW_TOOL_NAMES.has(tool)) return null;
  if (!workflows) return yield* new ToolOperationFailed({ cause: new Error("Workflows are unavailable.") });

  const visibleSummaries = Effect.fn("WorkflowTools.visibleSummaries")(function* () {
    if (!member) return yield* workflows.list();
    return (yield* workflows.listWithGraphs())
      .filter(({ graph, needsNewerApp }) => !needsNewerApp && memberSeesWorkflow(member, graph, agentIds))
      .map(({ summary }) => summary);
  });
  const refuseUnknown = Effect.fn("WorkflowTools.refuseUnknown")(function* (
    workflowId: string,
    failure: WorkflowFailed,
  ) {
    if (!(failure.cause instanceof WorkflowStoreError) || failure.cause.code !== "missing") return yield* failure;
    const known = yield* visibleSummaries();
    if (known.some(({ id }) => id === workflowId)) return yield* failure;
    const [near, ...others] = known.filter(({ id }) => isNearId(workflowId, id) || isNearUuid(workflowId, id));
    return yield* toolStep(() =>
      refuse(
        near && others.length === 0
          ? `No workflow has the id ${workflowId}. Workflow ${JSON.stringify(redactSecretsKeepingUnscanned(near.title))} has the id ${near.id}, which is almost the same. If you mean that workflow, try again with its id.`
          : `No workflow has the id ${workflowId}. Get the ids from openbot.list_workflows, then try again.`,
      ),
    );
  });
  const seen = Effect.fn("WorkflowTools.seen")(function* (workflowId: string) {
    const detail = yield* workflows
      .get(workflowId)
      .pipe(Effect.catchTag("WorkflowFailed", (failure) => refuseUnknown(workflowId, failure)));
    if (member && (detail.needsNewerApp || !memberSeesWorkflow(member, detail.graph, agentIds)))
      return yield* toolStep(() => refuse(`No workflow ${workflowId}.`));
    return detail;
  });
  const usable = Effect.fn("WorkflowTools.usable")(function* (workflowId: string, level: "chat" | "manage") {
    const detail = yield* seen(workflowId);
    if (member && !memberCanUseWorkflow(member, detail.graph, level))
      return yield* toolStep(() =>
        refuse(
          level === "manage"
            ? "The member who asked does not manage each agent of this workflow, so it cannot change or delete it."
            : "The member who asked cannot chat with each agent of this workflow, so it cannot run it.",
        ),
      );
    return detail;
  });
  const memberChange = (before: WorkflowGraph, after: WorkflowGraph) => {
    if (!member) return null;
    if (!memberCanUseWorkflow(member, before, "manage") || !memberCanUseWorkflow(member, after, "manage"))
      return "The member who asked does not manage each agent of this change, so it cannot make it.";
    if (!member.admin && workflowChangeNeedsAdmin(before, after))
      return "Only an owner or admin can add or change an output to a messaging place or a step that needs an admin. The member who asked is not one.";
    return null;
  };

  const emailChange = Effect.fn("WorkflowTools.emailChange")(function* (
    before: WorkflowGraph,
    applied: { graph: WorkflowGraph; ids: Record<string, string> },
  ) {
    if (!email) return null;
    const refusal = changesEmailSend(before, applied.graph) ? email.sendRefusal() : null;
    if (refusal) return refusal;
    const nodes = changedEmailNodes(before, applied.graph);
    const mailboxes = nodes.length > 0 ? yield* email.mailboxes() : null;
    if (!mailboxes) return null;
    for (const node of nodes) {
      const problem = emailMailboxProblem(node, mailboxes);
      if (problem) return `Node ${nodeRef(applied.ids, node.id)}: ${problem}`;
    }
    return null;
  });

  const plan = Effect.fn("WorkflowTools.plan")(function* (
    before: WorkflowGraph,
    ops: readonly WorkflowOp[],
    tidy: boolean,
  ) {
    const applied = yield* toolStep(() => applyWorkflowOps(before, ops, agentIds, tidy, scheduleTimezone));
    const answers = newAnswerProblems(before, applied);
    const problem =
      graphProblem(applied) ??
      answers.refusal ??
      memberChange(before, applied.graph) ??
      (yield* emailChange(before, applied));
    if (problem) return yield* toolStep(() => refuse(problem));
    return {
      graph: applied.graph,
      ids: applied.ids,
      notes: answers.notes,
      repositories: newGitHubRepositories(before, applied.graph),
    };
  });

  const save = Effect.fn("WorkflowTools.save")(function* (
    workflowId: string,
    ops: readonly WorkflowOp[],
    tidy: boolean,
  ) {
    let detail = yield* workflows.get(workflowId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const planned = yield* plan(detail.graph, ops, tidy);
      const result = yield* workflows.saveGraph(
        { workflowId, baseRevision: detail.revision, graph: planned.graph, outsideWork: outsideWork() },
        callerId,
      );
      if (result.ok) return { ...planned, revision: result.revision };
      detail = result.conflict;
    }
    return yield* toolStep(() => refuse("The workflow changed during the edit. Read it and try again."));
  });

  const askForEdit = Effect.fn("WorkflowTools.askForEdit")(function* (
    { idName, ask }: WorkflowEditApproval,
    before: { title: string; graph: WorkflowGraph; revision: number } | null,
    after: { title: string; graph: WorkflowGraph; arranges: boolean },
  ) {
    const mailboxes = email ? yield* email.mailboxes() : null;
    const named: WorkflowIdName = (kind, id) =>
      idName(kind, id) ??
      (kind === "connection" && mailboxes
        ? distinctName(
            mailboxes.map((mailbox) => ({ id: mailbox.accountId, name: mailbox.address })),
            id,
          )
        : undefined);
    const changes = workflowChangeList(before, after, named);
    if (before && changes.length === 0) return yield* toolStep(() => refuse(EDIT_WITHOUT_CHANGE));
    const text = workflowChangesText(changes);
    if (text.length > INPUT_LIMITS.messageText) return yield* toolStep(() => refuse(EDIT_TOO_LARGE));
    const approved = yield* ask({
      title: redactSecretsKeepingUnscanned(before?.title ?? after.title),
      creates: before === null,
      changes: text,
      revision: before?.revision ?? null,
    });
    if (!approved) yield* toolStep(() => refuse(EDIT_DECLINED));
  });

  const saveApproved = Effect.fn("WorkflowTools.saveApproved")(function* (
    card: WorkflowEditApproval,
    workflowId: string,
    input: { ops: readonly WorkflowOp[]; tidy: boolean; title: string | undefined },
  ) {
    const detail = yield* usable(workflowId, "manage");
    const planned = input.ops.length > 0 || input.tidy ? yield* plan(detail.graph, input.ops, input.tidy) : null;
    const before = { title: detail.summary.title, graph: detail.graph, revision: detail.revision };
    yield* askForEdit(card, before, {
      title: input.title ?? before.title,
      graph: planned?.graph ?? before.graph,
      arranges: input.tidy || input.ops.some(({ op }) => op === "move"),
    });
    const latest = yield* usable(workflowId, "manage");
    if (latest.revision !== before.revision || latest.summary.title !== before.title)
      return yield* toolStep(() => refuse(EDIT_OUTDATED));
    if (!planned) return null;
    const problem = memberChange(before.graph, planned.graph);
    if (problem) return yield* toolStep(() => refuse(problem));
    const result = yield* workflows.saveGraph(
      { workflowId, baseRevision: before.revision, graph: planned.graph, outsideWork: outsideWork() },
      callerId,
    );
    if (!result.ok) return yield* toolStep(() => refuse(EDIT_OUTDATED));
    return { ...planned, revision: result.revision };
  });

  const accessNotes = (repositories: string[] | null) =>
    repositories ? Effect.map(workflows.githubAccess(repositories), gitHubAccessNotes) : Effect.succeed([]);

  const operation = Effect.gen(function* () {
    if (tool === "list_workflows") {
      yield* toolStep(() => listSchema.parse(args ?? {}));
      return openBotToolResult(
        (yield* visibleSummaries()).map((summary) => ({
          workflowId: summary.id,
          title: summary.title,
          steps: summary.steps,
          ...(summary.paused ? { paused: true } : {}),
          ...(summary.lastRun ? { lastRun: summary.lastRun } : {}),
        })),
      );
    }
    if (tool === "read_workflow") {
      const input = yield* toolStep(() => readSchema.parse(args));
      const detail = yield* seen(input.workflowId);
      if (input.nodeId !== undefined) {
        const node = detail.graph.nodes.find((candidate) => candidate.id === input.nodeId);
        if (!node) return openBotToolFailure(`No node ${input.nodeId} in this workflow.`);
        const fields = readFields(node);
        if (input.field !== undefined) {
          return openBotToolResult({
            workflowId: detail.summary.id,
            revision: detail.revision,
            nodeId: node.id,
            field: input.field,
            value: Object.hasOwn(fields, input.field) ? fields[input.field] : null,
          });
        }
        const entry = {
          id: node.id,
          kind: node.kind,
          fields,
          ...(node.schedule ? { schedule: node.schedule } : {}),
          ...(node.locked ? { locked: true } : {}),
          ...(input.layout === true ? { at: node.at, size: cardSize(node) } : {}),
        };
        const single = { workflowId: detail.summary.id, revision: detail.revision, node: entry };
        if (Buffer.byteLength(JSON.stringify(single)) <= READ_WORKFLOW_MAX_BYTES) return openBotToolResult(single);
        const boundedFields: WorkflowNode["fields"] = {};
        for (const [key, value] of Object.entries(fields)) {
          boundedFields[key] = typeof value === "string" ? capHeadTailText(value, 2_000) : value;
        }
        return openBotToolResult({
          workflowId: detail.summary.id,
          revision: detail.revision,
          node: { ...entry, fields: boundedFields },
          truncated: true,
          note: "This node has multiple large fields. Call read_workflow with nodeId and field to read one field in full.",
        });
      }
      return openBotToolResult(
        boundedReadWorkflowPayload(
          {
            title: redactSecretsKeepingUnscanned(detail.summary.title),
            revision: detail.revision,
            ...(detail.summary.paused ? { paused: true as const } : {}),
            ...(approval ? { editing: EDIT_NEEDS_CARD } : {}),
            triggers: detail.triggers.map((trigger) => ({
              nodeId: trigger.nodeId,
              type: trigger.type,
              ...(trigger.nextDueAt ? { nextDueAt: trigger.nextDueAt } : {}),
              ...(trigger.webhookUrl && (member?.admin ?? true) ? { webhookUrl: trigger.webhookUrl } : {}),
            })),
          },
          compactGraph(detail.graph, input.layout === true),
        ),
      );
    }
    if (tool === "edit_workflow") {
      const input = yield* toolStep(() => editSchema.parse(args));
      const ops = input.ops ?? [];
      const tidy = input.tidy === true;
      const workflowId = input.workflowId;
      if (workflowId === undefined) {
        if (input.title === undefined) return openBotToolFailure("A new workflow needs a title.");
        const empty: WorkflowGraph = { nodes: [], edges: [], strokes: [] };
        const planned = yield* plan(empty, ops, tidy);
        if (approval) yield* askForEdit(approval, null, { title: input.title, graph: planned.graph, arranges: false });
        const created = yield* workflows.create(
          { title: input.title, graph: planned.graph, outsideWork: outsideWork() },
          callerId,
        );
        const notes = [...planned.notes, ...(yield* accessNotes(planned.repositories))];
        return openBotToolResult({
          workflowId: created.summary.id,
          revision: created.revision,
          ...(Object.keys(planned.ids).length > 0 ? { ids: planned.ids } : {}),
          ...(notes.length > 0 ? { notes } : {}),
        });
      }
      yield* usable(workflowId, "manage");
      const saved = approval
        ? yield* saveApproved(approval, workflowId, { ops, tidy, title: input.title })
        : ops.length > 0 || tidy
          ? yield* save(workflowId, ops, tidy)
          : null;
      if (input.title !== undefined)
        yield* workflows.rename({ workflowId, title: input.title, outsideWork: outsideWork() });
      if (!saved) return openBotToolResult({ workflowId });
      const notes = [...saved.notes, ...(yield* accessNotes(saved.repositories))];
      return openBotToolResult({
        workflowId,
        revision: saved.revision,
        ...(Object.keys(saved.ids).length > 0 ? { ids: saved.ids } : {}),
        ...(notes.length > 0 ? { notes } : {}),
      });
    }
    if (tool === "delete_workflow") {
      const input = yield* toolStep(() => deleteSchema.parse(args));
      const detail = yield* usable(input.workflowId, "manage");
      if (!(yield* confirmDelete(detail.summary.title)))
        return openBotToolFailure("The user declined the delete. Do not try again unless they ask.");
      yield* usable(input.workflowId, "manage");
      yield* workflows.remove(input.workflowId);
      return openBotToolResult({ removed: input.workflowId });
    }
    if (tool === "run_workflow") {
      const input = yield* toolStep(() => runSchema.parse(args));
      yield* usable(input.workflowId, "chat");
      if (input.only) {
        if (input.fromNodeId === undefined) return openBotToolFailure("only needs fromNodeId.");
        if (input.input !== undefined) return openBotToolFailure("only takes no input. Leave out input.");
        const step = yield* workflows.runStep({
          workflowId: input.workflowId,
          nodeId: input.fromNodeId,
          requestId: callKey,
          outsideWork: outsideWork(),
        });
        return openBotToolResult({ stepId: step.id, status: step.status });
      }
      if (input.input !== undefined && input.fromNodeId !== undefined) {
        const from = (yield* workflows.get(input.workflowId)).graph.nodes.find((node) => node.id === input.fromNodeId);
        if (from !== undefined && from.kind !== "trigger")
          return openBotToolFailure(
            "input needs a full run or a run from a trigger. Leave out fromNodeId, or leave out input.",
          );
      }
      const detail = yield* workflows.startRun(
        {
          workflowId: input.workflowId,
          requestId: callKey,
          outsideWork: outsideWork(),
          ...(input.fromNodeId === undefined ? {} : { fromNodeId: input.fromNodeId }),
        },
        input.input,
        starter,
        reportedRunIds,
      );
      return openBotToolResult({
        runId: detail.run.id,
        number: detail.run.number,
        status: detail.run.status,
        ...(starter && isOpenRun(detail.run) ? { next: RUN_REPORT_FOLLOWS } : {}),
      });
    }
    const input = yield* toolStep(() => runsSchema.parse(args));
    const nodes = nodeMap((yield* seen(input.workflowId)).graph);
    const stepNodesOf = Effect.fn("WorkflowTools.stepNodes")(function* (
      steps: readonly WorkflowStep[],
      runId: string | null,
    ) {
      const graph = runId === null ? null : yield* workflows.runGraph(runId);
      const ran = graph ? nodeMap(graph) : nodes;
      const retries = retriedStepIds(steps);
      const found = yield* Effect.forEach(steps, (step) =>
        Effect.map(workflows.stepRanAs(step.id), (ranAs) => {
          const known = retries.has(step.id) ? (nodes.get(step.nodeId) ?? ran.get(step.nodeId)) : ran.get(step.nodeId);
          return [step.id, ranAs ?? known] as const;
        }),
      );
      return new Map(found.flatMap(([id, node]) => (node ? [[id, node] as const] : [])));
    });
    const memberSees = (step: WorkflowStep) =>
      !member || step.agentId === null || member.agentLevel(step.agentId) !== "none";
    const settingsOf = (steps: readonly WorkflowStep[]) =>
      Effect.forEach(steps, (step) =>
        Effect.map(workflows.stepSettings(step.id), (saved) => [step.id, saved] as const),
      ).pipe(Effect.map((entries): SavedSettings => new Map(entries)));
    const waitsOf = (steps: readonly WorkflowStep[]) =>
      Effect.forEach(steps.filter(waitsWithoutStartReason), (step) =>
        Effect.map(workflows.stepWait(step.id), (wait) => [step.id, wait] as const),
      ).pipe(Effect.map((entries): StepWaits => new Map(entries)));
    if (input.runId !== undefined) {
      const run = yield* workflows.run(input.runId);
      if (run.run.workflowId !== input.workflowId) return openBotToolFailure(`No run ${input.runId} in this workflow.`);
      const detail = { ...run, steps: run.steps.filter(memberSees) };
      const saved = yield* settingsOf(detail.steps);
      const waits = yield* waitsOf(detail.steps);
      return openBotToolResult(compactRun(detail, yield* stepNodesOf(run.steps, run.run.id), saved, waits));
    }
    const all = yield* workflows.runs({ workflowId: input.workflowId, limit: input.limit ?? 1 });
    const page = {
      runs: all.runs.map((detail) => ({ ...detail, steps: detail.steps.filter(memberSees) })),
      soloSteps: all.soloSteps.filter(memberSees),
    };
    const shownSteps = [...page.runs.flatMap((detail) => detail.steps), ...page.soloSteps];
    const saved = yield* settingsOf(shownSteps);
    const waits = yield* waitsOf(shownSteps);
    const runNodes = new Map(
      yield* Effect.forEach(all.runs, ({ run, steps }) =>
        Effect.map(stepNodesOf(steps, run.id), (stepNodes) => [run.id, stepNodes] as const),
      ),
    );
    const soloNodes = yield* stepNodesOf(page.soloSteps, null);
    return openBotToolResult({
      runs: page.runs.map((detail) => compactRun(detail, runNodes.get(detail.run.id) ?? new Map(), saved, waits)),
      ...(page.soloSteps.length > 0
        ? { steps: page.soloSteps.map((step) => compactStep(step, soloNodes, saved, waits)) }
        : {}),
    });
  });

  return yield* operation.pipe(
    Effect.catchTag("WorkflowFailed", (failure) =>
      failure.cause instanceof WorkflowStoreError || failure.cause instanceof RoutineInputError
        ? Effect.succeed(openBotToolFailure(failure.cause.message))
        : Effect.fail(new ToolOperationFailed({ cause: failure.cause })),
    ),
    Effect.catchTag("ToolOperationFailed", (failure) =>
      failure.cause instanceof WorkflowEditRefused
        ? Effect.succeed(openBotToolFailure(failure.cause.message))
        : Effect.fail(failure),
    ),
  );
});
