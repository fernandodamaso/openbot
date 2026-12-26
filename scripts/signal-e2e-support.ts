import { type ChildProcess, spawn } from "node:child_process";
import { createHmac, generateKeyPairSync, randomUUID } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { resolve as resolvePath } from "node:path";
import { REMOTE_TICKET_PROTOCOL_VERSION, type RemoteRole } from "@openbot/contracts/signal-protocol/ticket";
import type { Logger } from "@openbot/logging";
import { exportJWK, type JWTPayload, SignJWT } from "jose";

export interface SignalCheck {
  name: string;
  passed: boolean;
  evidence: string;
}

export function signalChecks(checks: SignalCheck[], logger: Pick<Logger, "info" | "error">) {
  const record = (name: string, passed: boolean, evidence: string) => {
    checks.push({ name, passed, evidence });
    if (passed) logger.info(`PASS ${name}`);
    else logger.error(`FAIL ${name}: ${evidence}`);
  };
  const check = async (name: string, run: () => Promise<string>) => {
    try {
      record(name, true, await run());
    } catch (error) {
      record(name, false, error instanceof Error ? error.message : String(error));
    }
  };
  return { record, check };
}

export function expect(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export async function until(
  condition: () => boolean | Promise<boolean>,
  label: string,
  timeoutMs = 20_000,
  intervalMs = 25,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}.`);
    await new Promise((wake) => setTimeout(wake, intervalMs));
  }
}

export function withDeadline<T>(promise: Promise<T>, label: string, timeoutMs = 20_000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`Timed out: ${label}.`)), timeoutMs)),
  ]);
}

export interface SignalPeer {
  socket: WebSocket;
  frames: string[];
  closed: Promise<number>;
  next(predicate: (frame: string) => boolean, label: string): Promise<string>;
}

export function connectSignalPeer(
  url: string,
  waitMs = 20_000,
  onFrame?: (frame: string) => void,
): Promise<SignalPeer> {
  return new Promise((resolvePeer, reject) => {
    const socket = new WebSocket(url);
    const frames: string[] = [];
    const waiters: Array<{ predicate: (frame: string) => boolean; resolve: (frame: string) => void }> = [];
    const closed = new Promise<number>((resolveClose) =>
      socket.addEventListener("close", (event) => resolveClose(event.code)),
    );
    socket.addEventListener("message", (event) => {
      const frame = event.data instanceof ArrayBuffer ? Buffer.from(event.data).toString() : String(event.data);
      frames.push(frame);
      onFrame?.(frame);
      for (const waiter of waiters.splice(0)) {
        if (waiter.predicate(frame)) waiter.resolve(frame);
        else waiters.push(waiter);
      }
    });
    socket.addEventListener("error", () => reject(new Error("The WebSocket failed.")));
    socket.addEventListener("open", () =>
      resolvePeer({
        socket,
        frames,
        closed,
        next: (predicate, label) => {
          const seen = frames.find(predicate);
          if (seen) return Promise.resolve(seen);
          return new Promise((resolveFrame, rejectFrame) => {
            const timer = setTimeout(() => rejectFrame(new Error(`No frame: ${label}.`)), waitMs);
            waiters.push({
              predicate,
              resolve: (frame) => {
                clearTimeout(timer);
                resolveFrame(frame);
              },
            });
          });
        },
      }),
    );
  });
}

export async function waitForSignalReady(
  signal: { name: string; url: string; child: ChildProcess; exitDetail?: () => string },
  retryMs = 100,
  request: (url: string) => Promise<{ ok: boolean }> = fetch,
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (signal.child.exitCode !== null)
      throw new Error(`${signal.name} exited with code ${signal.child.exitCode}${signal.exitDetail?.() ?? ""}.`);
    const ready = await request(signal.url).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) return;
    await new Promise((wake) => setTimeout(wake, retryMs));
  }
  throw new Error(`${signal.name} did not become ready.`);
}

export function hmac(secret: string, text: string): string {
  return createHmac("sha256", secret).update(text).digest("base64url");
}

const bindLoopback = (socket: Socket): Promise<Socket> =>
  new Promise((resolve) => socket.bind(0, "127.0.0.1", () => resolve(socket)));

export function startTurnServer(): Promise<Socket> {
  const socket = createSocket("udp4");
  socket.on("message", (request, sender) => {
    if (request.length < 20 || request.readUInt32BE(4) !== 0x2112a442) return;
    const header = Buffer.alloc(20);
    header.writeUInt16BE(request.readUInt16BE(0) | 0x0100, 0);
    request.copy(header, 4, 4, 20);
    socket.send(header, sender.port, sender.address);
  });
  return bindLoopback(socket);
}

export function startEntryDns(entryHost: string, address: () => string): Promise<Socket> {
  const socket = createSocket("udp4");
  socket.on("message", (query, sender) => {
    if (query.length < 12) return;
    const labels: string[] = [];
    let offset = 12;
    while (offset < query.length && query[offset] !== 0) {
      const length = query[offset] ?? 0;
      labels.push(query.subarray(offset + 1, offset + 1 + length).toString());
      offset += 1 + length;
    }
    const questionEnd = offset + 5;
    if (questionEnd > query.length) return;
    const matches = labels.join(".").toLowerCase() === entryHost && query.readUInt16BE(offset + 1) === 1;
    const header = Buffer.alloc(12);
    query.copy(header, 0, 0, 2);
    header.writeUInt16BE(matches ? 0x8180 : 0x8183, 2);
    header.writeUInt16BE(1, 4);
    header.writeUInt16BE(matches ? 1 : 0, 6);
    const answer = matches
      ? Buffer.concat([
          Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4]),
          Buffer.from(address().split(".").map(Number)),
        ])
      : Buffer.alloc(0);
    socket.send(Buffer.concat([header, query.subarray(12, questionEnd), answer]), sender.port, sender.address);
  });
  return bindLoopback(socket);
}

export async function ticketSigner(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: "ES256", use: "sig" };
  const sign = async (claims: JWTPayload, audience: string, issuedAt?: number, key = privateKey) => {
    const now = Math.floor(Date.now() / 1_000);
    return new SignJWT(claims)
      .setProtectedHeader({ alg: "ES256", kid })
      .setAudience(audience)
      .setIssuedAt(issuedAt ?? now - 5)
      .setExpirationTime(now + 300)
      .sign(key);
  };
  return { publicJwk, sign };
}

export interface SignalSession {
  hostId: string;
  userId: string;
  membershipId: string;
  role: RemoteRole;
  clientPublicKey?: string;
}

export function sessionClaims(sessionId: string, session: SignalSession) {
  const { hostId, userId, membershipId, role, clientPublicKey } = session;
  return {
    jti: randomUUID(),
    sessionId,
    hostId,
    userId,
    membershipId,
    role,
    authEpoch: 1,
    protocolMinimum: REMOTE_TICKET_PROTOCOL_VERSION,
    protocolMaximum: REMOTE_TICKET_PROTOCOL_VERSION,
    sessionExpiresAt: Math.floor(Date.now() / 1_000) + 86_400,
    ...(clientPublicKey ? { clientPublicKey } : {}),
  };
}

export function spawnSignal(
  env: Record<string, string | undefined>,
  onOutput: (text: string) => void,
  bunArguments: string[] = [],
): ChildProcess {
  const cwd = resolvePath(import.meta.dirname, "../remote/api");
  const child = spawn("bun", [...bunArguments, resolvePath(cwd, "src/index.ts")], {
    cwd,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      REMOTE_SIGNAL_HOST: "127.0.0.1",
      REMOTE_HEALTH_HOST: "127.0.0.1",
      REMOTE_TLS_DISABLED: "true",
      TURN_HOST: "127.0.0.1",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => onOutput(chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => onOutput(chunk.toString()));
  return child;
}

export async function signalMetrics(healthPort: number, token: string): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${healthPort}/metrics`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.text();
}

export function metricValue(page: string, name: string): number {
  const line = page.split("\n").find((value) => value.startsWith(`${name} `));
  return line ? Number(line.slice(name.length + 1)) : Number.NaN;
}

export async function waitForEntryState(
  home: { id: string; healthPort: number; child: ChildProcess },
  token: string,
  isEntry: boolean,
  exitDetail: () => string = () => "",
): Promise<void> {
  await until(
    async () => {
      if (home.child.exitCode !== null)
        throw new Error(`Signal ${home.id} exited with code ${home.child.exitCode}${exitDetail()}.`);
      const ready = await fetch(`http://127.0.0.1:${home.healthPort}/health/ready`).then(
        (response) => response.ok,
        () => false,
      );
      if (!ready) return false;
      const page = await signalMetrics(home.healthPort, token).catch(() => "");
      return metricValue(page, `openbot_remote_signal_entry{signal="${home.id}"}`) === (isEntry ? 1 : 0);
    },
    `Signal ${home.id} entry state ${isEntry}`,
    30_000,
  );
}
