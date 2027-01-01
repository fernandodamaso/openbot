import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { BUILT_IN_MCP_PLUGINS, builtInMcpCapability } from "@openbot/contracts/built-in-mcp-plugins";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import {
  SEARCH_CONSOLE_MCP_PLUGIN,
  SEARCH_CONSOLE_MCP_URL,
  SEARCH_CONSOLE_SCOPE,
} from "@openbot/contracts/search-console-mcp";
import type { GoogleOAuthTokenRequest } from "@openbot/contracts/signal-protocol/google-oauth";
import { TEAM_HOST_CAPABILITIES, teamCapabilitiesForProtocol } from "@openbot/contracts/team-protocol/current";
import { SEARCH_CONSOLE_MCP_CAPABILITY } from "@openbot/contracts/team-protocol/search-console-mcp-v1";
import { Effect } from "effect";
import { z } from "zod";
import { GoogleMcpUsage } from "../src/backend/google-mcp-usage";
import { handleSearchConsoleMcpRequest, withSearchConsoleMcp } from "../src/backend/google-search-console-mcp";
import { McpOAuth, type McpOAuthRecord, type McpOAuthStorage } from "../src/backend/mcp-oauth-provider";
import { McpOAuthProxy, mcpOAuthProxyRoute } from "../src/backend/mcp-oauth-proxy";
import { MARKETPLACE_APP_IDS } from "../src/backend/openbot-tools";
import { catalogPluginServersOf } from "../src/main/analytics-plugin-catalog";

const OUT = resolve(import.meta.dirname, "../.openbot-build/search-console-mcp-e2e");
const API = "https://searchconsole.googleapis.com";
const CLIENT_ID = "123456789012-e2e.apps.googleusercontent.com";
const RANGE = { startDate: "2026-12-01", endDate: "2026-12-28" };
const checks: string[] = [];

const listSchema = z.object({
  result: z.object({
    tools: z.array(
      z.object({ name: z.string(), description: z.string(), annotations: z.object({ readOnlyHint: z.boolean() }) }),
    ),
  }),
});
const callSchema = z.object({
  result: z.object({ isError: z.boolean().optional(), content: z.array(z.object({ text: z.string() })) }),
});

async function check(name: string, run: () => Promise<void>) {
  await run();
  checks.push(name);
}

function rpc(method: string, params?: DynamicRecord, token: string | null = "ya29.token"): Request {
  return new Request(SEARCH_CONSOLE_MCP_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }),
  });
}

interface ApiCall {
  url: string;
  authorization: string | null;
  body: unknown;
}

function fakeApi(answer: (call: ApiCall) => Response) {
  const calls: ApiCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    const call = {
      url: String(input),
      authorization: new Headers(init?.headers).get("authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    return answer(call);
  };
  return { calls, fetch };
}

const send = (request: Request, fetch: FetchLike) => Effect.runPromise(handleSearchConsoleMcpRequest(request, fetch));

async function callTool(fetch: FetchLike, name: string, args: DynamicRecord) {
  const response = await send(rpc("tools/call", { name, arguments: args }), fetch);
  assert.equal(response.status, 200);
  const { result } = callSchema.parse(await response.json());
  return { text: result.content[0]?.text ?? "", isError: result.isError === true };
}

const googleError = (status: number, message: string) =>
  Response.json({ error: { code: status, message } }, { status });

await check("no-token-asks-for-a-sign-in", async () => {
  const { calls, fetch } = fakeApi(() => Response.json({}));
  const response = await send(rpc("initialize", undefined, null), fetch);
  assert.equal(response.status, 401);
  const metadataUrl = /resource_metadata="([^"]+)"/u.exec(response.headers.get("www-authenticate") ?? "")?.[1];
  assert.ok(metadataUrl);
  const metadata = await withSearchConsoleMcp(fetch, SEARCH_CONSOLE_MCP_URL)(metadataUrl);
  assert.deepEqual(await metadata.json(), {
    resource: SEARCH_CONSOLE_MCP_URL,
    authorization_servers: ["https://accounts.google.com"],
    scopes_supported: [SEARCH_CONSOLE_SCOPE],
  });
  assert.equal(calls.length, 0);
});

await check("a-get-does-not-hold-a-stream-open", async () => {
  const { fetch } = fakeApi(() => Response.json({}));
  const response = await send(new Request(SEARCH_CONSOLE_MCP_URL), fetch);
  assert.equal(response.status, 405);
});

await check("all-tools-are-read-only", async () => {
  const { calls, fetch } = fakeApi(() => Response.json({}));
  const response = await send(rpc("tools/list"), fetch);
  const { tools } = listSchema.parse(await response.json()).result;
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["list_sites", "query_search_performance", "inspect_url"],
  );
  assert.ok(tools.every((tool) => tool.annotations.readOnlyHint));
  assert.match(tools[1]?.description ?? "", /nextStartRow.*not zero/u);
  assert.equal(calls.length, 0);
});

await check("list-sites", async () => {
  const sites = [{ siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" }];
  const { calls, fetch } = fakeApi(() => Response.json({ siteEntry: sites }));
  assert.deepEqual(JSON.parse((await callTool(fetch, "list_sites", {})).text), { sites });
  assert.deepEqual(calls, [{ url: `${API}/webmasters/v3/sites`, authorization: "Bearer ya29.token", body: null }]);
  const empty = fakeApi(() => Response.json({}));
  assert.deepEqual(JSON.parse((await callTool(empty.fetch, "list_sites", {})).text), { sites: [] });
});

await check("query-names-each-row-and-gives-the-next-page", async () => {
  const { calls, fetch } = fakeApi(() =>
    Response.json({
      rows: [
        { keys: ["openbot", "usa"], clicks: 12, impressions: 340, ctr: 0.035294117, position: 4.2647 },
        { keys: ["open bot", "pol"], clicks: 3, impressions: 90, ctr: 0.033333333, position: 7.21 },
      ],
    }),
  );
  const filters = [{ dimension: "page", operator: "contains", expression: "/pricing" }];
  const result = await callTool(fetch, "query_search_performance", {
    siteUrl: "https://example.com/",
    ...RANGE,
    dimensions: ["query", "country"],
    filters,
    rowLimit: 2,
    startRow: 4,
  });
  assert.deepEqual(JSON.parse(result.text), {
    rows: [
      { query: "openbot", country: "usa", clicks: 12, impressions: 340, ctr: 0.0353, position: 4.3 },
      { query: "open bot", country: "pol", clicks: 3, impressions: 90, ctr: 0.0333, position: 7.2 },
    ],
    nextStartRow: 6,
  });
  assert.equal(calls[0]?.url, `${API}/webmasters/v3/sites/https%3A%2F%2Fexample.com%2F/searchAnalytics/query`);
  assert.deepEqual(calls[0]?.body, {
    ...RANGE,
    dimensions: ["query", "country"],
    type: "web",
    dataState: "final",
    rowLimit: 2,
    startRow: 4,
    dimensionFilterGroups: [{ groupType: "and", filters }],
  });
});

await check("inspect-url", async () => {
  const inspectionResult = { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed" } };
  const { calls, fetch } = fakeApi(() => Response.json({ inspectionResult }));
  const args = { siteUrl: "sc-domain:example.com", url: "https://example.com/pricing" };
  assert.deepEqual(JSON.parse((await callTool(fetch, "inspect_url", args)).text), inspectionResult);
  assert.equal(calls[0]?.url, `${API}/v1/urlInspection/index:inspect`);
  assert.deepEqual(calls[0]?.body, { siteUrl: args.siteUrl, inspectionUrl: args.url });
});

await check("wrong-input-does-not-reach-google", async () => {
  const { calls, fetch } = fakeApi(() => Response.json({}));
  for (const args of [
    { siteUrl: "..", ...RANGE },
    { siteUrl: "https://example.com/", startDate: "last month", endDate: RANGE.endDate },
    { siteUrl: "https://example.com/", ...RANGE, rowLimit: 25_000 },
  ])
    assert.equal((await callTool(fetch, "query_search_performance", args)).isError, true);
  assert.equal(calls.length, 0);
});

await check("google-refusals", async () => {
  const refused = async (answer: Response) => callTool(fakeApi(() => answer).fetch, "list_sites", {});
  const site = await refused(googleError(403, "User does not have sufficient permission for site."));
  assert.equal(site.isError, true);
  assert.match(site.text, /sufficient permission for site.*list_sites/u);
  assert.match((await refused(googleError(429, "Quota"))).text, /Try again later/u);
  assert.match((await refused(new Response("<html>", { status: 502 }))).text, /did not answer/u);

  const expired = await send(
    rpc("tools/call", { name: "list_sites", arguments: {} }),
    fakeApi(() => googleError(401, "Invalid Credentials")).fetch,
  );
  assert.equal(expired.status, 401);
  assert.match(expired.headers.get("www-authenticate") ?? "", /invalid_token/u);
});

await check("sign-in-asks-only-to-read-and-a-call-renews-an-expired-token", async () => {
  const realFetch = globalThis.fetch;
  const apiTokens: Array<string | null> = [];
  const otherRequests: string[] = [];
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith("http://127.0.0.1:")) return realFetch(input, init);
      if (url.startsWith("https://accounts.google.com/.well-known/"))
        return Response.json({
          issuer: "https://accounts.google.com",
          authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
          token_endpoint: "https://oauth2.googleapis.com/token",
          jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
        });
      if (url === `${API}/webmasters/v3/sites`) {
        const token = new Headers(init?.headers).get("authorization");
        apiTokens.push(token);
        return token === "Bearer ya29.first"
          ? googleError(401, "Invalid Credentials")
          : Response.json({ siteEntry: [{ siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" }] });
      }
      otherRequests.push(url);
      return new Response(null, { status: 404 });
    },
    { preconnect: realFetch.preconnect },
  );
  const records = new Map<string, McpOAuthRecord>();
  const storage: McpOAuthStorage = {
    read: (key) => records.get(key) ?? null,
    write: (key, record) => Effect.sync(() => void records.set(key, record)),
    clear: (key) => Effect.sync(() => void records.delete(key)),
  };
  const tokenRequests: GoogleOAuthTokenRequest[] = [];
  const pages: URL[] = [];
  const oauth = new McpOAuth({
    storage,
    redirectUrl: "http://127.0.0.1:28417/mcp-auth",
    lookup: () => Effect.succeed(["142.250.1.1"]),
    googleSignIn: {
      clientId: CLIENT_ID,
      prepare: () => Effect.void,
      usage: new GoogleMcpUsage(),
      broker: async (request) => {
        tokenRequests.push(request);
        const first = request.grant === "authorization_code";
        return Response.json({
          access_token: first ? "ya29.first" : "ya29.second",
          ...(first ? { refresh_token: "1//refresh" } : {}),
          expires_in: 3599,
          token_type: "Bearer",
          scope: SEARCH_CONSOLE_SCOPE,
        });
      },
    },
    openExternal: async (url) => {
      const page = new URL(url);
      pages.push(page);
      oauth.receiveAuthorizationCode(page.searchParams.get("state") ?? "", "4/code");
    },
  });
  const route = mcpOAuthProxyRoute("srv-search-console", SEARCH_CONSOLE_MCP_URL);
  const proxy = new McpOAuthProxy({
    settings: null,
    target: (id) =>
      id === route
        ? oauth
            .accessToken(SEARCH_CONSOLE_MCP_URL)
            .pipe(
              Effect.map((token) =>
                token ? { url: SEARCH_CONSOLE_MCP_URL, name: "google-search-console", headers: [], token } : null,
              ),
            )
        : Effect.succeed(null),
    refresh: (url, rejected) => oauth.refreshAccessToken(url, rejected),
    scopeRefused: () => Effect.succeed("sign-in"),
    signInEnded: (url) => !oauth.signedIn(url),
    signInNeeded: (url) => oauth.needsSignIn(url),
  });
  try {
    const attempt = oauth.signIn(SEARCH_CONSOLE_MCP_URL);
    assert.ok(attempt);
    assert.equal(await Effect.runPromise(attempt.begin()), true);
    await Effect.runPromise(attempt.complete());
    const [page] = pages;
    assert.ok(page);
    assert.equal(page.origin + page.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.equal(page.searchParams.get("client_id"), CLIENT_ID);
    assert.equal(page.searchParams.get("scope"), SEARCH_CONSOLE_SCOPE);
    assert.equal(page.searchParams.get("access_type"), "offline");
    assert.equal(page.searchParams.has("resource"), false);
    assert.equal(oauth.signInApp(SEARCH_CONSOLE_MCP_URL), null);

    const endpoint = await Effect.runPromise(proxy.route(route));
    const response = await realFetch(endpoint.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${endpoint.bearer}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_sites" } }),
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /sc-domain:example\.com/u);
    assert.deepEqual(apiTokens, ["Bearer ya29.first", "Bearer ya29.second"]);
    assert.deepEqual(
      tokenRequests.map((request) => [request.grant, request.resource]),
      [
        ["authorization_code", undefined],
        ["refresh_token", undefined],
      ],
    );
    assert.deepEqual(otherRequests, []);
  } finally {
    globalThis.fetch = realFetch;
    await Effect.runPromise(proxy.close());
    await Effect.runPromise(oauth.close());
  }
});

await check("listing-and-host-capability", async () => {
  const { slug } = SEARCH_CONSOLE_MCP_PLUGIN;
  assert.ok(MARKETPLACE_APP_IDS.includes(slug));
  assert.ok(catalogPluginServersOf(BUILT_IN_MCP_PLUGINS).some((entry) => entry.url === SEARCH_CONSOLE_MCP_URL));
  assert.equal(builtInMcpCapability(slug), SEARCH_CONSOLE_MCP_CAPABILITY);
  assert.equal(builtInMcpCapability("outlook-mail"), "outlook-mcp-v1");
  assert.equal(builtInMcpCapability("gmail"), null);
  assert.ok(TEAM_HOST_CAPABILITIES.includes(SEARCH_CONSOLE_MCP_CAPABILITY));
  assert.ok(!teamCapabilitiesForProtocol(10).includes(SEARCH_CONSOLE_MCP_CAPABILITY));
});

await mkdir(OUT, { recursive: true });
await writeFile(resolve(OUT, "report.json"), `${JSON.stringify({ ok: true, checks }, null, 2)}\n`);
process.stdout.write(`search-console-mcp-e2e: ${checks.length} checks passed\n`);
