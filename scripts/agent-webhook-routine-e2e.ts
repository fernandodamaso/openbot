import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS, type AgentEvent, routineConversationEvent } from "@openbot/contracts/ipc";
import { decodeEventRoutines, type EventActivity, type EventRoutine } from "@openbot/contracts/ipc-events";
import {
  NOTION_VERIFY_SIGNATURE,
  NOTION_WEBHOOK_FORMAT,
  STANDARD_WEBHOOKS_FORMAT,
  URL_TOKEN_WEBHOOK_FORMAT,
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  WEBHOOK_URL_TOKEN_LABEL,
  type WebhookSignatureFormat,
} from "@openbot/contracts/signal-protocol/webhook-route";
import { EVENTS_CODECS, EVENTS_ROUTES } from "@openbot/contracts/team-protocol/events-v1";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { readJsonLines } from "./complete-lines";
import { makePass } from "./e2e-report";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import type { ToolLog } from "./provider-fakes/tool-calls";
import { waitFor, waitForIdle } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-webhook-routine-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-webhook-tool-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, "codex");
const fakeLog = join(root, "codex.jsonl");
const turnInputLog = join(root, "turn-inputs.jsonl");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { agentWebhookRoutineWriter, HostEventsService, hostAgentWebhookKeys } = await import(
  "../src/main/host-events-service"
);
const { AgentApiKeys } = await import("../src/backend/agent-api-keys");
const { insertWebhookReceipt } = await import("../src/backend/webhook-route-store");
const { RoutineResultStore } = await import("../src/backend/routine-results/routine-result-store");
const { VaultService } = await import("../src/main/vault-service");
const { VaultStore } = await import("../src/main/vault-store");

const RELAY_ORIGIN = "https://signal.example.test";
const CALL_MARK = "WEBHOOK-CALL";
const ADMIN = { id: "admin-remote", name: "Ada" };
const MEMBER = { id: "member-remote", name: "Sam" };

const FAKE_CODEX = fakeCodexProgram({
  logPath: fakeLog,
  setup: `const INPUT_LOG = ${JSON.stringify(turnInputLog)};`,
  cases: `
    case "turn/start": {
      const text = inputText(message);
      require("node:fs").appendFileSync(INPUT_LOG, JSON.stringify({ text }) + "\\n");
      const turnId = startTurn(message);
      const match = text.includes(${JSON.stringify(CALL_MARK)}) ? /<<ARGS([\\s\\S]*?)ARGS>>/.exec(text) : null;
      if (!match) return setTimeout(() => finish(params.threadId, turnId), 20);
      const { __tool = "create_webhook_routine", ...args } = JSON.parse(match[1]);
      return callTool(params.threadId, turnId, __tool, args);
    }`,
});

interface WebhookToolArgs {
  __tool?:
    | "create_webhook_routine"
    | "update_webhook_routine"
    | "create_routine"
    | "update_routine"
    | "list_routines"
    | "delete_routine"
    | "test_routine";
  schedule?: { kind: "daily"; time: string };
  agentId?: string;
  routineId?: string;
  name?: string;
  instruction?: string;
  eventType?: string;
  filters?: { pointer: string; value: string }[];
}

interface WebhookToolBody {
  error?: string;
  deleted?: boolean;
  webhookRoutines?: {
    routineId: string;
    eventType: string | null;
    filters: unknown[];
    instruction?: string;
    answersSentTo?: string | null;
    lastRun?: { status: string; at: string } | null;
    lastEvent?: { at: string; eventType: string; status: string; reason: string | null } | null;
  }[];
  routines?: { id: string; instruction?: string; instructionLength?: number; answersSentTo?: string | null }[];
  id?: string;
  answersSentTo?: string | null;
  answersSentToNote?: string;
  omittedInstructions?: string;
  routineId?: string;
  url?: string | null;
  urlPending?: string;
  secret?: string;
  secretKey?: string;
  request?: { headers: Record<string, string>; standardWebhooks?: string };
}

const report: {
  calls: { name: string; turnId: string; success: boolean | null; body: WebhookToolBody | null }[];
  routines: EventRoutine[];
  receive?: {
    signed: number;
    wrongSecret: number;
    cardStandard: number;
    legacyStandard: number;
    activity: EventActivity[];
    queuedDeliveryId: string;
    listedWithDelivery: boolean;
    retry: number;
    runsAfterRetry: number;
  };
  standard?: {
    refusals: { shortSecret: string | null; scheduleRoutine: string | null };
    statuses: Record<string, number>;
    encodedKeyStatuses: Record<string, number>;
    activity: EventActivity[];
  };
  agentMail?: {
    statuses: Record<string, number>;
    activity: EventActivity[];
  };
  unreadableSecret?: {
    statuses: Record<string, number>;
    flagged: { host: boolean; teamApi: boolean; afterRegenerate: boolean };
    activity: EventActivity[];
  };
  sender?: {
    statuses: Record<string, number>;
    activity: EventActivity[];
  };
  agentKey?: {
    name: string;
    answer: unknown;
    statuses: Record<string, number>;
    channelRefusal: string | null;
    keyAfterDelete: boolean;
    pendingKeyGiven: boolean;
    pendingKeyAfterSchedule: boolean;
  };
  notion?: { statuses: Record<string, number>; states: Record<string, string> };
  otherOwner?: {
    created: { secret: string | undefined; secretKey: string | undefined } | null;
    updated: { secret: string | undefined; secretKey: string | undefined } | null;
    callerHasKey: boolean;
    ownerHasKey: boolean;
  };
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], routines: [], checks: [], passed: false };

interface RunEventEnvelope {
  id: string;
  type: string;
  occurredAt: string;
  receivedAt: string;
}

function runEventEnvelopes(): RunEventEnvelope[] {
  return readJsonLines<{ text: string }>(turnInputLog)
    .flatMap(({ text }) => text.split("\n"))
    .filter((line) => line.startsWith('{"version":1,'))
    .map((line): RunEventEnvelope => JSON.parse(line));
}

const runEvent = (deliveryId: string) =>
  waitFor(`the run of ${deliveryId}`, () => runEventEnvelopes().find((envelope) => envelope.id === deliveryId));

const toolLogs = () => readJsonLines<ToolLog>(fakeLog);

const pass = makePass(report.checks);

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const vault = new VaultService({
  store: new VaultStore(join(root, "openbot-vault.json"), {
    encrypt: (value: string) => Buffer.from(value, "utf8").reverse(),
    decrypt: (value: Buffer) => Buffer.from(value).reverse().toString("utf8"),
  }),
  canPersist: () => true,
});
await Effect.runPromise(vault.load());
const apiKeys = new AgentApiKeys(join(root, "agent-api-keys"), vault.items);
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
let relayUp = true;
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  agentApiKeys: apiKeys,
  webhookRoutines: () => agentWebhookRoutineWriter(events),
  channelRemotePerson: (personId) => personId === ADMIN.id || personId === MEMBER.id,
  personCanAdminister: (personId) => personId !== MEMBER.id,
});
let keychainKey = "sealed";
const events = new HostEventsService({
  routines: agents.routineRecords,
  agentKeys: hostAgentWebhookKeys(apiKeys, (agentId) => store.list().find((agent) => agent.id === agentId)?.name),
  cipher: {
    encrypt: (value) => Buffer.from(`${keychainKey}:${Buffer.from(value).toString("base64")}`),
    decrypt: (value) => {
      const text = value.toString();
      if (!text.startsWith(`${keychainKey}:`)) throw new Error("The keychain key changed.");
      return Buffer.from(text.slice(keychainKey.length + 1), "base64").toString();
    },
  },
  relay: {
    connected: () => relayUp,
    setEnabled: () => {},
    setAccountActive: () => {},
    refresh: () => {},
    ensureHost: () => Effect.void,
    removed: () => false,
    connectAgain: () => Effect.void,
    registerRoute: (routeId) =>
      relayUp
        ? Effect.succeed(`${RELAY_ORIGIN}/v1/webhooks/${routeId}`)
        : Effect.fail({ cause: new Error("The relay is down.") }),
    revokeRoute: () => Effect.void,
  },
  accountPrincipal: () => "account-1",
});
const agentEvents: AgentEvent[] = [];
agents.on("event", (event) => agentEvents.push(event));

async function callTool(name: string, agentId: string, args: WebhookToolArgs, sender?: typeof MEMBER) {
  const receipt = await runCauseEffect(
    agents.sendMessage({ agentId, text: `${CALL_MARK} <<ARGS${JSON.stringify(args)}ARGS>>` }, sender),
  );
  const deliveryId = receipt.deliveries[0]?.id;
  assert.ok(deliveryId, `${name}: no delivery`);
  const turnId = await waitFor(`${name} turn`, () => mailbox.getDelivery(deliveryId)?.delivery.turnId);
  const entry = await waitFor(`${name} tool result`, () => toolLogs().find((log) => log.turnId === turnId));
  await waitFor(`${name} turn end`, () => {
    const status = mailbox.getDelivery(deliveryId)?.delivery.status;
    return status === "completed" || status === "failed" || status === "interrupted";
  });
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? "";
  const body: WebhookToolBody | null = text ? JSON.parse(text) : null;
  report.calls.push({ name, turnId: entry.turnId, success: entry.result?.success ?? null, body });
  return { entry, text, body };
}

try {
  await runCauseEffect(agents.initialize());
  const agent = await runCauseEffect(
    agents.createAgent({
      name: "Builds",
      description: "Watches builds.",
      avatarSeed: "builds",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitForIdle(agents, agent.id);
  const owner = { kind: "agent", id: agent.id } as const;

  const created = await callTool("create", agent.id, {
    name: "Failed builds",
    instruction: "Read the failed build and tell me which test failed.",
    eventType: "build.failed",
    filters: [{ pointer: "/branch", value: "main" }],
  });
  pass("The tool call succeeds", created.entry.result?.success === true, created.text);
  const result = created.body;
  assert.ok(result?.routineId && result.request && result.secret, created.text);
  const headers = result.request.headers;
  pass("The result has the relay URL", result.url?.startsWith(`${RELAY_ORIGIN}/v1/webhooks/`) === true);
  pass(
    "The result has the request headers",
    [WEBHOOK_TIMESTAMP_HEADER, WEBHOOK_DELIVERY_ID_HEADER, WEBHOOK_SIGNATURE_HEADER].every(
      (header) => header in headers,
    ),
  );
  pass("The result has no signing secret", !created.text.includes("whsec_"));
  pass("The result sends the user to the chat card", result.secret.includes("card in this chat"));
  const keyName = `WEBHOOK_SECRET_${result.routineId.replaceAll("-", "").toUpperCase()}`;
  pass("The result names the API key that a given secret goes to", result.secretKey?.includes(keyName) === true);
  pass(
    "The result names Standard Webhooks senders and the sender's secret",
    result.request.standardWebhooks?.includes("Composio") === true &&
      result.request.standardWebhooks.includes("/metadata/trigger_slug"),
  );

  const listed = await Effect.runPromise(events.listRoutines({ owner }));
  report.routines = listed;
  const routine = listed.find((item) => item.id === result.routineId);
  pass(
    "The routine lists as a webhook routine with its settings",
    routine?.trigger.kind === "webhook" &&
      routine.trigger.url === result.url &&
      routine.trigger.eventType === "build.failed" &&
      routine.trigger.filters.length === 1 &&
      routine.active,
  );
  pass(
    "The routine change reaches the routine views",
    agentEvents.some((event) => event.type === "routines-changed" && event.agentId === agent.id),
  );
  const conversation = await runCauseEffect(agents.readConversation(agent.id));
  const record = conversation.messages.find(
    (message) => routineConversationEvent(message)?.routineId === result.routineId,
  );
  pass(
    "The chat records the creation with its turn, for the card",
    record !== undefined && routineConversationEvent(record)?.action === "created" && Boolean(record.turnId),
  );
  pass("No secret is in the chat", !JSON.stringify(conversation.messages).includes("whsec_"));

  const threadCalls = toolLogs().length;
  const sideThread = await runCauseEffect(
    agents.startTask({
      agentId: agent.id,
      text: `${CALL_MARK} <<ARGS${JSON.stringify({ name: "Side thread builds", instruction: "Report the build." })}ARGS>>`,
    }),
  );
  const fromThread = await waitFor("the side thread tool result", () => toolLogs()[threadCalls]);
  const fromThreadText = fromThread.result?.contentItems.map((item) => item.text).join("\n") ?? "";
  const fromThreadBody: WebhookToolBody | null = fromThreadText ? JSON.parse(fromThreadText) : null;
  report.calls.push({
    name: "side thread create",
    turnId: fromThread.turnId,
    success: fromThread.result?.success ?? null,
    body: fromThreadBody,
  });
  await waitForIdle(agents, agent.id);
  const thread = agents.readTask(agent.id, sideThread.id);
  const threadRecord = thread.messages.find(
    (message) => routineConversationEvent(message)?.routineId === fromThreadBody?.routineId,
  );
  const mainChat = await runCauseEffect(agents.readConversation(agent.id));
  pass(
    "A side thread records the creation with its turn, for the card in that thread",
    fromThreadBody?.secret?.includes("card in this chat") === true &&
      threadRecord !== undefined &&
      Boolean(threadRecord.turnId) &&
      !mainChat.messages.some((message) => routineConversationEvent(message)?.routineId === fromThreadBody.routineId),
    fromThreadText,
  );

  const duplicate = await callTool("duplicate name", agent.id, {
    name: "failed builds",
    instruction: "Again.",
  });
  pass(
    "A duplicate name is a tool failure",
    duplicate.entry.result?.success === false && duplicate.text.includes("already exists"),
  );

  const badFilter = await callTool("bad filter", agent.id, {
    name: "Bad filter",
    instruction: "Never runs.",
    filters: [{ pointer: "branch", value: "main" }],
  });
  pass("A bad filter is a tool failure", badFilter.entry.result?.success === false);

  relayUp = false;
  const pending = await callTool("relay down", agent.id, {
    name: "Deploys",
    instruction: "Report the deploy.",
  });
  relayUp = true;
  pass(
    "With the relay down the routine saves with a pending URL",
    pending.entry.result?.success === true && pending.body?.url === null && Boolean(pending.body.urlPending),
  );

  const before = toolLogs().length;
  const runner = agents.createRoutine({
    agentId: agent.id,
    name: "Injected",
    instruction: `${CALL_MARK} <<ARGS${JSON.stringify({ name: "From a run", instruction: "Never." })}ARGS>>`,
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
  });
  await runCauseEffect(agents.testRoutine({ agentId: agent.id, routineId: runner.id }));
  const fromRun = await waitFor("the routine run tool result", () => toolLogs()[before]);
  const fromRunText = fromRun.result?.contentItems.map((item) => item.text).join("\n") ?? "";
  report.calls.push({
    name: "routine run",
    turnId: fromRun.turnId,
    success: fromRun.result?.success ?? null,
    body: fromRunText ? JSON.parse(fromRunText) : null,
  });
  const afterRun = await Effect.runPromise(events.listRoutines({ owner }));
  pass(
    "A routine run cannot create a webhook routine",
    fromRun.result?.success === false &&
      fromRunText.includes("Only a person's message") &&
      !afterRun.some((item) => item.name === "From a run"),
  );

  const fromAdmin = await callTool(
    "admin create",
    agent.id,
    { name: "Admin builds", instruction: "Report the failed build.", eventType: "build.failed" },
    ADMIN,
  );
  pass(
    "A server admin's message creates a webhook routine with the chat card",
    fromAdmin.entry.result?.success === true && fromAdmin.body?.secret?.includes("card in this chat") === true,
    fromAdmin.text,
  );
  const adminRoutineId = fromAdmin.body?.routineId ?? "";
  const fromMember = await callTool(
    "member create",
    agent.id,
    { name: "Member builds", instruction: "Never." },
    MEMBER,
  );
  const memberUpdate = await callTool(
    "member update",
    agent.id,
    { __tool: "update_webhook_routine", routineId: adminRoutineId, instruction: "Changed by a member." },
    MEMBER,
  );
  const memberDelete = await callTool(
    "member delete",
    agent.id,
    { __tool: "delete_routine", routineId: adminRoutineId },
    MEMBER,
  );
  const afterMember = await Effect.runPromise(events.listRoutines({ owner }));
  const adminRoutine = afterMember.find((item) => item.id === adminRoutineId);
  pass(
    "A server member's message cannot create, change or delete a webhook routine",
    [fromMember, memberUpdate, memberDelete].every((call) => call.entry.result?.success === false) &&
      !afterMember.some((item) => item.name === "Member builds") &&
      adminRoutine?.instruction === "Report the failed build.",
    `${fromMember.text} ${memberUpdate.text} ${memberDelete.text}`,
  );
  pass(
    "The member refusal names the cause and the next step, and says not to retry",
    [fromMember, memberUpdate, memberDelete].every(
      (call) =>
        call.body?.error?.includes("not an owner or admin") === true &&
        call.body.error.includes("ask an owner or admin") &&
        call.body.error.includes("Do not retry"),
    ),
    fromMember.text,
  );
  const ownerDelete = await callTool("admin routine delete", agent.id, {
    __tool: "delete_routine",
    routineId: adminRoutineId,
  });
  pass("The owner deletes the admin's routine", ownerDelete.entry.result?.success === true, ownerDelete.text);

  const { secret } = await Effect.runPromise(events.rotateSecret({ owner, id: result.routineId }));
  const routeId = new URL(result.url ?? "").pathname.split("/").at(-1) ?? "";
  const body = new TextEncoder().encode(JSON.stringify({ type: "build.failed", data: { branch: "main" } }));
  const deliver = (key: string, deliveryId = randomUUID()) => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `sha256=${createHmac("sha256", key).update(`${timestamp}.${deliveryId}.`).update(body).digest("hex")}`;
    return Effect.runPromise(events.receive({ routeId, deliveryId, timestamp, signature, body }));
  };
  const wrong = await deliver("whsec_not-the-secret");
  const webhookRoutineId = result.routineId;
  const listedDeliveries: (string | null)[] = [];
  const listRunsOnChange = (event: { type: string }) => {
    if (event.type !== "routines-changed" || !webhookRoutineId) return;
    for (const run of agents.routineRecords.listRuns(owner, webhookRoutineId, 10))
      if (run.source === "webhook" && "deliveryId" in run) listedDeliveries.push(run.deliveryId ?? null);
  };
  agents.on("event", listRunsOnChange);
  const signedId = randomUUID();
  const signed = await deliver(secret, signedId);
  const webhookRuns = () =>
    Effect.runPromise(events.listRoutineRuns({ owner, routineId: webhookRoutineId })).then((runs) =>
      runs.filter((run) => run.source === "webhook"),
    );
  const queuedDeliveryId = await waitFor("the webhook run queued after the answer", async () => {
    const [run, ...others] = await webhookRuns();
    return run && others.length === 0 && "deliveryId" in run ? run.deliveryId : null;
  });
  const listedWithDelivery = await waitFor(
    "a routines-changed event with the queued delivery",
    () => listedDeliveries.includes(queuedDeliveryId),
    10_000,
  ).catch(() => false);
  agents.off("event", listRunsOnChange);
  const retry = await deliver(secret, signedId);
  const runsAfterRetry = (await webhookRuns()).length;
  const cardStandardBody = new TextEncoder().encode(JSON.stringify({ type: "build.failed", branch: "main" }));
  const deliverStandard = async (
    key: Buffer | string,
    payload: Uint8Array,
    otherSignatures = [`v1,${randomBytes(32).toString("base64")}`],
  ) => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const deliveryId = `msg_${randomUUID().replaceAll("-", "")}`;
    const digest = createHmac("sha256", key).update(`${deliveryId}.${timestamp}.`).update(payload).digest("base64");
    const signature = [...otherSignatures, `v1,${digest}`].join(" ");
    const { status } = await Effect.runPromise(
      events.receive({ routeId, deliveryId, timestamp, signature, body: payload, format: STANDARD_WEBHOOKS_FORMAT }),
    );
    return { status, deliveryId };
  };
  const cardStandard = await deliverStandard(
    Buffer.from(secret.slice("whsec_".length), "base64"),
    cardStandardBody,
    [],
  );
  const legacyKey = randomBytes(32);
  await Effect.runPromise(
    events.setSecret({ owner, id: result.routineId, secret: `whsec_${legacyKey.toString("base64url")}` }),
  );
  const legacyStandard = await deliverStandard(legacyKey, cardStandardBody, []);
  await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret }));
  const activity = await Effect.runPromise(events.listActivity({ owner, routineId: result.routineId }));
  report.receive = {
    signed: signed.status,
    wrongSecret: wrong.status,
    cardStandard: cardStandard.status,
    legacyStandard: legacyStandard.status,
    activity,
    queuedDeliveryId,
    listedWithDelivery,
    retry: retry.status,
    runsAfterRetry,
  };
  pass("A request with another secret is refused", wrong.status === 401);
  pass(
    "A request signed with the card's secret starts the routine",
    signed.status === 202 && activity.some((item) => item.deliveryId === signedId && item.status === "started"),
  );
  pass("The run is queued for the agent after the host answers 202", queuedDeliveryId.length > 0);
  pass("The routine list is told when the queued run gets its delivery", listedWithDelivery);
  pass(
    "A retry with the same delivery ID gets 200 and starts no second run",
    retry.status === 200 && runsAfterRetry === 1,
  );
  pass("The card's secret is standard base64", /^whsec_[A-Za-z0-9+/]{43}=$/.test(secret));
  pass("A Standard Webhooks sender signs with the card's secret", cardStandard.status === 202);
  pass("An older base64url secret signs after the sender converts it", legacyStandard.status === 202);

  const flaggedIn = (routines: readonly EventRoutine[]) =>
    routines.some(
      (item) =>
        item.id === result.routineId && item.trigger.kind === "webhook" && item.trigger.secretUnreadable === true,
    );
  const listedNow = () => Effect.runPromise(events.listRoutines({ owner }));
  const teamApiList = EVENTS_CODECS.get(EVENTS_ROUTES.listRoutines);
  assert.ok(teamApiList, "The Team API has no codec for the routine list.");
  const activityBefore = (await Effect.runPromise(events.listActivity({ owner, routineId: result.routineId }))).length;
  keychainKey = "new-mac";
  const unreadableStatuses: Record<string, number> = {};
  unreadableStatuses.lostKey = (await deliver(secret)).status;
  const hostList = await listedNow();
  const teamApiRoutines = decodeEventRoutines(teamApiList.response(200, JSON.parse(JSON.stringify(hostList))));
  const routinesChangedBefore = agentEvents.filter((event) => event.type === "routines-changed").length;
  const replaced = await Effect.runPromise(events.rotateSecret({ owner, id: result.routineId }));
  const routinesChangedAfter = agentEvents.filter((event) => event.type === "routines-changed").length;
  const afterRegenerate = await listedNow();
  unreadableStatuses.regenerated = (await deliver(replaced.secret)).status;
  const unreadableActivity = await Effect.runPromise(events.listActivity({ owner, routineId: result.routineId }));
  keychainKey = "sealed";
  await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret }));
  report.unreadableSecret = {
    statuses: unreadableStatuses,
    flagged: {
      host: flaggedIn(hostList),
      teamApi: flaggedIn(teamApiRoutines),
      afterRegenerate: flaggedIn(afterRegenerate),
    },
    activity: unreadableActivity,
  };
  pass("A secret that the host cannot read still gets 503", unreadableStatuses.lostKey === 503);
  pass("The routine list marks the secret that the host cannot read", flaggedIn(hostList));
  pass("The mark reaches a Team API client", flaggedIn(teamApiRoutines));
  pass(
    "A secret that the host can read has no mark",
    !(await listedNow()).some((item) => item.trigger.kind === "webhook" && item.trigger.secretUnreadable),
  );
  pass("Regenerating the secret tells clients to reload the routines", routinesChangedAfter > routinesChangedBefore);
  pass("Regenerating the secret removes the mark", !flaggedIn(afterRegenerate));
  pass("The regenerated secret starts the routine", unreadableStatuses.regenerated === 202);
  pass("No activity is recorded for the refused request", unreadableActivity.length === activityBefore + 1);

  const listedByTool = await callTool("list", agent.id, { __tool: "list_routines" });
  pass(
    "list_routines shows the webhook routine with its filters",
    listedByTool.body?.webhookRoutines?.some(
      (item) => item.routineId === result.routineId && item.eventType === "build.failed" && item.filters.length === 1,
    ) === true,
  );
  const readByTool = await callTool("read webhook", agent.id, { __tool: "list_routines", routineId: result.routineId });
  pass(
    "list_routines with a routineId gives only that webhook routine with its full instruction",
    readByTool.body?.routines?.length === 0 &&
      readByTool.body.webhookRoutines?.length === 1 &&
      readByTool.body.webhookRoutines[0]?.instruction === "Read the failed build and tell me which test failed.",
    readByTool.text,
  );
  const longInstruction = `Check the nightly report and list each failed job. ${"Keep this rule. ".repeat(200)}End.`;
  const longRoutine = agents.createRoutine({
    agentId: agent.id,
    name: "Long nightly check",
    instruction: longInstruction,
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "08:00" },
  });
  const listedAll = (await callTool("list long", agent.id, { __tool: "list_routines" })).body;
  const pendingListed = listedAll?.webhookRoutines?.find((item) => item.routineId === pending.body?.routineId);
  pass(
    "list_routines gives no lastEvent for a webhook routine with no event",
    pendingListed !== undefined && pendingListed.lastEvent === null,
  );
  const listedLong = listedAll?.routines?.find((item) => item.id === longRoutine.id);
  pass(
    "list_routines leaves out a long instruction and gives its length",
    Boolean(listedAll?.omittedInstructions) &&
      listedLong !== undefined &&
      listedLong.instruction === undefined &&
      listedLong.instructionLength === longInstruction.length,
  );
  const readLong = await callTool("read long", agent.id, { __tool: "list_routines", routineId: longRoutine.id });
  pass(
    "list_routines with a routineId gives the full long instruction",
    readLong.body?.routines?.length === 1 &&
      readLong.body.routines[0]?.instruction === longInstruction &&
      readLong.body.routines[0].instructionLength === undefined &&
      readLong.body.omittedInstructions === undefined &&
      readLong.body.webhookRoutines?.length === 0,
    readLong.text,
  );
  const unknownRead = await callTool("read unknown", agent.id, { __tool: "list_routines", routineId: "missing" });
  pass("list_routines with an unknown routineId fails", unknownRead.entry.result?.success === false, unknownRead.text);
  await runCauseEffect(agents.deleteRoutine({ agentId: agent.id, routineId: longRoutine.id }));
  const updated = await callTool("update", agent.id, {
    __tool: "update_webhook_routine",
    routineId: result.routineId,
    eventType: " build.failed ",
    filters: [{ pointer: "/branch", value: "release" }],
  });
  const afterUpdate = (await Effect.runPromise(events.listRoutines({ owner }))).find(
    (item) => item.id === result.routineId,
  );
  pass(
    "The update changes the filters and keeps the event type and the URL",
    updated.entry.result?.success === true &&
      afterUpdate?.trigger.kind === "webhook" &&
      afterUpdate.trigger.eventType === "build.failed" &&
      afterUpdate.trigger.filters[0]?.value === "release" &&
      afterUpdate.trigger.url === result.url,
    updated.text,
  );
  const updatedConversation = await runCauseEffect(agents.readConversation(agent.id));
  pass(
    "The chat records the change with its turn, for the card",
    updatedConversation.messages.some((message) => {
      const event = routineConversationEvent(message);
      return event?.routineId === result.routineId && event?.action === "updated" && Boolean(message.turnId);
    }),
  );
  const receiptFor = (activity: EventActivity[], deliveryId: string) =>
    activity.find((item) => item.deliveryId === deliveryId);
  const listedWebhook = async (name: string) =>
    (await callTool(name, agent.id, { __tool: "list_routines", routineId: webhookRoutineId })).body
      ?.webhookRoutines?.[0];
  const beforeOutside = await listedWebhook("list before ignored");
  pass(
    "list_routines gives the newest started event as lastEvent",
    beforeOutside?.lastEvent?.status === "started" &&
      beforeOutside.lastEvent.reason === null &&
      beforeOutside.lastEvent.eventType === "build.failed" &&
      beforeOutside.lastRun !== null,
    JSON.stringify(beforeOutside),
  );
  const outsideId = randomUUID();
  const outside = await deliver(secret, outsideId);
  const latest = await Effect.runPromise(events.listActivity({ owner, routineId: result.routineId }));
  const outsideReceipt = receiptFor(latest, outsideId);
  pass(
    "The same secret still signs, and a request outside the new filter is ignored",
    outside.status === 202 && outsideReceipt?.status === "ignored" && outsideReceipt.reason === "filter",
  );
  const afterOutside = await listedWebhook("list after ignored");
  pass(
    "list_routines shows the ignored event with its reason and keeps lastRun",
    afterOutside?.lastEvent?.status === "ignored" &&
      afterOutside.lastEvent.reason === "filter" &&
      afterOutside.lastEvent.at === outsideReceipt?.occurredAt &&
      JSON.stringify(afterOutside.lastRun) === JSON.stringify(beforeOutside?.lastRun),
    JSON.stringify(afterOutside),
  );
  const setActive = (active: boolean) => {
    assert.ok(afterUpdate?.trigger.kind === "webhook");
    return Effect.runPromise(
      events.saveRoutine({
        id: afterUpdate.id,
        owner,
        name: afterUpdate.name,
        instruction: afterUpdate.instruction,
        active,
        timezone: afterUpdate.timezone,
        trigger: { kind: "webhook", eventType: afterUpdate.trigger.eventType, filters: afterUpdate.trigger.filters },
      }),
    );
  };
  await setActive(false);
  const pausedDelivery = await deliver(secret);
  const afterPaused = await listedWebhook("list paused");
  await setActive(true);
  pass(
    "list_routines shows an event that a paused routine ignored",
    pausedDelivery.status === 202 &&
      afterPaused?.lastEvent?.status === "ignored" &&
      afterPaused.lastEvent.reason === "inactive" &&
      JSON.stringify(afterPaused.lastRun) === JSON.stringify(beforeOutside?.lastRun),
    JSON.stringify(afterPaused),
  );
  const sameMillisecond = new Date().toISOString();
  const tiedReasons = ["filter", "filter", "filter", "filter", "filter", "event-type"] as const;
  for (const reason of tiedReasons)
    insertWebhookReceipt(database.connection, {
      ownerKind: "agent",
      routineId: webhookRoutineId,
      deliveryId: randomUUID(),
      eventType: "build.tied",
      status: "ignored",
      reason,
      runId: null,
      receivedAt: sameMillisecond,
    });
  const afterTie = await listedWebhook("list same millisecond");
  const tiedHistory = await Effect.runPromise(events.listActivity({ owner, routineId: webhookRoutineId }));
  pass(
    "The newest of events in the same millisecond is lastEvent and the first history row",
    afterTie?.lastEvent?.at === sameMillisecond &&
      afterTie.lastEvent.reason === "event-type" &&
      tiedHistory[0]?.occurredAt === sameMillisecond &&
      tiedHistory[0].reason === "event-type",
    JSON.stringify(afterTie),
  );

  const refusal = (secretValue: string, id: string) =>
    Effect.runPromise(events.setSecret({ owner, id, secret: secretValue })).then(
      () => null,
      (error: unknown) => String(error),
    );
  const shortSecret = await refusal("too-short", result.routineId);
  const scheduleRoutine = await refusal(randomBytes(24).toString("hex"), runner.id);
  pass("A sender's secret that is too short is refused", shortSecret !== null);
  pass("A schedule routine refuses a sender's secret", scheduleRoutine !== null);
  const composio = await callTool("composio filter", agent.id, {
    __tool: "update_webhook_routine",
    routineId: result.routineId,
    eventType: "composio.trigger.message",
    filters: [{ pointer: "/metadata/trigger_slug", value: "GMAIL_NEW_GMAIL_MESSAGE" }],
  });
  pass("The agent sets a filter on the sender's metadata", composio.entry.result?.success === true, composio.text);
  const rawSecret = randomBytes(24).toString("hex");
  await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret: ` ${rawSecret}\n` }));
  const standardBody = (slug: string) =>
    new TextEncoder().encode(
      JSON.stringify({
        id: randomUUID(),
        type: "composio.trigger.message",
        timestamp: "2026-11-03T10:00:00.000Z",
        metadata: { trigger_slug: slug, trigger_id: "ti_e2e" },
        data: { subject: "Invoice" },
      }),
    );
  const statuses: Record<string, number> = {};
  const raw = await deliverStandard(rawSecret, standardBody("GMAIL_NEW_GMAIL_MESSAGE"));
  const otherSlug = await deliverStandard(rawSecret, standardBody("SLACK_RECEIVE_MESSAGE"));
  statuses.rawKey = raw.status;
  statuses.otherSlug = otherSlug.status;
  statuses.wrongKey = (await deliverStandard("not-the-secret", standardBody("GMAIL_NEW_GMAIL_MESSAGE"))).status;
  statuses.oldSecret = (await deliver(secret)).status;
  const encoded = randomBytes(24);
  await Effect.runPromise(
    events.setSecret({ owner, id: result.routineId, secret: `whsec_${encoded.toString("base64")}` }),
  );
  const whsec = await deliverStandard(encoded, standardBody("GMAIL_NEW_GMAIL_MESSAGE"));
  statuses.whsecKey = whsec.status;
  const paddedKey = Buffer.alloc(32, 255);
  const keyBase64 = paddedKey.toString("base64");
  const keyBase64Url = paddedKey.toString("base64url");
  const encodedKeyStatuses: Record<string, number> = {};
  for (const [form, text] of Object.entries({
    base64: keyBase64,
    base64WithoutPadding: keyBase64.replace("=", ""),
    base64Url: keyBase64Url,
    base64UrlWithPadding: `${keyBase64Url}=`,
    excessPadding: `${keyBase64}=`,
    mixedAlphabets: keyBase64.replace("/", "_"),
  })) {
    await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret: `whsec_${text}` }));
    encodedKeyStatuses[form] = (await deliverStandard(paddedKey, standardBody("GMAIL_NEW_GMAIL_MESSAGE"), [])).status;
  }
  const malformed = "whsec_!!!!!!!!!!!!!!!!AA==";
  await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret: malformed }));
  statuses.malformedKey = (
    await deliverStandard(Buffer.from(malformed.slice(6), "base64"), standardBody("GMAIL_NEW_GMAIL_MESSAGE"))
  ).status;
  const standardActivity = await Effect.runPromise(events.listActivity({ owner, routineId: result.routineId }));
  report.standard = {
    refusals: { shortSecret, scheduleRoutine },
    statuses,
    encodedKeyStatuses,
    activity: standardActivity,
  };
  const whsecReceipt = receiptFor(standardActivity, whsec.deliveryId);
  const slugReceipt = receiptFor(standardActivity, otherSlug.deliveryId);
  const rawReceipt = receiptFor(standardActivity, raw.deliveryId);
  pass(
    "A Standard Webhooks request signed with the raw sender's secret starts the routine",
    statuses.rawKey === 202 && rawReceipt?.status === "started" && rawReceipt.eventType === "composio.trigger.message",
  );
  pass(
    "A Standard Webhooks request for another trigger slug is ignored by the metadata filter",
    statuses.otherSlug === 202 && slugReceipt?.status === "ignored" && slugReceipt.reason === "filter",
  );
  pass("A Standard Webhooks request with another key is refused", statuses.wrongKey === 401);
  pass("The secret that the host made stops working", statuses.oldSecret === 401);
  pass(
    "A whsec_ sender's secret signs with its base64 key",
    statuses.whsecKey === 202 && whsecReceipt?.status === "started",
  );
  pass(
    "A whsec_ sender's secret works in base64 and base64url, with and without padding",
    [
      encodedKeyStatuses.base64,
      encodedKeyStatuses.base64WithoutPadding,
      encodedKeyStatuses.base64Url,
      encodedKeyStatuses.base64UrlWithPadding,
    ].every((status) => status === 202),
    JSON.stringify(encodedKeyStatuses),
  );
  pass(
    "A whsec_ value with excess padding or mixed alphabets is refused",
    encodedKeyStatuses.excessPadding === 401 && encodedKeyStatuses.mixedAlphabets === 401,
    JSON.stringify(encodedKeyStatuses),
  );
  pass("A whsec_ value that is not exact base64 is not a short key", statuses.malformedKey === 401);
  pass(
    "The sender's secret is not in the chat",
    !JSON.stringify((await runCauseEffect(agents.readConversation(agent.id))).messages).includes(rawSecret),
  );

  const agentMailSecret = randomBytes(24).toString("hex");
  await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret: agentMailSecret }));
  const agentMailBody = new TextEncoder().encode(
    JSON.stringify({
      type: "event",
      event_type: "message.received",
      event_id: "evt_e2e",
      message: { subject: "Invoice" },
      thread: { message_count: 1 },
    }),
  );
  const agentMailStatuses: Record<string, number> = {};
  const deliverAgentMail = async (eventType: string) => {
    await callTool(`agentmail ${eventType}`, agent.id, {
      __tool: "update_webhook_routine",
      routineId: webhookRoutineId,
      eventType,
      filters: [],
    });
    const { status, deliveryId } = await deliverStandard(agentMailSecret, agentMailBody);
    agentMailStatuses[eventType] = status;
    return deliveryId;
  };
  const eventTypeId = await deliverAgentMail("message.received");
  const typeId = await deliverAgentMail("event");
  const otherNameId = await deliverAgentMail("message.sent");
  const agentMailActivity = await Effect.runPromise(events.listActivity({ owner, routineId: result.routineId }));
  report.agentMail = { statuses: agentMailStatuses, activity: agentMailActivity };
  const eventTypeReceipt = receiptFor(agentMailActivity, eventTypeId);
  const typeReceipt = receiptFor(agentMailActivity, typeId);
  const otherNameReceipt = receiptFor(agentMailActivity, otherNameId);
  pass(
    "A routine for message.received starts on an AgentMail body with type event",
    agentMailStatuses["message.received"] === 202 &&
      eventTypeReceipt?.status === "started" &&
      eventTypeReceipt.eventType === "event",
  );
  pass(
    "A routine that matches the body's type still starts",
    agentMailStatuses.event === 202 && typeReceipt?.status === "started",
  );
  pass(
    "A routine for another event name ignores the AgentMail body",
    agentMailStatuses["message.sent"] === 202 &&
      otherNameReceipt?.status === "ignored" &&
      otherNameReceipt.reason === "event-type",
  );

  const senderSecret = randomBytes(24).toString("hex");
  await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret: senderSecret }));
  const urlToken = (key: string) => createHmac("sha256", key).update(WEBHOOK_URL_TOKEN_LABEL).digest("base64url");
  const deliverSender = async (format: WebhookSignatureFormat, signature: string, payload: string, form = false) => {
    const deliveryId = randomUUID();
    const { status } = await Effect.runPromise(
      events.receive({
        routeId,
        deliveryId,
        timestamp: String(Math.floor(Date.now() / 1000)),
        signature,
        body: new TextEncoder().encode(payload),
        format,
        ...(form ? { bodyType: "form" as const } : {}),
      }),
    );
    return { status, deliveryId };
  };
  const setSenderTrigger = (label: string, eventType: string, filters: { pointer: string; value: string }[]) =>
    callTool(label, agent.id, { __tool: "update_webhook_routine", routineId: webhookRoutineId, eventType, filters });
  const senderStatuses: Record<string, number> = {};
  await setSenderTrigger("tally trigger", "FORM_RESPONSE", [{ pointer: "/data/formName", value: "Signup" }]);
  const tallyEventId = `tally-${randomUUID()}`;
  const tallyBody = (eventId: string) =>
    JSON.stringify({
      eventId,
      eventType: "FORM_RESPONSE",
      createdAt: "2026-12-16T07:00:00.000Z",
      data: { formName: "Signup", fields: [{ label: "Email", value: "buyer@example.com" }] },
    });
  const tallyPayload = tallyBody(tallyEventId);
  senderStatuses.tally = (await deliverSender(URL_TOKEN_WEBHOOK_FORMAT, urlToken(senderSecret), tallyPayload)).status;
  senderStatuses.tallyRetry = (
    await deliverSender(URL_TOKEN_WEBHOOK_FORMAT, urlToken(senderSecret), tallyPayload)
  ).status;
  senderStatuses.tallyWrongToken = (
    await deliverSender(URL_TOKEN_WEBHOOK_FORMAT, urlToken("not-the-secret"), tallyBody(`tally-${randomUUID()}`))
  ).status;
  await setSenderTrigger("form trigger", "webhook", [{ pointer: "/price", value: "100" }]);
  const formPayload = (price: string) =>
    `sale_id=${randomUUID()}&price=${price}&email=buyer%40example.com&variants%5B%5D=a&variants%5B%5D=b`;
  const formDelivery = (token: string, price: string) =>
    deliverSender(URL_TOKEN_WEBHOOK_FORMAT, token, formPayload(price), true);
  const form = await formDelivery(urlToken(senderSecret), "100");
  const otherPrice = await formDelivery(urlToken(senderSecret), "999");
  senderStatuses.form = form.status;
  senderStatuses.formOtherPrice = otherPrice.status;
  senderStatuses.formWrongToken = (await formDelivery(randomBytes(32).toString("base64url"), "100")).status;
  senderStatuses.formAsJson = (
    await deliverSender(URL_TOKEN_WEBHOOK_FORMAT, urlToken(senderSecret), formPayload("100"))
  ).status;
  await setSenderTrigger("json token trigger", "order.paid", []);
  const orderEventId = `order-${randomUUID()}`;
  const orderPayload = JSON.stringify({
    event_id: orderEventId,
    event_type: "order.paid",
    created_at: "2026-12-16T08:00:00.000Z",
    order: { id: 7 },
  });
  senderStatuses.tokenJson = (
    await deliverSender(URL_TOKEN_WEBHOOK_FORMAT, urlToken(senderSecret), orderPayload)
  ).status;
  senderStatuses.tokenJsonRetry = (
    await deliverSender(URL_TOKEN_WEBHOOK_FORMAT, urlToken(senderSecret), orderPayload)
  ).status;
  await setSenderTrigger("any json trigger", "webhook", []);
  const anyJson = await deliverSender(
    URL_TOKEN_WEBHOOK_FORMAT,
    urlToken(senderSecret),
    JSON.stringify({ hello: "world" }),
  );
  senderStatuses.anyJson = anyJson.status;
  await setSenderTrigger("restore trigger", "message.sent", []);
  const senderActivity = await Effect.runPromise(events.listActivity({ owner, routineId: result.routineId }));
  report.sender = { statuses: senderStatuses, activity: senderActivity };
  const anyJsonReceipt = receiptFor(senderActivity, anyJson.deliveryId);
  const tokenJsonReceipt = receiptFor(senderActivity, orderEventId);
  const formIgnoredReceipt = receiptFor(senderActivity, otherPrice.deliveryId);
  const formReceipt = receiptFor(senderActivity, form.deliveryId);
  const tallyReceipts = senderActivity.filter((item) => item.deliveryId === tallyEventId);
  pass(
    "A Tally body with the URL token starts the routine for its eventType",
    senderStatuses.tally === 202 &&
      tallyReceipts.length === 1 &&
      tallyReceipts[0]?.status === "started" &&
      tallyReceipts[0].eventType === "FORM_RESPONSE",
  );
  pass("A Tally retry with the same eventId is a duplicate", senderStatuses.tallyRetry === 200);
  const tallyRun = await runEvent(tallyEventId);
  pass(
    "The run of a Tally request has the event time from createdAt",
    tallyRun.type === "FORM_RESPONSE" && tallyRun.occurredAt === "2026-12-16T07:00:00.000Z",
  );
  pass("A Tally body with another URL token is refused", senderStatuses.tallyWrongToken === 401);
  pass(
    "A log line masks the URL token of a secret that the host used",
    !redactText(`url ${urlToken(senderSecret)}`).includes(urlToken(senderSecret)),
  );
  pass(
    "A form body with the URL token starts the routine, and a filter reads its fields",
    senderStatuses.form === 202 && formReceipt?.status === "started" && formReceipt.eventType === "webhook",
  );
  pass(
    "A form body outside the filter is ignored",
    senderStatuses.formOtherPrice === 202 &&
      formIgnoredReceipt?.status === "ignored" &&
      formIgnoredReceipt.reason === "filter",
  );
  pass("A form body with another URL token is refused", senderStatuses.formWrongToken === 401);
  pass("A form body sent as JSON is a bad body", senderStatuses.formAsJson === 400);
  pass(
    "A URL token JSON body takes its type from event_type",
    senderStatuses.tokenJson === 202 &&
      tokenJsonReceipt?.status === "started" &&
      tokenJsonReceipt.eventType === "order.paid",
  );
  pass(
    "A URL token JSON body takes its delivery ID from event_id, and a retry is a duplicate",
    tokenJsonReceipt?.deliveryId === orderEventId && senderStatuses.tokenJsonRetry === 200,
  );
  const tokenJsonRun = tokenJsonReceipt ? await runEvent(tokenJsonReceipt.deliveryId) : null;
  pass(
    "The run of a URL token JSON body has the event time from created_at",
    tokenJsonRun?.occurredAt === "2026-12-16T08:00:00.000Z",
  );
  const anyJsonRun = anyJsonReceipt ? await runEvent(anyJsonReceipt.deliveryId) : null;
  pass(
    "The run of a body with no event time uses the receipt time",
    anyJsonRun !== null && anyJsonRun.occurredAt === anyJsonRun.receivedAt,
  );
  pass(
    "A URL token JSON body with no type starts a routine for webhook",
    senderStatuses.anyJson === 202 && anyJsonReceipt?.status === "started" && anyJsonReceipt.eventType === "webhook",
  );

  const notionStatuses: Record<string, number> = {};
  const notionStates: Record<string, string> = {};
  const notionVerify = (action: "start" | "poll" | "cancel") =>
    Effect.runPromise(events.verifyNotionWebhook({ owner, id: webhookRoutineId, action }));
  const notionSignature = (key: string, payload: string) =>
    `sha256=${createHmac("sha256", key).update(payload).digest("hex")}`;
  const notionToken = `secret_${randomBytes(32).toString("base64url")}`;
  const notionSetup = JSON.stringify({ verification_token: notionToken });
  const deliverNotion = async (key: string, payload: string) =>
    (await deliverSender(NOTION_WEBHOOK_FORMAT, notionSignature(key, payload), payload)).status;
  notionStatuses.windowClosed = await deliverNotion(notionToken, notionSetup);
  await notionVerify("start");
  notionStatuses.otherKey = await deliverNotion("not-the-token", notionSetup);
  const notionEvent = (extra: { verification_token?: string } = {}) =>
    JSON.stringify({ id: randomUUID(), type: "message.sent", timestamp: "2026-12-30T08:00:00.000Z", ...extra });
  notionStatuses.eventWithToken = await deliverNotion(notionToken, notionEvent({ verification_token: notionToken }));
  notionStates.afterRefusals = (await notionVerify("poll")).state;
  notionStatuses.signedSetup = await deliverNotion(notionToken, notionSetup);
  const notionReady = await notionVerify("poll");
  notionStates.afterSignedSetup = notionReady.state;
  const plantedToken = `secret_${randomBytes(32).toString("base64url")}`;
  notionStatuses.secondToken = await deliverNotion(plantedToken, JSON.stringify({ verification_token: plantedToken }));
  notionStatuses.event = await deliverNotion(notionToken, notionEvent());
  await notionVerify("start");
  const unsignedToken = `secret_${randomBytes(32).toString("base64url")}`;
  notionStatuses.unsignedSetup = (
    await deliverSender(
      NOTION_WEBHOOK_FORMAT,
      NOTION_VERIFY_SIGNATURE,
      JSON.stringify({ verification_token: unsignedToken }),
    )
  ).status;
  const unsignedReady = await notionVerify("poll");
  await notionVerify("cancel");
  report.notion = { statuses: notionStatuses, states: notionStates };
  pass(
    "Notion's setup request, signed with the token it delivers, gives the token while the window waits (#46253)",
    notionStatuses.signedSetup === 200 && notionReady.state === "ready" && notionReady.token === notionToken,
    JSON.stringify(report.notion),
  );
  pass("An event signed with that token starts the routine", notionStatuses.event === 202);
  pass(
    "A signed setup request is refused with no window, with another key, and after the first token",
    notionStatuses.windowClosed === 401 &&
      notionStatuses.otherKey === 401 &&
      notionStatuses.eventWithToken === 401 &&
      notionStates.afterRefusals === "waiting" &&
      notionStatuses.secondToken === 401,
    JSON.stringify(report.notion),
  );
  pass(
    "A setup request with no signature still gives the token",
    notionStatuses.unsignedSetup === 200 && unsignedReady.state === "ready" && unsignedReady.token === unsignedToken,
  );
  pass(
    "A log line masks the Notion token",
    !redactText(`token ${notionToken}`).includes(notionToken) && !redactText(unsignedToken).includes(unsignedToken),
  );

  const hasKey = async (agentId: string, name: string) =>
    (await Effect.runPromise(apiKeys.list(agentId))).some((key) => key.name === name);
  const ownKey = async () =>
    (await Effect.runPromise(apiKeys.list(agent.id))).find((key) => key.name === keyName && key.source === undefined);
  const keyValue = async () => {
    const key = await ownKey();
    return key ? readFileSync(key.path, "utf8") : null;
  };
  const pendingKey = `WEBHOOK_SECRET_${(pending.body?.routineId ?? "").replaceAll("-", "").toUpperCase()}`;
  await Effect.runPromise(events.rotateSecret({ owner, id: pending.body?.routineId ?? "" }));
  pass(
    "A regenerated secret does not make a key for an agent that was not given one",
    !(await hasKey(agent.id, pendingKey)),
  );
  const answer = await Effect.runPromise(events.giveSecretToAgent({ owner, id: result.routineId }));
  const givenSecret = await keyValue();
  const keyStatuses: Record<string, number> = {};
  keyStatuses.givenKey = givenSecret ? (await deliver(givenSecret)).status : 0;
  keyStatuses.secretBefore = (await deliver(secret)).status;
  pass("The answer has only the key name", JSON.stringify(answer) === JSON.stringify({ name: keyName }));
  pass("The agent has the key for it only", givenSecret?.startsWith("whsec_") === true);
  pass("A request signed with the key file's value starts the routine", keyStatuses.givenKey === 202);
  pass("The secret from before stops working", keyStatuses.secretBefore === 401);
  const regenerated = await Effect.runPromise(events.rotateSecret({ owner, id: result.routineId }));
  pass("A regenerated secret updates the agent's key", (await keyValue()) === regenerated.secret);
  pass("A regenerated secret comes with its URL token", regenerated.urlToken === urlToken(regenerated.secret));
  pass(
    "A log line masks the URL token of a regenerated secret",
    regenerated.urlToken !== undefined && !redactText(`url ${regenerated.urlToken}`).includes(regenerated.urlToken),
  );
  const rotatedOnWire = EVENTS_CODECS.get(EVENTS_ROUTES.rotateSecret)?.response(200, regenerated);
  pass(
    "The Team API client keeps the URL token of a regenerated secret",
    JSON.stringify(rotatedOnWire) === JSON.stringify({ secret: regenerated.secret, urlToken: regenerated.urlToken }),
  );
  const pasted = randomBytes(24).toString("hex");
  await Effect.runPromise(events.setSecret({ owner, id: result.routineId, secret: pasted }));
  pass("A sender's secret updates the agent's key", (await keyValue()) === pasted);
  keyStatuses.pastedKey = (await deliverStandard(pasted, standardBody("GMAIL_NEW_GMAIL_MESSAGE"))).status;
  pass("The updated key signs as the sender's secret", keyStatuses.pastedKey === 202);
  const channelRefusal = await Effect.runPromise(
    events.giveSecretToAgent({ owner: { kind: "channel", id: "channel-1" }, id: result.routineId }),
  ).then(
    () => null,
    (error: unknown) => String(error),
  );
  pass("A channel routine has no single agent to give the secret to", channelRefusal !== null);
  const pendingId = pending.body?.routineId ?? "";
  await Effect.runPromise(events.giveSecretToAgent({ owner, id: pendingId }));
  const pendingKeyGiven = await hasKey(agent.id, pendingKey);
  const pendingRoutine = (await Effect.runPromise(events.listRoutines({ owner }))).find(
    (item) => item.id === pendingId,
  );
  assert.ok(pendingRoutine, "the routine from the relay-down step is gone");
  await Effect.runPromise(
    events.saveRoutine({
      id: pendingId,
      owner,
      name: pendingRoutine.name,
      instruction: pendingRoutine.instruction,
      active: pendingRoutine.active,
      timezone: pendingRoutine.timezone,
      trigger: { kind: "schedule", schedule: { kind: "hourly", minute: 0 } },
    }),
  );
  const pendingKeyAfterSchedule = await hasKey(agent.id, pendingKey);
  pass(
    "A trigger change to a schedule removes the agent's key of the routine",
    pendingKeyGiven && !pendingKeyAfterSchedule,
  );
  const chatAfterKey = JSON.stringify((await runCauseEffect(agents.readConversation(agent.id))).messages);
  pass(
    "No given secret is in the chat",
    givenSecret !== null && !chatAfterKey.includes(givenSecret) && !chatAfterKey.includes(regenerated.secret),
  );

  const refused = await callTool("test_routine", agent.id, { __tool: "test_routine", routineId: result.routineId });
  pass(
    "test_routine refuses the webhook routine and names Routines settings",
    refused.entry.result?.success === false &&
      refused.body?.error?.includes("webhook routine") === true &&
      refused.body.error.includes("Routines settings"),
    refused.text,
  );
  const deleted = await callTool("delete_routine", agent.id, { __tool: "delete_routine", routineId: result.routineId });
  const afterDelete = await Effect.runPromise(events.listRoutines({ owner }));
  pass(
    "delete_routine deletes the webhook routine",
    deleted.entry.result?.success === true &&
      deleted.body?.deleted === true &&
      !afterDelete.some((item) => item.id === result.routineId),
    deleted.text,
  );
  const keyAfterDelete = (await ownKey()) !== undefined;
  pass("delete_routine removes the agent's key of the routine", !keyAfterDelete);

  const owner2 = await runCauseEffect(
    agents.createAgent({
      name: "Deploys",
      description: "Watches deploys.",
      avatarSeed: "deploys",
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await waitForIdle(agents, owner2.id);
  const forOther = await callTool("create for another agent", agent.id, {
    agentId: owner2.id,
    name: "Failed deploys",
    instruction: "Read the failed deploy.",
  });
  const otherId = forOther.body?.routineId ?? "";
  const otherKey = `WEBHOOK_SECRET_${otherId.replaceAll("-", "").toUpperCase()}`;
  pass(
    "A routine for another agent names that agent as the one that gets the key",
    forOther.entry.result?.success === true &&
      forOther.body?.secretKey?.includes(`Deploys has the API key ${otherKey}`) === true &&
      !forOther.body.secretKey.includes("you have the API key") &&
      forOther.body.secret?.includes("gives it to Deploys") === true,
    forOther.text,
  );
  const updatedOther = await callTool("update for another agent", agent.id, {
    __tool: "update_webhook_routine",
    agentId: owner2.id,
    routineId: otherId,
    eventType: "deploy.failed",
  });
  pass(
    "An update of another agent's routine keeps the secret and names that agent",
    updatedOther.entry.result?.success === true &&
      updatedOther.body?.secret === "The signing secret did not change." &&
      updatedOther.body.secretKey?.includes(`Deploys has the API key ${otherKey}`) === true,
    updatedOther.text,
  );
  await Effect.runPromise(events.giveSecretToAgent({ owner: { kind: "agent", id: owner2.id }, id: otherId }));
  const callerHasKey = await hasKey(agent.id, otherKey);
  const ownerHasKey = await hasKey(owner2.id, otherKey);
  pass("The given key goes to the agent that the result names", ownerHasKey && !callerHasKey);
  report.otherOwner = {
    created: forOther.body ? { secret: forOther.body.secret, secretKey: forOther.body.secretKey } : null,
    updated: updatedOther.body ? { secret: updatedOther.body.secret, secretKey: updatedOther.body.secretKey } : null,
    callerHasKey,
    ownerHasKey,
  };

  report.agentKey = {
    name: keyName,
    answer,
    statuses: keyStatuses,
    channelRefusal,
    keyAfterDelete,
    pendingKeyGiven,
    pendingKeyAfterSchedule,
  };

  const createNews = (name: string) =>
    callTool(name, agent.id, {
      __tool: "create_routine",
      name,
      instruction: "Write the news summary.",
      schedule: { kind: "daily", time: "09:00" },
    });
  const noApp = await createNews("News with no chat app");
  pass(
    "With no chat app, a routine result does not name a place for the answers (#43630)",
    noApp.body?.id !== undefined && !noApp.text.includes("answersSentTo"),
    noApp.text,
  );
  const { connectionId } = agents.messaging.store.ensureConnection("whatsapp", "48600100200", "Ana");
  agents.messaging.store.updateConnection(connectionId, { enabled: true });
  const stays = await createNews("News that stays");
  const newsId = stays.body?.id ?? "";
  const listedStays = await callTool("list the news", agent.id, { __tool: "list_routines", routineId: newsId });
  pass(
    "With no chat selected, the agent hears that the answers stay in OpenBot (#43630)",
    [stays.body, listedStays.body].every((body) => body?.answersSentToNote?.includes("Send answers to") === true) &&
      stays.body?.answersSentTo === null &&
      listedStays.body?.routines?.[0]?.answersSentTo === null,
    `${stays.text}\n${listedStays.text}`,
  );
  new RoutineResultStore(database).setDestination(newsId, {
    connectionId,
    platform: "whatsapp",
    connectionName: "Ana",
    placeId: "48600100200@s.whatsapp.net",
    placeName: "Message yourself",
  });
  const sent = await callTool("rename the news", agent.id, {
    __tool: "update_routine",
    routineId: newsId,
    name: "News on WhatsApp",
  });
  pass(
    "With a chat selected, the agent hears its app and name and no note (#43630)",
    sent.body?.answersSentTo === "WhatsApp: Ana · Message yourself" && sent.body.answersSentToNote === undefined,
    sent.text,
  );
  agents.messaging.store.updateConnection(connectionId, { enabled: false });
  const off = await callTool("list the news with the app off", agent.id, {
    __tool: "list_routines",
    routineId: newsId,
  });
  pass(
    "With the chat app off, the agent hears that the answers do not arrive (#43630)",
    off.body?.routines?.[0]?.answersSentTo === "WhatsApp: Ana · Message yourself (off)" &&
      off.body.answersSentToNote?.includes("do not arrive there") === true,
    off.text,
  );
  agents.messaging.store.updateConnection(connectionId, { enabled: true, lastErrorCode: "invalid_token" });
  const ended = await callTool("list the news with the access ended", agent.id, {
    __tool: "list_routines",
    routineId: newsId,
  });
  pass(
    "With the access of the chat app ended, the agent hears that the answers do not arrive (#43630)",
    ended.body?.routines?.[0]?.answersSentTo === "WhatsApp: Ana · Message yourself (off)" &&
      ended.body.answersSentToNote?.includes("do not arrive there") === true,
    ended.text,
  );
  const webhookPlace = () =>
    callTool("list the webhook routine", owner2.id, { __tool: "list_routines", routineId: otherId });
  const hookStays = await webhookPlace();
  new RoutineResultStore(database).setDestination(otherId, {
    connectionId,
    platform: "whatsapp",
    connectionName: "Ana",
    placeId: "48600100200@s.whatsapp.net",
    placeName: "Message yourself",
  });
  agents.messaging.store.updateConnection(connectionId, { enabled: true, lastErrorCode: null });
  const hookSent = await webhookPlace();
  pass(
    "list_routines gives the place of a webhook routine (#43630)",
    hookStays.body?.webhookRoutines?.[0]?.answersSentTo === null &&
      hookStays.body.answersSentToNote?.includes("Send answers to") === true &&
      hookSent.body?.webhookRoutines?.[0]?.answersSentTo === "WhatsApp: Ana · Message yourself" &&
      hookSent.body.answersSentToNote === undefined,
    `${hookStays.text}\n${hookSent.text}`,
  );
  const agentChat = agents.messaging.store.ensureConnection("whatsapp-agent", "wa-e2e", agent.name);
  agents.messaging.store.updateConnection(agentChat.connectionId, { enabled: true });
  new RoutineResultStore(database).setDestination(newsId, {
    connectionId: agentChat.connectionId,
    platform: "whatsapp-agent",
    connectionName: agent.name,
    placeId: "user:48600100200",
    placeName: agent.name,
  });
  const sameName = await callTool("list the news of the WhatsApp agent", agent.id, {
    __tool: "list_routines",
    routineId: newsId,
  });
  pass(
    "A WhatsApp chat with the name of the agent still reads as WhatsApp (#43630)",
    sameName.body?.routines?.[0]?.answersSentTo === `WhatsApp: ${agent.name} · ${agent.name}`,
    sameName.text,
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
