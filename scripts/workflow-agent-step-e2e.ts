import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type {
  AgentStatus,
  WorkflowFields,
  WorkflowGraph,
  WorkflowRunDetail,
  WorkflowStep,
} from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { RoutineInputError } from "@openbot/team-client/routine-schedule";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { WorkflowGitHubStore } from "../src/backend/workflows/workflow-github-store";
import { WorkflowRunStore } from "../src/backend/workflows/workflow-run-store";
import { WorkflowStore } from "../src/backend/workflows/workflow-store";
import { workflowScheduleDueAt } from "../src/backend/workflows/workflow-triggers";
import { createWorkflows, type WorkflowsHandle } from "../src/backend/workflows/workflows";
import { makeCheck } from "./e2e-report";

const OUT = resolve(import.meta.dirname, "../.openbot-build/workflow-agent-step-e2e");
const WAIT_MS = 5_000;
const STEP_NAME = "Research competitors";
const FULL_AGENT = "agent-full";
const NO_THREAD_LEFT = sourceText("error.backend.threadOpenLimitReached", { count: INPUT_LIMITS.agentRoutines });
const PROVIDER_STATUS: AgentStatus = {
  phase: "starting",
  cliVersion: null,
  auth: { kind: "unknown" },
  capabilities: { chat: "ready", browser: "ready", computerUse: "ready" },
  message: null,
  fullAccess: true,
};

interface Report {
  checks: string[];
  handoffs: { agentId: string; deliveryId: string; text: string; sourcePaths: readonly string[]; inThread: boolean }[];
  removed: string[];
  stopped: { agentId: string; deliveryId: string }[];
  modelRequests: { prompt: string; images: readonly string[] }[];
  passed: boolean;
  failure?: string;
}

const report: Report = { checks: [], handoffs: [], removed: [], stopped: [], modelRequests: [], passed: false };
const check = makeCheck(report.checks);

const graphOf = (agentId: string, fields: WorkflowFields = {}): WorkflowGraph => ({
  nodes: [
    { id: "prompt", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Check the competitor sites." } },
    {
      id: "agent",
      kind: "agent",
      at: { x: 300, y: 0 },
      fields: { agentId, task: "Write a short note.", stepName: STEP_NAME, ...fields },
    },
  ],
  edges: [{ id: "edge", from: "prompt", to: "agent", type: "text" }],
  strokes: [],
});

const picturesGraph = (agentId: string): WorkflowGraph => ({
  nodes: [
    { id: "prompt", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Compare the two pictures." } },
    { id: "asset", kind: "asset", at: { x: 0, y: 200 }, fields: { fileId: "asset-file" } },
    { id: "image", kind: "image", at: { x: 0, y: 400 }, fields: { prompt: "A red bicycle." } },
    { id: "agent", kind: "agent", at: { x: 300, y: 0 }, fields: { agentId, task: "Describe the pictures." } },
  ],
  edges: [
    { id: "text", from: "prompt", to: "agent", type: "text" },
    { id: "asset-image", from: "asset", to: "agent", type: "image" },
    { id: "asset-file", from: "asset", to: "agent", type: "file" },
    { id: "image-image", from: "image", to: "agent", type: "image" },
  ],
  strokes: [],
});
const GENERATED_FILE = "generated-file";
const DELETED_FILE = "deleted-file";
const NOTES_FILE = "notes-file";
const storedPath = (attachmentId: string) => `/stored/${attachmentId}.${attachmentId === NOTES_FILE ? "txt" : "png"}`;

const modelGraph = (task: string, pictures: readonly string[]): WorkflowGraph => ({
  nodes: [
    { id: "prompt", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Compare the pictures." } },
    { id: "image", kind: "image", at: { x: 0, y: 200 }, fields: { prompt: "A red bicycle." } },
    ...pictures.map((fileId, index) => ({
      id: `asset-${index}`,
      kind: "asset" as const,
      at: { x: 0, y: 400 + index * 200 },
      fields: { fileId },
    })),
    { id: "model", kind: "llm", at: { x: 300, y: 0 }, fields: { prompt: task } },
  ],
  edges: [
    { id: "text", from: "prompt", to: "model", type: "text" },
    ...(pictures.length > 0 ? [{ id: "image-image", from: "image", to: "model", type: "image" as const }] : []),
    ...pictures.flatMap((_, index) => [
      { id: `asset-${index}-image`, from: `asset-${index}`, to: "model", type: "image" as const },
      { id: `asset-${index}-file`, from: `asset-${index}`, to: "model", type: "file" as const },
    ]),
  ],
  strokes: [],
});

const assetsGraph = (agentId: string, fileIds: readonly string[]): WorkflowGraph => ({
  nodes: [
    ...fileIds.map((fileId, index) => ({
      id: `asset-${index}`,
      kind: "asset" as const,
      at: { x: 0, y: index * 200 },
      fields: { fileId },
    })),
    { id: "agent", kind: "agent", at: { x: 300, y: 0 }, fields: { agentId, task: "Describe the files." } },
  ],
  edges: fileIds.map((_, index) => ({ id: `edge-${index}`, from: `asset-${index}`, to: "agent", type: "file" })),
  strokes: [],
});

const APPROVED = "A person clicked Approve in this workflow for";
const approvalGraph = (agentId: string): WorkflowGraph => ({
  nodes: [
    { id: "plan", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Publish the plan." } },
    { id: "gate", kind: "approval", at: { x: 300, y: 0 }, fields: { question: "Publish it?" } },
    { id: "check", kind: "condition", at: { x: 600, y: 0 }, fields: { rule: "Is it a plan?" } },
    { id: "notes", kind: "prompt", at: { x: 600, y: 300 }, fields: { text: "Use short words." } },
    { id: "photo", kind: "asset", at: { x: 600, y: 900 }, fields: { fileId: "asset-file" } },
    { id: "agent", kind: "agent", at: { x: 900, y: 0 }, fields: { agentId, task: "Do the approved work." } },
    { id: "mixed", kind: "agent", at: { x: 900, y: 300 }, fields: { agentId, task: "Do the mixed work." } },
    { id: "open", kind: "agent", at: { x: 900, y: 600 }, fields: { agentId, task: "Do the other work." } },
    { id: "joined", kind: "condition", at: { x: 600, y: 1200 }, fields: { rule: "Is it a plan?" } },
    { id: "partly", kind: "agent", at: { x: 900, y: 1200 }, fields: { agentId, task: "Do the partly approved work." } },
    { id: "unused", kind: "approval", at: { x: 900, y: 1350 }, fields: { question: "Publish the other?" } },
    { id: "rejoin", kind: "condition", at: { x: 1200, y: 1350 }, fields: { rule: "Is it a plan?" } },
    { id: "after", kind: "agent", at: { x: 1500, y: 1350 }, fields: { agentId, task: "Do the rejoined work." } },
    { id: "blank", kind: "prompt", at: { x: 0, y: 1500 }, fields: { text: "" } },
    { id: "go", kind: "approval", at: { x: 300, y: 1500 }, fields: { question: "Continue?" } },
    { id: "next", kind: "agent", at: { x: 900, y: 1500 }, fields: { agentId, task: "Do the next work." } },
  ],
  edges: [
    { id: "plan>gate", from: "plan", to: "gate", type: "text" },
    { id: "gate>check", from: "gate", to: "check", type: "text" },
    { id: "check>agent", from: "check", to: "agent", type: "text", branch: "yes" },
    { id: "photo>agent", from: "photo", to: "agent", type: "file" },
    { id: "notes>mixed", from: "notes", to: "mixed", type: "text" },
    { id: "gate>mixed", from: "gate", to: "mixed", type: "text" },
    { id: "notes>open", from: "notes", to: "open", type: "text" },
    { id: "gate>joined", from: "gate", to: "joined", type: "text" },
    { id: "notes>joined", from: "notes", to: "joined", type: "text" },
    { id: "joined>partly", from: "joined", to: "partly", type: "text", branch: "yes" },
    { id: "check>unused", from: "check", to: "unused", type: "text", branch: "no" },
    { id: "gate>rejoin", from: "gate", to: "rejoin", type: "text" },
    { id: "unused>rejoin", from: "unused", to: "rejoin", type: "text" },
    { id: "rejoin>after", from: "rejoin", to: "after", type: "text", branch: "yes" },
    { id: "blank>go", from: "blank", to: "go", type: "text" },
    { id: "go>next", from: "go", to: "next", type: "text" },
  ],
  strokes: [],
});

const READY_RULE = "Is the draft ready?";
const readyReplies = ["no", null, "yes"];
const approvalLoopGraph = (agentId: string): WorkflowGraph => ({
  nodes: [
    { id: "plan", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: "Publish the plan." } },
    { id: "gate", kind: "approval", at: { x: 300, y: 0 }, fields: { question: "Publish it?" } },
    { id: "ready", kind: "condition", at: { x: 600, y: 0 }, fields: { rule: READY_RULE } },
    { id: "rewrite", kind: "llm", at: { x: 900, y: 300 }, fields: { prompt: "Rewrite the draft." } },
    { id: "agent", kind: "agent", at: { x: 900, y: 0 }, fields: { agentId, task: "Do the rewritten work." } },
  ],
  edges: [
    { id: "plan>gate", from: "plan", to: "gate", type: "text" },
    { id: "gate>ready", from: "gate", to: "ready", type: "text" },
    { id: "ready>rewrite", from: "ready", to: "rewrite", type: "text", branch: "no" },
    { id: "rewrite>ready", from: "rewrite", to: "ready", type: "text" },
    { id: "ready>agent", from: "ready", to: "agent", type: "text", branch: "yes" },
  ],
  strokes: [],
});

const directory = await mkdtemp(join(tmpdir(), "openbot-workflow-agent-step-"));
let database = new OpenBotDatabase(directory);
let service: WorkflowsHandle | null = null;
let providerWait: NonNullable<WorkflowStep["startWait"]> | null = null;
let waitsInQueue = false;
const published: string[] = [];

async function open() {
  await Effect.runPromise(database.initialize());
  const runs = new WorkflowRunStore({ database });
  const workflows = await Effect.runPromise(
    createWorkflows({
      store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
      runs,
      github: new WorkflowGitHubStore({ database }),
      githubApp: () => null,
      delivery: () =>
        waitsInQueue
          ? { status: "queued", turnId: null, error: null, startWait: providerWait }
          : { status: "running", turnId: null, error: null },
      turnAnswer: () => null,
      sendHandoff: (input) =>
        Effect.suspend(() => {
          if (input.agentId === FULL_AGENT) return Effect.fail({ cause: new RoutineInputError(NO_THREAD_LEFT) });
          const deliveryId = `delivery-${report.handoffs.length + 1}`;
          report.handoffs.push({
            agentId: input.agentId,
            deliveryId,
            text: input.text,
            sourcePaths: input.sourcePaths,
            inThread: input.inThread,
          });
          return Effect.succeed(deliveryId);
        }),
      stopDelivery: (agentId, deliveryId) =>
        Effect.sync(() => {
          report.stopped.push({ agentId, deliveryId });
        }),
      generateText: (request) =>
        Effect.suspend(() => {
          report.modelRequests.push({ prompt: request.prompt, images: request.images });
          if (request.prompt.includes(READY_RULE)) {
            const reply = readyReplies.shift();
            return reply ? Effect.succeed(reply) : Effect.fail({ message: "The model did not answer." });
          }
          return Effect.succeed(request.prompt.startsWith("You judge one condition") ? "yes" : "Seen");
        }),
      generateMedia: () => Effect.succeed(GENERATED_FILE),
      filePath: (attachmentId) => Effect.succeed(attachmentId === DELETED_FILE ? null : storedPath(attachmentId)),
      notify: () => {},
      connectionOn: () => false,
      post: () => Effect.die(new Error("No output step runs in this test.")),
      changed: (workflowId) => {
        published.push(workflowId);
      },
      removed: (workflowId) =>
        Effect.sync(() => {
          report.removed.push(workflowId);
        }),
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );
  service = workflows;
  return { workflows, runs };
}

async function close() {
  if (service) await Effect.runPromise(service.close());
  service = null;
  database.close();
}

async function runUntil(
  workflows: WorkflowsHandle,
  runId: string,
  until: (detail: WorkflowRunDetail) => boolean,
): Promise<WorkflowRunDetail> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const detail = await runCauseEffect(workflows.run(runId));
    if (until(detail)) return detail;
    if (Date.now() > deadline) throw new Error(`The run did not reach the state: ${JSON.stringify(detail)}`);
    await new Promise((done) => setImmediate(done));
  }
}
const agentStep = (detail: WorkflowRunDetail) => detail.steps.find((step) => step.nodeId === "agent");
const modelStep = (detail: WorkflowRunDetail) => detail.steps.find((step) => step.nodeId === "model");
const requestFor = (task: string) => report.modelRequests.find((request) => request.prompt.includes(task));
const answering = (detail: WorkflowRunDetail) => agentStep(detail)?.status === "running";

async function startRun(workflows: WorkflowsHandle, title: string, agentId: string, graph = graphOf(agentId)) {
  const created = await runCauseEffect(workflows.create({ title }));
  const saved = await runCauseEffect(
    workflows.saveGraph({ workflowId: created.summary.id, baseRevision: created.revision, graph }),
  );
  assert.ok(saved.ok);
  const started = await runCauseEffect(
    workflows.startRun({ workflowId: created.summary.id, requestId: crypto.randomUUID() }),
  );
  return { workflowId: created.summary.id, revision: saved.revision, runId: started.run.id };
}

try {
  let { workflows, runs } = await open();

  const research = await startRun(workflows, "Competitor watch", "agent-research");
  await runUntil(workflows, research.runId, answering);
  check(
    "the agent step is sent to its agent",
    report.handoffs.some((handoff) => handoff.agentId === "agent-research"),
    report.handoffs,
  );
  const named = await runCauseEffect(workflows.get(research.workflowId));
  check(
    "the saved graph keeps the step name",
    named.graph.nodes.some((node) => node.id === "agent" && node.fields.stepName === STEP_NAME),
    named.graph.nodes,
  );
  check(
    "the step name is not sent to the agent",
    report.handoffs.every((handoff) => !handoff.text.includes(STEP_NAME)),
    report.handoffs,
  );
  database.hardDeleteAgent(`agents:hard-delete:${crypto.randomUUID()}`, "agent-research", null, []);
  await Effect.runPromise(workflows.sweep());
  const failed = await runUntil(workflows, research.runId, (detail) => detail.run.status !== "running");
  check(
    "the open step fails with the missing-agent reason",
    agentStep(failed)?.status === "failed" && agentStep(failed)?.error === sourceText("error.workflow.agentMissing"),
    agentStep(failed),
  );
  check("the run fails", failed.run.status === "failed", failed.run);
  const afterDelete = await runCauseEffect(workflows.get(research.workflowId));
  check(
    "the graph keeps the node and its name without the agent, on a new revision",
    afterDelete.revision > research.revision &&
      afterDelete.graph.nodes.some(
        (node) => node.id === "agent" && node.fields.agentId === undefined && node.fields.stepName === STEP_NAME,
      ),
    { revision: afterDelete.revision, nodes: afterDelete.graph.nodes },
  );

  const writer = await startRun(workflows, "Weekly note", "agent-writer");
  await runUntil(workflows, writer.runId, answering);
  const writerDelivery = report.handoffs.find((handoff) => handoff.agentId === "agent-writer")?.deliveryId;
  assert.ok(runs.setRunStatus(writer.runId, "stopping", null));
  await close();
  database = new OpenBotDatabase(directory);
  ({ workflows } = await open());
  const cut = await runCauseEffect(workflows.run(writer.runId));
  check(
    "after the restart the run is stopping with a running step",
    cut.run.status === "stopping" && agentStep(cut)?.status === "running",
    cut,
  );
  await Effect.runPromise(workflows.sweep());
  const ended = await runUntil(workflows, writer.runId, (detail) => detail.run.status !== "stopping");
  check("the first sweep ends the run as stopped", ended.run.status === "stopped", ended.run);
  check("its step is stopped", agentStep(ended)?.status === "stopped", agentStep(ended));
  check(
    "the sweep stops the step's delivery",
    report.stopped.some((stop) => stop.agentId === "agent-writer" && stop.deliveryId === writerDelivery),
    report.stopped,
  );
  check(
    "the agent gets no second message",
    report.handoffs.filter((handoff) => handoff.agentId === "agent-writer").length === 1,
    report.handoffs,
  );

  const viewer = await startRun(workflows, "Picture review", "agent-viewer", picturesGraph("agent-viewer"));
  await runUntil(workflows, viewer.runId, answering);
  const viewerHandoff = report.handoffs.find((handoff) => handoff.agentId === "agent-viewer");
  check(
    "the agent step gets the files of the image step and the asset, each one time",
    JSON.stringify(viewerHandoff?.sourcePaths) ===
      JSON.stringify([storedPath("asset-file"), storedPath(GENERATED_FILE)]),
    viewerHandoff,
  );
  check(
    "the agent step text tells the agent to use the attached files together and not invent a substitute",
    viewerHandoff?.text.includes("Describe the pictures.") === true &&
      viewerHandoff.text.includes(
        "The 2 attached files come from the steps before this one. Use them together as given: keep what they show, and do not invent a substitute.",
      ),
    viewerHandoff?.text,
  );
  check(
    "an agent step with no file gets no file note",
    report.handoffs
      .filter((handoff) => handoff.sourcePaths.length === 0)
      .every((handoff) => !handoff.text.includes("attached file")),
    report.handoffs,
  );
  check(
    "an agent step with only a text edge gets no file",
    report.handoffs
      .filter((handoff) => handoff.agentId !== "agent-viewer")
      .every((handoff) => handoff.sourcePaths.length === 0),
    report.handoffs,
  );

  const approval = await startRun(workflows, "Publish", "agent-approved", approvalGraph("agent-approved"));
  const asked = await runUntil(workflows, approval.runId, (detail) =>
    ["gate", "go"].every((id) => detail.steps.some((step) => step.nodeId === id && step.status === "approval")),
  );
  const sentFor = (task: string) => report.handoffs.find((handoff) => handoff.text.includes(task))?.text;
  check("no step after an approval starts before the person decides", !sentFor("Do the approved work."), asked);
  for (const step of asked.steps.filter((each) => each.status === "approval"))
    await runCauseEffect(workflows.decide({ stepId: step.id, approved: true }));
  await runUntil(workflows, approval.runId, (detail) =>
    ["agent", "mixed", "open", "partly", "after", "next"].every((id) =>
      detail.steps.some((step) => step.nodeId === id),
    ),
  );
  const approvedText = sentFor("Do the approved work.") ?? "";
  check(
    "an agent step after an approval learns that a person approved its input, before the input",
    approvedText.includes(`${APPROVED} the text input of this step.`) &&
      approvedText.indexOf(APPROVED) < approvedText.indexOf("--- input ---"),
    approvedText,
  );
  check(
    "the approval note does not cover a file that the person did not see",
    approvedText.includes("The attached file comes from a step before this one.") &&
      approvedText.includes("It does not cover attached files, other values in the task, or other actions."),
    approvedText,
  );
  check(
    "an agent step with one approved input learns which input a person approved",
    sentFor("Do the mixed work.")?.includes(`${APPROVED} Input 2.`) === true,
    sentFor("Do the mixed work."),
  );
  check(
    "an agent step gets no approval note when a condition joined approved text with other text",
    sentFor("Do the partly approved work.")?.includes(APPROVED.slice(0, -4)) === false,
    sentFor("Do the partly approved work."),
  );
  check(
    "an agent step keeps the approval note when a branch that was not taken also joins at the condition",
    sentFor("Do the rejoined work.")?.includes(`${APPROVED} the text input of this step.`) === true,
    sentFor("Do the rejoined work."),
  );
  check(
    "an agent step after an approval with no text learns of the approval and of no input",
    sentFor("Do the next work.")?.includes("in this workflow right before this step.") === true,
    sentFor("Do the next work."),
  );
  check(
    "an agent step with no approval before it gets no approval note",
    sentFor("Do the other work.")?.includes(APPROVED) === false,
    sentFor("Do the other work."),
  );

  const loop = await startRun(workflows, "Rewrite", "agent-loop", approvalLoopGraph("agent-loop"));
  const loopAsked = await runUntil(workflows, loop.runId, (detail) =>
    detail.steps.some((step) => step.nodeId === "gate" && step.status === "approval"),
  );
  const loopGate = loopAsked.steps.find((step) => step.nodeId === "gate");
  assert.ok(loopGate);
  await runCauseEffect(workflows.decide({ stepId: loopGate.id, approved: true }));
  const loopFailed = await runUntil(workflows, loop.runId, (detail) => detail.run.status === "failed");
  const failedCondition = loopFailed.steps.find((step) => step.nodeId === "ready" && step.status === "failed");
  assert.ok(failedCondition);
  await runCauseEffect(workflows.retryStep({ stepId: failedCondition.id, requestId: crypto.randomUUID() }));
  await runUntil(workflows, loop.runId, (detail) =>
    detail.steps.some((step) => step.nodeId === "agent" && step.status === "running"),
  );
  const rewritten = sentFor("Do the rewritten work.");
  check(
    "a retried condition that also read an unapproved answer gives the next agent no approval note",
    rewritten?.includes("Seen") === true && !rewritten.includes("A person clicked Approve"),
    rewritten,
  );

  const threaded = await startRun(
    workflows,
    "Quiet research",
    "agent-quiet",
    graphOf("agent-quiet", { runIn: "thread" }),
  );
  await runUntil(workflows, threaded.runId, answering);
  check(
    "only the step with its own thread asks for a thread",
    report.handoffs.every((handoff) => handoff.inThread === (handoff.agentId === "agent-quiet")) &&
      report.handoffs.some((handoff) => handoff.inThread),
    report.handoffs,
  );
  await runCauseEffect(workflows.remove(threaded.workflowId));
  check(
    "a deleted workflow stops its step and gives up its threads",
    report.stopped.some((stop) => stop.agentId === "agent-quiet") &&
      JSON.stringify(report.removed) === JSON.stringify([threaded.workflowId]),
    { stopped: report.stopped, removed: report.removed },
  );

  const full = await startRun(workflows, "No thread left", FULL_AGENT, graphOf(FULL_AGENT, { runIn: "thread" }));
  const fullEnd = await runUntil(workflows, full.runId, (detail) => detail.run.status !== "running");
  check(
    "a step that gets no thread fails and says why",
    agentStep(fullEnd)?.status === "failed" && agentStep(fullEnd)?.error === NO_THREAD_LEFT,
    agentStep(fullEnd),
  );

  const lost = await startRun(workflows, "Lost picture", "agent-lost", assetsGraph("agent-lost", [DELETED_FILE]));
  const lostEnd = await runUntil(workflows, lost.runId, (detail) => detail.run.status !== "running");
  check(
    "a deleted file fails the agent step with the missing-picture reason",
    agentStep(lostEnd)?.status === "failed" &&
      agentStep(lostEnd)?.error === sourceText("error.workflow.mediaInputMissing"),
    agentStep(lostEnd),
  );
  check(
    "the agent of a deleted file gets no message",
    !report.handoffs.some((handoff) => handoff.agentId === "agent-lost"),
    report.handoffs,
  );

  const fileIds = Array.from({ length: INPUT_LIMITS.attachments + 1 }, (_, index) => `file-${index}`);
  const many = await startRun(workflows, "Many files", "agent-many", assetsGraph("agent-many", fileIds));
  const manyEnd = await runUntil(workflows, many.runId, (detail) => detail.run.status !== "running");
  check(
    "too many files fail the agent step with the attachment limit",
    agentStep(manyEnd)?.status === "failed" &&
      agentStep(manyEnd)?.error === sourceText("error.backend.attachLimit", { limit: INPUT_LIMITS.attachments }),
    agentStep(manyEnd),
  );
  check(
    "the agent of too many files gets no message",
    !report.handoffs.some((handoff) => handoff.agentId === "agent-many"),
    report.handoffs,
  );

  const modelRun = async (title: string, task: string, pictures: readonly string[]) => {
    const run = await startRun(workflows, title, "unused", modelGraph(task, pictures));
    return runUntil(workflows, run.runId, (detail) => detail.run.status !== "running");
  };

  const seen = await modelRun("Model pictures", "Describe the pictures.", ["asset-file", "asset-file"]);
  check("a model step with pictures is done", modelStep(seen)?.status === "done", modelStep(seen));
  check(
    "the model step gets the files of the image step and the asset, each one time",
    JSON.stringify(requestFor("Describe the pictures.")?.images) ===
      JSON.stringify([storedPath(GENERATED_FILE), storedPath("asset-file")]),
    requestFor("Describe the pictures."),
  );

  const plain = await modelRun("Model text", "Summarize the text.", []);
  check(
    "a model step with only a text edge gets no picture",
    modelStep(plain)?.status === "done" && requestFor("Summarize the text.")?.images.length === 0,
    requestFor("Summarize the text."),
  );

  const notes = await modelRun("Model notes", "Read the notes.", [NOTES_FILE]);
  check(
    "a file that is not a picture fails the model step with the picture-type reason",
    modelStep(notes)?.status === "failed" && modelStep(notes)?.error === sourceText("error.workflow.modelImageType"),
    modelStep(notes),
  );
  check("the model of a file that is not a picture gets no request", requestFor("Read the notes.") === undefined);

  const gone = await modelRun("Model lost picture", "Find the lost picture.", [DELETED_FILE]);
  check(
    "a deleted picture fails the model step with the missing-picture reason",
    modelStep(gone)?.status === "failed" && modelStep(gone)?.error === sourceText("error.workflow.mediaInputMissing"),
    modelStep(gone),
  );
  check("the model of a deleted picture gets no request", requestFor("Find the lost picture.") === undefined);

  const crowd = await modelRun("Model many pictures", "Count the pictures.", fileIds);
  check(
    "too many pictures fail the model step with the attachment limit",
    modelStep(crowd)?.status === "failed" &&
      modelStep(crowd)?.error === sourceText("error.backend.attachLimit", { limit: INPUT_LIMITS.attachments }),
    modelStep(crowd),
  );
  check("the model of too many pictures gets no request", requestFor("Count the pictures.") === undefined);

  waitsInQueue = true;
  const waits = await startRun(workflows, "Provider wait", "waiting-agent");
  const shownWait = async () => {
    published.length = 0;
    await runCauseEffect(workflows.sweep());
    await runCauseEffect(workflows.sweep());
    const step = agentStep(await runCauseEffect(workflows.run(waits.runId)));
    return { step, updates: published.filter((id) => id === step?.workflowId).length };
  };
  await shownWait();
  for (const wait of [
    { provider: "ChatGPT", retryAt: "2026-12-24T14:20:00.000Z" },
    { provider: "ChatGPT", retryAt: null },
  ]) {
    providerWait = wait;
    const { step, updates } = await shownWait();
    check(
      `a queued step shows the start wait of its provider, and the screen gets it one time (${wait.retryAt})`,
      step?.status === "running" &&
        step.waiting === true &&
        JSON.stringify(step.startWait) === JSON.stringify(wait) &&
        updates === 1,
      { step, updates },
    );
  }
  const afterStatusEvent = async () => {
    published.length = 0;
    await Effect.runPromise(workflows.notice({ type: "status", status: PROVIDER_STATUS }));
    for (let turn = 0; turn < 50; turn += 1) await new Promise((done) => setImmediate(done));
    return published.filter((id) => id === waits.workflowId).length;
  };
  providerWait = { provider: "ChatGPT", retryAt: "2026-12-24T14:50:00.000Z" };
  check("a provider status event refreshes the start wait", (await afterStatusEvent()) === 1);
  check("the same provider status event sends no second update", (await afterStatusEvent()) === 0);
  waitsInQueue = false;
  check("a provider status event starts no other workflow work", (await afterStatusEvent()) === 0);
  const started = await shownWait();
  check(
    "a step that starts shows no start wait",
    started.step?.waiting === undefined && started.step?.startWait === undefined && started.updates === 1,
    started,
  );

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
} finally {
  await close().catch(() => {});
  await rm(directory, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "passed" : "FAILED"}: ${report.checks.length} checks; ${OUT}/report.json\n`);
  if (report.failure) process.stderr.write(`${report.failure}\n`);
  process.exitCode = report.passed ? 0 : 1;
}
