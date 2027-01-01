import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import type {
  ClientComputerCommandEvent,
  ClientComputerUnattended,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import { Effect } from "effect";
import { mcpTaskSenderId } from "../src/backend/agent/mcp-task-access";
import type { WorkflowsHandle } from "../src/backend/workflows/workflows";
import { ClientComputerHub } from "../src/main/client-computer-hub";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser } from "./provider-fakes/host";
import { waitFor, waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/client-computer-unattended-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-computer-unattended-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const planFile = join(root, "plan.json");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { duplicateAgentIntoLayout } = await import("../src/backend/agent/duplication-gate");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { SidebarLayoutStore } = await import("../src/backend/sidebar-layout-store");
const { WorkflowGitHubStore } = await import("../src/backend/workflows/workflow-github-store");
const { WorkflowRunStore } = await import("../src/backend/workflows/workflow-run-store");
const { WorkflowStore } = await import("../src/backend/workflows/workflow-store");
const { workflowScheduleDueAt } = await import("../src/backend/workflows/workflow-triggers");
const { createWorkflows } = await import("../src/backend/workflows/workflows");

const FAKE_CODEX = fakeCodexProgram({
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath: fakeLog,
  setup: `const plan = () => JSON.parse(require("node:fs").readFileSync(${JSON.stringify(planFile)}, "utf8"));`,
  cases: `
    case "turn/start": {
      const text = inputText(message);
      const turnId = startTurn(message, "turn-" + process.pid + "-" + (++turns));
      const step = [...text.matchAll(/STEP:([a-z-]+)/g)].at(-1)?.[1];
      const call = step && plan()[step];
      log({ started: turnId, step: step ?? null, note: text.includes("Olga PC") });
      if (!call) return setTimeout(() => finish(params.threadId, turnId), 20);
      if (call.say) return setTimeout(() => finish(params.threadId, turnId, call.say), 20);
      return callTool(params.threadId, turnId, call.tool, call.args);
    }`,
});

interface FakeEntry {
  started?: string;
  step?: string | null;
  note?: boolean;
  turnId?: string;
  result?: { success: boolean; contentItems: { text?: string }[] } | null;
}

interface StepResult {
  success: boolean;
  text: string;
  note: boolean;
}

const OWNER = { id: "member-olga", name: "Olga" };
const OTHER = { id: "member-tom", name: "Tom" };
const MCP_CLIENT = { id: mcpTaskSenderId("unattended-check"), name: "Script client" };
const OWNER_SESSION = "session-olga-desktop";
const RUN = { action: "run", command: "echo update" };

const report: { checks: { name: string; passed: boolean; detail: unknown }[]; passed: boolean; error?: string } = {
  checks: [],
  passed: false,
};

function check(name: string, passed: boolean, detail: unknown): void {
  report.checks.push({ name, passed, detail });
  process.stdout.write(`${passed ? "ok" : "FAIL"} ${name}\n`);
}

const plan: Record<string, { tool: string; args: unknown } | { say: string }> = {};
function savePlan(step: string, entry: (typeof plan)[string]): string {
  plan[step] = entry;
  writeFileSync(planFile, JSON.stringify(plan));
  return `STEP:${step}`;
}
const planStep = (step: string, tool: string, args: unknown) => savePlan(step, { tool, args });
const sayStep = (step: string, say: string) => savePlan(step, { say });
const computerStep = (step: string, args: unknown = RUN) => planStep(step, "user_computer", args);

const entries = () => readJsonLines<FakeEntry>(fakeLog);

async function stepResult(step: string): Promise<StepResult> {
  const started = await waitFor(`the turn of ${step}`, () => entries().find((entry) => entry.step === step));
  const ended = await waitFor(`the tool result of ${step}`, () =>
    entries().find((entry) => entry.turnId === started.started),
  );
  return {
    success: ended.result?.success === true,
    text: ended.result?.contentItems.map((item) => item.text ?? "").join("\n") ?? "",
    note: started.note === true,
  };
}

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
writeFileSync(planFile, "{}");
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const computers = new ClientComputerHub();
const commands: ClientComputerCommandEvent[] = [];
computers.subscribe((memberId, sessionId, event) => {
  if (memberId !== OWNER.id || sessionId !== OWNER_SESSION || "cancel" in event) return false;
  commands.push(event);
  queueMicrotask(() =>
    computers.resolve(memberId, sessionId, {
      id: event.id,
      ok: true,
      result: { text: "Exit code: 0\nupdate", image: null },
    }),
  );
  return true;
});
const share = (unattended: ClientComputerUnattended | undefined) =>
  computers.setPresence(OWNER.id, OWNER_SESSION, {
    sharing: true,
    computer: {
      id: "machine-olga",
      name: "Olga PC",
      platform: "linux",
      home: "/home/olga",
      shell: "bash",
      access: "full",
      ...(unattended === undefined ? {} : { unattended }),
    },
  });
let workflows: WorkflowsHandle | null = null;
let handoffsFail = false;
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  clientComputer: computers,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
  workflowTools: () => {
    assert.ok(workflows, "The workflow service is not ready.");
    return workflows;
  },
});
agents.on("event", (event) => {
  if (event.type === "approval")
    void runCauseEffect(agents.respondToApproval({ requestId: event.approval.requestId, decision: "accept" }));
});

async function createAgent(name: string) {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Keeps computers up to date.",
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitForIdle(agents, agent.id);
  return agent;
}

try {
  await runCauseEffect(agents.initialize());
  const flows = await Effect.runPromise(
    createWorkflows({
      store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
      runs: new WorkflowRunStore({ database }),
      github: new WorkflowGitHubStore({ database }),
      githubApp: () => null,
      delivery: (deliveryId) => {
        const found = mailbox.getDelivery(deliveryId)?.delivery;
        return found ? { status: found.status, turnId: found.turnId, error: found.error } : null;
      },
      turnAnswer: () => null,
      sendHandoff: (input) =>
        handoffsFail
          ? Effect.fail({ cause: new Error("The agent cannot take work now.") })
          : agents.enqueueRoutineHandoff(input),
      stopDelivery: (agentId, deliveryId) => agents.stopHandoff(agentId, deliveryId),
      generateText: () => Effect.fail({ message: "No model step runs in this test." }),
      notify: () => {},
      connectionOn: () => false,
      post: () => Effect.die(new Error("No output step runs in this test.")),
      changed: () => {},
      rearm: () => {},
      timezone: () => "UTC",
    }),
  );
  workflows = flows;
  const ada = await createAgent("Ada");
  const max = await createAgent("Max");

  const chat = async (step: string, agentId: string, person: { id: string; name: string }) => {
    await runCauseEffect(agents.sendMessage({ agentId, text: `Update it. ${computerStep(step)}` }, person));
    const result = await stepResult(step);
    await waitForIdle(agents, agentId);
    return result;
  };
  const routine = async (step: string, agentId: string, instruction = computerStep(step)) => {
    const created = agents.createRoutine({
      agentId,
      name: step,
      instruction,
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
    await runCauseEffect(agents.testRoutine({ agentId, routineId: created.id }));
    const result = await stepResult(step);
    await waitForIdle(agents, agentId);
    return result;
  };
  const request = async (step: string, start: (instruction: string) => Promise<unknown>) => {
    const text = `Update it. ${computerStep(step)}`;
    const asking = `${step}-ask`;
    await start(planStep(asking, "send_message", { recipientAgentIds: [ada.id], text, expectsReply: false }));
    await stepResult(asking);
    const result = await stepResult(step);
    await waitForIdle(agents, ada.id);
    await waitForIdle(agents, max.id);
    return result;
  };
  const channelId = randomUUID();
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: {
          name: "Updates",
          title: "",
          instructions: "",
          members: [{ agentId: ada.id }, { agentId: max.id }],
          leadAgentId: ada.id,
        },
      },
      OWNER,
    ),
  );
  const channelIdle = () =>
    waitFor("the channel to be idle", () =>
      agents.channels.store
        .assignments(channelId)
        .every((item) => !["queued", "starting", "running"].includes(item.state)),
    );
  const channel = async (step: string, agentId: string, instruction = computerStep(step), person = OTHER) => {
    await runCauseEffect(
      agents.channels.command(
        {
          type: "send",
          operationId: randomUUID(),
          channelId,
          text: `Update it. ${instruction}`,
          recipientAgentId: agentId,
          replyToMessageId: null,
          attachmentDraftIds: [],
        },
        person,
      ),
    );
    const result = await stepResult(step);
    await channelIdle();
    return result;
  };
  const connection = agents.messaging.store.ensureConnection("discord", "guild-1", "Test server");
  agents.messaging.store.updateConnection(connection.connectionId, { enabled: true });
  const outsideChat = (instruction: string) =>
    runCauseEffect(
      agents.messaging.receive({
        connectionId: connection.connectionId,
        agentId: max.id,
        platformChannelId: "channel-1",
        threadKey: "100",
        isDirect: false,
        title: "#general",
        text: instruction,
        sourcePaths: [],
        origin: { authorId: "user-1", authorName: "Stranger", platformMessageId: randomUUID() },
        idempotencyKey: `discord:${randomUUID()}`,
      }),
    );

  share(undefined);
  const before = {
    chat: await chat("before-chat", ada.id, OWNER),
    routine: await routine("before-routine", ada.id),
    channel: await channel("before-channel", ada.id),
    request: await request("before-request", (text) =>
      runCauseEffect(agents.sendMessage({ agentId: max.id, text }, OWNER)),
    ),
  };
  check(
    "a computer with no choice, as an older desktop app shares it, works only for the owner's own chat message",
    before.chat.success &&
      commands.length === 1 &&
      commands[0]?.unattended === undefined &&
      [before.routine, before.channel, before.request].every(
        (result) => !result.success && !result.note && result.text.includes("Use without my message"),
      ),
    before,
  );

  share([ada.id]);
  commands.length = 0;
  const granted = {
    routine: await routine("granted-routine", ada.id),
    channel: await channel("granted-channel", ada.id),
    request: await request("granted-request", (text) =>
      runCauseEffect(agents.sendMessage({ agentId: max.id, text }, OWNER)),
    ),
    otherMember: await chat("granted-member", ada.id, OTHER),
  };
  check(
    "a chosen agent uses the computer in a routine, in a channel, for another agent and for another member, and each command says that no message from the owner started it",
    Object.values(granted).every((result) => result.success && result.text.includes("update")) &&
      commands.length === 4 &&
      commands.every((command) => command.unattended === true && command.agentId === ada.id),
    { granted, commands },
  );
  check(
    "the agent learns at the start of that work which computer it can use",
    granted.routine.note && granted.request.note,
    granted,
  );
  commands.length = 0;
  const own = await chat("granted-own", ada.id, OWNER);
  check(
    "the owner's own message still counts as the owner's message",
    own.success && commands.length === 1 && commands[0]?.unattended === undefined,
    { own, commands },
  );

  commands.length = 0;
  const notChosen = {
    routine: await routine("other-routine", max.id),
    channel: await channel("other-channel", max.id),
  };
  check(
    "an agent that is not chosen cannot use the computer without the owner's message",
    commands.length === 0 && Object.values(notChosen).every((result) => !result.success && !result.note),
    notChosen,
  );

  share("all");
  await outsideChat(`Update it. ${computerStep("outside-direct")}`);
  const outsideDirect = await stepResult("outside-direct");
  await waitForIdle(agents, max.id);
  const outsideRequest = await request("outside-request", outsideChat);
  const scriptEvent = (name: string) => async (instruction: string) => {
    const created = agents.createRoutine({
      agentId: max.id,
      name,
      instruction,
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
    await runCauseEffect(agents.updateAgent({ agentId: max.id, allowAutomation: true }));
    await runCauseEffect(
      agents.runRoutineFromAutomation({ agentId: max.id, routineId: created.id, payload: "A script event." }),
    );
  };
  const outsideRoutine = await request("outside-routine", scriptEvent("Script"));
  check(
    "with all agents chosen, an outside chat message and a script event reach no computer, also through another agent",
    commands.length === 0 &&
      [outsideDirect, outsideRequest, outsideRoutine].every(
        (result) => !result.success && !result.note && result.text.includes("from outside the OpenBot app"),
      ),
    { outsideDirect, outsideRequest, outsideRoutine },
  );

  const outsideTool = async (step: string, tool: string, args: unknown) => {
    await outsideChat(planStep(step, tool, args));
    const result = await stepResult(step);
    await waitForIdle(agents, max.id);
    return result;
  };
  const adaRoutine = (name: string, step: string) =>
    agents.createRoutine({
      agentId: ada.id,
      name,
      instruction: computerStep(step),
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    });
  const runs = async (agentId: string, routineId: string, step: string) => {
    agents.updateRoutine({ agentId, routineId, instruction: computerStep(step) });
    await runCauseEffect(agents.testRoutine({ agentId, routineId }));
    const result = await stepResult(step);
    await waitForIdle(agents, agentId);
    return result;
  };
  const blocked = (result: StepResult) =>
    !result.success && !result.note && result.text.includes("from outside the OpenBot app");

  share([]);
  const outsideCreate = await outsideTool("outside-create", "create_routine", {
    agentId: ada.id,
    name: "Later",
    instruction: computerStep("later-planned"),
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
  });
  const later = agents.listRoutines(ada.id).find((item) => item.name === "Later");
  assert.ok(later, "The outside message made no routine.");
  share([ada.id]);
  commands.length = 0;
  const laterRun = await runs(ada.id, later.id, "later-run");
  check(
    "a routine that an outside chat made for a chosen agent cannot use the computer, also when the owner chose the agent after it and a person changed it",
    outsideCreate.success && blocked(laterRun) && commands.length === 0,
    { outsideCreate, laterRun, commands: [...commands] },
  );

  const sidebar = new SidebarLayoutStore(join(root, "sidebar-layout.json"));
  await runCauseEffect(sidebar.initialize());
  const { agent: copy } = await runCauseEffect(duplicateAgentIntoLayout(agents, sidebar, ada.id));
  await waitForIdle(agents, copy.id);
  share("all");
  const copied = agents.listRoutines(copy.id).find((item) => item.name === "Later");
  assert.ok(copied, "The copy of the agent has no routine.");
  const copiedRun = await runs(copy.id, copied.id, "copied-run");
  check(
    "a copy of that routine cannot use the computer either",
    blocked(copiedRun) && commands.length === 0,
    copiedRun,
  );

  const changed = adaRoutine("Changed", "changed-before");
  const changedBefore = await runs(ada.id, changed.id, "changed-first");
  const outsideChange = await outsideTool("outside-change", "update_routine", {
    agentId: ada.id,
    routineId: changed.id,
    active: true,
    instruction: computerStep("changed-planned"),
  });
  const changedAfter = await runs(ada.id, changed.id, "changed-after");
  check(
    "a routine of a person loses the computer when an outside chat changes it",
    changedBefore.success && outsideChange.success && blocked(changedAfter),
    { changedBefore, outsideChange, changedAfter },
  );

  const kept = adaRoutine("Kept", "kept-outside");
  const outsidePause = await outsideTool("outside-pause", "update_routine", {
    agentId: ada.id,
    routineId: kept.id,
    active: false,
  });
  const outsideTest = await outsideTool("outside-test", "test_routine", { agentId: ada.id, routineId: kept.id });
  const keptOutside = await stepResult("kept-outside");
  await waitForIdle(agents, ada.id);
  const keptOwn = await runs(ada.id, kept.id, "kept-own");
  check(
    "a run that an outside chat starts cannot use the computer, but the next run of the same routine can, also after an outside chat paused it",
    outsidePause.success && outsideTest.success && blocked(keptOutside) && keptOwn.success,
    { outsidePause, outsideTest, keptOutside, keptOwn },
  );

  const outsideThroughAda = (step: string) => (text: string) =>
    outsideChat(planStep(`${step}-ask`, "send_message", { recipientAgentIds: [ada.id], text, expectsReply: false }));
  const sideThread = async (step: string, start: (instruction: string) => Promise<unknown>) => {
    const back = computerStep(`${step}-back`);
    await start(
      planStep(`${step}-start`, "start_task", { title: step, brief: sayStep(`${step}-side`, `Ready. ${back}`) }),
    );
    const started = await stepResult(`${step}-start`);
    const result = await stepResult(`${step}-back`);
    await waitForIdle(agents, ada.id);
    await waitForIdle(agents, max.id);
    return { started, result };
  };
  const ownSide = await sideThread("own-side", (text) =>
    runCauseEffect(agents.sendMessage({ agentId: max.id, text }, OTHER)),
  );
  const outsideSide = await sideThread("outside-side", outsideThroughAda("outside-side"));
  check(
    "the report of a side thread counts as the work that started the thread",
    ownSide.result.success && blocked(outsideSide.result),
    { ownSide, outsideSide },
  );

  const channelAnswer = async (step: string, start: (instruction: string) => Promise<unknown>) => {
    const answer = sayStep(`${step}-answer`, `Ready. ${computerStep(`${step}-back`)}`);
    await start(planStep(`${step}-send`, "send_to_channel", { channelId, text: answer, recipientAgentIds: [ada.id] }));
    const sent = await stepResult(`${step}-send`);
    assert.ok(sent.success, sent.text);
    const result = await stepResult(`${step}-back`);
    await channelIdle();
    await waitForIdle(agents, ada.id);
    await waitForIdle(agents, max.id);
    return { sent, result };
  };
  const ownAnswer = await channelAnswer("own-channel", (text) =>
    runCauseEffect(agents.sendMessage({ agentId: max.id, text }, OTHER)),
  );
  const outsideAnswer = await channelAnswer("outside-channel", scriptEvent("Ask the channel"));
  check(
    "the answer of a channel counts as the work that asked the channel",
    ownAnswer.result.success && blocked(outsideAnswer.result),
    { ownAnswer, outsideAnswer },
  );

  const direct = agents.createRoutine(
    {
      agentId: ada.id,
      name: "Direct",
      instruction: computerStep("direct-planned"),
      active: true,
      timezone: "UTC",
      schedule: { kind: "daily", time: "09:00" },
    },
    { outsideWork: true },
  );
  const directRun = await runs(ada.id, direct.id, "direct-run");
  const directPaused = adaRoutine("Paused by a client", "direct-outside-test");
  await runCauseEffect(agents.testRoutine({ agentId: ada.id, routineId: directPaused.id }, { outsideWork: true }));
  const directTest = await stepResult("direct-outside-test");
  await waitForIdle(agents, ada.id);
  agents.updateRoutine({ agentId: ada.id, routineId: directPaused.id, active: false }, { outsideWork: true });
  const directAfterPause = await runs(ada.id, directPaused.id, "direct-after-pause");
  agents.updateRoutine({ agentId: ada.id, routineId: directPaused.id, active: true }, { outsideWork: true });
  const directAfterResume = await runs(ada.id, directPaused.id, "direct-after-resume");
  check(
    "a routine that an MCP client or a script makes, starts or turns on cannot use the computer, and a pause changes nothing",
    [directRun, directTest, directAfterResume].every(blocked) && directAfterPause.success,
    { directRun, directTest, directAfterPause, directAfterResume },
  );

  const channelRoutine = (name: string) => {
    const found = agents.listChannelRoutines(channelId).find((item) => item.name === name);
    assert.ok(found, `The channel has no routine ${name}.`);
    return found.id;
  };
  const makeChannelRoutine = (step: string, name: string, person: typeof OTHER) =>
    channel(
      step,
      ada.id,
      planStep(step, "channel_create_routine", {
        name,
        instruction: computerStep(`${step}-planned`),
        timezone: "UTC",
        schedule: { kind: "daily", time: "09:00" },
      }),
      person,
    );
  const runsInChannel = async (routineId: string, step: string) => {
    agents.updateChannelRoutine({ channelId, routineId, instruction: computerStep(step) });
    await runCauseEffect(agents.testChannelRoutine({ channelId, routineId }));
    const result = await stepResult(step);
    await channelIdle();
    return result;
  };
  const channelMade = {
    own: await makeChannelRoutine("own-channel-make", "Own", OTHER),
    outside: await makeChannelRoutine("outside-channel-make", "Outside", MCP_CLIENT),
  };
  const channelRuns = {
    own: await runsInChannel(channelRoutine("Own"), "own-channel-run"),
    outside: await runsInChannel(channelRoutine("Outside"), "outside-channel-run"),
  };
  const channelChange = await channel(
    "outside-channel-change",
    ada.id,
    planStep("outside-channel-change", "channel_update_routine", {
      routineId: channelRoutine("Own"),
      instruction: computerStep("outside-channel-planned"),
    }),
    MCP_CLIENT,
  );
  const channelChanged = await runsInChannel(channelRoutine("Own"), "changed-channel-run");
  check(
    "a channel routine works for a person, and loses the computer when outside work makes or changes it",
    channelMade.own.success &&
      channelMade.outside.success &&
      channelChange.success &&
      channelRuns.own.success &&
      blocked(channelRuns.outside) &&
      blocked(channelChanged),
    { channelMade, channelRuns, channelChange, channelChanged },
  );

  const flow = await runCauseEffect(flows.create({ title: "Update the computer" }));
  const workflowId = flow.summary.id;
  const saveFlow = async (step: string) => {
    const { revision } = await runCauseEffect(flows.get(workflowId));
    const saved = await runCauseEffect(
      flows.saveGraph({
        workflowId,
        baseRevision: revision,
        graph: {
          nodes: [
            { id: "work", kind: "agent", at: { x: 0, y: 0 }, fields: { agentId: ada.id, task: computerStep(step) } },
          ],
          edges: [],
          strokes: [],
        },
      }),
    );
    assert.ok(saved.ok);
  };
  const flowResult = async (step: string) => {
    const result = await stepResult(step);
    await waitForIdle(agents, ada.id);
    await Effect.runPromise(flows.sweep());
    return result;
  };
  const runFlow = async (step: string, outsideWork = false) => {
    await saveFlow(step);
    await runCauseEffect(flows.startRun({ workflowId, requestId: randomUUID(), outsideWork }));
    return flowResult(step);
  };
  const failThenRetry = async (step: string, start: () => Promise<string>) => {
    await saveFlow(step);
    handoffsFail = true;
    const stepId = await start();
    handoffsFail = false;
    await runCauseEffect(flows.retryStep({ stepId, requestId: randomUUID() }));
    return flowResult(step);
  };
  const failedStep = (runId: string) =>
    waitFor("the workflow step to fail", async () => {
      const { steps } = await runCauseEffect(flows.run(runId));
      return steps.find((item) => item.status === "failed")?.id;
    });
  const failedLoneStep = (outsideWork: boolean) => async () => {
    const step = await runCauseEffect(
      flows.runStep({ workflowId, nodeId: "work", requestId: randomUUID(), outsideWork }),
    );
    await waitFor("the lone step to fail", () => handoffsFail && Effect.runPromise(flows.sweep()).then(() => true));
    return step.id;
  };
  const failedRun = (outsideWork: boolean) => async () => {
    const { run } = await runCauseEffect(flows.startRun({ workflowId, requestId: randomUUID(), outsideWork }));
    return failedStep(run.id);
  };
  const flowRuns = {
    own: await runFlow("flow-own"),
    outside: await runFlow("flow-outside", true),
    ownAfter: await runFlow("flow-own-after"),
    ownRetry: await failThenRetry("flow-own-retry", failedRun(false)),
    outsideRetry: await failThenRetry("flow-outside-retry", failedRun(true)),
    ownStepRetry: await failThenRetry("flow-own-step", failedLoneStep(false)),
    outsideStepRetry: await failThenRetry("flow-outside-step", failedLoneStep(true)),
  };
  check(
    "a workflow run that outside work starts cannot use the computer, also after a person retries it, but the runs of a person can",
    [flowRuns.own, flowRuns.ownAfter, flowRuns.ownRetry, flowRuns.ownStepRetry].every((result) => result.success) &&
      [flowRuns.outside, flowRuns.outsideRetry, flowRuns.outsideStepRetry].every(blocked),
    flowRuns,
  );

  await scriptEvent("Change the workflow")(
    planStep("outside-flow-change", "edit_workflow", {
      workflowId,
      ops: [{ op: "update", node: "work", fields: { task: computerStep("flow-planned") } }],
    }),
  );
  const flowChange = await stepResult("outside-flow-change");
  await waitForIdle(agents, max.id);
  const flowChanged = await runFlow("flow-changed");
  check("a workflow loses the computer when outside work changes it", flowChange.success && blocked(flowChanged), {
    flowChange,
    flowChanged,
  });

  share([]);
  commands.length = 0;
  const takenAway = {
    routine: await routine("taken-routine", ada.id),
    channel: await channel("taken-channel", ada.id),
  };
  check(
    "when the owner takes the choice away, routines and channels lose the computer at once",
    commands.length === 0 && Object.values(takenAway).every((result) => !result.success && !result.note),
    takenAway,
  );

  assert.ok(
    report.checks.every((entry) => entry.passed),
    "A check failed.",
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.stdout.write(`${report.error}\n`);
  process.exitCode = 1;
} finally {
  if (workflows) await Effect.runPromise(workflows.close());
  await runCauseEffect(agents.stop());
  computers.dispose();
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`report: ${join(OUT, "report.json")}\n`);
  await rm(root, { recursive: true, force: true });
}
