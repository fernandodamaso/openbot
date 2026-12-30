import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type AgentEvent,
  CHANNEL_CHATS_CAPABILITY,
  type ChannelPage,
  type ChannelSummary,
  type ClientAgentSummary,
  type ConversationMessage,
  type ConversationPage,
  decodeChannel,
  decodeChannelPage,
  decodeChannelSummaries,
  IPC_ENDPOINTS,
  type QueueSnapshot,
  type Routine,
  type SidebarPinsSnapshot,
  type WorkflowSummary,
} from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_V9,
  TEAM_PROTOCOL_VERSION_HEADER,
  teamCapabilitiesForProtocol,
} from "@openbot/contracts/team-protocol";
import { AGENT_HIDDEN_ROUTES } from "@openbot/contracts/team-protocol/agent-hidden-v1";
import { AGENT_NOTIFICATION_LEVELS_ROUTES } from "@openbot/contracts/team-protocol/agent-notification-levels-v1";
import { AGENT_SESSION_SETTINGS_ROUTES } from "@openbot/contracts/team-protocol/agent-session-settings-v1";
import { AGENT_THREAD_READS_ROUTES } from "@openbot/contracts/team-protocol/agent-thread-reads-v1";
import { AGENT_THREAD_UNREAD_ROUTE } from "@openbot/contracts/team-protocol/agent-thread-unread-v1";
import { CHANNEL_ROUTES } from "@openbot/contracts/team-protocol/channels-v1";
import { CLIENT_COMPUTER_ROUTES } from "@openbot/contracts/team-protocol/client-computer-v1";
import { CONTEXT_COMPACT_ROUTES } from "@openbot/contracts/team-protocol/context-compact-v1";
import { CONTEXT_RESET_ROUTES } from "@openbot/contracts/team-protocol/context-reset-v1";
import { CRM_ROUTES } from "@openbot/contracts/team-protocol/crm-v1";
import { FOCUS_USE_ROUTES } from "@openbot/contracts/team-protocol/focus-use-v1";
import { FOLLOW_UP_CONTROLS_ROUTES } from "@openbot/contracts/team-protocol/follow-up-controls-v1";
import { FOLLOW_UP_ROUTES } from "@openbot/contracts/team-protocol/follow-ups-v1";
import { MESSAGE_DELETE_ROUTES } from "@openbot/contracts/team-protocol/message-delete-v1";
import { ASSISTANCE_ROUTES } from "@openbot/contracts/team-protocol/proactive-assistance-v1";
import { SIDEBAR_FOLDERS_ROUTES } from "@openbot/contracts/team-protocol/sidebar-folders-v1";
import { SIDEBAR_PINS_ROUTES } from "@openbot/contracts/team-protocol/sidebar-pins-v1";
import {
  AGENTS_SYNC_COLLECTION,
  CHANNELS_SYNC_COLLECTION,
  QUEUE_SYNC_COLLECTION,
  ROUTINES_SYNC_COLLECTION,
  SIDEBAR_PINS_SYNC_COLLECTION,
  WORKFLOWS_SYNC_COLLECTION,
} from "@openbot/contracts/team-protocol/sync-collections";
import { SYNC_LOG_META_CAPABILITY } from "@openbot/contracts/team-protocol/sync-log-meta-v1";
import {
  AGENT_MESSAGES_SYNC_LOG,
  CHANNEL_MESSAGES_SYNC_LOG,
  CHANNEL_PAGE_META_SYNC_COLLECTION,
  CONVERSATION_PAGE_META_SYNC_COLLECTION,
} from "@openbot/contracts/team-protocol/sync-logs";
import { SYNC_CAPABILITY, type SyncServerMessage, syncName } from "@openbot/contracts/team-protocol/sync-v1";
import { WORKFLOWS_ROUTES } from "@openbot/contracts/team-protocol/workflows-v1";
import { createFormat, translateFor } from "@openbot/i18n";
import { createSyncClient } from "@openbot/team-client/sync-client";
import {
  classifySyncWriteScope,
  READ_POSTS,
  type SyncWriteScope,
  WriteBarrierTracker,
} from "@openbot/team-client/sync-write-scope";
import { decodeRemoteWorkflowList } from "@openbot/team-client/workflow-decoding";
import { Effect } from "effect";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { shortMessageId } from "../src/backend/short-message-id";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { WorkflowGitHubStore } from "../src/backend/workflows/workflow-github-store";
import { WorkflowRunStore } from "../src/backend/workflows/workflow-run-store";
import { WorkflowStore } from "../src/backend/workflows/workflow-store";
import { workflowScheduleDueAt } from "../src/backend/workflows/workflow-triggers";
import { createWorkflows, type WorkflowsHandle } from "../src/backend/workflows/workflows";
import {
  decodeAgentSummaries,
  decodeQueueSnapshot,
  decodeRoutines,
  decodeSidebarPinsFromHost,
} from "../src/main/remote-agent-decoding";
import { RemoteEventRefresh } from "../src/main/remote-server-event-refresh";
import { addRemotePreviewUrls, parseRemoteAvatarUrl } from "../src/main/remote-server-urls";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import { SidebarPinStore } from "../src/main/sidebar-pin-store";
import { isClientUse } from "../src/main/team-api/client-use";
import { type E2eStep, makeStep } from "./e2e-report";
import { listenOnLoopback } from "./electron-fixture";
import { stubElectron } from "./electron-stub";
import { idleAgentBrowser, idleTeamBrowser } from "./provider-fakes/host";
import {
  channelUpserts,
  conversationMessages,
  countHttpCall,
  httpCallCount,
  ids,
  recordSync,
  until,
} from "./remote-sync-e2e-support";

const OUT = resolve(import.meta.dirname, "../.openbot-build/remote-server-sync-e2e");
const APP_VERSION = "0.0.0-e2e";
const STEP_DEADLINE_MS = 30_000;
const OWNER = { username: "owner-user", password: "owner-password-123" };
const CHANNELS = CHANNELS_SYNC_COLLECTION.name;
const PICTURE_ATTACHMENT = {
  id: "sync-picture",
  name: "picture.png",
  size: 16,
  kind: "image",
  mimeType: "image/png",
  previewKind: "image",
  previewUrl: null,
} as const;
const PNG_PICTURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
]);

delete process.env.ELECTRON_RENDERER_URL;

const rendererSends: { channel: string; payload: unknown }[] = [];

stubElectron("remote-server-sync-electron-boundary", APP_VERSION, {
  BrowserWindow: class RecordingWindow {
    static getAllWindows() {
      return [];
    }
    readonly webContents = {
      isDestroyed: () => false,
      isLoadingMainFrame: () => false,
      getURL: () => "app://openbot/index.html",
      mainFrame: { isDestroyed: () => false, detached: false },
      send: (channel: string, payload: unknown) => rendererSends.push({ channel, payload }),
    };
    isDestroyed() {
      return false;
    }
    isFocused() {
      return false;
    }
  },
});

const realFetch = globalThis.fetch;
const legacyPorts = new Set<string>();
const noLogMetaPorts = new Set<string>();

async function withoutCapability(response: Response, removed: string): Promise<Response> {
  const body = await response.json();
  const capabilities = isDynamicRecord(body) && Array.isArray(body.capabilities) ? body.capabilities : null;
  assert.ok(isDynamicRecord(body) && capabilities, "The compatibility answer has no capability list.");
  const stripped = { ...body, capabilities: capabilities.filter((capability) => capability !== removed) };
  return new Response(JSON.stringify(stripped), {
    status: response.status,
    headers: { "content-type": "application/json" },
  });
}

globalThis.fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const url = countHttpCall(input, init);
    const response = await realFetch(input, init);
    if (url.pathname !== TEAM_API_ROUTES.compatibility) return response;
    if (legacyPorts.has(url.port)) return withoutCapability(response, SYNC_CAPABILITY);
    if (noLogMetaPorts.has(url.port)) return withoutCapability(response, SYNC_LOG_META_CAPABILITY);
    return response;
  },
  { preconnect: realFetch.preconnect },
);

const { RemoteServerManager } = await import("../src/main/remote-server-manager");
const { REMOTE_SYNC_CONVERSATION_ROWS, RemoteServerSync, syncedOrRequest } = await import(
  "../src/main/remote-server-sync"
);
const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");
const { createRendererForwarders } = await import("../src/main/renderer-forwarders");
const { BrowserWindow } = await import("electron");
const mainWindow = new BrowserWindow();

type Manager = InstanceType<typeof RemoteServerManager>;

const report: { passed: boolean; unverified: string[]; steps: E2eStep[] } = {
  passed: false,
  unverified: [
    "The WebRTC path. test:remote-sync-webrtc checks the sync frames as event-control and event, and the event-reset resubscribe; this check uses the WebSocket event stream.",
    "The bound IPC handlers (agent:channels:list, agent list, pins, routines, workflows, queue, latest conversation page and latest channel page reads). The check runs the same expressions (synced copy, else HTTP) on the same manager; the handlers need the full app dependency graph.",
    "The renderer refresh on agent:sync-changed. No renderer runs; the check records the event that main sends to the window.",
    "The renderer reload of the released events. Main forwards them unchanged; the check counts HTTP list calls in main only.",
  ],
  steps: [],
};

const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const root = await mkdtemp(join(tmpdir(), "openbot-remote-sync-"));
const userData = join(root, "user-data");
const unused = () => Effect.die(new Error("Not used by this check."));
const cipher = {
  encrypt: (value: string) => Buffer.from(value, "utf8"),
  decrypt: (value: Buffer) => value.toString("utf8"),
};
const centralAccount = { createTeamAuthTicket: unused, getEmail: () => "e2e@example.invalid" };

const database = new OpenBotDatabase(userData);
const agentStore = new AgentStore(userData, join(root, "home"), database);
const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
const pins = new SidebarPinStore(join(userData, "sidebar-pins.json"));
const managers: Manager[] = [];
let agents: AgentService | undefined;
let workflows: WorkflowsHandle | undefined;
let server: InstanceType<typeof TeamApiServer> | undefined;

const proxySockets = new Set<Socket>();
let proxyBlocked = false;
let hostPort = 0;
const proxy = createServer((client) => {
  if (proxyBlocked) {
    client.destroy();
    return;
  }
  const upstream = connect(hostPort, "127.0.0.1");
  const end = () => {
    client.destroy();
    upstream.destroy();
    proxySockets.delete(client);
    proxySockets.delete(upstream);
  };
  proxySockets.add(client);
  proxySockets.add(upstream);
  for (const socket of [client, upstream]) {
    socket.on("error", end);
    socket.on("close", end);
  }
  client.pipe(upstream);
  upstream.pipe(client);
});

function blockProxy(): void {
  proxyBlocked = true;
  for (const socket of [...proxySockets]) socket.destroy();
  proxySockets.clear();
}

async function wire<Result>(
  path: string,
  init: { method: string; body?: unknown; token?: string },
  decode: (value: unknown) => Result,
): Promise<Result> {
  const headers = new Headers({
    Accept: "application/json",
    [TEAM_PROTOCOL_VERSION_HEADER]: String(TEAM_PROTOCOL_V9),
    [TEAM_APP_VERSION_HEADER]: APP_VERSION,
    [TEAM_CAPABILITIES_HEADER]: teamCapabilitiesForProtocol(TEAM_PROTOCOL_V9).join(","),
  });
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  const response = await realFetch(`http://127.0.0.1:${hostPort}${path}`, {
    method: init.method,
    headers,
    body: init.body === undefined ? null : JSON.stringify(init.body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${path} failed: ${text}`);
  return decode(text ? JSON.parse(text) : null);
}

function decodeSessionToken(value: unknown): string {
  assert.ok(isDynamicRecord(value) && isString(value.sessionToken), "The login returned no session.");
  return value.sessionToken;
}

interface HeldSync {
  held(): SyncServerMessage[];
  deliver(selected: (message: SyncServerMessage) => boolean): number;
  release(): void;
}

function holdSync(manager: Manager): HeldSync {
  const held: [string, SyncServerMessage][] = [];
  const receive = manager.sync.receive;
  const pass = (serverId: string, message: SyncServerMessage) => receive.call(manager.sync, serverId, message);
  manager.sync.receive = (serverId, message) => {
    held.push([serverId, message]);
  };
  return {
    held: () => held.map(([, message]) => message),
    deliver(selected) {
      const chosen = held.filter(([, message]) => selected(message));
      for (const entry of chosen) {
        held.splice(held.indexOf(entry), 1);
        pass(...entry);
      }
      return chosen.length;
    },
    release() {
      manager.sync.receive = receive;
      for (const entry of held.splice(0)) pass(...entry);
    },
  };
}

function heldBarrier(manager: Manager, hold: HeldSync): Promise<true> {
  return until(manager, () => (hold.held().some((message) => message.type === "sync-barrier") ? true : null));
}

async function readAfterHeldWrite<Value>(
  manager: Manager,
  serverId: string,
  read: DesktopRead<Value>,
  hold: HeldSync,
  scope: SyncWriteScope | readonly SyncWriteScope[],
  reader: string,
): Promise<Value> {
  let answered = false;
  const reading = runCauseEffect(
    manager.sync.settledOrRequest(
      serverId,
      scope,
      reader,
      () => read.synced(manager, serverId),
      () => read.http(manager, serverId),
    ),
  ).finally(() => {
    answered = true;
  });
  await heldBarrier(manager, hold);
  assert.equal(answered, false, `The ${read.name} read did not wait for the sync barrier.`);
  hold.release();
  return reading;
}

function readChannels(manager: Manager, serverId: string): ChannelSummary[] | Promise<ChannelSummary[]> {
  return (
    manager.sync.channels.values(serverId) ??
    runCauseEffect(manager.request(serverId, CHANNEL_ROUTES.list, decodeChannelSummaries))
  );
}

function byId(channels: readonly ChannelSummary[]): ChannelSummary[] {
  return [...channels].sort((left, right) => (left.id < right.id ? -1 : 1));
}

function syncChangedSends(serverId: string, name = CHANNELS): number {
  return rendererSends.filter(
    (send) =>
      send.channel === IPC_ENDPOINTS.agent.syncChanged.channel &&
      isDynamicRecord(send.payload) &&
      send.payload.serverId === serverId &&
      send.payload.name === name,
  ).length;
}

interface DesktopRead<Value> {
  readonly name: string;
  readonly method: string;
  readonly path: string;
  synced(manager: Manager, serverId: string): Value | null;
  http(manager: Manager, serverId: string): Effect.Effect<Value, RemoteWorkflowError>;
}

function channelPageRead(channelId: string): DesktopRead<ChannelPage> {
  const path = CHANNEL_ROUTES.read;
  const method = "POST";
  return {
    name: syncName(CHANNEL_MESSAGES_SYNC_LOG.name, channelId),
    method,
    path,
    synced({ sync }, serverId) {
      return sync.latestChannelPage(serverId, channelId);
    },
    http(manager, serverId) {
      return manager.request(serverId, path, decodeChannelPage, { method, body: { channelId } });
    },
  };
}

function readThroughSync<Value>(read: DesktopRead<Value>, manager: Manager, serverId: string): Promise<Value> {
  return runCauseEffect(syncedOrRequest(read.synced(manager, serverId), () => read.http(manager, serverId)));
}

function readOverHttp<Value>(read: DesktopRead<Value>, manager: Manager, serverId: string): Promise<Value> {
  return runCauseEffect(read.http(manager, serverId));
}

async function hostChangeArrives<Value>(
  manager: Manager,
  serverId: string,
  port: string,
  read: DesktopRead<Value>,
  change: () => Promise<unknown>,
  arrived: (value: Value) => boolean,
) {
  const first = await until(manager, () => read.synced(manager, serverId));
  assert.deepStrictEqual(
    first,
    await readOverHttp(read, manager, serverId),
    `The synced ${read.name} differs from HTTP.`,
  );
  const callsBefore = httpCallCount(port, read.method, read.path);
  const eventsBefore = syncChangedSends(serverId, read.name);
  await change();
  const changed = await until(manager, () => {
    const value = read.synced(manager, serverId);
    return value !== null && arrived(value) ? value : null;
  });
  const viaIpc = await readThroughSync(read, manager, serverId);
  const httpListCalls = httpCallCount(port, read.method, read.path) - callsBefore;
  assert.equal(httpListCalls, 0, `The ${read.name} change or the next read made an HTTP list call.`);
  assert.deepStrictEqual(viaIpc, changed);
  assert.deepStrictEqual(
    changed,
    await readOverHttp(read, manager, serverId),
    `The changed ${read.name} differs from HTTP.`,
  );
  const syncChangedEvents = syncChangedSends(serverId, read.name) - eventsBefore;
  assert.ok(syncChangedEvents > 0, `Main did not send agent:sync-changed for ${read.name}.`);
  return { name: read.name, sameAsHttp: true, httpListCalls, syncChangedEvents };
}

function pageSyncChangedSends(serverId: string, names: readonly string[]): number {
  return names.reduce((total, name) => total + syncChangedSends(serverId, name), 0);
}

async function firstPageRead<Value>(manager: Manager, serverId: string, port: string, read: DesktopRead<Value>) {
  const before = httpCallCount(port, read.method, read.path);
  await readThroughSync(read, manager, serverId);
  const firstReadHttpCalls = httpCallCount(port, read.method, read.path) - before;
  assert.ok(firstReadHttpCalls >= 1, `The first ${read.name} read did not use HTTP.`);
  const synced = await until(manager, () => read.synced(manager, serverId));
  assert.deepStrictEqual(
    synced,
    await readOverHttp(read, manager, serverId),
    `The synced ${read.name} differs from HTTP.`,
  );
  return { name: read.name, firstReadHttpCalls, sameAsHttp: true };
}

async function syncedEqualsHttp<Value>(manager: Manager, serverId: string, read: DesktopRead<Value>) {
  const expected = await readOverHttp(read, manager, serverId);
  return until(manager, () => {
    const value = read.synced(manager, serverId);
    return value !== null && isDeepStrictEqual(value, expected) ? value : null;
  });
}

async function pageChangeArrives<Value>(
  manager: Manager,
  serverId: string,
  port: string,
  read: DesktopRead<Value>,
  metaName: string,
  change: string,
  run: () => Promise<unknown>,
) {
  const names = [read.name, metaName];
  const callsBefore = httpCallCount(port, read.method, read.path);
  const eventsBefore = pageSyncChangedSends(serverId, names);
  await run();
  const changed = await syncedEqualsHttp(manager, serverId, read);
  const viaIpc = await readThroughSync(read, manager, serverId);
  const httpPageCalls = httpCallCount(port, read.method, read.path) - callsBefore - 1;
  assert.equal(httpPageCalls, 0, `The ${change} on ${read.name} made an HTTP page call.`);
  assert.deepStrictEqual(viaIpc, changed);
  const syncChangedEvents = pageSyncChangedSends(serverId, names) - eventsBefore;
  assert.ok(syncChangedEvents > 0, `Main did not send agent:sync-changed for the ${change} on ${read.name}.`);
  return { change, sameAsHttp: true, httpPageCalls, syncChangedEvents };
}

async function joinedManager(file: string, apiPort: number, token: string): Promise<Manager> {
  const identity = team.getIdentity();
  assert.ok(identity, "The host has no identity.");
  const manager = new RemoteServerManager(join(userData, file), cipher, centralAccount, { appVersion: APP_VERSION });
  managers.push(manager);
  await runCauseEffect(manager.initialize());
  await runCauseEffect(manager.startEventConnections());
  await runCauseEffect(
    manager.connectDevelopmentServer({
      serverId: identity.serverId,
      serverName: identity.serverName,
      apiUrl: `http://127.0.0.1:${apiPort}`,
      fingerprint: identity.fingerprint,
      publicKey: identity.publicKey,
      username: OWNER.username,
      sessionToken: token,
      role: "owner",
    }),
  );
  return manager;
}

try {
  await step("Each write gets the scope of the synced data that it changes, and a read gets none", async () => {
    const posts = [...READ_POSTS].filter((path) => classifySyncWriteScope("POST", path) !== null);
    assert.deepEqual(posts, [], "A read POST gets a write scope.");
    assert.equal(classifySyncWriteScope("GET", TEAM_API_ROUTES.agents.all), null);
    assert.equal(classifySyncWriteScope("POST", FOCUS_USE_ROUTES.ping), null);
    for (const path of Object.values(CLIENT_COMPUTER_ROUTES)) {
      assert.equal(classifySyncWriteScope("POST", path), null, `Computer sharing gets a write scope: ${path}.`);
      assert.equal(isClientUse("POST", path), false, `Computer sharing counts as use by a person: ${path}.`);
    }
    const proactivityRoutes = [FOLLOW_UP_ROUTES, FOLLOW_UP_CONTROLS_ROUTES, ASSISTANCE_ROUTES].flatMap(Object.values);
    const proactivityUse = proactivityRoutes.filter((path) => isClientUse("POST", path));
    assert.deepEqual(
      proactivityUse,
      [FOLLOW_UP_ROUTES.change, FOLLOW_UP_CONTROLS_ROUTES.change, ASSISTANCE_ROUTES.change],
      "Only a Proactivity change is use by a person.",
    );
    assert.equal(classifySyncWriteScope("POST", AGENT_SESSION_SETTINGS_ROUTES.read), null);
    assert.equal(classifySyncWriteScope("POST", AGENT_THREAD_UNREAD_ROUTE), null, "The unread thread list is a write.");
    assert.equal(classifySyncWriteScope("POST", "/v1/no-such-route"), null, "An unknown POST gets a write scope.");
    const cases: [string, SyncWriteScope][] = [
      [WORKFLOWS_ROUTES.create, "workflows"],
      [CRM_ROUTES.apply, "crm"],
      [CHANNEL_ROUTES.command, "channels"],
      [CHANNEL_ROUTES.delete, "channels"],
      [TEAM_API_ROUTES.agent.reactions("agent-1"), "messages"],
      [TEAM_API_ROUTES.agent.conversation("agent-1"), "messages"],
      [TEAM_API_ROUTES.agent.queue("agent-1"), "messages"],
      [CONTEXT_RESET_ROUTES.clear, "messages"],
      [CONTEXT_COMPACT_ROUTES.compact, "messages"],
      [CONTEXT_COMPACT_ROUTES.compactTask, "messages"],
      [AGENT_THREAD_READS_ROUTES.mark, "messages"],
      [TEAM_API_ROUTES.agent.routines("agent-1"), "workspace"],
      [TEAM_API_ROUTES.agents.all, "workspace"],
      [AGENT_SESSION_SETTINGS_ROUTES.set, "workspace"],
      [AGENT_HIDDEN_ROUTES.set, "workspace"],
      [SIDEBAR_PINS_ROUTES.set, "workspace"],
      [SIDEBAR_FOLDERS_ROUTES.actions, "workspace"],
      [AGENT_NOTIFICATION_LEVELS_ROUTES.set, "workspace"],
    ];
    for (const [path, scope] of cases) assert.deepEqual([path, classifySyncWriteScope("POST", path)], [path, scope]);
    assert.equal(classifySyncWriteScope("POST", `${CHANNEL_ROUTES.read}?limit=10`), null);
    assert.equal(classifySyncWriteScope("POST", `${CONTEXT_RESET_ROUTES.clear}?agent=1`), "messages");
    assert.equal(classifySyncWriteScope("DELETE", `${TEAM_API_ROUTES.agent.queue("agent-1")}?item=1#top`), "messages");
    return { readPosts: READ_POSTS.size, writes: cases.length };
  });

  await step("Repeated reconnects release the listeners that wait for the first sync", async () => {
    const client = createSyncClient({ send: async () => undefined });
    const sync = new RemoteServerSync({
      supports: () => true,
      send: async () => undefined,
      onChanged: () => undefined,
      focused: () => true,
    });
    let reads = 0;
    let collection = "";
    sync.agents.open(
      "fixture",
      {
        ...client,
        collection(spec, param, options) {
          const handle = client.collection(spec, param, options);
          collection = handle.name;
          return {
            ...handle,
            status() {
              reads += 1;
              return handle.status();
            },
          };
        },
      },
      () => undefined,
    );
    const commit = () => client.receive({ type: "sync-changes", collection, upserts: [], deletes: [], synced: true });
    client.resubscribe();
    commit();
    reads = 0;
    commit();
    const baseline = reads;
    assert(baseline > 0);
    const reconnects = 100;
    for (let index = 0; index < reconnects; index += 1) {
      client.pause();
      client.resubscribe();
      const settled = Effect.runPromise(sync.agents.settled("fixture").pipe(Effect.timeout(5_000)));
      commit();
      assert.equal(await settled, true);
    }
    assert.equal(await Effect.runPromise(sync.agents.settled("fixture")), true);
    reads = 0;
    commit();
    assert.equal(reads, baseline);
    client.dispose();
    return { reconnects, baseline, reads };
  });

  await step(
    "A sync barrier that times out or cannot be sent gives false, and the read stays pending and uses HTTP",
    async () => {
      const silent = createSyncClient({ send: async () => undefined, barrierTimeoutMs: 50 });
      assert.equal(await silent.barrier(), false, "A barrier with no reply did not give false.");
      const broken = createSyncClient({
        send: () => Promise.reject(new Error("closed")),
        barrierTimeoutMs: 5_000,
      });
      assert.equal(await broken.barrier(), false, "A barrier that could not be sent did not give false.");
      const sent: string[] = [];
      const answering = createSyncClient({
        send: async (message) => {
          if (message.type === "sync-barrier") sent.push(message.id);
        },
        barrierTimeoutMs: 5_000,
      });
      const answered = answering.barrier();
      assert.equal(sent.length, 1);
      answering.receive({ type: "sync-barrier", id: sent[0] ?? "" });
      assert.equal(await answered, true, "An answered barrier did not give true.");
      silent.dispose();
      assert.equal(await silent.barrier(), false, "A barrier after dispose did not give false.");
      const disposing = createSyncClient({ send: async () => undefined, barrierTimeoutMs: 5_000 });
      const running = disposing.barrier();
      disposing.dispose();
      assert.equal(await running, false, "A barrier that dispose stopped did not give false.");

      const tracker = new WriteBarrierTracker();
      let httpReads = 0;
      const read = (client: typeof silent) =>
        runCauseEffect(
          Effect.promise(() => tracker.settle("crm", "crm", () => client.barrier())).pipe(
            Effect.flatMap((settled) =>
              syncedOrRequest(settled ? "synced" : null, () =>
                Effect.sync(() => {
                  httpReads += 1;
                  return "http";
                }),
              ),
            ),
          ),
        );
      tracker.noteWrite("POST", CRM_ROUTES.apply);
      const timedOut = createSyncClient({ send: async () => undefined, barrierTimeoutMs: 50 });
      assert.equal(await read(timedOut), "http", "A read after a timed-out barrier did not use HTTP.");
      assert.equal(tracker.pending("crm", "crm"), true, "A timed-out barrier marked the reader settled.");
      assert.equal(await read(broken), "http", "A read after a failed barrier send did not use HTTP.");
      assert.equal(tracker.pending("crm", "crm"), true, "A failed barrier send marked the reader settled.");
      assert.equal(
        await tracker.settle("crm", "crm", () => {
          throw new Error("closed");
        }),
        false,
      );
      assert.equal(tracker.pending("crm", "crm"), true, "A throwing barrier marked the reader settled.");
      const replying = createSyncClient({
        send: async (message) => {
          if (message.type === "sync-barrier")
            queueMicrotask(() => replying.receive({ type: "sync-barrier", id: message.id }));
        },
        barrierTimeoutMs: 5_000,
      });
      assert.equal(await read(replying), "synced", "A read after an answered barrier did not use the synced copy.");
      assert.equal(tracker.pending("crm", "crm"), false, "An answered barrier did not mark the reader settled.");
      assert.equal(httpReads, 2);

      let barriers = 0;
      const counted = async () => {
        barriers += 1;
        return true;
      };
      tracker.noteWrite("POST", TEAM_API_ROUTES.agent.reactions("agent-1"));
      assert.equal(await tracker.settle("messages", "conversation", counted), true);
      assert.equal(await tracker.settle("messages", "conversation", counted), true);
      assert.equal(barriers, 1, "A settled reader made a second barrier.");
      assert.equal(await tracker.settle("messages", "queue", counted), true);
      assert.equal(barriers, 2, "A second reader did not make its own barrier.");
      tracker.noteWrite("POST", CHANNEL_ROUTES.read);
      assert.equal(tracker.writes("channels"), 0, "A read POST counted as a write.");

      let release = (_answered: boolean) => {};
      const gate = new Promise<boolean>((done) => {
        release = done;
      });
      let shared = 0;
      const gated = () => {
        shared += 1;
        return gate;
      };
      tracker.noteWrite("POST", WORKFLOWS_ROUTES.create);
      const first = tracker.settle("workflows", "workflows", gated);
      const second = tracker.settle("workflows", "workflows", gated);
      release(true);
      assert.deepEqual(await Promise.all([first, second]), [true, true]);
      assert.equal(shared, 1, "Two concurrent reads of one reader made two barriers.");

      let releaseLate = (_answered: boolean) => {};
      const late = new Promise<boolean>((done) => {
        releaseLate = done;
      });
      tracker.noteWrite("POST", WORKFLOWS_ROUTES.create);
      const cleared = tracker.settle("workflows", "workflows", () => late);
      tracker.clear();
      releaseLate(true);
      assert.equal(await cleared, false, "A barrier from before clear marked the reader settled.");
      tracker.noteWrite("POST", WORKFLOWS_ROUTES.create);
      assert.equal(tracker.pending("workflows", "workflows"), true);
      return { httpReads, barriers, shared };
    },
  );

  const setup = await step(
    "Start a host with one channel, pins and workflows, and join it through a proxy",
    async () => {
      await runCauseEffect(sidebar.initialize());
      await runCauseEffect(pins.load());
      await runCauseEffect(agentStore.initialize());
      await runCauseEffect(mailbox.initialize());
      await runCauseEffect(team.initialize());
      const agent = await runCauseEffect(
        agentStore.createAgent({
          name: "OpenBot",
          setupGuide: true,
          description: "Synthetic agent for the remote sync check",
          avatarSeed: "remote-sync",
          avatarHue: null,
        }),
      );
      const service = new AgentService({
        store: agentStore,
        mailbox,
        browser: idleAgentBrowser,
        sidebarLayout: sidebar,
      });
      agents = service;
      const workflowHandle = await Effect.runPromise(
        createWorkflows({
          store: new WorkflowStore({ database, nextDueAt: workflowScheduleDueAt(() => "UTC") }),
          runs: new WorkflowRunStore({ database }),
          github: new WorkflowGitHubStore({ database }),
          githubApp: () => null,
          delivery: () => null,
          turnAnswer: () => null,
          sendHandoff: () => Effect.fail({ cause: new Error("No agent step runs in this check.") }),
          stopDelivery: () => Effect.void,
          generateText: () => Effect.fail({ message: "No model step runs in this check." }),
          generateMedia: () => Effect.fail({ message: "No media step runs in this check." }),
          filePath: () => Effect.succeed(null),
          notify: () => {},
          connectionOn: () => false,
          post: () => Effect.die(new Error("No post runs in this check.")),
          changed: (workflowId) => service.notifyWorkflowsChanged(workflowId),
          rearm: () => {},
          timezone: () => "UTC",
        }),
      );
      workflows = workflowHandle;
      await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
      const ownerId = team.getOwnerMemberId();
      assert.ok(ownerId, "The host has no owner.");
      const actor = { id: ownerId, name: "Owner" };
      const createChannel = async (name: string) =>
        (
          await runCauseEffect(
            service.channels.command(
              {
                type: "save",
                operationId: randomUUID(),
                channelId: randomUUID(),
                draft: { name, title: "", instructions: "", members: [{ agentId: agent.id }], leadAgentId: agent.id },
              },
              actor,
            ),
          )
        ).id;
      const first = await createChannel("First room");
      const picture = { mimeType: "image/png" as const, bytes: PNG_PICTURE };
      await runCauseEffect(service.setAvatar(agent.id, picture));
      await runCauseEffect(service.channels.setImage(first, picture));
      server = new TeamApiServer({
        store: team,
        agents: service,
        mailbox,
        browser: idleTeamBrowser,
        sidebarLayout: sidebar,
        appVersion: APP_VERSION,
        channels: service.channels,
        sidebarPins: {
          snapshot: (memberId, hidden) => pins.snapshot(memberId, hidden),
          set: (memberId, items, hidden) => pins.set(memberId, items, hidden),
          seed: (memberId, items, hidden) => pins.seed(memberId, items, hidden),
          subscribe: (listener) => pins.subscribe(listener),
        },
        workflows: {
          ...workflowHandle,
          rotateWorkflowSecret: () => Effect.die(new Error("No webhook secret rotates in this check.")),
        },
      });
      hostPort = await Effect.runPromise(server.start());
      const proxyPort = await listenOnLoopback(proxy);
      const token = await wire("/v1/auth/login", { method: "POST", body: OWNER }, decodeSessionToken);
      const manager = await joinedManager("remote-servers.json", proxyPort, token);
      const received = recordSync(manager);
      const forwarders = createRendererForwarders({
        getMainWindow: () => mainWindow,
        getSecondaryWindows: () => [],
        chatWindowTarget: () => null,
        getAgentService: () => null,
        getHostService: () => null,
        getHostAnalytics: () => null,
        getRemoteServerManager: () => manager,
        showMainWindow: () => undefined,
        getTranslate: () => translateFor("en"),
        getFormat: () => createFormat("en"),
        desktopNotificationsEnabled: () => false,
        notificationPreviewEnabled: () => false,
        agentPicture: () => null,
        ownAgentNotificationLevels: () => new Map(),
        ownNotificationRules: () => null,
      });
      manager.on("syncChanged", forwarders.forwardSyncChanged);
      const serverId = team.getIdentity()?.serverId;
      assert.ok(serverId);
      return { manager, received, serverId, token, proxyPort, first, createChannel, agentId: agent.id };
    },
    ({ serverId, proxyPort, first, agentId }) => ({ serverId, proxyPort, hostPort, firstChannel: first, agentId }),
  );
  const { manager, received, serverId, token, proxyPort, first, createChannel, agentId } = setup;
  const proxyKey = String(proxyPort);
  const proxyListCalls = () => httpCallCount(proxyKey, "GET", CHANNEL_ROUTES.list);
  const noBody = () => null;
  const agentList: DesktopRead<ClientAgentSummary[]> = {
    name: AGENTS_SYNC_COLLECTION.name,
    method: "GET",
    path: TEAM_API_ROUTES.agents.all,
    synced: (target, id) => target.sync.agents.values(id),
    http: (target, id) => target.request(id, TEAM_API_ROUTES.agents.all, decodeAgentSummaries),
  };
  const pinList: DesktopRead<SidebarPinsSnapshot> = {
    name: SIDEBAR_PINS_SYNC_COLLECTION.name,
    method: "POST",
    path: SIDEBAR_PINS_ROUTES.read,
    synced: (target, id) => target.sync.sidebarPins.value(id),
    http: (target, id) =>
      target.request(id, SIDEBAR_PINS_ROUTES.read, decodeSidebarPinsFromHost, { method: "POST", body: {} }),
  };
  const routineList: DesktopRead<Routine[]> = {
    name: syncName(ROUTINES_SYNC_COLLECTION.name, agentId),
    method: "GET",
    path: TEAM_API_ROUTES.agent.routines(agentId),
    synced: (target, id) => target.sync.routines.values(id, agentId),
    http: (target, id) => target.request(id, TEAM_API_ROUTES.agent.routines(agentId), decodeRoutines),
  };
  const workflowList: DesktopRead<WorkflowSummary[]> = {
    name: WORKFLOWS_SYNC_COLLECTION.name,
    method: "POST",
    path: WORKFLOWS_ROUTES.list,
    synced: (target, id) => target.sync.workflows.values(id),
    http: (target, id) =>
      target.request(id, WORKFLOWS_ROUTES.list, decodeRemoteWorkflowList, { method: "POST", body: {} }),
  };
  const queueRead: DesktopRead<QueueSnapshot> = {
    name: syncName(QUEUE_SYNC_COLLECTION.name, agentId),
    method: "GET",
    path: TEAM_API_ROUTES.agent.queue(agentId),
    synced: (target, id) => target.sync.queues.value(id, agentId),
    http: (target, id) => target.request(id, TEAM_API_ROUTES.agent.queue(agentId), decodeQueueSnapshot),
  };

  await step("After the first sync, reads use the synced copy and make no HTTP list call", async () => {
    const synced = await until(manager, () => manager.sync.channels.values(serverId));
    assert.deepEqual(ids(synced), [first], "The first sync does not hold the host channel.");
    const before = proxyListCalls();
    const reads = await Promise.all([1, 2, 3].map(() => readChannels(manager, serverId)));
    assert.equal(proxyListCalls(), before, "A read after the first sync made an HTTP list call.");
    const host = addRemotePreviewUrls(
      await wire(CHANNEL_ROUTES.list, { method: "GET", token }, decodeChannelSummaries),
      serverId,
    );
    for (const read of reads) assert.deepEqual(byId(read), byId(host), "The synced copy differs from the HTTP list.");
    const events = syncChangedSends(serverId);
    assert.ok(events > 0, "Main did not send agent:sync-changed to the window.");
    return {
      channels: synced.length,
      httpListCallsBefore: before,
      httpListCallsAfter: proxyListCalls(),
      sameAsHttp: true,
      syncChangedEvents: events,
    };
  });

  await step("The desktop client keeps the delete protection of the setup agent", async () => {
    const synced = await until(manager, () => manager.sync.agents.values(serverId));
    const http = await runCauseEffect(manager.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummaries));
    for (const list of [synced, http]) assert.equal(list.find((agent) => agent.id === agentId)?.setupGuide, true);
    return { synced: synced.length, http: http.length };
  });

  await step("Synced agents and channels point their pictures at the joined server", async () => {
    const synced = await until(manager, () => manager.sync.agents.values(serverId));
    const channels = await until(manager, () => manager.sync.channels.values(serverId));
    const avatarUrl = synced.find((agent) => agent.id === agentId)?.avatarUrl ?? "";
    const imageUrl = channels.find((channel) => channel.id === first)?.imageUrl ?? "";
    assert.deepEqual(parseRemoteAvatarUrl(avatarUrl)?.serverId, serverId, `The synced agent photo is ${avatarUrl}.`);
    assert.deepEqual(parseRemoteAvatarUrl(imageUrl)?.serverId, serverId, `The synced channel picture is ${imageUrl}.`);
    const http = await runCauseEffect(manager.request(serverId, TEAM_API_ROUTES.agents.all, decodeAgentSummaries));
    assert.equal(
      avatarUrl,
      http.find((agent) => agent.id === agentId)?.avatarUrl,
      "The synced photo differs from HTTP.",
    );
    return { avatarUrl: avatarUrl.split("?")[0], imageUrl: imageUrl.split("?")[0] };
  });

  await step("A channel change on the host reaches the client", async () => {
    const before = proxyListCalls();
    const eventsBefore = syncChangedSends(serverId);
    const second = await createChannel("Second room");
    const synced = await until(manager, () => {
      const values = manager.sync.channels.values(serverId);
      return values?.some((channel) => channel.id === second) ? values : null;
    });
    assert.deepEqual(ids(synced), [first, second].sort());
    assert.equal(proxyListCalls(), before, "The change made an HTTP list call in main.");
    assert.ok(syncChangedSends(serverId) > eventsBefore, "Main did not send agent:sync-changed for the change.");
    return { channels: synced.length, httpListCalls: proxyListCalls() - before };
  });

  await step("Offline, then online: the client resubscribes and gets only the diff", async () => {
    blockProxy();
    await until(manager, () => (manager.sync.channels.values(serverId) === null ? true : null));
    const third = await createChannel("Third room");
    const before = proxyListCalls();
    received.length = 0;
    proxyBlocked = false;
    await runCauseEffect(manager.wake());
    const synced = await until(manager, () => {
      const values = manager.sync.channels.values(serverId);
      return values?.some((channel) => channel.id === third) ? values : null;
    });
    assert.equal(synced.length, 3);
    const diff = channelUpserts(received);
    assert.deepEqual(diff.keys, [third], "The resubscribe did not send only the new channel.");
    assert.deepEqual(diff.deletes, []);
    assert.equal(proxyListCalls(), before, "The reconnect made an HTTP list call in main.");
    return { channels: synced.length, upserts: diff.keys.length, deletes: diff.deletes.length };
  });

  await step(
    "agents.v1: the synced list equals the desktop HTTP list, and a rename arrives with no HTTP list call",
    () =>
      hostChangeArrives(
        manager,
        serverId,
        proxyKey,
        agentList,
        () =>
          wire(TEAM_API_ROUTES.agent.one(agentId), { method: "PATCH", body: { name: "Sync renamed" }, token }, noBody),
        (list) => list.some((agent) => agent.id === agentId && agent.name === "Sync renamed"),
      ),
  );

  await step(
    "sidebar-pins.v1: the synced pins equal the desktop HTTP pins, and a new pin arrives with no HTTP read",
    () =>
      hostChangeArrives(
        manager,
        serverId,
        proxyKey,
        pinList,
        () =>
          wire(
            SIDEBAR_PINS_ROUTES.set,
            { method: "POST", body: { items: [{ kind: "agent", id: agentId }] }, token },
            noBody,
          ),
        (snapshot) => snapshot.items.some((item) => item.id === agentId),
      ),
  );

  await step(
    "routines.v1 (scoped): the first read opens the scope over HTTP, then a new routine arrives with no HTTP list call",
    async () => {
      const before = httpCallCount(proxyKey, routineList.method, routineList.path);
      const first = await readThroughSync(routineList, manager, serverId);
      assert.equal(
        httpCallCount(proxyKey, routineList.method, routineList.path) - before,
        1,
        "The first routines read did not use HTTP.",
      );
      const result = await hostChangeArrives(
        manager,
        serverId,
        proxyKey,
        routineList,
        () =>
          wire(
            TEAM_API_ROUTES.agent.routines(agentId),
            {
              method: "POST",
              body: {
                name: "Sync check",
                instruction: "Say hello.",
                active: true,
                timezone: "UTC",
                schedule: { kind: "daily", time: "09:00" },
              },
              token,
            },
            noBody,
          ),
        (list) => list.some((routine) => routine.name === "Sync check"),
      );
      return { ...result, firstReadRoutines: first.length, firstReadHttpCalls: 1 };
    },
  );

  await step(
    "workflows.v1: the synced list equals the desktop HTTP list, and a new workflow arrives with no HTTP list call",
    () =>
      hostChangeArrives(
        manager,
        serverId,
        proxyKey,
        workflowList,
        () => wire(WORKFLOWS_ROUTES.create, { method: "POST", body: { title: "Sync check" }, token }, noBody),
        (list) => list.some((workflow) => workflow.title === "Sync check"),
      ),
  );

  await step(
    "queue.v1 (scoped): the synced snapshot equals the desktop HTTP snapshot, and a cancel arrives as queue-changed with no HTTP queue read",
    async () => {
      const hostAgents = agents;
      assert.ok(hostAgents, "The host has no agent service.");
      const receipt = await runCauseEffect(
        mailbox.enqueue({ sender: { kind: "user" }, recipientAgentIds: [agentId], text: "Queued for the sync check." }),
      );
      const delivery = receipt.deliveries.find((candidate) => candidate.recipientAgentId === agentId);
      assert.ok(delivery, "The host did not queue the message.");
      const before = httpCallCount(proxyKey, queueRead.method, queueRead.path);
      const first = await readThroughSync(queueRead, manager, serverId);
      assert.equal(
        httpCallCount(proxyKey, queueRead.method, queueRead.path) - before,
        1,
        "The first queue read did not use HTTP.",
      );
      assert.ok(first.deliveries.some((candidate) => candidate.id === delivery.id));
      const queueEvents: QueueSnapshot[] = [];
      const recordQueue = (eventServerId: string, event: AgentEvent) => {
        if (eventServerId === serverId && event.type === "queue-changed") queueEvents.push(event.snapshot);
      };
      const cancelled = (snapshot: QueueSnapshot) =>
        snapshot.deliveries.some((candidate) => candidate.id === delivery.id && candidate.status === "cancelled");
      manager.on("agent", recordQueue);
      const result = await hostChangeArrives(
        manager,
        serverId,
        proxyKey,
        queueRead,
        () => runCauseEffect(hostAgents.cancelQueuedMessage(agentId, delivery.id)),
        cancelled,
      );
      await until(manager, () => (queueEvents.some(cancelled) ? true : null));
      manager.off("agent", recordQueue);
      return { ...result, firstReadHttpCalls: 1, queueChangedEvents: queueEvents.length };
    },
  );

  const hostService = agents;
  assert.ok(hostService, "The host has no agent service.");

  await step(
    "routine-thread-turn-v1: the turn of a routine thread reaches the joined desktop as thread-turn-completed, and the turn of another side thread does not",
    async () => {
      const threadTurns: AgentEvent[] = [];
      const recordThreadTurn = (eventServerId: string, event: AgentEvent) => {
        if (eventServerId === serverId && event.type === "thread-turn-completed") threadTurns.push(event);
      };
      const threadTurn = (taskId: string, routine: boolean, turnId: string, status: string): AgentEvent => ({
        type: "thread-turn-completed",
        taskId,
        routine,
        turn: { type: "turn-completed", agentId, threadId: `${taskId}-thread`, turnId, status, origin: "routine" },
      });
      const completed = threadTurn("routine-task", true, "routine-turn-1", "completed");
      const failed = threadTurn("routine-task", true, "routine-turn-2", "failed");
      manager.on("agent", recordThreadTurn);
      hostService.emit("event", threadTurn("side-task", false, "side-turn-1", "completed"));
      hostService.emit("event", completed);
      hostService.emit("event", failed);
      await until(manager, () => (threadTurns.length >= 2 ? true : null));
      manager.off("agent", recordThreadTurn);
      assert.deepStrictEqual(
        threadTurns,
        [completed, failed],
        "The joined desktop did not get exactly the two routine thread turns.",
      );
      return { threadTurns };
    },
  );
  const baseTime = Date.now();
  const conversationMessage = conversationMessages(baseTime);
  const writeAgentMessages = (changedMessages: ConversationMessage[]) => {
    const threadId = agentStore.ensureThreadIdNow(agentId);
    database.persistConversationChanges({
      agentId,
      threadId,
      activeTurnId: null,
      changedMessages,
      eventType: "conversation.remote-sync-e2e",
    });
    hostService.emit("event", {
      type: "conversation-invalidated",
      agentId,
      revision: database.readConversationRevision(agentId, threadId),
    });
  };
  const captureChannelMessage = (
    channelId: string,
    id: string,
    text: string,
    attachments?: ConversationMessage["attachments"],
  ) => {
    const store = hostService.channels.store;
    store.captureMessage(store.get(channelId), {
      id,
      channelId,
      sequence: 0,
      author: { kind: "member", id: "remote-sync-writer", name: "Writer" },
      taskId: null,
      superseded: false,
      message: { ...conversationMessage(id, "user", text), ...(attachments ? { attachments } : {}) },
    });
    hostService.emit("event", { type: "channels-changed", channelId, revision: store.get(channelId).revision });
  };
  const conversationRead: DesktopRead<ConversationPage> = {
    name: syncName(AGENT_MESSAGES_SYNC_LOG.name, agentId),
    method: "GET",
    path: TEAM_API_ROUTES.agent.conversationPage(agentId),
    synced: (target, id) => target.sync.latestConversationPage(id, agentId),
    http: (target, id) =>
      target.readAgentConversationPage(agentId, { type: "latest" }, REMOTE_SYNC_CONVERSATION_ROWS, id),
  };
  const conversationMeta = syncName(CONVERSATION_PAGE_META_SYNC_COLLECTION.name, agentId);
  const channelRead = channelPageRead(first);
  const channelMeta = syncName(CHANNEL_PAGE_META_SYNC_COLLECTION.name, first);

  await step(
    "agent-messages.v1: the latest conversation page equals the desktop HTTP page; a new message, an edit, a reaction and a delete arrive with no HTTP page call",
    async () => {
      const question = {
        ...conversationMessage("sync-u1", "user", "Sync question."),
        attachments: [{ ...PICTURE_ATTACHMENT }],
      };
      const answer = conversationMessage("sync-a1", "assistant", "Sync answer.");
      writeAgentMessages([question, answer]);
      const pageEvents: ConversationPage[] = [];
      const recordPage = (eventServerId: string, event: AgentEvent) => {
        if (eventServerId === serverId && event.type === "conversation-page" && event.page.agentId === agentId)
          pageEvents.push(event.page);
      };
      manager.on("agent", recordPage);
      const opened = await firstPageRead(manager, serverId, proxyKey, conversationRead);
      const second = conversationMessage("sync-a2", "assistant", "Second answer.");
      const changes = [
        await pageChangeArrives(
          manager,
          serverId,
          proxyKey,
          conversationRead,
          conversationMeta,
          "new message",
          async () => writeAgentMessages([second]),
        ),
        await pageChangeArrives(manager, serverId, proxyKey, conversationRead, conversationMeta, "edit", async () =>
          writeAgentMessages([{ ...second, text: "Second answer, edited." }]),
        ),
        await pageChangeArrives(manager, serverId, proxyKey, conversationRead, conversationMeta, "reaction", () =>
          runCauseEffect(
            manager.request(serverId, TEAM_API_ROUTES.agent.reactions(agentId), noBody, {
              method: "POST",
              body: { agentId, messageId: question.id, emoji: "👍" },
            }),
          ),
        ),
        await pageChangeArrives(manager, serverId, proxyKey, conversationRead, conversationMeta, "delete", () =>
          runCauseEffect(
            manager.request(serverId, MESSAGE_DELETE_ROUTES.agent, noBody, {
              method: "POST",
              body: { agentId, messageId: second.id },
            }),
          ),
        ),
      ];
      manager.off("agent", recordPage);
      assert.ok(pageEvents.length > 0, "Main did not send conversation-page for the synced changes.");
      const final = conversationRead.synced(manager, serverId);
      assert.ok(final, "The conversation page is not synced.");
      assert.ok(!final.messages.some((message) => message.id === second.id), "The deleted message is still shown.");
      const previewUrl = final.messages.find((message) => message.id === question.id)?.attachments?.[0]?.previewUrl;
      assert.ok(
        previewUrl?.startsWith(`openbot-remote-attachment://${serverId}/`),
        `The synced attachment preview is ${previewUrl}.`,
      );
      return {
        firstReadHttpCalls: opened.firstReadHttpCalls,
        sameAsHttp: opened.sameAsHttp,
        messages: final.messages.length,
        changes,
        conversationPageEvents: pageEvents.length,
      };
    },
  );

  await step(
    "channel-messages.v1: the latest channel page equals the desktop HTTP page; a new message and a delete arrive with no HTTP page call",
    async () => {
      captureChannelMessage(first, "sync-channel-1", "First channel message.");
      const opened = await firstPageRead(manager, serverId, proxyKey, channelRead);
      const changes = [
        await pageChangeArrives(manager, serverId, proxyKey, channelRead, channelMeta, "new message", async () =>
          captureChannelMessage(first, "sync-channel-2", "Second channel message."),
        ),
        await pageChangeArrives(manager, serverId, proxyKey, channelRead, channelMeta, "delete", () =>
          runCauseEffect(
            manager.request(serverId, MESSAGE_DELETE_ROUTES.channel, noBody, {
              method: "POST",
              body: { channelId: first, messageId: "sync-channel-2" },
            }),
          ),
        ),
      ];
      const final = channelRead.synced(manager, serverId);
      assert.ok(final, "The channel page is not synced.");
      return {
        firstReadHttpCalls: opened.firstReadHttpCalls,
        sameAsHttp: opened.sameAsHttp,
        messages: final.messages.length,
        changes,
      };
    },
  );

  await step("channel-messages.v1: the first read and a cached read both include a new post", async () => {
    const pages = () => channelRead.synced(manager, serverId);
    const calls = () => httpCallCount(proxyKey, channelRead.method, channelRead.path);
    const previous = pages();
    assert(previous);
    const initialCalls = calls();
    const hold = holdSync(manager);
    const unique = randomUUID();
    const text = `Read this post after the sync barrier ${unique}`;
    const command = {
      operationId: unique,
      channelId: first,
      type: "send",
      text,
      attachmentDraftIds: [],
      replyToMessageId: null,
      recipientAgentId: null,
    };
    const accepted = await runCauseEffect(
      manager.request(serverId, CHANNEL_ROUTES.command, decodeChannel, {
        method: "POST",
        body: command,
      }),
    );
    const beforeRevision = previous.channel.revision;
    const cursorBeforeSend = previous.throughSequence;
    assert.equal(manager.sync.channelPages.latest(serverId, first)?.channel.revision, beforeRevision);
    const firstRead = await readAfterHeldWrite(
      manager,
      serverId,
      channelRead,
      hold,
      ["channels", "messages"],
      "channel-page",
    );
    function verify(page: ChannelPage, expectedCalls: number) {
      assert.equal(calls(), expectedCalls);
      assert(page.channel.revision >= accepted.revision);
      const posts = page.messages.filter(({ message }) => message.text === text);
      assert.equal(posts.length, 1);
      assert((posts[0]?.sequence ?? -1) > cursorBeforeSend);
    }
    verify(firstRead, initialCalls);
    const updated = await until(manager, () => {
      const current = pages();
      return current && current.channel.revision >= accepted.revision ? current : null;
    });
    const atRest = calls();
    verify(await readThroughSync(channelRead, manager, serverId), atRest);
    return {
      beforeRevision,
      afterRevision: firstRead.channel.revision,
      sentRevision: accepted.revision,
      syncedRevision: updated.channel.revision,
    };
  });

  await step(
    "a synced message with 50 pictures keeps all files, sizes and placeholders on the desktop, the web client and the phone",
    async () => {
      const attachments = Array.from({ length: 50 }, (_, index) => ({
        ...PICTURE_ATTACHMENT,
        id: `sync-file-${index}`,
        name: `picture-${index}.png`,
        width: 100 + index,
        height: 50,
        thumbhash: "1QcSHQRnh493V4dIh4eXh1h4kJUI",
      }));
      const factsOf = (message: Pick<ConversationMessage, "attachments"> | undefined) =>
        message?.attachments?.map(({ name, width, height, thumbhash }) => ({ name, width, height, thumbhash }));
      const facts = factsOf({ attachments });
      const receivedBefore = received.length;
      writeAgentMessages([{ ...conversationMessage("sync-fifty", "user", "Read these files."), attachments }]);
      captureChannelMessage(first, "sync-channel-fifty", "Read these files.", attachments);
      const agentPage = await until(manager, () => {
        const page = conversationRead.synced(manager, serverId);
        return page?.messages.some(({ id }) => id === "sync-fifty") ? page : null;
      });
      const channelPage = await until(manager, () => {
        const page = channelRead.synced(manager, serverId);
        return page?.messages.some(({ message }) => message.id === "sync-channel-fifty") ? page : null;
      });
      assert.deepEqual(factsOf(agentPage.messages.find(({ id }) => id === "sync-fifty")), facts);
      assert.deepEqual(
        factsOf(channelPage.messages.find(({ message }) => message.id === "sync-channel-fifty")?.message),
        facts,
      );
      const rows = received
        .slice(receivedBefore)
        .flatMap((message) => (message.type === "sync-log-changes" ? message.rows : []));
      const agentRow = rows.find(({ key }) => key === "sync-fifty");
      const channelRow = rows.find(({ key }) => key === "sync-channel-fifty");
      assert.ok(agentRow && channelRow, "The sync rows did not arrive.");
      assert.deepEqual(factsOf(AGENT_MESSAGES_SYNC_LOG.decode(agentRow.value)), facts);
      assert.deepEqual(factsOf(CHANNEL_MESSAGES_SYNC_LOG.decode(channelRow.value).message), facts);
      return { files: attachments.length };
    },
  );

  await step(
    "agent-messages.v1: a read right after a reaction waits for the sync barrier and returns the reaction with no HTTP page call",
    async () => {
      const before = await syncedEqualsHttp(manager, serverId, conversationRead);
      const httpBefore = httpCallCount(proxyKey, conversationRead.method, conversationRead.path);
      const hold = holdSync(manager);
      const emoji = "🎉";
      await runCauseEffect(
        manager.request(serverId, TEAM_API_ROUTES.agent.reactions(agentId), noBody, {
          method: "POST",
          body: { agentId, messageId: "sync-u1", emoji },
        }),
      );
      assert.deepStrictEqual(
        conversationRead.synced(manager, serverId),
        before,
        "The synced conversation page changed while sync messages were held.",
      );
      const after = await readAfterHeldWrite(
        manager,
        serverId,
        conversationRead,
        hold,
        "messages",
        "conversation-page",
      );
      const httpPageCalls = httpCallCount(proxyKey, conversationRead.method, conversationRead.path) - httpBefore;
      assert.equal(httpPageCalls, 0, "The post-reaction conversation read used HTTP instead of the sync barrier.");
      const reactions = after.messages.find((message) => message.id === "sync-u1")?.reactions ?? [];
      assert.ok(
        reactions.some((reaction) => reaction.emoji === emoji),
        "The post-reaction conversation read missed the reaction.",
      );
      return { httpPageCalls, reactions: reactions.length };
    },
  );

  await step(
    "agent-messages.v1: while the message log is ahead of the page meta, the client keeps the last synced page",
    async () => {
      const before = await syncedEqualsHttp(manager, serverId, conversationRead);
      const hold = holdSync(manager);
      const skewed = conversationMessage("sync-skew", "assistant", "Log before meta.");
      const isLogChange = (message: SyncServerMessage) =>
        message.type === "sync-log-changes" && message.log === conversationRead.name;
      writeAgentMessages([skewed]);
      await until(manager, () => (hold.held().some(isLogChange) ? true : null));
      const delivered = hold.deliver(isLogChange);
      const during = conversationRead.synced(manager, serverId);
      hold.release();
      assert.deepStrictEqual(during, before, "The client dropped the synced page while the log was ahead of the meta.");
      const after = await until(manager, () => {
        const page = conversationRead.synced(manager, serverId);
        return page?.messages.some((message) => message.id === skewed.id) ? page : null;
      });
      await syncedEqualsHttp(manager, serverId, conversationRead);
      return {
        logChangesFirst: delivered,
        keptMessages: during?.messages.length,
        afterMessages: after.messages.length,
      };
    },
  );

  await step("Message logs: offline, then online, the client gets only the diff", async () => {
    blockProxy();
    await until(manager, () =>
      conversationRead.synced(manager, serverId) === null && channelRead.synced(manager, serverId) === null
        ? true
        : null,
    );
    const offlineAnswer = conversationMessage("sync-offline", "assistant", "Written while offline.");
    writeAgentMessages([offlineAnswer]);
    captureChannelMessage(first, "sync-channel-offline", "Channel message written while offline.");
    const conversationCalls = httpCallCount(proxyKey, conversationRead.method, conversationRead.path);
    const channelCalls = httpCallCount(proxyKey, channelRead.method, channelRead.path);
    received.length = 0;
    proxyBlocked = false;
    await runCauseEffect(manager.wake());
    const conversation = await syncedEqualsHttp(manager, serverId, conversationRead);
    const channel = await syncedEqualsHttp(manager, serverId, channelRead);
    const logChanges = (log: string) =>
      received.flatMap((message) => (message.type === "sync-log-changes" && message.log === log ? [message] : []));
    const diff = (log: string) => {
      const changes = logChanges(log);
      return {
        messages: changes.length,
        resets: changes.filter((change) => change.reset).length,
        rows: [...new Set(changes.flatMap((change) => change.rows.map((row) => row.key)))],
        deletes: changes.flatMap((change) => change.deletes),
      };
    };
    const conversationDiff = diff(conversationRead.name);
    const channelDiff = diff(channelRead.name);
    assert.equal(conversationDiff.resets, 0, "The agent log was reset on reconnect.");
    assert.deepEqual(conversationDiff.rows, [offlineAnswer.id], "The agent log did not send only the new message.");
    assert.equal(channelDiff.resets, 0, "The channel log was reset on reconnect.");
    assert.deepEqual(channelDiff.rows, ["sync-channel-offline"], "The channel log did not send only the new message.");
    const conversationHttpCalls =
      httpCallCount(proxyKey, conversationRead.method, conversationRead.path) - conversationCalls - 1;
    const channelHttpCalls = httpCallCount(proxyKey, channelRead.method, channelRead.path) - channelCalls - 1;
    assert.equal(conversationHttpCalls, 0, "The reconnect made an HTTP conversation page call in main.");
    assert.equal(channelHttpCalls, 0, "The reconnect made an HTTP channel page call in main.");
    return {
      conversation: {
        ...conversationDiff,
        messagesShown: conversation.messages.length,
        httpPageCalls: conversationHttpCalls,
      },
      channel: { ...channelDiff, messagesShown: channel.messages.length, httpPageCalls: channelHttpCalls },
    };
  });

  await step(
    "agent-messages.v1: a message that a released host stored with a long ID reaches the client with a short ID, as a new row, a reply target, an edit and a delete",
    async () => {
      const threadId = agentStore.ensureThreadIdNow(agentId);
      const longId = `encitem_${"Zm9v".repeat(34)}`;
      const released = conversationMessage("sync-released", "assistant", "Stored by a released host.");
      writeAgentMessages([released]);
      database.connection
        .prepare(
          `UPDATE projection_thread_messages SET message_id = ?, message_json = json_remove(json_set(message_json, '$.id', ?), '$.status')
           WHERE thread_id = ? AND message_id = ?`,
        )
        .run(longId, longId, threadId, released.id);
      const reply = {
        ...conversationMessage("sync-released-reply", "user", "Reply."),
        replyToMessageId: shortMessageId(longId),
      };
      writeAgentMessages([reply]);
      const shown = await syncedEqualsHttp(manager, serverId, conversationRead);
      const message = shown.messages.find((item) => item.text === released.text);
      assert.equal(message?.id, shortMessageId(longId), "The client did not get the short ID.");
      assert.equal(message.status, "completed", "The client did not get a status.");
      writeAgentMessages([{ ...message, text: "Edited." }]);
      const edited = await syncedEqualsHttp(manager, serverId, conversationRead);
      assert.deepEqual(
        edited.messages.flatMap((item) => (item.id === message.id ? [item.text] : [])),
        ["Edited."],
        "The edit did not change the stored message.",
      );
      await runCauseEffect(
        manager.request(serverId, MESSAGE_DELETE_ROUTES.agent, noBody, {
          method: "POST",
          body: { agentId, messageId: message.id },
        }),
      );
      const deleted = await syncedEqualsHttp(manager, serverId, conversationRead);
      assert.ok(!deleted.messages.some((item) => item.id === message.id), "The deleted message is still shown.");
      return { shownId: message.id, messages: deleted.messages.length };
    },
  );

  await step(
    "agent-messages.v1: when the synced page passes 100 messages, the client opens a new window that equals the desktop HTTP page and shows the newest message",
    async () => {
      const batchSize = 10;
      const shown: number[] = [];
      let reopened = false;
      let emptyReads = 0;
      let keptWhileRewindowing = 0;
      const isNewWindow = (message: SyncServerMessage) =>
        message.type === "sync-log-changes" && message.log === conversationRead.name && message.reset;
      const receive = manager.sync.receive;
      manager.sync.receive = (id, message) => {
        receive.call(manager.sync, id, message);
        if (id === serverId && conversationRead.synced(manager, serverId) === null) emptyReads += 1;
      };
      for (let batch = 0; batch < 12 && !reopened; batch += 1) {
        const written = Array.from({ length: batchSize }, (_, index) => {
          const number = batch * batchSize + index;
          return conversationMessage(
            `sync-long-${number}`,
            number % 2 === 0 ? "user" : "assistant",
            `Long chat message ${number}.`,
          );
        });
        const hold = holdSync(manager);
        let newWindowHeld = false;
        const beforeNewWindow = (message: SyncServerMessage) => {
          newWindowHeld ||= isNewWindow(message);
          return !newWindowHeld;
        };
        writeAgentMessages(written);
        const newest = written.at(-1)?.id;
        const page = await until(manager, () => {
          hold.deliver(beforeNewWindow);
          const synced = conversationRead.synced(manager, serverId);
          return synced?.messages.at(-1)?.id === newest ? synced : null;
        });
        const rewindowing = page.pageInfo.hasOlder && page.pageInfo.olderCursor === null;
        if (rewindowing) {
          await until(manager, () => {
            hold.deliver(beforeNewWindow);
            return newWindowHeld ? true : null;
          });
          const kept = conversationRead.synced(manager, serverId);
          keptWhileRewindowing = kept?.messages.length ?? 0;
          assert.equal(
            kept?.messages.at(-1)?.id,
            newest,
            "The kept page did not show the message that passed 100 messages while the client opened a new window.",
          );
        }
        hold.release();
        assert.ok(page.messages.length <= 100, `The synced page has ${page.messages.length} messages.`);
        if (!rewindowing) {
          reopened = shown.length > 0 && page.messages.length < (shown.at(-1) ?? 0);
          shown.push(page.messages.length);
          continue;
        }
        const windowed = await until(manager, () => {
          const synced = conversationRead.synced(manager, serverId);
          return synced?.pageInfo.olderCursor && synced.messages.at(-1)?.id === newest ? synced : null;
        });
        reopened = true;
        shown.push(windowed.messages.length);
      }
      manager.sync.receive = receive;
      assert.ok(reopened, "The client did not open a new window after 100 messages.");
      assert.ok(keptWhileRewindowing > 0, "The client did not keep the newest page while it opened a new window.");
      assert.equal(emptyReads, 0, "The synced conversation page was empty while the client opened a new window.");
      const final = await syncedEqualsHttp(manager, serverId, conversationRead);
      return {
        messagesWritten: shown.length * batchSize,
        messagesShownPerBatch: shown,
        keptWhileRewindowing,
        final: final.messages.length,
        emptyReads,
      };
    },
  );

  await step(
    "workflows.v1: when the sync barrier gets no reply, the desktop read uses HTTP and stays pending",
    async () => {
      await syncedEqualsHttp(manager, serverId, workflowList);
      const reader = "workflows-barrier-timeout";
      const settledOrRequest = () =>
        runCauseEffect(
          manager.sync.settledOrRequest(
            serverId,
            "workflows",
            reader,
            () => workflowList.synced(manager, serverId),
            () => workflowList.http(manager, serverId),
          ),
        );
      const httpBefore = httpCallCount(proxyKey, workflowList.method, workflowList.path);
      manager.sync.wrote(serverId, "POST", WORKFLOWS_ROUTES.create);
      const hold = holdSync(manager);
      const reading = settledOrRequest();
      await heldBarrier(manager, hold);
      const value = await reading;
      hold.release();
      const httpReads = httpCallCount(proxyKey, workflowList.method, workflowList.path) - httpBefore;
      assert.equal(httpReads, 1, "The read after a barrier with no reply did not use HTTP.");
      assert.deepStrictEqual(value, workflowList.synced(manager, serverId));
      const retryBefore = httpCallCount(proxyKey, workflowList.method, workflowList.path);
      const again = holdSync(manager);
      const retry = settledOrRequest();
      await heldBarrier(manager, again);
      again.release();
      assert.deepStrictEqual(await retry, workflowList.synced(manager, serverId));
      const retryHttpReads = httpCallCount(proxyKey, workflowList.method, workflowList.path) - retryBefore;
      assert.equal(retryHttpReads, 0, "The retry read after an answered barrier used HTTP.");
      return { httpReads, retryBarrier: true, retryHttpReads };
    },
  );

  await step(
    "agent-messages.v1: when the sync barrier gets no reply, a chat page read uses HTTP after a short wait",
    async () => {
      await syncedEqualsHttp(manager, serverId, conversationRead);
      const httpBefore = httpCallCount(proxyKey, conversationRead.method, conversationRead.path);
      const hold = holdSync(manager);
      manager.sync.wrote(serverId, "POST", TEAM_API_ROUTES.agent.reactions(agentId));
      const startedAt = performance.now();
      const page = await runCauseEffect(
        manager.sync.settledOrRequest(
          serverId,
          "messages",
          "conversation-page",
          () => conversationRead.synced(manager, serverId),
          () => conversationRead.http(manager, serverId),
        ),
      );
      const waitedMs = Math.round(performance.now() - startedAt);
      const heldBarriers = hold.held().filter((message) => message.type === "sync-barrier").length;
      hold.release();
      const httpReads = httpCallCount(proxyKey, conversationRead.method, conversationRead.path) - httpBefore;
      assert.ok(heldBarriers > 0, "The read did not ask for a sync barrier.");
      assert.equal(httpReads, 1, "The chat page read did not use HTTP.");
      assert.ok(waitedMs >= 1_000 && waitedMs < 4_000, `The chat page read waited ${waitedMs} ms.`);
      assert.ok(page.messages.length > 0);
      return { waitedMs, httpReads };
    },
  );

  await step("A small page read of an idle chat does not subscribe to its message log", async () => {
    const idleAgentId = "idle-chat";
    assert.equal(manager.sync.latestConversationPage(serverId, idleAgentId, 24), null);
    assert.equal(manager.sync.agentPages.isSynced(serverId, idleAgentId), false);
    return { limit: 24 };
  });

  await step("A busy chat that is not synced shows new pages while it changes, with paced reads", async () => {
    const busyAgentId = "busy-chat";
    const invalidations = 40;
    const spacingMs = 40;
    const readMs = 60;
    let revision = 0;
    let streaming = true;
    const starts: number[] = [];
    const shown: { revision: number; streaming: boolean }[] = [];
    const refresh = new RemoteEventRefresh({
      request: (_serverId, _path, decoder) =>
        Effect.gen(function* () {
          starts.push(performance.now());
          const body = {
            agentId: busyAgentId,
            threadId: "busy-thread",
            activeTurnId: null,
            revision,
            messages: [],
            references: {},
            pageInfo: { hasOlder: false, olderCursor: null },
          };
          yield* Effect.sleep(readMs);
          return decoder(body);
        }).pipe(Effect.mapError((cause) => new RemoteWorkflowError({ cause }))),
      hasServer: () => true,
      emit: (_serverId, event) => {
        if (event.type === "conversation-page") shown.push({ revision: event.page.revision, streaming });
      },
      onReceivedRuntimeSnapshot: () => undefined,
      onMemberExtras: () => undefined,
      hasModelSources: () => false,
      hasUsageLimits: () => false,
      hasAgentWaits: () => false,
      hasSyncedQueue: () => false,
      hasSyncedConversation: () => false,
    });
    const running: Promise<void>[] = [];
    for (let index = 0; index < invalidations; index += 1) {
      revision += 3;
      running.push(
        runCauseEffect(refresh.forward(serverId, { type: "conversation-invalidated", agentId: busyAgentId, revision })),
      );
      await new Promise((done) => setTimeout(done, spacingMs));
    }
    streaming = false;
    await Promise.all(running);
    const revisions = shown.map((page) => page.revision);
    const shownWhileBusy = shown.filter((page) => page.streaming).length;
    const gaps = starts.slice(1).map((start, index) => start - (starts[index] ?? 0));
    assert.ok(shownWhileBusy >= 3, `Only ${shownWhileBusy} pages came while the chat was busy.`);
    assert.deepEqual(
      revisions,
      [...new Set(revisions)].sort((left, right) => left - right),
      "A page came twice or in the wrong order.",
    );
    assert.equal(revisions.at(-1), revision, "The last page is not the newest page.");
    assert.ok(Math.min(...gaps) >= 240, `Two reads started ${Math.round(Math.min(...gaps))} ms apart.`);
    return { reads: starts.length, shownWhileBusy, smallestGapMs: Math.round(Math.min(...gaps)) };
  });

  await step("A license change on a joined server updates its member list at once", async () => {
    const updates: string[] = [];
    const shown: string[] = [];
    const refresh = new RemoteEventRefresh({
      request: () => Effect.fail(new RemoteWorkflowError({ cause: new Error("A license change made a request.") })),
      hasServer: () => true,
      emit: (_serverId, event) => shown.push(event.type),
      onReceivedRuntimeSnapshot: () => undefined,
      onMemberExtras: (changed) => updates.push(changed),
      hasModelSources: () => false,
      hasUsageLimits: () => false,
      hasAgentWaits: () => false,
      hasSyncedQueue: () => false,
      hasSyncedConversation: () => false,
    });
    const change = (memberIds: string[]) =>
      refresh.forwardSync(serverId, { type: "member-licensed-changed", memberIds });
    assert.equal(change(["member-a"]), true);
    assert.deepEqual(updates, [serverId], "The assigned license did not update the member list.");
    change(["member-a"]);
    assert.equal(updates.length, 1, "The same licenses updated the member list again.");
    change([]);
    assert.equal(updates.length, 2, "The removed license did not update the member list.");
    assert.deepEqual(shown, []);
    return { updates: updates.length };
  });

  const collectionMessages = (messages: readonly SyncServerMessage[], collection: string) =>
    messages.filter(
      (message) =>
        (message.type === "sync-changes" || message.type === "sync-unavailable") && message.collection === collection,
    ).length;
  const inlineMetaMessages = (messages: readonly SyncServerMessage[], log: string) =>
    messages.filter((message) => message.type === "sync-log-changes" && message.log === log && message.meta).length;

  await step(
    "sync-log-meta-v1: the desktop subscribes to the message logs only and takes the page meta from them",
    async () => {
      assert.equal(manager.supportsCapability(serverId, SYNC_LOG_META_CAPABILITY), true);
      const conversation = await syncedEqualsHttp(manager, serverId, conversationRead);
      const channel = await syncedEqualsHttp(manager, serverId, channelRead);
      const metaCollectionMessages = {
        conversation: collectionMessages(received, conversationMeta),
        channel: collectionMessages(received, channelMeta),
      };
      assert.deepEqual(
        metaCollectionMessages,
        { conversation: 0, channel: 0 },
        "The desktop subscribed to a page meta collection.",
      );
      const inlineMeta = {
        conversation: inlineMetaMessages(received, conversationRead.name),
        channel: inlineMetaMessages(received, channelRead.name),
      };
      assert.ok(inlineMeta.conversation > 0, "The agent log sent no meta.");
      assert.ok(inlineMeta.channel > 0, "The channel log sent no meta.");
      return {
        metaCollectionMessages,
        inlineMeta,
        messagesShown: { conversation: conversation.messages.length, channel: channel.messages.length },
      };
    },
  );

  await step(
    "sync-log-meta-v1: with a host that does not advertise it, the desktop subscribes to the page meta collections",
    async () => {
      const hostKey = String(hostPort);
      noLogMetaPorts.add(hostKey);
      const fallback = await joinedManager("remote-servers-no-log-meta.json", hostPort, token);
      const fallbackReceived = recordSync(fallback);
      await until(fallback, () => (fallback.supportsCapability(serverId, SYNC_CAPABILITY) ? true : null));
      assert.equal(fallback.supportsCapability(serverId, SYNC_LOG_META_CAPABILITY), false);
      await readThroughSync(conversationRead, fallback, serverId);
      await readThroughSync(channelRead, fallback, serverId);
      const conversation = await syncedEqualsHttp(fallback, serverId, conversationRead);
      const channel = await syncedEqualsHttp(fallback, serverId, channelRead);
      const metaCollectionMessages = {
        conversation: collectionMessages(fallbackReceived, conversationMeta),
        channel: collectionMessages(fallbackReceived, channelMeta),
      };
      assert.ok(metaCollectionMessages.conversation > 0, "The desktop did not subscribe to the conversation meta.");
      assert.ok(metaCollectionMessages.channel > 0, "The desktop did not subscribe to the channel meta.");
      const answer = conversationMessage("sync-no-log-meta", "assistant", "Written for the fallback.");
      writeAgentMessages([answer]);
      const changed = await until(fallback, () => {
        const page = conversationRead.synced(fallback, serverId);
        return page?.messages.at(-1)?.id === answer.id ? page : null;
      });
      const httpPage = await readOverHttp(conversationRead, fallback, serverId);
      assert.deepStrictEqual(
        changed.messages.slice(-httpPage.messages.length),
        httpPage.messages,
        "The fallback page messages differ from HTTP.",
      );
      assert.equal(changed.activeTurnId, httpPage.activeTurnId);
      await runCauseEffect(fallback.stop());
      noLogMetaPorts.delete(hostKey);
      return {
        metaCollectionMessages,
        messagesShown: { conversation: conversation.messages.length, channel: channel.messages.length },
        changedNewestSameAsHttp: true,
      };
    },
  );

  await step("A host without sync-v1 still works through HTTP", async () => {
    legacyPorts.add(String(hostPort));
    const legacy = await joinedManager("remote-servers-legacy.json", hostPort, token);
    const legacyReceived = recordSync(legacy);
    await until(legacy, () => (legacy.supportsCapability(serverId, CHANNEL_CHATS_CAPABILITY) ? true : null));
    assert.equal(legacy.supportsCapability(serverId, SYNC_CAPABILITY), false, "The host still advertises sync-v1.");
    const hostKey = String(hostPort);
    const before = httpCallCount(hostKey, "GET", CHANNEL_ROUTES.list);
    const read = await readChannels(legacy, serverId);
    assert.equal(httpCallCount(hostKey, "GET", CHANNEL_ROUTES.list) - before, 1, "The read did not use the HTTP list.");
    assert.equal(legacy.sync.channels.values(serverId), null, "A host without sync-v1 has a synced copy.");
    assert.equal(legacyReceived.length, 0, "A host without sync-v1 sent sync messages.");
    assert.deepEqual(ids(read), ids(manager.sync.channels.values(serverId) ?? []));
    const viaHttp = async <Value>(list: DesktopRead<Value>) => {
      const callsBefore = httpCallCount(hostKey, list.method, list.path);
      const value = await readThroughSync(list, legacy, serverId);
      assert.equal(
        httpCallCount(hostKey, list.method, list.path) - callsBefore,
        1,
        `The ${list.name} read did not use HTTP.`,
      );
      assert.equal(list.synced(legacy, serverId), null, `A host without sync-v1 has a synced ${list.name}.`);
      assert.deepStrictEqual(
        value,
        await readOverHttp(list, manager, serverId),
        `The HTTP ${list.name} of a host without sync-v1 differs from the desktop HTTP value.`,
      );
      return list.name;
    };
    const httpReads = [
      await viaHttp(agentList),
      await viaHttp(pinList),
      await viaHttp(routineList),
      await viaHttp(workflowList),
      await viaHttp(queueRead),
      await viaHttp(conversationRead),
      await viaHttp(channelRead),
    ];
    assert.equal(legacyReceived.length, 0, "A host without sync-v1 sent sync messages.");
    return { channels: read.length, httpListCalls: 1, httpReads, syncMessages: legacyReceived.length };
  });

  report.passed = true;
} finally {
  globalThis.fetch = realFetch;
  for (const manager of managers) await runCauseEffect(manager.stop()).catch(() => undefined);
  if (server) await Effect.runPromise(server.stop()).catch(() => undefined);
  blockProxy();
  proxy.close();
  if (agents) await runCauseEffect(agents.stop()).catch(() => undefined);
  if (workflows) await Effect.runPromise(workflows.close()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}

if (!report.passed) process.exitCode = 1;
