import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  SIDEBAR_FOLDER_LEVELS,
  SIDEBAR_PEOPLE_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
  type SidebarLayoutSnapshot,
  sidebarFolderPinMove,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { teamCapabilitiesForProtocol } from "@openbot/contracts/team-protocol/current";
import {
  SIDEBAR_FOLDERS_CODECS,
  SIDEBAR_FOLDERS_ROUTES,
  sidebarFoldersEvent,
} from "@openbot/contracts/team-protocol/sidebar-folders-v1";
import { TEAM_PROTOCOL_V7 } from "@openbot/contracts/team-protocol/v7";
import { TEAM_PROTOCOL_V9 } from "@openbot/contracts/team-protocol/v9";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { idleAgentBrowser, idleTeamBrowser } from "./provider-fakes/host";
import {
  createTeamApiCall,
  login,
  nextMessage,
  openEventScope,
  record,
  stopTeamApiHost,
  text,
} from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/sidebar-folders-e2e");
const HOST_VERSION = "0.0.0-e2e";
const OWNER = { username: "owner-user", password: "owner-password-123" };
const MEMBER = { username: "member-user", password: "member-password-123" };
const STEP_DEADLINE_MS = 30_000;

stubElectron("sidebar-folders-electron-boundary", HOST_VERSION);

const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");
const { AGENT_ACCESS_FILE, AgentAccessStore } = await import("../src/main/agent-access-store");

const report: { passed: boolean; findings: string[]; unverified: string[]; steps: E2eStep[] } = {
  passed: false,
  findings: [],
  unverified: [
    "The desktop and iPhone sidebars. This check drives the host contract only; the Sidebar stories show the desktop tree.",
  ],
  steps: [],
};

const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

const root = await mkdtemp(join(tmpdir(), "openbot-sidebar-folders-"));
const userData = join(root, "user-data");
const home = join(root, "home");

interface Host {
  database: OpenBotDatabase;
  agents: AgentService;
  access: InstanceType<typeof AgentAccessStore>;
  sidebar: SidebarLayoutStore;
  server: InstanceType<typeof TeamApiServer>;
  team: InstanceType<typeof TeamStore>;
  port: number;
}

let host: Host | null = null;
const sockets: WebSocket[] = [];

async function startHost(): Promise<Host> {
  const database = new OpenBotDatabase(userData);
  const agentStore = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
  const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
  const access = new AgentAccessStore(join(userData, AGENT_ACCESS_FILE));
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(team.initialize());
  assert.equal(await runCauseEffect(access.load()), true, "The roles file did not load.");
  if (!team.getIdentity()) await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
  const agents = new AgentService({ store: agentStore, mailbox, browser: idleAgentBrowser, sidebarLayout: sidebar });
  const server = new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: idleTeamBrowser,
    sidebarLayout: sidebar,
    appVersion: HOST_VERSION,
    hiddenAgents: agents,
    agentAccess: access,
  });
  const port = await Effect.runPromise(server.start());
  return { database, agents, access, sidebar, server, team, port };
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

const call = createTeamApiCall({ port: () => current().port, version: HOST_VERSION, protocol: TEAM_PROTOCOL_V9 });

async function folders(path: string, token: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const codec = SIDEBAR_FOLDERS_CODECS.get(path);
  assert.ok(codec, `No sidebar-folders-v1 codec for ${path}.`);
  codec.request(body);
  const response = await call("POST", path, { token, body });
  return { status: response.status, body: codec.response(response.status, response.body) };
}

async function act(token: string, action: DynamicRecord): Promise<SidebarLayoutSnapshot> {
  const response = await folders(SIDEBAR_FOLDERS_ROUTES.actions, token, action);
  assert.equal(
    response.status,
    200,
    `${String(action.type)} returned ${response.status}: ${JSON.stringify(response.body)}.`,
  );
  return layoutOf(response.body);
}

async function refuse(
  token: string,
  action: DynamicRecord,
  reason: string,
): Promise<{ status: number; error: string }> {
  const before = current().sidebar.getSnapshot();
  const response = await folders(SIDEBAR_FOLDERS_ROUTES.actions, token, action);
  assert.ok(response.status >= 400, `${reason}: the host accepted it.`);
  assert.deepEqual(current().sidebar.getSnapshot(), before, `${reason}: the refused action changed the layout.`);
  const error = text(record(response.body, "refusal").error, "refusal text");
  if (response.status >= 500)
    report.findings.push(
      `${reason}: answers ${response.status} with "${error}". The released /v1/sidebar-layout/actions route answers its own refusals the same way.`,
    );
  return { status: response.status, error };
}

function layoutOf(body: unknown): SidebarLayoutSnapshot {
  const decoded = sidebarFoldersEvent({ type: "sidebar-folders-changed", layout: body });
  assert.ok(decoded, "The layout does not decode.");
  return decoded.layout;
}

function parentOf(layout: SidebarLayoutSnapshot, sectionId: string): string | undefined {
  return layout.sections.find((section) => section.id === sectionId)?.parentId;
}

function sectionIdNamed(layout: SidebarLayoutSnapshot, name: string): string {
  const section = layout.sections.find((candidate) => candidate.name === name);
  assert.ok(section, `No folder named ${name}.`);
  return section.id;
}

function assertTreeOrder(layout: SidebarLayoutSnapshot): void {
  const parents = new Map(
    layout.sections.flatMap((section) => (section.parentId ? [[section.id, section.parentId]] : [])),
  );
  for (const [childId, parentId] of parents) {
    const child = layout.order.indexOf(childId);
    const parent = layout.order.indexOf(parentId);
    assert.ok(parent >= 0 && parent < child, `${childId} is not after its parent in the order.`);
    for (const between of layout.order.slice(parent + 1, child)) {
      let ancestor = parents.get(between);
      while (ancestor && ancestor !== parentId) ancestor = parents.get(ancestor);
      assert.equal(ancestor, parentId, `${between} is between ${parentId} and its folder ${childId}.`);
    }
  }
}

interface EventSocket {
  socket: WebSocket;
  received: unknown[];
}

async function openEvents(token: string, protocol: number): Promise<EventSocket> {
  const received: unknown[] = [];
  const capabilities = ["agent-runtime-snapshots", ...teamCapabilitiesForProtocol(protocol)];
  const socket = await openEventScope(current().port, token, capabilities, (value) => received.push(value));
  sockets.push(socket);
  return { socket, received };
}

function foldersEventWith(events: EventSocket, name: string) {
  return nextMessage(events.socket, (value) => {
    const event = sidebarFoldersEvent(value);
    return event?.layout.sections.some((section) => section.name === name) ? event : null;
  });
}

function legacyEventWith(events: EventSocket, name: string) {
  return nextMessage(events.socket, (value) => {
    if (!isDynamicRecord(value) || value.type !== "sidebar-layout-changed") return null;
    const layout = record(value.layout, "legacy layout");
    return sectionsOf(layout).some((section) => section.name === name) ? layout : null;
  });
}

function sectionsOf(layout: DynamicRecord): DynamicRecord[] {
  assert.ok(Array.isArray(layout.sections), "The layout has no sections.");
  return layout.sections.map((section) => record(section, "section"));
}

try {
  await step("store: a file that an older version edited loads with every folder and chat", async () => {
    const path = join(root, "damaged", "sidebar-layout.json");
    const [top, orphan, loopA, loopB, kept] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const agentId = randomUUID();
    mkdirSync(join(root, "damaged"), { recursive: true });
    const file = {
      version: 2,
      revision: 7,
      sections: [
        { id: kept, name: "Kept", parentId: top },
        { id: top, name: "Top" },
        { id: orphan, name: "Orphan", parentId: randomUUID() },
        { id: loopA, name: "Loop A", parentId: loopB },
        { id: loopB, name: "Loop B", parentId: loopA },
      ],
      order: [SIDEBAR_PEOPLE_SECTION_ID, kept, orphan, loopA, top, loopB, SIDEBAR_UNASSIGNED_SECTION_ID],
      agentAssignments: { [agentId]: loopA },
      agentOrder: [agentId],
    };
    writeFileSync(path, JSON.stringify(file));
    const store = new SidebarLayoutStore(path);
    await runCauseEffect(store.initialize());
    const loaded = store.getSnapshot();
    assert.equal(loaded.revision, 7, "The file was reset.");
    assert.deepEqual(
      loaded.sections.map((section) => section.id).sort(),
      [top, orphan, loopA, loopB, kept].sort(),
      "A folder was lost.",
    );
    assert.equal(loaded.agentAssignments[agentId], loopA, "A chat lost its folder.");
    assert.equal(parentOf(loaded, kept), top, "A valid parent was dropped.");
    assert.equal(parentOf(loaded, orphan), undefined, "A folder kept a parent that does not exist.");
    assert.ok(
      parentOf(loaded, loopA) === undefined || parentOf(loaded, loopB) === undefined,
      "The loop is still in the layout.",
    );
    assertTreeOrder(loaded);
    assert.deepEqual(JSON.parse(await readFile(path, "utf8")), file, "Loading rewrote the file.");
    return { order: loaded.order.length, sections: loaded.sections.length };
  });

  await step("store: a layout made again after a damaged file keeps a revision above what clients saw", async () => {
    const path = join(root, "reset", "sidebar-layout.json");
    mkdirSync(join(root, "reset"), { recursive: true });
    writeFileSync(path, JSON.stringify({ version: 2, revision: 26, sections: "damaged" }));
    const store = new SidebarLayoutStore(path);
    await runCauseEffect(store.initialize());
    const reset = store.getSnapshot();
    assert.ok(reset.revision > 26, `The new layout went back to revision ${reset.revision}.`);
    assert.deepEqual(reset.sections, [], "The new layout kept damaged sections.");
    const restarted = new SidebarLayoutStore(path);
    await runCauseEffect(restarted.initialize());
    assert.ok(restarted.getSnapshot().revision >= reset.revision, "A restart lowered the revision.");
    const changed = await runCauseEffect(restarted.mutate({ type: "create", name: "Work" }, new Set()));
    assert.ok(changed.revision > reset.revision, "A change did not raise the revision.");
    const reloaded = new SidebarLayoutStore(path);
    await runCauseEffect(reloaded.initialize());
    assert.equal(reloaded.getSnapshot().revision, changed.revision, "A saved layout changed its revision on load.");
    return { reset: reset.revision, changed: changed.revision };
  });

  await step(
    "store: a layout restored after a damaged file keeps its folders and a revision above clients",
    async () => {
      const path = join(root, "restored", "sidebar-layout.json");
      mkdirSync(join(root, "restored"), { recursive: true });
      const work = randomUUID();
      const agentId = randomUUID();
      const file = {
        version: 2,
        revision: 26,
        sections: [{ id: work, name: "Work" }],
        order: [SIDEBAR_PEOPLE_SECTION_ID, work, SIDEBAR_UNASSIGNED_SECTION_ID],
        agentAssignments: { [agentId]: work },
        agentOrder: [agentId],
      };
      writeFileSync(path, JSON.stringify(file));
      const store = new SidebarLayoutStore(path);
      await runCauseEffect(store.initialize());
      const seen = await runCauseEffect(store.mutate({ type: "create", name: "Later" }, new Set([agentId])));
      writeFileSync(path, '{"version": 2, "revision": 28, "sec');
      const restored = new SidebarLayoutStore(path);
      await runCauseEffect(restored.initialize());
      const layout = restored.getSnapshot();
      assert.deepEqual(
        layout.sections.map((section) => section.name),
        ["Work"],
        "The folders did not come back.",
      );
      assert.equal(layout.agentAssignments[agentId], work, "A chat lost its folder.");
      assert.ok(layout.revision > seen.revision, `The restored layout went back to revision ${layout.revision}.`);
      return { seen: seen.revision, restored: layout.revision };
    },
  );

  host = await startHost();

  const setup = await step(
    "setup: an owner, a member with two event sockets, and two agents",
    async () => {
      const { agents } = current();
      const create = (name: string, avatarSeed: string) =>
        runCauseEffect(agents.createAgentProfile({ name, description: "Sidebar check.", avatarSeed, avatarHue: null }));
      const shown = await create("Planner", "shown");
      const closed = await create("Ledger", "closed");
      const invite = await runCauseEffect(current().team.createInvite("member"));
      const joined = await call("POST", TEAM_API_ROUTES.join.server, {
        body: { inviteToken: invite.token, ...MEMBER },
      });
      assert.equal(joined.status, 201, `Join returned ${joined.status}.`);
      const serverId = current().team.getIdentity()?.serverId;
      assert.ok(serverId, "The host has no server id.");
      const all = new Set([shown.id, closed.id]);
      await Effect.runPromise(
        current().access.set(serverId, { revision: 0, everyone: { [closed.id]: "none" }, roles: [] }, all, all, null),
      );
      const memberToken = await login(call, MEMBER);
      return { shownId: shown.id, closedId: closed.id, memberToken };
    },
    ({ shownId, closedId }) => ({ shownId, closedId }),
  );
  const capable = await openEvents(setup.memberToken, TEAM_PROTOCOL_V9);
  const legacy = await openEvents(setup.memberToken, TEAM_PROTOCOL_V7);

  await step("gate: a client without sidebar-folders-v1 gets 400 and changes nothing", async () => {
    const before = current().sidebar.getSnapshot();
    for (const path of Object.values(SIDEBAR_FOLDERS_ROUTES)) {
      const body = path === SIDEBAR_FOLDERS_ROUTES.read ? {} : { type: "create", name: "Gate" };
      const response = await call("POST", path, { token: setup.memberToken, body, protocol: TEAM_PROTOCOL_V7 });
      assert.equal(response.status, 400, `${path} returned ${response.status}.`);
      assert.equal(record(response.body, "refusal").error, sourceText("error.team.sidebarFoldersUnsupported"));
    }
    assert.deepEqual(current().sidebar.getSnapshot(), before);
    return { status: 400 };
  });

  const tree = await step("member: three levels of folders, with each event on both sockets", async () => {
    const clients = sectionIdNamed(await act(setup.memberToken, { type: "create", name: "Clients" }), "Clients");
    const acme = sectionIdNamed(
      await act(setup.memberToken, { type: "create", name: "Acme Robotics", parentId: clients }),
      "Acme Robotics",
    );
    const launchEvent = foldersEventWith(capable, "Launch");
    const legacyLaunch = legacyEventWith(legacy, "Launch");
    const layout = await act(setup.memberToken, {
      type: "create",
      name: "Launch",
      parentId: acme,
      agentId: setup.shownId,
    });
    const launch = sectionIdNamed(layout, "Launch");
    const internal = sectionIdNamed(await act(setup.memberToken, { type: "create", name: "Internal" }), "Internal");
    assert.equal(parentOf(layout, acme), clients);
    assert.equal(parentOf(layout, launch), acme);
    assert.equal(layout.agentAssignments[setup.shownId], launch);
    const pushed = await launchEvent;
    assert.equal(parentOf(pushed.layout, launch), acme, "The capable socket did not get the parents.");
    const legacySections = sectionsOf(await legacyLaunch);
    assert.ok(
      legacySections.every((section) => !("parentId" in section)),
      "The socket without the capability got parentId.",
    );
    const read = await folders(SIDEBAR_FOLDERS_ROUTES.read, setup.memberToken, {});
    assert.equal(read.status, 200);
    const stored = layoutOf(read.body);
    assertTreeOrder(stored);
    assert.ok(stored.order.indexOf(launch) < stored.order.indexOf(internal), "A nested folder is not in tree order.");
    return { clients, acme, launch, internal };
  });

  await step("member: the host refuses a fourth level, a loop and a sibling in another folder", async () => {
    const tooDeep = await refuse(
      setup.memberToken,
      { type: "create", name: "Fourth", parentId: tree.launch },
      `create below level ${SIDEBAR_FOLDER_LEVELS}`,
    );
    const loop = await refuse(
      setup.memberToken,
      { type: "nest", sectionId: tree.clients, parentId: tree.acme, beforeSectionId: null },
      "nest a folder into its own folder",
    );
    const deepMove = await refuse(
      setup.memberToken,
      { type: "nest", sectionId: tree.clients, parentId: tree.internal, beforeSectionId: null },
      "nest a folder whose folders would go below the last level",
    );
    const otherFolder = await refuse(
      setup.memberToken,
      { type: "nest", sectionId: tree.internal, parentId: null, beforeSectionId: tree.launch },
      "nest before a folder of another parent",
    );
    assert.equal(tooDeep.error, sourceText("error.backend.sidebarFolderTooDeep"));
    assert.equal(deepMove.error, sourceText("error.backend.sidebarFolderTooDeep"));
    assert.equal(loop.error, sourceText("error.backend.sidebarFolderMoveInvalid"));
    assert.equal(otherFolder.error, sourceText("error.backend.sidebarFolderMoveInvalid"));
    return { tooDeep, loop, deepMove, otherFolder };
  });

  await step("member: an agent that the member cannot see gives 404 and changes nothing", async () => {
    const before = current().sidebar.getSnapshot();
    for (const action of [
      { type: "assign", agentId: setup.closedId, sectionId: tree.internal },
      { type: "create", name: "Hidden", agentId: setup.closedId },
      { type: "move-agent", agentId: setup.shownId, sectionId: tree.internal, beforeAgentId: setup.closedId },
    ]) {
      const response = await folders(SIDEBAR_FOLDERS_ROUTES.actions, setup.memberToken, action);
      assert.equal(response.status, 404, `${action.type} returned ${response.status}.`);
      assert.equal(record(response.body, "refusal").error, sourceText("error.team.agentNotFound"));
    }
    assert.deepEqual(current().sidebar.getSnapshot(), before);
    return { status: 404 };
  });

  await step("member: nest moves a folder with its folders, and back to the top", async () => {
    let layout = await act(setup.memberToken, {
      type: "nest",
      sectionId: tree.internal,
      parentId: tree.clients,
      beforeSectionId: tree.acme,
    });
    assert.equal(parentOf(layout, tree.internal), tree.clients);
    assert.ok(layout.order.indexOf(tree.internal) < layout.order.indexOf(tree.acme), "beforeSectionId was not kept.");
    assertTreeOrder(layout);
    layout = await act(setup.memberToken, {
      type: "nest",
      sectionId: tree.acme,
      parentId: null,
      beforeSectionId: null,
    });
    assert.equal(parentOf(layout, tree.acme), undefined);
    assert.equal(parentOf(layout, tree.launch), tree.acme, "The folder lost its own folder.");
    assert.equal(layout.agentAssignments[setup.shownId], tree.launch, "A chat moved out of its folder.");
    assertTreeOrder(layout);
    layout = await act(setup.memberToken, {
      type: "nest",
      sectionId: tree.acme,
      parentId: tree.clients,
      beforeSectionId: null,
    });
    assert.equal(parentOf(layout, tree.acme), tree.clients);
    assertTreeOrder(layout);
    return { order: layout.order };
  });

  await step("released route: the layout without parentId, and old actions keep the tree", async () => {
    const read = await call("GET", TEAM_API_ROUTES.sidebarLayout.state, {
      token: setup.memberToken,
      protocol: TEAM_PROTOCOL_V7,
    });
    assert.equal(read.status, 200);
    assert.ok(
      sectionsOf(record(read.body, "layout")).every((section) => !("parentId" in section)),
      "The released route answers parentId.",
    );
    const created = await call("POST", TEAM_API_ROUTES.sidebarLayout.actions, {
      token: setup.memberToken,
      protocol: TEAM_PROTOCOL_V7,
      body: { type: "create", name: "Old client", parentId: tree.clients },
    });
    const afterCreate = current().sidebar.getSnapshot();
    assert.equal(created.status, 200, `The released create returned ${created.status}.`);
    const oldClient = sectionIdNamed(afterCreate, "Old client");
    assert.equal(parentOf(afterCreate, oldClient), undefined, "The released route nested a folder.");
    const renamed = await call("POST", TEAM_API_ROUTES.sidebarLayout.actions, {
      token: setup.memberToken,
      protocol: TEAM_PROTOCOL_V7,
      body: { type: "rename", sectionId: tree.launch, name: "Launch plan" },
    });
    assert.equal(renamed.status, 200);
    const afterRename = current().sidebar.getSnapshot();
    assert.equal(parentOf(afterRename, tree.launch), tree.acme, "A released rename dropped the parent.");
    return { releasedCreate: created.status };
  });

  await step("member: delete moves the folders and chats to the parent, or to no folder at the top", async () => {
    let layout = await act(setup.memberToken, { type: "delete", sectionId: tree.acme });
    assert.equal(parentOf(layout, tree.launch), tree.clients, "The folder of a deleted folder did not move up.");
    assert.equal(layout.agentAssignments[setup.shownId], tree.launch);
    layout = await act(setup.memberToken, { type: "delete", sectionId: tree.launch });
    assert.equal(layout.agentAssignments[setup.shownId], tree.clients, "The chat did not move to the parent.");
    layout = await act(setup.memberToken, { type: "delete", sectionId: tree.clients });
    assert.equal(layout.agentAssignments[setup.shownId], undefined, "A chat at the top kept a deleted folder.");
    assert.equal(parentOf(layout, tree.internal), undefined, "A folder kept a deleted parent.");
    assertTreeOrder(layout);
    return { sections: layout.sections.map((section) => section.name) };
  });

  await step("events: the capable socket got only sidebar-folders-changed", async () => {
    const last = foldersEventWith(capable, "Internal team");
    const legacyLast = legacyEventWith(legacy, "Internal team");
    await act(setup.memberToken, { type: "rename", sectionId: tree.internal, name: "Internal team" });
    await last;
    await legacyLast;
    const types = (events: EventSocket) =>
      events.received.flatMap((value) =>
        isDynamicRecord(value) && typeof value.type === "string" && value.type.startsWith("sidebar-")
          ? [value.type]
          : [],
      );
    assert.ok(!types(capable).includes("sidebar-layout-changed"), "The capable socket also got the old event.");
    assert.ok(!types(legacy).includes("sidebar-folders-changed"), "The old socket got the new event.");
    assert.ok(
      legacy.received.every(
        (value) =>
          !isDynamicRecord(value) ||
          value.type !== "sidebar-layout-changed" ||
          sectionsOf(record(value.layout, "legacy layout")).every((section) => !("parentId" in section)),
      ),
      "An old event carried parentId.",
    );
    return { capable: types(capable).length, legacy: types(legacy).length };
  });

  await step("restart: the folders and the parents persist", async () => {
    const before = current().sidebar.getSnapshot();
    for (const events of [capable, legacy]) events.socket.close();
    await stopHost();
    host = await startHost();
    assert.deepEqual(current().sidebar.getSnapshot(), before, "The layout changed after a restart.");
    const read = await folders(SIDEBAR_FOLDERS_ROUTES.read, setup.memberToken, {});
    assert.deepEqual(layoutOf(read.body), before);
    return { revision: before.revision };
  });

  await step("member: a folder pin dropped below the last folder pin stays there", async () => {
    const names = new Map<string, string>();
    for (const name of ["A", "B", "C", "D"]) {
      const agent = await runCauseEffect(
        current().agents.createAgentProfile({
          name,
          description: "Pin check.",
          avatarSeed: `pin${name.toLowerCase()}`,
          avatarHue: null,
        }),
      );
      names.set(name, agent.id);
      await act(setup.memberToken, { type: "assign", agentId: agent.id, sectionId: tree.internal });
    }
    const naturalOrder = () => [...current().agents.sidebarChatIds()];
    const saved = () => {
      const layout = current().sidebar.getSnapshot();
      const order = [...new Set([...layout.agentOrder, ...naturalOrder()])];
      return [...names.keys()].sort(
        (left, right) => order.indexOf(names.get(left) ?? "") - order.indexOf(names.get(right) ?? ""),
      );
    };
    const shown = (pins: string[]) => [
      ...saved().filter((name) => pins.includes(name)),
      ...saved().filter((name) => !pins.includes(name)),
    ];
    const row = (name: string) => ({ kind: "agent" as const, id: text(names.get(name), name) });
    const dropBelowPins = async (name: string, pins: string[], unpinnedAbove = 0) => {
      const rows = shown(pins);
      const next = rows[pins.length + unpinnedAbove];
      assert.ok(next);
      const move = sidebarFolderPinMove(
        current().sidebar.getSnapshot(),
        { type: "move-agent", agentId: row(name).id, sectionId: tree.internal, beforeAgentId: row(next).id },
        rows.map(row),
        pins.map(row),
        naturalOrder,
      );
      assert.ok(move, `The drop of ${name} gave no move.`);
      await act(setup.memberToken, { ...move });
      return { shown: shown(pins).join(" "), saved: saved().join(" ") };
    };
    const saveOrder = async (names: string[]) => {
      for (const name of names)
        await act(setup.memberToken, {
          type: "move-agent",
          agentId: row(name).id,
          sectionId: tree.internal,
          beforeAgentId: null,
        });
    };
    const start = saved();
    assert.ok(!current().sidebar.getSnapshot().agentOrder.includes(row("A").id), "The new chats already have a place.");
    const [first, second, ...others] = start;
    assert.ok(first && second);
    const unranked = await dropBelowPins(first, [first, second]);
    assert.equal(unranked.saved, [second, first, ...others].join(" "), "The first move changed other chats.");
    await saveOrder(["A", "B", "C", "D"]);
    const twoPins = await dropBelowPins("B", ["B", "D"]);
    assert.deepEqual(twoPins, { shown: "D B A C", saved: "A C D B" });
    const threePins = await dropBelowPins("A", ["A", "D", "B"]);
    assert.deepEqual(threePins, { shown: "D B A C", saved: "C D B A" });
    await saveOrder(["A", "B", "C", "D"]);
    const belowUnpinned = await dropBelowPins("C", ["C", "D"], 1);
    assert.deepEqual(belowUnpinned, { shown: "D C A B", saved: "A B D C" });
    await saveOrder(["A", "B", "C", "D"]);
    const lastPin = await dropBelowPins("D", ["C", "D"], 1);
    assert.deepEqual(lastPin, { shown: "C D A B", saved: "A B C D" });
    await stopHost();
    host = await startHost();
    assert.equal(shown(["C", "D"]).join(" "), lastPin.shown, "The order changed after a restart.");
    return { start: start.join(" "), unranked, twoPins, threePins, belowUnpinned, lastPin };
  });

  report.passed = true;
} finally {
  for (const socket of sockets) socket.close();
  await stopHost();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Report: ${join(OUT, "report.json")}\n`);
}
