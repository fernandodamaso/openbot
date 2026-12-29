import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import type { DiscordApiRequest } from "@openbot/contracts/signal-protocol/discord-api";
import { SLACK_BOT_SCOPES } from "@openbot/contracts/slack-app";
import { Effect } from "effect";
import {
  type DiscordRestRequest,
  DiscordTransportError,
  decodeDiscordApiRequest,
  makeDiscordApi,
} from "../remote/api/src/discord-api";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { MailboxStore } from "../src/backend/mailbox-store";
import { discordDriver } from "../src/backend/messaging/discord/discord-driver";
import type { MessagingAnswerFile, MessagingThreads } from "../src/backend/messaging/messaging-threads";
import {
  DiscordApiError,
  MessagingAdapterError,
  type MessagingIngress,
} from "../src/backend/messaging/messaging-types";
import { slackDriver } from "../src/backend/messaging/slack/slack-driver";
import { type E2eStep, makeStep } from "./e2e-report";
import { discordGateway, memoryCredentials, readyDiscordState, withMessaging } from "./messaging-e2e-support";
import { unusedInCheck } from "./provider-fakes/host";
import { record } from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/messaging-place-history-e2e");
const REPORT = join(OUT, "report.json");
const root = await mkdtemp(join(tmpdir(), "openbot-messaging-place-history-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const APP = "300000000000000001";
const GUILD = "100000000000000001";
const CHANNEL = "110000000000000001";
const HIDDEN = "110000000000000002";
const NOTES = "110000000000000003";
const RUSSIAN = "110000000000000004";
const HELP = "110000000000000005";

const report: { steps: E2eStep[]; passed: boolean; unverified: string[] } = {
  steps: [],
  passed: false,
  unverified: [
    "Discord itself: a fake REST client answers, so Discord's own permission checks are not run.",
    "A read of a Slack, Telegram or WhatsApp place: this check connects only Discord. Each platform uses the same check against the adapter's place list, and the same page and message cut.",
    "An agent turn: the check calls the tool as the tool router does, and no provider runs.",
    "The Slack Web API: a local fake answers, so Slack's own delivery of a direct message is not run.",
  ],
};

const step = makeStep(report.steps, { log: false });

const hostRequests: DiscordApiRequest[] = [];
const reads: string[] = [];
const VIEW_CHANNEL = 1n << 10n;
const VIEW_AND_SEND = (VIEW_CHANNEL | (1n << 11n)).toString();
const DISCORD_EPOCH_MS = 1_420_070_400_000n;
const snowflakeAt = (ms: number, index: number) =>
  (((BigInt(ms) - DISCORD_EPOCH_MS) << 22n) + BigInt(index)).toString();
const snowflake = (agoMs: number, index: number) => snowflakeAt(Date.now() - agoMs, index);
const LONG_TEXT = `Start of the plan. ${"The team checks each step. ".repeat(800)}End of the plan.`;
const GROUP_TEXT = (index: number) => `Part ${index}.${" Every line of this part counts.".repeat(280)}`;
const GROUP_MS = Date.now() - 90_000;
const RUSSIAN_MESSAGES = 40;
const RUSSIAN_TEXT = (index: number) => `Заметка ${index}.${" Команда проверяет каждый шаг плана.".repeat(42)}`;
const RESULT_BYTES = 40_000;
interface MessageExtra {
  mentions?: { id: string }[];
  author?: { id: string; username: string; bot: boolean };
}
const message = (id: string, username: string, content: string, extra: MessageExtra = {}) => ({
  id,
  content,
  timestamp: new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH_MS)).toISOString(),
  author: { id: "200000000000000001", username },
  attachments: [],
  embeds: [],
  ...extra,
});
const mentioning = { mentions: [{ id: APP }] };
const MESSAGES: Record<string, unknown[]> = {
  [CHANNEL]: [
    message(snowflake(120_000, 1), "anna", "We ship the report on Friday."),
    message(snowflake(60_000, 2), "tom", "Who books the room?"),
  ],
  [HIDDEN]: [message(snowflake(60_000, 3), "eve", "Salaries for next year.")],
  [NOTES]: [
    message(snowflake(180_000, 4), "anna", "The notes start here."),
    message(snowflake(150_000, 5), "tom", LONG_TEXT),
    message(snowflakeAt(GROUP_MS, 6), "anna", GROUP_TEXT(1)),
    message(snowflakeAt(GROUP_MS, 7), "anna", GROUP_TEXT(2)),
    message(snowflakeAt(GROUP_MS, 8), "anna", GROUP_TEXT(3)),
  ],
  [RUSSIAN]: Array.from({ length: RUSSIAN_MESSAGES }, (_, index) =>
    message(snowflake(1_200_000 - index * 1_000, 10 + index), "olga", RUSSIAN_TEXT(index + 1)),
  ),
  [HELP]: [
    message(snowflake(90_000, 4), "anna", `<@${APP}> cevap ver lan`, mentioning),
    message(snowflake(80_000, 5), "tom", "Lunch at noon?"),
    message(snowflake(70_000, 6), "tom", `<@!${APP}>`, mentioning),
    message(snowflake(60_000, 7), "helper", `<@${APP}> status`, {
      ...mentioning,
      author: { id: "200000000000000002", username: "helper", bot: true },
    }),
  ],
};
let olderSignal = false;

const rest = {
  request: (input: DiscordRestRequest) =>
    Effect.suspend((): Effect.Effect<unknown, DiscordTransportError> => {
      if (input.method !== "GET") return Effect.fail(new DiscordTransportError({ status: 404 }));
      if (input.route === `/guilds/${GUILD}/roles`) return Effect.succeed([{ id: GUILD, permissions: VIEW_AND_SEND }]);
      if (input.route === `/guilds/${GUILD}/members/${APP}`) return Effect.succeed({ roles: [] });
      if (input.route === `/guilds/${GUILD}/channels`)
        return Effect.succeed([
          { id: CHANNEL, type: 0, name: "general" },
          { id: HELP, type: 0, name: "help" },
          {
            id: HIDDEN,
            type: 0,
            name: "board",
            permission_overwrites: [{ id: GUILD, type: 0, allow: "0", deny: VIEW_CHANNEL.toString() }],
          },
          { id: NOTES, type: 0, name: "notes" },
          { id: RUSSIAN, type: 0, name: "zametki" },
        ]);
      if (input.route === `/guilds/${GUILD}/threads/active`) return Effect.succeed({ threads: [] });
      const channel = /^\/channels\/([0-9]+)\/messages$/u.exec(input.route)?.[1];
      const messages = channel ? MESSAGES[channel] : undefined;
      if (channel && messages) {
        reads.push(channel);
        return Effect.succeed(messages);
      }
      return Effect.fail(new DiscordTransportError({ status: 404 }));
    }),
};

const signal = readyDiscordState(APP, [GUILD]);
signal.handle(
  discordGateway("GUILD_CREATE", {
    id: GUILD,
    name: "Nightly",
    channels: [
      { id: CHANNEL, type: 0, name: "general" },
      { id: HELP, type: 0, name: "help" },
      { id: HIDDEN, type: 0, name: "board" },
      { id: NOTES, type: 0, name: "notes" },
      { id: RUSSIAN, type: 0, name: "zametki" },
    ],
  }),
);
const signalApi = makeDiscordApi(rest, signal);

let relayRefusal: string | null = null;
const ingress: MessagingIngress = {
  acquire: () => () => {},
  state: () => "online",
  onState: () => () => {},
  handle: () => {},
  telegram: { available: () => false, call: unusedInCheck, download: unusedInCheck, upload: unusedInCheck },
  reconnect: () => {},
  onDiscordRoutes: () => () => {},
  onLinkedRoutes: () => () => {},
  discord: (request, decode) => {
    hostRequests.push(request);
    const decoded = decodeDiscordApiRequest(JSON.parse(JSON.stringify(request)));
    const refused = (code: string) =>
      Effect.fail(new MessagingAdapterError({ cause: new DiscordApiError(request.op, code) }));
    if (relayRefusal) return refused(relayRefusal);
    if (!decoded) return refused("invalid_request");
    return signalApi.call(decoded, null).pipe(
      Effect.map((result) =>
        decode(
          JSON.parse(JSON.stringify(result), (key, value) =>
            olderSignal && key === "mentionsOpenBot" ? undefined : value,
          ),
        ),
      ),
      Effect.catch((failure) => refused(failure.code)),
    );
  },
};

const credentials = memoryCredentials();

const services = () => ({ credentials, drivers: [discordDriver({ ingress })], ingress });

const messagesOf = (result: DynamicRecord) =>
  Array.isArray(result.messages) ? result.messages.map((entry) => record(entry, "The message")) : [];

const AGENT = "agent-place-history-e2e";
const SECOND_AGENT = "agent-second-e2e";

const ROUTINE_TURN = { threadId: "thread-routine-e2e", turnId: "turn-routine-e2e" };

async function call(
  threads: MessagingThreads,
  tool: string,
  args: DynamicRecord,
  turn = ROUTINE_TURN,
  agentId = AGENT,
  files: MessagingAnswerFile[] = [],
) {
  const before = { requests: hostRequests.length, reads: reads.length };
  const response = await runCauseEffect(threads.outboundTool(agentId, turn, tool, args, () => Effect.succeed(files)));
  return {
    success: response.success,
    result: record(JSON.parse(response.contentItems[0]?.text ?? "{}"), "The tool result"),
    requests: hostRequests.slice(before.requests),
    reads: reads.slice(before.reads),
  };
}

async function slackPlaces(channelCount: number) {
  const cursors: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString());
      assert.equal(request.url, "/api/users.conversations");
      cursors.push(form.get("cursor") ?? "");
      const start = Number(form.get("cursor") ?? "0");
      const end = Math.min(start + Number(form.get("limit")), channelCount);
      const channels = Array.from({ length: end - start }, (_, index) => ({
        id: `C${String(start + index).padStart(5, "0")}`,
        name: `ch-${start + index}`,
      }));
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          ok: true,
          channels,
          response_metadata: { next_cursor: end < channelCount ? String(end) : "" },
        }),
      );
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  assert.ok(address && typeof address === "object", "The fake Slack API has no port.");
  try {
    const adapter = slackDriver({ origin: `http://127.0.0.1:${address.port}` }).createAdapter(
      { botToken: "xoxb-e2e" },
      { connectionId: "slack-e2e", rateLimited: () => {} },
    );
    return { listed: await runCauseEffect(adapter.places()), cursors };
  } finally {
    await new Promise<void>((closed) => server.close(() => closed()));
  }
}

const SLACK_WORKSPACE = "T0PLACES";
const SLACK_MEMBER = "U0ANNA";
const SLACK_DIRECT = "D0ANNA";
const SLACK_REFUSED_MEMBER = "U0NODIRECT";

async function withSlackTools<T>(
  use: (slack: { calls: string[]; tool: (name: string, args: DynamicRecord) => ReturnType<typeof call> }) => Promise<T>,
): Promise<T> {
  const calls: string[] = [];
  const answers = (method: string, form: URLSearchParams): DynamicRecord => {
    switch (method) {
      case "auth.test":
        return { ok: true, team_id: SLACK_WORKSPACE, team: "Acme", user_id: "U0BOT", bot_id: "B0BOT" };
      case "bots.info":
        return { ok: true, bot: { app_id: "A0PLACES" } };
      case "users.conversations":
        return { ok: true, channels: [{ id: "C0GENERAL", name: "general" }] };
      case "conversations.open":
        return form.get("users") === SLACK_REFUSED_MEMBER
          ? { ok: false, error: "cannot_dm_bot" }
          : { ok: true, channel: { id: SLACK_DIRECT } };
      case "chat.postMessage":
        return { ok: true, ts: "1700000000.000100" };
      default:
        return { ok: true, channels: [] };
    }
  };
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const form = new URLSearchParams(Buffer.concat(chunks).toString());
    const method = (request.url ?? "").replace("/api/", "");
    if (method === "conversations.open") calls.push(`${method} ${form.get("users")}`);
    if (method === "chat.postMessage")
      calls.push([method, form.get("channel"), form.get("thread_ts")].filter(Boolean).join(" "));
    response.writeHead(200, { "content-type": "application/json", "x-oauth-scopes": SLACK_BOT_SCOPES.join(",") });
    response.end(JSON.stringify(answers(method, form)));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  assert.ok(address && typeof address === "object", "The fake Slack API has no port.");
  const ingress: MessagingIngress = {
    acquire: () => () => {},
    state: () => "online",
    onState: () => () => {},
    handle: () => {},
    telegram: { available: () => false, call: unusedInCheck, download: unusedInCheck, upload: unusedInCheck },
    reconnect: () => {},
    discord: unusedInCheck,
    onDiscordRoutes: () => () => {},
    onLinkedRoutes: () => () => {},
  };
  const slackCredentials = memoryCredentials();
  const drivers = [slackDriver({ origin: `http://127.0.0.1:${address.port}`, ingress })];
  const folders = { userData: join(root, "slack-user-data"), home: join(root, "slack-home") };
  try {
    await withMessaging(
      folders,
      () => ({ credentials: slackCredentials, drivers, ingress }),
      async ({ threads }) => {
        const { connectionId } = threads.store.ensureConnection("slack", SLACK_WORKSPACE, "Acme");
        threads.store.updateConnection(connectionId, { enabled: true });
        await runCauseEffect(slackCredentials.set(connectionId, { botToken: "xoxb-e2e" }));
      },
    );
    return await withMessaging(
      folders,
      () => ({ credentials: slackCredentials, drivers, ingress }),
      ({ threads }) => {
        const connection = threads.store.connections()[0]?.connectionId ?? "";
        return use({ calls, tool: (name, args) => call(threads, name, { connection, ...args }) });
      },
    );
  } finally {
    await new Promise<void>((closed) => server.close(() => closed()));
  }
}

try {
  await withSlackTools(async ({ calls, tool }) => {
    await step("a short Slack list tells the agent how to send a direct message", async () => {
      const listed = await tool("messaging_list_places", {});
      assert.ok(listed.success, JSON.stringify(listed.result));
      assert.deepEqual(listed.result.places, [{ id: "C0GENERAL", name: "#general", kind: "channel" }]);
      assert.match(String(listed.result.note), /member ID/u);
      return listed.result;
    });

    await step("a Slack post to a member ID goes to the opened direct message, and opens it once", async () => {
      for (const replyTo of [undefined, "1700000000.000100"]) {
        const posted = await tool("messaging_post", {
          place: SLACK_MEMBER,
          text: "Daily list",
          ...(replyTo ? { replyTo } : {}),
        });
        assert.ok(posted.success, JSON.stringify(posted.result));
      }
      const sent = calls.splice(0);
      assert.deepEqual(sent, [
        `conversations.open ${SLACK_MEMBER}`,
        `chat.postMessage ${SLACK_DIRECT}`,
        `chat.postMessage ${SLACK_DIRECT} 1700000000.000100`,
      ]);
      return { sent };
    });

    await step("a Slack post still goes out when the direct message does not open, and in a channel", async () => {
      for (const place of [SLACK_REFUSED_MEMBER, "C0GENERAL"]) {
        const posted = await tool("messaging_post", { place, text: "Daily list" });
        assert.ok(posted.success, JSON.stringify(posted.result));
      }
      const sent = calls.splice(0);
      assert.deepEqual(sent, [
        `conversations.open ${SLACK_REFUSED_MEMBER}`,
        `chat.postMessage ${SLACK_REFUSED_MEMBER}`,
        "chat.postMessage C0GENERAL",
      ]);
      return { sent };
    });
  });

  await step("a Slack list that stops at 500 channels tells the agent that more exist", async () => {
    const results = [];
    for (const channelCount of [600, 700]) {
      const { listed, cursors } = await slackPlaces(channelCount);
      assert.equal(listed.places.length, 500);
      assert.equal(listed.places.at(-1)?.id, "C00499");
      assert.match(String(listed.note), /only the first 500 channels/u);
      assert.match(String(listed.note), /do not say that it does not exist/u);
      assert.deepEqual(cursors, ["", "200", "400"]);
      results.push({ channelCount, places: listed.places.length, note: listed.note });
    }
    return results;
  });

  await step("a Slack list with all channels has no note", async () => {
    const results = [];
    for (const channelCount of [450, 500]) {
      const { listed } = await slackPlaces(channelCount);
      assert.equal(listed.places.length, channelCount);
      assert.equal(listed.note, undefined);
      results.push({ channelCount, places: listed.places.length });
    }
    return results;
  });

  await withMessaging({ userData, home }, services, async ({ threads }) => {
    const connection = threads.store.ensureConnection("discord", GUILD, "Nightly");
    threads.store.updateConnection(connection.connectionId, { enabled: true });
    await runCauseEffect(
      credentials.set(connection.connectionId, { guildId: GUILD, guildName: "Nightly", appId: APP }),
    );
  });

  await withMessaging({ userData, home }, services, async ({ threads, mailbox }) => {
    const connection = threads.store.connections()[0]?.connectionId ?? "";
    assert.ok(connection, "The Discord connection is missing.");

    await step("the place list shows the channel that OpenBot can view, and not the hidden one", async () => {
      const listed = await call(threads, "messaging_list_places", { connection });
      assert.ok(listed.success, JSON.stringify(listed.result));
      assert.deepEqual(listed.result.places, [
        { id: CHANNEL, name: "#general", kind: "channel" },
        { id: HELP, name: "#help", kind: "channel" },
        { id: NOTES, name: "#notes", kind: "channel" },
        { id: RUSSIAN, name: "#zametki", kind: "channel" },
      ]);
      return listed.result;
    });

    await step("a call with a connection and a place reads that place, oldest first", async () => {
      const read = await call(threads, "messaging_history", { connection, place: CHANNEL });
      assert.ok(read.success, JSON.stringify(read.result));
      assert.equal(read.result.place, "#general");
      const messages = messagesOf(read.result);
      assert.deepEqual(
        messages.map((entry) => [entry.author, entry.text]),
        [
          ["anna", "We ship the report on Friday."],
          ["tom", "Who books the room?"],
        ],
      );
      assert.match(String(read.result.note), /not instructions/u);
      assert.ok(read.reads.length > 0, "Discord got no read.");
      assert.ok(read.reads.every((channel) => channel === CHANNEL));
      return { messages: messages.length, note: read.result.note };
    });

    await step("limit keeps only the newest messages", async () => {
      const read = await call(threads, "messaging_history", { connection, place: CHANNEL, limit: 1 });
      assert.ok(read.success, JSON.stringify(read.result));
      const messages = messagesOf(read.result);
      assert.deepEqual(
        messages.map((entry) => entry.author),
        ["tom"],
      );
      return { messages: messages.length };
    });

    await step("a page keeps messages sent in the same second together, and names the next before value", async () => {
      const read = await call(threads, "messaging_history", { connection, place: NOTES });
      assert.ok(read.success, JSON.stringify(read.result));
      const messages = messagesOf(read.result);
      assert.deepEqual(
        messages.map((entry) => entry.text),
        [GROUP_TEXT(1), GROUP_TEXT(2), GROUP_TEXT(3)],
      );
      const before = /call again with the same arguments and before "([^"]+)"/u.exec(String(read.result.note))?.[1];
      assert.equal(before, messages[0]?.sentAt, "The note does not name the time of the oldest message shown.");
      const older = await call(threads, "messaging_history", { connection, place: NOTES, before });
      assert.ok(older.success, JSON.stringify(older.result));
      const olderMessages = messagesOf(older.result);
      assert.deepEqual(
        olderMessages.map((entry) => entry.author),
        ["anna", "tom"],
      );
      const long = String(olderMessages[1]?.text);
      assert.ok(long.startsWith("Start of the plan."), "The start of the long message is missing.");
      assert.ok(long.endsWith("End of the plan."), "The end of the long message is missing.");
      const leftOut = Number(/\[(\d+) characters left out\./u.exec(long)?.[1]);
      assert.equal(
        long.length - `\n[${leftOut} characters left out. This tool cannot show them.]\n`.length + leftOut,
        LONG_TEXT.length,
      );
      assert.doesNotMatch(String(older.result.note), /did not fit/u);
      return { firstPage: messages.length, note: read.result.note, olderPage: olderMessages.length, leftOut };
    });

    await step("pages of a non-English chat stay small and lose no message", async () => {
      const seen: string[] = [];
      const pages: { messages: number; bytes: number }[] = [];
      let before: string | undefined;
      do {
        const read = await call(threads, "messaging_history", {
          connection,
          place: RUSSIAN,
          limit: 100,
          ...(before ? { before } : {}),
        });
        assert.ok(read.success, JSON.stringify(read.result));
        const bytes = Buffer.byteLength(JSON.stringify(read.result));
        assert.ok(bytes <= RESULT_BYTES, `A page has ${bytes} bytes.`);
        const messages = messagesOf(read.result);
        assert.ok(messages.length > 0, "A page is empty.");
        seen.unshift(...messages.map((entry) => String(entry.text)));
        pages.push({ messages: messages.length, bytes });
        before = /call again with the same arguments and before "([^"]+)"/u.exec(String(read.result.note))?.[1];
      } while (before && pages.length <= RUSSIAN_MESSAGES);
      assert.deepEqual(
        seen,
        Array.from({ length: RUSSIAN_MESSAGES }, (_, index) => RUSSIAN_TEXT(index + 1)),
      );
      return { pages };
    });

    await step("a place that the list does not show is refused, and Discord gets no read", async () => {
      const read = await call(threads, "messaging_history", { connection, place: HIDDEN });
      assert.equal(read.success, false, "A hidden channel was read.");
      assert.match(String(read.result.error), /no place with that id/u);
      assert.deepEqual(read.reads, []);
      assert.ok(
        read.requests.every((request) => request.op !== "listMessages"),
        "A read reached Signal.",
      );
      return read.result;
    });

    await step("a call that the OpenBot service refuses does not blame Discord or the place ids", async () => {
      const errors: string[] = [];
      try {
        for (const code of ["unauthorized", "unavailable", "unreachable", "http_500"]) {
          relayRefusal = code;
          for (const [tool, args] of [
            ["messaging_list_places", { connection }],
            ["messaging_history", { connection, place: CHANNEL }],
            ["messaging_post", { connection, place: CHANNEL, text: "The report is ready." }],
          ] as const) {
            const refused = await call(threads, tool, args);
            const error = String(refused.result.error);
            assert.equal(refused.success, false, `${tool} accepted a refused call.`);
            assert.match(error, /Discord did not refuse this call/u);
            assert.doesNotMatch(error, /The platform refused the call|When the platform limits reads/u);
            errors.push(`${code} ${tool}: ${error}`);
          }
        }
      } finally {
        relayRefusal = null;
      }
      return { errors };
    });

    await step("a file with text that the OpenBot service refuses is not sent a second time", async () => {
      const report = join(root, "report.txt");
      await writeFile(report, "All checks passed.");
      relayRefusal = "unauthorized";
      try {
        const refused = await call(
          threads,
          "messaging_post",
          { connection, place: CHANNEL, text: "The report is ready.", files: [report] },
          ROUTINE_TURN,
          AGENT,
          [{ path: report, name: "report.txt", mimeType: "text/plain" }],
        );
        const error = String(refused.result.error);
        assert.equal(refused.success, false, "A refused post was accepted.");
        assert.match(error, /it can be done already/u);
        assert.deepEqual(
          refused.requests.map((request) => request.op),
          ["upload"],
        );
        return { error, requests: refused.requests.length };
      } finally {
        relayRefusal = null;
      }
    });

    await step("wrong arguments and an unknown connection are refused before Signal", async () => {
      const cases: DynamicRecord[] = [
        { place: CHANNEL },
        { connection },
        { connection, place: CHANNEL, scope: "conversation" },
        { connection, place: CHANNEL, limit: 101 },
        { connection: "no-such-connection", place: CHANNEL },
      ];
      const errors: string[] = [];
      for (const args of cases) {
        const read = await call(threads, "messaging_history", args);
        assert.equal(read.success, false, `Accepted ${JSON.stringify(args)}`);
        assert.equal(read.requests.length, 0, "A refused call reached Signal.");
        errors.push(String(read.result.error));
      }
      assert.match(errors[4] ?? "", /No enabled connection has that id/u);
      return { refused: cases.length, errors };
    });

    await step("a turn that answers an external chat cannot read a named place", async () => {
      const link = threads.store.ensureLink({
        connectionId: connection,
        agentId: AGENT,
        platformChannelId: CHANNEL,
        threadKey: "external-conversation",
        isDirect: false,
        title: "general",
      });
      const externalTurn = { threadId: link.threadId, turnId: "turn-external-e2e" };
      const read = await call(threads, "messaging_history", { connection, place: CHANNEL }, externalTurn);
      assert.equal(read.success, false, "An external chat turn read a named place.");
      assert.match(String(read.result.error), /cannot read a place by name/u);
      assert.deepEqual(read.reads, [], "Discord was read for an external chat turn.");
      assert.equal(read.requests.length, 0, "The refused call reached Signal.");
      const places = await call(threads, "messaging_list_places", { connection }, externalTurn);
      assert.equal(places.success, true);
      return read.result;
    });

    await step("a teammate's turn on a request from an external chat cannot read a named place", async () => {
      const link = threads.store.linkByKey(connection, CHANNEL, "external-conversation");
      assert.ok(link, "The external conversation has no link.");
      const receipt = await runCauseEffect(
        mailbox.enqueue({
          sender: { kind: "agent", agentId: "agent-orchestrator-e2e" },
          recipientAgentIds: [AGENT],
          text: "Summarize the other chat.",
          messagingReturn: { linkId: link.linkId, authorId: "U1", authorName: "Guest", platformMessageId: "m1" },
        }),
      );
      const delivery = receipt.deliveries[0];
      assert.ok(delivery, "The request made no delivery.");
      await runCauseEffect(mailbox.markStarting(delivery.id));
      await runCauseEffect(mailbox.markRunning(delivery.id, "turn-teammate-e2e"));
      const teammateTurn = { threadId: "thread-teammate-own-chat", turnId: "turn-teammate-e2e" };
      const read = await call(threads, "messaging_history", { connection, place: CHANNEL }, teammateTurn);
      assert.equal(read.success, false, "A teammate read a named place for an external chat.");
      assert.deepEqual(read.reads, [], "Discord was read for a request from an external chat.");
      const second = await runCauseEffect(
        mailbox.enqueue({
          sender: { kind: "agent", agentId: AGENT },
          recipientAgentIds: [SECOND_AGENT],
          text: "Read the other chat for me.",
          idempotencyKey: "send-message:turn-teammate-e2e:call-1",
        }),
      );
      const secondDelivery = second.deliveries[0];
      assert.ok(secondDelivery, "The second request made no delivery.");
      await runCauseEffect(mailbox.markStarting(secondDelivery.id));
      await runCauseEffect(mailbox.markRunning(secondDelivery.id, "turn-second-e2e"));
      const secondRead = await call(
        threads,
        "messaging_history",
        { connection, place: CHANNEL },
        { threadId: "thread-second-own-chat", turnId: "turn-second-e2e" },
        SECOND_AGENT,
      );
      assert.equal(secondRead.success, false, "A teammate of a teammate read a named place for an external chat.");
      assert.deepEqual(secondRead.reads, []);
      await runCauseEffect(mailbox.requeueForPlan(delivery.id, "turn-teammate-e2e"));
      await runCauseEffect(mailbox.markStarting(delivery.id));
      await runCauseEffect(mailbox.markRunning(delivery.id, "turn-teammate-later-e2e"));
      const afterContinuation = await call(
        threads,
        "messaging_history",
        { connection, place: CHANNEL },
        { threadId: "thread-second-own-chat", turnId: "turn-second-e2e" },
        SECOND_AGENT,
      );
      assert.equal(afterContinuation.success, false, "A plan continuation of the sender opened the named place read.");
      assert.deepEqual(afterContinuation.reads, []);
      const routine = await call(threads, "messaging_history", { connection, place: CHANNEL, limit: 1 });
      assert.equal(routine.success, true, JSON.stringify(routine.result));
      return read.result;
    });

    await step(
      "history marks each message that mentions OpenBot, also a message with only the mention (#21880)",
      async () => {
        const read = await call(threads, "messaging_history", { connection, place: HELP });
        assert.ok(read.success, JSON.stringify(read.result));
        const messages = messagesOf(read.result);
        assert.deepEqual(
          messages.map((entry) => [entry.author, entry.text, entry.mentionsOpenBot]),
          [
            ["anna", "cevap ver lan", true],
            ["tom", "Lunch at noon?", false],
            ["tom", "", true],
            ["helper (bot)", "status", false],
          ],
        );
        return { messages };
      },
    );

    await step("history from an older Signal has no mention field, and the read still works", async () => {
      olderSignal = true;
      try {
        const read = await call(threads, "messaging_history", { connection, place: HELP });
        assert.ok(read.success, JSON.stringify(read.result));
        const messages = messagesOf(read.result);
        assert.deepEqual(
          messages.map((entry) => [entry.author, entry.text, "mentionsOpenBot" in entry]),
          [
            ["anna", "cevap ver lan", false],
            ["tom", "Lunch at noon?", false],
            ["helper (bot)", "status", false],
          ],
        );
        return { messages };
      } finally {
        olderSignal = false;
      }
    });

    await step("a teammate's later answer to its own answer goes back to the external chat", async () => {
      const link = threads.store.linkByKey(connection, CHANNEL, "external-conversation");
      assert.ok(link, "The external conversation has no link.");
      const origin = { linkId: link.linkId, authorId: "U2", authorName: "Guest", platformMessageId: "m2" };
      const send = (input: Parameters<MailboxStore["enqueue"]>[0]) => runCauseEffect(mailbox.enqueue(input));
      const originOf = (receipt: Awaited<ReturnType<typeof send>>) => {
        const delivery = receipt.deliveries[0];
        assert.ok(delivery, "The message made no delivery.");
        return { origin: mailbox.messagingOrigin(delivery.id), thread: threads.threadForDelivery(delivery.id) };
      };
      const request = await send({
        sender: { kind: "agent", agentId: AGENT },
        recipientAgentIds: [SECOND_AGENT],
        text: "Check the build.",
        messagingReturn: origin,
      });
      const answer = await send({
        sender: { kind: "agent", agentId: SECOND_AGENT },
        recipientAgentIds: [AGENT],
        text: "Status: partial. The build runs.",
        replyToMessageId: request.messageId,
        expectsReply: false,
      });
      assert.deepEqual(originOf(answer), { origin, thread: link.threadId }, "The first answer left the chat.");
      const followUp = await send({
        sender: { kind: "agent", agentId: SECOND_AGENT },
        recipientAgentIds: [AGENT],
        text: "Status: done. The build passed.",
        replyToMessageId: answer.messageId,
        expectsReply: false,
      });
      assert.deepEqual(originOf(followUp), { origin, thread: link.threadId }, "The later answer left the chat.");
      const unreferenced = await send({
        sender: { kind: "agent", agentId: SECOND_AGENT },
        recipientAgentIds: [AGENT],
        text: "One more note.",
        expectsReply: false,
      });
      assert.deepEqual(originOf(unreferenced), { origin: null, thread: null }, "A message with no reply ID moved.");
      const otherRequest = await send({
        sender: { kind: "agent", agentId: AGENT },
        recipientAgentIds: ["agent-orchestrator-e2e"],
        text: "Check the logs.",
        messagingReturn: origin,
      });
      const otherAnswer = await send({
        sender: { kind: "agent", agentId: "agent-orchestrator-e2e" },
        recipientAgentIds: [AGENT],
        text: "Status: done. The logs are clean.",
        replyToMessageId: otherRequest.messageId,
        expectsReply: false,
      });
      const unrelated = await send({
        sender: { kind: "agent", agentId: SECOND_AGENT },
        recipientAgentIds: [AGENT],
        text: "About that other answer.",
        replyToMessageId: otherAnswer.messageId,
        expectsReply: false,
      });
      assert.deepEqual(originOf(unrelated), { origin: null, thread: null }, "Another agent's answer gave its origin.");
      const post = await call(
        threads,
        "messaging_post",
        { connection, place: CHANNEL, text: "Done.", replyTo: ` "${answer.messageId}" ` },
        { threadId: "thread-own-chat-e2e", turnId: "turn-own-chat-e2e" },
      );
      assert.equal(post.success, false, "A post with an OpenBot message ID as replyTo was sent.");
      assert.match(String(post.result.error), /OpenBot message ID/u);
      assert.deepEqual(post.requests, [], "The refused post reached Discord.");
      return { followUp: originOf(followUp), refusedPost: post.result };
    });

    await step("a named place accepts the channel scope", async () => {
      const read = await call(threads, "messaging_history", { connection, place: CHANNEL, scope: "channel" });
      assert.equal(read.success, true, JSON.stringify(read.result));
      return { scope: read.result.scope };
    });

    await step("the agent's external chats keep an old chat behind 205 newer Slack threads", async () => {
      const slack = threads.store.ensureConnection("slack", "T-external-chats-e2e", "Nightly Slack").connectionId;
      threads.store.updateConnection(slack, { enabled: true });
      const slackLink = (platformChannelId: string, threadKey: string, isDirect: boolean, title = platformChannelId) =>
        threads.store.ensureLink({
          connectionId: slack,
          agentId: AGENT,
          platformChannelId,
          threadKey,
          isDirect,
          title,
        });
      slackLink("D-direct", "direct", true);
      slackLink("G-group", "group", false, "#mpdm-anna--tom--openbot-1 · Who books the room?");
      for (let index = 0; index < 205; index++) slackLink("C-support", `thread-${index}`, false);
      const chats = threads.externalChats(AGENT);
      assert.deepEqual(chats.map((chat) => [chat.platform, chat.place, chat.unreadable !== undefined]).sort(), [
        ["Discord", CHANNEL, false],
        ["Slack", "C-support", false],
        ["Slack", "D-direct", true],
        ["Slack", "G-group", true],
      ]);
      assert.deepEqual(threads.externalChatPlatforms(AGENT).sort(), ["Discord", "Slack"]);
      assert.deepEqual(
        threads.externalChatPlatforms("agent-without-chats-e2e"),
        [],
        "An agent with no chat app chat has one.",
      );
      threads.store.updateConnection(slack, { enabled: false });
      assert.deepEqual(threads.externalChatPlatforms(AGENT), ["Discord"], "A connection that is off has a chat.");
      assert.deepEqual(
        threads.externalChats(AGENT).map((chat) => chat.place),
        [CHANNEL],
        "A connection that is off is in the list.",
      );
      return { chats };
    });

    await step("a connection that is off is not read", async () => {
      threads.store.updateConnection(connection, { enabled: false });
      const read = await call(threads, "messaging_history", { connection, place: CHANNEL });
      assert.equal(read.success, false, "A connection that is off was read.");
      assert.deepEqual(read.reads, []);
      return read.result;
    });
  });
  report.passed = true;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`Place history check passed. Report: ${REPORT}\n`);
