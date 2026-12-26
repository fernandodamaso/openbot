import type { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import type { BillingService } from "../src/server/billing-service";
import { HostedServerService } from "../src/server/hosted-server-service";
import { sqliteD1 } from "./sqlite-d1";

export const WEBHOOK_SECRET = "webhook-secret";

export async function signedWebhook(deliveryId: string, at: number, body: string) {
  const timestamp = String(Math.floor(at / 1000));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${deliveryId}.${timestamp}.${body}`));
  return { deliveryId, timestamp, signature: `v1=${Buffer.from(digest).toString("hex")}`, body };
}

export function hostedServiceUnderTest(options: {
  database: DatabaseSync;
  fetch: (input: string, init: RequestInit) => Promise<Response>;
  clock: { now: number };
  billing: BillingService;
}) {
  const removed: string[] = [];
  const work: Promise<void>[] = [];
  const service = new HostedServerService(
    {
      DB: sqliteD1(options.database),
      HOSTED_SERVERS_ENABLED: "true",
      BOAT_API_KEY: "boat-key",
      BOAT_WEBHOOK_SECRET: WEBHOOK_SECRET,
      HOSTED_SERVER_TEMPLATE: "tpl_1",
      REMOTE_TICKET_PRIVATE_JWK: JSON.stringify({ kty: "EC", crv: "P-256", d: "private-value-of-the-test-key" }),
    },
    {
      fetch: options.fetch,
      now: () => options.clock.now,
      billing: options.billing,
      removeHost: (_ownerUserId, hostId) =>
        Effect.sync(() => {
          removed.push(hostId);
        }),
      schedule: (effect) => work.push(Effect.runPromise(effect)),
    },
  );
  const tick = async (at: number) => {
    options.clock.now = at;
    const result = await Effect.runPromise(service.tick(at));
    await Promise.all(work.splice(0));
    return result;
  };
  return { service, removed, work, tick };
}
