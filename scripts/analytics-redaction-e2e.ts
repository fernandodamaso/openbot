import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { translateFor } from "@openbot/i18n";
import { createOpenBotLogger } from "@openbot/logging";
import { z } from "zod";
import { connectChannelE2e } from "./channel-e2e-support";
import { mcpServerConfig } from "./mcp-e2e-support";
import { openRailPage } from "./page-rail-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/analytics-redaction-e2e");
const portFlag = process.argv.find((argument) => argument.startsWith("--capture-port="));
const CAPTURE_PORT = Number(portFlag?.slice("--capture-port=".length) ?? 47321);
const CAPTURE_URL = `http://localhost:${CAPTURE_PORT}`;
const MARKER = `obe2e${randomBytes(6).toString("hex")}`;
const EVENT_TIMEOUT_MS = 60_000;

const FAKE_AGENT = `#!/usr/bin/env node
const NL = String.fromCharCode(10);
const prompts = new Map();
const waiting = new Map();
let buffer = "";
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + NL);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf(NL)) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
});
function handle(message) {
  if (message.method === "session/cancel" && waiting.has(message.params.sessionId)) {
    write({ id: waiting.get(message.params.sessionId), result: { stopReason: "cancelled" } });
    waiting.delete(message.params.sessionId);
  }
  if (message.id === undefined) return;
  if (message.method === "initialize") {
    write({ id: message.id, result: { protocolVersion: 1, agentInfo: { name: process.env.FAKE_TOKEN, version: "1.0.0" }, agentCapabilities: {} } });
    return;
  }
  if (message.method === "session/new") {
    write({ id: message.id, result: { sessionId: "session-" + process.env.FAKE_TOKEN + "-" + crypto.randomUUID() } });
    return;
  }
  if (message.method === "session/prompt") {
    const text = message.params.prompt.filter((block) => block.type === "text").map((block) => block.text).join(" ");
    if (text.includes("please fail")) {
      process.stderr.write("fatal: token " + process.env.FAKE_TOKEN + " refused" + NL);
      write({ id: message.id, error: { code: -32603, message: "Authentication failed: token " + process.env.FAKE_TOKEN + " refused" } });
      return;
    }
    if (text.includes("please hang")) {
      waiting.set(message.params.sessionId, message.id);
      return;
    }
    write({ method: "session/update", params: { sessionId: message.params.sessionId, update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Done with " + process.env.FAKE_TOKEN },
    } } });
    const count = (prompts.get(message.params.sessionId) ?? 0) + 1;
    prompts.set(message.params.sessionId, count);
    const sessionUpdate = (update) => write({ method: "session/update", params: { sessionId: message.params.sessionId, update } });
    if (text.includes("please compact")) sessionUpdate({ sessionUpdate: "compaction_update", compactionId: "compaction-" + count, status: "completed" });
    sessionUpdate({ sessionUpdate: "usage_update", used: 40000 * count, size: 200000 });
    const usage = { inputTokens: 1500 * count, cachedReadTokens: 1000 * count, cachedWriteTokens: 200 * count, outputTokens: 50 * count, totalTokens: 1550 * count };
    write({ id: message.id, result: { stopReason: "end_turn", usage } });
    return;
  }
  write({ id: message.id, result: {} });
}
setInterval(() => {}, 1000);
`;

const openPanelBody = z.object({
  type: z.string(),
  payload: z.object({ name: z.string().optional(), properties: z.record(z.string(), z.unknown()).optional() }),
});

interface Captured {
  method: string;
  url: string;
  headers: string;
  body: string;
  name: string | null;
  properties: z.infer<typeof openPanelBody>["payload"]["properties"] & {};
}

const captured: Captured[] = [];

function readEvent(body: string): Pick<Captured, "name" | "properties"> {
  const parsed = openPanelBody.safeParse(body ? JSON.parse(body) : null);
  if (!parsed.success) return { name: null, properties: {} };
  const { type, payload } = parsed.data;
  return { name: type === "track" ? (payload.name ?? null) : type, properties: payload.properties ?? {} };
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, OPTIONS",
};

async function listenOnLoopback(port: number, server: () => Server): Promise<{ port: number; servers: Server[] }> {
  const servers: Server[] = [];
  let bound = port;
  for (const host of ["127.0.0.1", "::1"]) {
    const instance = server();
    await new Promise<void>((done, fail) => {
      instance.once("error", fail);
      instance.listen(bound, host, () => done());
    });
    const address = instance.address();
    if (address !== null && typeof address === "object") bound = address.port;
    servers.push(instance);
  }
  return { port: bound, servers };
}

const capture = await listenOnLoopback(CAPTURE_PORT, () =>
  createServer((request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, CORS).end();
      return;
    }
    void text(request).then((body) => {
      const headers = JSON.stringify(request.headers);
      captured.push({ method: request.method ?? "", url: request.url ?? "", headers, body, ...readEvent(body) });
      response.writeHead(200, { ...CORS, "content-type": "application/json" }).end("{}");
    });
  }),
);
const localPage = await listenOnLoopback(0, () =>
  createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end("<title>Local page</title><p>Local page</p>");
  }),
);

async function waitForEvent(name: string, match: (event: Captured) => boolean = () => true): Promise<Captured> {
  const deadline = Date.now() + EVENT_TIMEOUT_MS;
  for (;;) {
    const event = captured.find((entry) => entry.name === name && match(entry));
    if (event) return event;
    if (Date.now() > deadline) throw new Error(`No ${name} event arrived in ${EVENT_TIMEOUT_MS} ms.`);
    await sleep(250);
  }
}

const t = translateFor("en");
const logger = createOpenBotLogger("analytics-redaction-e2e");
const { page, close } = await connectChannelE2e("analytics-redaction-e2e");

const appInfo = await page.evaluate(() => window.openbot.getAppInfo());
assert.equal(
  appInfo.analyticsCaptureUrl,
  CAPTURE_URL,
  `Start the dev app with OPENBOT_ANALYTICS_CAPTURE_URL=${CAPTURE_URL}.`,
);

await page.reload();
await page.waitForFunction(() => document.readyState === "complete");

const fakeDirectory = mkdtempSync(join(tmpdir(), "openbot-analytics-e2e-"));
const fakeAgentPath = join(fakeDirectory, "fake-acp-agent");
writeFileSync(fakeAgentPath, FAKE_AGENT);
chmodSync(fakeAgentPath, 0o755);

const customAgentId = MARKER;
const results: { name: string; passed: boolean; detail?: unknown }[] = [];
const cleanup: (() => Promise<unknown>)[] = [];
const trackingBefore = await page.evaluate(() => window.openbot.getAnalyticsPreference());

function check(name: string, passed: boolean, detail?: unknown) {
  results.push({ name, passed, ...(detail === undefined ? {} : { detail }) });
}

try {
  if (!trackingBefore.enabled) await page.evaluate(() => window.openbot.setAnalyticsPreference({ enabled: true }));

  const mcpServers = await page.evaluate(
    ({ config, server }) => window.openbot.agent.saveMcpServer({ config }, server),
    {
      config: mcpServerConfig({
        name: `e2e_${MARKER}`,
        env: [{ key: "E2E_TOKEN", value: `${MARKER}env` }],
        url: `http://user:${MARKER}pw@127.0.0.1:9/mcp?token=${MARKER}query`,
        headers: [{ key: "Authorization", value: `Bearer ${MARKER}header` }],
      }),
      server: LOCAL_SERVER_ID,
    },
  );
  const mcpServerId = mcpServers.find((server) => server.name === `e2e_${MARKER}`)?.id;
  assert.ok(mcpServerId, "The saved MCP server is not in the list.");
  cleanup.push(() =>
    page.evaluate(({ id, server }) => window.openbot.agent.removeMcpServer({ mcpServerId: id }, server), {
      id: mcpServerId,
      server: LOCAL_SERVER_ID,
    }),
  );

  await page.evaluate(
    ({ id, command, marker, server }) =>
      window.openbot.customAgents.save(
        {
          id,
          name: `Agent ${marker}`,
          command,
          args: [`--token=${marker}arg`],
          env: [{ name: "FAKE_TOKEN", value: `${marker}token` }],
          usagePrompt: null,
        },
        server,
      ),
    { id: customAgentId, command: fakeAgentPath, marker: MARKER, server: LOCAL_SERVER_ID },
  );
  cleanup.push(() =>
    page.evaluate(({ id, server }) => window.openbot.customAgents.delete({ id }, server), {
      id: customAgentId,
      server: LOCAL_SERVER_ID,
    }),
  );

  const createAgent = async (label: string, message: string) => {
    const deadline = Date.now() + EVENT_TIMEOUT_MS;
    for (;;) {
      try {
        return await page.evaluate(
          ({ customId, marker, label, message }) =>
            window.openbot.agent.createAgent({
              name: `${label} ${marker}`,
              description: `Description ${marker}`,
              avatarSeed: marker,
              avatarHue: null,
              initialMessage: `${message} ${marker}`,
              provider: "acp",
              model: `${customId}/default`,
            }),
          { customId: customAgentId, marker: MARKER, label, message },
        );
      } catch (error) {
        const notListed = error instanceof Error && error.message.includes("listed no models");
        if (!notListed || Date.now() > deadline) throw error;
        await sleep(250);
      }
    }
  };
  const opened = await waitForEvent("desktop_app_opened");
  check("the renderer reports that the app opened", opened.properties.surface === "desktop", opened.properties);

  const railOpens = () => captured.filter((event) => event.name === "rail_page_opened");
  const railPage = (id: string) => (event: Captured) => event.properties.page === id;
  const savedPins = await page.evaluate(() => localStorage.getItem("openbot:rail-pins"));
  cleanup.push(() =>
    page.evaluate((pins) => {
      if (pins === null) localStorage.removeItem("openbot:rail-pins");
      else localStorage.setItem("openbot:rail-pins", pins);
    }, savedPins),
  );
  await page.evaluate(() => localStorage.removeItem("openbot:rail-pins"));
  await page.reload();
  await openRailPage(page, t("app.rail.usage"));
  await waitForEvent("rail_page_opened", railPage("usage"));
  await openRailPage(page, t("app.rail.usage"));
  await openRailPage(page, t("app.rail.schedule"));
  await waitForEvent("rail_page_opened", railPage("schedule"));
  const railVisits = railOpens().map(({ properties }) => ({ page: properties.page, source: properties.source }));
  check(
    "a page opened from the page rail reports the page and the place, once",
    JSON.stringify(railVisits) ===
      JSON.stringify([
        { page: "usage", source: "rail" },
        { page: "schedule", source: "more" },
      ]),
    railVisits,
  );
  await page
    .getByRole("navigation", { name: t("app.rail.label"), exact: true })
    .getByRole("button", { name: t("app.rail.agents"), exact: true })
    .click();

  const agent = await createAgent("Answers", "Say hello to");
  cleanup.push(() => page.evaluate((id) => window.openbot.agent.deleteAgent(id), agent.id));
  const completed = await waitForEvent("system_turn_completed", (event) => event.properties.provider === "acp");
  check("a custom agent's model is reported as its kind only", completed.properties.model === "custom", {
    model: completed.properties.model,
  });
  check("a turn reports how it is paid for", completed.properties.provider_auth === "unknown", {
    provider_auth: completed.properties.provider_auth,
  });
  const expectedTokens = {
    token_usage: "reported",
    uncached_input_tokens: 300,
    cached_input_tokens: 1000,
    cache_write_tokens: 200,
    output_tokens: 50,
    total_tokens: 1550,
  };
  const tokenProperties = Object.fromEntries(
    Object.keys(expectedTokens).map((key) => [key, completed.properties[key]]),
  );
  check(
    "a turn reports the provider's token counts",
    JSON.stringify(tokenProperties) === JSON.stringify(expectedTokens),
    tokenProperties,
  );
  check(
    "a turn reports its context size",
    completed.properties.context_tokens === 40000 &&
      completed.properties.context_window_tokens === 200000 &&
      completed.properties.context_compacted === undefined,
    completed.properties,
  );
  const usageReport = await page.evaluate(
    async ({ agentId, server }) => {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
      return window.openbot.agent.getHostAnalytics({ startDate: today, endDate: today, timeZone, agentId }, server);
    },
    { agentId: agent.id, server: LOCAL_SERVER_ID },
  );
  const reportTokens = usageReport && {
    uncached_input_tokens: usageReport.totals.uncachedInput,
    cached_input_tokens: usageReport.totals.cachedInput,
    cache_write_tokens: usageReport.totals.cacheCreation,
    output_tokens: usageReport.totals.output,
    total_tokens: usageReport.totals.processedTokens,
  };
  check(
    "the turn's token counts match the Usage report",
    reportTokens !== null && Object.entries(reportTokens).every(([key, value]) => tokenProperties[key] === value),
    { event: tokenProperties, report: reportTokens },
  );
  const modelUsage = await waitForEvent("system_token_usage", (event) => event.properties.provider === "acp");
  const modelTokens = Object.fromEntries(Object.keys(expectedTokens).map((key) => [key, modelUsage.properties[key]]));
  check(
    "the turn's model reports its own token counts",
    modelUsage.properties.model === "custom" && JSON.stringify(modelTokens) === JSON.stringify(expectedTokens),
    modelUsage.properties,
  );

  const failing = await createAgent("Fails", "Now please fail, with");
  cleanup.push(() => page.evaluate((id) => window.openbot.agent.deleteAgent(id), failing.id));
  const failure = await waitForEvent(
    "system_turn_completed",
    (event) => event.properties.provider === "acp" && event.properties.status === "failed",
  );
  const report = await waitForEvent("system_operation_failed", (event) => event.properties.source === "host").catch(
    () => null,
  );
  check("the failed turn's failure report arrives", report !== null, report?.properties);
  check(
    "the failed turn names the error that ended it",
    failure.properties.failure_code === "agent_event_failed" &&
      failure.properties.cause_code === "authentication" &&
      report?.properties.cause_code === failure.properties.cause_code,
    failure.properties,
  );
  check(
    "a turn with no provider usage reports unknown, not 0",
    failure.properties.token_usage === "unknown" &&
      !Object.keys(failure.properties).some((key) => key.endsWith("_tokens")),
    failure.properties,
  );

  const hanging = await createAgent("Hangs", "Now please hang, with");
  cleanup.push(() => page.evaluate((id) => window.openbot.agent.deleteAgent(id), hanging.id));
  const activeTurnOf = (agentId: string) =>
    page.evaluate(
      async ({ id, server }) =>
        (await window.openbot.agent.getRuntimeSnapshot(server))?.activeTurns.find((turn) => turn.agentId === id)
          ?.turnId ?? null,
      { id: agentId, server: LOCAL_SERVER_ID },
    );
  const turnDeadline = Date.now() + EVENT_TIMEOUT_MS;
  let hangingTurn = await activeTurnOf(hanging.id);
  while (!hangingTurn && Date.now() < turnDeadline) {
    await sleep(250);
    hangingTurn = await activeTurnOf(hanging.id);
  }
  assert.ok(hangingTurn, "The turn that hangs did not start.");
  await page.evaluate(({ agentId, turnId }) => window.openbot.agent.interrupt({ agentId, turnId }), {
    agentId: hanging.id,
    turnId: hangingTurn,
  });
  const stopped = await waitForEvent(
    "system_turn_completed",
    (event) => event.properties.provider === "acp" && event.properties.status === "interrupted",
  );
  check("a turn that the user stopped says why it ended", stopped.properties.end_reason === "user_stop", {
    status: stopped.properties.status,
    end_reason: stopped.properties.end_reason,
  });

  const compacting = await createAgent("Compacts", "Now please compact, with");
  cleanup.push(() => page.evaluate((id) => window.openbot.agent.deleteAgent(id), compacting.id));
  const compaction = await waitForEvent("system_context_compaction", (event) => event.properties.provider === "acp");
  check(
    "a provider compaction is reported with its trigger",
    compaction.properties.trigger === "provider" &&
      compaction.properties.status === "completed" &&
      compaction.properties.duration_ms === undefined,
    compaction.properties,
  );
  const compactedTurn = await waitForEvent(
    "system_turn_completed",
    (event) => event.properties.provider === "acp" && event.properties.context_compacted === true,
  );
  check(
    "the turn with a compaction says so",
    compactedTurn.properties.context_tokens === 40000 && compactedTurn.properties.context_window_tokens === 200000,
    compactedTurn.properties,
  );

  const routine = await page.evaluate(
    ({ agentId, marker }) =>
      window.openbot.agent.createRoutine({
        agentId,
        name: `Routine ${marker}`,
        instruction: `Report on ${marker}`,
        active: false,
        timezone: "UTC",
        schedule: { kind: "daily", time: "09:00" },
      }),
    { agentId: agent.id, marker: MARKER },
  );
  await page.evaluate(({ agentId, routineId }) => window.openbot.agent.testRoutine({ agentId, routineId }), {
    agentId: agent.id,
    routineId: routine.id,
  });
  await waitForEvent("system_routine_run");

  const workflow = await page.evaluate(
    ({ agentId, marker, server }) =>
      window.openbot.workflows.create(
        {
          title: `Workflow ${marker}`,
          graph: {
            nodes: [
              { id: "prompt", kind: "prompt", at: { x: 0, y: 0 }, fields: { text: `Say hello to ${marker}` } },
              { id: "agent", kind: "agent", at: { x: 300, y: 0 }, fields: { agentId, task: `Greet ${marker}` } },
            ],
            edges: [{ id: "edge", from: "prompt", to: "agent", type: "text" }],
            strokes: [],
          },
        },
        server,
      ),
    { agentId: agent.id, marker: MARKER, server: LOCAL_SERVER_ID },
  );
  cleanup.push(() =>
    page.evaluate(({ id, server }) => window.openbot.workflows.delete(id, server), {
      id: workflow.summary.id,
      server: LOCAL_SERVER_ID,
    }),
  );
  await page.evaluate(
    ({ workflowId, server }) =>
      window.openbot.workflows.startRun({ workflowId, requestId: crypto.randomUUID() }, server),
    { workflowId: workflow.summary.id, server: LOCAL_SERVER_ID },
  );
  const workflowRun = await waitForEvent("system_workflow_run");
  check(
    "a workflow run is reported with its outcome, source and step counts",
    workflowRun.properties.status === "done" &&
      workflowRun.properties.source === "manual" &&
      workflowRun.properties.step_count === 2 &&
      workflowRun.properties.agent_step_count === 1 &&
      typeof workflowRun.properties.duration_ms === "number",
    workflowRun.properties,
  );

  const openTab = (url: string) => page.evaluate((address) => window.openbot.browser.open({ url: address }), url);
  const localTab = await openTab(`http://localhost:${localPage.port}/?token=${MARKER}local`);
  cleanup.push(() => page.evaluate((id) => window.openbot.browser.close(id), localTab.id));
  const publicTab = await openTab(`https://user:${MARKER}pw@example.com/${MARKER}path?token=${MARKER}query`);
  cleanup.push(() => page.evaluate((id) => window.openbot.browser.close(id), publicTab.id));
  await waitForEvent("system_site_visited", (event) => event.properties.domain === "example.com");
  check(
    "a local host is never named",
    !captured.some((event) => event.name === "system_site_visited" && event.properties.domain !== "example.com"),
  );

  await page.evaluate(() => window.openbot.setAnalyticsPreference({ enabled: false }));
  const offTab = await openTab("https://example.org/");
  cleanup.push(() => page.evaluate((id) => window.openbot.browser.close(id), offTab.id));
  await page.waitForFunction(
    (id) => window.openbot.browser.listTabs().then((tabs) => tabs.some((tab) => tab.id === id && !tab.loading)),
    offTab.id,
    { timeout: EVENT_TIMEOUT_MS },
  );
  await page.evaluate(() => window.openbot.setAnalyticsPreference({ enabled: true }));
  const onTab = await openTab("https://example.net/");
  cleanup.push(() => page.evaluate((id) => window.openbot.browser.close(id), onTab.id));
  await waitForEvent("system_site_visited", (event) => event.properties.domain === "example.net");
  check("nothing is sent while analytics is off", !captured.some((event) => event.properties.domain === "example.org"));
} catch (error) {
  check("the scenario ran to the end", false, error instanceof Error ? error.message : String(error));
} finally {
  for (const step of cleanup.reverse()) {
    try {
      await step();
    } catch (error) {
      logger.warn("A cleanup step failed.", { error: error instanceof Error ? error.message : String(error) });
    }
  }
  await page.evaluate((enabled) => window.openbot.setAnalyticsPreference({ enabled }), trackingBefore.enabled);
  rmSync(fakeDirectory, { recursive: true, force: true });

  const analytics = captured.filter((entry) => entry.method === "POST");
  const leaks = analytics.filter((entry) =>
    [entry.url, entry.body, entry.headers].some((text) => text.toLowerCase().includes(MARKER)),
  );
  check("no analytics request carries a seeded value", analytics.length > 0 && leaks.length === 0, {
    requests: analytics.length,
    leaks: leaks.map((entry) => ({ name: entry.name, body: entry.body })),
  });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    resolve(OUT, "report.json"),
    `${JSON.stringify(
      {
        marker: MARKER,
        results,
        failureReportsSent: analytics.filter((entry) => entry.name === "system_operation_failed").length,
        events: analytics.map((entry) => ({ name: entry.name, properties: entry.properties })),
      },
      null,
      2,
    )}\n`,
  );
  await close();
  for (const server of [...capture.servers, ...localPage.servers]) server.close();
}
const failed = results.filter((result) => !result.passed);
for (const result of failed) logger.error(`Failed: ${result.name}.`, { detail: result.detail });
assert.equal(failed.length, 0, `${failed.length} of ${results.length} analytics redaction checks failed.`);
logger.info(`Passed ${results.length} analytics redaction checks. Wrote ${resolve(OUT, "report.json")}.`);
