import { type ChildProcess, spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { freePort } from "./local-ports.ts";

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

export interface DevWorker {
  process: ChildProcess;
  origin: string;
  output: () => string;
}

export async function buildWorker(app: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!process.argv.includes("--no-build")) await run("bun", ["run", "build"], app, env);
  if (!existsSync(join(app, "dist", "server", "wrangler.json"))) {
    throw new Error("Build the Worker first: bun run api:build, or leave out --no-build.");
  }
}

export async function run(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  const code = await new Promise<number | null>((done) => child.once("exit", done));
  if (code !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${output.slice(-4_000)}`);
  return output;
}

export async function offlineWorkerVars(keyId: string, stripeLabel: string): Promise<Record<string, string>> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    AUTH_EXPOSE_DEVELOPMENT_CODE: "true",
    CF_ACCESS_TEAM_DOMAIN: "",
    CF_ACCESS_ADMIN_AUD: "",
    EMAIL_SMTP_HOST: "",
    EMAIL_SMTP_PORT: "",
    EMAIL_SMTP_USERNAME: "",
    EMAIL_SMTP_PASSWORD: "",
    EMAIL_FROM: "",
    OPENPANEL_CLIENT_ID: "",
    OPENPANEL_CLIENT_SECRET: "",
    STRIPE_SECRET_KEY: `sk_test_${stripeLabel}_offline`,
    STRIPE_WEBHOOK_SECRET: `whsec_${stripeLabel}_offline`,
    SKILLS_ADMIN_TOKEN: crypto.randomUUID(),
    SITE_REPORT_HASH_SECRET: crypto.randomUUID(),
    REMOTE_TICKET_KEY_ID: keyId,
    REMOTE_TICKET_PRIVATE_JWK: JSON.stringify({ ...privateJwk, kid: keyId, alg: "ES256" }),
    REMOTE_TICKET_PUBLIC_JWKS: JSON.stringify({ keys: [{ ...publicJwk, kid: keyId, alg: "ES256", use: "sig" }] }),
    REMOTE_AUTH_WEBHOOK_SECRET: crypto.randomUUID(),
    REMOTE_AUTH_WEBHOOK_URL: "",
    REMOTE_AUTH_WEBHOOK_URLS: "",
  };
}

export async function startDevWorker(
  app: string,
  configs: readonly string[],
  state: string,
  logFile?: string,
): Promise<DevWorker> {
  const port = await freePort();
  const inspectorPort = await freePort([port]);
  const child = spawn(
    "bunx",
    [
      "wrangler",
      "dev",
      ...configs.flatMap((config) => ["--config", config]),
      "--local",
      "--persist-to",
      state,
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      String(inspectorPort),
      "--local-upstream",
      `127.0.0.1:${port}`,
      "--show-interactive-dev-session=false",
      "--log-level",
      "log",
    ],
    { cwd: app, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  const log = logFile ? createWriteStream(logFile, { flags: "a" }) : null;
  const record = (chunk: Buffer) => {
    output += chunk;
    log?.write(chunk);
  };
  child.stdout.on("data", record);
  child.stderr.on("data", record);
  child.once("close", () => log?.end());
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`wrangler dev stopped:\n${output.slice(-4_000)}`);
    const ready = await fetch(`${origin}/v1/me`).then(
      (response) => response.status === 401,
      () => false,
    );
    if (ready) return { process: child, origin, output: () => output };
    await new Promise((done) => setTimeout(done, 250));
  }
  child.kill("SIGTERM");
  throw new Error(`wrangler dev did not answer:\n${output.slice(-4_000)}`);
}

export async function stopDevWorker(worker: DevWorker): Promise<void> {
  if (worker.process.exitCode !== null) return;
  const exited = new Promise((done) => worker.process.once("exit", done));
  worker.process.kill("SIGTERM");
  await exited;
}

export async function postJson(
  worker: DevWorker,
  path: string,
  body: Readonly<Record<string, Schema.Json | undefined>>,
): Promise<Response> {
  return await fetch(`${worker.origin}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function probePost(...call: Parameters<typeof postJson>): Promise<Response> {
  const response = await postJson(...call);
  if (!response.ok) throw new Error(`${call[1]} answered ${response.status}: ${(await response.text()).slice(0, 400)}`);
  return response;
}

export function parsedBody(text: string): Schema.Json {
  try {
    return decodeJson(text);
  } catch {
    return text.slice(0, 200);
  }
}
