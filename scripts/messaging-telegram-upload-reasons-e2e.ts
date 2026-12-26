import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  TELEGRAM_FILE_BYTES_LIMIT,
  type TelegramCallMethod,
  type TelegramCallParams,
  type TelegramCallResult,
} from "@openbot/contracts/signal-protocol/telegram-route";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { MessagingThreads } from "../src/backend/messaging/messaging-threads";
import {
  MessagingAdapterError,
  type MessagingIngress,
  TelegramCallError,
} from "../src/backend/messaging/messaging-types";
import { telegramDriver } from "../src/backend/messaging/telegram/telegram-driver";
import { type E2eStep, makeStep } from "./e2e-report";
import { memoryCredentials, withMessaging } from "./messaging-e2e-support";
import { unusedInCheck } from "./provider-fakes/host";
import { record } from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/messaging-telegram-upload-reasons-e2e");
const REPORT = join(OUT, "report.json");
const root = await mkdtemp(join(tmpdir(), "openbot-messaging-telegram-upload-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const files = join(root, "files");
const BOT = "7000000001";
const CHAT = "424242424";
const TELEGRAM_DESCRIPTION = "Bad Request: wrong file identifier/HTTP URL specified";

const report: { steps: E2eStep[]; passed: boolean; unverified: string[] } = {
  steps: [],
  passed: false,
  unverified: [
    "Telegram and Signal: a fake relay gives each upload answer, so the real Bot API answer for a video is not run.",
    "The log lines: the check reads the tool results, not the log file.",
    "An agent turn: the check calls the tool as the tool router does, and no provider runs.",
  ],
};

const step = makeStep(report.steps, { log: false });

const tickets: string[] = [];
const texts: string[] = [];
let nextMessageId = 900;

const relayRefusal = (errorCode: number, description: string) =>
  Effect.fail(new MessagingAdapterError({ cause: new TelegramCallError(errorCode, description, null) }));

const UPLOAD_ANSWERS: Record<string, () => Effect.Effect<number, MessagingAdapterError>> = {
  "sent.mp4": () => Effect.sync(() => ++nextMessageId),
  "refused.mp4": () => relayRefusal(400, TELEGRAM_DESCRIPTION),
  "offline.mp4": () => relayRefusal(503, "relay_unavailable"),
  "expired.mp4": () => relayRefusal(404, "upload_failed"),
  "lost.mp4": () => Effect.fail(new MessagingAdapterError({ cause: new TypeError("fetch failed") })),
};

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
      if ("file_name" in params) {
        tickets.push(params.file_name);
        return Effect.succeed({ uploadToken: params.file_name });
      }
      if ("text" in params && params.text) texts.push(params.text);
      return Effect.succeed(method === "sendMessage" ? { messageId: ++nextMessageId } : {});
    },
    download: unusedInCheck,
    upload: (uploadToken) => UPLOAD_ANSWERS[uploadToken]?.() ?? Effect.die(new Error(`No answer for ${uploadToken}`)),
  },
};

const credentials = memoryCredentials();

const services = () => ({ credentials, drivers: [telegramDriver({ ingress })], ingress });

async function post(threads: MessagingThreads, connection: string, names: string[], text?: string) {
  const before = { tickets: tickets.length, texts: texts.length };
  const response = await runCauseEffect(
    threads.outboundTool(
      "agent-upload-e2e",
      { threadId: "thread-upload-e2e", turnId: "turn-upload-e2e" },
      "messaging_post",
      { connection, place: CHAT, files: names.map((name) => join(files, name)), ...(text ? { text } : {}) },
      (paths) => Effect.succeed(paths.map((path) => ({ name: basename(path), path, mimeType: "video/mp4" }))),
    ),
  );
  return {
    success: response.success,
    result: record(JSON.parse(response.contentItems[0]?.text ?? "{}"), "The tool result"),
    tickets: tickets.slice(before.tickets),
    texts: texts.slice(before.texts),
  };
}

try {
  mkdirSync(files, { recursive: true });
  for (const name of Object.keys(UPLOAD_ANSWERS)) await writeFile(join(files, name), "video bytes");
  await writeFile(join(files, "empty.mp4"), "");
  await writeFile(join(files, "big.mp4"), "");
  mkdirSync(join(files, "copy"));
  for (const name of ["lost.mp4", "sent.mp4"]) await writeFile(join(files, "copy", name), "");
  await truncate(join(files, "big.mp4"), TELEGRAM_FILE_BYTES_LIMIT + 1);

  await withMessaging({ userData, home }, services, async ({ threads }) => {
    const connection = threads.store.ensureConnection("telegram", CHAT, "Owner");
    threads.store.updateConnection(connection.connectionId, { enabled: true });
    await runCauseEffect(
      credentials.set(connection.connectionId, {
        botId: BOT,
        chatId: CHAT,
        botUsername: "openbot_e2e_bot",
        chatTitle: "Owner",
      }),
    );
  });

  await withMessaging({ userData, home }, services, async ({ threads }) => {
    const connection = threads.store.connections()[0]?.connectionId ?? "";
    assert.ok(connection, "The Telegram connection is missing.");

    await step("a files-only post where no file is sent names the reason of each file", async () => {
      const names = ["empty.mp4", "missing.mp4", "refused.mp4", "offline.mp4", "expired.mp4", "lost.mp4"];
      const sent = await post(threads, connection, names);
      assert.equal(sent.success, false, JSON.stringify(sent.result));
      const error = String(sent.result.error);
      const expected: [string, string][] = [
        ["empty.mp4", "The file is empty."],
        ["missing.mp4", "OpenBot could not read the file."],
        ["refused.mp4", "The platform refused it: telegram_400."],
        ["offline.mp4", "OpenBot on this computer is not connected to the OpenBot service now."],
        ["expired.mp4", "The OpenBot service did not answer this Telegram call in time."],
        ["lost.mp4", "The OpenBot service did not answer this Telegram call in time."],
      ];
      for (const [name, reason] of expected) assert.ok(error.includes(`${name}: ${reason}`), `${name}: ${error}`);
      assert.ok(error.includes("do not post it again only because of this"), error);
      assert.ok(!error.includes(TELEGRAM_DESCRIPTION), "The Telegram description reached the agent.");
      assert.deepEqual(sent.tickets, ["refused.mp4", "offline.mp4", "expired.mp4", "lost.mp4"]);
      return { error };
    });

    await step("a files-only post that sends a part lists the skipped files with their reasons", async () => {
      const sent = await post(threads, connection, ["sent.mp4", "refused.mp4"]);
      assert.ok(sent.success, JSON.stringify(sent.result));
      assert.equal(sent.result.posted, true);
      assert.ok(sent.result.messageId, "The sent file has no message id.");
      assert.deepEqual(sent.result.skippedFiles, ["refused.mp4"]);
      assert.deepEqual(sent.result.skippedReasons, { "refused.mp4": "The platform refused it: telegram_400." });
      return sent.result;
    });

    await step("two files with the same name keep both reasons and the do-not-repost warning", async () => {
      const sent = await post(threads, connection, ["lost.mp4", "copy/lost.mp4"]);
      assert.equal(sent.success, false, JSON.stringify(sent.result));
      const error = String(sent.result.error);
      assert.match(error, /do not post it again only because of this/u);
      assert.match(error, /The file is empty\./u);
      return { error };
    });

    await step("a sent file with the same name as a skipped file counts as sent", async () => {
      const sent = await post(threads, connection, ["sent.mp4", "copy/sent.mp4"]);
      assert.ok(sent.success, JSON.stringify(sent.result));
      assert.deepEqual(sent.result.skippedFiles, ["sent.mp4"]);
      assert.deepEqual(sent.result.skippedReasons, { "sent.mp4": "The file is empty." });
      return sent.result;
    });

    await step("a post with text keeps the text and gives the reason of each skipped file", async () => {
      const sent = await post(threads, connection, ["sent.mp4", "empty.mp4", "lost.mp4"], "The video of today");
      assert.ok(sent.success, JSON.stringify(sent.result));
      assert.equal(sent.texts.length, 1, "The text was not posted once.");
      assert.deepEqual(sent.result.skippedFiles, ["empty.mp4", "lost.mp4"]);
      const reasons = record(sent.result.skippedReasons, "The skipped reasons");
      assert.equal(reasons["empty.mp4"], "The file is empty.");
      assert.match(String(reasons["lost.mp4"]), /do not post it again only because of this/u);
      return sent.result;
    });

    await step("a file over the limit refuses the post before the text or another file is sent", async () => {
      const results = [];
      for (const text of [undefined, "The video of today"]) {
        const sent = await post(threads, connection, ["sent.mp4", "big.mp4"], text);
        assert.equal(sent.success, false, JSON.stringify(sent.result));
        assert.match(
          String(sent.result.error),
          /^Nothing was posted\. big\.mp4: It is larger than 20 MB, the limit for one file on this connection\./u,
        );
        assert.deepEqual([...sent.tickets, ...sent.texts], [], "A part of the post was sent.");
        results.push(sent.result);
      }
      return results;
    });

    await step("a workflow output with a file over the limit sends its text and names the file (#16983)", async () => {
      const before = { tickets: tickets.length, texts: texts.length };
      const answer = await runCauseEffect(
        threads.deliver(connection, CHAT, "The video of today", [
          { name: "sent.mp4", path: join(files, "sent.mp4"), mimeType: "video/mp4" },
          { name: "big.mp4", path: join(files, "big.mp4"), mimeType: "video/mp4" },
        ]),
      );
      assert.ok("posted" in answer, JSON.stringify(answer));
      assert.deepEqual(answer.skippedFiles, ["big.mp4"]);
      assert.equal(texts.length - before.texts, 1, "The text was not posted once.");
      assert.deepEqual(tickets.slice(before.tickets), ["sent.mp4"]);
      return answer;
    });

    await step("a post where every file is sent has no skipped files", async () => {
      const sent = await post(threads, connection, ["sent.mp4"], "One more");
      assert.ok(sent.success, JSON.stringify(sent.result));
      assert.equal("skippedFiles" in sent.result, false);
      assert.equal("skippedReasons" in sent.result, false);
      return sent.result;
    });
  });

  report.passed = true;
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`Telegram upload reasons check passed. Report: ${REPORT}\n`);
