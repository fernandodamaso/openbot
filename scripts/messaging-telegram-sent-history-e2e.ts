import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { messagingStatusChanges } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import type {
  TelegramCallMethod,
  TelegramCallParams,
  TelegramCallResult,
} from "@openbot/contracts/signal-protocol/telegram-route";
import { sourceTranslateFor } from "@openbot/i18n/source-languages";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { MessagingService } from "../src/backend/messaging/messaging-service";
import type { MessagingThreads } from "../src/backend/messaging/messaging-threads";
import { MESSAGING_TOOL_DEFINITIONS } from "../src/backend/messaging/messaging-tools";
import {
  MessagingAdapterError,
  type MessagingIngress,
  TelegramCallError,
} from "../src/backend/messaging/messaging-types";
import { SavedMessagingFiles, savedFileName } from "../src/backend/messaging/saved-files";
import { telegramDriver } from "../src/backend/messaging/telegram/telegram-driver";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { type E2eStep, makeStep } from "./e2e-report";
import { memoryCredentials, withMessaging } from "./messaging-e2e-support";
import { unusedInCheck } from "./provider-fakes/host";
import { record } from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/messaging-place-history-e2e");
const REPORT = join(OUT, "telegram-sent-history.json");
const root = await mkdtemp(join(tmpdir(), "openbot-telegram-sent-history-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const BOT = "7000000001";
const BOT_USERNAME = "openbot_e2e_bot";
const CHAT = "-1001234567890";
const AGENT = "agent-telegram-sent-history-e2e";
const ROUTINE_TURN = { threadId: "thread-routine-e2e", turnId: "turn-routine-e2e" };

const report: { steps: E2eStep[]; passed: boolean; unverified: string[] } = {
  steps: [],
  passed: false,
  unverified: [
    "Telegram itself: a fake relay answers the Bot API calls, so no real chat receives the posts.",
    "An agent turn: the check calls the tools as the tool router does, and no provider runs.",
  ],
};

const step = makeStep(report.steps, { log: false });

const sent: string[] = [];
let nextMessageId = 900;
let refuseNextPost = false;
const UPGRADED_CHAT = "-4567890";
const NEW_CHAT_WITH_ID = "-1009876543210";
const OLDER_RELAY_CHAT = "-4567891";
const UPGRADED_FILE_CHAT = "-4567892";
const NO_TOPIC = 77;
const upgraded = new Map<string, string | null>([
  [UPGRADED_CHAT, NEW_CHAT_WITH_ID],
  [OLDER_RELAY_CHAT, null],
  [UPGRADED_FILE_CHAT, null],
]);
const MOVED_CHAT = "-1001000000001";
const KICKED_CHAT = "-1001000000002";
const forbidden = new Map([
  [MOVED_CHAT, "forbidden"],
  [KICKED_CHAT, "Forbidden: bot was kicked from the supergroup chat"],
]);
const unlinked: string[] = [];
const FILES_CHAT = "-1003000000003";
const FILES_ROOT = join(userData, "telegram", "files");
const telegramFiles = new SavedMessagingFiles(FILES_ROOT);
const downloads: string[] = [];
let downloadFailure: Error | null = null;
const placements: DynamicRecord[] = [];
const TOPICS_CHAT = "-1003000000004";
const received: number[] = [];

const refused = (description: string, migratedTo: string | null = null) =>
  Effect.fail(new MessagingAdapterError({ cause: new TelegramCallError(400, description, null, migratedTo) }));

const upgradedChat = (chatId: string) =>
  refused("Bad Request: group chat was upgraded to a supergroup chat", upgraded.get(chatId) ?? null);

const ingress: MessagingIngress = {
  acquire: () => () => {},
  state: () => "online",
  onState: () => () => {},
  handle: () => {},
  reconnect: () => {},
  discord: unusedInCheck,
  onDiscordRoutes: () => () => {},
  onLinkedRoutes: () => () => {},
  telegram: {
    available: () => true,
    call<M extends TelegramCallMethod>(
      botId: string,
      method: M,
      params: TelegramCallParams[M],
    ): Effect.Effect<TelegramCallResult, MessagingAdapterError> {
      assert.equal(botId, BOT);
      if ("file_id" in params) return Effect.succeed({ fileToken: params.file_id, fileSize: 8 });
      const refusal = "chat_id" in params ? forbidden.get(String(params.chat_id)) : undefined;
      if (refusal) return Effect.fail(new MessagingAdapterError({ cause: new TelegramCallError(403, refusal, null) }));
      if ("file_name" in params) return Effect.succeed({ uploadToken: String(params.chat_id) });
      if ("reaction" in params && params.reaction.some(({ emoji }) => emoji === "👀")) received.push(params.message_id);
      if (method !== "sendMessage" || !("text" in params)) return Effect.succeed({});
      if ("chat_id" in params && upgraded.has(String(params.chat_id))) return upgradedChat(String(params.chat_id));
      const topic = "message_thread_id" in params ? params.message_thread_id : undefined;
      if (topic === 1 || topic === NO_TOPIC) return refused("Bad Request: message thread not found");
      placements.push({
        topic: topic ?? null,
        reply: "reply_parameters" in params ? (params.reply_parameters?.message_id ?? null) : null,
      });
      if (refuseNextPost) {
        refuseNextPost = false;
        return refused("Bad Request: chat not found");
      }
      sent.push("text" in params ? (params.text ?? "") : "");
      nextMessageId += 1;
      return Effect.succeed({ messageId: nextMessageId });
    },
    download: (fileToken, destination) =>
      Effect.suspend(() => {
        downloads.push(fileToken);
        if (downloadFailure) return Effect.fail(new MessagingAdapterError({ cause: downloadFailure }));
        writeFileSync(destination, `content of ${fileToken}`, { mode: 0o600 });
        return Effect.void;
      }),
    upload: (uploadToken) => {
      if (upgraded.has(uploadToken)) return upgradedChat(uploadToken);
      nextMessageId += 1;
      return Effect.succeed(nextMessageId);
    },
  },
};

const credentials = memoryCredentials();

async function boot<T>(use: (threads: MessagingThreads, messaging: MessagingService) => Promise<T>): Promise<T> {
  return withMessaging(
    { userData, home },
    (threads) => ({
      locale: () => "pt",
      statusPath: join(userData, "messaging-status.json"),
      credentials,
      drivers: [telegramDriver({ ingress, history: threads.history, files: telegramFiles })],
      telegramFiles,
      ingress,
      telegramApp: {
        createLink: unusedInCheck,
        unlink: (chatId) => Effect.sync(() => void unlinked.push(chatId)),
        openExternal: async () => {},
      },
    }),
    ({ threads, messaging }) => use(threads, messaging),
  );
}

async function call(threads: MessagingThreads, tool: string, args: DynamicRecord) {
  const response = await runCauseEffect(
    threads.outboundTool(AGENT, ROUTINE_TURN, tool, args, (paths) =>
      Effect.succeed(paths.map((path) => ({ name: basename(path), path, mimeType: "text/plain" }))),
    ),
  );
  return {
    success: response.success,
    result: record(JSON.parse(response.contentItems[0]?.text ?? "{}"), "The tool result"),
  };
}

function messagesOf(result: DynamicRecord): DynamicRecord[] {
  const messages = result.messages;
  assert.ok(Array.isArray(messages), `The history has no message list: ${JSON.stringify(result)}`);
  return messages.map((message) => record(message, "The message"));
}

async function linkGroup(threads: MessagingThreads, chatId: string): Promise<string> {
  const { connectionId } = threads.store.ensureConnection("telegram", chatId, "Upgraded group");
  threads.store.updateConnection(connectionId, { enabled: true });
  await runCauseEffect(
    credentials.set(connectionId, { botId: BOT, chatId, botUsername: BOT_USERNAME, chatTitle: "Upgraded group" }),
  );
  return connectionId;
}

async function stopped(messaging: MessagingService, chatId: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  const state = () =>
    messaging.overview("telegram").connections.find((connection) => connection.workspaceId === chatId)?.state;
  while (state() !== "removed") {
    assert.ok(Date.now() < deadline, `The old chat ${chatId} still shows ${state()}.`);
    await new Promise((wake) => setImmediate(wake));
  }
}

const connectionOf = (threads: MessagingThreads) => threads.store.connections()[0]?.connectionId ?? "";

const WORD_JOINER = String.fromCodePoint(0x2060);

async function statusPostHtml(text: string): Promise<string> {
  const adapter = telegramDriver({ ingress }).createAdapter(
    { botId: BOT, chatId: CHAT, botUsername: BOT_USERNAME, chatTitle: "E2E group" },
    { connectionId: "telegram-status-post-e2e", rateLimited: () => {} },
  );
  await runCauseEffect(adapter.post({ platformChannelId: CHAT, replyThreadId: null }, { text }));
  return sent.at(-1) ?? "";
}

try {
  await step("a status post names this bot as a live mention and keeps other handles inert", async () => {
    const notice = await statusPostHtml(
      sourceTranslateFor("en")("status.messaging.telegramLinked", { bot: `@${BOT_USERNAME}` }),
    );
    assert.ok(notice.includes(`Mention @${BOT_USERNAME} `), "The bot handle in the connect notice is not live.");
    const html = await statusPostHtml(
      "Ask @OpenBot_E2E_bot, not @openbot_e2e_botx, @alice_bob or a@openbot_e2e_bot.com",
    );
    assert.ok(html.includes("Ask @OpenBot_E2E_bot,"), "The bot handle in another letter case is not live.");
    assert.ok(html.includes(`@${WORD_JOINER}openbot_e2e_botx`), "A longer handle became live.");
    assert.ok(html.includes(`@${WORD_JOINER}alice_bob`), "Another handle became live.");
    assert.ok(html.includes(`a@${WORD_JOINER}openbot_e2e_bot.com`), "An email address became live.");
    return { notice, html };
  });

  await step("a status post keeps a formatted longer handle inert and code as it was", async () => {
    const code = `rm file-@${WORD_JOINER}openbot_e2e_bot.txt`;
    const html = await statusPostHtml(
      `Ask @openbot_e2e_bot**x** or **a**@openbot_e2e_bot, run \`${code}\`\n\`\`\`\n${code}\n\`\`\``,
    );
    assert.ok(html.includes(`@${WORD_JOINER}openbot_e2e_bot<b>x</b>`), "A formatted longer handle became live.");
    assert.ok(html.includes(`</b>@${WORD_JOINER}openbot_e2e_bot,`), "A handle after a formatted word became live.");
    assert.ok(html.includes(`<code>${code}</code>`), "Inline code was changed.");
    assert.ok(html.includes(`<pre>${code}</pre>`), "A code block was changed.");
    const joined = await statusPostHtml(
      "Ask @openbot_e2e_bot[x](https://example.com), @openbot_e2e_bot`x`, `x`@openbot_e2e_bot or [x](https://example.com)@openbot_e2e_bot",
    );
    assert.equal(joined.split(WORD_JOINER).length - 1, 4, "A handle that a link or code makes longer became live.");
    const apart = await statusPostHtml("[Docs](https://example.com) @openbot_e2e_bot `x` **@openbot_e2e_bot**");
    assert.ok(!apart.includes(WORD_JOINER), "The bot handle next to a link, code or bold text is not live.");
    return { html, joined, apart };
  });

  await boot(async (threads) => {
    const connection = threads.store.ensureConnection("telegram", CHAT, "E2E group");
    threads.store.updateConnection(connection.connectionId, { enabled: true });
    await runCauseEffect(
      credentials.set(connection.connectionId, {
        botId: BOT,
        chatId: CHAT,
        botUsername: BOT_USERNAME,
        chatTitle: "E2E group",
      }),
    );
  });

  const input = { platform: "telegram", workspaceId: CHAT } as const;
  const custom = "Já estou vendo isso, chefe…";
  let reportId = "";
  let replyId = "";
  let chainId = "";
  await boot(async (threads, messaging) => {
    const { defaults, texts } = await runCauseEffect(messaging.statusMessages(input));
    assert.equal(defaults.working, sourceTranslateFor("pt")("status.messaging.working"));
    await runCauseEffect(messaging.statusMessages({ ...input, texts: { failed: "Tente de novo." } }));
    const updated = await runCauseEffect(
      messaging.statusMessages({ ...input, texts: messagingStatusChanges(texts, { ...texts, working: custom }) }),
    );
    assert.equal(updated.texts.failed, "Tente de novo.");
    const other = threads.store.ensureConnection("telegram", "-999", "Another group");
    assert.equal(
      (await runCauseEffect(messaging.statusMessages({ ...input, workspaceId: other.workspaceId }))).texts.working,
      "",
    );
    const connection = connectionOf(threads);
    assert.ok(connection, "The Telegram connection is missing.");

    await step("a routine post reaches the chat and shows in messaging_history", async () => {
      const posted = await call(threads, "messaging_post", {
        connection,
        place: CHAT,
        text: "Daily report: 3 tasks done.",
      });
      assert.ok(posted.success, JSON.stringify(posted.result));
      reportId = String(posted.result.messageId ?? "");
      assert.ok(reportId, "The post has no message id.");
      const read = await call(threads, "messaging_history", { connection, place: CHAT });
      assert.ok(read.success, JSON.stringify(read.result));
      const messages = messagesOf(read.result);
      const own = messages.find((message) => message.id === reportId);
      assert.ok(own, `The sent post is missing from the history: ${JSON.stringify(messages)}`);
      assert.equal(own.text, "Daily report: 3 tasks done.");
      assert.equal(own.author, "OpenBot");
      return { messages };
    });

    await step("a reply post shows after the post it answers", async () => {
      const posted = await call(threads, "messaging_post", {
        connection,
        place: CHAT,
        text: "Follow-up: the last task is done too.",
        replyTo: reportId,
      });
      assert.ok(posted.success, JSON.stringify(posted.result));
      replyId = String(posted.result.messageId ?? "");
      const read = await call(threads, "messaging_history", { connection, place: CHAT });
      const ids = messagesOf(read.result).map((message) => message.id);
      assert.deepEqual(ids, [reportId, replyId]);
      return { ids };
    });

    await step("a reply to a reply stays in the thread of the first post", async () => {
      const posted = await call(threads, "messaging_post", {
        connection,
        place: CHAT,
        text: "Last note for today.",
        replyTo: replyId,
      });
      assert.ok(posted.success, JSON.stringify(posted.result));
      chainId = String(posted.result.messageId ?? "");
      const thread = threads.history.recent(connection, CHAT, reportId, 10).map((message) => message.id);
      assert.deepEqual(thread, [reportId, replyId, chainId], "A reply post left the thread of the first post.");
      return { thread };
    });

    await step("a post that Telegram refuses does not show in messaging_history", async () => {
      refuseNextPost = true;
      const posted = await call(threads, "messaging_post", { connection, place: CHAT, text: "This never arrives." });
      assert.equal(posted.success, false, "A refused post was reported as sent.");
      const read = await call(threads, "messaging_history", { connection, place: CHAT });
      const texts = messagesOf(read.result).map((message) => message.text);
      assert.ok(!texts.includes("This never arrives."), "A refused post is in the history.");
      return { texts };
    });
  });

  await boot(async (threads, messaging) => {
    await step("a custom status belongs to one chat and survives a restart", async () => {
      const { texts } = await runCauseEffect(messaging.statusMessages(input));
      assert.equal(texts.working, custom);
      const reset = await runCauseEffect(messaging.statusMessages({ ...input, texts: { ...texts, working: "  " } }));
      assert.equal(reset.texts.working, "");
      return { custom, default: reset.defaults.working };
    });
    await step("the sent posts are still in messaging_history after a restart", async () => {
      const read = await call(threads, "messaging_history", { connection: connectionOf(threads), place: CHAT });
      assert.ok(read.success, JSON.stringify(read.result));
      const messages = messagesOf(read.result);
      assert.deepEqual(
        messages.map((message) => message.id),
        [reportId, replyId, chainId],
      );
      return { messages, sent: sent.length };
    });
  });

  await boot(async (threads) => {
    const connection = connectionOf(threads);

    await step("a post to topic 1 goes to General, and a missing topic still fails with its reason", async () => {
      placements.length = 0;
      for (const replyTo of ["t1", "t5", "t1:321", "321"]) {
        const posted = await call(threads, "messaging_post", { connection, place: CHAT, text: "Topic post", replyTo });
        assert.ok(posted.success, `${replyTo}: ${JSON.stringify(posted.result)}`);
      }
      assert.deepEqual(placements, [
        { topic: null, reply: null },
        { topic: 5, reply: null },
        { topic: null, reply: 321 },
        { topic: null, reply: 321 },
      ]);
      assert.ok(
        threads.history.recent(connection, CHAT, "t0", 10).length > 0,
        "The post is not in the General thread.",
      );
      const missing = await call(threads, "messaging_post", {
        connection,
        place: CHAT,
        text: "Never arrives",
        replyTo: `t${NO_TOPIC}`,
      });
      assert.equal(missing.success, false);
      assert.match(String(missing.result.error), /no forum topic with the id in replyTo/u);
      assert.ok(!String(missing.result.error).includes("Bad Request"), "The Telegram text reached the agent.");
      return { placements, missing: missing.result };
    });

    await step(
      "a post over the limit of one message arrives whole in parts, and the tool names its limit (#15210)",
      async () => {
        const lines = Array.from({ length: 300 }, (_, index) => `Line ${index} of the weekly research report.`);
        const text = lines.join("\n");
        assert.ok(text.length > 8_000);
        const before = sent.length;
        const posted = await call(threads, "messaging_post", { connection, place: CHAT, text });
        assert.ok(posted.success, JSON.stringify(posted.result));
        const parts = sent.slice(before);
        assert.ok(parts.length > 1, "The long post is one message.");
        const arrived = parts.join("\n");
        assert.deepEqual(
          lines.filter((line) => !arrived.includes(line)),
          [],
        );
        const count = sent.length;
        const refused = await call(threads, "messaging_post", { connection, place: CHAT, text: "x".repeat(20_001) });
        assert.equal(refused.success, false);
        assert.equal(sent.length, count, "A refused post sent a part.");
        const description =
          MESSAGING_TOOL_DEFINITIONS.find((tool) => tool.name === "messaging_post")?.description ?? "";
        assert.ok(description.includes("text: max 20000 characters"));
        return { characters: text.length, parts: parts.length };
      },
    );
  });

  const upgradedLinks = new Map<string, string>();
  await boot(async (threads) => {
    for (const chatId of [...upgraded.keys(), NEW_CHAT_WITH_ID, ...forbidden.keys()])
      upgradedLinks.set(chatId, await linkGroup(threads, chatId));
  });

  await boot(async (threads, messaging) => {
    const link = (chatId: string) => upgradedLinks.get(chatId) ?? "";
    const file = join(root, "report.txt");
    writeFileSync(file, "report");
    const cases: { name: string; chatId: string; post: DynamicRecord; later: RegExp }[] = [
      {
        name: "with the new chat id",
        chatId: UPGRADED_CHAT,
        post: { text: "Report" },
        later: new RegExp(`linked again as connection ${link(NEW_CHAT_WITH_ID)}`, "u"),
      },
      {
        name: "from a relay that does not send the new chat id",
        chatId: OLDER_RELAY_CHAT,
        post: { text: "Report" },
        later: /or the group became a supergroup and got a new id/u,
      },
      {
        name: "for a file",
        chatId: UPGRADED_FILE_CHAT,
        post: { files: [file] },
        later: /or the group became a supergroup and got a new id/u,
      },
    ];
    for (const { name, chatId, post, later } of cases)
      await step(`a refusal ${name} stops the link to the old group`, async () => {
        const args = { connection: link(chatId), place: chatId, ...post };
        const first = await call(threads, "messaging_post", args);
        assert.equal(first.success, false, JSON.stringify(first.result));
        assert.match(String(first.result.error), /the group became a supergroup and got a new id/u);
        assert.ok(!String(first.result.error).includes("Bad Request"), "The Telegram text reached the agent.");
        await stopped(messaging, chatId);
        const second = await call(threads, "messaging_post", args);
        assert.match(String(second.result.error), later);
        assert.equal(unlinked.filter((id) => id === chatId).length, 1);
        assert.equal(credentials.status(link(chatId)), "saved");
        return { first: first.result, second: second.result };
      });

    await step("a refusal from Signal names the lost link, and Telegram's own 403 does not", async () => {
      const refusedPost = async (chatId: string, post: DynamicRecord) => {
        const posted = await call(threads, "messaging_post", { connection: link(chatId), place: chatId, ...post });
        assert.equal(posted.success, false, JSON.stringify(posted.result));
        return String(posted.result.error);
      };
      const moved = await refusedPost(MOVED_CHAT, { text: "Report" });
      const movedFile = await refusedPost(MOVED_CHAT, { files: [file] });
      const kicked = await refusedPost(KICKED_CHAT, { text: "Report" });
      for (const error of [moved, movedFile])
        assert.match(error, /not linked to this OpenBot server now.*select Reconnect/u);
      assert.match(kicked, /telegram_403/u);
      assert.ok(!kicked.includes("not linked"), kicked);
      return { moved, movedFile, kicked };
    });

    await step("the link to the new group and an unrelated refusal keep their state", async () => {
      const posted = await call(threads, "messaging_post", {
        connection: link(NEW_CHAT_WITH_ID),
        place: NEW_CHAT_WITH_ID,
        text: "Report",
      });
      assert.ok(posted.success, JSON.stringify(posted.result));
      refuseNextPost = true;
      const other = await call(threads, "messaging_post", {
        connection: connectionOf(threads),
        place: CHAT,
        text: "Report",
      });
      assert.match(String(other.result.error), /telegram_400/u);
      const states = messaging
        .overview("telegram")
        .connections.filter((connection) => [CHAT, NEW_CHAT_WITH_ID].includes(connection.workspaceId))
        .map((connection) => connection.state);
      assert.deepEqual(states, ["connected", "connected"]);
      return { states };
    });
  });

  const update = (messageId: number, content: DynamicRecord) => ({
    platform: "telegram" as const,
    botId: BOT,
    linked: false,
    body: new TextEncoder().encode(
      JSON.stringify({
        update_id: messageId,
        message: {
          message_id: messageId,
          date: Math.floor(Date.now() / 1_000),
          from: { id: 5, is_bot: false, first_name: "Ana" },
          chat: { id: Number(FILES_CHAT), type: "supergroup", title: "Receipts" },
          forward_origin: { type: "user" },
          ...content,
        },
      }),
    ),
  });
  const filesOf = (result: DynamicRecord, messageId: string): DynamicRecord[] => {
    const files = messagesOf(result).find((message) => message.id === messageId)?.files;
    assert.ok(Array.isArray(files), `Message ${messageId} has no files: ${JSON.stringify(result)}`);
    return files.map((file) => record(file, "The file"));
  };
  let filesConnection = "";
  let voicePath = "";
  const place = () => ({ connection: filesConnection, place: FILES_CHAT });

  await boot(async (threads) => {
    filesConnection = await linkGroup(threads, FILES_CHAT);
  });

  await boot(async (threads, messaging) => {
    const read = (args: DynamicRecord) => call(threads, "messaging_history", { ...place(), ...args });

    await step("files forwarded with no mention are named, and the history says how to get them", async () => {
      await runCauseEffect(
        messaging.deliver(
          FILES_CHAT,
          update(11, { voice: { file_id: "VOICE-ID", mime_type: "audio/ogg", file_size: 8 } }),
        ),
      );
      await runCauseEffect(
        messaging.deliver(
          FILES_CHAT,
          update(12, { document: { file_id: "PDF-ID", file_name: "請求書".repeat(40).concat(".pdf"), file_size: 8 } }),
        ),
      );
      await runCauseEffect(
        messaging.deliver(FILES_CHAT, update(13, { document: { file_id: "BIG-ID", file_size: 21 * 1024 ** 2 } })),
      );
      await runCauseEffect(messaging.deliver(FILES_CHAT, update(14, { text: "No file here" })));
      const history = await read({});
      assert.ok(history.success, JSON.stringify(history.result));
      const [voice] = filesOf(history.result, "11");
      assert.equal(voice?.name, "voice.ogg");
      assert.match(String(voice?.note), /filesOf "11"/u);
      assert.match(String(filesOf(history.result, "13")[0]?.note), /20 MB/u);
      assert.ok(!JSON.stringify(history.result).includes("VOICE-ID"), "The Telegram file ID reached the agent.");
      assert.deepEqual(downloads, [], "A history read downloaded a file.");
      return history.result;
    });

    await step("a failed download gives its reason and can be tried again", async () => {
      downloadFailure = new TelegramCallError(503, "relay_unavailable", null);
      const offline = await read({ filesOf: "11" });
      downloadFailure = new TelegramCallError(404, "file_unavailable", null);
      const gone = await read({ filesOf: "11" });
      downloadFailure = Object.assign(new Error("ENOSPC"), { code: "ENOSPC", syscall: "write" });
      const full = await read({ filesOf: "11" });
      downloadFailure = new DOMException("The operation timed out.", "TimeoutError");
      const slow = await read({ filesOf: "11" });
      downloadFailure = null;
      assert.match(String(filesOf(full.result, "11")[0]?.note), /free disk space/u);
      assert.match(String(filesOf(slow.result, "11")[0]?.note), /did not finish/u);
      assert.match(String(filesOf(offline.result, "11")[0]?.note), /cannot reach its Telegram service/u);
      assert.match(String(filesOf(gone.result, "11")[0]?.note), /Telegram did not give the file/u);
      assert.deepEqual(readdirSync(telegramFiles.folder(filesConnection)), [], "A failed download left a file.");
      const big = await read({ filesOf: "13" });
      assert.match(String(filesOf(big.result, "13")[0]?.note), /20 MB/u);
      assert.ok(!downloads.includes("BIG-ID"), "A file over the limit was downloaded.");
      return { offline: offline.result, gone: gone.result, big: big.result };
    });

    await step("filesOf downloads the files of one message once", async () => {
      downloads.length = 0;
      const got = await read({ filesOf: "11" });
      assert.ok(got.success, JSON.stringify(got.result));
      assert.equal(messagesOf(got.result).length, 1);
      voicePath = String(filesOf(got.result, "11")[0]?.path);
      assert.ok(voicePath.startsWith(FILES_ROOT) && voicePath.endsWith("voice.ogg"), voicePath);
      assert.equal(readFileSync(voicePath, "utf8"), "content of VOICE-ID");
      if (process.platform !== "win32") assert.equal(statSync(voicePath).mode & 0o777, 0o600);
      await read({ filesOf: "11" });
      assert.deepEqual(downloads, ["VOICE-ID"], "A saved file was downloaded again.");
      const later = filesOf((await read({})).result, "11")[0];
      assert.deepEqual(later, { name: "voice.ogg", path: voicePath });
      const both = await Promise.all([read({ filesOf: "12" }), read({ filesOf: "12" })]);
      const paths = both.map(({ result }) => String(filesOf(result, "12")[0]?.path));
      for (const path of paths) assert.equal(readFileSync(path, "utf8"), "content of PDF-ID");
      assert.equal(readdirSync(telegramFiles.folder(filesConnection)).length, 2);
      return { got: got.result, paths };
    });

    await step("filesOf refuses a wrong message, a mixed read and another chat", async () => {
      const errors: string[] = [];
      assert.equal(messagesOf((await read({ filesOf: "" })).result).length, 4, "An empty filesOf is not a file read.");
      for (const [args, expected] of [
        [{ filesOf: "999" }, /no message with the id in filesOf/u],
        [{ filesOf: "14" }, /has no files/u],
        [{ filesOf: "11", query: "voice" }, /Leave out query and before/u],
        [{ filesOf: "11", place: CHAT }, /no place with that id/u],
      ] as const) {
        const answer = await read(args);
        assert.equal(answer.success, false, JSON.stringify(answer.result));
        assert.match(String(answer.result.error), expected);
        errors.push(String(answer.result.error));
      }
      return { errors };
    });

    await step("filesOf says that OpenBot sent a file, and not that the message has no files", async () => {
      const clip = join(root, "clip.mp4");
      writeFileSync(clip, "video");
      const answers: DynamicRecord[] = [];
      for (const text of ["New clip", undefined]) {
        const posted = await call(threads, "messaging_post", { ...place(), files: [clip], ...(text ? { text } : {}) });
        assert.ok(posted.success, JSON.stringify(posted.result));
        const id = String(posted.result.messageId);
        const shown = messagesOf((await read({})).result).find((message) => message.id === id);
        assert.match(String(shown?.text), /Files: clip\.mp4$/u);
        const answer = await read({ filesOf: id });
        assert.equal(answer.success, false, JSON.stringify(answer.result));
        assert.doesNotMatch(String(answer.result.error), /has no files/u);
        assert.match(String(answer.result.error), /OpenBot sent the message.+Telegram accepted/u);
        answers.push(answer.result);
      }
      const namesake = { from: { id: 6, is_bot: false, first_name: "OpenBot" }, text: "Files: clip.mp4" };
      await runCauseEffect(messaging.deliver(FILES_CHAT, update(15, namesake)));
      const person = await read({ filesOf: "15" });
      assert.match(String(person.result.error), /has no files/u);
      return { answers, person: person.result };
    });

    await step("a turn that answers a chat gets files of its own chat only", async () => {
      const linked = (connectionId: string, platformChannelId: string) =>
        threads.store.ensureLink({
          connectionId,
          agentId: AGENT,
          platformChannelId,
          threadKey: "11",
          isDirect: false,
          title: "Receipts",
        });
      const own = linked(filesConnection, FILES_CHAT);
      const other = linked(connectionOf(threads), CHAT);
      const ask = async (link: typeof own) => {
        const answer = await runCauseEffect(
          threads.tool(link, "turn-chat", "call-1", "messaging_history", { filesOf: "11" }),
        );
        return {
          success: answer.success,
          result: record(JSON.parse(answer.contentItems[0]?.text ?? "{}"), "The tool result"),
        };
      };
      const mine = await ask(own);
      assert.equal(filesOf(mine.result, "11")[0]?.path, voicePath);
      const foreign = await ask(other);
      assert.equal(foreign.success, false, "A chat got a file of another chat.");
      const named = await runCauseEffect(
        threads.outboundTool(
          AGENT,
          { threadId: other.threadId, turnId: "turn-chat" },
          "messaging_history",
          { ...place(), filesOf: "11" },
          () => Effect.succeed([]),
        ),
      );
      assert.equal(named.success, false, "A turn of a chat named another chat.");
      return { mine: mine.result, foreign: foreign.result, named: named.contentItems };
    });

    await step("a /start with no link code counts as a message, and a link code stays hidden (#41892)", async () => {
      const mention = `/start@${BOT_USERNAME}`;
      const code = "A".repeat(43);
      const start = (messageId: number, text: string, content: DynamicRecord = {}) =>
        runCauseEffect(
          messaging.deliver(
            FILES_CHAT,
            update(messageId, {
              text,
              entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]?.length }],
              ...content,
            }),
          ),
        );
      placements.length = 0;
      await start(21, `${mention} ${code}`);
      await start(22, "/start");
      await start(23, mention);
      await start(24, `${mention} report`);
      await start(25, "/start", { chat: { id: Number(FILES_CHAT), type: "private" } });
      const answered = () => placements.map(({ reply }) => Number(reply)).sort((left, right) => left - right);
      const deadline = Date.now() + 5_000;
      while (placements.length < 3) {
        assert.ok(Date.now() < deadline, `The bot answered only the messages [${answered().join(", ")}].`);
        await new Promise((wake) => setImmediate(wake));
      }
      assert.deepEqual(answered(), [23, 24, 25]);
      const saved = threads.history
        .recent(filesConnection, FILES_CHAT, null, 50)
        .filter(({ id }) => Number(id) > 20 && Number(id) < 26)
        .map(({ id, text }) => ({ id, text }));
      assert.deepEqual(saved, [
        { id: "22", text: "/start" },
        { id: "23", text: "/start" },
        { id: "24", text: "/start report" },
        { id: "25", text: "/start" },
      ]);
      return { answered: answered(), saved };
    });
  });

  let topicsConnection = "";
  await boot(async (threads) => {
    topicsConnection = await linkGroup(threads, TOPICS_CHAT);
  });

  await boot(async (threads, messaging) => {
    await runCauseEffect(messaging.addTelegramOrchestrator({}));
    const chat = { id: Number(TOPICS_CHAT), type: "supergroup", title: "Topics", is_forum: true };
    const ana = { id: 5, is_bot: false, first_name: "Ana" };
    const bot = { id: Number(BOT), is_bot: true, first_name: "OpenBot" };
    const topic = (id: number, creator: DynamicRecord = ana) => ({
      message_thread_id: id,
      is_topic_message: true,
      reply_to_message: { message_id: id, from: creator, chat, forum_topic_created: { name: "Work" } },
    });
    const replyTo = (messageId: number, from: DynamicRecord = ana) => ({
      reply_to_message: { message_id: messageId, from, chat, text: "Earlier" },
    });
    const say = (messageId: number, text: string, content: DynamicRecord = {}) =>
      runCauseEffect(
        messaging.deliver(
          TOPICS_CHAT,
          update(messageId, { chat, from: { ...ana, id: messageId }, forward_origin: undefined, text, ...content }),
        ),
      );
    const mention = {
      text: `@${BOT_USERNAME} help`,
      entities: [{ type: "mention", offset: 0, length: BOT_USERNAME.length + 1 }],
    };
    const receives = async (expected: number[]) => {
      const deadline = Date.now() + 5_000;
      while (!expected.every((id) => received.includes(id))) {
        assert.ok(Date.now() < deadline, `The agent received only the messages [${received.join(", ")}].`);
        await new Promise((wake) => setImmediate(wake));
      }
      assert.deepEqual(
        received.toSorted((left, right) => left - right),
        expected,
      );
    };

    await step("a linked topic gives the agent only messages for the bot (#16073)", async () => {
      received.length = 0;
      await say(100, "", { ...topic(87), ...mention });
      await receives([100]);
      await say(101, "Hello Ben", topic(87));
      await say(102, "Hello Ana", { ...topic(87), ...replyTo(101) });
      await say(103, "And tomorrow?", { ...topic(87), ...replyTo(900, bot) });
      await say(104, "I agree", { ...topic(87), ...replyTo(100) });
      await say(105, "stop", topic(87));
      await say(106, "", { ...topic(87), ...mention });
      await receives([100, 103, 104, 106]);
      const saved = threads.history.recent(topicsConnection, TOPICS_CHAT, "t87", 50).map(({ id }) => id);
      for (const id of ["100", "101", "102", "105"])
        assert.ok(saved.includes(id), `The topic history has no message ${id}.`);
      return { received: [...received], saved };
    });

    await step("the first message of a topic that the bot made is not a reply to the bot (#16073)", async () => {
      received.length = 0;
      await say(110, "", { ...topic(88, bot), ...mention });
      await receives([110]);
      await say(111, "Hello Ben", topic(88, bot));
      await say(112, "", { ...topic(88, bot), ...mention });
      await receives([110, 112]);
      return { received: [...received] };
    });

    await step("the General topic uses the same rule (#16073)", async () => {
      received.length = 0;
      await say(120, "", mention);
      await receives([120]);
      await say(121, "Hello Ben");
      await say(122, "I agree", { ...replyTo(120), message_thread_id: 120 });
      await say(123, "", mention);
      await receives([120, 122, 123]);
      return { received: [...received] };
    });

    await step("the other pictures of an album that mentions the bot reach the agent (#16073)", async () => {
      received.length = 0;
      const picture = (id: string) => ({
        text: undefined,
        media_group_id: "album-1",
        photo: [{ file_id: id, file_unique_id: id, width: 1, height: 1, file_size: 8 }],
      });
      await say(130, "", {
        ...topic(87),
        ...picture("ALBUM-1"),
        caption: mention.text,
        caption_entities: mention.entities,
      });
      await say(131, "", { ...topic(87), ...picture("ALBUM-2") });
      await receives([130, 131]);
      return { received: [...received] };
    });
  });

  await boot(async (threads) => {
    await step("a message saved before a restart still gives its file", async () => {
      rmSync(voicePath);
      downloads.length = 0;
      const missing = filesOf((await call(threads, "messaging_history", place())).result, "11")[0];
      assert.equal(missing?.path, undefined, "The history shows the path of a copy that is gone.");
      assert.match(String(missing?.note), /filesOf "11"/u);
      const got = await call(threads, "messaging_history", { ...place(), filesOf: "11" });
      assert.equal(filesOf(got.result, "11")[0]?.path, voicePath);
      assert.deepEqual(downloads, ["VOICE-ID"]);
      return got.result;
    });
  });

  const aged = new OpenBotDatabase(userData);
  await runCauseEffect(aged.initialize());
  aged.connection
    .prepare("UPDATE projection_messaging_history SET saved_at = ? WHERE connection_id = ? AND message_id = '11'")
    .run(new Date(Date.now() - 91 * 24 * 60 * 60_000).toISOString(), filesConnection);
  aged.close();

  await boot(async (threads, messaging) => {
    await step("a copy goes after 90 days, and a disconnect deletes the others", async () => {
      const deadline = Date.now() + 5_000;
      while (existsSync(voicePath)) {
        assert.ok(Date.now() < deadline, "The copy of a message older than 90 days stayed.");
        await new Promise((wake) => setImmediate(wake));
      }
      const folder = telegramFiles.folder(filesConnection);
      assert.equal(readdirSync(folder).length, 1);
      assert.ok(!savedFileName("id", "movie.part").endsWith(".part"), "A saved file counts as an unfinished download.");
      await runCauseEffect(messaging.disconnectTelegramChat(FILES_CHAT));
      assert.equal(existsSync(folder), false, "A disconnect kept the copies.");
      assert.deepEqual(threads.history.recent(filesConnection, FILES_CHAT, null, 10), []);
      return { folder: existsSync(folder) };
    });
  });

  report.passed = true;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`Telegram sent history check passed. Report: ${REPORT}\n`);
