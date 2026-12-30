import { DurableObject } from "cloudflare:workers";
import { decodeHostedSiteRouteManifest, hostedSiteBlockKey, hostedSiteRouteKey } from "@openbot/contracts/hosted-sites";
import {
  decodeLiveScore,
  decodeLiveSealedAnswer,
  decodeLiveSharedChange,
  isLiveKey,
  isLiveToken,
  isOpenRoomCode,
  LIVE_APP_PATH,
  LIVE_CLOSE,
  LIVE_LIMITS,
  type LiveOwnerData,
  type LiveScore,
  type LiveSealedAnswer,
  type LiveSharedChange,
  type LiveSharedEvent,
  type LiveValue,
  liveRoomSize,
  newOpenRoomCode,
} from "@openbot/contracts/live-apps";
import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { LIVE_COST, LivePurse, nextMonth } from "./live-budget";
import {
  Allowance,
  acceptedSocket,
  closeSocket,
  type LiveAdmission,
  type LiveEnv,
  type LivePlay,
  type LiveRoomPlace,
  type LiveVisit,
  liveVisit,
  sendText,
  shortHash,
} from "./live-objects";
import { hasOwnerKey, type LivePause, liveRefusal } from "./live-route";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SITE_CHECK_MS = 5 * MINUTE;
const KEEP_AFTER_END_MS = 7 * DAY;
const ROOM_SEEN_MS = 12 * MINUTE;
const ROOM_PRUNE_MS = MINUTE;
const KNOWN_VISITORS = 5_000;
const KNOWN_ROOMS = 100;
const WATCHER = "watcher";

const ALLOWANCES = {
  answer: [1, 60],
  score: [1, 60],
  shared: [5, 100],
  read: [10, 120],
  watch: [1, 60],
  join: [0.5, 60],
} as const satisfies Record<string, readonly [perSecond: number, burst: number]>;
type AllowanceKind = keyof typeof ALLOWANCES;

function playPause(now: number): LivePause {
  return { askAgainAt: 0, opensAt: nextMonth(now) };
}

const TABLES = [
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS answers (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, form TEXT NOT NULL, sealed TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS shared (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS scores (board TEXT NOT NULL, owner TEXT NOT NULL, name TEXT NOT NULL, score REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (board, owner)) WITHOUT ROWID",
  "CREATE INDEX IF NOT EXISTS scores_by_score ON scores (board, score)",
  "CREATE TABLE IF NOT EXISTS boards (board TEXT PRIMARY KEY, lowest INTEGER NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, players INTEGER NOT NULL, max INTEGER NOT NULL, open INTEGER NOT NULL, seen INTEGER NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS play (month TEXT PRIMARY KEY, seconds REAL NOT NULL) WITHOUT ROWID",
];

export class LiveSite extends DurableObject<LiveEnv> {
  readonly #sql: SqlStorage;
  readonly #visitors = new Map<string, Allowance>();
  readonly #everyone = new Allowance(20, 400);
  readonly #ownerAllowance = new Allowance(1, 100);
  readonly #purse: LivePurse;
  #owner: string | undefined;
  #name: string | undefined;
  #siteId: string | null = null;
  #account: string | null = null;
  #creditCap = 0;
  #waiting: number | undefined;
  #checked = { at: 0, open: true };
  #nextRoomPruneAt = 0;

  constructor(ctx: DurableObjectState, env: LiveEnv) {
    super(ctx, env);
    this.#sql = ctx.storage.sql;
    this.#purse = new LivePurse(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    if (!this.#sql.exec("SELECT name FROM sqlite_master WHERE name = 'meta'").toArray().length) return;
    this.#begin();
    this.#owner = this.#meta("owner");
    this.#name = this.#meta("name");
    this.#siteId = this.#meta("siteId") ?? null;
    this.#account = this.#meta("account") ?? null;
    this.#creditCap = Number(this.#meta("creditCap") ?? "0") || 0;
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.slice(LIVE_APP_PATH.length);
    if (path === "owner" || path.startsWith("owner/")) return this.#ownerCall(request, url, path);
    const visit = liveVisit(request.headers);
    if (!visit) return liveRefusal(400, "failed");
    await this.#adopt(visit);
    const kind = allowanceKind(request.method, path);
    const writes = kind === "answer" || kind === "score" || kind === "shared";
    if (!this.#allowed(kind, visit.visitor) || (writes && !this.#everyone.take(Date.now()))) return this.#refuse();
    if (!(await this.#pay(kind === "join" ? LIVE_COST.read : LIVE_COST[kind]))) return this.#closed();
    if (kind === "join") return this.#openRoom(liveRoomSize(url.searchParams.get("max")));
    if (kind === "watch") return this.#watch(visit.visitor);
    if (kind === "read")
      return path === "shared" ? answer({ values: this.#shared() }) : this.#topScores(url.searchParams);
    if (kind === "answer") return this.#addAnswer(await readBody(request, decodeLiveSealedAnswer));
    if (kind === "shared") return this.#changeShared(await readBody(request, decodeLiveSharedChange));
    return this.#addScore(await readBody(request, decodeScoreRequest));
  }

  #leaseTarget() {
    return {
      app: this.#name ?? "",
      account: this.#account,
      siteId: this.#siteId,
      creditCap: this.#creditCap,
    };
  }

  #pay(cost: number): Promise<boolean> {
    return this.#purse.pay(cost, this.#leaseTarget());
  }

  #settle(cost: number): Promise<boolean> {
    return this.#purse.payOrOwe(cost, this.#leaseTarget());
  }

  #closed(): Response {
    return liveRefusal(429, "limit", this.#purse.pause);
  }

  async #refuse(): Promise<Response> {
    return (await this.#pay(LIVE_COST.refused)) ? liveRefusal(429, "limit") : this.#closed();
  }

  #openRoom(max: number): Response {
    const now = Date.now();
    this.#dropOldRooms(now);
    const found = this.#sql
      .exec<{ code: string }>(
        "SELECT code FROM rooms WHERE open = 1 AND max = ? AND players < max AND seen > ? ORDER BY players DESC, code LIMIT 1",
        max,
        now - ROOM_SEEN_MS,
      )
      .toArray()[0];
    if (!found && this.#roomTotals().rooms >= KNOWN_ROOMS) {
      this.#dropOldRooms(now, true);
      if (this.#roomTotals().rooms >= KNOWN_ROOMS) return liveRefusal(429, "limit");
    }
    const code = found?.code ?? newOpenRoomCode();
    if (!found) this.#seeRoom({ code, max }, 0, now);
    return new Response(code);
  }

  #dropOldRooms(now: number, force = false): void {
    if (!force && now < this.#nextRoomPruneAt) return;
    this.#sql.exec("DELETE FROM rooms WHERE seen <= ?", now - ROOM_SEEN_MS);
    this.#nextRoomPruneAt = now + ROOM_PRUNE_MS;
  }

  #roomTotals(): { rooms: number; players: number } {
    return this.#sql
      .exec<{ rooms: number; players: number }>(
        "SELECT COUNT(*) AS rooms, COALESCE(SUM(players), 0) AS players FROM rooms",
      )
      .one();
  }

  #seeRoom({ code, max }: LiveRoomPlace, players: number, now: number): void {
    this.#sql.exec(
      "INSERT INTO rooms (code, players, max, open, seen) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (code) DO UPDATE SET players = ?2, max = ?3, seen = ?5",
      code,
      players,
      max,
      isOpenRoomCode(code) ? 1 : 0,
      now,
    );
  }

  async admit(visit: LiveVisit, place: LiveRoomPlace, wish: "join" | "return" | "refuse"): Promise<LiveAdmission> {
    await this.#adopt(visit);
    const allowed = this.#allowed("join", visit.visitor);
    if (!(await this.#pay(allowed && wish !== "refuse" ? LIVE_COST.join : LIVE_COST.refused)))
      return { reason: "limit", pause: this.#purse.pause };
    if (!allowed) return { reason: "limit" };
    if (wish === "refuse") return { reason: "ok" };
    const now = Date.now();
    if (!(await this.#isOpen(now))) return { reason: "ended" };
    if (this.#isPlayedOut(now)) return { reason: "limit", pause: playPause(now) };
    if (wish === "return") return { reason: "ok" };
    this.#dropOldRooms(now);
    if (this.#roomTotals().players >= LIVE_LIMITS.playersPerSite) {
      this.#dropOldRooms(now, true);
      if (this.#roomTotals().players >= LIVE_LIMITS.playersPerSite) return { reason: "limit" };
    }
    const here = this.#sql
      .exec<{ players: number }>(
        "SELECT players FROM rooms WHERE code = ? AND seen > ?",
        place.code,
        now - ROOM_SEEN_MS,
      )
      .toArray()[0];
    this.#seeRoom(place, (here?.players ?? 0) + 1, now);
    return { reason: "ok" };
  }

  async report(place: LiveRoomPlace, players: number, play: LivePlay): Promise<LiveAdmission> {
    if (!this.#name) return { reason: "ended" };
    const now = Date.now();
    if (players) this.#seeRoom(place, players, now);
    else this.#sql.exec("DELETE FROM rooms WHERE code = ?", place.code);
    if (play.playerSeconds > 0)
      this.#sql.exec(
        "INSERT INTO play (month, seconds) VALUES (?1, ?2) ON CONFLICT (month) DO UPDATE SET seconds = seconds + ?2",
        month(now),
        play.playerSeconds,
      );
    const cost =
      LIVE_COST.report + LIVE_COST.roomSecond * play.roomSeconds + LIVE_COST.playerSecond * play.playerSeconds;
    const open = await this.#isOpen(now);
    const paid = await this.#settle(cost);
    const playedOut = this.#isPlayedOut(now);
    if (open && paid && !playedOut) return { reason: "ok" };
    this.#sql.exec("DELETE FROM rooms WHERE code = ?", place.code);
    return open ? { reason: "limit", pause: playedOut ? playPause(now) : this.#purse.pause } : { reason: "ended" };
  }

  #isPlayedOut(now: number): boolean {
    if (this.#creditCap > 0) return false;
    return this.#playSeconds(now) >= LIVE_LIMITS.playerSecondsPerMonth;
  }

  override async alarm(): Promise<void> {
    if (!this.#name) return;
    const now = Date.now();
    this.#checked.at = 0;
    const open = await this.#isOpen(now);
    const paid = await this.#settle(LIVE_COST.check);
    if (!paid) for (const socket of this.ctx.getWebSockets()) closeSocket(socket, LIVE_CLOSE.limit, this.#purse.pause);
    if (!open) {
      for (const socket of this.ctx.getWebSockets()) closeSocket(socket, LIVE_CLOSE.ended);
      if (await this.#isOver(now)) return this.#forget();
    }
    this.#dropOldRooms(now, true);
    this.#sql.exec("DELETE FROM play WHERE month < ?", month(now));
    await this.#plan(now);
  }

  override async webSocketMessage(socket: WebSocket): Promise<void> {
    closeSocket(socket, LIVE_CLOSE.tooFast);
  }

  override async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    closeSocket(socket, code === 1005 || code === 1006 || code === 1015 ? 1000 : code);
  }

  #begin(): void {
    for (const table of TABLES) this.#sql.exec(table);
    this.#purse.begin();
  }

  #meta(key: string): string | undefined {
    return this.#sql.exec<{ value: string }>("SELECT value FROM meta WHERE key = ?", key).toArray()[0]?.value;
  }

  #setMeta(key: string, value: string): void {
    this.#sql.exec(
      "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
      key,
      value,
    );
  }

  async #adopt({ owner, site, siteId, account, creditCap }: LiveVisit): Promise<void> {
    if (
      this.#owner === owner &&
      (!account || this.#account === account) &&
      (!siteId || this.#siteId === siteId) &&
      this.#creditCap === creditCap
    ) {
      return;
    }
    if (!this.#name) this.#begin();
    if (this.#owner && this.#owner !== owner)
      for (const table of ["answers", "shared", "scores", "boards"]) this.#sql.exec(`DELETE FROM ${table}`);
    this.#waiting = undefined;
    for (const [key, value] of Object.entries({
      owner,
      name: site,
      siteId,
      account,
      creditCap: String(creditCap),
    }))
      if (value) this.#setMeta(key, value);
    this.#owner = owner;
    this.#name = site;
    this.#siteId = siteId ?? this.#siteId;
    this.#account = account ?? this.#account;
    this.#creditCap = creditCap;
    await this.#plan(Date.now());
  }

  async #plan(now: number): Promise<void> {
    const next = now + (this.ctx.getWebSockets(WATCHER).length ? 2 * SITE_CHECK_MS : DAY);
    const planned = await this.ctx.storage.getAlarm();
    if (planned === null || planned > next) await this.ctx.storage.setAlarm(next);
  }

  async #route() {
    if (!this.#name) return null;
    const object = await this.env.SITES.get(hostedSiteRouteKey(this.#name));
    if (!object || !("body" in object)) return null;
    const route = decodeHostedSiteRouteManifest(await object.json());
    if (!route) throw new Error("The route manifest is not readable.");
    return route;
  }

  async #isOpen(now: number): Promise<boolean> {
    if (this.env.LIVE_ENABLED !== "true") return false;
    if (!this.#name || now - this.#checked.at < SITE_CHECK_MS) return this.#checked.open;
    const name = this.#name;
    try {
      const [route, block] = await Promise.all([this.#route(), this.env.SITES.get(hostedSiteBlockKey(name))]);
      const open = !block && route?.status === "active" && (route.expiresAt === null || route.expiresAt > now);
      const creditCap = route?.liveCreditCap ?? this.#creditCap;
      if (creditCap !== this.#creditCap) {
        this.#creditCap = creditCap;
        this.#setMeta("creditCap", String(creditCap));
      }
      this.#checked = { at: now, open };
    } catch {
      return this.#checked.open;
    }
    return this.#checked.open;
  }

  async #isOver(now: number): Promise<boolean> {
    try {
      const route = await this.#route();
      if (!route || route.status === "deleted") return true;
      if (route.expiresAt === null) return false;
      return route.expiresAt + KEEP_AFTER_END_MS < now;
    } catch {
      return false;
    }
  }

  async #forget(): Promise<void> {
    const rooms = this.#sql.exec<{ code: string }>("SELECT code FROM rooms").toArray();
    for (const socket of this.ctx.getWebSockets()) closeSocket(socket, LIVE_CLOSE.ended);
    const namespace = this.env.LIVE_ROOMS;
    await Promise.allSettled(
      rooms.map(({ code }) => namespace.get(namespace.idFromName(`${this.#name}/${code}`)).end()),
    );
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.#owner = undefined;
    this.#name = undefined;
    this.#siteId = null;
    this.#account = null;
    this.#creditCap = 0;
    this.#waiting = undefined;
    this.#nextRoomPruneAt = 0;
  }

  #allowed(kind: AllowanceKind, visitor: string): boolean {
    const now = Date.now();
    const key = `${kind}:${visitor}`;
    let allowance = this.#visitors.get(key);
    if (!allowance) {
      if (this.#visitors.size >= KNOWN_VISITORS) this.#visitors.clear();
      const [perSecond, burst] = ALLOWANCES[kind];
      allowance = new Allowance(perSecond, burst);
      this.#visitors.set(key, allowance);
    }
    return allowance.take(now);
  }

  #playSeconds(now: number): number {
    const rows = this.#sql.exec<{ seconds: number }>("SELECT seconds FROM play WHERE month = ?", month(now)).toArray();
    return rows[0]?.seconds ?? 0;
  }

  #count(table: "answers" | "shared"): number {
    return this.#sql.exec<{ total: number }>(`SELECT COUNT(*) AS total FROM ${table}`).one().total;
  }

  #addAnswer(given: ReturnType<typeof decodeLiveSealedAnswer>): Response {
    if (!given) return liveRefusal(400, "large");
    const waiting = this.#waiting ?? this.#count("answers");
    this.#waiting = waiting;
    if (waiting >= LIVE_LIMITS.waitingAnswers) return liveRefusal(507, "full");
    this.#sql.exec("INSERT INTO answers (at, form, sealed) VALUES (?, ?, ?)", Date.now(), given.form, given.sealed);
    this.#waiting = waiting + 1;
    return answer({ ok: true });
  }

  #shared(): Record<string, LiveValue> {
    const rows = this.#sql.exec<{ key: string; value: string }>("SELECT key, value FROM shared").toArray();
    return Object.fromEntries(rows.map(({ key, value }) => [key, JSON.parse(value)]));
  }

  #sharedValue(key: string): string | undefined {
    return this.#sql.exec<{ value: string }>("SELECT value FROM shared WHERE key = ?", key).toArray()[0]?.value;
  }

  #changeShared(change: LiveSharedChange | null): Response {
    if (!change) return liveRefusal(400, "large");
    if (change.op === "remove") {
      this.#removeShared(change.key);
      return answer({ value: null });
    }
    const current = this.#sharedValue(change.key);
    if (current === undefined && this.#count("shared") >= LIVE_LIMITS.sharedKeys) return liveRefusal(507, "full");
    const value = nextValue(change, current);
    this.#sql.exec(
      "INSERT INTO shared (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
      change.key,
      value,
    );
    this.#publish({ t: "set", k: change.key, v: JSON.parse(value) });
    return answer({ value: JSON.parse(value) });
  }

  #removeShared(key: string): void {
    this.#sql.exec("DELETE FROM shared WHERE key = ?", key);
    this.#publish({ t: "remove", k: key });
  }

  #publish(event: LiveSharedEvent): void {
    const text = JSON.stringify([event]);
    for (const socket of this.ctx.getWebSockets(WATCHER)) sendText(socket, text);
  }

  async #watch(visitor: string): Promise<Response> {
    const network = `network:${visitor}`;
    if (
      this.ctx.getWebSockets(WATCHER).length >= LIVE_LIMITS.watchers ||
      this.ctx.getWebSockets(network).length >= LIVE_LIMITS.watchersPerNetwork
    )
      return liveRefusal(409, "full");
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [WATCHER, network]);
    sendText(server, JSON.stringify([{ t: "all", values: this.#shared() } satisfies LiveSharedEvent]));
    await this.#plan(Date.now());
    return acceptedSocket(client);
  }

  async #topScores(query: URLSearchParams): Promise<Response> {
    const board = query.get("board");
    const token = query.get("token");
    if (!isLiveKey(board) || !isLiveToken(token)) return liveRefusal(400, "failed");
    const owner = await shortHash(token);
    return answer(this.#ranking(board, owner, query.get("lowest") === "1", Number(query.get("limit"))));
  }

  async #addScore(given: ReturnType<typeof decodeScoreRequest>): Promise<Response> {
    if (!given) return liveRefusal(400, "failed");
    const owner = await shortHash(given.token);
    const { board, lowest, name, score } = given;
    const old = this.#sql
      .exec<{ name: string; score: number; at: number }>(
        "SELECT name, score, at FROM scores WHERE board = ? AND owner = ?",
        board,
        owner,
      )
      .toArray()[0];
    const place = old ? "free" : this.#placeFor(board, lowest, score);
    if (place === "none") return liveRefusal(507, "full");
    if (place === "tooLow") return answer(this.#ranking(board, owner, lowest, given.shown));
    const better = !old || (lowest ? score < old.score : score > old.score);
    if (better || name !== old?.name)
      this.#sql.exec(
        "INSERT INTO scores (board, owner, name, score, at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (board, owner) DO UPDATE SET name = ?3, score = ?4, at = ?5",
        board,
        owner,
        name || old?.name || "",
        better ? score : old.score,
        better ? Date.now() : old.at,
      );
    return answer(this.#ranking(board, owner, lowest, given.shown));
  }

  #placeFor(board: string, wantsLowest: boolean, score: number): "free" | "tooLow" | "none" {
    const known = this.#sql.exec<{ lowest: number }>("SELECT lowest FROM boards WHERE board = ?", board).toArray()[0];
    if (!known) {
      if (this.#boards().length >= LIVE_LIMITS.boards) return "none";
      this.#sql.exec("INSERT INTO boards (board, lowest) VALUES (?, ?)", board, wantsLowest ? 1 : 0);
      return "free";
    }
    const { total } = this.#sql
      .exec<{ total: number }>("SELECT COUNT(*) AS total FROM scores WHERE board = ?", board)
      .one();
    if (total < LIVE_LIMITS.scoresPerBoard) return "free";
    const lowest = known.lowest === 1;
    const worst = this.#sql
      .exec<{ owner: string; score: number }>(
        `SELECT owner, score FROM scores WHERE board = ? ORDER BY score ${lowest ? "DESC" : "ASC"} LIMIT 1`,
        board,
      )
      .one();
    if (lowest ? score >= worst.score : score <= worst.score) return "tooLow";
    this.#sql.exec("DELETE FROM scores WHERE board = ? AND owner = ?", board, worst.owner);
    return "free";
  }

  #boards(): { board: string; lowest: number }[] {
    return this.#sql
      .exec<{ board: string; lowest: number }>("SELECT board, lowest FROM boards ORDER BY board")
      .toArray();
  }

  #ranking(board: string, owner: string, lowest: boolean, wanted: number): { top: LiveScore[]; you: LiveScore | null } {
    const limit = Math.min(LIVE_LIMITS.topScores, Math.max(1, Math.trunc(wanted) || 10));
    const top = this.#sql
      .exec<{ owner: string; name: string; score: number }>(
        `SELECT owner, name, score FROM scores WHERE board = ? ORDER BY score ${lowest ? "ASC" : "DESC"}, at ASC LIMIT ?`,
        board,
        limit,
      )
      .toArray()
      .map((row, index) => ({ rank: index + 1, name: row.name, score: row.score, you: row.owner === owner }));
    const shown = top.find((row) => row.you);
    if (shown) return { top, you: shown };
    const own = this.#sql
      .exec<{ name: string; score: number; at: number }>(
        "SELECT name, score, at FROM scores WHERE board = ? AND owner = ?",
        board,
        owner,
      )
      .toArray()[0];
    if (!own) return { top, you: null };
    const { ahead } = this.#sql
      .exec<{ ahead: number }>(
        `SELECT COUNT(*) AS ahead FROM scores WHERE board = ?1 AND (score ${lowest ? "<" : ">"} ?2 OR (score = ?2 AND at < ?3))`,
        board,
        own.score,
        own.at,
      )
      .one();
    return { top, you: { rank: ahead + 1, name: own.name, score: own.score, you: true } };
  }

  async #ownerCall(request: Request, url: URL, path: string): Promise<Response> {
    if (!this.#owner) return liveRefusal(404, "missing");
    if (!(await hasOwnerKey(request, this.#owner))) {
      await this.#pay(LIVE_COST.refused);
      return liveRefusal(401, "failed");
    }
    if (!this.#ownerAllowance.take(Date.now())) return this.#refuse();
    await this.#pay(LIVE_COST.owner);
    if (path === "owner") {
      await this.#forget();
      return answer({ ok: true });
    }
    if (path === "owner/answers") return answer(this.#waitingAnswers(Number(url.searchParams.get("after")) || 0));
    if (path === "owner/data") return answer(this.#ownerData());
    const body = await readBody(request, (value) => (isDynamicRecord(value) ? value : null));
    if (!body) return liveRefusal(400, "failed");
    if (path === "owner/received") {
      if (isNumber(body.upTo)) this.#sql.exec("DELETE FROM answers WHERE id <= ?", body.upTo);
      this.#waiting = undefined;
      return answer({ ok: true });
    }
    if (body.what === "scores") {
      for (const table of ["scores", "boards"])
        if (isString(body.key)) this.#sql.exec(`DELETE FROM ${table} WHERE board = ?`, body.key);
        else this.#sql.exec(`DELETE FROM ${table}`);
      return answer({ ok: true });
    }
    if (body.what !== "shared") return liveRefusal(400, "failed");
    if (isString(body.key)) this.#removeShared(body.key);
    else {
      this.#sql.exec("DELETE FROM shared");
      this.#publish({ t: "all", values: {} });
    }
    return answer({ ok: true });
  }

  #waitingAnswers(after: number): { answers: LiveSealedAnswer[]; more: boolean } {
    const rows = this.#sql
      .exec<{ id: number; at: number; form: string; sealed: string }>(
        "SELECT id, at, form, sealed FROM answers WHERE id > ? ORDER BY id LIMIT ?",
        after,
        LIVE_LIMITS.answersPerPage + 1,
      )
      .toArray();
    return { answers: rows.slice(0, LIVE_LIMITS.answersPerPage), more: rows.length > LIVE_LIMITS.answersPerPage };
  }

  #ownerData(): LiveOwnerData {
    const now = Date.now();
    const scores: LiveOwnerData["scores"] = {};
    for (const { board, lowest } of this.#boards())
      scores[board] = this.#sql
        .exec<{ name: string; score: number }>(
          `SELECT name, score FROM scores WHERE board = ? ORDER BY score ${lowest ? "ASC" : "DESC"}, at ASC LIMIT ?`,
          board,
          LIVE_LIMITS.topScores,
        )
        .toArray();
    this.#dropOldRooms(now, true);
    const { players } = this.#roomTotals();
    return { shared: this.#shared(), scores, players, seconds: Math.round(this.#playSeconds(now)) };
  }
}

function month(now: number): string {
  return new Date(now).toISOString().slice(0, 7);
}

function answer<Value>(value: Value): Response {
  return Response.json(value, { headers: { "Cache-Control": "no-store" } });
}

async function readBody<Value>(request: Request, decode: (value: unknown) => Value | null): Promise<Value | null> {
  try {
    return decode(await request.json());
  } catch {
    return null;
  }
}

function decodeScoreRequest(value: unknown) {
  const score = decodeLiveScore(value);
  return score && { ...score, shown: isDynamicRecord(value) && isNumber(value.limit) ? value.limit : 0 };
}

function nextValue(change: Exclude<LiveSharedChange, { op: "remove" }>, current: string | undefined): string {
  if (change.op === "set") return change.value;
  const before: LiveValue = current === undefined ? 0 : JSON.parse(current);
  const next = (isNumber(before) ? before : 0) + change.amount;
  return JSON.stringify(Number.isFinite(next) ? next : before);
}

function allowanceKind(method: string, path: string): AllowanceKind {
  if (path === "room") return "join";
  if (path === "shared/live") return "watch";
  if (method === "GET") return "read";
  return path === "answers" ? "answer" : path === "shared" ? "shared" : "score";
}
