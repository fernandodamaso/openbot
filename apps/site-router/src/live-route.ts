import {
  decodeLiveAppConfig,
  isLiveToken,
  LIVE_APP_PATH,
  LIVE_CLOSE,
  LIVE_PAUSE_FILE,
  type LiveAppConfig,
  liveRoomCode,
} from "@openbot/contracts/live-apps";

export const LIVE_HEADERS = {
  owner: "X-OpenBot-Live-Owner",
  visitor: "X-OpenBot-Live-Visitor",
  site: "X-OpenBot-Live-Site",
  siteId: "X-OpenBot-Live-Site-Id",
  account: "X-OpenBot-Live-Account",
  creditCap: "X-OpenBot-Live-Credit-Cap",
  closed: "X-OpenBot-Live-Closed",
  opens: "X-OpenBot-Live-Opens",
} as const;

export interface LiveRouteMeta {
  account?: string | undefined;
  siteId?: string | undefined;
  liveCreditCap?: number | undefined;
}

export interface LivePause {
  askAgainAt: number;
  opensAt: number;
}

interface LiveObjects {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): { fetch(request: Request): Promise<Response> };
}

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface LiveBindings {
  LIVE_VISITOR_RATE?: RateLimiter;
  LIVE_APP_RATE?: RateLimiter;
  LIVE_ENABLED?: string;
  LIVE_SITES?: LiveObjects;
  LIVE_ROOMS?: LiveObjects;
}

const VISITOR_METHODS: Readonly<Record<string, readonly string[]>> = {
  answers: ["POST"],
  shared: ["GET", "POST"],
  "shared/live": ["GET"],
  scores: ["GET", "POST"],
  room: ["GET"],
  qr: ["GET"],
  [LIVE_PAUSE_FILE]: ["GET"],
};
const SOCKETS: ReadonlySet<string> = new Set(["room", "shared/live"]);
const OWNER_METHODS: Readonly<Record<string, readonly string[]>> = {
  owner: ["DELETE"],
  "owner/answers": ["GET"],
  "owner/received": ["POST"],
  "owner/data": ["GET"],
  "owner/reset": ["POST"],
};
const BODY_LIMIT = 48_000;
const KNOWN_CONFIGS = 500;
const KNOWN_CLOSED = 5_000;
const KNOWN_WITHOUT_DATA_MS = 60_000;
const configs = new Map<string, LiveAppConfig>();
const closedApps = new Map<string, LivePause & { cap: number }>();
const withoutData = new Map<string, number>();

export function isLivePath(pathname: string): boolean {
  return pathname.startsWith(LIVE_APP_PATH);
}

export function isLiveOwnerPath(pathname: string): boolean {
  return Object.hasOwn(OWNER_METHODS, pathname.slice(LIVE_APP_PATH.length));
}

export function liveRefusal(status: number, reason: string, pause?: LivePause): Response {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (pause?.askAgainAt) headers.set(LIVE_HEADERS.closed, String(pause.askAgainAt));
  if (!pause?.opensAt) return Response.json({ reason }, { status, headers });
  headers.set(LIVE_HEADERS.opens, String(pause.opensAt));
  return Response.json({ reason, opensAt: pause.opensAt }, { status, headers });
}

export function knownLiveConfig(key: string): LiveAppConfig | undefined {
  return configs.get(key);
}

export function rememberLiveConfig(key: string, value: unknown): LiveAppConfig | null {
  const config = decodeLiveAppConfig(value);
  if (!config) return null;
  const oldest = configs.size >= KNOWN_CONFIGS ? configs.keys().next().value : undefined;
  if (oldest !== undefined) configs.delete(oldest);
  configs.set(key, config);
  return config;
}

export function visitorAddress(request: Request): string {
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!address.includes(":")) return address;
  const [start = "", end] = address.split("::");
  const first = start.split(":").filter(Boolean);
  const last = end === undefined ? [] : end.split(":").filter(Boolean);
  const zeros = end === undefined ? 0 : Math.max(0, 8 - first.length - last.length);
  return [...first, ...Array<string>(zeros).fill("0"), ...last].slice(0, 4).join(":");
}

async function visitorId(address: string, hostname: string): Promise<string> {
  return (await fullHash(`${hostname}\n${address}`)).slice(0, 16);
}

export async function fullHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function isWithinRate(limiter: RateLimiter | undefined, key: string): Promise<boolean> {
  if (!limiter) return true;
  try {
    return (await limiter.limit({ key })).success;
  } catch {
    return true;
  }
}

function knownPause(hostname: string, creditCap: number): LivePause | undefined {
  const pause = closedApps.get(hostname);
  if (pause && pause.askAgainAt > Date.now() && creditCap <= pause.cap) return pause;
  closedApps.delete(hostname);
  return undefined;
}

function rememberClosed(hostname: string, response: Response, creditCap: number): void {
  const askAgainAt = Number(response.headers.get(LIVE_HEADERS.closed));
  if (!askAgainAt) return;
  if (closedApps.size >= KNOWN_CLOSED) closedApps.clear();
  closedApps.set(hostname, { askAgainAt, opensAt: Number(response.headers.get(LIVE_HEADERS.opens)), cap: creditCap });
}

function isWithoutData(hostname: string): boolean {
  if ((withoutData.get(hostname) ?? 0) > Date.now()) return true;
  withoutData.delete(hostname);
  return false;
}

function rememberWithoutData(hostname: string): void {
  if (withoutData.size >= KNOWN_CLOSED) withoutData.clear();
  withoutData.set(hostname, Date.now() + KNOWN_WITHOUT_DATA_MS);
}

async function limitedText(request: Request): Promise<string | null> {
  if (Number(request.headers.get("Content-Length") ?? 0) > BODY_LIMIT) return null;
  if (!request.body) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > BODY_LIMIT) return null;
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

const SOCKET_REFUSALS: ReadonlyMap<unknown, number> = new Map(
  (["full", "limit", "ended", "missing"] as const).map((reason) => [reason, LIVE_CLOSE[reason]]),
);

async function socketAnswer(response: Response): Promise<Response> {
  if (response.status === 101) return response;
  const { reason, opensAt } = await response.json<{ reason?: unknown; opensAt?: unknown }>();
  const code = SOCKET_REFUSALS.get(reason);
  if (!code) return liveRefusal(response.status, "failed");
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(code, typeof opensAt === "number" ? String(opensAt) : "");
  return new Response(null, { status: 101, webSocket: client });
}

export async function hasOwnerKey(request: Request, ownerKeyHash: string): Promise<boolean> {
  const key = /^Bearer (\S{20,200})$/u.exec(request.headers.get("Authorization") ?? "")?.[1];
  return !!key && (await fullHash(key)) === ownerKeyHash;
}

function isOwnPage(request: Request, url: URL): boolean {
  return request.headers.get("Origin") === url.origin;
}

export async function liveResponse(
  request: Request,
  env: LiveBindings,
  url: URL,
  config: LiveAppConfig | null,
  meta?: LiveRouteMeta,
): Promise<Response> {
  const { LIVE_SITES: sites, LIVE_ROOMS: rooms } = env;
  const path = url.pathname.slice(LIVE_APP_PATH.length);
  const owner = Object.hasOwn(OWNER_METHODS, path);
  if ((env.LIVE_ENABLED !== "true" && !owner) || !sites || !rooms) return liveRefusal(503, "failed");
  const methods = owner
    ? OWNER_METHODS[path]
    : Object.hasOwn(VISITOR_METHODS, path)
      ? VISITOR_METHODS[path]
      : undefined;
  if (!methods) return liveRefusal(404, "missing");
  if (!methods.includes(request.method)) return liveRefusal(405, "failed");
  if (!owner && !config) return liveRefusal(404, "missing");
  const socket = SOCKETS.has(path);
  if (socket && request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return liveRefusal(426, "failed");
  if (!owner && (socket || request.method !== "GET") && !isOwnPage(request, url)) return liveRefusal(403, "failed");
  if (owner && config && !(await hasOwnerKey(request, config.ownerKeyHash))) return liveRefusal(401, "failed");
  const hostname = url.hostname.toLowerCase();
  const address = visitorAddress(request);
  const creditCap = meta?.liveCreditCap ?? 0;
  const pause = owner || path === LIVE_PAUSE_FILE ? undefined : knownPause(hostname, creditCap);
  const allowed =
    !pause &&
    (await isWithinRate(env.LIVE_VISITOR_RATE, `${owner ? "owner" : "visitor"}:${hostname}:${address}`)) &&
    (await isWithinRate(env.LIVE_APP_RATE, `${owner ? "owner" : "visitor"}:${hostname}`));
  if (!allowed) return socket ? socketAnswer(liveRefusal(429, "limit", pause)) : liveRefusal(429, "limit", pause);
  if (owner && !config && isWithoutData(hostname)) return liveRefusal(404, "missing");
  if (path === LIVE_PAUSE_FILE) return (await import("./live-pause")).livePauseScript(request);
  if (path === "qr") return (await import("./live-qr")).liveQrPicture(url) ?? liveRefusal(400, "missing");
  const headers = new Headers({ [LIVE_HEADERS.site]: hostname });
  if (socket) headers.set("Upgrade", "websocket");
  if (owner) headers.set("Authorization", request.headers.get("Authorization") ?? "");
  else headers.set(LIVE_HEADERS.visitor, await visitorId(address, hostname));
  if (config && !owner) headers.set(LIVE_HEADERS.owner, config.ownerKeyHash);
  if (meta?.account) headers.set(LIVE_HEADERS.account, meta.account);
  if (meta?.siteId) headers.set(LIVE_HEADERS.siteId, meta.siteId);
  headers.set(LIVE_HEADERS.creditCap, String(creditCap));
  let body: string | undefined;
  if (request.method === "POST") {
    const text = await limitedText(request);
    if (text === null) return liveRefusal(413, "large");
    body = text;
  }
  const forwarded = new Request(url, { method: request.method, headers, ...(body === undefined ? {} : { body }) });
  const response =
    path === "room"
      ? await openRoom(url, headers, sites.get(sites.idFromName(hostname)), rooms)
      : await sites.get(sites.idFromName(hostname)).fetch(forwarded);
  rememberClosed(hostname, response, creditCap);
  if (owner && !config && response.status === 404) rememberWithoutData(hostname);
  return socket ? socketAnswer(response) : response;
}

async function openRoom(
  url: URL,
  headers: Headers,
  site: ReturnType<LiveObjects["get"]>,
  rooms: LiveObjects,
): Promise<Response> {
  if (!isLiveToken(url.searchParams.get("token"))) return liveRefusal(400, "failed");
  let code = liveRoomCode(url.searchParams.get("code"));
  if (!code) {
    if (url.searchParams.get("code")) return liveRefusal(400, "missing");
    const found = await site.fetch(new Request(url, { headers }));
    if (found.status !== 200) return found;
    code = liveRoomCode(await found.text());
    if (!code) return liveRefusal(502, "failed");
    url.searchParams.set("code", code);
  }
  return rooms.get(rooms.idFromName(`${url.hostname.toLowerCase()}/${code}`)).fetch(new Request(url, { headers }));
}
