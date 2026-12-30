import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { text } from "node:stream/consumers";
import { MCP_OAUTH_RELAY_URL, MCP_SIGN_IN_RETURN_URLS } from "@openbot/contracts/mcp-sign-in-return";
import { translateFor } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { z } from "zod";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { McpOAuth, type McpOAuthRecord, type McpSignIn, mcpOAuthAccountKey } from "../src/backend/mcp-oauth-provider";
import { inspectMcpServer } from "../src/backend/mcp-probe";
import { startMcpOAuthRedirectServer } from "../src/main/mcp-oauth-redirect-server";
import { listenOnLoopback } from "./electron-fixture";
import { answerMcp, json, mcpServerConfig, memoryOAuthStorage, rpcRequest } from "./mcp-e2e-support";

const out = resolve(import.meta.dirname, "../.openbot-build/mcp-sign-in-client-refused-e2e");
const ACCESS_TOKEN = "e2e-access-token";
const CLIENT_SECRET = "e2e-client-secret";

const registrationRequest = z.object({
  token_endpoint_auth_method: z.string().optional(),
  scope: z.string().optional(),
  redirect_uris: z.array(z.string()),
});
interface FakeServer {
  url: string;
  registrations: (string | null)[];
  registrationScopes: (string | null)[];
  tokenRequestsWithSecret: boolean[];
  pagesOpened: string[];
  redirects: string[];
  close: () => Promise<void>;
}

interface Case {
  name: string;
  attempts: { toolCount: number; error: string | null }[];
  silentTest?: { error: string | null; needs: string | null };
  registrations: (string | null)[];
  registrationScopes: (string | null)[];
  pageScopes: (string | null)[];
  tokenRequestsWithSecret: boolean[];
  pagesOpened: number;
  redirects: string[];
  storedClient: boolean;
  signedIn: boolean;
  previousSignInKept: boolean;
  failures: string[];
}

interface ListenerCase {
  answers: Record<string, number | string>;
  failures: string[];
}

const report: { passed: boolean; cases: Case[]; listener?: ListenerCase; failures: string[] } = {
  passed: false,
  cases: [],
  failures: [],
};

const REGISTRATION_REFUSALS = {
  revenueCat: {
    error: "invalid_client",
    error_description: "The client is not registered. Contact support if you need to register a new client.",
  },
  omnisend: { error: "invalid_client_metadata", error_description: "unknown application: OpenBot" },
  tessie: {
    error: "invalid_client_metadata",
    error_description: "No dynamic client registration template matched this request.",
  },
  closed: { error: "invalid_request", error_description: "Registration is closed." },
} as const;
type RegistrationRefusal =
  | keyof typeof REGISTRATION_REFUSALS
  | "invalid_client_metadata"
  | "invalid_redirect_uri"
  | "loopback_ip";

const REGISTRATION_FORBIDDEN = {
  error: "registration_not_supported",
  error_description:
    "Dynamic client registration is not supported. Only pre-registered MCP trusted partners are allowed.",
};
const FAILED_REGISTRATIONS = [
  "rateLimited",
  "connectionLost",
  "botProtection",
  "webPage",
  "noClient",
  "otherSite",
] as const;
type FailedRegistration = (typeof FAILED_REGISTRATIONS)[number];
type RegistrationForbidden = "dropbox" | "forbidden" | "namecheap" | FailedRegistration;

function failRegistration(kind: FailedRegistration, response: ServerResponse): void {
  if (kind === "connectionLost") response.socket?.destroy();
  else if (kind === "rateLimited") json(response, 429, { error: "too_many_requests" });
  else if (kind === "botProtection") json(response, 403, {}, { "cf-mitigated": "challenge" });
  else if (kind === "otherSite") json(response, 307, {}, { location: "http://127.0.0.1:9/register" });
  else if (kind === "noClient") json(response, 201, { status: "ok" });
  else response.writeHead(200, { "content-type": "text/html" }).end("<html>Maintenance</html>");
}

type AccountRefusal = "forbidden" | "insufficientScope" | "anonymousStream";

const DROPBOX_REDIRECTS = ["http://localhost/callback", "http://127.0.0.1/callback", "http://127.0.0.1"];
const METHOD_REQUIRED = {
  error: "invalid_request",
  error_description: "OpenID Connect 1.0 Client Registration Error: value cannot be empty",
};

const NAMECHEAP_REDIRECTS = ["https://claude.ai/api/mcp/auth_callback", "https://vscode.dev/redirect"];

interface ScopeMetadata {
  resource?: string[] | null;
  server?: string[];
}

type SecretAccepted = boolean | "basic";

function basicSecret(authorization: string | undefined): boolean {
  if (!authorization?.startsWith("Basic ")) return false;
  return Buffer.from(authorization.slice("Basic ".length), "base64").toString("utf8").endsWith(`:${CLIENT_SECRET}`);
}

export async function fakeServer(
  authMethods: string[],
  secretAccepted: SecretAccepted,
  registrationRefused: RegistrationRefusal | null,
  scopes: ScopeMetadata = {},
  registrationForbidden: RegistrationForbidden | null = null,
  accountRefused: AccountRefusal | null = null,
  tokenForbidden = false,
  secretForPublic = false,
  methodRequired = false,
): Promise<FakeServer> {
  const state: Omit<FakeServer, "url" | "close"> = {
    registrations: [],
    registrationScopes: [],
    tokenRequestsWithSecret: [],
    pagesOpened: [],
    redirects: [],
  };
  let base = "";
  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = new URL(request.url ?? "/", base).pathname;
      if (request.method === "GET" && path === "/.well-known/oauth-protected-resource/mcp")
        return scopes.resource === null
          ? json(response, 404, { error: "not_found" })
          : json(response, 200, {
              resource: `${base}/mcp`,
              authorization_servers: [base],
              ...(scopes.resource ? { scopes_supported: scopes.resource } : {}),
            });
      if (request.method === "GET" && path === "/.well-known/oauth-authorization-server")
        return json(response, 200, {
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: authMethods,
          ...(scopes.server ? { scopes_supported: scopes.server } : {}),
        });
      if (request.method === "POST" && path === "/register") {
        const asked = registrationRequest.parse(JSON.parse(await text(request)));
        state.registrations.push(asked.token_endpoint_auth_method ?? null);
        state.registrationScopes.push(asked.scope ?? null);
        const id = `e2e-client-${state.registrations.length}`;
        state.redirects.push(`register ${asked.redirect_uris.join(" ")}`);
        const failed = FAILED_REGISTRATIONS.find((kind) => kind === registrationForbidden);
        if (failed) return failRegistration(failed, response);
        if (registrationForbidden) {
          const path = URL.parse(asked.redirect_uris[0] ?? "")?.pathname;
          if (registrationForbidden === "namecheap")
            return json(response, 201, {
              client_id: id,
              token_endpoint_auth_method: "none",
              redirect_uris: path === "/callback" ? asked.redirect_uris : NAMECHEAP_REDIRECTS,
            });
          if (registrationForbidden === "forbidden" || path !== "/callback")
            return json(response, 403, REGISTRATION_FORBIDDEN);
          return json(response, 201, {
            client_id: id,
            token_endpoint_auth_method: "none",
            redirect_uris: DROPBOX_REDIRECTS,
          });
        }
        if (methodRequired && asked.token_endpoint_auth_method === undefined)
          return json(response, 400, METHOD_REQUIRED);
        const method = asked.token_endpoint_auth_method ?? "client_secret_basic";
        if (registrationRefused === "invalid_client_metadata" || registrationRefused === "invalid_redirect_uri") {
          if (asked.redirect_uris[0] !== "http://127.0.0.1:28417/callback")
            return json(response, 400, { error: registrationRefused });
        } else if (registrationRefused === "loopback_ip") {
          if (URL.parse(asked.redirect_uris[0] ?? "")?.hostname === "127.0.0.1")
            return json(response, 400, { error: "invalid_request" });
        } else if (registrationRefused) return json(response, 400, REGISTRATION_REFUSALS[registrationRefused]);
        if (!authMethods.includes(method))
          return json(response, 400, {
            code: "SC400",
            name: "APIError",
            message: "No supported Token Endpoint Auth Method provided.",
          });
        return json(response, 201, {
          client_id: id,
          ...(method === "none" && !secretForPublic ? {} : { client_secret: CLIENT_SECRET }),
          token_endpoint_auth_method: method,
          redirect_uris: asked.redirect_uris,
        });
      }
      if (request.method === "POST" && path === "/token") {
        const form = new URLSearchParams(await text(request));
        state.redirects.push(`token ${form.get("redirect_uri")}`);
        const withSecret = request.headers.authorization !== undefined || form.has("client_secret");
        state.tokenRequestsWithSecret.push(withSecret);
        const secretInBody =
          request.headers.authorization === undefined &&
          form.has("client_id") &&
          form.get("client_secret") === CLIENT_SECRET;
        const accepted =
          secretAccepted === "basic"
            ? basicSecret(request.headers.authorization)
            : secretAccepted
              ? secretInBody
              : !withSecret;
        if (!accepted)
          return json(response, 401, { error: "invalid_client", error_description: "client authentication failed" });
        if (tokenForbidden) return json(response, 403, { message: "403 Forbidden" });
        if (form.get("code") !== "e2e-grant") return json(response, 400, { error: "invalid_grant" });
        return json(response, 200, { access_token: ACCESS_TOKEN, token_type: "Bearer", expires_in: 3600 });
      }
      if (path !== "/mcp") return json(response, 404, { error: "not found" });
      if (request.headers.authorization === "Bearer refused-account")
        return json(response, 403, { message: "Forbidden" });
      const anonymousCall =
        accountRefused === "anonymousStream" && request.method === "POST" && !request.headers.authorization;
      if (request.headers.authorization !== `Bearer ${ACCESS_TOKEN}` && !anonymousCall)
        return json(
          response,
          401,
          { error: "unauthorized" },
          { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` },
        );
      if (accountRefused === "forbidden") return json(response, 403, { message: "403 Forbidden" });
      if (accountRefused === "insufficientScope")
        return json(
          response,
          403,
          { error: "insufficient_scope" },
          {
            "www-authenticate": `Bearer error="insufficient_scope", scope="mcp", resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
          },
        );
      const message = rpcRequest.parse(JSON.parse(await text(request)));
      if (message.method === "tools/list")
        while (anonymousCall && state.pagesOpened.length === 0) await new Promise((done) => setImmediate(done));
      return answerMcp(response, message, "client-refused", [
        { name: "list_projects", description: "list", inputSchema: { type: "object" } },
      ]);
    })().catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });
  });
  base = `http://127.0.0.1:${await listenOnLoopback(server)}`;
  return {
    url: `${base}/mcp`,
    ...state,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

const httpConfig = (url: string) => mcpServerConfig({ id: "client-refused", name: "client_refused", url });

async function runCase(
  name: string,
  authMethods: string[],
  attempts: number,
  {
    storedDiscovery = false,
    secretAccepted = false,
    registrationRefused = null,
    scopes = {},
    registrationForbidden = null,
    storedClient = null,
    storedClientRedirects = DROPBOX_REDIRECTS,
    storedClientLost = false,
    storedClientForgotten = false,
    relayDeepLink,
    accountRefused = null,
    tokenForbidden = false,
    storedTokens = false,
    refusedToken = false,
    code = "e2e-grant",
    secretForPublic = false,
    methodRequired = false,
    signInApp = false,
  }: {
    storedDiscovery?: boolean;
    secretAccepted?: SecretAccepted;
    registrationRefused?: RegistrationRefusal | null;
    scopes?: ScopeMetadata;
    registrationForbidden?: RegistrationForbidden | null;
    storedClient?: string | null;
    storedClientRedirects?: string[];
    storedClientLost?: boolean;
    storedClientForgotten?: boolean;
    relayDeepLink?: string | null;
    accountRefused?: AccountRefusal | null;
    tokenForbidden?: boolean;
    storedTokens?: boolean;
    refusedToken?: boolean;
    code?: string;
    secretForPublic?: boolean;
    methodRequired?: boolean;
    signInApp?: boolean;
  } = {},
): Promise<Case> {
  const server = await fakeServer(
    authMethods,
    secretAccepted,
    registrationRefused,
    scopes,
    registrationForbidden,
    accountRefused,
    tokenForbidden,
    secretForPublic,
    methodRequired,
  );
  const records = new Map<string, McpOAuthRecord>();
  if (storedClient)
    records.set(server.url, {
      client: {
        client_id: storedClient,
        token_endpoint_auth_method: "none",
        redirect_uris: storedClientRedirects,
        issuer: new URL(server.url).origin,
      },
      ...(storedClientLost ? { lostAt: Date.now() } : {}),
    });
  if (storedTokens || refusedToken)
    records.set(server.url, {
      client: { client_id: "e2e-client", token_endpoint_auth_method: "none", redirect_uris: [] },
      tokens: {
        access_token: refusedToken ? "refused-account" : ACCESS_TOKEN,
        token_type: "Bearer",
        expires_in: 3600,
        issuer: new URL(server.url).origin,
      },
      obtainedAt: Date.now(),
      discovery: {
        authorizationServerUrl: new URL(server.url).origin,
        resourceMetadataUrl: `${new URL(server.url).origin}/.well-known/oauth-protected-resource/mcp`,
      },
    });
  if (storedDiscovery)
    records.set(server.url, {
      discovery: {
        authorizationServerUrl: new URL(server.url).origin,
        resourceMetadataUrl: `${new URL(server.url).origin}/.well-known/oauth-protected-resource/mcp`,
      },
    });
  const oauth: McpOAuth = new McpOAuth({
    storage: memoryOAuthStorage(records),
    openExternal: async (page) => {
      server.pagesOpened.push(page);
      server.redirects.push(`page ${new URL(page).searchParams.get("redirect_uri")}`);
      const state = new URL(page).searchParams.get("state");
      assert.ok(state, "the page has a state");
      const forgotten = storedClientForgotten && new URL(page).searchParams.get("client_id") === storedClient;
      setTimeout(() => (forgotten ? oauth.cancelSignIn(server.url) : oauth.receiveAuthorizationCode(state, code)), 50);
    },
    redirectUrl: "http://127.0.0.1:28417/mcp-auth",
    signInTimeoutMs: 10_000,
  });
  let attempt = 0;
  const relayed = async (page: string) => {
    server.pagesOpened.push(page);
    server.redirects.push(`page ${new URL(page).searchParams.get("redirect_uri")}`);
    const state = new URL(page).searchParams.get("state");
    assert.ok(state, "the page has a state");
    setTimeout(() => {
      if (attempt < attempts - 1) oauth.cancelSignIn(server.url);
      else oauth.receiveAuthorizationCode(state, "e2e-grant");
    }, 50);
  };
  try {
    const authority = {
      accessToken: (url: string) => oauth.accessToken(url),
      signIn: (url: string) =>
        relayDeepLink === undefined ? oauth.signIn(url) : oauth.signIn(url, relayed, relayDeepLink ?? undefined),
    };
    const results: Case["attempts"] = [];
    if (signInApp)
      await runCauseEffect(
        oauth.saveSignInApp(server.url, { clientId: "e2e-app", clientSecret: CLIENT_SECRET, scope: "" }),
      );
    for (attempt = 0; attempt < attempts; attempt++) {
      if (signInApp && attempt > 0) await runCauseEffect(oauth.signOut(server.url));
      results.push(
        await runCauseEffect(inspectMcpServer(httpConfig(server.url), 10_000, undefined, authority, "here")),
      );
    }
    const silent = { accessToken: (url: string) => oauth.accessToken(url), signIn: () => null };
    const silentTest = accountRefused
      ? await runCauseEffect(inspectMcpServer(httpConfig(server.url), 10_000, undefined, silent, "here"))
      : null;
    return {
      name,
      attempts: results,
      ...(silentTest ? { silentTest: { error: silentTest.error, needs: silentTest.needs } } : {}),
      registrations: [...server.registrations],
      registrationScopes: [...server.registrationScopes],
      pageScopes: server.pagesOpened.map((page) => new URL(page).searchParams.get("scope")),
      tokenRequestsWithSecret: [...server.tokenRequestsWithSecret],
      pagesOpened: server.pagesOpened.length,
      redirects: [...server.redirects],
      storedClient: records.get(server.url)?.client !== undefined,
      signedIn: oauth.signedIn(server.url),
      previousSignInKept: records.get(server.url)?.tokens?.access_token === "refused-account",
      failures: [],
    };
  } finally {
    await runCauseEffect(oauth.close());
    await server.close();
  }
}

const signInError = (signIn: McpSignIn): Promise<string | null> =>
  runCauseEffect(
    Effect.gen(function* () {
      if (!(yield* signIn.begin())) return "the sign-in did not open a page";
      yield* signIn.complete();
      return null;
    }),
  ).catch((failure: unknown) => (failure instanceof Error ? failure.message : String(failure)));

const NEW_RELIC_MCP_URL = "https://mcp.newrelic.com/mcp/";
const NEW_RELIC_ISSUER = "https://oauth2.service.newrelic.com";
const NEW_RELIC_REGISTRATION = "https://dcr.service.newrelic.com/register";

async function newRelicCase(
  name: string,
  {
    issuer = NEW_RELIC_ISSUER,
    mcpUrl = NEW_RELIC_MCP_URL,
    storedClientRedirects = null,
    attempts = 1,
    offeredRedirect,
    openedHere = false,
    scopesSupported,
    storedClientLost = false,
    storedTokens = false,
    hostedRefused = false,
    localhostRefused = false,
    pageBlocksLoopbackIp = false,
    firewallBlocksLoopback = false,
    httpsReturnsOnly = false,
    savedApp = false,
    ownPort = 28_417,
  }: {
    issuer?: string;
    mcpUrl?: string;
    storedClientRedirects?: string[] | null;
    attempts?: number;
    offeredRedirect?: string;
    openedHere?: boolean;
    scopesSupported?: string[];
    storedClientLost?: boolean;
    storedTokens?: boolean;
    hostedRefused?: boolean;
    localhostRefused?: boolean;
    pageBlocksLoopbackIp?: boolean;
    firewallBlocksLoopback?: boolean;
    httpsReturnsOnly?: boolean;
    savedApp?: boolean;
    ownPort?: number;
  },
): Promise<Case> {
  const redirects: string[] = [];
  const registrations: (string | null)[] = [];
  const pages: string[] = [];
  const authorizationServer = new URL(issuer).origin;
  const realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const target = new URL(input instanceof Request ? input.url : input);
      if (
        target.origin === new URL(mcpUrl).origin &&
        target.pathname.startsWith("/.well-known/oauth-protected-resource")
      )
        return Response.json({ resource: mcpUrl, authorization_servers: [issuer] });
      if (
        target.origin === authorizationServer &&
        target.pathname.startsWith("/.well-known/oauth-authorization-server")
      )
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/oauth2/auth`,
          token_endpoint: `${issuer}/oauth2/token`,
          registration_endpoint: NEW_RELIC_REGISTRATION,
          ...(scopesSupported ? { scopes_supported: scopesSupported } : {}),
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: httpsReturnsOnly ? ["authorization_code"] : ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          ...(httpsReturnsOnly ? { client_id_metadata_document_supported: true } : {}),
        });
      if (target.href === NEW_RELIC_REGISTRATION && init?.method === "POST") {
        const asked = registrationRequest.parse(JSON.parse(String(init.body)));
        registrations.push(asked.token_endpoint_auth_method ?? null);
        redirects.push(`register ${asked.redirect_uris.join(" ")}`);
        if (firewallBlocksLoopback && asked.redirect_uris.some((address) => address.startsWith("http://")))
          return new Response("<html><h1>403 Forbidden</h1></html>", {
            status: 403,
            headers: { "content-type": "text/html" },
          });
        if (httpsReturnsOnly && asked.redirect_uris.some((address) => !address.startsWith("https://")))
          return Response.json(
            { error: "invalid_client_metadata", error_description: "Redirect URI must be an HTTPS/SSL URI." },
            { status: 400 },
          );
        const refused = [
          ...(hostedRefused ? ["https://openbot.run/mcp-sign-in/"] : []),
          ...(localhostRefused ? ["http://localhost"] : []),
        ];
        if (asked.redirect_uris.some((address) => refused.some((start) => address.startsWith(start))))
          return Response.json({ error: "invalid_redirect_uri" }, { status: 400 });
        return Response.json(
          {
            client_id: `e2e-new-relic-${registrations.length}`,
            token_endpoint_auth_method: "none",
            redirect_uris: asked.redirect_uris,
          },
          { status: 201 },
        );
      }
      if (target.href === `${issuer}/oauth2/token` && init?.method === "POST") {
        redirects.push(`token ${new URLSearchParams(String(init.body)).get("redirect_uri")}`);
        return Response.json({ access_token: ACCESS_TOKEN, token_type: "Bearer", expires_in: 3600 });
      }
      if (target.hostname.endsWith(".newrelic.com") || target.origin === authorizationServer)
        return Response.json({ error: "not_found" }, { status: 404 });
      return realFetch(input, init);
    },
    realFetch,
  );
  try {
    const key = mcpOAuthAccountKey(mcpUrl);
    assert.ok(key, "McpOAuth takes the New Relic MCP address");
    const records = new Map<string, McpOAuthRecord>();
    if (storedClientRedirects)
      records.set(key, {
        client: {
          client_id: "e2e-unfinished-new-relic",
          token_endpoint_auth_method: "none",
          redirect_uris: storedClientRedirects,
          issuer,
        },
        ...(storedClientLost ? { lostAt: 1 } : {}),
        ...(storedTokens
          ? { tokens: { access_token: "earlier-token", token_type: "Bearer" }, neededScope: "forms:write" }
          : {}),
      });
    const oauth: McpOAuth = new McpOAuth({
      storage: memoryOAuthStorage(records),
      openExternal: async (page) => {
        if (!openedHere) throw new Error("A relayed sign-in opened a page on the host.");
        await relayed(page);
      },
      redirectUrl: `http://127.0.0.1:${ownPort}/mcp-auth`,
      ...(openedHere ? { deepLinkRedirectUrl: () => offeredRedirect } : {}),
      signInTimeoutMs: 10_000,
      lookup: () => Effect.succeed(["162.247.241.14"]),
    });
    if (savedApp)
      await runCauseEffect(oauth.saveSignInApp(mcpUrl, { clientId: "e2e-saved-app", clientSecret: null, scope: "" }));
    let attempt = 0;
    const relayed = async (page: string) => {
      pages.push(page);
      redirects.push(`page ${new URL(page).searchParams.get("redirect_uri")}`);
      const state = new URL(page).searchParams.get("state");
      assert.ok(state, "the page has a state");
      const blocked =
        pageBlocksLoopbackIp && new URL(page).searchParams.get("redirect_uri")?.startsWith("http://127.") === true;
      setTimeout(() => {
        if (blocked || attempt < attempts - 1) oauth.cancelSignIn(mcpUrl);
        else oauth.receiveAuthorizationCode(state, "e2e-grant");
      }, 50);
    };
    const keptTokens: boolean[] = [];
    const results: Case["attempts"] = [];
    try {
      for (attempt = 0; attempt < attempts; attempt++) {
        const signIn = openedHere ? oauth.signIn(mcpUrl) : oauth.signIn(mcpUrl, relayed, offeredRedirect);
        assert.ok(signIn, "the New Relic sign-in starts");
        const error = await signInError(signIn);
        results.push({ toolCount: 0, error });
        if (storedTokens && attempt < attempts - 1)
          keptTokens.push(records.get(key)?.tokens?.access_token === "earlier-token");
      }
      return {
        name,
        attempts: results,
        registrations,
        registrationScopes: [],
        pageScopes: pages.map((page) => new URL(page).searchParams.get("scope")),
        tokenRequestsWithSecret: [],
        pagesOpened: pages.length,
        redirects,
        storedClient: records.get(key)?.client !== undefined,
        signedIn: oauth.signedIn(mcpUrl),
        previousSignInKept: keptTokens.every(Boolean),
        failures: [],
      };
    } finally {
      await runCauseEffect(oauth.close());
    }
  } finally {
    globalThis.fetch = realFetch;
  }
}

async function runSiteReturnCases(
  service: string,
  server: { mcpUrl: string; issuer: string; firewallBlocksLoopback?: boolean; httpsReturnsOnly?: boolean },
): Promise<{ entry: Case; expected: string[]; error: string | null }[]> {
  const here = { ...server, offeredRedirect: "openbot://mcp-auth", openedHere: true };
  const relay = MCP_OAUTH_RELAY_URL;
  const { web } = MCP_SIGN_IN_RETURN_URLS;
  const loopback = "http://127.0.0.1:28417/callback";
  const signedIn = (address: string) => [`register ${address}`, `page ${address}`, `token ${address}`];
  const signInCase = async (
    name: string,
    options: Parameters<typeof newRelicCase>[1],
    expected: string[],
    error: string | null = null,
  ) => ({ entry: await newRelicCase(`${service}-${name}`, options), expected, error });
  return [
    await signInCase("first-try-returns-through-the-site", here, signedIn(relay)),
    await signInCase("every-later-try-returns-through-the-site", { ...here, attempts: 3 }, [
      ...signedIn(relay).slice(0, 2),
      ...signedIn(relay).slice(0, 2),
      ...signedIn(relay),
    ]),
    await signInCase(
      "joined-desktop-returns-through-the-site",
      { ...server, offeredRedirect: "openbot://mcp-auth" },
      signedIn(relay),
    ),
    await signInCase("client-without-the-link-returns-through-the-site", server, signedIn(relay)),
    await signInCase("replaces-a-loopback-client", { ...here, storedClientRedirects: [loopback] }, signedIn(relay)),
    await signInCase(
      "replaces-a-link-client",
      { ...here, storedClientRedirects: ["openbot://mcp-auth"] },
      signedIn(relay),
    ),
    await signInCase(
      "keeps-the-earlier-sign-in-until-the-new-one-ends",
      { ...here, attempts: 2, storedClientRedirects: [loopback], storedTokens: true },
      [`register ${relay}`, `page ${relay}`, ...signedIn(relay)],
    ),
    await signInCase(
      "saved-sign-in-app-returns-through-the-site",
      { ...here, savedApp: true },
      signedIn(relay).slice(1),
    ),
    await signInCase("web-client-keeps-its-return", { ...server, offeredRedirect: web }, signedIn(web)),
    await signInCase(
      "refused-web-return-goes-through-the-site",
      { ...server, offeredRedirect: web, hostedRefused: true },
      [`register ${web}`, ...signedIn(relay)],
    ),
    await signInCase(
      "taken-return-port-opens-no-page",
      { ...here, ownPort: 28_999 },
      [],
      sourceText("error.backend.mcpSignInReturnTaken"),
    ),
    await signInCase(
      "taken-port-on-the-host-does-not-stop-a-joined-desktop",
      { ...server, ownPort: 28_999 },
      signedIn(relay),
    ),
    await signInCase(
      "other-issuer-keeps-loopback",
      { ...here, issuer: "https://signin.example.com", firewallBlocksLoopback: false, httpsReturnsOnly: false },
      signedIn(loopback),
    ),
  ];
}

function callbackStatus(address: string, port: number, host: string): Promise<number | string> {
  return new Promise((done) => {
    const sent = httpRequest(
      { host: address, port, path: "/callback?code=e2e-grant&state=e2e-state", headers: { host }, agent: false },
      (response) => {
        response.resume();
        response.on("end", () => done(response.statusCode ?? 0));
      },
    );
    sent.on("error", (error: NodeJS.ErrnoException) => done(error.code ?? error.message));
    sent.end();
  });
}

function occupyIpv6(server: Server, port: number): Promise<number> {
  return new Promise((done, failed) => {
    server.once("error", failed);
    server.listen(port, "::1", () => {
      const address = server.address();
      done(address !== null && typeof address === "object" ? address.port : 0);
    });
  });
}

const OTHER_SIGN_IN = "state-of-another-sign-in";

async function localRefusalAnswers(): Promise<ListenerCase["answers"]> {
  const server = await fakeServer(["none"], false, null);
  const relayed: string[] = [];
  const pageStatuses: number[] = [];
  const listener = await startMcpOAuthRedirectServer({
    deliver: () => false,
    refuse: (state) => oauth.refuseAuthorization(state),
    relayRefusal: (state) => void relayed.push(state),
    language: { locale: "en", translate: translateFor("en") },
  });
  const oauth: McpOAuth = new McpOAuth({
    storage: memoryOAuthStorage(new Map<string, McpOAuthRecord>()),
    openExternal: async (page) => {
      const { searchParams } = new URL(page);
      for (const state of [OTHER_SIGN_IN, searchParams.get("state") ?? ""]) {
        const back = new URL(searchParams.get("redirect_uri") ?? "");
        back.search = new URLSearchParams({ error: "access_denied", state }).toString();
        pageStatuses.push((await fetch(back)).status);
      }
    },
    redirectUrl: listener.redirectUrl,
    signInTimeoutMs: 10_000,
  });
  try {
    const signIn = oauth.signIn(server.url);
    assert.ok(signIn, "the sign-in starts");
    const error = await signInError(signIn);
    return {
      refusedSignIn: error ?? "signed in",
      refusedPages: pageStatuses.join(),
      relayedRefusals: relayed.join(),
    };
  } finally {
    await runCauseEffect(oauth.close());
    await listener.close();
    await server.close();
  }
}

async function listenerCase(): Promise<ListenerCase> {
  const start = (preferredPort?: number) =>
    startMcpOAuthRedirectServer({
      deliver: () => true,
      refuse: () => false,
      relayRefusal: () => undefined,
      language: { locale: "en", translate: translateFor("en") },
      ...(preferredPort === undefined ? {} : { preferredPort }),
    });
  const listener = await start();
  const port = Number(new URL(listener.redirectUrl).port);
  const answers: ListenerCase["answers"] = {
    ipv4: await callbackStatus("127.0.0.1", port, `localhost:${port}`),
    ipv6: await callbackStatus("::1", port, `localhost:${port}`),
    ipv6OtherHost: await callbackStatus("::1", port, "example.com"),
  };
  await listener.close();
  answers.ipv6AfterClose = await callbackStatus("::1", port, `localhost:${port}`);
  const other = createServer((_request, response) => response.writeHead(418).end());
  const taken = await occupyIpv6(other, 0);
  const second = await start(taken);
  answers.keepsPort = Number(new URL(second.redirectUrl).port) === taken ? 200 : 0;
  answers.ipv4WithIpv6Taken = await callbackStatus("127.0.0.1", taken, `localhost:${taken}`);
  await second.close();
  await new Promise<void>((done) => other.close(() => done()));
  Object.assign(answers, await localRefusalAnswers());
  const expected = {
    ipv4: 200,
    ipv6: 200,
    ipv6OtherHost: 403,
    ipv6AfterClose: "ECONNREFUSED",
    keepsPort: 200,
    ipv4WithIpv6Taken: 200,
    refusedSignIn: sourceText("error.backend.mcpSignInRefused"),
    refusedPages: "400,400",
    relayedRefusals: OTHER_SIGN_IN,
  };
  return {
    answers,
    failures: Object.entries(expected).flatMap(([name, answer]) =>
      answers[name] === answer ? [] : [`listener ${name} gave ${answers[name]}, expected ${answer}`],
    ),
  };
}

const HEYGEN_MCP_URL = "https://mcp.heygen.com/mcp/v1/";
const HEYGEN_ISSUER = "https://api2.heygen.com";
const CLIENT_DOCUMENT_URL = "https://openbot.run/oauth/mcp-client.json";
const HEYGEN_CLIENTS = { shared: "e2e-heygen-shared-client", app: "e2e-heygen-sign-in-app" } as const;

async function heyGenCase(
  name: string,
  {
    mcpUrl = HEYGEN_MCP_URL,
    issuer = HEYGEN_ISSUER,
    offeredRedirect,
    document = "current",
    documentSupported = true,
    registers = true,
    stored = null,
    renew = false,
    asksOffer = false,
  }: {
    mcpUrl?: string;
    issuer?: string;
    offeredRedirect?: string;
    asksOffer?: boolean;
    document?: "current" | "loopback-only" | "unreachable";
    documentSupported?: boolean;
    registers?: boolean;
    stored?: "shared" | "document" | "app" | null;
    renew?: boolean;
  },
): Promise<Case> {
  const ownListener = "http://127.0.0.1:28417/mcp-auth";
  const listed = [ownListener, MCP_SIGN_IN_RETURN_URLS.app, MCP_SIGN_IN_RETURN_URLS.web];
  const steps: string[] = [];
  const registrations: (string | null)[] = [];
  const pages: string[] = [];
  const clientName = (id: string | null) =>
    id === CLIENT_DOCUMENT_URL ? "document" : id === HEYGEN_CLIENTS.shared ? "shared" : "app";
  const accepts = (id: string | null, address: string) =>
    address.startsWith("http://127.0.0.1:") || (id === CLIENT_DOCUMENT_URL && listed.includes(address));
  const realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const target = new URL(input instanceof Request ? input.url : input);
      if (target.href === CLIENT_DOCUMENT_URL) {
        if (document === "unreachable") throw new TypeError("fetch failed");
        return Response.json({
          client_id: CLIENT_DOCUMENT_URL,
          redirect_uris: document === "current" ? listed : [ownListener],
        });
      }
      if (target.pathname.startsWith("/.well-known/oauth-protected-resource"))
        return Response.json({ resource: new URL(mcpUrl).origin, authorization_servers: [issuer] });
      if (target.pathname.startsWith("/.well-known/oauth-authorization-server"))
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/v1/oauth/authorize`,
          token_endpoint: `${issuer}/v1/oauth/token`,
          ...(registers ? { registration_endpoint: `${issuer}/v1/oauth/register` } : {}),
          client_id_metadata_document_supported: documentSupported,
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
        });
      if (target.href === `${issuer}/v1/oauth/register` && init?.method === "POST") {
        const asked = registrationRequest.parse(JSON.parse(String(init.body)));
        registrations.push(asked.token_endpoint_auth_method ?? null);
        steps.push(`register ${asked.redirect_uris.join(" ")}`);
        return Response.json(
          {
            client_id: HEYGEN_CLIENTS.shared,
            client_name: "HeyGen MCP Default",
            token_endpoint_auth_method: "none",
            redirect_uris: asked.redirect_uris,
          },
          { status: 201 },
        );
      }
      if (target.href === `${issuer}/v1/oauth/token` && init?.method === "POST") {
        const form = new URLSearchParams(String(init.body));
        const address = form.get("redirect_uri");
        steps.push(["token", clientName(form.get("client_id")), address ?? form.get("grant_type")].join(" "));
        return Response.json({
          access_token: ACCESS_TOKEN,
          refresh_token: "e2e-refresh-token",
          token_type: "Bearer",
          expires_in: renew && address ? 1 : 3600,
        });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    },
    realFetch,
  );
  const key = mcpOAuthAccountKey(mcpUrl);
  assert.ok(key, "McpOAuth takes the MCP address");
  const records = new Map<string, McpOAuthRecord>();
  if (stored === "app") records.set(key, { app: { clientId: HEYGEN_CLIENTS.app, issuer } });
  else if (stored)
    records.set(key, {
      client: {
        client_id: stored === "shared" ? HEYGEN_CLIENTS.shared : CLIENT_DOCUMENT_URL,
        token_endpoint_auth_method: "none",
        redirect_uris: [stored === "shared" ? (offeredRedirect ?? ownListener) : ownListener],
        issuer,
      },
      discovery: { authorizationServerUrl: issuer },
    });
  const oauth: McpOAuth = new McpOAuth({
    storage: memoryOAuthStorage(records),
    openExternal: async () => {
      throw new Error("A relayed sign-in opened a page on the host.");
    },
    redirectUrl: ownListener,
    signInTimeoutMs: 10_000,
    lookup: () => Effect.succeed(["162.247.241.14"]),
  });
  try {
    if (asksOffer) steps.push(`offer ${await runCauseEffect(oauth.signInOffer(mcpUrl))}`);
    const signIn = oauth.signIn(
      mcpUrl,
      async (page) => {
        pages.push(page);
        const { searchParams } = new URL(page);
        const id = searchParams.get("client_id");
        const address = searchParams.get("redirect_uri") ?? "";
        const state = searchParams.get("state");
        assert.ok(state, "the page has a state");
        steps.push(`${accepts(id, address) ? "page" : "refused-page"} ${clientName(id)} ${address}`);
        setTimeout(() => {
          if (accepts(id, address)) oauth.receiveAuthorizationCode(state, "e2e-grant");
          else oauth.cancelSignIn(mcpUrl);
        }, 50);
      },
      offeredRedirect,
    );
    assert.ok(signIn, "the sign-in starts");
    const error = await signInError(signIn);
    if (renew && error === null) await runCauseEffect(oauth.accessToken(mcpUrl));
    return {
      name,
      attempts: [{ toolCount: 0, error }],
      registrations,
      registrationScopes: [],
      pageScopes: pages.map((page) => new URL(page).searchParams.get("scope")),
      tokenRequestsWithSecret: [],
      pagesOpened: pages.length,
      redirects: steps,
      storedClient: records.get(key)?.client !== undefined,
      signedIn: oauth.signedIn(mcpUrl),
      previousSignInKept: false,
      failures: [],
    };
  } finally {
    await runCauseEffect(oauth.close());
    globalThis.fetch = realFetch;
  }
}

function check(entry: Case, condition: boolean, text: string): void {
  if (!condition) entry.failures.push(text);
}

async function main(): Promise<void> {
  await mkdir(out, { recursive: true });
  try {
    const listed = await runCase("public-client-when-listed", ["client_secret_basic", "client_secret_post", "none"], 1);
    const [first] = listed.attempts;
    check(listed, first?.error === null, `the sign-in failed: ${first?.error}`);
    check(listed, first?.toolCount === 1, "the tools were not listed after the sign-in");
    check(listed, listed.registrations.join() === "none", `the registration asked for ${listed.registrations.join()}`);
    check(listed, listed.tokenRequestsWithSecret.join() === "false", "a token request carried a client secret");
    check(listed, listed.signedIn, "no token is stored after the sign-in");
    report.cases.push(listed);

    const cached = await runCase("public-client-with-stored-discovery", ["client_secret_basic", "none"], 1, {
      storedDiscovery: true,
    });
    check(cached, cached.attempts[0]?.error === null, `the sign-in failed: ${cached.attempts[0]?.error}`);
    check(cached, cached.registrations.join() === "none", `the registration asked for ${cached.registrations.join()}`);
    check(cached, cached.tokenRequestsWithSecret.join() === "false", "a token request carried a client secret");
    check(cached, cached.signedIn, "no token is stored after the sign-in");
    report.cases.push(cached);

    const unlisted = await runCase("secret-client-refused", ["client_secret_basic"], 2);
    const refused = sourceText("error.backend.mcpSignInClientRefused");
    for (const [index, attempt] of unlisted.attempts.entries()) {
      check(unlisted, attempt.error === refused, `attempt ${index + 1} reported: ${attempt.error}`);
      check(unlisted, !attempt.error?.includes(CLIENT_SECRET), `attempt ${index + 1} quoted the client secret`);
    }
    check(
      unlisted,
      unlisted.registrations.join() === "client_secret_basic,client_secret_basic",
      `the registrations were ${unlisted.registrations.join()}`,
    );
    check(unlisted, !unlisted.storedClient, "the refused client is still stored");
    check(unlisted, !unlisted.signedIn, "a token is stored after a refused sign-in");
    report.cases.push(unlisted);

    const legalZoom = await runCase(
      "secret-basic-and-post-method-required",
      ["client_secret_basic", "client_secret_post"],
      1,
      {
        secretAccepted: true,
        methodRequired: true,
      },
    );
    check(legalZoom, legalZoom.attempts[0]?.error === null, `the sign-in failed: ${legalZoom.attempts[0]?.error}`);
    check(legalZoom, legalZoom.attempts[0]?.toolCount === 1, "the tools were not listed after the sign-in");
    check(
      legalZoom,
      legalZoom.registrations.join() === "client_secret_post",
      `the registration asked for ${legalZoom.registrations.join()}`,
    );
    check(
      legalZoom,
      legalZoom.tokenRequestsWithSecret.join() === "true",
      "the token request did not carry the client secret",
    );
    check(legalZoom, legalZoom.signedIn, "no token is stored after the sign-in");
    report.cases.push(legalZoom);

    const pythonSdk = await runCase(
      "secret-post-and-basic-client-id-in-body",
      ["client_secret_post", "client_secret_basic"],
      2,
      { secretAccepted: true },
    );
    for (const [index, attempt] of pythonSdk.attempts.entries())
      check(pythonSdk, attempt.error === null, `attempt ${index + 1} reported: ${attempt.error}`);
    check(pythonSdk, pythonSdk.attempts[0]?.toolCount === 1, "the tools were not listed after the sign-in");
    check(
      pythonSdk,
      pythonSdk.registrations.join() === "client_secret_post",
      `the registrations were ${pythonSdk.registrations.join()}`,
    );
    check(pythonSdk, pythonSdk.signedIn, "no token is stored after the sign-in");
    report.cases.push(pythonSdk);

    const basicOnly = await runCase("secret-basic-only-accepted", ["client_secret_basic"], 1, {
      secretAccepted: "basic",
    });
    check(basicOnly, basicOnly.attempts[0]?.error === null, `the sign-in failed: ${basicOnly.attempts[0]?.error}`);
    check(
      basicOnly,
      basicOnly.registrations.join() === "client_secret_basic",
      `the registration asked for ${basicOnly.registrations.join()}`,
    );
    check(basicOnly, basicOnly.signedIn, "no token is stored after the sign-in");
    report.cases.push(basicOnly);

    const make = await runCase("secret-post-only", ["client_secret_post"], 1, { secretAccepted: true });
    check(make, make.attempts[0]?.error === null, `the sign-in failed: ${make.attempts[0]?.error}`);
    check(make, make.attempts[0]?.toolCount === 1, "the tools were not listed after the sign-in");
    check(
      make,
      make.registrations.join() === "client_secret_post",
      `the registration asked for ${make.registrations.join()}`,
    );
    check(make, make.tokenRequestsWithSecret.join() === "true", "the token request did not carry the client secret");
    check(make, make.signedIn, "no token is stored after the sign-in");
    report.cases.push(make);

    const makeCached = await runCase("secret-post-only-with-stored-discovery", ["client_secret_post"], 1, {
      storedDiscovery: true,
      secretAccepted: true,
    });
    check(makeCached, makeCached.attempts[0]?.error === null, `the sign-in failed: ${makeCached.attempts[0]?.error}`);
    check(
      makeCached,
      makeCached.registrations.join() === "client_secret_post",
      `the registration asked for ${makeCached.registrations.join()}`,
    );
    check(makeCached, makeCached.signedIn, "no token is stored after the sign-in");
    report.cases.push(makeCached);

    const bothSecretMethods = ["client_secret_basic", "client_secret_post"];
    for (const { name, secretAccepted, error, tokenRequests } of [
      { name: "sign-in-app-post-only", secretAccepted: true, error: null, tokenRequests: 4 },
      { name: "sign-in-app-basic-only", secretAccepted: "basic", error: null, tokenRequests: 2 },
      {
        name: "sign-in-app-refused",
        secretAccepted: false,
        error: sourceText("error.backend.mcpSignInAppRefused"),
        tokenRequests: 4,
      },
    ] as const) {
      const app = await runCase(name, bothSecretMethods, 2, { secretAccepted, signInApp: true });
      for (const [index, attempt] of app.attempts.entries())
        check(app, attempt.error === error, `attempt ${index + 1} reported: ${attempt.error}`);
      check(
        app,
        app.tokenRequestsWithSecret.length === tokenRequests,
        `the two sign-ins sent ${app.tokenRequestsWithSecret.length} token requests`,
      );
      check(app, app.signedIn === (error === null), `the app is signed in: ${app.signedIn}`);
      report.cases.push(app);
    }

    const revenueCat = await runCase("registration-refused-invalid-client", ["client_secret_basic", "none"], 2, {
      registrationRefused: "revenueCat",
    });
    const registrationRefused = sourceText("error.backend.mcpRegistrationRefused");
    for (const [index, attempt] of revenueCat.attempts.entries())
      check(revenueCat, attempt.error === registrationRefused, `attempt ${index + 1} reported: ${attempt.error}`);
    check(
      revenueCat,
      revenueCat.registrations.join() === "none,none,none,none",
      `the registrations were ${revenueCat.registrations.join()}`,
    );
    check(revenueCat, revenueCat.pagesOpened === 0, "a sign-in page opened with no registered client");
    check(revenueCat, !revenueCat.storedClient, "a client is stored after a refused registration");
    check(revenueCat, !revenueCat.signedIn, "a token is stored after a refused registration");
    report.cases.push(revenueCat);

    const omnisend = await runCase("registration-refused-unknown-application", ["none"], 2, {
      registrationRefused: "omnisend",
    });
    for (const [index, attempt] of omnisend.attempts.entries())
      check(omnisend, attempt.error === registrationRefused, `attempt ${index + 1} reported: ${attempt.error}`);
    check(omnisend, omnisend.pagesOpened === 0, "a sign-in page opened with no registered client");
    check(omnisend, !omnisend.storedClient, "a client is stored after a refused registration");
    check(omnisend, !omnisend.signedIn, "a token is stored after a refused registration");
    report.cases.push(omnisend);

    const callback = "http://127.0.0.1:28417/callback";
    const localhost = "http://localhost:28417/mcp-auth";
    const loopback = "http://127.0.0.1:28417/mcp-auth";
    const tessie = await runCase("registration-refused-no-template", ["none"], 1, { registrationRefused: "tessie" });
    const [tessieAttempt] = tessie.attempts;
    check(tessie, tessieAttempt?.error === registrationRefused, `the attempt reported: ${tessieAttempt?.error}`);
    check(tessie, tessie.pagesOpened === 0, "a sign-in page opened with no registered client");
    check(tessie, !tessie.storedClient, "a client is stored after a refused registration");
    check(tessie, !tessie.signedIn, "a token is stored after a refused registration");
    check(
      tessie,
      tessie.redirects.join() ===
        [
          `register ${callback}`,
          "register http://localhost:28417/callback",
          `register ${loopback}`,
          `register ${localhost}`,
        ].join(),
      `the addresses were ${tessie.redirects.join()}`,
    );
    report.cases.push(tessie);

    const accountRefused = sourceText("error.backend.mcpSignInAccountRefused");
    const gitlab = await runCase("account-refused-after-sign-in", ["none"], 1, { accountRefused: "forbidden" });
    const [signInAttempt] = gitlab.attempts;
    check(gitlab, signInAttempt?.error === accountRefused, `the sign-in reported: ${signInAttempt?.error}`);
    check(gitlab, gitlab.signedIn, "no token is stored after the sign-in");
    check(
      gitlab,
      gitlab.silentTest?.error === accountRefused,
      `the Test with the saved sign-in reported: ${gitlab.silentTest?.error}`,
    );
    check(gitlab, gitlab.silentTest?.needs === null, `the Test asked for: ${gitlab.silentTest?.needs}`);
    report.cases.push(gitlab);

    const recovered = await runCase("saved-account-refused", ["none"], 1, { refusedToken: true });
    check(recovered, recovered.pagesOpened === 1, "expected one sign-in page for the refused account");
    check(recovered, recovered.attempts[0]?.toolCount === 1, "the new account could not list tools");
    check(recovered, recovered.signedIn, "the new sign-in was not saved");
    report.cases.push(recovered);

    const refusedAgain = await runCase("both-accounts-refused", ["none"], 1, {
      refusedToken: true,
      accountRefused: "forbidden",
    });
    check(refusedAgain, refusedAgain.pagesOpened === 1, "expected just one sign-in page");
    check(refusedAgain, refusedAgain.attempts[0]?.error === accountRefused, "the second refusal was lost");
    report.cases.push(refusedAgain);

    const originMetadata = await runCase("saved-account-refused-origin-metadata", ["none"], 1, {
      refusedToken: true,
      scopes: { resource: null },
    });
    check(originMetadata, originMetadata.pagesOpened === 1, "expected one sign-in page from the origin metadata");
    check(originMetadata, originMetadata.attempts[0]?.toolCount === 1, "the new account could not list tools");
    report.cases.push(originMetadata);

    const openPage = await runCase("page-open-before-tools-listed", ["none"], 1, { accountRefused: "anonymousStream" });
    check(openPage, openPage.pagesOpened === 1, "expected the first sign-in page to stay the only one");
    check(openPage, openPage.attempts[0]?.error === null, `the sign-in failed: ${openPage.attempts[0]?.error}`);
    check(openPage, openPage.signedIn, "the finished sign-in page was dropped");
    report.cases.push(openPage);

    const scopeMissing = await runCase("new-account-lacks-scope", ["none"], 1, { accountRefused: "insufficientScope" });
    check(
      scopeMissing,
      scopeMissing.attempts[0]?.error === sourceText("error.backend.mcpSignInNotAccepted"),
      `the sign-in reported: ${scopeMissing.attempts[0]?.error}`,
    );
    report.cases.push(scopeMissing);

    const stepUp = await runCase("account-scope-step-up", ["none"], 0, {
      accountRefused: "insufficientScope",
      storedTokens: true,
    });
    const signInRequired = sourceText("error.backend.mcpSignInRequired");
    check(
      stepUp,
      stepUp.silentTest?.error === signInRequired,
      `the Test with the saved sign-in reported: ${stepUp.silentTest?.error}`,
    );
    check(stepUp, stepUp.silentTest?.needs === "sign_in", `the Test asked for: ${stepUp.silentTest?.needs}`);
    report.cases.push(stepUp);

    const enrich = await runCase("public-registration-with-secret", ["client_secret_post", "none"], 1, {
      secretAccepted: true,
      secretForPublic: true,
    });
    check(enrich, enrich.attempts[0]?.error === null, `the sign-in failed: ${enrich.attempts[0]?.error}`);
    check(enrich, enrich.attempts[0]?.toolCount === 1, "the tools were not listed after the sign-in");
    check(enrich, enrich.registrations.join() === "none", `the registration asked for ${enrich.registrations.join()}`);
    check(
      enrich,
      enrich.tokenRequestsWithSecret.join() === "true",
      "the token request did not carry the client secret",
    );
    check(enrich, enrich.signedIn, "no token is stored after the sign-in");
    report.cases.push(enrich);

    const tokenRefused = await runCase("token-endpoint-forbidden", ["none"], 1, { tokenForbidden: true });
    const notAccepted = sourceText("error.backend.mcpSignInNotAccepted");
    check(
      tokenRefused,
      tokenRefused.attempts[0]?.error === notAccepted,
      `the sign-in reported: ${tokenRefused.attempts[0]?.error}`,
    );
    check(tokenRefused, !tokenRefused.signedIn, "a token is stored after a refused grant");
    report.cases.push(tokenRefused);

    const failedExchange = await runCase("saved-account-exchange-forbidden", ["none"], 1, {
      refusedToken: true,
      tokenForbidden: true,
    });
    check(failedExchange, failedExchange.pagesOpened === 1, "the failed exchange opened another page");
    check(failedExchange, failedExchange.attempts[0]?.error === notAccepted, "the exchange error was lost");
    check(failedExchange, failedExchange.signedIn, "the failed exchange removed the previous sign-in");
    report.cases.push(failedExchange);

    const expiredCode = await runCase("saved-account-exchange-invalid-grant", ["none"], 1, {
      refusedToken: true,
      code: "expired-grant",
    });
    check(expiredCode, expiredCode.pagesOpened === 1, "the failed exchange opened another page");
    check(expiredCode, expiredCode.attempts[0]?.error !== null, "the exchange error was lost");
    check(expiredCode, expiredCode.previousSignInKept, "the refused code removed the previous sign-in");
    report.cases.push(expiredCode);

    const refusedClient = await runCase("saved-account-exchange-invalid-client", ["client_secret_basic"], 1, {
      refusedToken: true,
    });
    check(refusedClient, refusedClient.pagesOpened === 1, "the failed exchange opened another page");
    check(
      refusedClient,
      refusedClient.attempts[0]?.error === refused,
      `the sign-in reported: ${refusedClient.attempts[0]?.error}`,
    );
    check(refusedClient, refusedClient.previousSignInKept, "the refused client removed the previous sign-in");
    check(refusedClient, refusedClient.storedClient, "the client of the previous sign-in was removed");
    report.cases.push(refusedClient);

    for (const registrationRefused of ["revenueCat", "omnisend"] as const) {
      const registration = await runCase(`saved-account-registration-refused-${registrationRefused}`, ["none"], 1, {
        refusedToken: true,
        registrationRefused,
      });
      check(registration, registration.pagesOpened === 0, "a page opened with no registered client");
      check(registration, registration.attempts[0]?.error !== null, "the registration error was lost");
      check(registration, registration.previousSignInKept, "the refused registration removed the previous sign-in");
      check(registration, registration.storedClient, "the client of the previous sign-in was removed");
      report.cases.push(registration);
    }

    const signedInAt = (address: string) => [`register ${address}`, `page ${address}`, `token ${address}`];
    const savedClient = {
      storedClient: "e2e-saved-client",
      storedClientRedirects: [loopback],
      storedClientLost: true,
    };
    const addressCases: { name: string; options: Parameters<typeof runCase>[3]; expected: string[] }[] = [
      {
        name: "registration-forbidden-except-callback",
        options: { registrationForbidden: "dropbox" },
        expected: signedInAt(callback),
      },
      {
        name: "registration-with-no-port-is-renewed",
        options: { registrationForbidden: "dropbox", storedClient: "e2e-dropbox-client" },
        expected: signedInAt(callback),
      },
      {
        name: "unfinished-client-registers-callback",
        options: { storedClient: "e2e-unfinished-client", storedClientRedirects: [loopback] },
        expected: signedInAt(callback),
      },
      {
        name: "lost-sign-in-keeps-its-address",
        options: { storedClient: "e2e-lost-client", storedClientRedirects: [loopback], storedClientLost: true },
        expected: signedInAt(loopback),
      },
      {
        name: "forgotten-client-signs-in-on-the-first-try",
        options: { ...savedClient, storedClientForgotten: true },
        expected: signedInAt(loopback),
      },
      ...FAILED_REGISTRATIONS.map((registrationForbidden) => ({
        name: `failed-registration-uses-the-saved-client-${registrationForbidden}`,
        options: { ...savedClient, registrationForbidden },
        expected: signedInAt(loopback),
      })),
      {
        name: "opened-elsewhere-keeps-mcp-auth",
        options: {
          storedClient: "e2e-unfinished-callback-client",
          storedClientRedirects: [callback],
          relayDeepLink: null,
        },
        expected: signedInAt(loopback),
      },
      {
        name: "opened-elsewhere-after-lost-callback-sign-in",
        options: {
          storedClient: "e2e-lost-callback-client",
          storedClientRedirects: [callback],
          storedClientLost: true,
          relayDeepLink: null,
        },
        expected: signedInAt(loopback),
      },
      {
        name: "registration-replaces-address-except-callback",
        options: { registrationForbidden: "namecheap" },
        expected: signedInAt(callback),
      },
      {
        name: "opened-elsewhere-registration-replaces-address",
        options: { registrationForbidden: "namecheap", relayDeepLink: null },
        expected: [`register ${loopback}`, ...signedInAt(callback)],
      },
    ];
    for (const { name, options, expected } of addressCases) {
      const entry = await runCase(name, ["none"], 1, options);
      check(entry, entry.attempts[0]?.error === null, `the sign-in failed: ${entry.attempts[0]?.error}`);
      check(entry, entry.attempts[0]?.toolCount === 1, "the tools were not listed after the sign-in");
      check(entry, entry.redirects.join() === expected.join(), `the addresses were ${entry.redirects.join()}`);
      check(entry, entry.storedClient, "no client is stored after the sign-in");
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }

    const newRelicSignIn = signedInAt(callback);
    const newRelicCases = [
      { entry: await newRelicCase("new-relic-opened-elsewhere-registers-callback", {}), expected: newRelicSignIn },
      {
        entry: await newRelicCase("new-relic-opened-elsewhere-replaces-unfinished-mcp-auth-client", {
          storedClientRedirects: [loopback],
        }),
        expected: newRelicSignIn,
      },
      {
        entry: await newRelicCase("new-relic-opened-elsewhere-renews-callback-client", {
          storedClientRedirects: [callback],
        }),
        expected: newRelicSignIn,
      },
      {
        entry: await newRelicCase("new-relic-address-with-other-issuer-keeps-mcp-auth", {
          issuer: "https://login.example.com",
        }),
        expected: [`register ${loopback}`, `page ${loopback}`, `token ${loopback}`],
      },
    ];
    const newRelicLocalhost = "http://localhost:28417/callback";
    newRelicCases.push(
      {
        entry: await newRelicCase("new-relic-eu-opened-elsewhere-registers-callback", {
          mcpUrl: "https://mcp.eu.newrelic.com/mcp/",
        }),
        expected: newRelicSignIn,
      },
      {
        entry: await newRelicCase("new-relic-web-client-skips-hosted-return", {
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
        }),
        expected: newRelicSignIn,
      },
      {
        entry: await newRelicCase("new-relic-phone-skips-hosted-return", {
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.app,
        }),
        expected: newRelicSignIn,
      },
      {
        entry: await newRelicCase("other-issuer-web-client-keeps-hosted-return", {
          issuer: "https://login.example.com",
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
        }),
        expected: ["register", "page", "token"].map((step) => `${step} ${MCP_SIGN_IN_RETURN_URLS.web}`),
      },
      {
        entry: await newRelicCase("new-relic-opened-elsewhere-retries-unanswered-callback", {
          attempts: 3,
          offeredRedirect: "openbot://mcp-auth",
        }),
        expected: [
          `register ${callback}`,
          `page ${callback}`,
          `register ${newRelicLocalhost}`,
          `page ${newRelicLocalhost}`,
          `register ${callback}`,
          `page ${callback}`,
          `token ${callback}`,
        ],
      },
    );
    for (const { entry, expected } of newRelicCases) {
      check(entry, entry.attempts.at(-1)?.error === null, `the sign-in failed: ${entry.attempts.at(-1)?.error}`);
      check(entry, entry.redirects.join() === expected.join(), `the addresses were ${entry.redirects.join()}`);
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }

    const siteReturnCases = [
      ...(await runSiteReturnCases("tradingview", {
        mcpUrl: "https://mcp.tradingview.com/mcp",
        issuer: "https://www.tradingview.com",
      })),
      ...(await runSiteReturnCases("nocfo", {
        mcpUrl: "https://mcp.nocfo.io/",
        issuer: "https://login.nocfo.io",
        firewallBlocksLoopback: true,
      })),
      ...(await runSiteReturnCases("found", {
        mcpUrl: "https://my.found.com/api/mcp",
        issuer: "https://my.found.com",
        httpsReturnsOnly: true,
      })),
    ];
    for (const { entry, expected, error } of siteReturnCases) {
      check(entry, entry.attempts.at(-1)?.error === error, `the sign-in ended with ${entry.attempts.at(-1)?.error}`);
      check(entry, entry.redirects.join() === expected.join(), `the addresses were ${entry.redirects.join()}`);
      check(entry, entry.signedIn === (error === null), "the stored sign-in does not match the result");
      check(entry, entry.previousSignInKept, "the earlier sign-in was lost before the new one finished");
      report.cases.push(entry);
    }

    const octoparse = {
      mcpUrl: "https://mcp.octoparse.com",
      issuer: "https://identity.octoparse.com",
      scopesSupported: ["openid", "profile", "offline_access"],
    };
    const canva = {
      mcpUrl: "https://mcp.canva.com/mcp",
      issuer: "https://mcp.canva.com",
      scopesSupported: ["read"],
    };
    const swiggy = { issuer: "https://mcp.swiggy.com/auth", scopesSupported: ["mcp:tools"] };
    const base44 = {
      mcpUrl: "https://app.base44.com/mcp",
      issuer: "https://app.base44.com",
      scopesSupported: ["apps:read"],
    };
    const link = "openbot://mcp-auth";
    const tries = (...addresses: string[]) =>
      addresses.flatMap((address) => [`register ${address}`, `page ${address}`]).concat(`token ${addresses.at(-1)}`);
    const spacemail = { mcpUrl: "https://mcp.spacemail.com/mcp", issuer: "https://id.service.spaceship.com" };
    const spacemailTries = tries(callback, newRelicLocalhost, callback);
    const spacemailCases = [
      {
        entry: await newRelicCase("spacemail-tries-after-a-cancelled-one-never-use-the-link", {
          ...spacemail,
          attempts: 3,
          offeredRedirect: link,
          openedHere: true,
        }),
        expected: spacemailTries,
      },
      {
        entry: await newRelicCase("spacemail-opened-elsewhere-never-uses-the-link", {
          ...spacemail,
          attempts: 3,
          offeredRedirect: link,
        }),
        expected: spacemailTries,
      },
      {
        entry: await newRelicCase("spacemail-web-client-skips-hosted-return", {
          ...spacemail,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
        }),
        expected: tries(callback),
      },
      {
        entry: await newRelicCase("spacemail-phone-skips-hosted-return", {
          ...spacemail,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.app,
        }),
        expected: tries(callback),
      },
    ];
    for (const { entry, expected } of spacemailCases) {
      check(entry, entry.attempts.at(-1)?.error === null, `the sign-in failed: ${entry.attempts.at(-1)?.error}`);
      check(entry, entry.redirects.join() === expected.join(), `the addresses were ${entry.redirects.join()}`);
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }

    const octoparseCases = [
      {
        entry: await newRelicCase("octoparse-second-try-uses-the-link", {
          ...octoparse,
          attempts: 2,
          offeredRedirect: link,
          openedHere: true,
        }),
        expected: tries(callback, link),
        scope: "openid profile offline_access",
      },
      {
        entry: await newRelicCase("octoparse-opened-elsewhere-second-try-uses-the-link", {
          ...octoparse,
          attempts: 2,
          offeredRedirect: link,
        }),
        expected: tries(loopback, link),
        scope: "openid profile offline_access",
      },
      {
        entry: await newRelicCase("octoparse-unanswered-link-goes-back-to-loopback", {
          ...octoparse,
          attempts: 3,
          offeredRedirect: link,
          openedHere: true,
        }),
        expected: tries(callback, link, callback),
        scope: "openid profile offline_access",
      },
      {
        entry: await newRelicCase("octoparse-without-the-link-uses-localhost", {
          ...octoparse,
          attempts: 2,
          openedHere: true,
        }),
        expected: tries(callback, newRelicLocalhost),
        scope: "openid profile offline_access",
      },
      {
        entry: await newRelicCase("octoparse-web-client-keeps-hosted-return", {
          ...octoparse,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
        }),
        expected: tries(MCP_SIGN_IN_RETURN_URLS.web),
        scope: "openid profile offline_access",
      },
      {
        entry: await newRelicCase("canva-second-try-stays-on-localhost", {
          ...canva,
          attempts: 2,
          offeredRedirect: link,
          openedHere: true,
        }),
        expected: tries(callback, newRelicLocalhost),
        scope: null,
      },
      {
        entry: await newRelicCase("canva-web-client-skips-hosted-return", {
          ...canva,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
        }),
        expected: tries(loopback),
        scope: null,
      },
      {
        entry: await newRelicCase("canva-phone-skips-hosted-return", {
          ...canva,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.app,
        }),
        expected: tries(loopback),
        scope: null,
      },
      {
        entry: await newRelicCase("canva-phone-replaces-unfinished-hosted-client", {
          ...canva,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.app,
          storedClientRedirects: [MCP_SIGN_IN_RETURN_URLS.app],
        }),
        expected: tries(loopback),
        scope: null,
      },
      {
        entry: await newRelicCase("canva-phone-later-tries-stay-on-loopback", {
          ...canva,
          attempts: 3,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.app,
        }),
        expected: tries(loopback, localhost, loopback),
        scope: null,
      },
      {
        entry: await newRelicCase("canva-third-try-skips-the-link", {
          ...canva,
          attempts: 3,
          offeredRedirect: link,
          openedHere: true,
        }),
        expected: tries(callback, newRelicLocalhost, callback),
        scope: null,
      },
      {
        entry: await newRelicCase("canva-address-with-other-issuer-keeps-hosted-return", {
          ...canva,
          issuer: "https://login.example.com",
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.app,
        }),
        expected: tries(MCP_SIGN_IN_RETURN_URLS.app),
        scope: null,
      },
    ];
    for (const service of ["im", "food", "dineout"]) {
      for (const client of ["web", "app"] as const) {
        octoparseCases.push({
          entry: await newRelicCase(`swiggy-${service}-${client}-skips-hosted-return`, {
            ...swiggy,
            mcpUrl: `https://mcp.swiggy.com/${service}`,
            offeredRedirect: MCP_SIGN_IN_RETURN_URLS[client],
            storedClientRedirects: [MCP_SIGN_IN_RETURN_URLS[client]],
          }),
          expected: tries(loopback),
          scope: null,
        });
      }
    }
    for (const client of ["web", "app"] as const) {
      octoparseCases.push({
        entry: await newRelicCase(`base44-${client}-skips-hosted-return`, {
          ...base44,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS[client],
          storedClientRedirects: [MCP_SIGN_IN_RETURN_URLS[client]],
        }),
        expected: tries(loopback),
        scope: null,
      });
    }
    for (const { entry, expected, scope } of octoparseCases) {
      check(entry, entry.attempts.at(-1)?.error === null, `the sign-in failed: ${entry.attempts.at(-1)?.error}`);
      check(entry, entry.redirects.join() === expected.join(), `the addresses were ${entry.redirects.join()}`);
      check(
        entry,
        entry.pageScopes.every((asked) => asked === scope),
        `the pages asked for ${entry.pageScopes.join()}`,
      );
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }

    const blockedPages = [
      { app: "typeform", mcpUrl: "https://api.typeform.com/mcp", issuer: "https://api.typeform.com" },
      { app: "etoro", mcpUrl: "https://mcp.public-api.etoro.com/mcp", issuer: "https://www.etoro.com" },
      { app: "gojiberry", mcpUrl: "https://mcp.gojiberry.ai", issuer: "https://mcp.gojiberry.ai" },
    ];
    const refusedHosted = `register ${MCP_SIGN_IN_RETURN_URLS.web}`;
    const laterTries = (address: string, count: number) => [
      ...Array.from({ length: count }, () => [`register ${address}`, `page ${address}`]).flat(),
      `token ${address}`,
    ];
    const localhostFirstCases = [];
    for (const { app: blockedApp, ...server } of blockedPages) {
      const options = { ...server, pageBlocksLoopbackIp: true };
      localhostFirstCases.push(
        {
          entry: await newRelicCase(`${blockedApp}-first-try-uses-localhost`, { ...options, openedHere: true }),
          expected: tries(newRelicLocalhost),
        },
        {
          entry: await newRelicCase(`${blockedApp}-opened-elsewhere-first-try-uses-localhost`, options),
          expected: tries(localhost),
        },
        {
          entry: await newRelicCase(`${blockedApp}-web-client-with-refused-hosted-return-uses-localhost`, {
            ...options,
            offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
            hostedRefused: true,
          }),
          expected: [refusedHosted, ...tries(localhost)],
        },
        {
          entry: await newRelicCase(`${blockedApp}-tries-after-a-cancelled-one-stay-on-localhost`, {
            ...options,
            attempts: 3,
            offeredRedirect: link,
            openedHere: true,
          }),
          expected: laterTries(newRelicLocalhost, 3),
        },
        {
          entry: await newRelicCase(`${blockedApp}-opened-elsewhere-tries-after-a-cancelled-one-stay-on-localhost`, {
            ...options,
            attempts: 3,
            offeredRedirect: link,
          }),
          expected: laterTries(localhost, 3),
        },
      );
    }
    const typeform = { mcpUrl: "https://api.typeform.com/mcp", issuer: "https://api.typeform.com" };
    localhostFirstCases.push(
      {
        entry: await newRelicCase("typeform-web-client-keeps-accepted-hosted-return", {
          ...typeform,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
        }),
        expected: tries(MCP_SIGN_IN_RETURN_URLS.web),
      },
      {
        entry: await newRelicCase("typeform-web-client-renews-lost-hosted-client", {
          ...typeform,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
          storedClientRedirects: [MCP_SIGN_IN_RETURN_URLS.web],
          storedClientLost: true,
        }),
        expected: tries(MCP_SIGN_IN_RETURN_URLS.web),
      },
      {
        entry: await newRelicCase("typeform-web-client-second-try-stays-on-localhost", {
          ...typeform,
          attempts: 2,
          offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web,
          hostedRefused: true,
        }),
        expected: [refusedHosted, ...tries(localhost).slice(0, 2), refusedHosted, ...tries(localhost)],
      },
      {
        entry: await newRelicCase("typeform-unfinished-client-registers-localhost", {
          ...typeform,
          openedHere: true,
          storedClientRedirects: [callback],
        }),
        expected: tries(newRelicLocalhost),
      },
      {
        entry: await newRelicCase("typeform-unfinished-client-opened-elsewhere-registers-localhost", {
          ...typeform,
          storedClientRedirects: [loopback],
        }),
        expected: tries(localhost),
      },
      {
        entry: await newRelicCase("typeform-lost-sign-in-on-loopback-ip-registers-localhost", {
          ...typeform,
          openedHere: true,
          pageBlocksLoopbackIp: true,
          storedClientRedirects: [callback],
          storedClientLost: true,
        }),
        expected: tries(newRelicLocalhost),
      },
      {
        entry: await newRelicCase("typeform-lost-sign-in-opened-elsewhere-registers-localhost", {
          ...typeform,
          pageBlocksLoopbackIp: true,
          storedClientRedirects: [loopback],
          storedClientLost: true,
        }),
        expected: tries(localhost),
      },
      {
        entry: await newRelicCase("typeform-lost-sign-in-on-localhost-keeps-its-address", {
          ...typeform,
          openedHere: true,
          storedClientRedirects: [newRelicLocalhost],
          storedClientLost: true,
        }),
        expected: tries(newRelicLocalhost),
      },
      {
        entry: await newRelicCase("typeform-sign-in-that-needs-more-access-stays-until-the-new-one", {
          ...typeform,
          attempts: 2,
          openedHere: true,
          pageBlocksLoopbackIp: true,
          storedClientRedirects: [callback],
          storedTokens: true,
        }),
        expected: [...tries(newRelicLocalhost).slice(0, 2), ...tries(newRelicLocalhost)],
      },
      {
        entry: await newRelicCase("typeform-refused-localhost-registration-uses-loopback-ip", {
          ...typeform,
          openedHere: true,
          localhostRefused: true,
        }),
        expected: [`register ${newRelicLocalhost}`, ...tries(callback)],
      },
      {
        entry: await newRelicCase("typeform-address-with-other-issuer-keeps-loopback-ip", {
          ...typeform,
          issuer: "https://login.example.com",
          openedHere: true,
        }),
        expected: tries(callback),
      },
    );
    for (const { entry, expected } of localhostFirstCases) {
      check(entry, entry.attempts.at(-1)?.error === null, `the sign-in failed: ${entry.attempts.at(-1)?.error}`);
      check(entry, entry.redirects.join() === expected.join(), `the addresses were ${entry.redirects.join()}`);
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      check(entry, entry.previousSignInKept, "a cancelled try removed the earlier sign-in");
      report.cases.push(entry);
    }

    report.listener = await listenerCase();
    report.failures.push(...report.listener.failures);

    const { web, app } = MCP_SIGN_IN_RETURN_URLS;
    const withDocument = (address: string) => [`page document ${address}`, `token document ${address}`];
    const withSharedClient = [`register ${loopback}`, `page shared ${loopback}`, `token shared ${loopback}`];
    const refusedOnPage = [`register ${web}`, `refused-page shared ${web}`];
    const heyGenCases = [
      { name: "heygen-web-client-uses-document", options: { offeredRedirect: web }, expected: withDocument(web) },
      { name: "heygen-phone-uses-document", options: { offeredRedirect: app }, expected: withDocument(app) },
      {
        name: "heygen-address-without-last-slash-uses-document",
        options: { offeredRedirect: web, mcpUrl: "https://mcp.heygen.com/mcp/v1" },
        expected: withDocument(web),
      },
      {
        name: "heygen-web-client-replaces-client-of-failed-try",
        options: { offeredRedirect: web, stored: "shared" },
        expected: withDocument(web),
      },
      {
        name: "heygen-web-client-renews-with-document",
        options: { offeredRedirect: web, renew: true },
        expected: [...withDocument(web), "token document refresh_token"],
      },
      { name: "heygen-desktop-keeps-registration", options: {}, expected: withSharedClient },
      {
        name: "heygen-desktop-deep-link-offer-skips-document",
        options: { offeredRedirect: "openbot://mcp-auth" },
        expected: withSharedClient,
      },
      {
        name: "heygen-desktop-after-web-registers-again",
        options: { stored: "document" },
        expected: withSharedClient,
      },
      {
        name: "heygen-saved-sign-in-app-comes-first",
        options: { offeredRedirect: web, stored: "app" },
        expected: [`page app ${loopback}`, `token app ${loopback}`],
      },
      {
        name: "heygen-unreachable-document-keeps-registration",
        options: { offeredRedirect: web, document: "unreachable" },
        expected: refusedOnPage,
      },
      {
        name: "heygen-document-without-hosted-address-keeps-registration",
        options: { offeredRedirect: web, document: "loopback-only" },
        expected: refusedOnPage,
      },
      {
        name: "heygen-without-document-support-keeps-registration",
        options: { offeredRedirect: web, documentSupported: false },
        expected: refusedOnPage,
      },
      {
        name: "heygen-address-with-other-issuer-keeps-registration",
        options: { offeredRedirect: web, issuer: "https://login.example.com" },
        expected: refusedOnPage,
      },
      {
        name: "other-server-with-document-support-keeps-registration",
        options: { offeredRedirect: web, mcpUrl: "https://mcp.example.com/mcp" },
        expected: refusedOnPage,
      },
    ] as const;
    for (const { name, options, expected } of heyGenCases) {
      const entry = await heyGenCase(name, options);
      const refused = expected === refusedOnPage;
      check(entry, entry.redirects.join() === expected.join(), `the steps were ${entry.redirects.join()}`);
      check(entry, entry.signedIn === !refused, `the sign-in is ${entry.signedIn ? "" : "not "}saved`);
      check(entry, (entry.attempts[0]?.error === null) === !refused, `the result was ${entry.attempts[0]?.error}`);
      report.cases.push(entry);
    }

    const forbidden = await runCase("registration-forbidden", ["none"], 1, { registrationForbidden: "forbidden" });
    check(
      forbidden,
      forbidden.attempts[0]?.error === registrationRefused,
      `the attempt reported: ${forbidden.attempts[0]?.error}`,
    );
    check(forbidden, forbidden.pagesOpened === 0, "a sign-in page opened with no registered client");
    check(forbidden, !forbidden.signedIn, "a token is stored after a refused registration");
    report.cases.push(forbidden);

    const entraScopes = ["api://e2e-resource/.default", "offline_access", "openid", "email"];
    const scopeCases: { name: string; scopes: ScopeMetadata; expected: string | null }[] = [
      {
        name: "scope-from-authorization-server",
        scopes: { resource: null, server: entraScopes },
        expected: entraScopes.join(" "),
      },
      {
        name: "scope-from-resource-metadata",
        scopes: { resource: ["read"], server: entraScopes },
        expected: "read offline_access",
      },
      { name: "no-scope-in-resource-metadata", scopes: { resource: [], server: entraScopes }, expected: null },
      { name: "no-scope-anywhere", scopes: { resource: null }, expected: null },
    ];
    const remoteRegistrations = [`register ${loopback}`, `register ${localhost}`, `register ${callback}`];
    for (const error of ["invalid_client_metadata", "invalid_redirect_uri"] as const) {
      const entry = await runCase(`opened-elsewhere-callback-after-${error}`, ["none"], 1, {
        registrationRefused: error,
        relayDeepLink: null,
      });
      check(entry, entry.attempts[0]?.error === null, `the sign-in failed: ${entry.attempts[0]?.error}`);
      check(
        entry,
        entry.redirects.join() === [...remoteRegistrations, `page ${callback}`, `token ${callback}`].join(),
        `the addresses were ${entry.redirects.join()}`,
      );
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }

    const refusedElsewhere = await runCase("opened-elsewhere-callback-also-refused", ["none"], 1, {
      registrationRefused: "omnisend",
      relayDeepLink: null,
    });
    check(
      refusedElsewhere,
      refusedElsewhere.redirects.join() === remoteRegistrations.join(),
      `the addresses were ${refusedElsewhere.redirects.join()}`,
    );
    check(
      refusedElsewhere,
      refusedElsewhere.attempts[0]?.error === registrationRefused,
      `the attempt reported: ${refusedElsewhere.attempts[0]?.error}`,
    );
    check(
      refusedElsewhere,
      !refusedElsewhere.storedClient && !refusedElsewhere.signedIn,
      "a refusal saved credentials",
    );
    report.cases.push(refusedElsewhere);

    for (const { name, relayDeepLink, refused, accepted } of [
      { name: "opened-here", relayDeepLink: undefined, refused: callback, accepted: newRelicLocalhost },
      { name: "opened-elsewhere", relayDeepLink: null, refused: loopback, accepted: localhost },
    ]) {
      const entry = await runCase(`${name}-localhost-after-invalid-request`, ["none"], 1, {
        registrationRefused: "loopback_ip",
        ...(relayDeepLink === undefined ? {} : { relayDeepLink }),
      });
      check(entry, entry.attempts[0]?.error === null, `the sign-in failed: ${entry.attempts[0]?.error}`);
      check(
        entry,
        entry.redirects.join() ===
          [`register ${refused}`, `register ${accepted}`, `page ${accepted}`, `token ${accepted}`].join(),
        `the addresses were ${entry.redirects.join()}`,
      );
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }

    const closed = await runCase("registration-closed-with-invalid-request", ["none"], 1, {
      registrationRefused: "closed",
    });
    check(
      closed,
      closed.redirects.join() ===
        [callback, newRelicLocalhost, loopback, localhost].map((name) => `register ${name}`).join(),
      `the addresses were ${closed.redirects.join()}`,
    );
    check(
      closed,
      closed.attempts[0]?.error === "Registration is closed.",
      `the attempt reported: ${closed.attempts[0]?.error}`,
    );
    check(closed, !closed.storedClient && !closed.signedIn, "a refusal saved credentials");
    report.cases.push(closed);

    const pages = (entry: Case) =>
      entry.redirects.filter((line) => line.startsWith("page ")).map((line) => line.slice("page ".length));
    const relayed = await runCase("relay-with-deep-link", ["none"], 3, { relayDeepLink: link });
    check(
      relayed,
      pages(relayed).join(" ") === [loopback, localhost, link].join(" "),
      `the pages returned to ${pages(relayed).join(", ")}`,
    );
    check(relayed, relayed.redirects.includes(`register ${link}`), "the deep link was not registered");
    check(relayed, relayed.redirects.at(-1) === `token ${link}`, "the token request did not name the link");
    check(relayed, relayed.attempts[2]?.error === null, `the third sign-in failed: ${relayed.attempts[2]?.error}`);
    check(relayed, relayed.signedIn, "no token is stored after the sign-in");
    report.cases.push(relayed);
    const relayedLoopback = await runCase("relay-without-deep-link", ["none"], 3, { relayDeepLink: null });
    check(
      relayedLoopback,
      pages(relayedLoopback).join(" ") === [loopback, localhost, loopback].join(" "),
      `the pages returned to ${pages(relayedLoopback).join(", ")}`,
    );
    check(
      relayedLoopback,
      !relayedLoopback.redirects.some((line) => line.includes(link)),
      "a client without the link got it",
    );
    check(relayedLoopback, relayedLoopback.signedIn, "no token is stored after the sign-in");
    report.cases.push(relayedLoopback);

    for (const { name, scopes, expected } of scopeCases) {
      const entry = await runCase(name, ["none"], 1, { scopes });
      check(entry, entry.attempts[0]?.error === null, `the sign-in failed: ${entry.attempts[0]?.error}`);
      check(entry, entry.pageScopes.join() === (expected ?? ""), `the page asked for ${entry.pageScopes.join()}`);
      check(
        entry,
        entry.registrationScopes.join() === (expected ?? ""),
        `the registration asked for ${entry.registrationScopes.join()}`,
      );
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }

    const goDaddy = { mcpUrl: "https://mcp.godaddy.com", issuer: "https://oauth.api.godaddy.com", asksOffer: true };
    const xero = {
      mcpUrl: "https://mcp.xero.com/mcp",
      issuer: "https://mcp.xero.com/",
      registers: false,
      asksOffer: true,
    };
    const atlas = {
      mcpUrl: "https://mcp.mongodb.com/",
      issuer: "https://authorize.mongodb.com",
      registers: false,
      asksOffer: true,
    };
    for (const { name, options } of [
      { name: "godaddy-new-client-opens-no-page", options: goDaddy },
      { name: "godaddy-document-client-opens-no-page", options: { ...goDaddy, stored: "document" as const } },
      { name: "xero-new-client-opens-no-page", options: xero },
      { name: "xero-document-client-opens-no-page", options: { ...xero, stored: "document" as const } },
      {
        name: "xero-web-client-opens-no-page",
        options: { ...xero, offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web },
      },
      { name: "atlas-new-client-opens-no-page", options: atlas },
      { name: "atlas-document-client-opens-no-page", options: { ...atlas, stored: "document" as const } },
      {
        name: "atlas-web-client-opens-no-page",
        options: { ...atlas, offeredRedirect: MCP_SIGN_IN_RETURN_URLS.web },
      },
    ]) {
      const entry = await heyGenCase(name, options);
      check(entry, entry.redirects.join() === "offer known-apps-only", `the steps were ${entry.redirects.join()}`);
      check(
        entry,
        entry.attempts[0]?.error === sourceText("error.backend.mcpRegistrationRefused"),
        `the sign-in ended with ${entry.attempts[0]?.error}`,
      );
      check(entry, !entry.signedIn, "a token is stored");
      report.cases.push(entry);
    }
    for (const { name, options } of [
      { name: "godaddy-sign-in-app-signs-in", options: { ...goDaddy, stored: "app" as const } },
      { name: "xero-sign-in-app-signs-in", options: { ...xero, stored: "app" as const } },
      { name: "atlas-sign-in-app-signs-in", options: { ...atlas, stored: "app" as const } },
      {
        name: "godaddy-address-with-another-sign-in-server-signs-in",
        options: { ...goDaddy, issuer: "https://sign-in.e2e.example" },
      },
    ]) {
      const entry = await heyGenCase(name, options);
      check(entry, entry.redirects[0] === "offer offered", `the offer was ${entry.redirects[0]}`);
      check(entry, entry.attempts[0]?.error === null, `the sign-in failed: ${entry.attempts[0]?.error}`);
      check(entry, entry.signedIn, "no token is stored after the sign-in");
      report.cases.push(entry);
    }
  } catch (error) {
    report.failures.push(error instanceof Error ? error.message : String(error));
  }
  report.passed = report.failures.length === 0 && report.cases.every((entry) => entry.failures.length === 0);
  await writeFile(resolve(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}

if (import.meta.main) await main();
