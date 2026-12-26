import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { expect, type SignalCheck, signalChecks } from "../../../scripts/signal-e2e-support";
import { RemoteControlPlane, RemoteControlPlaneError } from "../src/server/remote-control-plane";
import { migratedDatabase } from "../test/sqlite-d1";
import { sqliteD1 } from "./sqlite-d1";
import { ticketKeys, tokenHash } from "./test-keys";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT = resolve(ROOT, ".openbot-build/telegram-chat-takeover");
const BOT_ID = "7000000002";
const DIRECT_CHAT_ID = "880101";
const GROUP_CHAT_ID = "-880102";
const ACCOUNT_A = {
  userId: "takeover-account-a",
  hostId: "takeover-host-a",
  token: randomBytes(32).toString("base64url"),
};
const ACCOUNT_B = {
  userId: "takeover-account-b",
  hostId: "takeover-host-b",
  token: randomBytes(32).toString("base64url"),
};

type Account = typeof ACCOUNT_A;

const logger = createOpenBotLogger("telegram-chat-takeover-e2e");
const checks: SignalCheck[] = [];
const { check } = signalChecks(checks, logger);

async function refusal(operation: Effect.Effect<unknown, unknown>): Promise<string> {
  try {
    await Effect.runPromise(operation);
  } catch (error) {
    if (error instanceof RemoteControlPlaneError) return error.code;
    throw error;
  }
  return "linked";
}

function seededDatabase(): DatabaseSync {
  const database = migratedDatabase();
  for (const account of [ACCOUNT_A, ACCOUNT_B]) {
    database
      .prepare("INSERT INTO users(id, identity_key, email, created_at, updated_at) VALUES (?, ?, ?, 1, 1)")
      .run(account.userId, `email:${account.userId}`, `${account.userId}@example.test`);
    database
      .prepare(
        `INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, created_at, updated_at)
         VALUES (?, ?, 'Telegram takeover host', ?, 1, 1)`,
      )
      .run(account.hostId, account.userId, tokenHash(account.token));
  }
  return database;
}

const database = seededDatabase();
const plane = new RemoteControlPlane({
  DB: sqliteD1(database),
  ...(await ticketKeys("takeover-1")),
  TELEGRAM_BOT_ID: BOT_ID,
  TELEGRAM_BOT_USERNAME: "openbot_takeover_e2e_bot",
});

async function link(account: Account, chatId: string) {
  const { code } = await Effect.runPromise(plane.issueTelegramLinkCode(account.hostId, account.token));
  return plane.linkTelegramChat({ botId: BOT_ID, chatId, code });
}

function route(chatId: string): { host_id: string; account_id: string; linked_at: number } | undefined {
  const row = database
    .prepare("SELECT host_id, account_id, linked_at FROM telegram_chat_routes WHERE bot_id = ? AND chat_id = ?")
    .get(BOT_ID, chatId);
  if (!row) return undefined;
  return { host_id: String(row.host_id), account_id: String(row.account_id), linked_at: Number(row.linked_at) };
}

function revokedEvents(chatId: string): number {
  const row = database
    .prepare(
      `SELECT COUNT(*) AS count FROM remote_auth_events
        WHERE json_extract(payload, '$.type') = 'telegram-route-revoked' AND json_extract(payload, '$.chatId') = ?`,
    )
    .get(chatId);
  return Number(row?.count ?? 0);
}

try {
  let oldDirectLinkedAt = 0;

  await check("Account A links a direct chat and a group", async () => {
    const direct = await Effect.runPromise(await link(ACCOUNT_A, DIRECT_CHAT_ID));
    const group = await Effect.runPromise(await link(ACCOUNT_A, GROUP_CHAT_ID));
    expect(direct.hostId === ACCOUNT_A.hostId, `direct host ${direct.hostId}`);
    expect(group.hostId === ACCOUNT_A.hostId, `group host ${group.hostId}`);
    oldDirectLinkedAt = direct.linkedAt;
    return `direct ${DIRECT_CHAT_ID} and group ${GROUP_CHAT_ID} route to ${ACCOUNT_A.hostId}`;
  });

  await check("Account B cannot take a group that account A holds", async () => {
    const outcome = await refusal(await link(ACCOUNT_B, GROUP_CHAT_ID));
    expect(outcome === "telegram_chat_taken", `outcome ${outcome}`);
    const kept = route(GROUP_CHAT_ID);
    expect(kept?.account_id === ACCOUNT_A.userId && kept.host_id === ACCOUNT_A.hostId, JSON.stringify(kept));
    return "telegram_chat_taken; the group still routes to account A";
  });

  await check("A new link from account B in the direct chat moves the claim to account B", async () => {
    const before = revokedEvents(DIRECT_CHAT_ID);
    const moved = await Effect.runPromise(await link(ACCOUNT_B, DIRECT_CHAT_ID));
    expect(moved.hostId === ACCOUNT_B.hostId, `host ${moved.hostId}`);
    const stored = route(DIRECT_CHAT_ID);
    expect(stored?.account_id === ACCOUNT_B.userId && stored.host_id === ACCOUNT_B.hostId, JSON.stringify(stored));
    const after = revokedEvents(DIRECT_CHAT_ID);
    expect(after === before + 1, `revoke events ${before} -> ${after}`);
    return `route now ${stored.host_id}/${stored.account_id}; one more telegram-route-revoked event`;
  });

  await check("The old host no longer gets the direct chat, and the new host does", async () => {
    const stored = route(DIRECT_CHAT_ID);
    expect(stored !== undefined, "No route.");
    const old = await Effect.runPromise(
      plane.validateTelegramRoute({
        hostId: ACCOUNT_A.hostId,
        chats: [{ id: DIRECT_CHAT_ID, botId: BOT_ID, linkedAt: oldDirectLinkedAt }],
      }),
    );
    const current = await Effect.runPromise(
      plane.validateTelegramRoute({
        hostId: ACCOUNT_B.hostId,
        chats: [{ id: DIRECT_CHAT_ID, botId: BOT_ID, linkedAt: stored.linked_at }],
      }),
    );
    expect(old.length === 0, `old host chats ${JSON.stringify(old)}`);
    expect(current.length === 1, `new host chats ${JSON.stringify(current)}`);
    return "host A validates 0 chats; host B validates the direct chat";
  });

  await check("Account A can still link its own group again", async () => {
    const again = await Effect.runPromise(await link(ACCOUNT_A, GROUP_CHAT_ID));
    expect(again.hostId === ACCOUNT_A.hostId, `host ${again.hostId}`);
    return "same-account link keeps working";
  });
} finally {
  mkdirSync(OUT, { recursive: true });
  const passed = checks.every((item) => item.passed);
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, checks }, null, 2)}\n`);
  logger.info(`Report: ${join(OUT, "report.json")}`);
  if (!passed) process.exitCode = 1;
}
