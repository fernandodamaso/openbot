import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentEvent } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_V9,
  TEAM_PROTOCOL_V10,
  TEAM_PROTOCOL_VERSION_HEADER,
  teamCapabilitiesForProtocol,
} from "@openbot/contracts/team-protocol";
import {
  CLIENT_COMPUTER_CAPABILITY,
  CLIENT_COMPUTER_ROUTES,
  type ClientComputerPresence,
} from "@openbot/contracts/team-protocol/client-computer-v1";
import {
  COMPUTER_ACTIVITY_CAPABILITY,
  COMPUTER_ACTIVITY_CODECS,
  COMPUTER_ACTIVITY_ROUTES,
} from "@openbot/contracts/team-protocol/computer-activity-v1";
import { CONNECTORS_ROUTES } from "@openbot/contracts/team-protocol/connectors-v1";
import { CRM_ROUTES } from "@openbot/contracts/team-protocol/crm-v1";
import { EMAIL_ROUTES } from "@openbot/contracts/team-protocol/email-v1";
import {
  FOLLOW_UP_CONTROLS_CAPABILITY,
  FOLLOW_UP_CONTROLS_ROUTES,
} from "@openbot/contracts/team-protocol/follow-up-controls-v1";
import { FOLLOW_UP_ROUTES, FOLLOW_UPS_CAPABILITY } from "@openbot/contracts/team-protocol/follow-ups-v1";
import { ANDROID_LIVE_ACTIVITY_PUSH_ROUTES } from "@openbot/contracts/team-protocol/live-activity-push-android-v1";
import { LIVE_ACTIVITY_PUSH_ROUTES } from "@openbot/contracts/team-protocol/live-activity-push-v1";
import { MCP_SIGN_IN_ROUTES } from "@openbot/contracts/team-protocol/mcp-sign-in-v1";
import { MEMBER_MESSAGE_STATS_ROUTE } from "@openbot/contracts/team-protocol/member-message-stats-v1";
import { NEAR_WALLET_ROUTES } from "@openbot/contracts/team-protocol/near-wallet-v1";
import { NOTIFICATION_RULES_ROUTES } from "@openbot/contracts/team-protocol/notification-rules-v1";
import { PENDING_PROMPTS_ROUTES } from "@openbot/contracts/team-protocol/pending-prompts-v1";
import { ASSISTANCE_CAPABILITY, ASSISTANCE_ROUTES } from "@openbot/contracts/team-protocol/proactive-assistance-v1";
import { PROVIDER_ACCOUNTS_ROUTES } from "@openbot/contracts/team-protocol/provider-accounts-v1";
import { PROVIDERS_V8_ROUTES } from "@openbot/contracts/team-protocol/providers-v8";
import { ANDROID_PUSH_NOTIFICATIONS_ROUTES } from "@openbot/contracts/team-protocol/push-notifications-android-v1";
import { PUSH_NOTIFICATIONS_ROUTES } from "@openbot/contracts/team-protocol/push-notifications-v1";
import { REMOTE_CHAT_CONTENT_ROUTES } from "@openbot/contracts/team-protocol/remote-chat-content-v1";
import { WORKFLOWS_ROUTES } from "@openbot/contracts/team-protocol/workflows-v1";
import { createOpenBotLogger } from "@openbot/logging";
import { encodeLiveActivityBytes, LIVE_ACTIVITY_SECRET_BYTES } from "@openbot/team-client/live-activity-seal";
import { Effect } from "effect";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { NotificationRelayRequest } from "../src/main/push-notifications";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { idleAgentBrowser as agentBrowser, idleTeamBrowser as teamBrowser } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/computer-activity-e2e");
const APP_VERSION = "0.0.0-e2e";
const STEP_DEADLINE_MS = 30_000;
const AWAY_AFTER_MS = 2_000;
const OWNER = { username: "owner-user", password: "owner-password-123" };
const OWNER_PHONE = "owner-phone-session";
const WITNESS = "witness-member";
const WITNESS_PHONE = "witness-phone-session";
const logger = createOpenBotLogger("computer-activity-e2e");
const AUTOMATIC_REQUESTS = [
  EMAIL_ROUTES.settings,
  NOTIFICATION_RULES_ROUTES.read,
  REMOTE_CHAT_CONTENT_ROUTES.settings,
  MEMBER_MESSAGE_STATS_ROUTE,
  NEAR_WALLET_ROUTES.status,
  PROVIDERS_V8_ROUTES.runtimesStatus,
  LIVE_ACTIVITY_PUSH_ROUTES.register,
  ANDROID_LIVE_ACTIVITY_PUSH_ROUTES.register,
  PUSH_NOTIFICATIONS_ROUTES.register,
  ANDROID_PUSH_NOTIFICATIONS_ROUTES.register,
  CRM_ROUTES.settings,
  PROVIDER_ACCOUNTS_ROUTES.list,
  PROVIDER_ACCOUNTS_ROUTES.usage,
  PROVIDER_ACCOUNTS_ROUTES.signInStatus,
  MCP_SIGN_IN_ROUTES.status,
  PENDING_PROMPTS_ROUTES.list,
  WORKFLOWS_ROUTES.list,
  CONNECTORS_ROUTES.messagingOverview,
];

stubElectron("computer-activity-electron-boundary", APP_VERSION);
const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");
const { PushNotificationService } = await import("../src/main/push-notifications");
const { ClientComputerHub } = await import("../src/main/client-computer-hub");
const { ComputerActivityReport } = await import("../src/main/computer-activity-report");
const { decodeComputerActivityReply } = await import("../src/main/remote-host-decoding");

const report: { passed: boolean; unverified: string[]; steps: E2eStep[] } = {
  passed: false,
  unverified: [
    "The Electron idle time (`powerMonitor.getSystemIdleTime`). The check gives the report a synthetic idle time.",
    "Which joined servers `RemoteServerManager` tells: online, with the capability, and shown on this desktop. That needs a remote connection.",
    "A request over WebRTC. The check sends over HTTP; both paths run the same route codec.",
  ],
  steps: [],
};

const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const root = await mkdtemp(join(tmpdir(), "openbot-computer-activity-"));
const userData = join(root, "user-data");

const database = new OpenBotDatabase(userData);
const agentStore = new AgentStore(userData, join(root, "home"), database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
const sharedComputers = new ClientComputerHub();
let agents: AgentService | undefined;
let server: InstanceType<typeof TeamApiServer> | undefined;
let phones: InstanceType<typeof PushNotificationService> | undefined;

let hostNow = Date.now();
let desktopNow = hostNow;
let idleSeconds = 0;
const sent: string[] = [];
const sentWaiters = new Set<() => void>();
const pending = new Set<Promise<void>>();
const answers: boolean[] = [];

function nextSendTo(sessionId: string): Promise<number> {
  const from = sent.length;
  return new Promise((resolveSent) => {
    const check = () => {
      const index = sent.indexOf(sessionId, from);
      if (index < 0) return;
      sentWaiters.delete(check);
      resolveSent(index);
    };
    sentWaiters.add(check);
    check();
  });
}

async function wire(
  port: number,
  input: { method: string; path: string; body?: unknown; token?: string; capabilityV10?: string },
): Promise<{ status: number; body: unknown }> {
  const headers = new Headers({
    Accept: "application/json",
    [TEAM_PROTOCOL_VERSION_HEADER]: String(input.capabilityV10 ? TEAM_PROTOCOL_V10 : TEAM_PROTOCOL_V9),
    [TEAM_APP_VERSION_HEADER]: APP_VERSION,
    [TEAM_CAPABILITIES_HEADER]: input.capabilityV10 ?? teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9).join(","),
  });
  if (input.body !== undefined) headers.set("Content-Type", "application/json");
  if (input.token) headers.set("Authorization", `Bearer ${input.token}`);
  const response = await fetch(`http://127.0.0.1:${port}${input.path}`, {
    method: input.method,
    headers,
    body: input.body === undefined ? null : JSON.stringify(input.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

function registerPhone(sessionId: string, memberId: string): void {
  assert.ok(phones);
  phones.register(
    sessionId,
    { memberId, protocol: TEAM_PROTOCOL_V9, capabilities: new Set() },
    {
      platform: "android",
      value: {
        serverId: "fixture-server",
        token: `${sessionId}-token-`.padEnd(40, "x"),
        secret: encodeLiveActivityBytes(randomBytes(LIVE_ACTIVITY_SECRET_BYTES)),
        locale: "en",
        away: true,
        level: "all",
        mutedUntil: null,
        preview: false,
        sound: "default",
      },
    },
  );
}

function failedTurn(agentId: string, threadId: string, turnId: string): AgentEvent {
  return { type: "turn-completed", agentId, threadId, turnId, status: "failed" };
}

function routineReply(agentId: string, threadId: string, turnId: string): AgentEvent {
  return { type: "turn-completed", agentId, threadId, turnId, status: "completed", origin: "routine" };
}

try {
  const setup = await step("Start the host with phone notifications, and sign in the desktop", async () => {
    await runCauseEffect(sidebar.initialize());
    await runCauseEffect(agentStore.initialize());
    await runCauseEffect(mailbox.initialize());
    await runCauseEffect(team.initialize());
    const agent = await runCauseEffect(
      agentStore.createAgent({
        name: "Activity fixture",
        description: "Synthetic agent for the computer activity check",
        avatarSeed: "computer-activity",
        avatarHue: null,
      }),
    );
    agents = new AgentService({
      store: agentStore,
      mailbox,
      browser: agentBrowser,
      sidebarLayout: sidebar,
      followUpSources: {
        active: () => true,
        canChat: () => true,
        canUseConnectors: () => false,
        mailboxes: () => [],
        readMail: () => Effect.die("The check reads no mail."),
        githubAvailable: () => false,
        readPull: () => Effect.die("The check reads no pull request."),
      },
    });
    await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
    const ownerId = team.getOwnerMemberId();
    assert.ok(ownerId, "The host has no owner.");
    const service = agents;
    phones = new PushNotificationService({
      agents: service,
      store: { list: () => [], replace: () => Effect.void },
      send: (request: NotificationRelayRequest) =>
        Effect.sync(() => {
          sent.push(request.push.sessionId);
          for (const wake of [...sentWaiters]) wake();
          return "sent" as const;
        }),
      hiddenAgentIds: () => new Set(),
      memberActive: () => true,
      lastUseElsewhere: (memberId, sessionId) => server?.lastMemberUseElsewhere(memberId, sessionId) ?? null,
      awayAfterMs: AWAY_AFTER_MS,
      atHostComputer: () => false,
      liveActivityShows: () => false,
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
      now: () => hostNow,
      logger,
    });
    server = new TeamApiServer({
      store: team,
      agents: service,
      mailbox,
      browser: teamBrowser,
      sidebarLayout: sidebar,
      appVersion: APP_VERSION,
      pushNotifications: phones,
      clientComputer: sharedComputers,
    });
    const port = await Effect.runPromise(server.start());
    phones.start();
    registerPhone(OWNER_PHONE, ownerId);
    registerPhone(WITNESS_PHONE, WITNESS);
    const login = await wire(port, { method: "POST", path: "/v1/auth/login", body: OWNER });
    assert.equal(login.status, 200, `Login failed: ${JSON.stringify(login.body)}`);
    assert.ok(isDynamicRecord(login.body) && typeof login.body.sessionToken === "string");
    return { port, token: login.body.sessionToken, agentId: agent.id, threadId: agent.threadId ?? "activity-thread" };
  });
  const { port, token, agentId, threadId } = setup;
  const event = (turnId: string) => failedTurn(agentId, threadId, turnId);
  assert.ok(agents && phones && server);
  const service = agents;

  async function phonesFor(turnId: string, received = event(turnId)): Promise<{ owner: boolean }> {
    const from = sent.length;
    const witness = nextSendTo(WITNESS_PHONE);
    service.emit("event", received);
    const index = await witness;
    return { owner: sent.slice(from, index).includes(OWNER_PHONE) };
  }

  let targets = ["fixture-server"];
  const activity = new ComputerActivityReport({
    awayAfterMs: AWAY_AFTER_MS,
    idleSeconds: () => idleSeconds,
    targets: () => targets,
    send: (_serverId, idle) =>
      Effect.tryPromise(async () => {
        const body = { idleSeconds: idle };
        const codec = COMPUTER_ACTIVITY_CODECS.get(COMPUTER_ACTIVITY_ROUTES.report);
        assert.ok(codec, "The route has no codec.");
        codec.request(body);
        const response = await wire(port, { method: "POST", path: COMPUTER_ACTIVITY_ROUTES.report, body, token });
        assert.equal(response.status, 200, `Activity failed: ${JSON.stringify(response.body)}`);
        const phonesKnown = decodeComputerActivityReply(codec.response(response.status, response.body));
        answers.push(phonesKnown);
        return phonesKnown;
      }),
    run: (operation) => {
      const done = Effect.runPromise(operation);
      pending.add(done);
      void done.finally(() => pending.delete(done));
    },
    now: () => desktopNow,
  });
  async function checkActivity(): Promise<number> {
    const before = answers.length;
    activity.check();
    await Promise.all([...pending]);
    return answers.length - before;
  }

  await step("The host advertises computer-activity-v1 to a protocol 9 peer", async () => {
    const compatibility = await wire(port, { method: "GET", path: TEAM_API_ROUTES.compatibility });
    assert.ok(isDynamicRecord(compatibility.body) && Array.isArray(compatibility.body.capabilities));
    assert.ok(compatibility.body.capabilities.includes(COMPUTER_ACTIVITY_CAPABILITY), "The capability is missing.");
    return { advertised: true };
  });

  await step("Without input, the owner's phone gets the event", async () => {
    const result = await phonesFor("turn-before-input");
    assert.equal(result.owner, true, "The owner's phone got no notification.");
    return result;
  });

  await step("Input on the computer keeps the owner's phone quiet, and the host knows the phone", async () => {
    idleSeconds = 0;
    const sends = await checkActivity();
    assert.equal(sends, 1, "The desktop did not tell the host.");
    assert.equal(answers.at(-1), true, "The host did not say that it notifies a phone of the member.");
    const result = await phonesFor("turn-during-input");
    assert.equal(result.owner, false, "The owner's phone got a notification while the computer had input.");
    return { sends, ...result };
  });

  await step("The desktop sends again only after new input", async () => {
    desktopNow += 1_000;
    idleSeconds = 1;
    const quiet = await checkActivity();
    assert.equal(quiet, 0, "The desktop sent with no input since its last send.");
    desktopNow += 500;
    idleSeconds = 0;
    const again = await checkActivity();
    assert.equal(again, 1, "The desktop did not send after new input.");
    return { withoutInput: quiet, afterInput: again };
  });

  await step("Activity is not use of a hosted server", async () => {
    assert.equal(server?.lastClientUseAt() ?? null, null, "An activity report moved the client use time.");
    return { lastClientUseAt: null };
  });

  await step("After the away time without input, the owner's phone gets the event again", async () => {
    desktopNow += AWAY_AFTER_MS;
    idleSeconds = AWAY_AFTER_MS / 1_000;
    const sends = await checkActivity();
    assert.equal(sends, 0, "The desktop sent while the computer had no input for the away time.");
    hostNow += AWAY_AFTER_MS;
    const result = await phonesFor("turn-after-away");
    assert.equal(result.owner, true, "The owner's phone stayed quiet after the away time.");
    return { sends, ...result };
  });

  await step("A computer shared with agents keeps the routine push", async () => {
    const ownerId = team.getOwnerMemberId();
    assert.ok(ownerId && server);
    const before = server.lastMemberUseElsewhere(ownerId, OWNER_PHONE);
    const share = (path: string, body: unknown) =>
      wire(port, { method: "POST", path, body, token, capabilityV10: CLIENT_COMPUTER_CAPABILITY });
    const sharing: ClientComputerPresence = {
      sharing: true,
      computer: {
        id: "fixture-mac",
        name: "Fixture Mac",
        platform: "darwin",
        home: "/Users/fixture",
        shell: "zsh",
        access: "full",
      },
    };
    const presence = await share(CLIENT_COMPUTER_ROUTES.presence, sharing);
    assert.equal(presence.status, 200, `Sharing failed: ${JSON.stringify(presence.body)}`);
    assert.equal(sharedComputers.computers(ownerId).length, 1, "The host does not list the shared computer.");
    const answer = await share(CLIENT_COMPUTER_ROUTES.result, {
      id: "ended-command",
      ok: false,
      code: "failed",
      error: "",
    });
    assert.equal(answer.status, 404, `A result of an ended command got: ${JSON.stringify(answer.body)}`);
    assert.equal(server.lastMemberUseElsewhere(ownerId, OWNER_PHONE), before, "Computer sharing counted as use.");
    hostNow = Math.max(hostNow, Date.now());
    const result = await phonesFor("turn-while-shared", routineReply(agentId, threadId, "turn-while-shared"));
    assert.equal(result.owner, true, "Computer sharing hid the routine reply from the phone.");
    const stopped = await share(CLIENT_COMPUTER_ROUTES.presence, { sharing: false });
    assert.equal(stopped.status, 200, `Stop sharing failed: ${JSON.stringify(stopped.body)}`);
    return { presence: presence.status, answer: answer.status, ...result };
  });

  await step("Automatic requests of an open client keep the routine push, and an action still hides it", async () => {
    const ownerId = team.getOwnerMemberId();
    assert.ok(ownerId && server);
    const before = server.lastMemberUseElsewhere(ownerId, OWNER_PHONE);
    for (const path of AUTOMATIC_REQUESTS) {
      const answer = await wire(port, { method: "POST", path, body: {}, token });
      assert.notEqual(answer.status, 401, `The host did not accept the session for ${path}.`);
      assert.equal(server.lastMemberUseElsewhere(ownerId, OWNER_PHONE), before, `${path} counted as use.`);
    }
    hostNow = Math.max(hostNow, Date.now());
    const afterRequests = await phonesFor(
      "turn-after-requests",
      routineReply(agentId, threadId, "turn-after-requests"),
    );
    assert.equal(afterRequests.owner, true, "An automatic request of another client hid the routine reply.");
    await wire(port, { method: "POST", path: CRM_ROUTES.setSettings, body: {}, token });
    const used = server.lastMemberUseElsewhere(ownerId, OWNER_PHONE);
    assert.ok(used !== null && used !== before, "An action on another client did not count as use.");
    hostNow = Math.max(hostNow, Date.now());
    const afterAction = await phonesFor("turn-after-action", routineReply(agentId, threadId, "turn-after-action"));
    assert.equal(afterAction.owner, false, "The routine reply went to the phone right after an action elsewhere.");
    return { requests: AUTOMATIC_REQUESTS, afterRequests, afterAction };
  });

  await step("Automatic Proactivity requests keep the routine push, and a saved server choice is use", async () => {
    const ownerId = team.getOwnerMemberId();
    assert.ok(ownerId && server);
    const capabilityV10 = [FOLLOW_UPS_CAPABILITY, FOLLOW_UP_CONTROLS_CAPABILITY, ASSISTANCE_CAPABILITY].join(",");
    const proactivity = (path: string, body: unknown) =>
      wire(port, { method: "POST", path, body, token, capabilityV10 });
    const before = server.lastMemberUseElsewhere(ownerId, OWNER_PHONE);
    const requests: [string, unknown][] = [
      [FOLLOW_UP_ROUTES.status, { preferences: null }],
      [FOLLOW_UP_ROUTES.server, { change: null }],
      [FOLLOW_UP_ROUTES.list, {}],
      [FOLLOW_UP_CONTROLS_ROUTES.list, {}],
      [ASSISTANCE_ROUTES.list, {}],
    ];
    for (const [path, body] of requests) {
      const answer = await proactivity(path, body);
      assert.equal(answer.status, 200, `${path} failed: ${JSON.stringify(answer.body)}`);
      assert.equal(server.lastMemberUseElsewhere(ownerId, OWNER_PHONE), before, `${path} counted as use.`);
    }
    hostNow = Math.max(hostNow, Date.now()) + AWAY_AFTER_MS;
    const afterRequests = await phonesFor("turn-proactivity", routineReply(agentId, threadId, "turn-proactivity"));
    assert.equal(afterRequests.owner, true, "An automatic Proactivity request hid the routine reply.");
    const current = await proactivity(FOLLOW_UP_ROUTES.server, { change: null });
    assert.ok(isDynamicRecord(current.body) && typeof current.body.revision === "number");
    const choice = { revision: current.body.revision, included: false };
    const saved = await proactivity(FOLLOW_UP_ROUTES.server, { change: choice });
    assert.equal(saved.status, 200, `The server choice failed: ${JSON.stringify(saved.body)}`);
    const used = server.lastMemberUseElsewhere(ownerId, OWNER_PHONE);
    assert.ok(used !== null && used !== before, "A saved server choice did not count as use.");
    return { requests: requests.map(([path]) => path), afterRequests, savedChoiceIsUse: true };
  });

  await step("A host with no phone of the member is not told again for a while", async () => {
    phones?.remove(OWNER_PHONE);
    desktopNow += 1_000;
    idleSeconds = 0;
    const first = await checkActivity();
    assert.equal(first, 1, "The desktop did not tell the host.");
    assert.equal(answers.at(-1), false, "The host said that it notifies a phone of the member, which has none.");
    desktopNow += 1_000;
    const next = await checkActivity();
    assert.equal(next, 0, "The desktop told a host with no phone of the member again at once.");
    targets = [];
    desktopNow += 1_000;
    await checkActivity();
    targets = ["fixture-server"];
    desktopNow += 1_000;
    const afterTargetChange = await checkActivity();
    assert.equal(afterTargetChange, 0, "A target change ended the pause of a host with no phone of the member.");
    return { first, next, afterTargetChange };
  });

  report.passed = true;
} finally {
  if (phones) await Effect.runPromise(phones.dispose()).catch(() => undefined);
  if (server) await Effect.runPromise(server.stop()).catch(() => undefined);
  sharedComputers.dispose();
  if (agents) await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
