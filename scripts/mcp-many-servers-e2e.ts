import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { McpServerConfig, McpSignInState } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { TEAM_PROTOCOL_VERSION_HEADER } from "@openbot/contracts/team-protocol";
import { CHAT_COLORS_CAPABILITY } from "@openbot/contracts/team-protocol/chat-colors-v1";
import {
  decodeTeamProtocolSupportExpanded,
  teamCapabilitiesForProtocol,
} from "@openbot/contracts/team-protocol/current";
import { LIBRARY_FOLDERS_EVENTS_CAPABILITY } from "@openbot/contracts/team-protocol/library-folders-events-v1";
import {
  MCP_FROZEN_SERVERS_LIST_LIMIT,
  MCP_MANY_SERVERS_CAPABILITY,
  MCP_MANY_SERVERS_LIST_LIMIT,
} from "@openbot/contracts/team-protocol/mcp-many-servers-v1";
import { MCP_SERVERS_EVENTS_CAPABILITY } from "@openbot/contracts/team-protocol/mcp-servers-events-v1";
import { MCP_SIGN_IN_ROUTES } from "@openbot/contracts/team-protocol/mcp-sign-in-v1";
import { MCP_ROUTES, mcpResponse } from "@openbot/contracts/team-protocol/mcp-v1";
import { teamSideRouteCodec } from "@openbot/contracts/team-protocol/side-routes";
import { TEAM_PROTOCOL_V9 } from "@openbot/contracts/team-protocol/v9";
import { TEAM_PROTOCOL_V10 } from "@openbot/contracts/team-protocol/v10";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { TeamApiMcpSignIns } from "../src/main/team-api/dependencies";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { mcpServerConfig } from "./mcp-e2e-support";
import { idleAgentBrowser, idleTeamBrowser, unusedInCheck } from "./provider-fakes/host";
import { createTeamApiCall, login, openEventSocket, stopTeamApiHost } from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/mcp-many-servers-e2e");
const HOST_VERSION = "0.0.0-e2e";
const OWNER = { username: "owner-user", password: "owner-password-123" };
const STEP_DEADLINE_MS = 60_000;
const EVENT_DEADLINE_MS = 10_000;

stubElectron("mcp-many-servers-electron-boundary", HOST_VERSION);

const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");

const report: { passed: boolean; unverified: string[]; steps: E2eStep[] } = {
  passed: false,
  unverified: [
    "The WebRTC transports. They pass the same codec option as the HTTP transport, which this check drives.",
    "The agent tool and the Marketplace refresh. The event steps call AgentService.setMcpServerEnabled, which goes to the same McpGateway.setEnabled as openbot.set_mcp_server_enabled, and stop at the event and the list that a client reads after it.",
    "A real released client build. This check sends the current capability list without `mcp-many-servers-v1`.",
  ],
  steps: [],
};

const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const signIns: TeamApiMcpSignIns = {
  start: unusedInCheck,
  status: () => ({ tabId: null, result: null }),
  cancel: () => undefined,
  signOut: () => Effect.sync((): McpSignInState[] => signInList()),
  list: () => signInList(),
  app: () => ({ redirectUrl: null, app: null }),
  saveApp: unusedInCheck,
  removeApp: unusedInCheck,
};

function signInList(): McpSignInState[] {
  return current()
    .agents.listMcpServers()
    .filter((server) => server.transport === "http")
    .map((server) => ({ mcpServerId: server.id, signedIn: false }));
}

const root = await mkdtemp(join(tmpdir(), "openbot-mcp-many-servers-"));
const userData = join(root, "user-data");
const home = join(root, "home");

interface Host {
  database: OpenBotDatabase;
  agents: AgentService;
  server: InstanceType<typeof TeamApiServer>;
  team: InstanceType<typeof TeamStore>;
  port: number;
}

let host: Host | null = null;

async function startHost(): Promise<Host> {
  const database = new OpenBotDatabase(userData);
  const agentStore = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
  const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(team.initialize());
  if (!team.getIdentity()) await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
  const agents = new AgentService({ store: agentStore, mailbox, browser: idleAgentBrowser, sidebarLayout: sidebar });
  const server = new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: idleTeamBrowser,
    sidebarLayout: sidebar,
    appVersion: HOST_VERSION,
    mcpServers: agents,
    mcpSignIns: signIns,
  });
  const port = await Effect.runPromise(server.start());
  return { database, agents, server, team, port };
}

async function stopHost(): Promise<void> {
  if (!host) return;
  const stopping = host;
  host = null;
  await stopTeamApiHost(stopping);
}

function current(): Host {
  assert.ok(host, "The host is not running.");
  return host;
}

const CURRENT = teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9);
const RELEASED = CURRENT.filter((capability) => capability !== MCP_MANY_SERVERS_CAPABILITY);

const call = createTeamApiCall({ port: () => current().port, version: HOST_VERSION, protocol: TEAM_PROTOCOL_V9 });

interface EventClient {
  close(): void;
  count(type: string): number;
  waitForMore(type: string, than: number): Promise<void>;
}

async function openEvents(token: string, capabilities: readonly string[]): Promise<EventClient> {
  const counts = new Map<string, number>();
  const waiters = new Set<() => void>();
  const socket = await openEventSocket(current().port, token, (value) => {
    if (isDynamicRecord(value) && typeof value.type === "string")
      counts.set(value.type, (counts.get(value.type) ?? 0) + 1);
    for (const wake of waiters) wake();
  });
  const count = (type: string) => counts.get(type) ?? 0;
  const waitForMore = (type: string, than: number) =>
    new Promise<void>((ready, reject) => {
      const finish = () => {
        clearTimeout(timer);
        waiters.delete(wake);
      };
      const wake = () => {
        if (count(type) <= than) return;
        finish();
        ready();
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error(`No ${type} event within ${EVENT_DEADLINE_MS} ms.`));
      }, EVENT_DEADLINE_MS);
      waiters.add(wake);
      wake();
    });
  socket.send(
    JSON.stringify({
      type: "agent-event-scope",
      includeConversations: false,
      capabilities: [CHAT_COLORS_CAPABILITY, LIBRARY_FOLDERS_EVENTS_CAPABILITY, ...capabilities],
    }),
  );
  await waitForMore("chat-colors-changed", 0);
  return { close: () => socket.close(), count, waitForMore };
}

async function deliverPending(clients: readonly EventClient[]): Promise<void> {
  const before = clients.map((client) => client.count("library-folders-changed"));
  current().agents.notifyLibraryFoldersChanged();
  await Promise.all(clients.map((client, index) => client.waitForMore("library-folders-changed", before[index] ?? 0)));
}

function httpServer(index: number): McpServerConfig {
  return mcpServerConfig({
    name: `server-${String(index).padStart(3, "0")}`,
    enabled: false,
    url: `https://mcp-${index}.example.com/mcp`,
  });
}

function currentList(path: string, response: { status: number; body: unknown }): McpServerConfig[] {
  assert.equal(response.status, 200, `${path} returned ${response.status}: ${JSON.stringify(response.body)}`);
  const codec = teamSideRouteCodec(path);
  assert.ok(codec, `${path} has no side-route codec.`);
  codec.response(path, response.status, response.body, { mcpManyServers: true });
  const rows = response.body;
  assert.ok(Array.isArray(rows), `${path} is not a list.`);
  return rows;
}

function releasedList(path: string, response: { status: number; body: unknown }): unknown[] {
  assert.equal(response.status, 200, `${path} returned ${response.status}: ${JSON.stringify(response.body)}`);
  const codec = teamSideRouteCodec(path);
  assert.ok(codec, `${path} has no side-route codec.`);
  const decoded = codec.response(path, response.status, response.body);
  assert.ok(Array.isArray(decoded), `${path} is not a list.`);
  return decoded;
}

const NEEDS_UPDATE = sourceText("error.team.mcpServerListNeedsUpdate", { limit: MCP_FROZEN_SERVERS_LIST_LIMIT });

function needsUpdate(response: { status: number; body: unknown }, label: string): void {
  assert.equal(response.status, 409, `${label}: expected 409, got ${response.status}.`);
  assert.equal(
    JSON.stringify(response.body).includes(NEEDS_UPDATE),
    true,
    `${label}: ${JSON.stringify(response.body)}`,
  );
}

try {
  assert.equal(INPUT_LIMITS.mcpServers, MCP_MANY_SERVERS_LIST_LIMIT, "The store and the wire limits differ.");
  host = await startHost();
  const token = await login(call, OWNER);
  const released = { token, capabilities: RELEASED };

  await step(
    "each change of the list sends one mcp-servers-changed event, only to a client that asks for it",
    async () => {
      const compatibility = await fetch(`http://127.0.0.1:${current().port}${TEAM_API_ROUTES.compatibility}`, {
        headers: { [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V10) },
      });
      const support = decodeTeamProtocolSupportExpanded(await compatibility.json());
      assert.equal(support.capabilities.includes(MCP_SERVERS_EVENTS_CAPABILITY), true, "The host does not offer it.");
      const listening = await openEvents(token, [MCP_SERVERS_EVENTS_CAPABILITY]);
      const older = await openEvents(token, []);
      const clients = [listening, older];
      const enabled = async () => {
        const rows = currentList(MCP_ROUTES.list, await call("GET", MCP_ROUTES.list, { token }));
        return rows.map((server) => server.enabled);
      };
      const events: Record<string, number> = {};
      const change = async (name: string, run: () => Promise<unknown>, expected: boolean[]) => {
        const before = listening.count("mcp-servers-changed");
        await run();
        await deliverPending(clients);
        events[name] = listening.count("mcp-servers-changed") - before;
        assert.equal(events[name], 1, `${name}: the host sent ${events[name]} events.`);
        assert.deepEqual(await enabled(), expected, `${name}: the list is not current.`);
      };
      const post = async (path: string, body: unknown) => currentList(path, await call("POST", path, { token, body }));
      const onHost = (mcpServerId: string, on: boolean) =>
        runCauseEffect(current().agents.setMcpServerEnabled({ mcpServerId, enabled: on }));
      try {
        await change("add", () => post(MCP_ROUTES.save, { config: httpServer(0) }), [false]);
        const added = current().agents.listMcpServers()[0];
        assert.ok(added, "The added server is not in the list.");
        const mcpServerId = added.id;
        await change("turn on, Team API", () => post(MCP_ROUTES.toggle, { mcpServerId, enabled: true }), [true]);
        await change("turn off, host", () => onHost(mcpServerId, false), [false]);
        await change("turn on, host", () => onHost(mcpServerId, true), [true]);
        await change("turn off, Team API", () => post(MCP_ROUTES.toggle, { mcpServerId, enabled: false }), [false]);
        await change("remove", () => post(MCP_ROUTES.remove, { mcpServerId }), []);
        assert.equal(older.count("mcp-servers-changed"), 0, "A client without the capability got the event.");
        return events;
      } finally {
        for (const client of clients) client.close();
      }
    },
  );

  await step("a released client adds 32 servers and reads them with the frozen codec", async () => {
    for (let index = 1; index <= MCP_FROZEN_SERVERS_LIST_LIMIT; index += 1) {
      const saved = await call("POST", MCP_ROUTES.save, { ...released, body: { config: httpServer(index) } });
      releasedList(MCP_ROUTES.save, saved);
    }
    const list = releasedList(MCP_ROUTES.list, await call("GET", MCP_ROUTES.list, released));
    assert.equal(list.length, MCP_FROZEN_SERVERS_LIST_LIMIT);
    const signInRows = releasedList(
      MCP_SIGN_IN_ROUTES.list,
      await call("POST", MCP_SIGN_IN_ROUTES.list, { ...released, body: {} }),
    );
    assert.equal(signInRows.length, MCP_FROZEN_SERVERS_LIST_LIMIT);
    return { servers: list.length, signIns: signInRows.length };
  });

  await step("the host refuses a released client the 33rd server, before it saves", async () => {
    const extra = await call("POST", MCP_ROUTES.save, {
      ...released,
      body: { config: httpServer(MCP_FROZEN_SERVERS_LIST_LIMIT + 1) },
    });
    needsUpdate(extra, "save");
    assert.equal(
      current().agents.listMcpServers().length,
      MCP_FROZEN_SERVERS_LIST_LIMIT,
      "The refused save was stored.",
    );
    return { status: extra.status };
  });

  await step("a released client removes a server from 33, and gets the list of 32", async () => {
    const added = currentList(
      MCP_ROUTES.save,
      await call("POST", MCP_ROUTES.save, { token, body: { config: httpServer(MCP_FROZEN_SERVERS_LIST_LIMIT + 1) } }),
    );
    assert.equal(added.length, MCP_FROZEN_SERVERS_LIST_LIMIT + 1);
    needsUpdate(await call("GET", MCP_ROUTES.list, released), "list at 33");
    const extra = added.find((server) => server.name === httpServer(MCP_FROZEN_SERVERS_LIST_LIMIT + 1).name);
    assert.ok(extra, "The 33rd server is not in the list.");
    const removed = await call("POST", MCP_ROUTES.remove, { ...released, body: { mcpServerId: extra.id } });
    assert.equal(releasedList(MCP_ROUTES.remove, removed).length, MCP_FROZEN_SERVERS_LIST_LIMIT);
    return { status: removed.status };
  });

  const full = await step("a current client adds servers up to 100 and reads all of them", async () => {
    for (let index = MCP_FROZEN_SERVERS_LIST_LIMIT + 1; index <= MCP_MANY_SERVERS_LIST_LIMIT; index += 1) {
      currentList(MCP_ROUTES.save, await call("POST", MCP_ROUTES.save, { token, body: { config: httpServer(index) } }));
    }
    const list = await call("GET", MCP_ROUTES.list, { token });
    const rows = currentList(MCP_ROUTES.list, list);
    assert.equal(rows.length, MCP_MANY_SERVERS_LIST_LIMIT);
    assert.throws(() => mcpResponse(MCP_ROUTES.list, 200, list.body));
    const signInRows = await call("POST", MCP_SIGN_IN_ROUTES.list, { token, body: {} });
    assert.equal(currentList(MCP_SIGN_IN_ROUTES.list, signInRows).length, MCP_MANY_SERVERS_LIST_LIMIT);
    return rows;
  });

  await step("the host refuses the 101st server", async () => {
    const extra = await call("POST", MCP_ROUTES.save, {
      token,
      body: { config: httpServer(MCP_MANY_SERVERS_LIST_LIMIT + 1) },
    });
    const limit = sourceText("error.backend.mcpServerLimit", { limit: MCP_MANY_SERVERS_LIST_LIMIT });
    assert.equal(extra.status >= 400 && extra.status < 500, true, `Expected a refusal, got ${extra.status}.`);
    assert.equal(JSON.stringify(extra.body).includes(limit), true, JSON.stringify(extra.body));
    assert.equal(current().agents.listMcpServers().length, MCP_MANY_SERVERS_LIST_LIMIT);
    return { status: extra.status };
  });

  await step("a released client gets the update message on every list route, and changes nothing", async () => {
    const first = full[0];
    assert.ok(first, "The list is empty.");
    const tries = {
      list: await call("GET", MCP_ROUTES.list, released),
      edit: await call("POST", MCP_ROUTES.save, { ...released, body: { config: { ...first, name: "renamed" } } }),
      toggle: await call("POST", MCP_ROUTES.toggle, { ...released, body: { mcpServerId: first.id, enabled: true } }),
      remove: await call("POST", MCP_ROUTES.remove, { ...released, body: { mcpServerId: first.id } }),
      signIns: await call("POST", MCP_SIGN_IN_ROUTES.list, { ...released, body: {} }),
      signOut: await call("POST", MCP_SIGN_IN_ROUTES.signOut, { ...released, body: { mcpServerId: first.id } }),
    };
    for (const [label, response] of Object.entries(tries)) needsUpdate(response, label);
    const stored = current().agents.listMcpServers();
    assert.equal(stored.length, MCP_MANY_SERVERS_LIST_LIMIT);
    assert.deepEqual(
      stored.find((server) => server.id === first.id),
      first,
      "A refused call changed the row.",
    );
    return Object.fromEntries(Object.entries(tries).map(([label, response]) => [label, response.status]));
  });

  await step("the 100 servers stay after a restart", async () => {
    await stopHost();
    host = await startHost();
    const again = await login(call, OWNER);
    const rows = currentList(MCP_ROUTES.list, await call("GET", MCP_ROUTES.list, { token: again }));
    assert.deepEqual(
      rows.map((server) => server.id),
      full.map((server) => server.id),
    );
    return { servers: rows.length };
  });

  report.passed = true;
} finally {
  await stopHost();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ passed: report.passed, steps: report.steps.length }, null, 2)}\n`);
}
process.exit(report.passed ? 0 : 1);
