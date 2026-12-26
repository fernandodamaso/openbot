import { watchTicketProofMessage } from "@openbot/contracts/signal-protocol/watch-relay";
import { Schema } from "effect";
import { type DevWorker, parsedBody } from "./wrangler-dev-harness.ts";

const WATCH_HOST_ID = "truth-probe-host";
const decodeEmailStarted = Schema.decodeUnknownSync(
  Schema.Struct({ challengeId: Schema.NonEmptyString, developmentCode: Schema.NonEmptyString }),
);
const decodeSessionToken = Schema.decodeUnknownSync(Schema.Struct({ sessionToken: Schema.NonEmptyString }));
const decodeMe = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.NonEmptyString }));
const decodeAccessToken = Schema.decodeUnknownSync(Schema.Struct({ accessToken: Schema.NonEmptyString }));
const decodeWatch = Schema.decodeUnknownSync(
  Schema.Struct({ watchSessionId: Schema.NonEmptyString, token: Schema.NonEmptyString }),
);
const decodeModes = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ request: Schema.NullOr(Schema.String), global: Schema.NullOr(Schema.String) })),
);
export const decodeSqlResults = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Array(Schema.Record(Schema.String, Schema.Json)))),
);

export async function expectMode(worker: DevWorker, path: string, mode: string): Promise<void> {
  const modes = decodeModes(await (await fetch(`${worker.origin}${path}`)).text());
  if (modes.request !== mode || modes.global !== mode) throw new Error(`The Worker did not take mode ${mode}.`);
}

export async function request(
  worker: DevWorker,
  path: string,
  init: { method?: string; token?: string; json?: Schema.Json; continent?: string } = {},
): Promise<{ status: number; body: Schema.Json }> {
  const headers = new Headers();
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  if (init.continent) headers.set("x-probe-continent", init.continent);
  if (init.json !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(`${worker.origin}${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? null : parsedBody(text) };
}

export async function requestEmailCode(worker: DevWorker, email: string) {
  const response = await request(worker, "/v1/auth/email/start", { method: "POST", json: { email } });
  if (response.status !== 200) throw new Error(`The email sign-in did not start: ${JSON.stringify(response)}`);
  return decodeEmailStarted(response.body);
}

type EmailCode = Awaited<ReturnType<typeof requestEmailCode>>;

export async function verifyEmailCode(worker: DevWorker, started: EmailCode) {
  const verified = await request(worker, "/v1/auth/email/verify", {
    method: "POST",
    json: { challengeId: started.challengeId, code: started.developmentCode },
  });
  const token = decodeSessionToken(verified.body).sessionToken;
  const me = decodeMe((await request(worker, "/v1/me", { token })).body);
  return { token, userId: me.id };
}

export async function verifyMobileEmailCode(worker: DevWorker, started: EmailCode, deviceName: string) {
  const verified = await request(worker, "/v1/mobile-auth/email/verify", {
    method: "POST",
    json: {
      challengeId: started.challengeId,
      code: started.developmentCode,
      deviceId: crypto.randomUUID(),
      deviceName,
      platform: "ios",
    },
  });
  return decodeSessionToken(verified.body).sessionToken;
}

export async function accessToken(worker: DevWorker, sessionToken: string): Promise<string> {
  const response = await request(worker, "/v1/auth/access-token", { method: "POST", token: sessionToken });
  if (response.status !== 200) throw new Error(`No access token: ${JSON.stringify(response)}`);
  return decodeAccessToken(response.body).accessToken;
}

export interface WatchKey {
  publicKey: string;
  privateKey: CryptoKey;
}

export async function watchKey(): Promise<WatchKey> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  return { publicKey: Buffer.from(raw).toString("base64url"), privateKey: pair.privateKey };
}

export async function pairWatch(worker: DevWorker, mobileToken: string, key: WatchKey) {
  const response = await request(worker, "/v2/remote/watch/sessions/", {
    method: "POST",
    token: mobileToken,
    json: { publicKey: key.publicKey },
  });
  if (response.status !== 201) throw new Error(`The watch did not pair: ${JSON.stringify(response)}`);
  return decodeWatch(response.body);
}

export async function watchTicket(
  worker: DevWorker,
  watch: { watchSessionId: string; token: string },
  key: WatchKey,
  hostId = WATCH_HOST_ID,
) {
  const ts = Date.now();
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key.privateKey,
    new TextEncoder().encode(watchTicketProofMessage(watch.watchSessionId, hostId, ts)),
  );
  return await request(worker, "/v2/remote/watch/ticket", {
    method: "POST",
    token: watch.token,
    json: { hostId, ts, proof: Buffer.from(signature).toString("base64url") },
  });
}
