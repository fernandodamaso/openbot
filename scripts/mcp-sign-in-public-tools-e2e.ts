import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { text } from "node:stream/consumers";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { McpOAuth, type McpOAuthRecord } from "../src/backend/mcp-oauth-provider";
import {
  callMcpServerTool,
  findUnsupportedMcpTool,
  inspectMcpServer,
  McpToolSessions,
  mcpServerAnswer,
} from "../src/backend/mcp-probe";
import { NO_MCP_TOOL_RUNTIMES } from "../src/backend/mcp-provider-shapes";
import { listenOnLoopback } from "./electron-fixture";
import { answerMcp, json, mcpServerConfig, memoryOAuthStorage, rpcRequest } from "./mcp-e2e-support";

const out = resolve(import.meta.dirname, "../.openbot-build/mcp-sign-in-public-tools-e2e");
const ACCESS_TOKEN = "e2e-access-token";
const CLIENT_ID = "e2e-client";

interface FakeServer {
  url: string;
  toolLists: boolean[];
  methods: string[];
  tokenRequests: number;
  close: () => Promise<void>;
}

interface Case {
  name: string;
  result: { toolCount: number; error: string | null; needs: string | null };
  pagesOpened: number;
  askedScope: string | null;
  toolLists: boolean[];
  methods: string[];
  tokenRequests: number;
  signedIn: boolean;
  failures: string[];
}

const report: { passed: boolean; cases: Case[]; failures: string[] } = { passed: false, cases: [], failures: [] };

type Metadata = "published" | "unreachable-token-host" | "absent" | "refused" | "unreadable" | "busy" | "unanswered";

type Redirect = "same-address-with-cookie" | "same-address" | "other-address-with-cookie";

const UNREACHABLE_TOKEN_HOST = "token.unreachable.invalid";

const resourcePath = "/.well-known/oauth-protected-resource";

function serveResource(
  metadata: Metadata,
  path: string,
  base: string,
  request: IncomingMessage,
  response: ServerResponse,
): void {
  switch (metadata) {
    case "refused":
      json(response, 403, { error: "forbidden" });
      return;
    case "busy":
      json(response, 429, { error: "too many requests" });
      return;
    case "unanswered":
      if (path === resourcePath) {
        request.socket.destroy();
        return;
      }
      break;
    case "unreadable":
      if (path === `${resourcePath}/mcp`) {
        json(response, 500, { error: "server error" });
        return;
      }
      break;
    case "published":
    case "unreachable-token-host":
      if (path === `${resourcePath}/mcp`) {
        const resource = new URL("/mcp", base);
        json(response, 200, {
          authorization_servers: [new URL("/", resource).href],
          resource: resource.href,
        });
        return;
      }
      break;
    case "absent":
      break;
  }
  json(response, 404, { error: "not found" });
}

const COOKIE = "browser-check=e2e-cookie-value";

function redirect(kind: Redirect, base: string, response: ServerResponse): void {
  response.writeHead(307, {
    location: kind === "other-address-with-cookie" ? `${base}/elsewhere` : `${base}/mcp`,
    ...(kind === "same-address" ? {} : { "set-cookie": `${COOKIE}; Path=/` }),
  });
  response.end();
}

interface NewerOnly {
  refusalStatus: 200 | 400;
  supported: string;
  needsToken: "tools/call" | "every-request";
  malformedTool?: boolean;
}

const NEWER_VERSION = "2026-07-28";
const NARROW_TOKEN = "e2e-narrow-token";
const NEEDED_SCOPE = "orders";
const OWN_METADATA_PATH = "/own/sign-in-information";
const newerOnly: NewerOnly = { refusalStatus: 200, supported: NEWER_VERSION, needsToken: "tools/call" };

function answerNewerOnly(
  newer: NewerOnly,
  request: IncomingMessage,
  response: ServerResponse,
  message: ReturnType<typeof rpcRequest.parse>,
  tools: readonly unknown[],
): void {
  const base = { jsonrpc: "2.0", id: message.id };
  if (request.headers["mcp-protocol-version"] !== NEWER_VERSION || request.headers["mcp-method"] !== message.method) {
    const data = { requested: "2025-11-25", supported: [newer.supported] };
    json(response, newer.refusalStatus, {
      ...base,
      error: { code: -32022, message: "Unsupported protocol version", data },
    });
    return;
  }
  const sent = request.headers.authorization;
  if (sent !== `Bearer ${ACCESS_TOKEN}` && (newer.needsToken === "every-request" || message.method === "tools/call")) {
    const narrow = sent === `Bearer ${NARROW_TOKEN}`;
    const reason = narrow ? 'error="insufficient_scope", ' : "";
    const metadataUrl = `http://${request.headers.host}${OWN_METADATA_PATH}`;
    json(
      response,
      narrow ? 403 : 401,
      { error: "refused" },
      { "www-authenticate": `Bearer ${reason}resource_metadata="${metadataUrl}", scope="${NEEDED_SCOPE}"` },
    );
    return;
  }
  const complete = { resultType: "complete", ttlMs: 0, cacheScope: "private" };
  if (message.method === "server/discover") {
    const result = { ...complete, supportedVersions: [NEWER_VERSION], capabilities: { tools: {} } };
    json(response, 200, { ...base, result });
  } else if (message.method === "tools/list") json(response, 200, { ...base, result: { ...complete, tools } });
  else json(response, 200, { ...base, result: { ...complete, content: [{ type: "text", text: "done" }] } });
}

async function fakeServer(metadata: Metadata, redirects?: Redirect, newer?: NewerOnly): Promise<FakeServer> {
  const state: Omit<FakeServer, "url" | "close"> = { toolLists: [], methods: [], tokenRequests: 0 };
  let base = "";
  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = new URL(request.url ?? "/", base).pathname;
      if (request.method === "GET" && path.startsWith(resourcePath))
        return serveResource(metadata, path, base, request, response);
      if (
        request.method === "GET" &&
        path === "/.well-known/oauth-authorization-server" &&
        (metadata === "published" || metadata === "unreachable-token-host" || newer)
      )
        return json(response, 200, {
          issuer: `${base}/`,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint:
            metadata === "unreachable-token-host" ? `https://${UNREACHABLE_TOKEN_HOST}/token` : `${base}/token`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "refresh_token"],
        });
      if (newer && path === OWN_METADATA_PATH)
        return json(response, 200, { authorization_servers: [`${base}/`], resource: `${base}/mcp` });
      if (request.method === "POST" && path === "/token") {
        state.tokenRequests += 1;
        const form = new URLSearchParams(await text(request));
        if (form.get("code") !== "e2e-grant") return json(response, 400, { error: "invalid_grant" });
        return json(response, 200, { access_token: ACCESS_TOKEN, token_type: "Bearer", expires_in: 3600 });
      }
      if (path !== "/mcp") return json(response, 404, { error: "not found" });
      if (redirects) return redirect(redirects, base, response);
      if (request.method !== "POST") {
        response.writeHead(405).end();
        return;
      }
      const message = rpcRequest.parse(JSON.parse(await text(request)));
      state.methods.push(message.method);
      if (message.method === "tools/list")
        state.toolLists.push(request.headers.authorization === `Bearer ${ACCESS_TOKEN}`);
      const tool = (name: string) => ({ name, description: name, inputSchema: { type: "object", properties: {} } });
      const tools = [tool("list_spaces"), tool("read_messages"), tool("send_message"), tool("search")];
      const malformed = { name: "malformed", description: null, inputSchema: { anyOf: [] }, outputSchema: null };
      if (newer)
        return answerNewerOnly(newer, request, response, message, newer.malformedTool ? [...tools, malformed] : tools);
      answerMcp(response, message, "public-tools", tools);
    })().catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });
  });
  base = `http://127.0.0.1:${await listenOnLoopback(server)}`;
  return {
    url: `${base}/mcp`,
    get toolLists() {
      return state.toolLists;
    },
    get methods() {
      return state.methods;
    },
    get tokenRequests() {
      return state.tokenRequests;
    },
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

async function runCase(
  name: string,
  metadata: Metadata,
  action: "sign-in" | "test" = "sign-in",
  redirects?: Redirect,
  newer?: NewerOnly,
  savedToken?: string,
): Promise<Case> {
  const signIn = action === "sign-in";
  const server = await fakeServer(metadata, redirects, newer);
  const records = new Map<string, McpOAuthRecord>();
  records.set(server.url, {
    app: { clientId: CLIENT_ID, clientSecret: "e2e-secret" },
    ...(savedToken ? { tokens: { access_token: savedToken, token_type: "Bearer" } } : {}),
  });
  let pagesOpened = 0;
  let askedScope: string | null = null;
  const oauth: McpOAuth = new McpOAuth({
    storage: memoryOAuthStorage(records),
    openExternal: async (page) => {
      pagesOpened += 1;
      const url = new URL(page);
      assert.equal(url.origin + url.pathname, server.url.replace("/mcp", "/authorize"));
      assert.equal(url.searchParams.get("client_id"), CLIENT_ID);
      askedScope = url.searchParams.get("scope");
      const state = url.searchParams.get("state");
      assert.ok(state, "the page has a state");
      setTimeout(() => oauth.receiveAuthorizationCode(state, "e2e-grant"), 50);
    },
    redirectUrl: "http://127.0.0.1:28417/mcp-auth",
    signInTimeoutMs: 10_000,
  });
  const failures: string[] = [];
  try {
    const authority = {
      accessToken: (url: string) => oauth.accessToken(url),
      signIn: signIn ? (url: string) => oauth.signIn(url) : () => null,
    };
    const result = await runCauseEffect(
      inspectMcpServer(
        mcpServerConfig({ id: "public-tools", name: "public_tools", url: server.url }),
        10_000,
        undefined,
        authority,
        signIn ? "here" : null,
      ),
    );
    return {
      name,
      result,
      pagesOpened,
      askedScope,
      toolLists: [...server.toolLists],
      methods: [...server.methods],
      tokenRequests: server.tokenRequests,
      signedIn: oauth.signedIn(server.url),
      failures,
    };
  } finally {
    await runCauseEffect(oauth.close());
    await server.close();
  }
}

function check(entry: Case, condition: boolean, text: string): void {
  if (!condition) entry.failures.push(text);
}

const metadataReadError =
  "OpenBot could not read the sign-in information of this server. Check the server address and try again.";

async function checkDiscovery(): Promise<void> {
  const scenarios = [
    ["absent", "sign-in-no-oauth-metadata", null, 4],
    ["refused", "sign-in-metadata-refused", null, 4],
    ["unreadable", "sign-in-metadata-unreadable", metadataReadError, 0],
    ["busy", "sign-in-metadata-busy", metadataReadError, 0],
    ["unanswered", "sign-in-metadata-unanswered", metadataReadError, 0],
  ] as const;
  for (const [mode, name, expectedError, expectedCount] of scenarios) {
    const entry = await runCase(name, mode);
    const { error, toolCount } = entry.result;
    check(entry, error === expectedError, `${mode} metadata returned an unexpected error: ${error}`);
    check(
      entry,
      toolCount === expectedCount,
      `${mode} metadata returned ${toolCount} tools, expected ${expectedCount}`,
    );
    check(entry, entry.pagesOpened === 0, `${mode} metadata opened a sign-in page`);
    check(entry, entry.tokenRequests === 0, `${mode} metadata caused a token request`);
    check(entry, !entry.signedIn, `${mode} metadata left a saved sign-in`);
    report.cases.push(entry);
  }
}

async function checkRedirects(): Promise<void> {
  const cookieCheck = sourceText("error.backend.mcpServerCookieCheck");
  const scenarios = [
    ["same-address-with-cookie", cookieCheck],
    ["same-address", "The server answered 307."],
    ["other-address-with-cookie", sourceText("error.backend.mcpServerHttpUrl", { status: 404 })],
  ] as const;
  for (const [redirects, expectedError] of scenarios) {
    const entry = await runCase(`test-redirect-${redirects}`, "absent", "test", redirects);
    const { error, toolCount } = entry.result;
    check(entry, error === expectedError, `the redirect returned an unexpected error: ${error}`);
    check(entry, toolCount === 0, `the redirect returned ${toolCount} tools`);
    report.cases.push(entry);
  }
}

async function checkUnreachableTokenHost(): Promise<void> {
  const entry = await runCase("sign-in-unreachable-token-host", "unreachable-token-host");
  const expected = sourceText("error.backend.mcpServerUnreachableAt", { host: UNREACHABLE_TOKEN_HOST });
  check(entry, entry.result.error === expected, `the error does not name the token host: ${entry.result.error}`);
  check(entry, entry.pagesOpened === 1, "the sign-in did not open one authorization page");
  check(entry, !entry.signedIn, "a failed token request left a saved sign-in");
  report.cases.push(entry);
}

const OLDER_CONNECTION = ["initialize", "notifications/initialized", "tools/list"];
const NEWER_CONNECTION = ["initialize", "server/discover", "tools/list"];

async function checkNewerOnlyServer(): Promise<void> {
  for (const refusalStatus of [200, 400] as const) {
    const test = await runCase(`newer-only-test-${refusalStatus}`, "published", "test", undefined, {
      ...newerOnly,
      refusalStatus,
    });
    check(test, test.result.error === null, `the test failed: ${test.result.error}`);
    check(test, test.result.toolCount === 4, "the test did not count 4 tools");
    check(test, test.methods.join() === NEWER_CONNECTION.join(), `unexpected requests: ${test.methods}`);
    report.cases.push(test);

    const signIn = await runCase(`newer-only-sign-in-${refusalStatus}`, "published", "sign-in", undefined, {
      ...newerOnly,
      refusalStatus,
    });
    check(signIn, signIn.result.error === null, `the sign-in failed: ${signIn.result.error}`);
    check(signIn, signIn.pagesOpened === 1, "the sign-in did not open one authorization page");
    check(signIn, signIn.signedIn, "the token was not stored");
    check(signIn, signIn.toolLists.join() === "false,true", "the second connection did not send the token");
    report.cases.push(signIn);
  }

  const locked: NewerOnly = { ...newerOnly, needsToken: "every-request" };
  const lockedTest = await runCase("newer-only-locked-test", "absent", "test", undefined, locked);
  check(lockedTest, lockedTest.result.needs === "sign_in", "the test did not ask for a sign-in");
  report.cases.push(lockedTest);
  for (const [name, savedToken] of [
    ["newer-only-locked-sign-in", undefined],
    ["newer-only-locked-more-access", NARROW_TOKEN],
  ] as const) {
    const entry = await runCase(name, "absent", "sign-in", undefined, locked, savedToken);
    check(entry, entry.result.error === null, `the sign-in failed: ${entry.result.error}`);
    check(entry, entry.pagesOpened === 1, "the sign-in did not open one authorization page");
    check(entry, entry.askedScope === NEEDED_SCOPE, `the page asked for the scope ${entry.askedScope}`);
    check(entry, entry.toolLists.join() === "true", "the tools were not listed with the token");
    report.cases.push(entry);
  }

  const malformed = await runCase("newer-only-malformed-tool", "published", "test", undefined, {
    ...newerOnly,
    malformedTool: true,
  });
  check(malformed, malformed.result.error === null, `one malformed tool failed the test: ${malformed.result.error}`);
  check(malformed, malformed.result.toolCount === 5, "the malformed tool was not counted");
  report.cases.push(malformed);

  const unknown = await runCase("unknown-version-only", "published", "test", undefined, {
    ...newerOnly,
    supported: "2099-01-01",
  });
  check(unknown, unknown.result.error !== null, "a server with an unknown version passed");
  check(unknown, unknown.methods.join() === "initialize", `unexpected requests: ${unknown.methods}`);
  report.cases.push(unknown);
}

async function checkNewerOnlyToolCalls(): Promise<void> {
  const server = await fakeServer("published", undefined, { ...newerOnly, malformedTool: true });
  const config = mcpServerConfig({ id: "newer-only", name: "newer_only", url: server.url });
  const access = (token: string | null) => ({ accessToken: () => Effect.succeed(token) });
  const sessions = new McpToolSessions();
  const call = async (token: string | null, kept?: { sessions: McpToolSessions; owner: string }) => {
    server.methods.length = 0;
    const outcome = await runCauseEffect(
      callMcpServerTool(config, "send_message", {}, NO_MCP_TOOL_RUNTIMES, access(token), kept),
    );
    return { outcome, methods: server.methods.join() };
  };
  const firstCall = "initialize,server/discover,tools/call";
  try {
    const single = await call(ACCESS_TOKEN);
    assert.ok("result" in single.outcome, "a single tool call works");
    assert.equal(single.methods, firstCall);
    const kept = { sessions, owner: "thread" };
    const first = await call(ACCESS_TOKEN, kept);
    assert.ok("result" in first.outcome, "the first call of a kept session works");
    assert.equal(first.methods, firstCall);
    const second = await call(ACCESS_TOKEN, kept);
    assert.ok("result" in second.outcome, "the second call of a kept session works");
    assert.equal(second.methods, "tools/call", "a kept session does not connect again");
    const refused = await call(null, { sessions, owner: "signed-out-thread" });
    assert.ok("error" in refused.outcome, "a call with no sign-in is refused");
    assert.equal(refused.outcome.status, 401);
    assert.equal(refused.outcome.answered, true);
    assert.equal(refused.methods, firstCall, "a refused tool call is sent once");
    const narrow = await call(NARROW_TOKEN, { sessions, owner: "narrow-thread" });
    assert.ok("error" in narrow.outcome, "a call with too little access is refused");
    assert.equal(narrow.outcome.status, 403);
    assert.equal(narrow.outcome.refusedScope, NEEDED_SCOPE);
    assert.equal(narrow.methods, firstCall, "a call with too little access is sent once");
    const resolved = {
      config,
      command: "",
      args: [],
      workingDirectory: "",
      path: null,
      url: config.url,
      authorization: null,
      proxied: false,
    };
    assert.equal(await runCauseEffect(mcpServerAnswer(resolved, 10_000)), "works");
    const unsupported = await runCauseEffect(
      findUnsupportedMcpTool(resolved, 10_000, (name) => (name === "malformed" ? "unsupported_schema" : null)),
    );
    assert.equal(unsupported?.detail, "malformed", "a tool that a provider refuses is found");
  } finally {
    await runCauseEffect(sessions.close());
    await server.close();
  }
}

async function main(): Promise<void> {
  await mkdir(out, { recursive: true });
  try {
    const signIn = await runCase("sign-in-public-tools", "published");
    check(signIn, signIn.result.error === null, `the sign-in failed: ${signIn.result.error}`);
    check(signIn, signIn.result.toolCount === 4, "the sign-in did not count 4 tools");
    check(signIn, signIn.pagesOpened === 1, "the sign-in did not open one authorization page");
    check(signIn, signIn.tokenRequests === 1, "the grant was not traded for a token");
    check(signIn, signIn.signedIn, "the token was not stored");
    check(signIn, signIn.toolLists.join() === "false,true", "the second connection did not send the token");
    check(
      signIn,
      signIn.methods.join() === [...OLDER_CONNECTION, ...OLDER_CONNECTION].join(),
      `an older server got other requests: ${signIn.methods}`,
    );
    report.cases.push(signIn);

    await checkNewerOnlyServer();
    await checkNewerOnlyToolCalls();
    await checkDiscovery();
    await checkRedirects();
    await checkUnreachableTokenHost();

    const test = await runCase("test-public-tools", "published", "test");
    check(test, test.result.error === null, `the test failed: ${test.result.error}`);
    check(test, test.pagesOpened === 0, "a test opened a page");
    check(test, !test.signedIn, "a test stored a token");
    check(test, test.methods.join() === OLDER_CONNECTION.join(), `an older server got other requests: ${test.methods}`);
    report.cases.push(test);
  } catch (error) {
    report.failures.push(error instanceof Error ? error.message : String(error));
  }
  report.passed = report.failures.length === 0 && report.cases.every((entry) => entry.failures.length === 0);
  await writeFile(resolve(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}

await main();
