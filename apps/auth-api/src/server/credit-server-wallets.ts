import { newerAccountBookmark } from "@openbot/contracts/account-bookmark";
import type { HostListClientBookmarks } from "./host-list-reads";

const SERVER_WALLET_COPY_MAX_AGE_MS = 120_000;
const MAIN_OPEN = " AND EXISTS (SELECT 1 FROM host_d1_capture WHERE id = 1 AND closed = 0)";
const HOST_OPEN = " AND EXISTS (SELECT 1 FROM host_d1_state WHERE id = 1 AND truth = 'host' AND closed = 0)";

export function creditHostFence(separate: boolean, checkFence: boolean) {
  return separate ? HOST_OPEN : checkFence ? MAIN_OPEN : "";
}

export const PERSONAL_CREDIT_SERVER_SQL = `EXISTS (
    SELECT 1 FROM remote_memberships owner
     WHERE owner.host_id = h.host_id AND owner.user_id = h.owner_user_id AND owner.status = 'active' AND owner.role = 'owner'
       AND owner.created_at = h.created_at
  ) AND NOT EXISTS (
    SELECT 1 FROM remote_owner_transfers transfer
     WHERE transfer.host_id = h.host_id AND transfer.status = 'accepted'
  ) AND NOT EXISTS (
    SELECT 1 FROM remote_memberships member
     WHERE member.host_id = h.host_id AND member.status = 'active' AND member.user_id <> h.owner_user_id
  ) AND NOT EXISTS (
    SELECT 1 FROM remote_memberships other
     WHERE other.user_id = h.owner_user_id AND other.status = 'active' AND other.host_id <> h.host_id
  )`;

export interface ServerWalletRow {
  server_id: string;
  name: string;
  role: string;
  personal_credits: number;
}

export function serverWalletsStatement(database: D1Database, userId: string, fence: string) {
  return database
    .prepare(
      `SELECT h.host_id AS server_id, h.name AS name,
              CASE WHEN h.owner_user_id = ?1 THEN 'owner' ELSE m.role END AS role,
              CASE WHEN h.owner_user_id = ?1 AND ${PERSONAL_CREDIT_SERVER_SQL} THEN 1 ELSE 0 END AS personal_credits
         FROM remote_hosts h
         JOIN remote_memberships m ON m.host_id = h.host_id AND m.user_id = ?1 AND m.status = 'active'${fence}
        ORDER BY h.owner_user_id = ?1 DESC, h.name COLLATE NOCASE, h.host_id`,
    )
    .bind(userId);
}

export type ServerWalletCopyReply =
  | { readonly kind: "rows"; readonly rows: readonly ServerWalletRow[]; readonly hostBookmark: string | null }
  | { readonly kind: "miss" };

interface KeptServerWallets {
  readonly userId: string;
  readonly separate: boolean;
  readonly rows: readonly ServerWalletRow[];
  readonly bookmark: string | null;
  readonly hostBookmark: string | null;
  readonly readAt: number;
}

interface PendingServerWallets {
  readonly userId: string;
  readonly separate: boolean;
  readonly client: HostListClientBookmarks;
  readonly reply: Promise<ServerWalletCopyReply>;
}

function covers(kept: string | null, wanted: string | null): boolean {
  return wanted === null || newerAccountBookmark(kept, wanted) === kept;
}

export interface ServerWalletCopySource {
  read(
    userId: string,
    client: HostListClientBookmarks,
    separate: boolean,
  ): Promise<{
    readonly rows: readonly ServerWalletRow[] | null;
    readonly bookmark: string | null;
    readonly hostBookmark: string | null;
  }>;
}

export class ServerWalletCopy {
  #kept: KeptServerWallets | null = null;
  #reading: PendingServerWallets | null = null;
  #generation = 0;

  constructor(readonly source: ServerWalletCopySource) {}

  clear(): void {
    this.#kept = null;
    this.#reading = null;
    this.#generation += 1;
  }

  list(
    userId: string,
    client: HostListClientBookmarks,
    separate: boolean,
    now: number,
  ): Promise<ServerWalletCopyReply> {
    const kept = this.#kept;
    if (
      kept &&
      kept.userId === userId &&
      kept.separate === separate &&
      now - kept.readAt < SERVER_WALLET_COPY_MAX_AGE_MS &&
      covers(kept.bookmark, client.main) &&
      covers(kept.hostBookmark, client.host)
    )
      return Promise.resolve({ kind: "rows", rows: kept.rows, hostBookmark: kept.hostBookmark });
    const reading = this.#reading;
    if (
      reading &&
      reading.userId === userId &&
      reading.separate === separate &&
      covers(reading.client.main, client.main) &&
      covers(reading.client.host, client.host)
    )
      return reading.reply;
    this.#generation += 1;
    const generation = this.#generation;
    const reply: Promise<ServerWalletCopyReply> = this.#read(generation, userId, client, separate, now).finally(() => {
      if (this.#reading?.reply === reply) this.#reading = null;
    });
    this.#reading = { userId, separate, client, reply };
    return reply;
  }

  async #read(
    generation: number,
    userId: string,
    client: HostListClientBookmarks,
    separate: boolean,
    readAt: number,
  ): Promise<ServerWalletCopyReply> {
    try {
      const listed = await this.source.read(userId, client, separate);
      if (listed.rows === null) return { kind: "miss" };
      const mergedBookmark = newerAccountBookmark(client.main, listed.bookmark);
      const mergedHostBookmark = newerAccountBookmark(client.host, listed.hostBookmark);
      if (generation === this.#generation)
        this.#kept = {
          userId,
          separate,
          rows: listed.rows,
          bookmark: mergedBookmark,
          hostBookmark: mergedHostBookmark,
          readAt,
        };
      return { kind: "rows", rows: listed.rows, hostBookmark: listed.hostBookmark };
    } catch {
      console.error("Server wallet copy read failed.");
      return { kind: "miss" };
    }
  }
}
