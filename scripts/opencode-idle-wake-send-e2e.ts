import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type QueueDelivery, type TeamMemberSummary } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { TEAM_PROTOCOL_VERSION_HEADER } from "@openbot/contracts/team-protocol/v1";
import { TEAM_PROTOCOL_V9 } from "@openbot/contracts/team-protocol/v9";
import { HttpError } from "../src/main/team-api/http-error";
import type { TeamApiRequestContext } from "../src/main/team-api/request-context";
import { isProcessAlive } from "./dev-automation/registry-files";
import { idleAgentBrowser as browser, installFakeAgent, readJsonl, waitForProvider } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/opencode-background-turn-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-opencode-idle-wake-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const control = join(root, "control");
const logPath = join(root, "fake.jsonl");
const executable = join(root, "opencode", "bin", "opencode");
const geminiExecutable = join(root, "agy", "1.5.11", "bin", "antigravity");
const GEMINI = { provider: "antigravity", model: "gemini-4-neon", reasoningEffort: "medium" } as const;
const OPENCODE = { provider: "opencode", model: "opencode/big-pickle", reasoningEffort: "medium" } as const;
const IDLE_MS = 1_500;
const SEND_WAIT_MS = 5_000;

process.env.HOME = home;
process.env.OPENBOT_OPENCODE_PATH = executable;
process.env.OPENBOT_ANTIGRAVITY_PATH = geminiExecutable;
process.env.GEMINI_HOME = join(home, ".gemini");
mkdirSync(home, { recursive: true });
mkdirSync(control, { recursive: true });

const { RoutineFailureStreaks } = await import("../src/backend/agent/routine-failure-streak");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { routeAgentConversation } = await import("../src/main/team-api/route-agent-conversation");

interface FakeLine {
  event: string;
  pid: number;
  text?: string;
}

interface Sent {
  status: number;
  deliveryId: string | null;
  error: string | null;
  ms: number;
}

interface ModelChange {
  savedBeforeStart: boolean;
  error: string | null;
  provider: string | undefined;
  queuedProvider: string | undefined;
  messageRanOnOpenCode: boolean;
}

interface Report {
  passed: boolean;
  failures: string[];
  slowWake?: {
    sends: Sent[];
    readyBeforeAnswer: boolean;
    storedWhileStarting: string[];
    startsDuringWake: number;
    prompts: string[];
    statuses: string[];
  };
  changeAfterIdleStop?: ModelChange;
  changeAfterExit?: ModelChange;
  otherModelAnswered?: { pausedRoutineActive: boolean | undefined };
  exitWake?: { sends: Sent[]; readyBeforeAnswer: boolean; statuses: string[] };
  failedExitWake?: { send: Sent; status: string | null; error: string | null };
  failedWake?: { send: Sent; status: string | null; error: string | null };
  afterFailure?: { send: Sent; stored: boolean };
  error?: string;
  queue?: { text: string; status: string; error: string | null }[];
  fake?: FakeLine[];
}

const report: Report = { passed: false, failures: [] };

const member: TeamMemberSummary = {
  id: "member-ada",
  username: "ada",
  email: "ada@example.com",
  name: "Ada",
  role: "owner",
  createdAt: new Date(0).toISOString(),
  disabled: false,
};

const fakeLines = () => readJsonl<FakeLine>(logPath);
const setFlag = (name: string, on: boolean) => {
  if (on) writeFileSync(join(control, name), "");
  else rmSync(join(control, name), { force: true });
};

await installFakeAgent(executable, "opencode-idle-wake", { FAKE_LOG: logPath, FAKE_CONTROL: control });
await installFakeAgent(geminiExecutable, "provider-switch", {
  FAKE_FLAVOR: "antigravity",
  FAKE_LOG: join(root, "gemini.jsonl"),
  FAKE_CONTROL: control,
});
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "opencode",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "opencode" && provider !== "antigravity"),
  providerIdleRelease: { afterMs: IDLE_MS, checkMs: 100 },
});

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  const reply = (status: number, value: object | null) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(value));
    return "handled" as const;
  };
  const context: TeamApiRequestContext = {
    request,
    response,
    method: request.method ?? "GET",
    url,
    protocol: TEAM_PROTOCOL_V9,
    capabilities: new Set(),
    member,
    token: "token",
    sessionId: "session",
    sessionExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    fromChrome: false,
    sentMessage: () => {},
    agentLevel: () => "manage",
    json: reply,
    empty: (status) => reply(status, null),
  };
  const agentId = decodeURIComponent(url.pathname.split("/")[3] ?? "");
  routeAgentConversation(context, { agentId, action: "messages" }, { agents }).catch((error: unknown) =>
    reply(error instanceof HttpError ? error.status : 500, {
      error: error instanceof Error ? error.message : String(error),
    }),
  );
});
await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
const address = server.address();
const base = `http://127.0.0.1:${address && typeof address !== "string" ? address.port : 0}`;

async function post(agentId: string, text: string, clientMessageId: string): Promise<Sent> {
  const startedAt = Date.now();
  try {
    const response = await fetch(`${base}${TEAM_API_ROUTES.agent.messages(agentId)}`, {
      method: "POST",
      headers: { "content-type": "application/json", [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V9) },
      body: JSON.stringify({ text, clientMessageId }),
      signal: AbortSignal.timeout(SEND_WAIT_MS),
    });
    const body = await response.json();
    const deliveries = isDynamicRecord(body) && Array.isArray(body.deliveries) ? body.deliveries : [];
    const first = deliveries[0];
    return {
      status: response.status,
      deliveryId: isDynamicRecord(first) && isString(first.id) ? first.id : null,
      error: isDynamicRecord(body) && isString(body.error) ? body.error : null,
      ms: Date.now() - startedAt,
    };
  } catch (error) {
    return { status: 0, deliveryId: null, error: String(error), ms: Date.now() - startedAt };
  }
}

const deliveries = (agentId: string, text: string): QueueDelivery[] =>
  agents.listQueue(agentId).deliveries.filter((delivery) => delivery.text === text);
const idle = (agentId: string) =>
  !agents.listQueue(agentId).deliveries.some((delivery) => ["queued", "starting", "running"].includes(delivery.status));

async function idleStop(): Promise<void> {
  const pids = (await fakeLines()).filter((line) => line.event === "ready").map((line) => line.pid);
  const last = pids.at(-1);
  if (last === undefined) throw new Error("OpenCode never started.");
  await waitForProvider("OpenCode to stop after the idle time", async () => !isProcessAlive(last));
}

const agentNow = (agentId: string) => agents.listAgents().find((agent) => agent.id === agentId);

async function changeModelDuringStart(name: string, stopOpenCode: () => Promise<void>): Promise<ModelChange> {
  const text = `Message during the start of ${name}.`;
  const { id } = await runCauseEffect(
    agents.createAgentProfile({ name, description: "", avatarSeed: "model-change", avatarHue: null }),
  );
  await runCauseEffect(agents.updateAgent({ agentId: id, ...GEMINI }));
  await stopOpenCode();
  setFlag("go", false);
  setFlag("hold", true);
  let saved = false;
  const change = runCauseEffect(agents.updateAgent({ agentId: id, ...OPENCODE })).then(
    () => {
      saved = true;
      return null;
    },
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  await waitForProvider("OpenCode to start again", async () => {
    const last = (await fakeLines()).at(-1);
    return last?.event === "start" && isProcessAlive(last.pid);
  });
  const savedBeforeStart = saved;
  await runCauseEffect(agents.sendMessage({ agentId: id, text }));
  setFlag("go", true);
  const error = await change;
  const queuedProvider = agentNow(id)?.pendingRuntime?.provider;
  await waitForProvider(
    "the message and the model change to end",
    () => idle(id) && (error !== null || agentNow(id)?.provider === "opencode"),
  );
  return {
    savedBeforeStart,
    error,
    provider: agentNow(id)?.provider,
    queuedProvider,
    messageRanOnOpenCode: (await fakeLines()).some((line) => line.event === "prompt" && line.text?.includes(text)),
  };
}

function routinePausedByRefusedKey(agentId: string): string {
  const routine = agents.createRoutine({
    agentId,
    name: "Refused key routine",
    instruction: "Say hello.",
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "03:00" },
  });
  const at = new Date().toISOString();
  new RoutineFailureStreaks(database).save(routine.id, {
    routineUpdatedAt: routine.updatedAt,
    kind: "sign-in",
    cause: "authentication",
    count: 5,
    countedRunAt: null,
    firstAt: at,
    kindCount: 5,
    kindSince: at,
    provider: "opencode",
    accountId: null,
    choice: null,
    holdUntil: null,
    pausedAt: at,
  });
  return routine.id;
}

async function endOpenCode(): Promise<void> {
  const last = (await fakeLines()).filter((line) => line.event === "ready").at(-1);
  if (!last) throw new Error("OpenCode never started.");
  process.kill(last.pid);
  await waitForProvider("OpenCode to end", () => !isProcessAlive(last.pid));
}

try {
  await runCauseEffect(agents.initialize());
  const routineAgent = await runCauseEffect(
    agents.createAgentProfile({ name: "Refused key", description: "", avatarSeed: "refused-key", avatarHue: null }),
  );
  const pausedRoutine = routinePausedByRefusedKey(routineAgent.id);
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Idle wake",
      description: "Checks a message sent after OpenCode stopped for idleness.",
      avatarSeed: "idle-wake",
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  await waitForProvider(
    "the first turn to end",
    async () => (await fakeLines()).some((line) => line.event === "prompt") && idle(agent.id),
  );
  report.otherModelAnswered = {
    pausedRoutineActive: agents.listRoutines(routineAgent.id).find(({ id }) => id === pausedRoutine)?.active,
  };
  if (report.otherModelAnswered.pausedRoutineActive !== false)
    report.failures.push("An answer from one OpenCode model turned on a routine that a refused key paused.");

  await idleStop();
  setFlag("hold", true);
  const startsBefore = (await fakeLines()).filter((line) => line.event === "start").length;
  const sends = await Promise.all([
    post(agent.id, "Wake one.", "client-one"),
    post(agent.id, "Wake two.", "client-two"),
    post(agent.id, "Wake one.", "client-one"),
  ]);
  const readyBeforeAnswer = (await fakeLines()).filter((line) => line.event === "ready").length > 1;
  const storedWhileStarting = ["Wake one.", "Wake two."].flatMap((text) =>
    deliveries(agent.id, text).map((delivery) => `${text} ${delivery.status}`),
  );
  setFlag("go", true);
  await waitForProvider(
    "both woken messages to end",
    async () =>
      idle(agent.id) &&
      ["Wake one.", "Wake two."].every((text) => deliveries(agent.id, text).some((item) => item.status !== "queued")),
  );
  const lines = await fakeLines();
  report.slowWake = {
    sends,
    readyBeforeAnswer,
    storedWhileStarting,
    startsDuringWake: lines.filter((line) => line.event === "start").length - startsBefore,
    prompts: lines.filter((line) => line.event === "prompt").map((line) => line.text ?? ""),
    statuses: ["Wake one.", "Wake two."].flatMap((text) => deliveries(agent.id, text).map((item) => item.status)),
  };
  const [one, two, oneAgain] = sends;
  if (!sends.every((sent) => sent.status === 202))
    report.failures.push("A send after the idle stop did not return before OpenCode was ready.");
  if (readyBeforeAnswer) report.failures.push("OpenCode was ready before the sends returned.");
  if (storedWhileStarting.length !== 2)
    report.failures.push("The two messages were not stored once each while OpenCode started.");
  if (!one?.deliveryId || one.deliveryId !== oneAgain?.deliveryId || one.deliveryId === two?.deliveryId)
    report.failures.push("The repeated send did not return the first delivery.");
  if (report.slowWake.startsDuringWake !== 1)
    report.failures.push(`OpenCode started ${report.slowWake.startsDuringWake} times for one wake.`);
  if (!["Wake one.", "Wake two."].every((text) => report.slowWake?.prompts.some((prompt) => prompt.includes(text))))
    report.failures.push("OpenCode did not get both woken messages.");
  if (!report.slowWake.statuses.every((status) => status === "completed"))
    report.failures.push("A woken message did not complete.");

  const afterIdleStop = await changeModelDuringStart("Idle stop", idleStop);
  report.changeAfterIdleStop = afterIdleStop;
  if (!afterIdleStop.savedBeforeStart || afterIdleStop.error || !afterIdleStop.messageRanOnOpenCode)
    report.failures.push("A model change after the idle stop waited for OpenCode or was lost.");
  const afterExit = await changeModelDuringStart("Exit", endOpenCode);
  report.changeAfterExit = afterExit;
  if (afterExit.savedBeforeStart) report.failures.push("A model change did not wait for an OpenCode that had exited.");
  if (afterExit.error || afterExit.provider !== "opencode")
    report.failures.push("A message during the start of OpenCode lost the model change.");

  const exitTexts = ["After exit one.", "After exit two.", "After exit three."];
  const readyCount = async () => (await fakeLines()).filter((line) => line.event === "ready").length;
  await post(agent.id, "Before exit.", "client-before-exit");
  await waitForProvider("the message before the exit to end", () => idle(agent.id));
  setFlag("go", false);
  setFlag("hold", true);
  await endOpenCode();
  const readyBeforeExitSends = await readyCount();
  const exitSends: Sent[] = [];
  for (const text of exitTexts) exitSends.push(await post(agent.id, text, text.replaceAll(/\W/gu, "-")));
  const readyBeforeExitAnswer = (await readyCount()) > readyBeforeExitSends;
  setFlag("go", true);
  await waitForProvider("the messages after the exit to end", () => idle(agent.id));
  report.exitWake = {
    sends: exitSends,
    readyBeforeAnswer: readyBeforeExitAnswer,
    statuses: exitTexts.flatMap((text) => deliveries(agent.id, text).map((item) => item.status)),
  };
  if (!exitSends.every((sent) => sent.status === 202) || readyBeforeExitAnswer)
    report.failures.push("A send after OpenCode exited did not return before OpenCode was ready.");
  if (report.exitWake.statuses.join() !== "completed,completed,completed")
    report.failures.push("A message sent after OpenCode exited did not complete once.");

  setFlag("go", false);
  setFlag("fail", true);
  await endOpenCode();
  const failedExitSend = await post(agent.id, "Failed exit.", "client-failed-exit");
  setFlag("go", true);
  const failedExit = await waitForProvider("the failed start after the exit to fail the message", async () =>
    deliveries(agent.id, "Failed exit.").find((item) => item.status === "failed"),
  );
  report.failedExitWake = { send: failedExitSend, status: failedExit.status, error: failedExit.error ?? null };
  if (failedExitSend.status !== 202 || !failedExit.error)
    report.failures.push("A failed start after the exit left the message with no error.");
  setFlag("fail", false);
  await waitForProvider("OpenCode to come back", async () => {
    await post(agent.id, "Back again.", "client-back");
    return idle(agent.id) && deliveries(agent.id, "Back again.").some((item) => item.status === "completed");
  });

  await idleStop();
  setFlag("hold", false);
  setFlag("go", false);
  setFlag("fail", true);
  const failedSend = await post(agent.id, "Wake three.", "client-three");
  const failed = await waitForProvider("the failed wake to fail the message", async () =>
    deliveries(agent.id, "Wake three.").find((item) => item.status === "failed"),
  );
  report.failedWake = { send: failedSend, status: failed.status, error: failed.error ?? null };
  if (failedSend.status !== 202) report.failures.push("The send before a failed wake did not store the message.");
  if (!failed.error) report.failures.push("The failed wake left the message with no error.");

  const afterFailure = await post(agent.id, "Wake four.", "client-four");
  report.afterFailure = { send: afterFailure, stored: deliveries(agent.id, "Wake four.").length > 0 };
  if (afterFailure.status === 202 || report.afterFailure.stored)
    report.failures.push("A send after a failed start did not wait for the start and return its error.");

  report.passed = report.failures.length === 0;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  report.queue = agents
    .listAgents()
    .flatMap((agent) => agents.listQueue(agent.id).deliveries)
    .map((delivery) => ({ text: delivery.text, status: delivery.status, error: delivery.error ?? null }));
  report.fake = await fakeLines();
} finally {
  server.close();
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "idle-wake-send-report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
