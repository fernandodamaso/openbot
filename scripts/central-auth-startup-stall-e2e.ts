import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { REMOTE_TICKET_AUDIENCE } from "@openbot/contracts/signal-protocol/ticket";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { CentralAuthManager } from "../src/main/central-auth-manager";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "central-auth-startup-stall-e2e");
const STARTUP_WINDOW_MS = 1_000;
const REQUEST_TIMEOUT_MS = 300;
const BLOCK_MS = 2_000;
const KEY_RETRY_LIMIT_MS = 15_000;
const SHUTDOWN_LIMIT_MS = 1_000;

const requests: string[] = [];
const server = createServer((request, response) => {
  requests.push(request.url ?? "");
  const answer = () => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ status: "ok" }));
  };
  if (requests.length > 1) return answer();
  const blockedUntil = Date.now() + BLOCK_MS;
  while (Date.now() < blockedUntil) {}
  setTimeout(answer, 100);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
assert.ok(address && typeof address === "object");
const root = await mkdtemp(join(tmpdir(), "openbot-central-auth-stall-"));

type KeyAnswer = "stall" | "fail" | "refuse" | "ok";

async function startKeyService(answers: KeyAnswer[]) {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "key-1", alg: "ES256", use: "sig" };
  const answered: KeyAnswer[] = [];
  const waiting = new Map<number, () => void>();
  const service = createServer((request, response) => {
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.url === "/.well-known/jwks.json") {
      const answer = answers[answered.length] ?? "ok";
      answered.push(answer);
      if (answer === "ok") json(200, { keys: [jwk] });
      if (answer === "fail") json(503, { error: "unavailable" });
      if (answer === "refuse") json(403, { error: "forbidden" });
      waiting.get(answered.length)?.();
    } else if (request.url?.endsWith("/ticket")) {
      json(200, { ticket: "host-ticket", signalUrl: "ws://127.0.0.1:9/v1/signal", expiresAt: Date.now() + 60_000 });
    } else json(200, { id: "user-1", email: "user@example.test", name: "User", avatarUrl: null });
  });
  await new Promise<void>((done) => service.listen(0, "127.0.0.1", done));
  const bound = service.address();
  assert.ok(bound && typeof bound === "object");
  const hostId = randomUUID();
  const storagePath = join(root, `${hostId}.bin`);
  const session = {
    version: 2,
    sessionToken: randomBytes(24).toString("base64url"),
    teamHostTokens: { [hostId]: randomBytes(32).toString("base64url") },
  };
  await writeFile(storagePath, Buffer.from(JSON.stringify(session)).toString("base64"));
  const manager = new CentralAuthManager({
    apiUrl: `http://127.0.0.1:${bound.port}`,
    storagePath,
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString(),
  });
  await runCauseEffect(manager.initialize());
  const claims = {
    sessionId: randomUUID(),
    hostId,
    userId: "user-1",
    membershipId: "member-1",
    role: "owner",
    authEpoch: 1,
    sessionExpiresAt: Math.floor(Date.now() / 1_000) + 3_600,
    clientPublicKey: "client-key",
  };
  const ticket = await new SignJWT(claims)
    .setProtectedHeader({ alg: "ES256", kid: "key-1" })
    .setAudience(REMOTE_TICKET_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(privateKey);
  return {
    answered,
    publish: () => runCauseEffect(manager.issueRemoteHostTicket(hostId, {})),
    signIn: () => runCauseEffect(manager.verifyRemoteSessionTicket(ticket)),
    dispose: () => runCauseEffect(manager.dispose()),
    close: () => {
      service.close();
      service.closeAllConnections();
    },
    downloads: (count: number) =>
      new Promise<void>((done, reject) => {
        if (answered.length >= count) return done();
        const limit = setTimeout(
          () => reject(new Error(`expected ${count} key downloads, saw ${answered.length}`)),
          KEY_RETRY_LIMIT_MS,
        );
        waiting.set(count, () => {
          clearTimeout(limit);
          done();
        });
      }),
  };
}

async function withKeyService<T>(
  answers: KeyAnswer[],
  run: (service: Awaited<ReturnType<typeof startKeyService>>) => Promise<T>,
): Promise<T> {
  const service = await startKeyService(answers);
  try {
    return await run(service);
  } finally {
    await service.dispose();
    service.close();
  }
}

const keyCases = () =>
  Promise.all([
    withKeyService(["fail"], async (service) => {
      await service.publish();
      await service.downloads(2);
      await service.signIn();
      await service.publish();
      await service.signIn();
      assert.deepEqual(service.answered, ["fail", "ok"], "the background retry must give the keys to the sign-in");
      return { name: "a failed download is retried before the first sign-in", downloads: service.answered };
    }),
    withKeyService(["fail"], async (service) => {
      await service.publish();
      await service.downloads(1);
      await service.signIn();
      assert.deepEqual(service.answered, ["fail", "ok"], "a sign-in must not wait for the retry delay");
      return { name: "a sign-in downloads at once after a failed download", downloads: service.answered };
    }),
    withKeyService(["refuse"], async (service) => {
      await service.publish();
      await service.downloads(1);
      await service.signIn();
      return { name: "a refused download does not stop a later sign-in", downloads: service.answered };
    }),
    withKeyService(["stall"], async (service) => {
      await service.publish();
      await service.downloads(1);
      const started = performance.now();
      await service.dispose();
      const shutdownMs = Math.round(performance.now() - started);
      assert.ok(shutdownMs < SHUTDOWN_LIMIT_MS, `the shutdown waited ${shutdownMs} ms for the key download`);
      return { name: "a stalled download does not hold the shutdown", downloads: service.answered, shutdownMs };
    }),
  ]);

let passed = false;
let ticketKeys: Awaited<ReturnType<typeof keyCases>> | undefined;
let error: string | undefined;
let status: string | undefined;
try {
  const auth = new CentralAuthManager({
    apiUrl: `http://127.0.0.1:${address.port}`,
    storagePath: join(root, "session.bin"),
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString(),
    startupRetryWindowMs: STARTUP_WINDOW_MS,
    startupRequestTimeoutMs: REQUEST_TIMEOUT_MS,
    startupRetryDelaysMs: [50],
  });
  status = (await runCauseEffect(auth.initialize())).status;
  await runCauseEffect(auth.dispose());
  assert.equal(status, "signed_out");
  assert.ok(requests.length >= 2, `expected a retry after the block, saw ${requests.length} request(s)`);
  assert.ok(requests.every((url) => url === "/health/live"));
  ticketKeys = await keyCases();
  passed = true;
} catch (cause) {
  error = cause instanceof Error ? cause.message : String(cause);
} finally {
  server.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(
    join(OUT, "report.json"),
    `${JSON.stringify({ passed, status, requests, ticketKeys, error }, null, 2)}\n`,
  );
  process.stdout.write(
    `${passed ? "PASS" : "FAIL"}${error ? `: ${error}` : ""}: report in ${join(OUT, "report.json")}\n`,
  );
  if (!passed) process.exitCode = 1;
}
