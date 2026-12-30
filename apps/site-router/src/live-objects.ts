import type { SiteRouterEnv } from "./index";
import type { LiveBudget } from "./live-budget";
import type { LiveRoom } from "./live-room";
import { fullHash, LIVE_HEADERS, type LivePause } from "./live-route";
import type { LiveSite } from "./live-site";

export interface LiveEnv extends Pick<SiteRouterEnv, "SITES"> {
  LIVE_SITES: DurableObjectNamespace<LiveSite>;
  LIVE_ROOMS: DurableObjectNamespace<LiveRoom>;
  LIVE_BUDGET: DurableObjectNamespace<LiveBudget>;
  LIVE_ENABLED?: string;
  LIVE_BUDGET_ALL?: string;
  LIVE_BUDGET_ACCOUNT?: string;
  ACCOUNT_ORIGIN?: string;
  LIVE_CREDITS_SECRET?: string;
}

export interface LiveAdmission {
  reason: "ok" | "limit" | "ended";
  pause?: LivePause | undefined;
}

export interface LiveVisit {
  site: string;
  siteId: string | null;
  owner: string;
  account: string | null;
  creditCap: number;
  visitor: string;
}

export interface LivePlay {
  roomSeconds: number;
  playerSeconds: number;
}

export function liveVisit(headers: Headers): LiveVisit | null {
  const site = headers.get(LIVE_HEADERS.site);
  const owner = headers.get(LIVE_HEADERS.owner);
  const visitor = headers.get(LIVE_HEADERS.visitor);
  if (!site || !owner || !visitor) return null;
  const rawCap = Number(headers.get(LIVE_HEADERS.creditCap) ?? "0");
  const creditCap = Number.isFinite(rawCap) && rawCap > 0 ? Math.trunc(rawCap) : 0;
  return {
    site,
    siteId: headers.get(LIVE_HEADERS.siteId),
    owner,
    visitor,
    account: headers.get(LIVE_HEADERS.account),
    creditCap,
  };
}

export interface LiveRoomPlace {
  code: string;
  max: number;
}

export class Allowance {
  readonly #perSecond: number;
  readonly #burst: number;
  #left: number;
  #at = 0;

  constructor(perSecond: number, burst: number) {
    this.#perSecond = perSecond;
    this.#burst = burst;
    this.#left = burst;
  }

  take(now: number): boolean {
    this.#left = Math.min(this.#burst, this.#left + ((now - this.#at) / 1_000) * this.#perSecond);
    this.#at = now;
    if (this.#left < 1) return false;
    this.#left -= 1;
    return true;
  }
}

export async function shortHash(text: string): Promise<string> {
  return (await fullHash(text)).slice(0, 12);
}

export function acceptedSocket(client: WebSocket): Response {
  return new Response(null, { status: 101, webSocket: client });
}

export function closeSocket(socket: WebSocket, code: number, pause?: LivePause): void {
  try {
    socket.close(code, pause?.opensAt ? String(pause.opensAt) : "");
  } catch {
    return;
  }
}

export function sendText(socket: WebSocket, text: string): void {
  try {
    socket.send(text);
  } catch {
    return;
  }
}
