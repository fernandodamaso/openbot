import { Effect } from "effect";
import { APNS_PROVIDER_TOKEN_OBJECT_NAME, apnsProviderTokenSource } from "../src/server/apns-provider-token";
import { ApnsProviderToken, type ApnsProviderTokenValue } from "../src/server/apns-provider-token-object";
import { ApnsRelaySender } from "../src/server/live-activity-relay";
import type { WorkerBindings } from "../src/server/types";
import { measuredRowsWritten, measureSqlRows } from "./measured-account-live";

const OFFSET_KEY = "probe:offset-seconds";

export class ClockedApnsProviderToken extends ApnsProviderToken {
  constructor(ctx: DurableObjectState, env: WorkerBindings) {
    measureSqlRows(ctx);
    super(ctx, env);
  }

  protected override now(): number {
    return super.now() + (this.ctx.storage.kv.get<number>(OFFSET_KEY) ?? 0);
  }

  setOffset(seconds: number): void {
    this.ctx.storage.kv.put(OFFSET_KEY, seconds);
  }

  rowsWritten(): number {
    return measuredRowsWritten(this.ctx);
  }
}

export class BrokenApnsProviderToken extends ApnsProviderToken {
  override async token(): Promise<ApnsProviderTokenValue | null> {
    throw new Error("provider token object unavailable");
  }
}

interface ProbeEnv extends WorkerBindings {
  CLOCKED_TOKEN: DurableObjectNamespace<ClockedApnsProviderToken>;
  BROKEN_TOKEN: DurableObjectNamespace<BrokenApnsProviderToken>;
}

export type ProbeRequest =
  | { op: "clock"; offsetSeconds: number }
  | { op: "send"; sender: string; object: "clocked" | "broken"; device: string }
  | { op: "rows" };

const clock = { offsetSeconds: 0 };
const senders = new Map<string, ApnsRelaySender>();

function sender(env: ProbeEnv, name: string, object: "clocked" | "broken"): ApnsRelaySender {
  const key = `${object}:${name}`;
  const existing = senders.get(key);
  if (existing) return existing;
  const namespace = object === "clocked" ? env.CLOCKED_TOKEN : env.BROKEN_TOKEN;
  const created = new ApnsRelaySender(
    { topic: env.APNS_TOPIC ?? "", ...(env.APNS_ORIGIN ? { origin: env.APNS_ORIGIN } : {}) },
    apnsProviderTokenSource(namespace),
    (input, init) => fetch(input, init),
    () => Date.now() + clock.offsetSeconds * 1000,
  );
  senders.set(key, created);
  return created;
}

function clockedStub(env: ProbeEnv) {
  return env.CLOCKED_TOKEN.get(env.CLOCKED_TOKEN.idFromName(APNS_PROVIDER_TOKEN_OBJECT_NAME));
}

async function send(env: ProbeEnv, request: Extract<ProbeRequest, { op: "send" }>) {
  const warnings: unknown[] = [];
  const errors: unknown[] = [];
  const warn = console.warn;
  const error = console.error;
  console.warn = (...values: unknown[]) => warnings.push(values);
  console.error = (...values: unknown[]) => errors.push(values);
  try {
    const result = await Effect.runPromise(
      sender(env, request.sender, request.object).send({
        token: request.device,
        environment: "production",
        event: "update",
        sealed: "sealed",
        timestamp: Math.floor(Date.now() / 1000) + clock.offsetSeconds,
        staleAt: null,
        priority: 10,
        alert: null,
      }),
    );
    return { result, warnings, errors };
  } finally {
    console.warn = warn;
    console.error = error;
  }
}

export default {
  async fetch(request: Request, env: ProbeEnv): Promise<Response> {
    const body = await request.json<ProbeRequest>();
    switch (body.op) {
      case "clock":
        clock.offsetSeconds = body.offsetSeconds;
        await clockedStub(env).setOffset(body.offsetSeconds);
        return Response.json({ ok: true });
      case "send":
        return Response.json(await send(env, body));
      case "rows":
        return Response.json({ rowsWritten: await clockedStub(env).rowsWritten() });
    }
  },
};
