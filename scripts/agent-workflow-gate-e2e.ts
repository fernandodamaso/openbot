import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentAccessLevel } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import type { WorkflowsHandle } from "../src/backend/workflows/workflows";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import type { ToolLog } from "./provider-fakes/tool-calls";
import { waitFor, waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-workflow-gate-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-workflow-gate-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { WorkflowGitHubStore } = await import("../src/backend/workflows/workflow-github-store");
const { WorkflowRunStore } = await import("../src/backend/workflows/workflow-run-store");
const { WorkflowStore } = await import("../src/backend/workflows/workflow-store");
const { workflowScheduleDueAt } = await import("../src/backend/workflows/workflow-triggers");
const { createWorkflows } = await import("../src/backend/workflows/workflows");

const CALL_MARK = "WORKFLOW-CALL";
const PERSON = { id: "local", name: "Alex" };
const MEMBER = { id: "member-remote", name: "Sam" };
const REFUSAL = "Only a person's message";
let memberLevel: AgentAccessLevel = "chat";

interface WorkflowToolArgs {
  workflowId?: string;
  title?: string;
  brief?: string;
  ops?: (
    | { op: "add"; ref: string; kind: "trigger"; fields: { trigger: "manual" } }
    | { op: "add"; ref: string; kind: "agent"; fields: { agentId: string } }
    | { op: "update"; node: string; fields: { schedule: { kind: string } } }
  )[];
}

const toolLogs = () => readJsonLines<ToolLog>(fakeLog);

const report: {
  calls: { name: string; turnId: string; success: boolean | null; text: string }[];
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };

const pass = makePass(report.checks);

await writeFile(fakeCodex, fakeCodexProgram({ logPath: fakeLog, callMark: CALL_MARK }), { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
let workflows: WorkflowsHandle | null = null;
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
  channelRemotePerson: (personId) => personId === MEMBER.id,
  channelPersonAgentLevel: (personId) => (personId === MEMBER.id ? memberLevel : "manage"),
  personCanAdminister: (personId) => personId !== MEMBER.id,
  approvalAutomation: {
    autoApproves: () => true,
    set: () => Effect.succeed({ defaultAutoApprove: true, autoApproveOverrides: {} }),
  },
  workflowTools: () => {
    assert.ok(workflows, "The workflow service is not ready.");
    return workflows;
  },
});

const approvals: { requestId: string | number; reason: string | null }[] = [];
agents.on("event", (event) => {
  if (event.type === "approval") approvals.push({ requestId: event.approval.requestId, reason: event.approval.reason });
});

async function logged(name: string, before: number) {
  const entry = await waitFor(`${name} tool result`, () => toolLogs()[before]);
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry.error);
  report.calls.push({ name, turnId: entry.turnId, success: entry.result?.success === true, text });
  return { success: entry.result?.success === true, text };
}

const callText = (tool: string, args: WorkflowToolArgs) =>
  `${CALL_MARK} <<ARGS${JSON.stringify({ __tool: tool, ...args })}ARGS>>`;

async function callFromChat(
  name: string,
  agentId: string,
  tool: string,
  args: WorkflowToolArgs,
  sender: { id: string; name: string } = PERSON,
) {
  const before = toolLogs().length;
  await runCauseEffect(agents.sendMessage({ agentId, text: callText(tool, args) }, sender));
  const result = await logged(name, before);
  await waitForIdle(agents, agentId);
  return result;
}

async function deleteWithAnswer(name: string, agentId: string, workflowId: string, decision: "accept" | "decline") {
  const before = approvals.length;
  const result = callFromChat(name, agentId, "delete_workflow", { workflowId });
  const approval = await waitFor(`${name} approval`, () => approvals[before]);
  await runCauseEffect(agents.respondToApproval({ requestId: approval.requestId, decision }));
  return { ...(await result), reason: approval.reason };
}

async function callFromRoutine(name: string, agentId: string, tool: string, args: WorkflowToolArgs) {
  const before = toolLogs().length;
  const routine = agents.createRoutine({
    agentId,
    name,
    instruction: callText(tool, args),
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
  });
  await runCauseEffect(agents.testRoutine({ agentId, routineId: routine.id }));
  const result = await logged(name, before);
  await waitForIdle(agents, agentId);
  return result;
}

function threadsIdle(agentId: string) {
  return waitFor("the side thread turns to end", () =>
    agents.listTasks(agentId).tasks.every((task) => task.state !== "running" && task.state !== "queued"),
  );
}

async function callFromNewThread(name: string, agentId: string, tool: string, args: WorkflowToolArgs) {
  const before = toolLogs().length;
  await runCauseEffect(agents.startTask({ agentId, text: callText(tool, args) }, PERSON));
  const result = await logged(name, before);
  await threadsIdle(agentId);
  return result;
}

async function stored(workflowId: string) {
  assert.ok(workflows);
  const summary = (await Effect.runPromise(workflows.list())).find((item) => item.id === workflowId);
  if (!summary) return null;
  const detail = await Effect.runPromise(workflows.get(workflowId));
  return { title: summary.title, revision: detail.revision, nodes: detail.graph.nodes.length };
}

try {
  await runCauseEffect(agents.initialize());
  workflows = await Effect.runPromise(
    createWorkflows({
      store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
      runs: new WorkflowRunStore({ database }),
      github: new WorkflowGitHubStore({ database }),
      githubApp: () => null,
      delivery: () => ({ status: "running", turnId: null, error: null }),
      turnAnswer: () => null,
      sendHandoff: () => Effect.succeed(`delivery-${crypto.randomUUID()}`),
      stopDelivery: () => Effect.void,
      generateText: () => Effect.fail({ message: "No model step runs in this test." }),
      notify: () => {},
      connectionOn: () => false,
      post: () => Effect.die(new Error("No output step runs in this test.")),
      changed: () => {},
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Builder",
      description: "Builder makes workflows.",
      avatarSeed: "builder",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitForIdle(agents, agent.id);

  const created = await callFromChat("create from the person", agent.id, "edit_workflow", {
    title: "Gate check",
    ops: [{ op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } }],
  });
  const workflowId = created.success
    ? z.object({ workflowId: z.string() }).parse(JSON.parse(created.text)).workflowId
    : "";
  const before = await stored(workflowId);
  pass("A person's message can create a workflow", created.success && before?.nodes === 1, created.text);
  assert.ok(before);

  const badArgs = await callFromChat("edit with a field that is an object", agent.id, "edit_workflow", {
    workflowId,
    ops: [{ op: "update", node: "start", fields: { schedule: { kind: "daily" } } }],
  });
  pass(
    "Bad arguments give a tool failure that names the field",
    !badArgs.success &&
      badArgs.text.includes("ops.0.fields.schedule") &&
      JSON.stringify(await stored(workflowId)) === JSON.stringify(before),
    badArgs.text,
  );

  const read = await callFromRoutine("read from a routine run", agent.id, "read_workflow", { workflowId });
  pass("A routine run can read a workflow", read.success && read.text.includes("trigger"), read.text);
  const listed = await callFromRoutine("list from a routine run", agent.id, "list_workflows", {});
  pass("A routine run can list workflows", listed.success && listed.text.includes("Gate check"), listed.text);
  for (const [tool, args] of [
    ["edit_workflow", { workflowId, title: "Changed by a run" }],
    ["run_workflow", { workflowId }],
    ["delete_workflow", { workflowId }],
  ] as const) {
    const refused = await callFromRoutine(`${tool} from a routine run`, agent.id, tool, args);
    pass(`A routine run cannot use ${tool}`, !refused.success && refused.text.includes(REFUSAL), refused.text);
  }
  const runsAfterRoutine = await callFromChat("runs after the routine", agent.id, "read_workflow_runs", {
    workflowId,
  });
  pass(
    "The refused calls changed and ran nothing",
    JSON.stringify(await stored(workflowId)) === JSON.stringify(before) &&
      runsAfterRoutine.success &&
      z.object({ runs: z.array(z.unknown()) }).parse(JSON.parse(runsAfterRoutine.text)).runs.length === 0,
    runsAfterRoutine.text,
  );

  const memberFlow = await callFromChat("create a workflow with an agent step", agent.id, "edit_workflow", {
    title: "Member check",
    ops: [{ op: "add", ref: "step", kind: "agent", fields: { agentId: agent.id } }],
  });
  const memberFlowId = memberFlow.success
    ? z.object({ workflowId: z.string() }).parse(JSON.parse(memberFlow.text)).workflowId
    : "";
  const memberBefore = await stored(memberFlowId);
  assert.ok(memberBefore, memberFlow.text);

  const readFromMember = await callFromChat(
    "read from a team member",
    agent.id,
    "read_workflow",
    { workflowId: memberFlowId },
    MEMBER,
  );
  pass("A team member's message can read a workflow", readFromMember.success, readFromMember.text);
  const listFromMember = await callFromChat("list from a team member", agent.id, "list_workflows", {}, MEMBER);
  pass(
    "A team member's message can list workflows",
    listFromMember.success && listFromMember.text.includes("Member check"),
    listFromMember.text,
  );

  const chatOnlyEdit = await callFromChat(
    "edit from a member who only chats",
    agent.id,
    "edit_workflow",
    { workflowId: memberFlowId, title: "Changed by a member" },
    MEMBER,
  );
  pass(
    "A member who does not manage the step agent cannot change the workflow",
    !chatOnlyEdit.success &&
      chatOnlyEdit.text.includes("does not manage") &&
      JSON.stringify(await stored(memberFlowId)) === JSON.stringify(memberBefore),
    chatOnlyEdit.text,
  );

  memberLevel = "view";
  const viewOnlyRun = await callFromChat(
    "run from a member who only views",
    agent.id,
    "run_workflow",
    { workflowId: memberFlowId },
    MEMBER,
  );
  pass(
    "A member who cannot chat with the step agent cannot run the workflow",
    !viewOnlyRun.success && viewOnlyRun.text.includes("cannot run it"),
    viewOnlyRun.text,
  );

  memberLevel = "none";
  const noAccessList = await callFromChat("list from a member without access", agent.id, "list_workflows", {}, MEMBER);
  const noAccessRead = await callFromChat(
    "read from a member without access",
    agent.id,
    "read_workflow",
    { workflowId: memberFlowId },
    MEMBER,
  );
  pass(
    "A member without access to the step agent does not see the workflow",
    noAccessList.success &&
      !noAccessList.text.includes(memberFlowId) &&
      !noAccessRead.success &&
      noAccessRead.text.includes(`No workflow ${memberFlowId}`),
    `${noAccessList.text} ${noAccessRead.text}`,
  );

  memberLevel = "manage";
  const fromMember = await callFromChat(
    "edit from a member who manages the agent",
    agent.id,
    "edit_workflow",
    { workflowId: memberFlowId, title: "Changed by a member" },
    MEMBER,
  );
  pass(
    "A member who manages each step agent can change the workflow",
    fromMember.success && (await stored(memberFlowId))?.title === "Changed by a member",
    fromMember.text,
  );
  const createdByMember = await callFromChat(
    "create from a team member",
    agent.id,
    "edit_workflow",
    { title: "Made by a member", ops: [{ op: "add", ref: "start", kind: "trigger", fields: { trigger: "manual" } }] },
    MEMBER,
  );
  pass("A team member's message can create a workflow", createdByMember.success, createdByMember.text);

  const fromThread = await callFromNewThread("edit from the person's side thread", agent.id, "edit_workflow", {
    workflowId,
    title: "Gate check 2",
  });
  const renamed = await stored(workflowId);
  pass(
    "A person's message in a side thread they opened can use edit_workflow",
    fromThread.success && renamed?.title === "Gate check 2",
    fromThread.text,
  );
  assert.ok(renamed);

  const started = await callFromChat("start a thread as the agent", agent.id, "start_task", {
    title: "Agent thread",
    brief: "Say hello.",
  });
  await threadsIdle(agent.id);
  const agentThread = agents.listTasks(agent.id).tasks.find((task) => task.origin === "agent");
  assert.ok(started.success && agentThread, started.text);
  const beforeAgentThread = toolLogs().length;
  await runCauseEffect(
    agents.sendMessage(
      { agentId: agent.id, taskId: agentThread.id, text: callText("edit_workflow", { workflowId, title: "No" }) },
      PERSON,
    ),
  );
  const inAgentThread = await logged("edit in the agent's thread", beforeAgentThread);
  await threadsIdle(agent.id);
  pass(
    "A person's message in a thread that the agent started cannot use edit_workflow",
    !inAgentThread.success &&
      inAgentThread.text.includes(REFUSAL) &&
      JSON.stringify(await stored(workflowId)) === JSON.stringify(renamed),
    inAgentThread.text,
  );

  const run = await callFromChat("run from the person", agent.id, "run_workflow", { workflowId });
  pass("A person's message can run a workflow", run.success && run.text.includes("runId"), run.text);
  pass("No refused call showed an approval card", approvals.length === 0, JSON.stringify(approvals));
  const declined = await deleteWithAnswer("delete declined", agent.id, workflowId, "decline");
  pass(
    "A delete waits for the person's approval, also with Full access, and a decline keeps the workflow",
    declined.reason?.includes("Gate check 2") === true &&
      !declined.success &&
      declined.text.includes("declined") &&
      (await stored(workflowId)) !== null,
    `${declined.reason} ${declined.text}`,
  );
  const removed = await deleteWithAnswer("delete from the person", agent.id, workflowId, "accept");
  pass(
    "A person's message can delete a workflow after the approval",
    removed.success && (await stored(workflowId)) === null,
    removed.text,
  );

  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  if (workflows) await Effect.runPromise(workflows.close()).catch(() => {});
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
