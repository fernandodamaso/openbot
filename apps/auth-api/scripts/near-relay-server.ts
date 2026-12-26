import { isDynamicRecord, isNumber } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import {
  NearIntentsRelay,
  NearIntentsRelayError,
  nearIntentsRelayErrorResponse,
} from "../src/server/near-intents-relay";
import { migratedDatabase } from "../test/sqlite-d1";
import { sqliteD1 } from "./sqlite-d1";

const OWNER_HEADER = "x-e2e-owner";
const UNLIMITED = 1_000_000;

const upstream = process.env.NEAR_RELAY_E2E_UPSTREAM;
const partnerKey = process.env.NEAR_RELAY_E2E_PARTNER_KEY;
if (!upstream || !partnerKey) throw new Error("The relay server needs an upstream and a partner key.");

const database = migratedDatabase();

const state: { clock: number | null; ownerLimit: number; createLimit: number } = {
  clock: null,
  ownerLimit: UNLIMITED,
  createLimit: UNLIMITED,
};
const counts = new Map<string, number>();

function limiter(name: string, max: () => number): RateLimit {
  return {
    async limit({ key }) {
      const counted = `${name}:${key}`;
      const used = (counts.get(counted) ?? 0) + 1;
      counts.set(counted, used);
      return { success: used <= max() };
    },
  };
}

const relay = new NearIntentsRelay({
  database: sqliteD1(database),
  partnerKey,
  upstream,
  ownerLimiter: limiter("owner", () => state.ownerLimit),
  createLimiter: limiter("create", () => state.createLimit),
  now: () => state.clock ?? Date.now(),
});

async function control(request: Request): Promise<Response> {
  const body = await request.json();
  if (!isDynamicRecord(body)) return Response.json({ error: "invalid" }, { status: 400 });
  if (isNumber(body.clock) || body.clock === null) state.clock = body.clock;
  if (isNumber(body.ownerLimit)) state.ownerLimit = body.ownerLimit;
  if (isNumber(body.createLimit)) state.createLimit = body.createLimit;
  if (body.resetLimits === true) counts.clear();
  if (body.forgetIntents === true) database.exec("DELETE FROM near_wallet_intents");
  return Response.json({ ok: true });
}

function tables(): Response {
  return Response.json({
    agents: database.prepare("SELECT agent_id, owner, created_at FROM near_wallet_agents ORDER BY created_at").all(),
    intents: database.prepare("SELECT correlation_id, owner FROM near_wallet_intents ORDER BY created_at").all(),
    reservations: database.prepare("SELECT owner FROM near_wallet_reservations").all(),
  });
}

function relayed(request: Request): Promise<Response> {
  const owner = request.headers.get(OWNER_HEADER);
  if (!owner)
    return Promise.resolve(
      nearIntentsRelayErrorResponse(
        new NearIntentsRelayError(401, "unauthorized", "Sign in to use the crypto wallet."),
      ),
    );
  return Effect.runPromise(
    relay
      .handle(request, { kind: "user", userId: owner })
      .pipe(Effect.catchTag("NearIntentsRelayError", (error) => Effect.succeed(nearIntentsRelayErrorResponse(error)))),
  );
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/__control" && request.method === "POST") return control(request);
    if (url.pathname === "/__tables") return tables();
    return relayed(request);
  },
});
process.stdout.write(`${JSON.stringify({ port: server.port })}\n`);
process.on("SIGTERM", () => {
  server.stop(true);
  database.close();
  process.exit(0);
});
