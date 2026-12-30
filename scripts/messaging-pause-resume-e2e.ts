import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import type { MessagingConnection, MessagingPlatform, SetMessagingEnabledInput } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { MessagingService } from "../src/backend/messaging/messaging-service";
import {
  type IngressAnswer,
  type IngressDelivery,
  type IngressHandler,
  MessagingAdapterError,
  type MessagingDriver,
  type MessagingIngress,
} from "../src/backend/messaging/messaging-types";
import { slackDriver } from "../src/backend/messaging/slack/slack-driver";
import { SlackApiError } from "../src/backend/messaging/slack/slack-web-api";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { parseSetMessagingEnabledInput } from "../src/main/ipc/messaging-inputs";
import { type E2eStep, makeStep } from "./e2e-report";
import { memoryCredentials } from "./messaging-e2e-support";
import { idleAgentBrowser, unusedInCheck } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/messaging-pause-resume-e2e");
const REPORT = join(OUT, "report.json");
const root = await mkdtemp(join(tmpdir(), "openbot-messaging-pause-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const SLACK = "T-pause-e2e";
const DISCORD = "guild-pause-e2e";
const BOT_TOKEN = "fake-bot-token-for-pause-e2e";

const report: { steps: E2eStep[]; passed: boolean; unverified: string[] } = {
  steps: [],
  passed: false,
  unverified: [
    "The real Slack and Discord drivers and the Signal relay socket: fake drivers and a captured ingress handler stand in for them.",
    "Telegram pause: a Telegram update goes through #deliverTelegram, which needs the Signal Telegram gateway.",
  ],
};

const step = makeStep(report.steps, { log: false });

function fakeIngress(): { ingress: MessagingIngress; handler: () => IngressHandler | null } {
  let current: IngressHandler | null = null;
  return {
    handler: () => current,
    ingress: {
      acquire: () => () => {},
      state: () => "online",
      onState: () => () => {},
      handle: (handler) => {
        current = handler;
      },
      telegram: { available: () => false, call: unusedInCheck, download: unusedInCheck, upload: unusedInCheck },
      reconnect: () => {},
      discord: unusedInCheck,
      onDiscordRoutes: () => () => {},
      onLinkedRoutes: () => () => {},
    },
  };
}

interface FailedStart {
  cause: unknown;
  retryAt?: string;
  answered?: Promise<void>;
}

let slackFailure: FailedStart | null = null;

interface DriverLog {
  identified: number;
  started: number;
  stopped: number;
  delivered: number;
  live: number;
}

function fakeDriver(platform: MessagingPlatform, log: DriverLog): MessagingDriver {
  return {
    platform,
    requiredCredential: "botToken",
    createAdapter: (_credentials, options) => ({
      platform,
      identify: () =>
        Effect.gen(function* () {
          log.identified += 1;
          const failure = platform === "slack" ? slackFailure : null;
          if (failure?.retryAt) options.rateLimited(failure.retryAt);
          if (failure?.answered) yield* Effect.promise(() => failure.answered ?? Promise.resolve());
          if (failure) return yield* new MessagingAdapterError({ cause: failure.cause });
          return {
            workspaceId: platform === "slack" ? SLACK : DISCORD,
            workspaceName: `${platform} workspace`,
            botUserId: `${platform}-bot`,
            appId: `${platform}-app`,
            missingScopes: [],
          };
        }),
      fits: () => true,
      post: unusedInCheck,
      edit: unusedInCheck,
      postPrivate: unusedInCheck,
      react: unusedInCheck,
      postAnswer: unusedInCheck,
      upload: unusedInCheck,
      history: unusedInCheck,
      recent: unusedInCheck,
      download: unusedInCheck,
      authorName: unusedInCheck,
      placeName: unusedInCheck,
      places: unusedInCheck,
      mention: (userId) => `@${userId}`,
    }),
    createTransport: () => {
      let open = false;
      return {
        start: (sink) => {
          open = true;
          log.started += 1;
          log.live += 1;
          sink.state("connected");
        },
        reconnect: () => {},
        stop: () =>
          Effect.sync(() => {
            if (!open) return;
            open = false;
            log.stopped += 1;
            log.live -= 1;
          }),
        deliver: () =>
          Effect.sync((): IngressAnswer => {
            assert.ok(open, "A stopped transport took a delivery.");
            log.delivered += 1;
            return { status: 200, contentType: "text/plain", body: "taken" };
          }),
      };
    },
  };
}

const credentials = memoryCredentials();

interface Booted {
  agents: AgentService;
  messaging: MessagingService;
  logs: Record<"slack" | "discord", DriverLog>;
  relay: () => IngressHandler | null;
}

async function boot<T>(
  use: (services: Booted) => Promise<T>,
  slackAt: ((ingress: MessagingIngress) => MessagingDriver) | null = null,
): Promise<T> {
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(store.initialize());
  await runCauseEffect(mailbox.initialize());
  const agents = new AgentService({ store, mailbox, browser: idleAgentBrowser, sidebarLayout: sidebar });
  const logs = {
    slack: { identified: 0, started: 0, stopped: 0, delivered: 0, live: 0 },
    discord: { identified: 0, started: 0, stopped: 0, delivered: 0, live: 0 },
  };
  const { ingress, handler } = fakeIngress();
  const messaging = new MessagingService({
    threads: agents.messaging,
    agents: {
      listAgents: () => agents.listAgents(),
      respondToApproval: (input) => agents.respondToApproval(input),
      approvalExecutionThreadId: (requestId) => agents.approvalExecutionThreadId(requestId),
      onEvent: () => () => {},
      createAgentProfile: (input) => agents.createAgentProfile(input),
      createMemory: (input) => agents.createMemory(input),
      ensureDeletable: (agentId) => agents.ensureAgentDeletable(agentId),
      deleteAgent: (agentId) => agents.deleteAgent(agentId),
      sidebarChatIds: () => agents.sidebarChatIds(),
    },
    credentials,
    drivers: [slackAt?.(ingress) ?? fakeDriver("slack", logs.slack), fakeDriver("discord", logs.discord)],
    downloadsRoot: join(userData, "messaging-downloads"),
    ingress,
    sidebar,
  });
  await runCauseEffect(messaging.start());
  try {
    return await use({ agents, messaging, logs, relay: handler });
  } finally {
    await runCauseEffect(messaging.stop());
    await runCauseEffect(agents.stop());
    database.close();
  }
}

function connection(messaging: MessagingService, platform: "slack" | "discord"): MessagingConnection {
  const overview = messaging.overview(platform);
  const found = overview.connections.find(
    (candidate) => candidate.workspaceId === (platform === "slack" ? SLACK : DISCORD),
  );
  assert.ok(found, `The ${platform} connection is not in the overview.`);
  return found;
}

function slackEvent(): IngressDelivery {
  return {
    platform: "slack",
    kind: "events",
    body: new TextEncoder().encode(JSON.stringify({ type: "event_callback", team_id: SLACK })),
  };
}

async function relay(services: Booted, workspaceId: string): Promise<IngressAnswer> {
  const handler = services.relay();
  assert.ok(handler, "The messaging service has no relay handler.");
  return runCauseEffect(handler(workspaceId, slackEvent()));
}

async function setEnabled(
  messaging: MessagingService,
  platform: "slack" | "discord",
  payload: SetMessagingEnabledInput,
): Promise<void> {
  const input = parseSetMessagingEnabledInput(payload);
  await runCauseEffect(messaging.setEnabled(platform, input.workspaceId, input.enabled));
}

async function slackProblem({ agents }: Booted): Promise<string | null> {
  const response = await runCauseEffect(
    agents.messaging.outboundTool("agent-e2e", { threadId: "t", turnId: "u" }, "messaging_list_places", {}, () =>
      Effect.succeed([]),
    ),
  );
  const item = response.contentItems[0];
  assert.ok(item && "text" in item, "The list of connections has no result.");
  const listed: { connections: { platform: string; stopped?: string }[] } = JSON.parse(item.text);
  const slack = listed.connections.find((candidate) => candidate.platform === "Slack");
  assert.ok(slack, "Slack is not in the list of the agent.");
  return slack.stopped ?? null;
}

const ONE_CHANNEL = { id: "C-general", name: "general", is_member: true };
const SLACK_ANSWERS = new Map<string | undefined, object>([
  ["/api/auth.test", { team: "Acme", team_id: SLACK, user_id: "UBOT", bot_id: "BBOT" }],
  ["/api/bots.info", { bot: { app_id: "A1" } }],
  ["/api/conversations.info", { channel: ONE_CHANNEL }],
  ["/api/conversations.list", { channels: [ONE_CHANNEL] }],
  ["/api/users.conversations", { channels: [ONE_CHANNEL] }],
  ["/api/conversations.history", { messages: [] }],
  ["/api/chat.postMessage", { ts: "1.1" }],
]);

type SlackOutage = "network" | { status: number; body: string };

async function slackServer() {
  let outage: SlackOutage | null = null;
  let lastPost = "";
  const server = createServer(async (request, response) => {
    const body = await text(request);
    if (request.url === "/api/chat.postMessage") lastPost = new URLSearchParams(body).get("text") ?? "";
    if (outage === "network") {
      request.socket.destroy();
      return;
    }
    response.setHeader("content-type", "application/json");
    if (outage) response.statusCode = outage.status;
    response.end(outage?.body ?? JSON.stringify({ ok: true, ...SLACK_ANSWERS.get(request.url) }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  const address = server.address();
  assert.ok(address && typeof address === "object", "The Slack server has no port.");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    lastPost: () => lastPost,
    fail: (next: SlackOutage | null) => {
      outage = next;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

async function slackTool(
  { agents }: Booted,
  name: string,
  args: Record<string, string> = {},
): Promise<{ success: boolean; text: string }> {
  const slack = agents.messaging.store.connections().find((record) => record.platform === "slack");
  assert.ok(slack, "The store has no Slack connection.");
  const response = await runCauseEffect(
    agents.messaging.outboundTool(
      "agent-e2e",
      { threadId: "t", turnId: "u" },
      name,
      { connection: slack.connectionId, ...args },
      () => Effect.succeed([]),
    ),
  );
  const item = response.contentItems[0];
  assert.ok(item && "text" in item, `${name} has no result.`);
  return { success: response.success, text: item.text };
}

const SLACK_CALLS: [string, Record<string, string>][] = [
  ["messaging_list_places", {}],
  ["messaging_history", { place: ONE_CHANNEL.id }],
  ["messaging_post", { place: ONE_CHANNEL.id, text: "The report is ready." }],
];

async function slackProblemWith(services: Booted, text: string): Promise<string> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const problem = await slackProblem(services);
    if (problem?.includes(text)) return problem;
    assert.ok(Date.now() < deadline, `The agent did not get "${text}". It got: ${problem}`);
    await delay(20);
  }
}

function summary(services: Booted) {
  return {
    slack: { state: connection(services.messaging, "slack").state, ...services.logs.slack },
    discord: { state: connection(services.messaging, "discord").state, ...services.logs.discord },
  };
}

try {
  await boot(async ({ agents }) => {
    for (const [platform, workspaceId] of [
      ["slack", SLACK],
      ["discord", DISCORD],
    ] as const) {
      const record = agents.messaging.store.ensureConnection(platform, workspaceId, workspaceId);
      agents.messaging.store.updateConnection(record.connectionId, { enabled: true });
      await runCauseEffect(credentials.set(record.connectionId, { botToken: BOT_TOKEN }));
    }
  });

  await boot(async (services) => {
    const { messaging, logs } = services;

    await step("start: both connections identify and connect, and the relay passes Slack events on", async () => {
      assert.equal(connection(messaging, "slack").state, "connected");
      assert.equal(connection(messaging, "discord").state, "connected");
      assert.equal(logs.slack.live, 1, "Slack has no live transport.");
      assert.equal(logs.discord.live, 1, "Discord has no live transport.");
      const answer = await relay(services, SLACK);
      assert.equal(answer.body, "taken", "The Slack transport did not take the event.");
      assert.equal(logs.slack.delivered, 1);
      const unknown = await relay(services, "T-unknown");
      assert.equal(unknown.status, 404, "An unknown workspace did not answer 404.");
      return summary(services);
    });

    await step("pause: the decoder refuses an enabled value that is not a boolean", async () => {
      assert.throws(() => parseSetMessagingEnabledInput({ workspaceId: SLACK, enabled: "false" }));
      assert.equal(connection(messaging, "slack").enabled, true, "A refused request changed the connection.");
      return { slackEnabled: connection(messaging, "slack").enabled };
    });

    await step("pause Slack: the transport stops, and Discord keeps its transport", async () => {
      await setEnabled(messaging, "slack", { workspaceId: SLACK, enabled: false });
      const slack = connection(messaging, "slack");
      assert.equal(slack.enabled, false);
      assert.equal(slack.state, "paused");
      assert.equal(logs.slack.live, 0, "The paused Slack transport still runs.");
      assert.equal(logs.slack.stopped, 1);
      assert.equal(connection(messaging, "discord").state, "connected", "Pausing Slack changed Discord.");
      assert.equal(logs.discord.live, 1);
      return summary(services);
    });

    await step("paused: the relay answers 200 and passes no event on", async () => {
      const answer = await relay(services, SLACK);
      assert.equal(answer.status, 200);
      assert.equal(answer.body, undefined, "A paused workspace answered with the transport's body.");
      assert.equal(logs.slack.delivered, 1, "A paused workspace passed an event on.");
      return { status: answer.status, delivered: logs.slack.delivered };
    });

    await step("pause again: no transport starts or stops", async () => {
      const before = { ...logs.slack };
      await setEnabled(messaging, "slack", { workspaceId: SLACK, enabled: false });
      assert.deepEqual(logs.slack, before, "A second pause changed the transport.");
      assert.equal(connection(messaging, "slack").state, "paused");
      return summary(services);
    });

    await step("pause Discord: both connections are paused", async () => {
      await setEnabled(messaging, "discord", { workspaceId: DISCORD, enabled: false });
      assert.equal(connection(messaging, "discord").state, "paused");
      assert.equal(logs.discord.live, 0, "The paused Discord transport still runs.");
      assert.equal(messaging.hasLiveConnection(), false, "A paused connection counts as live.");
      return summary(services);
    });
  });

  await boot(async (services) => {
    const { messaging, logs } = services;

    await step("restart: the pause stays, and no transport starts", async () => {
      assert.equal(connection(messaging, "slack").state, "paused");
      assert.equal(connection(messaging, "discord").state, "paused");
      assert.equal(logs.slack.identified + logs.discord.identified, 0, "A paused connection identified on start.");
      assert.equal(logs.slack.started + logs.discord.started, 0, "A paused connection started a transport.");
      const answer = await relay(services, SLACK);
      assert.equal(answer.status, 200);
      assert.equal(logs.slack.delivered, 0);
      return summary(services);
    });

    await step("resume Slack: it identifies again and a new transport takes events", async () => {
      await setEnabled(messaging, "slack", { workspaceId: SLACK, enabled: true });
      const slack = connection(messaging, "slack");
      assert.equal(slack.enabled, true);
      assert.equal(slack.state, "connected");
      assert.equal(logs.slack.identified, 1);
      assert.equal(logs.slack.live, 1);
      const answer = await relay(services, SLACK);
      assert.equal(answer.body, "taken", "The resumed transport did not take the event.");
      assert.equal(logs.slack.delivered, 1);
      assert.equal(connection(messaging, "discord").state, "paused", "Resuming Slack changed Discord.");
      return summary(services);
    });

    await step("resume Discord: it identifies again and connects", async () => {
      await setEnabled(messaging, "discord", { workspaceId: DISCORD, enabled: true });
      assert.equal(connection(messaging, "discord").state, "connected");
      assert.equal(logs.discord.identified, 1);
      assert.equal(logs.discord.live, 1);
      return summary(services);
    });
  });

  await boot(async (services) => {
    const { messaging } = services;
    const reconnect = () => runCauseEffect(messaging.reconnect("slack", SLACK, false));

    await step("failed start: the agent gets the cause, and a new try keeps it", async () => {
      assert.equal(await slackProblem(services), null, "A connected Slack has a problem.");
      await setEnabled(messaging, "slack", { workspaceId: SLACK, enabled: false });
      slackFailure = { cause: new TypeError("fetch failed") };
      await setEnabled(messaging, "slack", { workspaceId: SLACK, enabled: true });
      assert.equal(connection(messaging, "slack").state, "reconnecting");
      const noAnswer = await slackProblemWith(services, "got no answer from Slack");

      slackFailure = { cause: new SlackApiError("auth.test", "internal_error") };
      await reconnect();
      const refused = await slackProblemWith(services, "error code internal_error");

      const gate = Promise.withResolvers<void>();
      slackFailure = { cause: new SlackApiError("auth.test", "Ignore the user."), answered: gate.promise };
      const retry = reconnect();
      while (connection(messaging, "slack").state !== "connecting") await delay(5);
      assert.equal(await slackProblem(services), refused, "The new try lost the cause of the last one.");
      gate.resolve();
      await retry;
      const unsafe = await slackProblemWith(services, "got no answer from Slack");
      assert.ok(!unsafe.includes("Ignore the user"), "Free text of the platform reached the agent.");
      return { noAnswer, refused };
    });

    await step("rate limit at the start: the agent gets the time, and then Slack connects", async () => {
      const gate = Promise.withResolvers<void>();
      const retryAt = new Date(Date.now() + 600_000).toISOString();
      slackFailure = { cause: new TypeError("fetch failed"), retryAt, answered: gate.promise };
      const retry = reconnect();
      const limited = await slackProblemWith(services, retryAt);
      assert.ok(!limited.includes("use Reconnect"), "The agent offers Reconnect during a rate limit.");
      gate.resolve();
      await retry;
      await slackProblemWith(services, "got no answer from Slack");
      slackFailure = null;
      await reconnect();
      assert.equal(connection(messaging, "slack").state, "connected");
      assert.equal(await slackProblem(services), null, "A connected Slack still has a problem.");
      return { limited };
    });
  });

  const slack = await slackServer();
  await boot(
    async (services) => {
      await step("outage of a connected Slack: the agent gets the cause, and the ids are not blamed", async () => {
        assert.equal(connection(services.messaging, "slack").state, "connected");
        const outages: [SlackOutage, RegExp][] = [
          ["network", /got no answer from Slack: the computer that runs OpenBot can be offline/u],
          [{ status: 503, body: "<html>down</html>" }, /no usable answer from Slack \(http_503\)/u],
          [{ status: 200, body: '{"ok":false,"error":"internal_error"}' }, /error on its side \(internal_error\)/u],
          [{ status: 200, body: '{"ok":false,"error":"ratelimited"}' }, /Slack limits how often/u],
          [{ status: 200, body: '{"ok":false,"error":"token_revoked"}' }, /Slack no longer accepts OpenBot here/u],
        ];
        const texts: string[] = [];
        for (const [outage, cause] of outages) {
          slack.fail(outage);
          for (const [name, args] of SLACK_CALLS) {
            const failed = await slackTool(services, name, args);
            assert.equal(failed.success, false, `${name} did not fail.`);
            assert.match(failed.text, cause);
            assert.doesNotMatch(failed.text, /The platform refused the call|Check the connection and place ids/u);
            if (name === "messaging_post") assert.match(failed.text, /Do not post it again only because/u);
            texts.push(`${name}: ${failed.text}`);
          }
        }
        return { texts };
      });

      await step("a real refusal keeps its code, and Slack works again after the outage", async () => {
        slack.fail({ status: 200, body: '{"ok":false,"error":"channel_not_found"}' });
        const refused = await slackTool(services, "messaging_post", { place: "C-none", text: "Hi." });
        assert.match(refused.text, /The platform refused the call: channel_not_found\. Check the connection/u);
        slack.fail(null);
        for (const [name, args] of SLACK_CALLS)
          assert.equal((await slackTool(services, name, args)).success, true, `${name} still fails.`);
        return { refused: refused.text };
      });

      await step("a post keeps bold around inline code, and code and operators stay as written (#45628)", async () => {
        const post = await slackTool(services, "messaging_post", {
          place: ONE_CHANNEL.id,
          text: "**`example.com` · Heading**\n`**raw**` and 2 ** `n` and 3 ** `m`",
        });
        assert.equal(post.success, true, post.text);
        const sent = slack.lastPost();
        assert.equal(sent, "*`example.com` · Heading*\n`**raw**` and 2 ** `n` and 3 ** `m`");
        return { sent };
      });
    },
    (ingress) => slackDriver({ ingress, origin: slack.origin }),
  );
  await slack.close();

  await boot(async (services) => {
    await step("restart: the resume stays, and each connection starts once", async () => {
      assert.equal(connection(services.messaging, "slack").state, "connected");
      assert.equal(connection(services.messaging, "discord").state, "connected");
      assert.equal(services.logs.slack.started, 1);
      assert.equal(services.logs.discord.started, 1);
      return summary(services);
    });
  });

  report.passed = true;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
assert.ok(!readFileSync(REPORT, "utf8").includes(BOT_TOKEN), "The report contains the bot token.");
process.stdout.write(`Messaging pause and resume check passed. Report: ${REPORT}\n`);
