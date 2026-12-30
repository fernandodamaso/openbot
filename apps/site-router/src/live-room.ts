import { DurableObject } from "cloudflare:workers";
import {
  decodeLiveRoomRequests,
  isLiveToken,
  LIVE_CLOSE,
  LIVE_LIMITS,
  type LivePlayer,
  type LiveRoomEvent,
  type LiveRoomRequest,
  type LiveValue,
  liveName,
  liveRoomCode,
  liveRoomSize,
} from "@openbot/contracts/live-apps";
import {
  Allowance,
  acceptedSocket,
  closeSocket,
  type LiveEnv,
  type LivePlay,
  liveVisit,
  sendText,
  shortHash,
} from "./live-objects";
import { type LivePause, liveRefusal } from "./live-route";

const SAVE_AT_ONCE_MS = 1_000;
const SAVE_DELAY_MS = 5_000;
const SEAT_SAVE_INTERVAL_MS = 3_000;
const REPORT_MS = 5 * 60_000;
const EMPTY_ROOM_MS = 10 * 60_000;
const ROOM_KEY = "room";
const BATCH_BURST = 80;
const QUIET_AFTER_SECONDS = 10;
const NOTE_PLAY_SECONDS = 5;
const SMALL_ROOM_PLAYERS = 4;
const CROWDED_ROOM_TICK_MS = 33;

interface SavedRoom {
  site: string;
  code: string;
  max: number;
  state: Record<string, LiveValue>;
  emptySince: number | null;
}

interface Seat {
  id: string;
  name: string;
  joined: number;
  value: LiveValue;
  play: LivePlay;
}

interface Outgoing {
  text: string;
  to?: string;
  except?: string;
}

export class LiveRoom extends DurableObject<LiveEnv> {
  readonly #seats = new Map<WebSocket, Seat>();
  readonly #dirtySeats = new Set<WebSocket>();
  readonly #seatSavedAt = new Map<WebSocket, number>();
  readonly #allowances = new WeakMap<WebSocket, Allowance>();
  #room: SavedRoom | undefined;
  #stateSize = 0;
  #play: LivePlay = { roomSeconds: 0, playerSeconds: 0 };
  #playedAt = 0;
  #savedAt = 0;
  #saving: ReturnType<typeof setTimeout> | undefined;
  #savingSeats: ReturnType<typeof setTimeout> | undefined;
  #sending: ReturnType<typeof setTimeout> | undefined;
  #outgoing: Outgoing[] = [];

  constructor(ctx: DurableObjectState, env: LiveEnv) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    for (const socket of ctx.getWebSockets()) {
      const seat: Seat | null = socket.readyState === WebSocket.OPEN ? socket.deserializeAttachment() : null;
      if (seat) this.#seats.set(socket, seat);
    }
    void ctx.blockConcurrencyWhile(async () => {
      this.#room = await ctx.storage.get<SavedRoom>(ROOM_KEY);
      this.#stateSize = JSON.stringify(this.#room?.state ?? {}).length;
    });
  }

  override async fetch(request: Request): Promise<Response> {
    const query = new URL(request.url).searchParams;
    const code = liveRoomCode(query.get("code"));
    const token = query.get("token");
    const visit = liveVisit(request.headers);
    if (!code || !visit || !isLiveToken(token)) return liveRefusal(400, "failed");
    const id = await shortHash(token);
    const missing = !this.#room && query.get("existing") !== null;
    const max = this.#room?.max ?? liveRoomSize(query.get("max"));
    const joining = !this.#seatOf(id);
    const noPlace = missing || (joining && this.#isFull());
    const { reason, pause } = await this.#site(visit.site).admit(
      visit,
      { code, max },
      noPlace ? "refuse" : joining ? "join" : "return",
    );
    if (reason !== "ok") return liveRefusal(429, reason, pause);
    if (noPlace) return liveRefusal(409, missing ? "missing" : "full");
    const now = Date.now();
    const old = this.#seatOf(id);
    if (!old && this.#isFull()) return liveRefusal(409, "full");
    this.#room ??= { site: visit.site, code, max, state: {}, emptySince: null };
    this.#room.emptySince = null;
    this.#played(now);
    for (const [socket, seat] of this.#seats) if (seat.id === id) this.#replace(socket);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const seat: Seat = {
      id,
      name: liveName(query.get("name")),
      joined: old?.joined ?? now,
      value: old?.value ?? null,
      play: { roomSeconds: 0, playerSeconds: 0 },
    };
    this.#flush();
    this.#keep(server, seat, now);
    const players = this.#ordered().map(player);
    this.#queue({ t: "hello", id, code, host: this.#host(), players, state: this.#room.state }, { to: id });
    this.#queue({ t: "join", player: player(seat) }, { except: id });
    this.#flush();
    this.#save();
    const planned = await this.ctx.storage.getAlarm();
    if (planned === null || planned > now + REPORT_MS) await this.ctx.storage.setAlarm(now + REPORT_MS);
    return acceptedSocket(client);
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const seat = this.#seats.get(socket);
    const room = this.#room;
    if (!seat || !room) return closeSocket(socket, LIVE_CLOSE.ended);
    const allowance = this.#allowances.get(socket) ?? new Allowance(LIVE_LIMITS.batchesPerSecond, BATCH_BURST);
    this.#allowances.set(socket, allowance);
    const now = Date.now();
    this.#played(now);
    const requests = allowance.take(now) && typeof message === "string" ? decodeLiveRoomRequests(message) : null;
    if (!requests) {
      closeSocket(socket, LIVE_CLOSE.tooFast);
      return this.#leave(socket);
    }
    const { value } = seat;
    for (const request of requests) this.#apply(request, seat, room);
    if (seat.value !== value || this.#play.roomSeconds >= NOTE_PLAY_SECONDS) {
      addPlay(seat.play, this.#play);
      this.#play = { roomSeconds: 0, playerSeconds: 0 };
      this.#keepSoon(socket, seat, now);
    }
    if (this.#seats.size <= SMALL_ROOM_PLAYERS) this.#flush();
    else if (this.#outgoing.length) this.#sending ??= setTimeout(() => this.#flush(), CROWDED_ROOM_TICK_MS);
  }

  override async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    closeSocket(socket, code === 1005 || code === 1006 || code === 1015 ? 1000 : code);
    await this.#leave(socket);
  }

  override async webSocketError(socket: WebSocket): Promise<void> {
    await this.#leave(socket);
  }

  override async alarm(): Promise<void> {
    const room = this.#room;
    if (!room) return;
    const now = Date.now();
    if (!this.#seats.size) {
      if (room.emptySince === null) return this.#empty(room, now);
      const end = room.emptySince + EMPTY_ROOM_MS;
      return now >= end ? this.#forget() : this.ctx.storage.setAlarm(end);
    }
    await this.#report(room);
    if (this.#room) await this.ctx.storage.setAlarm(now + REPORT_MS);
  }

  async end(): Promise<void> {
    await this.#close(LIVE_CLOSE.ended);
  }

  async #close(code: number, pause?: LivePause): Promise<void> {
    this.#seats.clear();
    for (const socket of this.ctx.getWebSockets()) closeSocket(socket, code, pause);
    await this.#forget();
  }

  async #forget(): Promise<void> {
    clearTimeout(this.#saving);
    clearTimeout(this.#savingSeats);
    clearTimeout(this.#sending);
    this.#saving = undefined;
    this.#savingSeats = undefined;
    this.#sending = undefined;
    this.#dirtySeats.clear();
    this.#seatSavedAt.clear();
    this.#outgoing = [];
    this.#room = undefined;
    this.#stateSize = 0;
    this.#play = { roomSeconds: 0, playerSeconds: 0 };
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  #site(name: string) {
    return this.env.LIVE_SITES.get(this.env.LIVE_SITES.idFromName(name));
  }

  async #report(room: SavedRoom): Promise<void> {
    const now = Date.now();
    const play = this.#play;
    this.#play = { roomSeconds: 0, playerSeconds: 0 };
    for (const [socket, seat] of this.#seats) {
      const dirty = this.#dirtySeats.has(socket);
      if (!seat.play.roomSeconds && !dirty) continue;
      if (seat.play.roomSeconds) {
        addPlay(play, seat.play);
        seat.play = { roomSeconds: 0, playerSeconds: 0 };
      }
      this.#keep(socket, seat, now);
    }
    if (!this.#dirtySeats.size && this.#savingSeats) {
      clearTimeout(this.#savingSeats);
      this.#savingSeats = undefined;
    }
    try {
      const { reason, pause } = await this.#site(room.site).report(
        { code: room.code, max: room.max },
        this.#seats.size,
        play,
      );
      if (reason !== "ok") await this.#close(LIVE_CLOSE[reason], pause);
    } catch (error) {
      addPlay(this.#play, play);
      console.error(JSON.stringify({ event: "live_room_report_error", message: String(error) }));
    }
  }

  #played(now: number): void {
    const seconds = Math.min(QUIET_AFTER_SECONDS, (now - this.#playedAt) / 1_000);
    this.#playedAt = now;
    if (this.#seats.size) addPlay(this.#play, { roomSeconds: seconds, playerSeconds: seconds * this.#seats.size });
  }

  #seatOf(id: string): Seat | undefined {
    return [...this.#seats.values()].find((seat) => seat.id === id);
  }

  #isFull(): boolean {
    return this.#room !== undefined && this.#seats.size >= this.#room.max;
  }

  #ordered(): Seat[] {
    return [...this.#seats.values()].sort(
      (first, second) => first.joined - second.joined || first.id.localeCompare(second.id),
    );
  }

  #host(): string {
    return this.#ordered()[0]?.id ?? "";
  }

  #apply(request: LiveRoomRequest, seat: Seat, room: SavedRoom): void {
    if (request.t === "send") {
      this.#queue({ t: "msg", from: seat.id, d: request.d }, request.to ? { to: request.to } : { except: seat.id });
      return;
    }
    if (request.t === "me") {
      seat.value = request.v;
      this.#queue({ t: "me", id: seat.id, v: request.v }, { except: seat.id });
      return;
    }
    if (this.#set(room, request.k, request.v)) {
      this.#queue({ t: "set", k: request.k, v: request.v, by: seat.id });
      this.#save();
      return;
    }
    const current = Object.hasOwn(room.state, request.k) ? room.state[request.k] : null;
    this.#queue({ t: "set", k: request.k, v: current ?? null, by: seat.id }, { to: seat.id });
  }

  #set(room: SavedRoom, key: string, value: LiveValue): boolean {
    const known = Object.hasOwn(room.state, key);
    const before = known ? key.length + JSON.stringify(room.state[key]).length : 0;
    if (value === null) {
      delete room.state[key];
      this.#stateSize -= before;
      return true;
    }
    const size = this.#stateSize - before + key.length + JSON.stringify(value).length;
    if (size > LIVE_LIMITS.roomCharacters) return false;
    if (!known && Object.keys(room.state).length >= LIVE_LIMITS.roomKeys) return false;
    room.state[key] = value;
    this.#stateSize = size;
    return true;
  }

  #keep(socket: WebSocket, seat: Seat, now = Date.now()): void {
    this.#seats.set(socket, seat);
    this.#dirtySeats.delete(socket);
    this.#seatSavedAt.set(socket, now);
    socket.serializeAttachment(seat);
  }

  #keepSoon(socket: WebSocket, seat: Seat, now: number): void {
    this.#seats.set(socket, seat);
    const savedAt = this.#seatSavedAt.get(socket) ?? 0;
    if (now - savedAt >= SEAT_SAVE_INTERVAL_MS) {
      this.#keep(socket, seat, now);
      return;
    }
    this.#dirtySeats.add(socket);
    if (this.#savingSeats) return;
    const delay = Math.max(1, SEAT_SAVE_INTERVAL_MS - (now - savedAt));
    this.#savingSeats = setTimeout(() => this.#flushSeats(), delay);
  }

  #flushSeats(): void {
    clearTimeout(this.#savingSeats);
    this.#savingSeats = undefined;
    if (!this.#dirtySeats.size) return;
    const now = Date.now();
    const dirty = [...this.#dirtySeats];
    this.#dirtySeats.clear();
    for (const socket of dirty) {
      const seat = this.#seats.get(socket);
      if (seat) this.#keep(socket, seat, now);
    }
  }

  #giveUp(socket: WebSocket, seat: Seat): void {
    addPlay(this.#play, seat.play);
    this.#seats.delete(socket);
    this.#dirtySeats.delete(socket);
    this.#seatSavedAt.delete(socket);
    if (!this.#dirtySeats.size && this.#savingSeats) {
      clearTimeout(this.#savingSeats);
      this.#savingSeats = undefined;
    }
    socket.serializeAttachment(null);
  }

  #replace(socket: WebSocket): void {
    const seat = this.#seats.get(socket);
    if (seat) this.#giveUp(socket, seat);
    closeSocket(socket, LIVE_CLOSE.replaced);
  }

  async #leave(socket: WebSocket): Promise<void> {
    const seat = this.#seats.get(socket);
    const room = this.#room;
    if (!seat || !room) return;
    const now = Date.now();
    this.#played(now);
    this.#giveUp(socket, seat);
    this.#queue({ t: "leave", id: seat.id, host: this.#host() });
    this.#flush();
    if (this.#seats.size) await this.#report(room);
    else await this.#empty(room, now);
  }

  async #empty(room: SavedRoom, now: number): Promise<void> {
    room.emptySince = now;
    this.#store();
    await this.ctx.storage.setAlarm(now + EMPTY_ROOM_MS);
    await this.#report(room);
  }

  #queue(event: LiveRoomEvent, whom: Omit<Outgoing, "text"> = {}): void {
    this.#outgoing.push({ text: JSON.stringify(event), ...whom });
  }

  #flush(): void {
    clearTimeout(this.#sending);
    this.#sending = undefined;
    const outgoing = this.#outgoing;
    if (!outgoing.length) return;
    this.#outgoing = [];
    for (const [socket, { id }] of this.#seats) {
      let events = "";
      for (const { text, to, except } of outgoing)
        if (except !== id && (to === undefined || to === id)) events += events ? `,${text}` : text;
      if (events) sendText(socket, `[${events}]`);
    }
  }

  #save(): void {
    if (this.#saving) return;
    if (Date.now() - this.#savedAt >= SAVE_AT_ONCE_MS) this.#store();
    else this.#saving = setTimeout(() => this.#store(), SAVE_DELAY_MS);
  }

  #store(): void {
    clearTimeout(this.#saving);
    this.#saving = undefined;
    this.#savedAt = Date.now();
    if (this.#room) void this.ctx.storage.put(ROOM_KEY, this.#room);
  }
}

function player({ id, name, value }: Seat): LivePlayer {
  return { id, name, value };
}

function addPlay(total: LivePlay, more: LivePlay): void {
  total.roomSeconds += more.roomSeconds;
  total.playerSeconds += more.playerSeconds;
}
