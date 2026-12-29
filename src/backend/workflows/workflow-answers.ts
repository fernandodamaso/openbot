import {
  checkWorkflowAnswer,
  lastJsonObject,
  nodeAnswerProblemsWithoutPaths,
  parseWorkflowAnswerSpec,
  WORKFLOW_ANSWER_FIELD,
  type WorkflowAnswer,
  type WorkflowAnswerField,
  type WorkflowAnswerSource,
  type WorkflowAnswerValue,
  type WorkflowAnswerValueProblem,
  type WorkflowFields,
  type WorkflowGraph,
  type WorkflowNode,
  workflowAnswerFieldsOf,
  workflowAnswerFixText,
  workflowAnswerInstruction,
  workflowAnswerLines,
  workflowAnswerProblemName,
  workflowAnswerSources,
  workflowAnswerTemplateText,
  workflowAnswerValueText,
  workflowNodeAnswerNames,
  workflowTriggerFields,
  workflowTriggerRecord,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import type { ReceivedWebhookEvent } from "../routine-store";
import type { StoredWorkflowStep } from "./workflow-run-store";
import { workflowScheduleRecord } from "./workflow-triggers";

export function answerFields(fields: WorkflowFields | null | undefined): WorkflowAnswerField[] {
  const spec = fields?.[WORKFLOW_ANSWER_FIELD];
  return typeof spec === "string" && spec.trim() ? parseWorkflowAnswerSpec(spec).fields : [];
}

function givenAnswer({ node, fields, builtIn }: WorkflowAnswerSource, output: string): WorkflowAnswer {
  if (builtIn) return triggerAnswer(node, output);
  const record = lastJsonObject(output);
  if (!record) return {};
  const given = node.kind === "trigger" ? triggerInputRecord(record) : record;
  return checkWorkflowAnswer(fields, given, "ignore", "given").answer;
}

function triggerAnswer(node: WorkflowNode, output: string): WorkflowAnswer {
  const fields = workflowTriggerFields(node);
  const record = node.fields.trigger === "schedule" ? workflowScheduleRecord(output) : lastJsonObject(output);
  return record ? checkWorkflowAnswer(fields, workflowTriggerRecord(fields, record)).answer : {};
}

type GivenAnswer = { source: WorkflowAnswerSource; answer: WorkflowAnswer };

function givenAnswers(
  graph: WorkflowGraph,
  nodeId: string,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
): GivenAnswer[] {
  return workflowAnswerSources(graph, nodeId)
    .flatMap((source) => {
      const step = latest.get(source.node.id);
      return step?.status === "done" && step.output ? [{ source, step, output: step.output }] : [];
    })
    .sort((left, right) => left.step.sequence - right.step.sequence)
    .map(({ source, output }) => ({ source, answer: givenAnswer(source, output) }));
}

export function stepAnswer(
  graph: WorkflowGraph,
  nodeId: string,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
): WorkflowAnswer {
  return Object.fromEntries(givenAnswers(graph, nodeId, latest).flatMap(({ answer }) => Object.entries(answer)));
}

export type TemplateReader = "model" | "person" | "lines";

function readerText(
  reader: TemplateReader,
  field: WorkflowAnswerField,
  value: WorkflowAnswerValue | undefined,
): string {
  if (reader === "model") return workflowAnswerTemplateText(field, value);
  if (reader === "lines" && Array.isArray(value)) return value.join("\n");
  return workflowAnswerValueText(value);
}

export function templateValues(
  graph: WorkflowGraph,
  nodeId: string,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
  reader: TemplateReader = "model",
): Map<string, string> {
  const values = new Map<string, string>();
  for (const { fields } of workflowAnswerSources(graph, nodeId)) for (const field of fields) values.set(field.name, "");
  for (const { source, answer } of givenAnswers(graph, nodeId, latest))
    for (const field of source.fields) {
      if (!Object.hasOwn(answer, field.name)) continue;
      const value = answer[field.name];
      values.set(field.name, readerText(reader, field, value));
    }
  return values;
}

export type AnswerGap = { kind: "setup" | "source"; names: string };

const isTyped = (sources: readonly WorkflowAnswerSource[]) => sources.some((source) => !source.builtIn);

export function hasTypedAnswerSource(graph: WorkflowGraph, nodeId: string): boolean {
  return isTyped(workflowAnswerSources(graph, nodeId));
}

export function stepAnswerGap(
  graph: WorkflowGraph,
  node: WorkflowNode,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
  endedWithoutAnswer: (nodeId: string) => boolean,
): AnswerGap | null {
  const sources = workflowAnswerSources(graph, node.id);
  const typed = isTyped(sources);
  const problems = nodeAnswerProblemsWithoutPaths(graph, node).filter((problem) => typed && problem.code !== "check");
  if (problems.length > 0)
    return { kind: "setup", names: [...new Set(problems.map(workflowAnswerProblemName))].join(", ") };
  const used = workflowNodeAnswerNames(node);
  if (used.length === 0) return null;
  const empty = emptyFarFields(sources, latest).filter((name) => used.includes(name));
  if (empty.length > 0) return { kind: "setup", names: empty.join(", ") };
  const lost = used.filter((name) => {
    const giving = sources.flatMap((source) => {
      const field = source.fields.find((candidate) => candidate.name === name);
      return field ? [{ source, field }] : [];
    });
    return (
      giving.length > 0 &&
      giving.some(({ field }) => !field.optional) &&
      giving.every(({ source }) => endedWithoutAnswer(source.node.id))
    );
  });
  return lost.length > 0 ? { kind: "source", names: lost.join(", ") } : null;
}

function emptyFarFields(
  sources: readonly WorkflowAnswerSource[],
  latest: ReadonlyMap<string, StoredWorkflowStep>,
): string[] {
  const far = sources.filter((source) => source.far);
  const given = new Set(
    far.flatMap((source) => {
      const step = latest.get(source.node.id);
      if (step?.status !== "done") return [];
      const answer = step.output ? givenAnswer(source, step.output) : {};
      const hasEvent = source.builtIn && Object.keys(answer).length > 0;
      return source.fields.flatMap((field) =>
        field.optional || hasEvent || Object.hasOwn(answer, field.name) ? [field.name] : [],
      );
    }),
  );
  return [...new Set(far.flatMap((source) => source.fields.map((field) => field.name)))].filter(
    (name) => !given.has(name),
  );
}

export function triggerStepsBehind(
  answers: readonly StoredWorkflowStep[],
  readStep: (stepId: string) => StoredWorkflowStep | null,
): StoredWorkflowStep[] {
  const seen = new Set<string>();
  const triggers: StoredWorkflowStep[] = [];
  const pending = [...answers];
  for (let step = pending.pop(); step; step = pending.pop()) {
    if (seen.has(step.id)) continue;
    seen.add(step.id);
    if (step.kind === "trigger") triggers.push(step);
    for (const { stepId } of step.sources ?? []) {
      const earlier = stepId === null || seen.has(stepId) ? null : readStep(stepId);
      if (earlier) pending.push(earlier);
    }
  }
  return triggers;
}

export function readableAnswerInputs(
  graph: WorkflowGraph,
  nodeId: string,
  latest: ReadonlyMap<string, StoredWorkflowStep>,
  inputs: readonly string[],
): string[] {
  const given = new Map(
    workflowAnswerSources(graph, nodeId).flatMap((source) => {
      const output = latest.get(source.node.id)?.output;
      return output && source.node.kind !== "trigger" ? [[output.trim(), givenAnswer(source, output)] as const] : [];
    }),
  );
  if (given.size === 0) return [...inputs];
  return inputs.map((input) => {
    const answer = given.get(input.trim());
    return answer ? workflowAnswerLines(answer) : input;
  });
}

export function modelAnswerAsk(fields: readonly WorkflowAnswerField[]): string {
  return `Answer with only one JSON object, with no other text, with these fields:\n${workflowAnswerInstruction(fields)}`;
}

export function workflowAnswerJsonSchema(fields: readonly WorkflowAnswerField[]): DynamicRecord {
  return {
    type: "object",
    properties: Object.fromEntries(fields.map((field) => [field.name, answerValueSchema(field)])),
    required: fields.filter((field) => !field.optional).map((field) => field.name),
    additionalProperties: false,
  };
}

function answerValueSchema(field: WorkflowAnswerField): DynamicRecord {
  switch (field.type) {
    case "text":
      return { type: "string" };
    case "number":
      return { type: "number" };
    case "integer":
      return { type: "integer" };
    case "yes/no":
      return { type: "boolean" };
    case "list":
      return { type: "array", items: { type: "string" } };
    case "choice":
      return { type: "string", enum: [...field.labels] };
  }
}

export const WORKFLOW_ANSWER_TOOL = "workflow_answer";

export function agentAnswerAsk(fields: readonly WorkflowAnswerField[]): string {
  return `Give your answer with the openbot.${WORKFLOW_ANSWER_TOOL} tool, as {"answer":{…}}, with these fields:\n${workflowAnswerInstruction(fields)}\nWhen it is not in your tool list, run it with openbot.tool_call. It checks the fields at once; when it tells you a problem, correct the answer and call it again. When you cannot call it, end your reply with the same JSON object.`;
}

export function toolAnswerFixAsk(
  fields: readonly WorkflowAnswerField[],
  problems: readonly WorkflowAnswerValueProblem[],
): string {
  return `The answer did not fit: ${workflowAnswerFixText(problems)}. Call ${WORKFLOW_ANSWER_TOOL} again with the corrected answer, with these fields:\n${workflowAnswerInstruction(fields)}`;
}

export function answerFixAsk(
  fields: readonly WorkflowAnswerField[],
  problems: readonly WorkflowAnswerValueProblem[],
): string {
  return `Your answer did not fit: ${workflowAnswerFixText(problems)}. Send only the corrected JSON object with these fields:\n${workflowAnswerInstruction(fields)}`;
}

export type ReadAnswer = { output: string } | { problems: WorkflowAnswerValueProblem[] };

export function readAnswer(fields: readonly WorkflowAnswerField[], text: string): ReadAnswer {
  const record = lastJsonObject(text);
  if (!record) return { problems: [{ name: fields.map((field) => field.name).join(", "), problem: "json" }] };
  return readGivenAnswer(fields, unwrappedAnswer(fields, record));
}

function unwrappedAnswer(fields: readonly WorkflowAnswerField[], record: DynamicRecord): DynamicRecord {
  const wrapped = record.answer;
  if (Object.keys(record).length !== 1 || !isDynamicRecord(wrapped)) return record;
  return fields.some((field) => field.name === "answer") ? record : wrapped;
}

export function readGivenAnswer(fields: readonly WorkflowAnswerField[], value: unknown): ReadAnswer {
  const { answer, problems } = checkWorkflowAnswer(fields, value, "refuse", "given");
  return problems.length > 0 ? { problems } : { output: JSON.stringify(answer) };
}

export function runInputProblems(trigger: WorkflowNode, input: string): WorkflowAnswerValueProblem[] {
  const fields = workflowAnswerFieldsOf(trigger);
  if (fields.length === 0) return [];
  const record = lastJsonObject(input);
  if (!record) return [{ name: fields.map((field) => field.name).join(", "), problem: "json" }];
  return checkWorkflowAnswer(fields, triggerInputRecord(record), "refuseMiscased").problems;
}

function triggerInputRecord(record: DynamicRecord): DynamicRecord {
  if (!Object.hasOwn(record, "data")) return record;
  return isDynamicRecord(record.data) ? record.data : {};
}

export function withRunAnswerSpec(node: WorkflowNode, runNode: WorkflowNode | undefined): WorkflowNode {
  if (!runNode || runNode.kind !== node.kind) return node;
  const spec = runNode.fields[WORKFLOW_ANSWER_FIELD];
  const fields = Object.fromEntries(Object.entries(node.fields).filter(([name]) => name !== WORKFLOW_ANSWER_FIELD));
  return { ...node, fields: spec === undefined ? fields : { ...fields, [WORKFLOW_ANSWER_FIELD]: spec } };
}

export function answerProblemNames(problems: readonly WorkflowAnswerValueProblem[]): string {
  return problems.map((problem) => problem.name).join(", ");
}

function envelopeProblems(body: DynamicRecord, event: ReceivedWebhookEvent): WorkflowAnswerValueProblem[] {
  const problems: WorkflowAnswerValueProblem[] = [];
  if (body.type !== event.eventType) problems.push({ name: "type", problem: "type" });
  if (body.occurredAt !== undefined && body.occurredAt !== event.occurredAt)
    problems.push({ name: "occurredAt", problem: "type" });
  return problems;
}

export function webhookAnswerEvent(
  trigger: WorkflowNode,
  event: ReceivedWebhookEvent,
  body: DynamicRecord | null,
): { event: ReceivedWebhookEvent } | { problems: WorkflowAnswerValueProblem[] } {
  const fields = workflowAnswerFieldsOf(trigger);
  if (fields.length === 0) {
    const envelope = body ? envelopeProblems(body, event) : [];
    return envelope.length > 0 ? { problems: envelope } : { event };
  }
  const given = body ? triggerInputRecord(body) : event.data;
  const { answer, problems } = checkWorkflowAnswer(fields, given, "refuseMiscased");
  if (problems.length > 0) return { problems };
  const data = Object.fromEntries(
    Object.entries(answer).map(([name, value]) => [name, typeof value === "object" ? [...value] : value]),
  );
  return { event: { ...event, data } };
}
