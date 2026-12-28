import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Effect } from "effect";
import { callMcpServerTool } from "../src/backend/mcp-probe";
import { GitHubConnectorService } from "../src/main/github-connector-service";
import { GitHubConnectorStore } from "../src/main/github-connector-store";
import { asTransport } from "./mcp-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/github-sign-in-renewal-e2e");
const HOUR_MS = 3_600_000;
const TOOL_SERVER_HOST = "api.githubcopilot.com";
const cipher = {
  encrypt: (value: string) => Buffer.from(value, "utf8"),
  decrypt: (value: Buffer) => value.toString("utf8"),
};

type RenewalFault = "none" | "answer lost" | "offline" | "revoked" | "unknown error";

interface Check {
  name: string;
  passed: boolean;
}

const checks: Check[] = [];
function check(name: string, condition: boolean): void {
  checks.push({ name, passed: condition });
}

function networkError(code: string): TypeError {
  return new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
}

type ToolServerAnswer = "ready" | "offline" | number | { status: number; body: string };

function toolServerReply(answer: ToolServerAnswer, init: RequestInit): Response {
  if (answer === "offline") throw networkError("ENOTFOUND");
  if (typeof answer === "number") return new Response("upstream detail", { status: answer });
  if (answer !== "ready") return new Response(answer.body, { status: answer.status });
  if (init.method !== "POST") return new Response(null, { status: 405 });
  const message = JSON.parse(String(init.body));
  if (message.id === undefined) return new Response(null, { status: 202 });
  const results = {
    initialize: {
      protocolVersion: message.params?.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "github", version: "1.0.0" },
    },
    "tools/call": { content: [{ type: "text", text: "octocat" }] },
  };
  return Response.json({
    jsonrpc: "2.0",
    id: message.id,
    result: message.method === "initialize" ? results.initialize : results["tools/call"],
  });
}

function fakeGitHub(fault: RenewalFault) {
  let serial = 1;
  const renewalStarted = Promise.withResolvers<void>();
  const renewalAnswer = Promise.withResolvers<void>();
  const github: {
    renewals: number;
    holdRenewal: boolean;
    renewalStarted: ReturnType<typeof Promise.withResolvers<void>>;
    renewalAnswer: ReturnType<typeof Promise.withResolvers<void>>;
    toolServer: ToolServerAnswer;
    pushes: number;
  } = { pushes: 0, renewals: 0, holdRenewal: false, renewalStarted, renewalAnswer, toolServer: "ready" };
  const fetch = async (address: string, init: RequestInit): Promise<Response> => {
    const { pathname, hostname } = new URL(address);
    if (hostname === TOOL_SERVER_HOST) {
      if (typeof init.body === "string" && init.body.includes('"push_files"')) github.pushes += 1;
      return toolServerReply(github.toolServer, init);
    }
    if (pathname === "/login/device/code") return Response.json({ error: "incorrect_client_credentials" });
    if (pathname !== "/login/oauth/access_token") return Response.json({ installations: [], repositories: [] });
    github.renewals += 1;
    if (fault === "offline") throw networkError("ENOTFOUND");
    if (fault === "revoked") return Response.json({ error: "bad_refresh_token" });
    if (fault === "unknown error") return Response.json({ error: "server_error" });
    if (new URLSearchParams(String(init.body)).get("refresh_token") !== `ghr_e2e_${serial}`)
      return Response.json({ error: "incorrect_client_credentials" });
    serial += 1;
    const answer = {
      access_token: `ghu_e2e_${serial}`,
      expires_in: 28_800,
      refresh_token: `ghr_e2e_${serial}`,
      refresh_token_expires_in: 15_897_600,
    };
    if (fault === "answer lost" && serial === 2) throw networkError("ECONNRESET");
    if (github.holdRenewal) {
      github.holdRenewal = false;
      renewalStarted.resolve();
      const stopped = new Promise<never>((_, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
      await Promise.race([renewalAnswer.promise, stopped]);
    }
    return Response.json(answer);
  };
  return { github, fetch };
}

async function withConnection(
  fault: RenewalFault,
  expiresInMs: number,
  run: (rig: {
    github: ReturnType<typeof fakeGitHub>["github"];
    start: () => Promise<GitHubConnectorService>;
    passHours: (hours: number) => void;
    hasToolFiles: () => Promise<boolean>;
  }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-github-renewal-"));
  const services: GitHubConnectorService[] = [];
  let now = Date.now();
  const { github, fetch } = fakeGitHub(fault);
  const path = join(root, "github.json");
  await Effect.runPromise(
    new GitHubConnectorStore(path, cipher).write([
      {
        accessToken: "ghu_e2e_1",
        accessTokenExpiresAt: now + expiresInMs,
        refreshToken: "ghr_e2e_1",
        refreshTokenExpiresAt: now + 4_000 * HOUR_MS,
        login: "octocat",
        userId: 1,
        avatarUrl: null,
        mcpProxy: null,
      },
    ]),
  );
  try {
    await run({
      github,
      start: async () => {
        const service = new GitHubConnectorService({
          app: { clientId: "Iv23e2e", slug: "openbot-e2e" },
          store: new GitHubConnectorStore(path, cipher),
          toolDirectory: join(root, "tools"),
          apiUrl: "http://openbot.invalid",
          openExternal: async () => undefined,
          fetch,
          now: () => now,
        });
        services.push(service);
        await Effect.runPromise(service.load());
        return service;
      },
      passHours: (hours) => {
        now += hours * HOUR_MS;
      },
      hasToolFiles: () =>
        access(join(root, "tools")).then(
          () => true,
          () => false,
        ),
    });
  } finally {
    github.renewalAnswer.resolve();
    for (const service of services) await Effect.runPromise(service.dispose());
    await rm(root, { recursive: true, force: true });
  }
}

const token = (service: GitHubConnectorService) => Effect.runPromise(service.accessToken());

async function agentError(
  url: string,
  authorization: string,
  use: (client: Client) => Promise<unknown> = async () => undefined,
): Promise<string> {
  const client = new Client({ name: "agent-e2e", version: "1.0.0" }, { capabilities: {} });
  const requestInit = { headers: { Authorization: `Bearer ${authorization}` } };
  try {
    await client.connect(asTransport(new StreamableHTTPClientTransport(new URL(url), { requestInit })));
    await use(client);
    return "";
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause);
  } finally {
    await client.close();
  }
}

async function toolAnswers(service: GitHubConnectorService): Promise<{ agent: string; openbot: string }> {
  const server = service.mcpServer();
  const authorization = await Effect.runPromise(service.mcpAuthorization());
  assert(server && authorization, "The GitHub connection has no tool server.");
  const agent = await agentError(server.url, authorization);
  const called = await Effect.runPromise(
    callMcpServerTool(
      server,
      "get_me",
      {},
      { binDirectories: [], commandAliases: {} },
      { accessToken: () => Effect.succeed(authorization) },
    ),
  );
  return { agent, openbot: "error" in called ? called.error : JSON.stringify(called.result) };
}

async function pushError(service: GitHubConnectorService, contentBytes: number): Promise<string> {
  const server = service.mcpServer();
  const authorization = await Effect.runPromise(service.mcpAuthorization());
  assert(server && authorization, "The GitHub connection has no tool server.");
  const files = [{ path: "large.txt", content: "x".repeat(contentBytes) }];
  return agentError(server.url, authorization, (client) =>
    client.callTool({ name: "push_files", arguments: { branch: "main", message: "e2e", files } }),
  );
}

const TOOL_SERVER_ANSWERS: [ToolServerAnswer, RegExp][] = [
  [401, /refused the GitHub sign-in.*Connect GitHub/u],
  [403, /policy.*new sign-in may not help/u],
  [{ status: 403, body: "You have exceeded a secondary rate limit" }, /too many requests/u],
  [429, /too many requests/u],
  [500, /has a problem now/u],
  [503, /has a problem now/u],
  [407, /unexpected answer \(status 407\)/u],
  [{ status: 200, body: "<html>" }, /unexpected answer/u],
  ["offline", /cannot reach the GitHub tool server/u],
];

let error: string | undefined;
try {
  await withConnection("none", 8 * HOUR_MS, async ({ start, passHours }) => {
    const service = await start();
    passHours(9);
    check("a renewal gives a new token", (await token(service)) === "ghu_e2e_2");
    check("a renewed connection stays connected", service.status().state === "connected");
  });

  await withConnection("answer lost", 8 * HOUR_MS, async ({ github, start, passHours, hasToolFiles }) => {
    const service = await start();
    passHours(9);
    await token(service);
    check("a lost answer keeps the connection", service.status().state === "connected");
    await token(service);
    check("a used refresh token ends the connection", service.status().state === "expired");
    check("an ended connection asks the user to connect again", /expired/u.test(service.status().error ?? ""));
    check("an ended connection has no tool files", !(await hasToolFiles()));
    const renewals = github.renewals;
    await token(service);
    check("an ended connection starts no more renewals", github.renewals === renewals);
    check("an ended connection stays ended after a restart", (await start()).status().state === "expired");
  });

  await withConnection("revoked", 8 * HOUR_MS, async ({ start, passHours }) => {
    const service = await start();
    passHours(9);
    await token(service);
    check("a revoked sign-in ends the connection", service.status().state === "expired");
  });

  for (const fault of ["offline", "unknown error"] as const) {
    await withConnection(fault, 8 * HOUR_MS, async ({ github, start, passHours }) => {
      const service = await start();
      passHours(9);
      await token(service);
      await token(service);
      check(`${fault}: the connection stays`, service.status().state === "connected");
      check(`${fault}: OpenBot tries again`, github.renewals === 2);
    });
  }

  await withConnection("none", 8 * HOUR_MS, async ({ github, start, passHours, hasToolFiles }) => {
    const service = await start();
    passHours(9);
    github.holdRenewal = true;
    const renewal = token(service).catch(() => null);
    await github.renewalStarted.promise;
    const quit = Effect.runPromise(service.dispose());
    github.renewalAnswer.resolve();
    await Promise.all([quit, renewal]);
    check("a quit during a renewal leaves no tool files", !(await hasToolFiles()));
    const restarted = await start();
    check("a quit during a renewal keeps the new token", (await token(restarted)) === "ghu_e2e_2");
    passHours(9);
    check("the next renewal after that quit works", (await token(restarted)) === "ghu_e2e_3");
  });

  await withConnection("none", 60_000, async ({ github, start }) => {
    github.holdRenewal = true;
    const service = await start();
    await github.renewalStarted.promise;
    const quit = Effect.runPromise(service.dispose());
    github.renewalAnswer.resolve();
    await quit;
    check("a quit during the renewal at start keeps the new token", (await token(await start())) === "ghu_e2e_2");
  });

  await withConnection("none", 60_000, async ({ github, start }) => {
    github.holdRenewal = true;
    const service = await start();
    await github.renewalStarted.promise;
    await Effect.runPromise(service.disconnect(false));
    const quit = Effect.runPromise(service.dispose());
    github.renewalAnswer.resolve();
    await quit;
    check("a renewal does not restore a removed connection", (await start()).status().state === "disconnected");
  });

  await withConnection("none", 8 * HOUR_MS, async ({ start }) => {
    const service = await start();
    const status = await Effect.runPromise(service.connect(false));
    check("a refused app at sign-in still names the Client ID", /Client ID/u.test(status.error ?? ""));
    check("a refused app at sign-in keeps the saved connection", status.state === "connected");
  });

  await withConnection("none", 8 * HOUR_MS, async ({ github, start }) => {
    const service = await start();
    for (const [answer, expected] of TOOL_SERVER_ANSWERS) {
      github.toolServer = answer;
      const { agent, openbot } = await toolAnswers(service);
      const name = typeof answer === "object" ? `${answer.status} ${answer.body}` : answer;
      check(`tool server ${name}: an agent that connects itself gets the reason (${agent})`, expected.test(agent));
      check(`tool server ${name}: a call through OpenBot gets the reason (${openbot})`, expected.test(openbot));
      check(`tool server ${name}: the answer has no GitHub detail`, !/upstream detail|ghu_e2e/u.test(agent + openbot));
    }
    github.toolServer = "ready";
    const ready = await toolAnswers(service);
    check("the tools work again when GitHub answers", ready.agent === "" && ready.openbot.includes("octocat"));
    github.toolServer = 401;
    const { openbot } = await toolAnswers(service);
    check(`a sign-in refused during a call gives the reason (${openbot})`, /refused the GitHub sign-in/u.test(openbot));
  });

  await withConnection("none", 8 * HOUR_MS, async ({ github, start }) => {
    const service = await start();
    const limit = 4 * 1024 * 1024;
    check("a push just under the limit goes to GitHub", (await pushError(service, limit - 1_000)) === "");
    check("GitHub got the push under the limit", github.pushes === 1);
    for (const bytes of [limit, 5 * 1024 * 1024, 40 * 1024 * 1024]) {
      const reason = await pushError(service, bytes);
      check(`a push of ${bytes} bytes gets the reason (${reason})`, /too large.*at most 4 MB.*Split/u.test(reason));
    }
    check("GitHub got no push over the limit", github.pushes === 1);
    check("a small push works after a refused one", (await pushError(service, 1_000)) === "" && github.pushes === 2);
  });

  await withConnection("offline", 8 * HOUR_MS, async ({ start, passHours }) => {
    const service = await start();
    passHours(9);
    const { agent, openbot } = await toolAnswers(service);
    check(`a sign-in that ran out gives the reason (${agent})`, /no working GitHub sign-in/u.test(agent));
    check(`a call with a sign-in that ran out gives the reason (${openbot})`, /no working GitHub/u.test(openbot));
  });
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
}

const passed = !error && checks.every((item) => item.passed);
const report = `${JSON.stringify({ passed, checks, error }, null, 2)}\n`;
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "report.json"), report);
process.stdout.write(report);
assert(passed, "github-sign-in-renewal-e2e failed");
