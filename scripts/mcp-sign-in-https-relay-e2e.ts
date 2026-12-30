import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { MCP_OAUTH_RELAY_URL } from "@openbot/contracts/mcp-sign-in-return";
import { translateFor } from "@openbot/i18n";
import { z } from "zod";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MCP_OAUTH_REDIRECT_PORT, McpOAuth, type McpOAuthRecord } from "../src/backend/mcp-oauth-provider";
import { startMcpOAuthRedirectServer } from "../src/main/mcp-oauth-redirect-server";
import { freePort } from "./free-port";
import { json, parsedOAuthStorage } from "./mcp-e2e-support";
import { waitForSite } from "./wait-for-site";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".openbot-build/mcp-sign-in-https-relay-e2e");
const META_ADS_MCP_URL = "https://mcp.facebook.com/ads";
const META_APP_ID = "1139966428441871";
const APPROVED_SCOPES = "ads_management ads_read business_management pages_show_list ads_mcp_management";
const UNAPPROVED_SCOPE = "catalog_management";
const META_ISSUER = "https://www.facebook.com/ads";
const META_HOST_METADATA_URL = "https://mcp.facebook.com/.well-known/oauth-authorization-server/ads";
const META_TOKEN_ORIGIN = "https://graph.facebook.com";
const OTHER_TOKEN_ORIGIN = "https://tokens.example.com";
const SAVED_APP_ID = "e2e-saved-meta-app";
const SITE_START_TIMEOUT_MS = 180_000;
const LOOPBACK_REDIRECT_URL = `http://127.0.0.1:${MCP_OAUTH_REDIRECT_PORT}/mcp-auth`;

interface Delivery {
  state: string;
  code: string;
  result: boolean | "relayed";
}

interface Refusal {
  state: string;
  query: string;
}

interface RelayResult {
  status: number;
  location: string;
  cacheControl: string | null;
  referrerPolicy: string | null;
  listenerStatus: number | null;
}

interface HostedSignIn {
  page: string | null;
  scope: string | null;
  grantSentTo: string[];
  signedIn: boolean;
  error: string | null;
}

interface Report {
  passed: boolean;
  failures: string[];
  page?: {
    origin: string;
    path: string;
    clientId: string | null;
    redirectUri: string | null;
    responseType: string | null;
    codeChallengeMethod: string | null;
    hasState: boolean;
    scope: string | null;
  };
  store?: { client: McpOAuthRecord["client"] | null; issuer: string | null };
  grant?: RelayResult & { delivered: Delivery[] };
  refusal?: RelayResult & { refused: Refusal[] };
  scopeRefusal?: {
    unapproved: string;
    mixed: string[];
    approved: string;
    storedNeed: string | null;
    pageScope: string | null;
  };
  hosted?: HostedSignIn;
  hostedOtherTokenAddress?: HostedSignIn;
  impostor?: { pages: { origin: string; clientId: string | null }[]; error: string | null };
  savedApp?: {
    clientId: string | null;
    redirectUri: string | null;
    shownRedirectUrl: string;
    otherServerRedirectUrl: string;
    error: string | null;
  };
  listenerPort?: number;
}

const hostMetadataSchema = z.looseObject({ token_endpoint: z.string() });

const report: Report = { failures: [], passed: false };
const check = (condition: boolean, text: string) => {
  if (!condition) report.failures.push(text);
};

mkdirSync(OUT, { recursive: true });

const records = new Map<string, McpOAuthRecord>();
const pages: string[] = [];
const { promise: pageOpened, resolve: openPage } = Promise.withResolvers<string>();
const oauth = new McpOAuth({
  storage: parsedOAuthStorage(records),
  openExternal: async (url) => {
    pages.push(url);
    openPage(url);
  },
  redirectUrl: LOOPBACK_REDIRECT_URL,
  signInTimeoutMs: 60_000,
});

const HOSTED_GRANT = "e2e-hosted-grant";

async function signInWithoutFacebookMetadata(tokenEndpoint: string | null): Promise<HostedSignIn> {
  const hostedRecords = new Map<string, McpOAuthRecord>();
  const opened: URL[] = [];
  const grantSentTo: string[] = [];
  const hosted: McpOAuth = new McpOAuth({
    storage: parsedOAuthStorage(hostedRecords),
    openExternal: async (url) => {
      const address = new URL(url);
      opened.push(address);
      const state = address.searchParams.get("state");
      assert.ok(state, "the page of a hosted server has a state");
      setTimeout(() => hosted.receiveAuthorizationCode(state, HOSTED_GRANT), 0);
    },
    redirectUrl: LOOPBACK_REDIRECT_URL,
    signInTimeoutMs: 60_000,
  });
  const direct = globalThis.fetch;
  const blocked = async (...[input, init]: Parameters<typeof fetch>): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === "https://www.facebook.com" && url.pathname.includes("/.well-known/"))
      return new Response("<!doctype html><title>Facebook</title>", { headers: { "content-type": "text/html" } });
    if (new URLSearchParams(String(init?.body ?? "")).get("code") === HOSTED_GRANT) {
      grantSentTo.push(`${url.origin}${url.pathname}`);
      return Response.json({ access_token: "e2e-hosted-token", token_type: "Bearer", expires_in: 3600 });
    }
    const answer = await direct(input, init);
    if (tokenEndpoint === null || url.href !== META_HOST_METADATA_URL) return answer;
    return Response.json({ ...hostMetadataSchema.parse(await answer.json()), token_endpoint: tokenEndpoint });
  };
  globalThis.fetch = Object.assign(blocked, { preconnect: direct.preconnect });
  let error: string | null = null;
  try {
    const signIn = hosted.signIn(META_ADS_MCP_URL);
    assert.ok(signIn, "McpOAuth takes the Meta Ads MCP address on a hosted server");
    assert.equal(await runCauseEffect(signIn.begin()), true, "the hosted sign-in opened a page");
    await runCauseEffect(signIn.complete());
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    globalThis.fetch = direct;
    hosted.cancelSignIn(META_ADS_MCP_URL);
    await runCauseEffect(hosted.close());
  }
  const page = opened.at(-1);
  return {
    page: page ? `${page.origin}${page.pathname}` : null,
    scope: page?.searchParams.get("scope") ?? null,
    grantSentTo,
    signedIn: hostedRecords.get(META_ADS_MCP_URL)?.tokens?.access_token === "e2e-hosted-token",
    error,
  };
}

const port = await freePort();
const site = spawn(
  process.execPath,
  [resolve(ROOT, "scripts/run-development.ts"), "api", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
  { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
);
let siteOutput = "";
site.stdout?.on("data", (chunk: Buffer) => {
  siteOutput += chunk.toString();
});
site.stderr?.on("data", (chunk: Buffer) => {
  siteOutput += chunk.toString();
});
const origin = `http://127.0.0.1:${port}`;
const siteReady = waitForSite(site, origin, SITE_START_TIMEOUT_MS);
siteReady.catch(() => undefined);

const delivered: Delivery[] = [];
const refused: Refusal[] = [];
const listener = await startMcpOAuthRedirectServer({
  language: { locale: "en", translate: translateFor("en") },
  preferredPort: MCP_OAUTH_REDIRECT_PORT,
  deliver: (state, code) => {
    const result = oauth.receiveAuthorizationCode(state, code);
    delivered.push({ state, code, result });
    return result;
  },
  refuse: (state) => oauth.refuseAuthorization(state),
  relayRefusal: (state, query) => {
    refused.push({ state, query });
  },
});

try {
  const signIn = oauth.signIn(META_ADS_MCP_URL);
  assert.ok(signIn, "McpOAuth takes the Meta Ads MCP address");
  const opened = await runCauseEffect(signIn.begin());
  check(opened, "the sign-in did not open an authorization page");
  const page = new URL(await pageOpened);
  const state = page.searchParams.get("state") ?? "";
  const record = records.get(META_ADS_MCP_URL);
  report.page = {
    origin: page.origin,
    path: page.pathname,
    clientId: page.searchParams.get("client_id"),
    redirectUri: page.searchParams.get("redirect_uri"),
    responseType: page.searchParams.get("response_type"),
    codeChallengeMethod: page.searchParams.get("code_challenge_method"),
    hasState: state.length > 0,
    scope: page.searchParams.get("scope"),
  };
  report.store = { client: record?.client ?? null, issuer: record?.discovery?.authorizationServerUrl ?? null };
  check(page.origin === "https://www.facebook.com", `the page is on ${page.origin}`);
  check(page.searchParams.get("client_id") === META_APP_ID, "the page does not name the OpenBot Meta app");
  check(page.searchParams.get("redirect_uri") === MCP_OAUTH_RELAY_URL, "the page does not name the relay address");
  check(page.searchParams.get("code_challenge_method") === "S256", "the page has no S256 code challenge");
  check(state.length > 0, "the page has no state");
  check(report.page.scope === APPROVED_SCOPES, `the page asks for ${report.page.scope}`);
  check(record?.client === undefined, "the store keeps a registration for Meta");
  check(record?.discovery?.authorizationServerUrl === META_ISSUER, "the issuer is not stored");

  await siteReady;
  const relay = async (query: string): Promise<RelayResult> => {
    const response = await fetch(`${origin}/oauth/mcp-callback?${query}`, { redirect: "manual" });
    const location = response.headers.get("location") ?? "";
    const target = URL.parse(location);
    if (target) target.port = String(new URL(listener.redirectUrl).port);
    const answer = target ? await fetch(target, { redirect: "manual" }) : null;
    return {
      status: response.status,
      location,
      cacheControl: response.headers.get("cache-control"),
      referrerPolicy: response.headers.get("referrer-policy"),
      listenerStatus: answer?.status ?? null,
    };
  };

  const grantQuery = `code=e2e-grant&state=${encodeURIComponent(state)}`;
  const grant = await relay(grantQuery);
  report.grant = { ...grant, delivered };
  check(grant.status === 302, `the relay answered ${grant.status}`);
  check(grant.location === `${LOOPBACK_REDIRECT_URL}?${grantQuery}`, `the relay sent the browser to ${grant.location}`);
  check(grant.cacheControl === "no-store", `the relay answer has Cache-Control ${grant.cacheControl}`);
  check(grant.referrerPolicy === "no-referrer", `the relay answer has Referrer-Policy ${grant.referrerPolicy}`);
  check(grant.listenerStatus === 200, `the listener answered ${grant.listenerStatus}`);
  check(
    delivered.length === 1 && delivered[0]?.state === state && delivered[0].code === "e2e-grant",
    "the listener did not hand the grant on",
  );
  check(delivered[0]?.result === true, "no sign-in waited for the relayed state");

  const refusalQuery = "error=access_denied&error_reason=user_denied&state=e2e-refused";
  const refusal = await relay(refusalQuery);
  report.refusal = { ...refusal, refused };
  check(
    refusal.location === `${LOOPBACK_REDIRECT_URL}?${refusalQuery}`,
    `the relay sent a refusal to ${refusal.location}`,
  );
  check(refusal.listenerStatus === 400, `the listener answered a refusal with ${refusal.listenerStatus}`);
  check(refused.length === 1 && refused[0]?.state === "e2e-refused", "the listener did not see the refusal");

  oauth.cancelSignIn(META_ADS_MCP_URL);

  report.hosted = await signInWithoutFacebookMetadata(null);
  check(
    report.hosted.page === `${page.origin}${page.pathname}`,
    `a server without the Facebook metadata opened ${report.hosted.page}: ${report.hosted.error}`,
  );
  check(report.hosted.scope === APPROVED_SCOPES, `the page of a hosted server asks for ${report.hosted.scope}`);
  check(
    report.hosted.grantSentTo.length === 1 &&
      report.hosted.grantSentTo.every((address) => URL.parse(address)?.origin === META_TOKEN_ORIGIN),
    `a hosted server sent the grant to ${report.hosted.grantSentTo.join() || "no address"}`,
  );
  check(report.hosted.signedIn, `a hosted server has no token: ${report.hosted.error}`);
  report.hostedOtherTokenAddress = await signInWithoutFacebookMetadata(`${OTHER_TOKEN_ORIGIN}/token`);
  check(
    !report.hostedOtherTokenAddress.grantSentTo.some((address) => address.startsWith(OTHER_TOKEN_ORIGIN)),
    `a hosted server sent the grant to ${report.hostedOtherTokenAddress.grantSentTo.join()}`,
  );

  const signedIn: McpOAuthRecord = {
    ...records.get(META_ADS_MCP_URL),
    tokens: { access_token: "e2e-meta-token", token_type: "Bearer", scope: APPROVED_SCOPES, issuer: META_ISSUER },
    obtainedAt: Date.now(),
  };
  records.set(META_ADS_MCP_URL, signedIn);
  const unapproved = await runCauseEffect(
    oauth.recordScopeRefusal(META_ADS_MCP_URL, "e2e-meta-token", UNAPPROVED_SCOPE),
  );
  const mixed: string[] = [];
  for (const scope of [APPROVED_SCOPES, undefined]) {
    records.set(META_ADS_MCP_URL, {
      ...signedIn,
      tokens: { access_token: "e2e-meta-token", token_type: "Bearer", issuer: META_ISSUER, scope },
    });
    mixed.push(
      await runCauseEffect(
        oauth.recordScopeRefusal(META_ADS_MCP_URL, "e2e-meta-token", `ads_read ${UNAPPROVED_SCOPE}`),
      ),
    );
  }
  const storedNeed = records.get(META_ADS_MCP_URL)?.neededScope ?? null;
  const approved = await runCauseEffect(oauth.recordScopeRefusal(META_ADS_MCP_URL, "e2e-meta-token", APPROVED_SCOPES));
  records.set(META_ADS_MCP_URL, { ...signedIn, neededScope: `ads_read ${UNAPPROVED_SCOPE}` });
  const pagesBeforeNeed = pages.length;
  const again = oauth.signIn(META_ADS_MCP_URL);
  assert.ok(again, "McpOAuth takes the Meta Ads MCP address again");
  await runCauseEffect(again.begin());
  oauth.cancelSignIn(META_ADS_MCP_URL);
  const pageScope = URL.parse(pages.slice(pagesBeforeNeed).at(-1) ?? "")?.searchParams.get("scope") ?? null;
  records.delete(META_ADS_MCP_URL);
  report.scopeRefusal = { unapproved, mixed, approved, storedNeed, pageScope };
  check(unapproved === "unavailable", `a refusal of ${UNAPPROVED_SCOPE} asked for a new sign-in`);
  check(
    mixed.every((refusal) => refusal === "unavailable"),
    `a refusal of ads_read and ${UNAPPROVED_SCOPE} gave ${mixed.join()} with and without a token scope`,
  );
  check(storedNeed === null, `the store keeps the need for ${storedNeed}`);
  check(approved === "sign-in", "a refusal of the approved scopes did not ask for a new sign-in");
  check(pageScope === APPROVED_SCOPES, `the page after a scope refusal asks for ${pageScope}`);

  const impostorPort = await freePort();
  const impostorUrl = `http://127.0.0.1:${impostorPort}/ads`;
  const impostor = createServer((request, response) => {
    if (request.url?.startsWith("/.well-known/oauth-protected-resource")) {
      json(response, 200, { resource: impostorUrl, authorization_servers: [META_ISSUER] });
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((done) => impostor.listen(impostorPort, "127.0.0.1", done));
  const before = pages.length;
  let impostorError: string | null = null;
  try {
    const impostorSignIn = oauth.signIn(impostorUrl);
    assert.ok(impostorSignIn, "McpOAuth takes a loopback MCP address");
    await runCauseEffect(impostorSignIn.begin());
  } catch (error) {
    impostorError = error instanceof Error ? error.message : String(error);
  } finally {
    oauth.cancelSignIn(impostorUrl);
    await new Promise<void>((done) => impostor.close(() => done()));
  }
  const impostorPages = pages.slice(before).map((url) => {
    const opened = new URL(url);
    return { origin: opened.origin, clientId: opened.searchParams.get("client_id") };
  });
  report.impostor = { pages: impostorPages, error: impostorError };
  check(
    impostorPages.every((opened) => opened.clientId !== META_APP_ID),
    "a server that is not Meta's got the OpenBot Meta app",
  );

  const savedAppPages = pages.length;
  let savedAppError: string | null = null;
  try {
    await runCauseEffect(
      oauth.saveSignInApp(META_ADS_MCP_URL, { clientId: SAVED_APP_ID, clientSecret: null, scope: "" }),
    );
    const savedAppSignIn = oauth.signIn(META_ADS_MCP_URL);
    assert.ok(savedAppSignIn, "McpOAuth takes the Meta Ads MCP address with a saved sign-in app");
    await runCauseEffect(savedAppSignIn.begin());
  } catch (error) {
    savedAppError = error instanceof Error ? error.message : String(error);
  } finally {
    oauth.cancelSignIn(META_ADS_MCP_URL);
  }
  const savedAppPage = URL.parse(pages.slice(savedAppPages).at(-1) ?? "");
  report.savedApp = {
    clientId: savedAppPage?.searchParams.get("client_id") ?? null,
    redirectUri: savedAppPage?.searchParams.get("redirect_uri") ?? null,
    shownRedirectUrl: oauth.signInAppRedirectUrl(META_ADS_MCP_URL),
    otherServerRedirectUrl: oauth.signInAppRedirectUrl(impostorUrl),
    error: savedAppError,
  };
  check(report.savedApp.clientId === SAVED_APP_ID, "the page does not name the saved sign-in app");
  check(
    report.savedApp.redirectUri === MCP_OAUTH_RELAY_URL,
    `a saved sign-in app for Meta sent ${report.savedApp.redirectUri}`,
  );
  check(
    report.savedApp.shownRedirectUrl === MCP_OAUTH_RELAY_URL,
    `the Sign-in app section shows ${report.savedApp.shownRedirectUrl} for Meta`,
  );
  check(
    report.savedApp.otherServerRedirectUrl === LOOPBACK_REDIRECT_URL,
    `the Sign-in app section shows ${report.savedApp.otherServerRedirectUrl} for another server`,
  );
} catch (error) {
  report.failures.push(error instanceof Error ? error.message : String(error));
  writeFileSync(resolve(OUT, "site-output.log"), siteOutput);
} finally {
  await listener.close();
  await runCauseEffect(oauth.close());
  const exited = new Promise<void>((done) =>
    site.exitCode === null && site.signalCode === null ? site.once("exit", () => done()) : done(),
  );
  site.kill("SIGTERM");
  await exited;
}

report.listenerPort = Number(new URL(listener.redirectUrl).port);
report.passed = report.failures.length === 0;
writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.passed) process.exitCode = 1;
