import { resolve } from "node:path";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { McpOAuth, type McpOAuthRecord } from "../src/backend/mcp-oauth-provider";
import { inspectMcpServer } from "../src/backend/mcp-probe";
import { mcpServerConfig, memoryOAuthStorage } from "./mcp-e2e-support";
import { writeProviderReport } from "./provider-fakes/host";

const calendar = "https://calendarmcp.googleapis.com/mcp/v1";
const clientId = "000000000000-e2e.apps.googleusercontent.com";
const endpoint = mcpServerConfig({ id: "google-calendar", name: "google_calendar", url: calendar });

async function authorizationPages(scope?: string) {
  const app = { clientId, clientSecret: "e2e-secret", ...(scope && { scope }) };
  const registry = new Map<string, McpOAuthRecord>([[calendar, { app }]]);
  const navigations: URL[] = [];
  const auth = new McpOAuth({
    signInTimeoutMs: 2000,
    redirectUrl: "http://127.0.0.1:28417/mcp-auth",
    openExternal: async (target) => {
      navigations.push(new URL(target));
    },
    storage: memoryOAuthStorage(registry),
  });
  try {
    await runCauseEffect(inspectMcpServer(endpoint, 20_000, undefined, auth, "here"));
    return navigations;
  } finally {
    await runCauseEffect(auth.close());
  }
}

async function probe(name: string, scope?: string) {
  const requests = await authorizationPages(scope);
  const target = requests[0];
  if (!target || requests.length !== 1)
    return { name, page: null, failures: [`Expected one sign-in page. Received ${requests.length}.`] };
  const failures: string[] = [];
  if (target.origin !== "https://accounts.google.com") failures.push("The sign-in page must use the Google origin.");
  const params = target.searchParams;
  const expected = {
    prompt: "consent",
    access_type: "offline",
    client_id: clientId,
    code_challenge_method: "S256",
    ...(scope && { scope }),
  };
  for (const [field, value] of Object.entries(expected)) {
    if (params.getAll(field).length !== 1 || params.get(field) !== value)
      failures.push(`Incorrect OAuth parameter ${field}.`);
  }
  for (const field of ["code_challenge", "state"]) {
    if (!params.get(field)) failures.push(`Missing OAuth parameter ${field}.`);
    if (params.has(field)) params.set(field, "(set)");
  }
  if (params.has("client_secret")) {
    params.delete("client_secret");
    failures.push("The request exposed the client secret.");
  }
  return { name, failures, page: Object.fromEntries(params) };
}

const cases = [
  await probe("sign-in app with read-only scope", "https://www.googleapis.com/auth/calendar.readonly"),
  await probe("sign-in app with no scope"),
];
const passed = !cases.some((item) => item.failures.length);
const directory = resolve(import.meta.dirname, "../.openbot-build/mcp-google-offline-access-e2e");
process.stdout.write(await writeProviderReport(directory, { passed, cases }));
if (!passed) process.exitCode = 1;
