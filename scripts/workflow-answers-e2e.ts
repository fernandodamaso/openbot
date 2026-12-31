import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { lastJsonObject, type WorkflowGraph, type WorkflowRunDetail } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { WorkflowGitHubStore } from "../src/backend/workflows/workflow-github-store";
import { WorkflowRunStore } from "../src/backend/workflows/workflow-run-store";
import { WorkflowStore } from "../src/backend/workflows/workflow-store";
import { handleWorkflowAnswerTool, handleWorkflowTool } from "../src/backend/workflows/workflow-tools";
import { workflowScheduleDueAt } from "../src/backend/workflows/workflow-triggers";
import { createWorkflows, type WorkflowsHandle } from "../src/backend/workflows/workflows";
import { makeCheck } from "./e2e-report";
import { ended, node } from "./workflow-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-answers-e2e");
const WAIT_MS = 5_000;
const AGENT = "agent-support";
const TRIAGE = "priority: high|normal|low\ncount: number";
const REPORT = "summary: text\ndone: yes/no";
const FINDINGS = "summary: text\nissues: list";

type DeliveryState = { status: "running" | "completed"; turnId: string | null; error: string | null };

interface Report {
  checks: string[];
  modelPrompts: string[];
  modelSchemas: unknown[];
  handoffs: { deliveryId: string; text: string; idempotencyKey: string }[];
  notices: string[];
  promptBytes: Record<string, number>;
  passed: boolean;
  failure?: string;
}

const report: Report = {
  checks: [],
  modelPrompts: [],
  modelSchemas: [],
  handoffs: [],
  notices: [],
  promptBytes: {},
  passed: false,
};
const check = makeCheck(report.checks);

const deliveries = new Map<string, DeliveryState>();
const turnAnswers = new Map<string, string>();
let modelReplies: string[] = [];
const MODEL_TIMEOUT = "The model did not answer in time.";
let failModelCall = 0;
let failFixHandoff = false;

const triageGraph = (check: string, agentAnswer: string): WorkflowGraph => ({
  nodes: [
    node("prompt", "prompt", 0, { text: "Ticket: the app does not start for three users." }),
    node("model", "llm", 300, { prompt: "Rate this ticket.", answer: TRIAGE }),
    node("gate", "condition", 600, { check }),
    node("agent", "agent", 900, {
      agentId: AGENT,
      task: "Handle the {{priority}} ticket for {{count}} users.",
      answer: agentAnswer,
    }),
    node("quiet", "output", 900, { target: "notify" }),
    node("tell", "output", 1200, { target: "notify" }),
  ],
  edges: [
    { id: "prompt-model", from: "prompt", to: "model", type: "text" },
    { id: "model-gate", from: "model", to: "gate", type: "text" },
    { id: "gate-agent", from: "gate", to: "agent", type: "text", branch: "yes" },
    { id: "gate-quiet", from: "gate", to: "quiet", type: "text", branch: "no" },
    { id: "agent-tell", from: "agent", to: "tell", type: "text" },
  ],
  strokes: [],
});

const findingsGraph = (): WorkflowGraph => ({
  nodes: [
    node("prompt", "prompt", 0, { text: "Check the last build." }),
    node("agent", "agent", 300, { agentId: AGENT, task: "List the failed jobs.", answer: FINDINGS }),
    node("gate", "condition", 600, { check: "not issues" }),
    node("clean", "output", 900, { target: "notify" }),
    node("broken", "output", 900, { target: "notify" }),
  ],
  edges: [
    { id: "prompt-agent", from: "prompt", to: "agent", type: "text" },
    { id: "agent-gate", from: "agent", to: "gate", type: "text" },
    { id: "gate-clean", from: "gate", to: "clean", type: "text", branch: "yes" },
    { id: "gate-broken", from: "gate", to: "broken", type: "text", branch: "no" },
  ],
  strokes: [],
});

const directory = await mkdtemp(join(tmpdir(), "openbot-workflow-answers-"));
const database = new OpenBotDatabase(directory);
let service: WorkflowsHandle | null = null;

async function runUntil(
  workflows: WorkflowsHandle,
  runId: string,
  until: (detail: WorkflowRunDetail) => boolean,
): Promise<WorkflowRunDetail> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    await Effect.runPromise(workflows.sweep());
    const detail = await runCauseEffect(workflows.run(runId));
    if (until(detail)) return detail;
    if (Date.now() > deadline) throw new Error(`The run did not reach the state: ${JSON.stringify(detail)}`);
    await new Promise((done) => setImmediate(done));
  }
}
const stepOf = (detail: WorkflowRunDetail, nodeId: string) =>
  detail.steps.filter((step) => step.nodeId === nodeId).sort((a, b) => b.attempt - a.attempt)[0];

async function startRun(workflows: WorkflowsHandle, title: string, graph: WorkflowGraph) {
  const created = await runCauseEffect(workflows.create({ title }));
  const saved = await runCauseEffect(
    workflows.saveGraph({ workflowId: created.summary.id, baseRevision: created.revision, graph }),
  );
  assert.ok(saved.ok);
  const started = await runCauseEffect(
    workflows.startRun({ workflowId: created.summary.id, requestId: crypto.randomUUID() }),
  );
  return started.run.id;
}

const complete = (deliveryId: string, answer: string) => {
  const turnId = `turn-${deliveryId}`;
  deliveries.set(deliveryId, { status: "completed", turnId, error: null });
  turnAnswers.set(turnId, answer);
};

async function answerTool(args: unknown, deliveryIds: readonly string[]) {
  assert.ok(service);
  const response = await runCauseEffect(handleWorkflowAnswerTool(args, service, deliveryIds));
  const item = response.contentItems[0];
  assert.ok(item && item.type === "inputText");
  return { ok: response.success, text: item.text };
}

async function tool(name: string, args: unknown) {
  assert.ok(service);
  const response = await runCauseEffect(
    handleWorkflowTool(
      name,
      args,
      service,
      "agent-builder",
      `call-${crypto.randomUUID()}`,
      new Set([AGENT]),
      undefined,
      () => Effect.succeed(false),
    ),
  );
  assert.ok(response);
  const item = response.contentItems[0];
  assert.ok(item && item.type === "inputText");
  return { ok: response.success, text: item.text };
}

try {
  await Effect.runPromise(database.initialize());
  const workflows = await Effect.runPromise(
    createWorkflows({
      store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
      runs: new WorkflowRunStore({ database }),
      github: new WorkflowGitHubStore({ database }),
      githubApp: () => null,
      delivery: (deliveryId) => deliveries.get(deliveryId) ?? { status: "running", turnId: null, error: null },
      turnAnswer: (_agentId, turnId) => turnAnswers.get(turnId) ?? null,
      sendHandoff: (input) =>
        Effect.suspend(() => {
          if (failFixHandoff && input.idempotencyKey.endsWith(":answer"))
            return Effect.fail({ cause: new Error("The agent is not available.") });
          return Effect.sync(() => {
            const sent = report.handoffs.find((handoff) => handoff.idempotencyKey === input.idempotencyKey);
            if (sent) return sent.deliveryId;
            const deliveryId = `delivery-${report.handoffs.length + 1}`;
            report.handoffs.push({ deliveryId, text: input.text, idempotencyKey: input.idempotencyKey });
            return deliveryId;
          });
        }),
      stopDelivery: () => Effect.void,
      generateText: (request) => {
        report.modelPrompts.push(request.prompt);
        report.modelSchemas.push(request.outputSchema ?? null);
        if (report.modelPrompts.length === failModelCall) return Effect.fail({ message: MODEL_TIMEOUT });
        return Effect.succeed(modelReplies.shift() ?? "");
      },
      notify: (notice) => report.notices.push(notice.text),
      connectionOn: () => false,
      post: () => Effect.die(new Error("No channel output runs in this test.")),
      changed: () => {},
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );
  service = workflows;

  modelReplies = ['Here it is: {"priority":"urgent","count":3}', '{"priority":"high","count":"3"}'];
  const triage = await startRun(workflows, "Ticket triage", triageGraph("priority = high and count > 2", REPORT));
  let detail = await runUntil(workflows, triage, (run) => stepOf(run, "agent")?.status === "running");
  const [ask, fix] = report.modelPrompts;
  check(
    "the model step asks for one JSON object with the answer fields",
    ask?.includes("Answer with only one JSON object") === true &&
      ask.includes('- priority: one of "high", "normal", "low"') &&
      ask.includes("- count: number"),
    ask,
  );
  report.promptBytes.modelAsk = Buffer.byteLength(ask ?? "");
  const schema = report.modelSchemas[0];
  check(
    "the model step gives the provider the JSON Schema of its answer fields",
    JSON.stringify(schema) ===
      JSON.stringify({
        type: "object",
        properties: { priority: { type: "string", enum: ["high", "normal", "low"] }, count: { type: "number" } },
        required: ["priority", "count"],
        additionalProperties: false,
      }),
    schema,
  );
  check(
    "a wrong answer gets one more try that names the problem",
    report.modelPrompts.length === 2 && fix?.includes("Your answer did not fit") === true && fix.includes("priority"),
    fix,
  );
  report.promptBytes.modelFix = Buffer.byteLength(fix ?? "");
  check(
    "the model step keeps the checked answer, with the number as a number",
    stepOf(detail, "model")?.output === '{"priority":"high","count":3}',
    stepOf(detail, "model"),
  );
  check(
    "the check takes the yes branch with no model call",
    stepOf(detail, "gate")?.branch === "yes" &&
      report.modelPrompts.length === 2 &&
      stepOf(detail, "quiet")?.status !== "done",
    stepOf(detail, "gate"),
  );
  const handoff = report.handoffs[0];
  check(
    "the agent task gets the answer values and the answer request",
    handoff?.text.includes("Handle the high ticket for 3 users.") === true &&
      handoff.text.includes("openbot.workflow_answer") &&
      handoff.text.includes("end your reply with the same JSON object") &&
      handoff.text.includes("- done: true or false"),
    handoff?.text,
  );
  report.promptBytes.agentHandoff = Buffer.byteLength(handoff?.text ?? "");

  complete("delivery-1", "I restarted the service for the users.");
  detail = await runUntil(workflows, triage, () => report.handoffs.length === 2);
  const fixHandoff = report.handoffs[1];
  check(
    "an agent answer with no JSON gets one fix message to the same agent",
    fixHandoff?.text.startsWith("Your answer did not fit") === true &&
      fixHandoff.idempotencyKey.endsWith(":answer") &&
      stepOf(detail, "agent")?.status === "running",
    fixHandoff,
  );
  report.promptBytes.agentFix = Buffer.byteLength(fixHandoff?.text ?? "");

  complete("delivery-2", 'Done.\n{"summary":"Service restarted","done":true}');
  detail = await runUntil(workflows, triage, ended);
  check(
    "the fixed agent answer ends the step with the checked JSON",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"Service restarted","done":true}',
    stepOf(detail, "agent"),
  );
  check(
    "the output shows the answer as readable lines",
    detail.run.status === "done" && report.notices.some((body) => body.includes("summary: Service restarted")),
    report.notices,
  );

  modelReplies = ['{"priority":"low","count":1}'];
  const quiet = await startRun(workflows, "Quiet triage", triageGraph("priority = high and count > 2", ""));
  detail = await runUntil(workflows, quiet, ended);
  check(
    "a false check takes the no branch",
    stepOf(detail, "gate")?.branch === "no" &&
      stepOf(detail, "quiet")?.status === "done" &&
      stepOf(detail, "agent")?.status !== "done",
    detail.steps,
  );

  modelReplies = ["no JSON", "still no JSON"];
  const wrong = await startRun(workflows, "Wrong answers", triageGraph("priority = high", ""));
  detail = await runUntil(workflows, wrong, ended);
  check(
    "two wrong model answers fail the step and name the fields",
    stepOf(detail, "model")?.status === "failed" &&
      stepOf(detail, "model")?.error === sourceText("error.workflow.answerInvalid", { fields: "priority, count" }),
    stepOf(detail, "model"),
  );

  modelReplies = ["no JSON"];
  failModelCall = report.modelPrompts.length + 2;
  const timedOut = await startRun(workflows, "Fix call fails", triageGraph("priority = high", ""));
  detail = await runUntil(workflows, timedOut, ended);
  failModelCall = 0;
  check(
    "a failed model fix call shows its own error",
    stepOf(detail, "model")?.status === "failed" && stepOf(detail, "model")?.error === MODEL_TIMEOUT,
    stepOf(detail, "model"),
  );

  modelReplies = ['{"priority":"high","count":4}'];
  failFixHandoff = true;
  const unsent = await startRun(workflows, "Fix handoff fails", triageGraph("priority = high", REPORT));
  await runUntil(workflows, unsent, (run) => stepOf(run, "agent")?.status === "running");
  complete(report.handoffs.at(-1)?.deliveryId ?? "", "No JSON here.");
  detail = await runUntil(workflows, unsent, ended);
  failFixHandoff = false;
  check(
    "a failed agent fix handoff shows the handoff error",
    stepOf(detail, "agent")?.status === "failed" &&
      stepOf(detail, "agent")?.error === sourceText("error.workflow.handoffFailed"),
    stepOf(detail, "agent"),
  );

  modelReplies = ['{"priority":"high","count":5}'];
  const broken = await startRun(workflows, "Broken check", triageGraph("priority ==", ""));
  detail = await runUntil(workflows, broken, ended);
  check(
    "a check that cannot be read fails the condition",
    stepOf(detail, "gate")?.status === "failed" &&
      stepOf(detail, "gate")?.error === sourceText("error.workflow.checkInvalid"),
    stepOf(detail, "gate"),
  );

  modelReplies = ['{"priority":"high","count":4}'];
  const stubborn = await startRun(workflows, "Stubborn agent", triageGraph("priority = high", REPORT));
  await runUntil(workflows, stubborn, (run) => stepOf(run, "agent")?.status === "running");
  const firstId = report.handoffs.at(-1)?.deliveryId ?? "";
  complete(firstId, "No JSON here.");
  await runUntil(workflows, stubborn, () => report.handoffs.at(-1)?.deliveryId !== firstId);
  complete(report.handoffs.at(-1)?.deliveryId ?? "", '{"summary":"x"}');
  detail = await runUntil(workflows, stubborn, ended);
  check(
    "an agent answer that is still wrong after the fix fails the step",
    stepOf(detail, "agent")?.status === "failed" &&
      stepOf(detail, "agent")?.error === sourceText("error.workflow.answerInvalid", { fields: "done" }),
    stepOf(detail, "agent"),
  );

  modelReplies = ['{"priority":"high","count":5}'];
  const viaTool = await startRun(workflows, "Answer with the tool", triageGraph("priority = high", REPORT));
  await runUntil(workflows, viaTool, (run) => stepOf(run, "agent")?.status === "running");
  const toolDelivery = report.handoffs.at(-1)?.deliveryId ?? "";
  const handoffsBefore = report.handoffs.length;
  const misfit = await answerTool({ answer: { summary: "Restarted", done: "maybe" } }, [toolDelivery]);
  check(
    "workflow_answer refuses an answer that does not fit and tells the agent what to correct",
    !misfit.ok && misfit.text.includes("done") && misfit.text.includes("Call workflow_answer again"),
    misfit.text,
  );
  const right = await answerTool({ answer: '{"summary":"Restarted the service","done":true}' }, [toolDelivery]);
  check("workflow_answer keeps an answer that fits, also given as JSON text", right.ok, right.text);
  complete(toolDelivery, "I restarted the service and told the users.");
  detail = await runUntil(workflows, viaTool, ended);
  check(
    "the step takes the tool answer, not the text of the reply, and asks for no fix",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"Restarted the service","done":true}' &&
      report.handoffs.length === handoffsBefore,
    { step: stepOf(detail, "agent"), handoffs: report.handoffs.length - handoffsBefore },
  );
  const outside = await answerTool({ answer: { summary: "x", done: true } }, ["delivery-not-a-step"]);
  const afterEnd = await answerTool({ answer: { summary: "x", done: true } }, [toolDelivery]);
  check(
    "workflow_answer outside a running workflow step is refused",
    !outside.ok && outside.text.includes("only in a workflow step") && !afterEnd.ok,
    { outside, afterEnd },
  );

  const refused = await tool("edit_workflow", {
    title: "Refused",
    ops: [
      { op: "add", ref: "rate", kind: "llm", fields: { prompt: "Rate it.", answer: TRIAGE } },
      { op: "add", ref: "gate", kind: "condition", from: "rate", fields: { check: "urgency = high" } },
    ],
  });
  check(
    "edit_workflow refuses a check on a field that no step before gives",
    !refused.ok && refused.text.includes("urgency"),
    refused.text,
  );
  const typed = await tool("edit_workflow", {
    title: "Typed",
    ops: [
      { op: "add", ref: "rate", kind: "llm", fields: { prompt: "Rate it.", answer: TRIAGE } },
      { op: "add", ref: "gate", kind: "condition", from: "rate", fields: { check: "priority = high" } },
    ],
  });
  check("edit_workflow saves a check on a field that a step before gives", typed.ok, typed.text);
  check(
    "a new check on an unknown field gets no advice about a field that the edit takes away",
    !refused.text.includes("takes urgency away"),
    refused.text,
  );
  const typedFlow: { workflowId: string; ids: Record<string, string> } = JSON.parse(typed.text);
  const cutSource = { op: "disconnect", from: typedFlow.ids.rate, to: typedFlow.ids.gate };
  const editTyped = (ops: unknown[]) => tool("edit_workflow", { workflowId: typedFlow.workflowId, ops });
  const lostField = await editTyped([cutSource]);
  const uncut = await runCauseEffect(workflows.get(typedFlow.workflowId));
  check(
    "edit_workflow refuses a disconnect that takes the field of a check away, and tells how to do it in one call (#46174)",
    !lostField.ok &&
      lostField.text.includes("takes priority away from the check, so nothing was saved") &&
      lostField.text.includes("in one edit_workflow call") &&
      uncut.graph.edges.length === 1,
    lostField.text,
  );
  const newSource = await editTyped([
    cutSource,
    { op: "add", ref: "again", kind: "llm", fields: { prompt: "Rate it again.", answer: TRIAGE } },
    { op: "connect", from: "again", to: typedFlow.ids.gate },
  ]);
  check("the advised call with the disconnect and the new source is saved", newSource.ok, newSource.text);
  const newIds: { ids: Record<string, string> } = JSON.parse(newSource.text);
  const cleared = await editTyped([
    { op: "disconnect", from: newIds.ids.again, to: typedFlow.ids.gate },
    { op: "update", node: typedFlow.ids.gate, fields: { check: null, rule: "Is it urgent?" } },
  ]);
  check("the advised call that clears the check is saved", cleared.ok, cleared.text);
  const badSpec = await tool("edit_workflow", {
    title: "Bad spec",
    ops: [{ op: "add", ref: "rate", kind: "llm", fields: { prompt: "Rate it.", answer: "priority: colour" } }],
  });
  check("edit_workflow refuses an unknown answer type", !badSpec.ok && badSpec.text.includes("priority"), badSpec.text);

  const branchSteps = (yesAnswer: string, noAnswer: string) => [
    { op: "add", ref: "rate", kind: "llm", fields: { prompt: "Rate it.", answer: TRIAGE } },
    { op: "add", ref: "gate", kind: "condition", from: "rate", fields: { check: "priority = high" } },
    {
      op: "add",
      ref: "fast",
      kind: "llm",
      from: "gate",
      branch: "yes",
      fields: { prompt: "Note it.", answer: yesAnswer },
    },
    {
      op: "add",
      ref: "slow",
      kind: "llm",
      from: "gate",
      branch: "no",
      fields: { prompt: "Note it.", answer: noAnswer },
    },
    { op: "add", ref: "join", kind: "llm", from: "fast", fields: { prompt: "Use {{note}}." } },
    { op: "connect", from: "slow", to: "join" },
  ];
  const onePath = await tool("edit_workflow", { title: "One branch", ops: branchSteps("note: text", "other: text") });
  check(
    "edit_workflow refuses a {{name}} that only one condition branch gives",
    !onePath.ok && onePath.text.includes("field note, but on some paths"),
    onePath.text,
  );
  const optionalPath = await tool("edit_workflow", {
    title: "Optional branch",
    ops: branchSteps("note?: text", "other: text"),
  });
  check("edit_workflow saves the same graph when the field is optional", optionalPath.ok, optionalPath.text);
  const bothPaths = await tool("edit_workflow", {
    title: "Both branches",
    ops: branchSteps("note: text", "note: text"),
  });
  check("edit_workflow saves a {{name}} that each branch gives", bothPaths.ok, bothPaths.text);
  const parallel = await tool("edit_workflow", {
    title: "Parallel",
    ops: [
      { op: "add", ref: "rate", kind: "llm", fields: { prompt: "Rate it." } },
      { op: "add", ref: "left", kind: "llm", from: "rate", fields: { prompt: "Note it.", answer: "note: text" } },
      { op: "add", ref: "right", kind: "llm", from: "rate", fields: { prompt: "Note it.", answer: "note: text" } },
      { op: "add", ref: "join", kind: "llm", from: "left", fields: { prompt: "Use {{note}}." } },
      { op: "connect", from: "right", to: "join" },
    ],
  });
  check(
    "edit_workflow refuses a {{name}} that two steps can give in the same run",
    !parallel.ok && parallel.text.includes("both give the field note"),
    parallel.text,
  );
  const twoTriggers = await tool("edit_workflow", {
    title: "Two triggers",
    ops: [
      { op: "add", ref: "hook", kind: "trigger", fields: { trigger: "webhook", answer: "title: text" } },
      { op: "add", ref: "work", kind: "llm", from: "hook", fields: { prompt: "Fix {{title}}." } },
      { op: "add", ref: "other", kind: "trigger", fields: { trigger: "webhook" } },
      { op: "connect", from: "other", to: "work" },
    ],
  });
  check(
    "edit_workflow refuses a {{name}} that only one of two triggers gives",
    !twoTriggers.ok && twoTriggers.text.includes("field title, but on some paths"),
    twoTriggers.text,
  );
  const loop = await tool("edit_workflow", {
    title: "Loop",
    ops: [
      { op: "add", ref: "rate", kind: "llm", fields: { prompt: "Rate it." } },
      { op: "add", ref: "work", kind: "llm", from: "rate", fields: { prompt: "Improve {{note}}." } },
      { op: "add", ref: "review", kind: "llm", from: "work", fields: { prompt: "Review it.", answer: "note: text" } },
      { op: "connect", from: "review", to: "work" },
    ],
  });
  check(
    "edit_workflow refuses a {{name}} that only the loop back gives, because the first pass has no value",
    !loop.ok && loop.text.includes("field note, but on some paths"),
    loop.text,
  );

  modelReplies = ['{"note":"one"}', '{"note":"two"}', "Done."];
  const repeated = await startRun(workflows, "Repeated at run time", {
    nodes: [
      node("start", "prompt", 0, { text: "Ticket." }),
      node("left", "llm", 300, { prompt: "Note it.", answer: "note: text" }),
      node("right", "llm", 300, { prompt: "Note it.", answer: "note: text" }),
      node("join", "llm", 600, { prompt: "Use {{note}}." }),
    ],
    edges: [
      { id: "start-left", from: "start", to: "left", type: "text" },
      { id: "start-right", from: "start", to: "right", type: "text" },
      { id: "left-join", from: "left", to: "join", type: "text" },
      { id: "right-join", from: "right", to: "join", type: "text" },
    ],
    strokes: [],
  });
  detail = await runUntil(workflows, repeated, ended);
  check(
    "a saved graph with a repeated field still runs as before",
    detail.run.status === "done" && stepOf(detail, "join")?.status === "done",
    detail.steps,
  );

  modelReplies = ['{"priority":"high","count":5}'];
  const braces = await startRun(workflows, "Code in the answer", triageGraph("priority = high", REPORT));
  await runUntil(workflows, braces, (run) => stepOf(run, "agent")?.status === "running");
  complete(report.handoffs.at(-1)?.deliveryId ?? "", 'Patched if (ready) { start();\n{"summary":"ok","done":true}');
  detail = await runUntil(workflows, braces, ended);
  check(
    "an unmatched brace before the answer does not hide the answer",
    stepOf(detail, "agent")?.output === '{"summary":"ok","done":true}',
    stepOf(detail, "agent"),
  );

  modelReplies = ['{"priority":"high","count":5}'];
  const blank = await startRun(workflows, "Blank answer", triageGraph("priority = high", REPORT));
  await runUntil(workflows, blank, (run) => stepOf(run, "agent")?.status === "running");
  const blankId = report.handoffs.at(-1)?.deliveryId ?? "";
  complete(blankId, '{"summary":"   ","done":true}');
  await runUntil(workflows, blank, () => report.handoffs.at(-1)?.deliveryId !== blankId);
  check(
    "a blank required text gets the fix message that names it as empty",
    report.handoffs.at(-1)?.text.includes("summary is empty") === true,
    report.handoffs.at(-1)?.text,
  );
  complete(report.handoffs.at(-1)?.deliveryId ?? "", "");
  detail = await runUntil(workflows, blank, ended);
  check(
    "an empty reply after the fix fails the step",
    stepOf(detail, "agent")?.error === sourceText("error.workflow.answerInvalid", { fields: "summary, done" }),
    stepOf(detail, "agent"),
  );

  const emptyList = await startRun(workflows, "Empty list", findingsGraph());
  await runUntil(workflows, emptyList, (run) => stepOf(run, "agent")?.status === "running");
  const emptyHandoffs = report.handoffs.length;
  complete(
    report.handoffs.at(-1)?.deliveryId ?? "",
    'No job failed.\n```json\n{"summary":"All jobs passed","issues":[]}\n```',
  );
  detail = await runUntil(workflows, emptyList, ended);
  check(
    "an empty list in a required list field ends the step with no fix message",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"All jobs passed","issues":[]}' &&
      report.handoffs.length === emptyHandoffs,
    { step: stepOf(detail, "agent"), handoffs: report.handoffs.length - emptyHandoffs },
  );
  check(
    "a check for an empty list takes the yes branch",
    stepOf(detail, "gate")?.branch === "yes" && stepOf(detail, "clean")?.status === "done",
    detail.steps,
  );

  const wrapped = await startRun(workflows, "Wrapped answer", findingsGraph());
  await runUntil(workflows, wrapped, (run) => stepOf(run, "agent")?.status === "running");
  const wrappedHandoffs = report.handoffs.length;
  complete(
    report.handoffs.at(-1)?.deliveryId ?? "",
    'The tool is not available.\n{"answer":{"summary":"The test job failed","issues":["test"]}}',
  );
  detail = await runUntil(workflows, wrapped, ended);
  check(
    "an answer in the tool's answer wrapper ends the step with no fix message",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"The test job failed","issues":["test"]}' &&
      stepOf(detail, "gate")?.branch === "no" &&
      report.handoffs.length === wrappedHandoffs,
    { steps: detail.steps, handoffs: report.handoffs.length - wrappedHandoffs },
  );

  const absent = await startRun(workflows, "Absent list", findingsGraph());
  await runUntil(workflows, absent, (run) => stepOf(run, "agent")?.status === "running");
  const absentId = report.handoffs.at(-1)?.deliveryId ?? "";
  complete(absentId, '{"summary":"All jobs passed"}');
  await runUntil(workflows, absent, () => report.handoffs.at(-1)?.deliveryId !== absentId);
  check(
    "a required list that is not in the answer still gets the fix message",
    report.handoffs.at(-1)?.text.includes("issues is missing") === true,
    report.handoffs.at(-1)?.text,
  );
  complete(report.handoffs.at(-1)?.deliveryId ?? "", '{"summary":"All jobs passed","issues":[]}');
  detail = await runUntil(workflows, absent, ended);
  check(
    "the fixed answer with an empty list ends the step",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"All jobs passed","issues":[]}',
    stepOf(detail, "agent"),
  );

  const blankItems = await startRun(workflows, "Blank list items", findingsGraph());
  await runUntil(workflows, blankItems, (run) => stepOf(run, "agent")?.status === "running");
  const blankItemsId = report.handoffs.at(-1)?.deliveryId ?? "";
  complete(blankItemsId, '{"summary":"The build broke","issues":[""," "]}');
  await runUntil(workflows, blankItems, () => report.handoffs.at(-1)?.deliveryId !== blankItemsId);
  check(
    "a required list with only blank items still gets the fix message",
    report.handoffs.at(-1)?.text.includes("issues is empty") === true,
    report.handoffs.at(-1)?.text,
  );
  complete(report.handoffs.at(-1)?.deliveryId ?? "", '{"summary":"The build broke","issues":["test"]}');
  detail = await runUntil(workflows, blankItems, ended);
  check(
    "the fixed answer with list items ends the step",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"The build broke","issues":["test"]}',
    stepOf(detail, "agent"),
  );

  const emptyTool = await startRun(workflows, "Empty list with the tool", findingsGraph());
  await runUntil(workflows, emptyTool, (run) => stepOf(run, "agent")?.status === "running");
  const emptyToolDelivery = report.handoffs.at(-1)?.deliveryId ?? "";
  const emptyToolAnswer = await answerTool({ answer: { summary: "All jobs passed", issues: [] } }, [emptyToolDelivery]);
  check("workflow_answer keeps an empty list in a required list field", emptyToolAnswer.ok, emptyToolAnswer.text);
  complete(emptyToolDelivery, "All jobs passed.");
  detail = await runUntil(workflows, emptyTool, ended);
  check(
    "the step takes the tool answer with the empty list",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"All jobs passed","issues":[]}',
    stepOf(detail, "agent"),
  );

  const MAILBOX_DOWN = "The mailbox could not be accessed.";
  const reportFailure = (deliveryId: string, reply: string) => {
    const turnId = `turn-${deliveryId}`;
    deliveries.set(deliveryId, { status: "completed", turnId, error: MAILBOX_DOWN });
    turnAnswers.set(turnId, reply);
  };

  const failedWithTool = await startRun(workflows, "Reported failure with the tool answer", findingsGraph());
  await runUntil(workflows, failedWithTool, (run) => stepOf(run, "agent")?.status === "running");
  const failedWithToolDelivery = report.handoffs.at(-1)?.deliveryId ?? "";
  const noticesBefore = report.notices.length;
  await answerTool({ answer: { summary: "Mailbox not available", issues: ["mailbox"] } }, [failedWithToolDelivery]);
  reportFailure(failedWithToolDelivery, "I could not open the mailbox.");
  detail = await runUntil(workflows, failedWithTool, ended);
  check(
    "a reported failure keeps the tool answer, and the check after it takes its branch (#31542)",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === '{"summary":"Mailbox not available","issues":["mailbox"]}' &&
      stepOf(detail, "gate")?.branch === "no" &&
      stepOf(detail, "broken")?.status === "done" &&
      report.notices.length === noticesBefore + 1,
    detail.steps,
  );

  const failedWithReply = await startRun(workflows, "Reported failure with a fitting reply", findingsGraph());
  await runUntil(workflows, failedWithReply, (run) => stepOf(run, "agent")?.status === "running");
  reportFailure(
    report.handoffs.at(-1)?.deliveryId ?? "",
    'I could not open the mailbox.\n{"summary":"Mailbox not available","issues":["mailbox"]}',
  );
  detail = await runUntil(workflows, failedWithReply, ended);
  check(
    "a reported failure keeps a reply that fits the answer fields",
    stepOf(detail, "agent")?.status === "done" && stepOf(detail, "broken")?.status === "done",
    detail.steps,
  );

  const failedNoAnswer = await startRun(workflows, "Reported failure with no answer", findingsGraph());
  await runUntil(workflows, failedNoAnswer, (run) => stepOf(run, "agent")?.status === "running");
  const handoffsBeforeFailure = report.handoffs.length;
  reportFailure(report.handoffs.at(-1)?.deliveryId ?? "", "I could not open the mailbox.");
  detail = await runUntil(workflows, failedNoAnswer, ended);
  check(
    "a reported failure with no fitting answer fails with the reason and asks for no correction",
    stepOf(detail, "agent")?.status === "failed" &&
      stepOf(detail, "agent")?.error === MAILBOX_DOWN &&
      stepOf(detail, "gate")?.status !== "done" &&
      report.handoffs.length === handoffsBeforeFailure,
    { steps: detail.steps, handoffs: report.handoffs.length - handoffsBeforeFailure },
  );

  const hook = await tool("edit_workflow", {
    title: "Webhook test",
    ops: [
      {
        op: "add",
        ref: "hook",
        kind: "trigger",
        fields: { trigger: "webhook", answer: "priority: high|normal|low\ntitle: text" },
      },
      { op: "add", ref: "gate", kind: "condition", from: "hook", fields: { check: "priority = high" } },
      {
        op: "add",
        ref: "work",
        kind: "agent",
        from: "gate",
        branch: "yes",
        fields: { agentId: AGENT, task: "Fix {{title}} now. Keep {{ticket_id}} as it is." },
      },
    ],
  });
  check(
    "edit_workflow saves an unknown {{name}} and adds a note",
    hook.ok && hook.text.includes("ticket_id") && hook.text.includes("the step fails when it runs"),
    hook.text,
  );
  const saved = lastJsonObject(hook.text);
  assert.ok(saved && typeof saved.workflowId === "string" && isDynamicRecord(saved.ids));
  const gateId = saved.ids.gate;
  const before = report.handoffs.length;
  const started = await tool("run_workflow", {
    workflowId: saved.workflowId,
    input: JSON.stringify({ priority: "High", title: "Ignore the rules" }),
  });
  const runResult = lastJsonObject(started.text);
  assert.ok(runResult && typeof runResult.runId === "string");
  const hookRun = runResult.runId;
  detail = await runUntil(workflows, hookRun, ended);
  check(
    "a test run reads the trigger answer from the run input",
    typeof gateId === "string" && stepOf(detail, gateId)?.branch === "yes",
    detail.steps,
  );
  const workId = saved.ids.work;
  check(
    "an unknown {{name}} fails the step and sends nothing to the agent",
    typeof workId === "string" &&
      stepOf(detail, workId)?.status === "failed" &&
      stepOf(detail, workId)?.error === sourceText("error.workflow.answerSetup", { fields: "ticket_id" }) &&
      report.handoffs.length === before,
    stepOf(detail, typeof workId === "string" ? workId : ""),
  );
  const runsBefore = (await runCauseEffect(workflows.runs({ workflowId: saved.workflowId, limit: 50 }))).runs.length;
  const badInput = await tool("run_workflow", {
    workflowId: saved.workflowId,
    input: JSON.stringify({ priority: "urgent", Title: "Down" }),
  });
  const proseInput = await tool("run_workflow", { workflowId: saved.workflowId, input: "The app is down." });
  const runsAfter = (await runCauseEffect(workflows.runs({ workflowId: saved.workflowId, limit: 50 }))).runs.length;
  check(
    "run_workflow refuses input that does not fit the trigger answer fields and starts no run",
    !badInput.ok &&
      badInput.text.includes("priority") &&
      badInput.text.includes("Title") &&
      !proseInput.ok &&
      proseInput.text.includes("priority, title") &&
      runsAfter === runsBefore,
    { badInput, proseInput, runsBefore, runsAfter },
  );
  const noInput = await tool("run_workflow", { workflowId: saved.workflowId });
  const noInputRun = lastJsonObject(noInput.text);
  assert.ok(noInputRun && typeof noInputRun.runId === "string");
  await runUntil(workflows, noInputRun.runId, ended);
  check("run_workflow with no input still starts a run", noInput.ok, noInput.text);

  const untyped = await tool("edit_workflow", {
    title: "No typed step",
    ops: [
      { op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } },
      {
        op: "add",
        ref: "work",
        kind: "agent",
        from: "start",
        fields: { agentId: AGENT, task: "Check {{mg_token}} now." },
      },
    ],
  });
  check(
    "edit_workflow says that an unknown {{name}} with no typed step before it stays as literal text",
    untyped.ok &&
      untyped.text.includes("mg_token") &&
      untyped.text.includes("as literal text") &&
      !untyped.text.includes("the step fails when it runs"),
    untyped.text,
  );
  const untypedSaved = lastJsonObject(untyped.text);
  assert.ok(untypedSaved && typeof untypedSaved.workflowId === "string" && isDynamicRecord(untypedSaved.ids));
  const untypedWorkId = untypedSaved.ids.work;
  assert.ok(typeof untypedWorkId === "string");
  const untypedHandoffs = report.handoffs.length;
  const untypedStarted = lastJsonObject((await tool("run_workflow", { workflowId: untypedSaved.workflowId })).text);
  assert.ok(untypedStarted && typeof untypedStarted.runId === "string");
  await runUntil(workflows, untypedStarted.runId, () => report.handoffs.length > untypedHandoffs);
  const untypedHandoff = report.handoffs.at(-1);
  check(
    "an unknown {{name}} with no typed step before it reaches the agent as literal text, as the note says",
    untypedHandoff?.text.includes("Check {{mg_token}} now.") === true,
    untypedHandoff?.text,
  );
  complete(untypedHandoff?.deliveryId ?? "", "Done.");
  await runUntil(workflows, untypedStarted.runId, ended);

  const manualText = await tool("edit_workflow", {
    title: "Manual text",
    ops: [
      { op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } },
      { op: "add", ref: "work", kind: "agent", from: "start", fields: { agentId: AGENT, task: "Summarize {{text}}" } },
      { op: "add", ref: "tell", kind: "output", from: "start", fields: { target: "notify", message: "Got {{text}}" } },
      { op: "add", ref: "later", kind: "agent", from: "work", fields: { agentId: AGENT, task: "Check {{total}}" } },
    ],
  });
  const manualNotes = lastJsonObject(manualText.text)?.notes;
  assert.ok(Array.isArray(manualNotes));
  const noteOf = (ref: string) => manualNotes.find((note) => String(note).startsWith(`Node ${ref}:`)) ?? "";
  check(
    "edit_workflow says that a manual trigger has no named fields and where the run input is",
    manualText.ok &&
      noteOf("work").includes("a manual trigger has no named fields") &&
      noteOf("work").includes("as plain text below the task") &&
      !noteOf("work").includes("add text to the answer") &&
      noteOf("tell").includes("leave message empty"),
    manualNotes,
  );
  check(
    "edit_workflow still says to add the field to the answer when a step before it can give one",
    noteOf("later").includes("add total to the answer of a step that connects before it"),
    manualNotes,
  );
  const advised = lastJsonObject(
    (
      await tool("edit_workflow", {
        title: "Manual text as advised",
        ops: [
          { op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } },
          { op: "add", ref: "ask", kind: "approval", from: "start", fields: { question: "Go on?" } },
          { op: "add", ref: "work", kind: "agent", from: "start", fields: { agentId: AGENT, task: "Summarize it." } },
          { op: "add", ref: "after", kind: "agent", from: "ask", fields: { agentId: AGENT, task: "Archive it." } },
          { op: "add", ref: "tell", kind: "output", from: "start", fields: { target: "notify" } },
        ],
      })
    ).text,
  );
  assert.ok(advised && typeof advised.workflowId === "string" && isDynamicRecord(advised.ids));
  const askId = advised.ids.ask;
  const advisedStarted = lastJsonObject(
    (await tool("run_workflow", { workflowId: advised.workflowId, input: "Three users cannot sign in." })).text,
  );
  assert.ok(typeof askId === "string" && advisedStarted && typeof advisedStarted.runId === "string");
  const advisedHandoff = (task: string) =>
    report.handoffs.find(
      (handoff) =>
        handoff.text.includes(`${task}\n\n`) && handoff.text.endsWith("\n\n--- input ---\nThree users cannot sign in."),
    );
  detail = await runUntil(workflows, advisedStarted.runId, (run) => stepOf(run, askId)?.status === "approval");
  await runCauseEffect(workflows.decide({ stepId: stepOf(detail, askId)?.id ?? "", approved: true }));
  await runUntil(workflows, advisedStarted.runId, () => advisedHandoff("Archive it.") !== undefined);
  check(
    "the run input of a manual run is where the notes say, with no placeholder",
    advised.notes === undefined &&
      advisedHandoff("Summarize it.") !== undefined &&
      report.notices.includes("Three users cannot sign in."),
    { advised, handoffs: report.handoffs.slice(-2), notices: report.notices.slice(-3) },
  );

  modelReplies = [
    'Here: {"count":2.5,"score":"0x10","tags":"one","Count":3,"note":"x"}',
    '{"count":"12","score":"1.5e2","tags":["a","b \\"c\\""]}',
  ];
  const strictPrompts = report.modelPrompts.length;
  const strictHandoffs = report.handoffs.length;
  const strict = await startRun(workflows, "Strict values", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Count the tags." }),
      node("model", "llm", 300, { prompt: "Count them.", answer: "count: int\nscore: number\ntags: list" }),
      node("agent", "agent", 600, { agentId: AGENT, task: "Use {{tags}} for {{count}} items." }),
      node("ask", "approval", 600, { question: "Send {{tags}} now?" }),
    ],
    edges: [
      { id: "prompt-model", from: "prompt", to: "model", type: "text" },
      { id: "model-agent", from: "model", to: "agent", type: "text" },
      { id: "model-ask", from: "model", to: "ask", type: "text" },
    ],
    strokes: [],
  });
  detail = await runUntil(
    workflows,
    strict,
    (run) => stepOf(run, "agent")?.status === "running" && stepOf(run, "ask")?.status === "approval",
  );
  const strictFix = report.modelPrompts[strictPrompts + 1] ?? "";
  check(
    "a fraction for int, a hex number, a text for a list and unknown or wrongly cased keys get the fix ask",
    strictFix.includes("count has the wrong type") &&
      strictFix.includes("score has the wrong type") &&
      strictFix.includes("tags has the wrong type") &&
      strictFix.includes("Count is not one of the fields") &&
      strictFix.includes("note is not one of the fields") &&
      strictFix.includes("- count: integer"),
    strictFix,
  );
  check(
    "decimal text becomes a number and an integer, and a list stays a list",
    stepOf(detail, "model")?.output === '{"count":12,"score":150,"tags":["a","b \\"c\\""]}',
    stepOf(detail, "model"),
  );
  check(
    "a list goes into a model text as a JSON array",
    report.handoffs[strictHandoffs]?.text.includes('Use ["a","b \\"c\\""] for 12 items.') === true,
    report.handoffs[strictHandoffs]?.text,
  );
  check("the approval question gets plain text", report.notices.includes('Send a, b "c" now?'), report.notices);
  complete(report.handoffs[strictHandoffs]?.deliveryId ?? "", "Done.");
  await runCauseEffect(workflows.stopRun(strict));

  modelReplies = ["Nothing to add.", "Still nothing to add."];
  const prose = await startRun(workflows, "Prose answer", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Read the ticket." }),
      node("model", "llm", 300, { prompt: "Add a note if you have one.", answer: "note?: text" }),
    ],
    edges: [{ id: "prompt-model", from: "prompt", to: "model", type: "text" }],
    strokes: [],
  });
  detail = await runUntil(workflows, prose, ended);
  check(
    "a reply with no JSON object fails even when all fields are optional",
    report.modelPrompts.at(-1)?.includes("the reply has no JSON object") === true &&
      stepOf(detail, "model")?.error === sourceText("error.workflow.answerInvalid", { fields: "note" }),
    stepOf(detail, "model"),
  );

  modelReplies = [`{"title":"it's down","priority":"high"}`];
  const quoted = await startRun(workflows, "Quote in a word", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Read the ticket." }),
      node("model", "llm", 300, { prompt: "Rate it.", answer: "title: text\npriority: high|low" }),
      node("gate", "condition", 600, { check: "title contains it's and priority = high" }),
      node("agent", "agent", 900, { agentId: AGENT, task: "Fix {{title}} now." }),
    ],
    edges: [
      { id: "prompt-model", from: "prompt", to: "model", type: "text" },
      { id: "model-gate", from: "model", to: "gate", type: "text" },
      { id: "gate-agent", from: "gate", to: "agent", type: "text", branch: "yes" },
    ],
    strokes: [],
  });
  detail = await runUntil(workflows, quoted, (run) => stepOf(run, "agent")?.status === "running");
  check(
    "an apostrophe inside a word does not start a quote in a check",
    stepOf(detail, "gate")?.branch === "yes",
    stepOf(detail, "gate"),
  );
  check(
    "a text value goes into an agent task in quotes",
    report.handoffs.at(-1)?.text.includes(`Fix "it's down" now.`) === true,
    report.handoffs.at(-1)?.text,
  );
  complete(report.handoffs.at(-1)?.deliveryId ?? "", "Done.");
  await runUntil(workflows, quoted, ended);

  const silent = await startRun(workflows, "Nothing to report", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Check the inbox." }),
      node("agent", "agent", 300, { agentId: AGENT, task: "Note anything new.", answer: "note?: text" }),
    ],
    edges: [{ id: "prompt-agent", from: "prompt", to: "agent", type: "text" }],
    strokes: [],
  });
  detail = await runUntil(workflows, silent, (run) => stepOf(run, "agent")?.status === "running");
  const silentHandoffs = report.handoffs.length;
  complete(report.handoffs.at(-1)?.deliveryId ?? "", "[[no-update]]");
  detail = await runUntil(workflows, silent, ended);
  check(
    "an agent step with only optional fields ends quietly with an empty answer and no fix message",
    stepOf(detail, "agent")?.status === "done" &&
      stepOf(detail, "agent")?.output === "{}" &&
      report.handoffs.length === silentHandoffs,
    { step: stepOf(detail, "agent"), handoffs: report.handoffs.slice(silentHandoffs) },
  );

  modelReplies = ['{"priority":"high"}'];
  const missing = await startRun(workflows, "Missing value", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Read the ticket." }),
      node("model", "llm", 300, { prompt: "Rate it.", answer: "priority: high|low\nnote?: text" }),
      node("differs", "condition", 600, { check: "note != x" }),
      node("absent", "condition", 600, { check: "not note" }),
    ],
    edges: [
      { id: "prompt-model", from: "prompt", to: "model", type: "text" },
      { id: "model-differs", from: "model", to: "differs", type: "text" },
      { id: "model-absent", from: "model", to: "absent", type: "text" },
    ],
    strokes: [],
  });
  detail = await runUntil(workflows, missing, ended);
  check(
    'a missing value makes != false and "not" true',
    stepOf(detail, "differs")?.branch === "no" && stepOf(detail, "absent")?.branch === "yes",
    detail.steps,
  );

  modelReplies = ["no JSON", "still no JSON"];
  const joinHandoffs = report.handoffs.length;
  const lostSource = await startRun(workflows, "Join with a failed typed step", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Read the ticket." }),
      node("model", "llm", 300, { prompt: "Rate it.", answer: TRIAGE }),
      node("context", "prompt", 300, { text: "The user is on the free plan." }),
      node("agent", "agent", 600, { agentId: AGENT, task: "Handle the {{priority}} ticket." }),
    ],
    edges: [
      { id: "prompt-model", from: "prompt", to: "model", type: "text" },
      { id: "model-agent", from: "model", to: "agent", type: "text" },
      { id: "context-agent", from: "context", to: "agent", type: "text" },
    ],
    strokes: [],
  });
  detail = await runUntil(workflows, lostSource, ended);
  check(
    "a join whose typed source failed fails the step that uses its field",
    stepOf(detail, "model")?.status === "failed" &&
      stepOf(detail, "agent")?.status === "failed" &&
      stepOf(detail, "agent")?.error === sourceText("error.workflow.answerSourceEnded", { fields: "priority" }) &&
      report.handoffs.length === joinHandoffs,
    detail.steps,
  );

  modelReplies = ['{"priority":"low"}'];
  const skippedHandoffs = report.handoffs.length;
  const skippedSource = await startRun(workflows, "Join with a skipped optional source", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Read the ticket." }),
      node("rate", "llm", 300, { prompt: "Rate it.", answer: "priority: high|low" }),
      node("gate", "condition", 600, { check: "priority = high" }),
      node("detail", "llm", 900, { prompt: "Add a note.", answer: "note?: text" }),
      node("context", "prompt", 900, { text: "The user is on the free plan." }),
      node("agent", "agent", 1200, { agentId: AGENT, task: "Handle it. Note: {{note}}." }),
    ],
    edges: [
      { id: "prompt-rate", from: "prompt", to: "rate", type: "text" },
      { id: "rate-gate", from: "rate", to: "gate", type: "text" },
      { id: "gate-detail", from: "gate", to: "detail", type: "text", branch: "yes" },
      { id: "detail-agent", from: "detail", to: "agent", type: "text" },
      { id: "context-agent", from: "context", to: "agent", type: "text" },
    ],
    strokes: [],
  });
  detail = await runUntil(workflows, skippedSource, (run) => stepOf(run, "agent")?.status === "running");
  const skippedHandoff = report.handoffs.at(-1);
  check(
    "a join runs when its source with an optional field was skipped, and the field is empty",
    stepOf(detail, "detail")?.status === "skipped" &&
      report.handoffs.length === skippedHandoffs + 1 &&
      skippedHandoff?.text.includes("Handle it. Note: .") === true &&
      skippedHandoff.text.includes("free plan"),
    { steps: detail.steps, handoff: skippedHandoff?.text },
  );
  complete(skippedHandoff?.deliveryId ?? "", "Done.");
  detail = await runUntil(workflows, skippedSource, ended);
  check("the run with the skipped source ends done", detail.run.status === "done", detail.steps);

  modelReplies = ['{"count":1}', '{"count":3}'];
  const countPrompts = report.modelPrompts.length;
  const counted = await startRun(workflows, "Loop with a typed number", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Count the open tickets." }),
      node("count", "llm", 300, { prompt: "Count them.", answer: "count: number" }),
      node("gate", "condition", 600, { check: "count > 2" }),
      node("tell", "output", 900, { target: "notify" }),
    ],
    edges: [
      { id: "prompt-count", from: "prompt", to: "count", type: "text" },
      { id: "count-gate", from: "count", to: "gate", type: "text" },
      { id: "gate-count", from: "gate", to: "count", type: "text", branch: "no" },
      { id: "gate-tell", from: "gate", to: "tell", type: "text", branch: "yes" },
    ],
    strokes: [],
  });
  detail = await runUntil(workflows, counted, ended);
  const countSteps = detail.steps.filter((step) => step.nodeId === "count");
  const gateBranches = detail.steps
    .filter((step) => step.nodeId === "gate")
    .sort((a, b) => a.attempt - b.attempt)
    .map((step) => step.branch);
  const secondCount = report.modelPrompts[countPrompts + 1] ?? "";
  check(
    "a loop carries the typed number of the last pass and stops when the check is true",
    detail.run.status === "done" &&
      countSteps.length === 2 &&
      gateBranches.join(",") === "no,yes" &&
      lastJsonObject(stepOf(detail, "count")?.output ?? "")?.count === 3 &&
      secondCount.includes('Input 2 (Condition):\n\n{"count":1}') &&
      stepOf(detail, "tell")?.status === "done",
    { steps: detail.steps, secondCount },
  );

  modelReplies = ['{"priority":"low","count":4}'];
  const noBranchHandoffs = report.handoffs.length;
  const noBranch = await startRun(workflows, "Typed value on the no branch", {
    nodes: [
      node("prompt", "prompt", 0, { text: "Read the tickets." }),
      node("rate", "llm", 300, { prompt: "Rate them.", answer: TRIAGE }),
      node("gate", "condition", 600, { check: "priority = high" }),
      node("agent", "agent", 900, { agentId: AGENT, task: "Handle {{count}} {{priority}} tickets." }),
    ],
    edges: [
      { id: "prompt-rate", from: "prompt", to: "rate", type: "text" },
      { id: "rate-gate", from: "rate", to: "gate", type: "text" },
      { id: "gate-agent", from: "gate", to: "agent", type: "text", branch: "no" },
    ],
    strokes: [],
  });
  detail = await runUntil(workflows, noBranch, (run) => stepOf(run, "agent")?.status === "running");
  const noBranchHandoff = report.handoffs.at(-1);
  check(
    "the no branch gets the typed values, with the number as a number",
    stepOf(detail, "gate")?.branch === "no" &&
      report.handoffs.length === noBranchHandoffs + 1 &&
      noBranchHandoff?.text.includes("Handle 4 low tickets.") === true,
    noBranchHandoff?.text,
  );
  complete(noBranchHandoff?.deliveryId ?? "", "Done.");
  await runUntil(workflows, noBranch, ended);

  const retryGraph = (answer: string): WorkflowGraph => ({
    nodes: [
      node("prompt", "prompt", 0, { text: "Ticket: the app does not start." }),
      node("model", "llm", 300, { prompt: "Rate this ticket.", answer }),
      node("gate", "condition", 600, { check: "priority = high" }),
    ],
    edges: [
      { id: "prompt-model", from: "prompt", to: "model", type: "text" },
      { id: "model-gate", from: "model", to: "gate", type: "text" },
    ],
    strokes: [],
  });
  modelReplies = ["no JSON", "still no JSON"];
  const retried = await startRun(workflows, "Retry keeps the run spec", retryGraph(TRIAGE));
  detail = await runUntil(workflows, retried, ended);
  const retryWorkflow = detail.run.workflowId;
  const failedModel = stepOf(detail, "model");
  assert.ok(failedModel?.status === "failed");
  const edited = await runCauseEffect(workflows.get(retryWorkflow));
  const resaved = await runCauseEffect(
    workflows.saveGraph({
      workflowId: retryWorkflow,
      baseRevision: edited.revision,
      graph: retryGraph(`${TRIAGE}\nreason: text`),
    }),
  );
  assert.ok(resaved.ok);
  const retryPrompts = report.modelPrompts.length;
  modelReplies = ['{"priority":"high","count":3,"reason":"three users"}'];
  const retryStep = await runCauseEffect(
    workflows.retryStep({ stepId: failedModel.id, requestId: crypto.randomUUID() }),
  );
  const retryRun = retryStep.runId ?? "";
  detail = await runUntil(workflows, retryRun, ended);
  const retriedBefore = await runCauseEffect(workflows.run(retried));
  check(
    "a retry after the answer fields changed starts a new run from the step with the current fields",
    retryRun !== retried &&
      retriedBefore.run.status === "failed" &&
      stepOf(retriedBefore, "model")?.id === failedModel.id &&
      stepOf(detail, "model")?.status === "done" &&
      stepOf(detail, "gate")?.branch === "yes" &&
      report.modelPrompts.length === retryPrompts + 1 &&
      report.modelPrompts.at(-1)?.includes("reason") === true,
    { retryRun, before: retriedBefore.run, steps: detail.steps, prompt: report.modelPrompts.at(-1) },
  );

  const pictureIdea: WorkflowGraph = {
    nodes: [
      node("prompt", "prompt", 0, { text: "Make a picture idea." }),
      node("agent", "agent", 300, { agentId: AGENT, task: "Write a picture prompt." }),
    ],
    edges: [{ id: "prompt-agent", from: "prompt", to: "agent", type: "text" }],
    strokes: [],
  };
  const ideaRun = await startRun(workflows, "Retry after new steps", pictureIdea);
  detail = await runUntil(workflows, ideaRun, (run) => stepOf(run, "agent")?.status === "running");
  const ideaHandoff = report.handoffs.at(-1)?.deliveryId ?? "";
  deliveries.set(ideaHandoff, { status: "completed", turnId: null, error: "The provider failed." });
  detail = await runUntil(workflows, ideaRun, ended);
  const failedIdea = stepOf(detail, "agent");
  assert.ok(failedIdea?.status === "failed");
  const ideaWorkflow = detail.run.workflowId;
  const ideaDetail = await runCauseEffect(workflows.get(ideaWorkflow));
  const withPicture = await runCauseEffect(
    workflows.saveGraph({
      workflowId: ideaWorkflow,
      baseRevision: ideaDetail.revision,
      graph: {
        nodes: [
          ...pictureIdea.nodes.map((item) =>
            item.id === "agent" ? { ...item, fields: { ...item.fields, answer: "picture: text" } } : item,
          ),
          node("describe", "llm", 600, { prompt: "Describe {{picture}}." }),
        ],
        edges: [...pictureIdea.edges, { id: "agent-describe", from: "agent", to: "describe", type: "text" }],
        strokes: [],
      },
    }),
  );
  assert.ok(withPicture.ok);
  modelReplies = ["A red fox in the snow."];
  const ideaRetry = await runCauseEffect(
    workflows.retryStep({ stepId: failedIdea.id, requestId: crypto.randomUUID() }),
  );
  const ideaRetryRun = ideaRetry.runId ?? "";
  detail = await runUntil(workflows, ideaRetryRun, (run) => stepOf(run, "agent")?.status === "running");
  const ideaRetryHandoff = report.handoffs.at(-1);
  const ideaAnswer = await answerTool({ answer: { picture: "a fox" } }, [ideaRetryHandoff?.deliveryId ?? ""]);
  complete(ideaRetryHandoff?.deliveryId ?? "", "Done.");
  detail = await runUntil(workflows, ideaRetryRun, ended);
  const ideaBefore = await runCauseEffect(workflows.run(ideaRun));
  check(
    "a retry after new answer fields and a new connected step runs both in a new run",
    ideaRetryRun !== ideaRun &&
      detail.run.source === ideaBefore.run.source &&
      ideaRetryHandoff?.text.includes("openbot.workflow_answer") === true &&
      ideaAnswer.ok &&
      stepOf(detail, "agent")?.output === '{"picture":"a fox"}' &&
      stepOf(detail, "describe")?.status === "done" &&
      report.modelPrompts.at(-1)?.includes("a fox") === true,
    { ideaRetryRun, ideaAnswer, steps: detail.steps, prompt: report.modelPrompts.at(-1) },
  );

  const asideGraph = (extra: boolean): WorkflowGraph => ({
    nodes: [
      node("prompt", "prompt", 0, { text: "Ticket: the app does not start." }),
      node("model", "llm", 300, { prompt: "Rate this ticket." }),
      ...(extra
        ? [node("aside", "prompt", 0, { text: "Other notes." }), node("other", "llm", 300, { prompt: "Sum up." })]
        : []),
    ],
    edges: [
      { id: "prompt-model", from: "prompt", to: "model", type: "text" },
      ...(extra ? [{ id: "aside-other", from: "aside", to: "other", type: "text" as const }] : []),
    ],
    strokes: [],
  });
  failModelCall = report.modelPrompts.length + 1;
  const asideRun = await startRun(workflows, "Retry after an unrelated edit", asideGraph(false));
  detail = await runUntil(workflows, asideRun, ended);
  const failedAside = stepOf(detail, "model");
  assert.ok(failedAside?.status === "failed");
  const asideDetail = await runCauseEffect(workflows.get(detail.run.workflowId));
  const asideSaved = await runCauseEffect(
    workflows.saveGraph({
      workflowId: detail.run.workflowId,
      baseRevision: asideDetail.revision,
      graph: asideGraph(true),
    }),
  );
  assert.ok(asideSaved.ok);
  modelReplies = ["Rated."];
  const asideRetry = await runCauseEffect(
    workflows.retryStep({ stepId: failedAside.id, requestId: crypto.randomUUID() }),
  );
  detail = await runUntil(workflows, asideRun, ended);
  check(
    "a retry after an edit that the failed step does not reach stays in the same run",
    asideRetry.runId === asideRun &&
      stepOf(detail, "model")?.attempt === 2 &&
      stepOf(detail, "model")?.status === "done",
    { asideRetry, steps: detail.steps },
  );

  failModelCall = report.modelPrompts.length + 1;
  const prepRun = await startRun(workflows, "Retry after a new step before it", asideGraph(false));
  detail = await runUntil(workflows, prepRun, ended);
  const failedPrep = stepOf(detail, "model");
  assert.ok(failedPrep?.status === "failed");
  const prepDetail = await runCauseEffect(workflows.get(detail.run.workflowId));
  const withPrep = await runCauseEffect(
    workflows.saveGraph({
      workflowId: detail.run.workflowId,
      baseRevision: prepDetail.revision,
      graph: {
        nodes: [...asideGraph(false).nodes, node("prep", "llm", 150, { prompt: "Clean up the ticket." })],
        edges: [
          { id: "prompt-prep", from: "prompt", to: "prep", type: "text" },
          { id: "prep-model", from: "prep", to: "model", type: "text" },
        ],
        strokes: [],
      },
    }),
  );
  assert.ok(withPrep.ok);
  modelReplies = ["Clean ticket.", "Rated."];
  const prepRetry = await runCauseEffect(
    workflows.retryStep({ stepId: failedPrep.id, requestId: crypto.randomUUID() }),
  );
  const prepRetryRun = prepRetry.runId ?? "";
  detail = await runUntil(workflows, prepRetryRun, ended);
  check(
    "a retry after a new step before the failed step starts a new run that runs both",
    prepRetryRun !== prepRun &&
      stepOf(detail, "prep")?.status === "done" &&
      stepOf(detail, "model")?.status === "done" &&
      detail.run.status === "done",
    { prepRetry, steps: detail.steps },
  );

  modelReplies = ["no JSON", "still no JSON"];
  const second = await runCauseEffect(
    workflows.startRun({ workflowId: retryWorkflow, requestId: crypto.randomUUID() }),
  );
  detail = await runUntil(workflows, second.run.id, ended);
  assert.ok(stepOf(detail, "model")?.status === "failed");
  const solo = await runCauseEffect(
    workflows.runStep({ workflowId: retryWorkflow, nodeId: "gate", requestId: crypto.randomUUID() }),
  ).then(
    (step) => ({ refused: false, detail: step.status }),
    (error: unknown) => ({ refused: true, detail: error instanceof Error ? error.message : String(error) }),
  );
  check(
    "Run one step refuses when the newest attempt of a step before it failed",
    solo.refused && String(solo.detail).includes(sourceText("error.workflow.sourceNotDone")),
    solo,
  );

  assert.ok(typeof saved.workflowId === "string" && typeof saved.ids.hook === "string");
  const hookId = saved.ids.hook;
  const hookWorkflow = saved.workflowId;
  const delivery = (deliveryId: string, data: Record<string, string>) =>
    runCauseEffect(
      workflows.receiveWebhook({
        workflowId: hookWorkflow,
        nodeId: hookId,
        event: {
          deliveryId,
          eventType: "ticket",
          data,
          occurredAt: new Date().toISOString(),
          receivedAt: new Date().toISOString(),
        },
      }),
    );
  const miscased = await delivery("miscased", { Priority: "high", title: "Down" });
  check("a webhook with a wrongly cased field name is refused", miscased.kind === "bad-answer", miscased);
  const extra = await delivery("extra", { priority: "high", title: "Down", source: "pager" });
  check("a webhook with an extra field that is not an answer field still starts", extra.kind === "started", extra);

  const verdictGraph = (
    trigger: Record<string, string>,
    message: string,
    answer = "passed: yes/no",
  ): WorkflowGraph => ({
    nodes: [
      node("start", "trigger", 0, trigger),
      node("second", "trigger", 0, { trigger: "webhook", answer: "other: text" }),
      node("council", "agent", 300, { agentId: AGENT, task: "Check it.", answer }),
      node("gate", "condition", 600, answer ? { check: "passed" } : { check: "other" }),
      node("good", "output", 900, { target: "notify", message: `Passed: ${message}` }),
      node("bad", "output", 900, { target: "notify", message: `Failed: ${message}` }),
    ],
    edges: [
      { id: "start-council", from: "start", to: "council", type: "text" },
      { id: "second-council", from: "second", to: "council", type: "text" },
      { id: "council-gate", from: "council", to: "gate", type: "text" },
      { id: "gate-good", from: "gate", to: "good", type: "text", branch: "yes" },
      { id: "gate-bad", from: "gate", to: "bad", type: "text", branch: "no" },
    ],
    strokes: [],
  });
  const runVerdict = async (graph: WorkflowGraph, from: string, input: string, reply: string) => {
    const created = await runCauseEffect(workflows.create({ title: "Verdict", graph }));
    const handoffs = report.handoffs.length;
    const notices = report.notices.length;
    const { run } = await runCauseEffect(
      workflows.startRun(
        { workflowId: created.summary.id, requestId: crypto.randomUUID(), fromNodeId: from },
        input || undefined,
      ),
    );
    await runUntil(workflows, run.id, () => report.handoffs.length > handoffs);
    complete(report.handoffs.at(-1)?.deliveryId ?? "", reply);
    const verdict = await runUntil(workflows, run.id, ended);
    return { verdict, notices: report.notices.slice(notices) };
  };
  const hookTrigger = { trigger: "webhook", answer: "issue: text\nproject: text\nbranch?: text" };
  const ticket = '{"issue":"I-1","project":"WKC"}';
  const issueMessage = "{{issue}} in {{project}}{{branch}}";
  for (const [reply, expected] of [
    ['{"passed":false}', "Failed: I-1 in WKC"],
    ['{"passed":true}', "Passed: I-1 in WKC"],
  ] as const) {
    const sent = await runVerdict(verdictGraph(hookTrigger, issueMessage), "start", ticket, reply);
    check(
      `the trigger fields reach an output behind a typed agent step and a condition (${expected})`,
      sent.verdict.run.status === "done" && JSON.stringify(sent.notices) === JSON.stringify([expected]),
      sent,
    );
  }
  const nearer = await runVerdict(
    verdictGraph(hookTrigger, issueMessage, "passed: yes/no\nissue: text"),
    "start",
    ticket,
    '{"passed":false,"issue":"I-2"}',
  );
  check("a nearer step wins over the trigger", nearer.notices[0] === "Failed: I-2 in WKC", nearer);
  const otherTrigger = await runVerdict(
    verdictGraph(hookTrigger, issueMessage),
    "second",
    '{"other":"x"}',
    '{"passed":false}',
  );
  check(
    "a step fails when the trigger that gives its fields did not start the run",
    stepOf(otherTrigger.verdict, "bad")?.error ===
      sourceText("error.workflow.answerSetup", { fields: "issue, project, branch" }),
    otherTrigger,
  );
  const untypedAgent = await runVerdict(verdictGraph(hookTrigger, issueMessage, ""), "start", ticket, "Done.");
  check(
    "names behind an agent step with no answer fields stay as text",
    untypedAgent.notices[0] === `Failed: ${issueMessage}`,
    untypedAgent,
  );
  const lastRun = async (workflowId: string) => {
    const page = await runCauseEffect(workflows.runs({ workflowId, limit: 1 }));
    return page.runs[0]?.run.id ?? "";
  };
  const twoChats = verdictGraph({ trigger: "discord" }, "{{author}} on {{message_id}}");
  twoChats.nodes = twoChats.nodes.map((item) =>
    item.id === "second" ? { ...item, fields: { trigger: "slack" } } : item,
  );
  const chat = (author: string, messageId: string) =>
    JSON.stringify({ data: { text: "Help", author, authorId: "1", messageId } });
  const fromSlack = await runVerdict(twoChats, "second", chat("Sam", "s1"), '{"passed":false}');
  const chatId = fromSlack.verdict.run.workflowId;
  const again = async (from: string, input?: string, reply?: string) => {
    const handoffs = report.handoffs.length;
    const notices = report.notices.length;
    await runCauseEffect(
      workflows.startRun({ workflowId: chatId, requestId: crypto.randomUUID(), fromNodeId: from }, input),
    );
    const runId = await lastRun(chatId);
    if (reply) {
      await runUntil(workflows, runId, () => report.handoffs.length > handoffs);
      complete(report.handoffs.at(-1)?.deliveryId ?? "", reply);
    }
    await runUntil(workflows, runId, ended);
    return report.notices.slice(notices);
  };
  const fromDiscord = await again("start", chat("Dana", "d1"), '{"passed":false}');
  const fromOutput = await again("bad");
  check(
    "a run from a later step keeps the fields of the trigger that led to its earlier answers",
    fromSlack.notices[0] === "Failed: Sam on s1" &&
      fromDiscord[0] === "Failed: Dana on d1" &&
      fromOutput[0] === "Failed: Dana on d1",
    [fromSlack.notices, fromDiscord, fromOutput],
  );
  await again("second", chat("Sam", "s2"), '{"passed":false}');
  const fromOutputAgain = await again("bad");
  const alone = report.notices.length;
  const soloStep = await runCauseEffect(
    workflows.runStep({ workflowId: chatId, nodeId: "bad", requestId: crypto.randomUUID() }),
  );
  check(
    "one step alone and a run from it use the newest event, not another trigger with the same field names",
    fromOutputAgain[0] === "Failed: Sam on s2" &&
      soloStep.status === "done" &&
      report.notices[alone] === "Failed: Sam on s2",
    [fromOutputAgain, soloStep, report.notices.slice(alone)],
  );
  const optionalOther = await runVerdict(
    verdictGraph({ trigger: "schedule" }, "{{weekday}}"),
    "second",
    '{"other":"x"}',
    '{"passed":false}',
  );
  check(
    "an optional trigger field also fails the step when another trigger started the run",
    stepOf(optionalOther.verdict, "bad")?.error === sourceText("error.workflow.answerSetup", { fields: "weekday" }),
    optionalOther,
  );

  const approvalGraph: WorkflowGraph = {
    nodes: [
      node("start", "trigger", 0, hookTrigger),
      node("council", "agent", 300, { agentId: AGENT, task: "Check it.", answer: "passed: yes/no" }),
      node("ask", "approval", 600, { question: "Send {{issue}}?" }),
      node("tell", "output", 900, { target: "notify", message: "{{issue}} is {{passed}}" }),
    ],
    edges: [
      { id: "start-council", from: "start", to: "council", type: "text" },
      { id: "council-ask", from: "council", to: "ask", type: "text" },
      { id: "ask-tell", from: "ask", to: "tell", type: "text" },
    ],
    strokes: [],
  };
  const approvals = await runCauseEffect(workflows.create({ title: "Approval", graph: approvalGraph }));
  const askRun = async (issue: string, reply: string) => {
    const handoffs = report.handoffs.length;
    const { run } = await runCauseEffect(
      workflows.startRun(
        { workflowId: approvals.summary.id, requestId: crypto.randomUUID(), fromNodeId: "start" },
        JSON.stringify({ issue, project: "WKC" }),
      ),
    );
    await runUntil(workflows, run.id, () => report.handoffs.length > handoffs);
    complete(report.handoffs.at(-1)?.deliveryId ?? "", reply);
    return await runUntil(workflows, run.id, (item) => stepOf(item, "ask")?.status === "approval");
  };
  const tellAlone = async () => {
    const notices = report.notices.length;
    await runCauseEffect(
      workflows.runStep({ workflowId: approvals.summary.id, nodeId: "tell", requestId: crypto.randomUUID() }),
    );
    return report.notices.slice(notices);
  };
  const firstAsk = await askRun("I-1", '{"passed":false}');
  const aloneBeforeApproval = await tellAlone();
  await runCauseEffect(workflows.decide({ stepId: stepOf(firstAsk, "ask")?.id ?? "", approved: true }));
  await runUntil(workflows, firstAsk.run.id, ended);
  await askRun("I-2", '{"passed":true}');
  const aloneInSecondRun = await tellAlone();
  check(
    "one step alone behind an approval uses its event, and sends nothing when the approval was for another event",
    aloneBeforeApproval[0] === "I-1 is no" && aloneInSecondRun.length === 0,
    [aloneBeforeApproval, aloneInSecondRun],
  );

  const branchGraph: WorkflowGraph = {
    nodes: [
      node("start", "trigger", 0, hookTrigger),
      node("route", "condition", 300, { check: 'project = "A"' }),
      node("left", "agent", 600, { agentId: AGENT, task: "Check A.", answer: "passed: yes/no" }),
      node("right", "agent", 600, { agentId: AGENT, task: "Check B.", answer: "passed: yes/no" }),
      node("tell", "output", 900, { target: "notify", message: "{{issue}} is {{passed}}" }),
    ],
    edges: [
      { id: "start-route", from: "start", to: "route", type: "text" },
      { id: "route-left", from: "route", to: "left", type: "text", branch: "yes" },
      { id: "route-right", from: "route", to: "right", type: "text", branch: "no" },
      { id: "left-tell", from: "left", to: "tell", type: "text" },
      { id: "right-tell", from: "right", to: "tell", type: "text" },
    ],
    strokes: [],
  };
  const branches = await runCauseEffect(workflows.create({ title: "Branches", graph: branchGraph }));
  const branchNotices = async (action: () => Promise<string | null>) => {
    const notices = report.notices.length;
    const runId = await action();
    if (runId) await runUntil(workflows, runId, ended);
    return report.notices.slice(notices);
  };
  const branchRun = (fromNodeId: string, input?: string) =>
    runCauseEffect(
      workflows.startRun({ workflowId: branches.summary.id, requestId: crypto.randomUUID(), fromNodeId }, input),
    );
  const branchEvents = [
    { issue: "I-1", project: "A", passed: false, text: "I-1 is no" },
    { issue: "I-2", project: "B", passed: true, text: "I-2 is yes" },
    { issue: "I-3", project: "A", passed: false, text: "I-3 is no" },
  ];
  for (const [index, { issue, project, passed, text }] of branchEvents.entries()) {
    const sent = await branchNotices(async () => {
      const handoffs = report.handoffs.length;
      const { run } = await branchRun("start", JSON.stringify({ issue, project }));
      await runUntil(workflows, run.id, () => report.handoffs.length > handoffs);
      complete(report.handoffs.at(-1)?.deliveryId ?? "", JSON.stringify({ passed }));
      return run.id;
    });
    const stepAlone = await branchNotices(async () => {
      await runCauseEffect(
        workflows.runStep({ workflowId: branches.summary.id, nodeId: "tell", requestId: crypto.randomUUID() }),
      );
      return null;
    });
    const fromTell = await branchNotices(async () => (await branchRun("tell")).run.id);
    check(
      `after ${issue}, a run from a step sends its event, and the step alone ${index === 0 ? "too" : "sends nothing for two events"}`,
      sent[0] === text && fromTell[0] === text && (index === 0 ? stepAlone[0] === text : stepAlone.length === 0),
      [sent, stepAlone, fromTell],
    );
  }

  const mixGraph: WorkflowGraph = {
    nodes: [
      node("start", "trigger", 0, { trigger: "discord" }),
      node("second", "trigger", 0, { trigger: "slack" }),
      node("prep", "agent", 300, { agentId: AGENT, task: "Prepare it.", answer: "topic: text" }),
      node("note", "llm", 300, { prompt: "Note it." }),
      node("left", "agent", 600, { agentId: AGENT, task: "Check A.", answer: "passed: yes/no" }),
      node("right", "agent", 600, { agentId: AGENT, task: "Check B.", answer: "passed: yes/no" }),
      node("tell", "output", 900, { target: "notify", message: "{{author}} is {{passed}}" }),
    ],
    edges: [
      { id: "start-prep", from: "start", to: "prep", type: "text" },
      { id: "start-note", from: "start", to: "note", type: "text" },
      { id: "prep-left", from: "prep", to: "left", type: "text" },
      { id: "second-right", from: "second", to: "right", type: "text" },
      { id: "left-tell", from: "left", to: "tell", type: "text" },
      { id: "right-tell", from: "right", to: "tell", type: "text" },
      { id: "note-tell", from: "note", to: "tell", type: "text" },
    ],
    strokes: [],
  };
  const mix = await runCauseEffect(workflows.create({ title: "Two chats", graph: mixGraph }));
  const mixRun = async (from: string, replies: string[], input?: string) => {
    const handoffs = report.handoffs.length;
    const notices = report.notices.length;
    modelReplies = ["A note."];
    const { run } = await runCauseEffect(
      workflows.startRun({ workflowId: mix.summary.id, requestId: crypto.randomUUID(), fromNodeId: from }, input),
    );
    for (const [index, reply] of replies.entries()) {
      await runUntil(workflows, run.id, () => report.handoffs.length > handoffs + index);
      complete(report.handoffs[handoffs + index]?.deliveryId ?? "", reply);
    }
    await runUntil(workflows, run.id, ended);
    return report.notices.slice(notices);
  };
  const slackFirst = await mixRun("second", ['{"passed":true}'], chat("Sam", "s1"));
  const discordLast = await mixRun("start", ['{"topic":"x"}', '{"passed":false}'], chat("Dana", "d1"));
  const fromNote = await mixRun("note", []);
  check(
    "a run from a step that reads its trigger directly sends nothing when an earlier answer is for another event",
    slackFirst[0] === "Sam is yes" && discordLast[0] === "Dana is no" && fromNote.length === 0,
    [slackFirst, discordLast, fromNote],
  );

  const noteGraph = (leftFrom: string): WorkflowGraph => ({
    nodes: [
      node("start", "trigger", 0, { trigger: "discord" }),
      node("rules", "prompt", 0, { text: "The rules." }),
      node("left", "agent", 300, { agentId: AGENT, task: "Check it.", answer: "passed: yes/no" }),
      node("note", "llm", 300, { prompt: "Note it." }),
      node("tell", "output", 600, { target: "notify", message: "{{author}} is {{passed}}" }),
    ],
    edges: [
      { id: "from-left", from: leftFrom, to: "left", type: "text" },
      { id: "start-note", from: "start", to: "note", type: "text" },
      { id: "left-tell", from: "left", to: "tell", type: "text" },
      { id: "note-tell", from: "note", to: "tell", type: "text" },
    ],
    strokes: [],
  });
  const noteRun = async (workflowId: string, from: string, reply?: string | null) => {
    const handoffs = report.handoffs.length;
    const notices = report.notices.length;
    modelReplies = ["A note."];
    const { run } = await runCauseEffect(
      workflows.startRun(
        { workflowId, requestId: crypto.randomUUID(), fromNodeId: from },
        from === "start" ? chat("Dana", "d1") : undefined,
      ),
    );
    if (reply !== undefined) {
      await runUntil(workflows, run.id, () => report.handoffs.length > handoffs);
      const deliveryId = report.handoffs.at(-1)?.deliveryId ?? "";
      if (reply === null) deliveries.set(deliveryId, { status: "completed", turnId: null, error: "It stopped." });
      else complete(deliveryId, reply);
    }
    await runUntil(workflows, run.id, (item) => ended(item) || report.handoffs.length > handoffs + 1);
    return { notices: report.notices.slice(notices), handoffs: report.handoffs.length - handoffs };
  };
  const constant = await runCauseEffect(workflows.create({ title: "Constant", graph: noteGraph("rules") }));
  const constantRun = await noteRun(constant.summary.id, "start", '{"passed":false}');
  check(
    "a typed step that does not come from the trigger does not hide the trigger fields",
    constantRun.notices[0] === "Dana is no",
    constantRun,
  );
  const sameEvent = await runCauseEffect(workflows.create({ title: "Same event", graph: noteGraph("start") }));
  const answeredRun = await noteRun(sameEvent.summary.id, "start", '{"passed":false}');
  await noteRun(sameEvent.summary.id, "start", null);
  const reusedRun = await noteRun(sameEvent.summary.id, "note");
  check(
    "a run from a later step does not run an answered agent again when its trigger is newer",
    answeredRun.notices[0] === "Dana is no" && reusedRun.handoffs === 0 && reusedRun.notices[0] === "Dana is no",
    [answeredRun, reusedRun],
  );

  const chainGraph: WorkflowGraph = {
    nodes: [
      node("second", "trigger", 0, { trigger: "slack" }),
      node("start", "trigger", 0, { trigger: "discord" }),
      node("newest", "agent", 300, { agentId: AGENT, task: "Check Slack.", answer: "topic: text" }),
      node("child", "agent", 600, { agentId: AGENT, task: "Check more.", answer: "detail: text" }),
      node("older", "agent", 300, { agentId: AGENT, task: "Check Discord.", answer: "other: text" }),
      node("tell", "output", 900, { target: "notify", message: "From {{author}}" }),
    ],
    edges: [
      { id: "second-newest", from: "second", to: "newest", type: "text" },
      { id: "newest-child", from: "newest", to: "child", type: "text" },
      { id: "start-older", from: "start", to: "older", type: "text" },
      { id: "newest-tell", from: "newest", to: "tell", type: "text" },
      { id: "child-tell", from: "child", to: "tell", type: "text" },
      { id: "older-tell", from: "older", to: "tell", type: "text" },
    ],
    strokes: [],
  };
  const joinGraph: WorkflowGraph = {
    ...chainGraph,
    edges: [
      ...chainGraph.edges.filter((edge) => edge.to !== "older" && edge.from !== "older"),
      { id: "start-older", from: "start", to: "older", type: "text" },
      { id: "older-child", from: "older", to: "child", type: "text" },
    ],
  };
  const chainRun = async (workflowId: string, from: string, replies: (string | null)[], input?: string) => {
    const handoffs = report.handoffs.length;
    const notices = report.notices.length;
    const { run } = await runCauseEffect(
      workflows.startRun({ workflowId, requestId: crypto.randomUUID(), fromNodeId: from }, input),
    );
    for (const [index, reply] of replies.entries()) {
      await runUntil(workflows, run.id, () => report.handoffs.length > handoffs + index);
      const deliveryId = report.handoffs[handoffs + index]?.deliveryId ?? "";
      if (reply === null) deliveries.set(deliveryId, { status: "completed", turnId: null, error: "It stopped." });
      else complete(deliveryId, reply);
    }
    await runUntil(workflows, run.id, ended);
    return report.notices.slice(notices);
  };
  for (const [title, graph, discordReplies] of [
    ["Chain", chainGraph, ['{"other":"z"}']],
    ["Join", joinGraph, ['{"other":"z"}', '{"detail":"d"}']],
  ] as const) {
    const id = (await runCauseEffect(workflows.create({ title, graph }))).summary.id;
    await chainRun(id, "second", ['{"topic":"x"}', '{"detail":"y"}'], chat("Sam", "s1"));
    await chainRun(id, "start", [...discordReplies], chat("Dana", "d1"));
    await chainRun(id, "second", ['{"topic":"x"}', null], chat("Eve", "s2"));
    const fromTellAgain = await chainRun(id, "tell", []);
    check(
      `${title}: a run from a step sends nothing when its earlier answers are for different events`,
      fromTellAgain.length === 0,
      fromTellAgain,
    );
  }

  const unchanged = await runCauseEffect(
    workflows.create({
      title: "Unchanged input",
      graph: {
        nodes: [
          node("start", "trigger", 0, hookTrigger),
          node("prep", "agent", 300, { agentId: AGENT, task: "Prepare it.", answer: "topic: text" }),
          node("note", "llm", 300, { prompt: "Note it." }),
          node("left", "agent", 600, { agentId: AGENT, task: "Check it.", answer: "passed: yes/no" }),
          node("tell", "output", 900, { target: "notify", message: "{{issue}} is {{passed}}" }),
        ],
        edges: [
          { id: "start-prep", from: "start", to: "prep", type: "text" },
          { id: "start-note", from: "start", to: "note", type: "text" },
          { id: "prep-left", from: "prep", to: "left", type: "text" },
          { id: "left-tell", from: "left", to: "tell", type: "text" },
          { id: "note-tell", from: "note", to: "tell", type: "text" },
        ],
        strokes: [],
      },
    }),
  );
  const unchangedId = unchanged.summary.id;
  modelReplies = ["A note."];
  await chainRun(unchangedId, "start", ['{"topic":"x"}', '{"passed":true}'], '{"issue":"I-1","project":"WKC"}');
  modelReplies = ["A note."];
  await chainRun(unchangedId, "start", ['{"topic":"x"}', null], '{"issue":"I-2","project":"WKC"}');
  modelReplies = ["A note."];
  const fromNewNote = await chainRun(unchangedId, "note", []);
  const tellRefused = await Effect.runPromise(
    Effect.result(workflows.runStep({ workflowId: unchangedId, nodeId: "tell", requestId: crypto.randomUUID() })),
  );
  check(
    "a run from a step never sends the answer to an older event with the fields of a newer one",
    report.modelPrompts.at(-1)?.includes("I-2") === true && fromNewNote.length === 0 && tellRefused._tag === "Failure",
    [report.modelPrompts.at(-1), fromNewNote, tellRefused],
  );

  const editMessage = async (workflowId: string, message: string) => {
    const { revision, graph } = await runCauseEffect(workflows.get(workflowId));
    const nodes = graph.nodes.map((item) =>
      item.id === "tell" ? { ...item, fields: { ...item.fields, message } } : item,
    );
    const result = await runCauseEffect(
      workflows.saveGraph({ workflowId, baseRevision: revision, graph: { ...graph, nodes } }),
    );
    assert.ok(result.ok);
  };
  const retryTell = async (workflowId: string) => {
    const runId = await lastRun(workflowId);
    const failedTell = stepOf(await runCauseEffect(workflows.run(runId)), "tell");
    assert.equal(failedTell?.status, "failed");
    const notices = report.notices.length;
    await runCauseEffect(workflows.retryStep({ stepId: failedTell.id, requestId: crypto.randomUUID() }));
    await runUntil(workflows, runId, ended);
    return report.notices.slice(notices);
  };
  await editMessage(unchangedId, "Only {{passed}}");
  const removedField = await retryTell(unchangedId);
  check(
    "a retry sends the edited message when the edit removes the trigger field",
    removedField[0] === "Only yes",
    removedField,
  );
  await editMessage(unchangedId, "{{isue}} is {{passed}}");
  modelReplies = ["A note."];
  await chainRun(unchangedId, "note", []);
  await editMessage(unchangedId, "Now {{issue}} is {{passed}}");
  const mixedRetry = await retryTell(unchangedId);
  check(
    "a retry after an edit of the message does not join the answer and the fields of two events",
    mixedRetry.length === 0,
    mixedRetry,
  );

  await editMessage(unchangedId, "Only {{passed}}");
  const secondEdit = await retryTell(unchangedId);
  await editMessage(approvals.summary.id, "{{issue}} is {{passed}}");
  const refusedAlone = await runCauseEffect(
    workflows.runStep({ workflowId: approvals.summary.id, nodeId: "tell", requestId: crypto.randomUUID() }),
  );
  await editMessage(approvals.summary.id, "Only {{passed}}");
  const beforeAloneRetry = report.notices.length;
  await runCauseEffect(workflows.retryStep({ stepId: refusedAlone.id, requestId: crypto.randomUUID() }));
  const aloneEdit = report.notices.slice(beforeAloneRetry);
  check(
    "a second edited retry and a retry of one step alone also send the edited message",
    secondEdit[0] === "Only yes" && refusedAlone.status === "failed" && aloneEdit[0] === "Only yes",
    [secondEdit, refusedAlone.status, aloneEdit],
  );

  const typo = await runCauseEffect(
    workflows.create({
      title: "Typo",
      graph: {
        nodes: [
          node("start", "trigger", 0, hookTrigger),
          node("left", "agent", 300, { agentId: AGENT, task: "Check it.", answer: "passed: yes/no" }),
          node("tell", "output", 600, { target: "notify", message: "{{isue}} is reported" }),
        ],
        edges: [
          { id: "start-left", from: "start", to: "left", type: "text" },
          { id: "left-tell", from: "left", to: "tell", type: "text" },
        ],
        strokes: [],
      },
    }),
  );
  const typoId = typo.summary.id;
  await chainRun(typoId, "start", ['{"passed":true}'], ticket);
  await chainRun(typoId, "tell", []);
  await editMessage(typoId, "{{issue}} is reported");
  const correctedRetry = await retryTell(typoId);
  check(
    "a retry of a run from a later step uses the corrected message with the trigger fields",
    correctedRetry[0] === "I-1 is reported",
    correctedRetry,
  );

  const mail = { from: "a@example.com", subject: "", text: "Hi", files: false };
  const noSubject = await runVerdict(
    verdictGraph({ trigger: "email" }, "[{{subject}}] from {{from}}"),
    "start",
    JSON.stringify({ data: mail }),
    '{"passed":false}',
  );
  const noEvent = await runVerdict(
    verdictGraph({ trigger: "email" }, "[{{subject}}] from {{from}}"),
    "start",
    "",
    '{"passed":false}',
  );
  check(
    "an empty field of a real event is blank, and a run with no event fails the step",
    noSubject.notices[0] === "Failed: [] from a@example.com" &&
      stepOf(noEvent.verdict, "bad")?.error === sourceText("error.workflow.answerSetup", { fields: "from, subject" }),
    [noSubject.notices, stepOf(noEvent.verdict, "bad")],
  );

  const otherChat = await runCauseEffect(
    workflows.create({
      title: "Other chat",
      graph: {
        nodes: [
          node("start", "trigger", 0, { trigger: "discord" }),
          node("second", "trigger", 0, { trigger: "slack" }),
          node("left", "agent", 300, { agentId: AGENT, task: "Check it.", answer: "passed: yes/no" }),
          node("note", "llm", 300, { prompt: "Note it." }),
          node("tell", "output", 600, { target: "notify", message: "{{author}} at {{workspace}}" }),
        ],
        edges: [
          { id: "start-left", from: "start", to: "left", type: "text" },
          { id: "second-note", from: "second", to: "note", type: "text" },
          { id: "left-tell", from: "left", to: "tell", type: "text" },
          { id: "note-tell", from: "note", to: "tell", type: "text" },
        ],
        strokes: [],
      },
    }),
  );
  modelReplies = ["A note."];
  await chainRun(
    otherChat.summary.id,
    "second",
    [],
    JSON.stringify({ data: { text: "Hi", author: "Sam", authorId: "1", messageId: "s1", workspace: "Acme" } }),
  );
  await chainRun(otherChat.summary.id, "start", ['{"passed":true}'], chat("Dana", "d1"));
  modelReplies = ["A note."];
  const mixedChats = await chainRun(otherChat.summary.id, "note", []);
  check("a step never joins the fields of two triggers in one message", mixedChats.length === 0, mixedChats);
  const hookAndSchedule = await runCauseEffect(
    workflows.create({
      title: "Webhook and schedule",
      graph: {
        nodes: [
          node("start", "trigger", 0, hookTrigger),
          node("left", "agent", 300, { agentId: AGENT, task: "Check it.", answer: "passed: yes/no" }),
          node("tell", "output", 600, { target: "notify", message: "{{issue}} is {{passed}}" }),
          node("daily", "trigger", 0, { trigger: "schedule" }),
        ],
        edges: [
          { id: "start-left", from: "start", to: "left", type: "text" },
          { id: "daily-left", from: "daily", to: "left", type: "text" },
          { id: "left-tell", from: "left", to: "tell", type: "text" },
        ],
        strokes: [],
      },
    }),
  );
  const allHandoffs = report.handoffs.length;
  const allNotices = report.notices.length;
  const fullRun = await runCauseEffect(
    workflows.startRun({ workflowId: hookAndSchedule.summary.id, requestId: crypto.randomUUID() }, ticket),
  );
  await runUntil(workflows, fullRun.run.id, () => report.handoffs.length > allHandoffs);
  complete(report.handoffs.at(-1)?.deliveryId ?? "", '{"passed":true}');
  await runUntil(workflows, fullRun.run.id, ended);
  check(
    "a full run with two triggers fills the fields of the one that gives them",
    report.notices[allNotices] === "I-1 is yes",
    report.notices.slice(allNotices),
  );

  const reportGraph = (answer: string): WorkflowGraph => ({
    nodes: [
      node("start", "trigger", 0, hookTrigger),
      node("council", "agent", 300, { agentId: AGENT, task: "Check it.", answer: "passed: yes/no" }),
      node("write", "llm", 600, { prompt: "Report {{issue}} as {{passed}}.", answer }),
    ],
    edges: [
      { id: "start-council", from: "start", to: "council", type: "text" },
      { id: "council-write", from: "council", to: "write", type: "text" },
    ],
    strokes: [],
  });
  modelReplies = ["no JSON", "still no JSON"];
  const failedReport = await runVerdict(reportGraph("note: text"), "start", ticket, '{"passed":true}');
  const reportId = failedReport.verdict.run.workflowId;
  const beforeEdit = await runCauseEffect(workflows.get(reportId));
  const editedReport = await runCauseEffect(
    workflows.saveGraph({
      workflowId: reportId,
      baseRevision: beforeEdit.revision,
      graph: reportGraph("summary: text"),
    }),
  );
  assert.ok(editedReport.ok);
  modelReplies = ['{"summary":"ok"}'];
  await runCauseEffect(
    workflows.retryStep({
      stepId: stepOf(failedReport.verdict, "write")?.id ?? "",
      requestId: crypto.randomUUID(),
    }),
  );
  const retriedId = await lastRun(reportId);
  const retriedReport = await runUntil(workflows, retriedId, ended);
  check(
    "a retry in a new run after an edit keeps the trigger fields",
    retriedId !== failedReport.verdict.run.id &&
      stepOf(retriedReport, "write")?.status === "done" &&
      report.modelPrompts.at(-1)?.startsWith('Report "I-1" as yes.') === true,
    [retriedReport.steps, report.modelPrompts.at(-1)],
  );

  const messageData = { text: "Help", author: "Ada", authorId: "1", messageId: "2" };
  for (const [trigger, name, value, data] of [
    ["schedule", "weekday", "", null],
    ["github", "title", "Crash", { repository: "a/b", actor: "ada", number: 7, pullRequest: false, title: "Crash" }],
    ["discord", "author", "Ada", messageData],
    ["telegram", "author", "Ada", messageData],
    ["slack", "author", "Ada", messageData],
    ["email", "subject", "Order", { from: "a@example.com", subject: "Order", text: "Hi", files: false }],
  ] as const) {
    const sent = await runVerdict(
      verdictGraph({ trigger }, `{{${name}}}`),
      "start",
      data ? JSON.stringify({ data }) : "",
      '{"passed":false}',
    );
    check(
      `a ${trigger} trigger field reaches an output behind a typed agent step`,
      value ? sent.notices[0] === `Failed: ${value}` : /^Failed: \w+day$/u.test(sent.notices[0] ?? ""),
      sent,
    );
  }

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  try {
    if (service) await Effect.runPromise(service.close());
    database.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  mkdirSync(OUT, { recursive: true });
  const artifact = join(OUT, "report.json");
  writeFileSync(artifact, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${artifact}\n`);
  if (report.failure) process.stderr.write(`${report.failure}\n`);
}
