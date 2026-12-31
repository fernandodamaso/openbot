import {
  type RoutineSchedule,
  WORKFLOW_STEP_NAME_FIELD,
  type WorkflowEdge,
  type WorkflowFieldValue,
  type WorkflowGraph,
  type WorkflowIdKind,
  type WorkflowNode,
  type WorkflowNodeKind,
  workflowIdFields,
} from "@openbot/contracts/ipc";
import { redactSecretsKeepingUnscanned } from "@openbot/logging";
import type { WorkflowChange, WorkflowChangedField } from "@openbot/team-client/workflow-change-approval";
import { stepNameOf } from "./workflow-graph";

export type WorkflowIdName = (kind: WorkflowIdKind, id: string) => string | undefined;

const comparable = (name: string) => name.replace(/\s+/gu, " ").trim().toLowerCase();

export function distinctName(items: readonly { id: string; name: string }[], id: string): string | undefined {
  const name = items.find((item) => item.id === id)?.name;
  if (name === undefined) return undefined;
  const shared = items.some((item) => item.id !== id && comparable(item.name) === comparable(name));
  return shared ? `${name} (${id})` : name;
}

const MAIN_FIELD: Partial<Record<WorkflowNodeKind, string>> = {
  agent: "task",
  llm: "prompt",
  condition: "rule",
  approval: "question",
  output: "target",
  prompt: "text",
  image: "prompt",
  text: "text",
  note: "text",
  shape: "text",
};
const STEP_NAME_CHARS = 40;

type Values = ReadonlyMap<string, WorkflowFieldValue | RoutineSchedule>;

const isEmpty = (value: unknown) => value === undefined || value === null || value === "";
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const runsOnSchedule = (node: WorkflowNode) => node.kind === "trigger" && node.fields.trigger === "schedule";

function valuesOf(node: WorkflowNode): Values {
  const values = new Map<string, WorkflowFieldValue | RoutineSchedule>();
  if (node.schedule && runsOnSchedule(node)) values.set("schedule", node.schedule);
  const main = MAIN_FIELD[node.kind];
  const names = Object.keys(node.fields).sort((left, right) => Number(right === main) - Number(left === main));
  for (const name of names) {
    const value = node.fields[name];
    if (value !== undefined && !isEmpty(value)) values.set(name, value);
  }
  return values;
}

export function workflowChangeList(
  before: { title: string; graph: WorkflowGraph } | null,
  after: { title: string; graph: WorkflowGraph; arranges: boolean },
  idName: WorkflowIdName,
): WorkflowChange[] {
  const old = new Map(before?.graph.nodes.map((node) => [node.id, node]));
  const next = new Map(after.graph.nodes.map((node) => [node.id, node]));
  const text = (kind: WorkflowNodeKind, name: string, value: WorkflowFieldValue | RoutineSchedule) => {
    if (typeof value === "object") return JSON.stringify(value);
    const id = workflowIdFields(kind).find((field) => field.name === name)?.id;
    const shown = (id && typeof value === "string" ? idName(id, value) : undefined) ?? String(value);
    return redactSecretsKeepingUnscanned(shown);
  };
  const stepName = (node: WorkflowNode) => redactSecretsKeepingUnscanned(stepNameOf(node));
  const agentName = (node: WorkflowNode) =>
    typeof node.fields.agentId === "string" ? idName("agent", node.fields.agentId) : undefined;
  const shortName = (node: WorkflowNode) => {
    const main = node.fields[MAIN_FIELD[node.kind] ?? ""];
    const name = stepName(node) || agentName(node) || (typeof main === "string" ? text(node.kind, "", main) : "");
    const line = name.replace(/\s+/gu, " ").trim();
    return (line.length > STEP_NAME_CHARS ? `${line.slice(0, STEP_NAME_CHARS)}…` : line) || node.kind;
  };
  const allNodes = [...old.values(), ...[...next.values()].filter((node) => !old.has(node.id))];
  const place = (node: WorkflowNode) =>
    workflowIdFields(node.kind)
      .flatMap(({ name }) => {
        const value = node.fields[name];
        return value === undefined || isEmpty(value) ? [] : [text(node.kind, name, value)];
      })
      .join(", ");
  const stepLabels = new Map(allNodes.map((node) => [node.id, shortName(node)]));
  const sharedLabel = (id: string) => {
    const label = comparable(stepLabels.get(id) ?? "");
    return allNodes.filter((node) => comparable(stepLabels.get(node.id) ?? "") === label).length > 1;
  };
  const sharedNames = new Set(allNodes.filter((node) => sharedLabel(node.id)).map((node) => node.id));
  for (const node of allNodes) {
    const detail = sharedNames.has(node.id) ? place(node) : "";
    if (detail) stepLabels.set(node.id, `${stepLabels.get(node.id)} (${detail})`);
  }
  const stillShared = allNodes.filter((node) => sharedLabel(node.id));
  for (const [index, node] of stillShared.entries())
    stepLabels.set(node.id, `${stepLabels.get(node.id)} #${index + 1}`);
  const headerName = (node: WorkflowNode) =>
    sharedNames.has(node.id) ? (stepLabels.get(node.id) ?? "") : stepName(node) || agentName(node) || "";
  const connection = (edge: WorkflowEdge) => {
    const name = (id: string) => stepLabels.get(id) ?? id;
    const kind = edge.type === "text" ? "" : ` (${edge.type})`;
    return `${name(edge.from)}${edge.branch ? ` (${edge.branch})` : ""} → ${name(edge.to)}${kind}`;
  };

  const removed = [...old.values()]
    .filter((node) => !next.has(node.id))
    .map((node): WorkflowChange => {
      const main = runsOnSchedule(node) ? "schedule" : (MAIN_FIELD[node.kind] ?? "trigger");
      const value = valuesOf(node).get(main);
      return {
        change: "Removed",
        subject: node.kind,
        name: headerName(node),
        fields: value === undefined ? [] : [{ name: main, before: text(node.kind, main, value) }],
      };
    });
  const changed = [...next.values()].flatMap((node): WorkflowChange[] => {
    const previous = old.get(node.id);
    if (!previous) return [];
    const from = valuesOf(previous);
    const to = valuesOf(node);
    const fields = [...new Set([...to.keys(), ...from.keys()])].flatMap((name): WorkflowChangedField[] => {
      const was = from.get(name);
      const is = to.get(name);
      if (same(was, is)) return [];
      return [
        {
          name,
          ...(was === undefined ? {} : { before: text(node.kind, name, was) }),
          ...(is === undefined ? {} : { after: text(node.kind, name, is) }),
        },
      ];
    });
    if (fields.length === 0) return [];
    return [{ change: "Changed", subject: node.kind, name: headerName(previous), fields }];
  });
  const added = [...next.values()]
    .filter((node) => !old.has(node.id))
    .map(
      (node): WorkflowChange => ({
        change: "Added",
        subject: node.kind,
        name: headerName(node),
        fields: [...valuesOf(node)]
          .filter(([name]) => name !== WORKFLOW_STEP_NAME_FIELD)
          .map(([name, value]) => ({ name, after: text(node.kind, name, value) })),
      }),
    );

  const oldEdges = before?.graph.edges ?? [];
  const lostEdges = oldEdges.filter((edge) => !after.graph.edges.some(({ id }) => id === edge.id));
  const newEdges = after.graph.edges.filter((edge) => !oldEdges.some(({ id }) => id === edge.id));
  const connections: WorkflowChange[] =
    lostEdges.length + newEdges.length === 0
      ? []
      : [
          {
            change: before ? "Changed" : "Added",
            subject: "connections",
            name: "",
            fields: [
              {
                name: "connections",
                ...(lostEdges.length > 0 ? { before: lostEdges.map((edge) => connection(edge)).join("\n") } : {}),
                ...(newEdges.length > 0 ? { after: newEdges.map((edge) => connection(edge)).join("\n") } : {}),
              },
            ],
          },
        ];
  const renamed: WorkflowChange[] =
    before && before.title !== after.title
      ? [
          {
            change: "Changed",
            subject: "title",
            name: "",
            fields: [
              {
                name: "title",
                before: redactSecretsKeepingUnscanned(before.title),
                after: redactSecretsKeepingUnscanned(after.title),
              },
            ],
          },
        ]
      : [];
  const moved = before !== null && [...next.values()].some((node) => !same(old.get(node.id)?.at ?? node.at, node.at));
  const layout: WorkflowChange[] =
    moved && after.arranges ? [{ change: "Changed", subject: "layout", name: "", fields: [] }] : [];
  return [...removed, ...renamed, ...changed, ...added, ...connections, ...layout];
}
