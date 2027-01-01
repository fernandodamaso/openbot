import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { routeToServer, setLocalServerAvailable } from "../src/main/ipc/route-to-server";
import { DefaultServer } from "../src/main/local-servers/default-server";
import { LOCAL_SERVERS_FILE } from "../src/main/local-servers/local-server-registry";
import { LocalServers } from "../src/main/local-servers/local-servers";
import { MessagingCredentialStore } from "../src/main/messaging-credential-store";
import { RemoteServerManager } from "../src/main/remote-server-manager";
import { RemoteServerStore } from "../src/main/remote-server-store";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import { fingerprint, TEAM_STORE_FILE, TeamStore } from "../src/main/team-store";

const out = resolve(import.meta.dirname, "../.openbot-build/default-server-e2e");
await mkdir(out, { recursive: true });
if (process.argv[2] === "verify") {
  const directory = process.argv[3];
  assert.ok(directory && /^run-[a-zA-Z0-9]+$/u.test(directory));
  const profile = join(out, directory, "profile");
  const restoredDb = new OpenBotDatabase(profile);
  const restoredAgents = new AgentStore(profile, join(out, directory, "home"), restoredDb);
  await runCauseEffect(restoredAgents.initialize());
  assert.equal(restoredAgents.list()[0]?.id, process.argv[4]);
  restoredDb.close();
  process.exit(0);
}
const root = await mkdtemp(join(out, "run-"));
const home = join(root, "home");
const userData = join(root, "profile");
const trash = join(root, "trash");
await mkdir(trash);
const database = new OpenBotDatabase(userData);
const agents = new AgentStore(userData, home, database);
await runCauseEffect(agents.initialize());
const agent = await runCauseEffect(
  agents.createAgent({ name: "Example", description: "", avatarSeed: "example", avatarHue: null }),
);
const workspaceFile = join(agent.workspacePath, "note.txt");
await writeFile(workspaceFile, "agent file");
const shared = join(agents.sharedRoot, "keep.txt");
await writeFile(shared, "shared");
const childData = join(userData, "local-servers", "child");
await mkdir(childData, { recursive: true });
await writeFile(join(childData, "openbot.db"), "child");
const link = join(agent.workspacePath, "external");
await symlink(childData, link, "junction");
const replaced = join(userData, "mailbox.json");
await writeFile(replaced, "old");
const databasePath = join(userData, "openbot.db");
const credentialsFile = "openbot-messaging-credentials-v1.json";
const history = join(userData, "provider-handoffs", "conversation.txt");
await mkdir(join(userData, "provider-handoffs"));
await writeFile(history, "conversation");
const studioHistory = join(userData, "app-studio-history", "project.git");
await mkdir(studioHistory, { recursive: true });
let now = Date.now();
let failDatabaseTrash = true;
let failures = 0;
const moved = new Map<string, string>();
function desktop() {
  return new DefaultServer({
    home,
    now: () => now,
    userData,
    serverFiles: [credentialsFile],
    trash: async (path) => {
      if (basename(path) === "openbot.db" && failDatabaseTrash) throw new Error("Trash unavailable");
      const target = join(trash, String(moved.size));
      await rename(path, target);
      moved.set(path, target);
    },
    warn: () => {
      failures++;
    },
  });
}
const file = join(userData, "servers.json");
const cipher = { encrypt: (value: string) => Buffer.from(value), decrypt: (value: Buffer) => value.toString() };
const credentials = new MessagingCredentialStore(join(userData, credentialsFile), cipher);
await runCauseEffect(credentials.load());
await runCauseEffect(credentials.set("chat", { token: "fixture" }));
const account = { createTeamAuthTicket: () => Effect.die("Unexpected ticket"), getEmail: () => "test@example.invalid" };
function manager(state: DefaultServer) {
  return new RemoteServerManager(file, cipher, account, { defaultServerDeleted: state.deleted });
}
const before = desktop();
await runCauseEffect(before.load());
const original = manager(before);
await runCauseEffect(original.initialize());
assert.equal(original.list().find((server) => server.active)?.id, LOCAL_SERVER_ID);
const owner = { id: "owner", name: null, email: "owner@example.invalid", avatarUrl: null };
const other = { ...owner, id: "other", email: "other@example.invalid" };
const team = new TeamStore(join(userData, TEAM_STORE_FILE));
await runCauseEffect(team.initialize());
await runCauseEffect(team.activateAccount(owner));
const published = await runCauseEffect(team.configureWithAccount("Desktop", owner));
const unnamedFile = join(root, "unnamed", TEAM_STORE_FILE);
async function openUnnamed() {
  const store = new TeamStore(unnamedFile);
  await runCauseEffect(store.initialize());
  await runCauseEffect(store.activateAccount(owner));
  return store;
}
async function chosenAndSavedName() {
  const identity = (await openUnnamed()).getIdentity();
  return [identity?.chosenServerName, identity?.serverName];
}
async function unnamedAgain() {
  await mkdir(join(root, "unnamed"), { recursive: true });
  await writeFile(unnamedFile, unnamedContents);
  return openUnnamed();
}
let unnamedContents = JSON.stringify({ version: 2, activeAccountId: null, hosts: [] });
const unnamed = await runCauseEffect(
  (await unnamedAgain()).configureWithAccount("OpenBot", owner, null, { automaticName: true }),
);
unnamedContents = await readFile(unnamedFile, "utf8");
assert.deepEqual(await chosenAndSavedName(), [null, "OpenBot"], "an automatic name must not count as chosen");
await runCauseEffect((await unnamedAgain()).updateIdentity({ appearance: null }));
assert.deepEqual(await chosenAndSavedName(), [null, "OpenBot"], "a look change must not choose the name");
await runCauseEffect((await unnamedAgain()).updateIdentity({ serverName: "OpenBot" }));
assert.deepEqual(await chosenAndSavedName(), ["OpenBot", "OpenBot"], "a typed name must count as chosen");
await runCauseEffect((await unnamedAgain()).setEnabledOnLaunch(unnamed.serverId, true));
assert.deepEqual(await chosenAndSavedName(), ["OpenBot", "OpenBot"], "a published server must show its name");
unnamedContents = unnamedContents.replace(/"serverName":\s*"OpenBot"/u, '"serverName":"Renamed by an older app"');
await unnamedAgain();
assert.deepEqual(
  await chosenAndSavedName(),
  ["Renamed by an older app", "Renamed by an older app"],
  "a rename in an older app must show",
);
let restarts = 0;
let permitted = false;
let user = owner;
const actions = { team, user: () => user, agents: () => [agent], busy: () => !permitted };
const leftId = "agent-6f0c9a51-3f0d-4a55-9a0e-0f1f6b1f7c11";
const leftFolder = join(home, "OpenBot", "Agents", leftId);
async function deletedServerWithLeftFolder(name: string, whileDeleted?: () => Promise<void>) {
  const profile = join(root, name);
  const removal = join(profile, "agent-folder-removals", `${leftId}.json`);
  await mkdir(join(profile, "agent-folder-removals"), { recursive: true });
  await writeFile(join(profile, "openbot.db"), name);
  await writeFile(
    removal,
    JSON.stringify({ version: 1, workspacePath: leftFolder, providers: ["cursor"], noticeShown: false }),
  );
  await mkdir(leftFolder, { recursive: true });
  await writeFile(join(leftFolder, "note.txt"), "left");
  const leftTeam = new TeamStore(join(profile, TEAM_STORE_FILE));
  await runCauseEffect(leftTeam.initialize());
  const leftActions = { ...actions, team: leftTeam, agents: () => [], busy: () => false };
  let trashed = 0;
  const open = async () => {
    const server = new DefaultServer({
      home,
      userData: profile,
      serverFiles: [],
      trash: (path) => rename(path, join(trash, `${name}-${trashed++}`)),
      warn: (cause) => assert.fail(String(cause)),
    });
    await runCauseEffect(server.load());
    return server;
  };
  await runCauseEffect((await open()).request(leftActions, () => false));
  await whileDeleted?.();
  const server = await open();
  assert.equal(existsSync(removal), false);
  assert.equal(existsSync(leftFolder), false);
  return { server, removal, actions: leftActions, database: join(profile, "openbot.db") };
}
const leftRestored = await deletedServerWithLeftFolder("left-restored");
await runCauseEffect(leftRestored.server.recover(leftRestored.actions, () => false, "restore"));
assert.ok(existsSync(leftRestored.removal));
assert.equal(await readFile(join(leftFolder, "note.txt"), "utf8"), "left");
const leftGone = await deletedServerWithLeftFolder("left-gone", () =>
  rename(leftFolder, join(trash, "closed-by-hand")),
);
await runCauseEffect(leftGone.server.recover(leftGone.actions, () => false, "restore"));
assert.equal(await readFile(leftGone.database, "utf8"), "left-gone");
const leftDiscarded = await deletedServerWithLeftFolder("left-discarded");
await runCauseEffect(leftDiscarded.server.recover(leftDiscarded.actions, () => false, "discard"));
assert.equal(existsSync(leftFolder), false);
assert.equal(existsSync(leftDiscarded.database), false);
assert.ok((await readdir(trash)).some((entry) => entry.startsWith("left-discarded-")));
let removeHost: (hostId: string) => Effect.Effect<void, RemoteWorkflowError> = () => Effect.void;
function localService(state: DefaultServer, options: Partial<ConstructorParameters<typeof LocalServers>[0]> = {}) {
  return new LocalServers({
    defaultServer: {
      state,
      owner: actions,
      restartApp: () => {
        restarts++;
      },
    },
    registryPath: join(userData, LOCAL_SERVERS_FILE),
    userDataRoot: join(userData, "local-servers"),
    agentRoot: join(home, "OpenBot", "Servers"),
    runtimeRoot: join(userData, "provider-runtimes"),
    cipher,
    remoteServers: original,
    command: { executable: process.execPath, args: [] },
    trash: async () => assert.fail("Unexpected child removal"),
    account: {
      accountId: () => user.id,
      accountPending: () => false,
      register: () => Effect.void,
      registerRetryAfterMs: () => null,
      credential: () => null,
      listMembers: () => Effect.succeed([]),
      remove: removeHost,
      apiOrigin: "https://example.invalid",
      requestAuthorized: () => Effect.die("Unexpected request"),
      downloadAuthorized: () => Effect.die("Unexpected download"),
      createServerClaim: () => Effect.die("Unexpected server claim"),
    },
    log: { info: () => undefined, warn: () => undefined },
    platform: process.platform,
    telemetryOff: () => false,
    ...options,
  });
}
const local = localService(before);
await runCauseEffect(local.load());
setLocalServerAvailable(() => !before.deleted);
const routes = { local: () => "desktop", remote: (id: string) => id };
assert.equal(await routeToServer(LOCAL_SERVER_ID, routes), "desktop");
await assert.rejects(runCauseEffect(local.delete(LOCAL_SERVER_ID)), /agents/u);
await runCauseEffect(team.activateAccount(other));
assert.throws(() => team.assertDefaultServerOwner(other));
await runCauseEffect(team.activateAccount(owner));
permitted = true;
await assert.rejects(runCauseEffect(local.delete(LOCAL_SERVER_ID, "device")));
assert.equal(before.deleted, false);
let deletionChecks = 0;
await assert.rejects(
  runCauseEffect(before.request({ ...actions, busy: () => ++deletionChecks === 2 }, () => false)),
  /agents/u,
);
await Promise.all([
  runCauseEffect(team.setEnabledOnLaunch(published.serverId, true)),
  runCauseEffect(local.delete(LOCAL_SERVER_ID)),
]);
const lateMember = {
  membershipId: "late",
  email: "late@example.invalid",
  name: null,
  avatarUrl: null,
  role: "member" as const,
  status: "active" as const,
  createdAt: now,
};
await assert.rejects(
  runCauseEffect(team.syncRemoteDirectory(published.serverId, [lateMember])),
  /no longer the active/u,
);
await assert.rejects(runCauseEffect(local.delete(LOCAL_SERVER_ID)));
assert.equal(restarts, 1);
await assert.rejects(routeToServer(LOCAL_SERVER_ID, routes));
assert.equal(await routeToServer("joined", routes), "joined");
assert.equal(moved.size, 0);
await runCauseEffect(local.stop());
await runCauseEffect(original.stop());
database.close();
await rename(replaced, join(root, "previous-mailbox"));
await writeFile(replaced, "new");
const first = desktop();
await runCauseEffect(first.load());
assert.equal(first.deleted, true);
assert.equal(first.cleanupPending, false);
assert.equal(failures, 0);
assert.equal(moved.size, 0);
assert.ok(!existsSync(databasePath));
assert.ok(!existsSync(join(userData, TEAM_STORE_FILE)));
assert.ok(!existsSync(history));
assert.ok(!existsSync(studioHistory));
assert.ok(!existsSync(join(userData, credentialsFile)));
assert.equal(await readFile(replaced, "utf8"), "new");
assert.ok(!existsSync(workspaceFile));
assert.equal(await readFile(shared, "utf8"), "shared");
assert.equal(await readFile(join(childData, "openbot.db"), "utf8"), "child");
await runCauseEffect(first.removeFromAccount("other", () => assert.fail("Wrong account")));
await assert.rejects(
  runCauseEffect(
    first.removeFromAccount("owner", () => Effect.fail(new RemoteWorkflowError({ cause: new Error("Offline") }))),
  ),
);
const second = desktop();
await runCauseEffect(second.load());
assert.equal(second.removedHostId, published.serverId);
await runCauseEffect(
  second.removeFromAccount("owner", (id) => {
    assert.equal(id, published.serverId);
    return Effect.void;
  }),
);
assert.equal(moved.size, 0);
assert.ok(!existsSync(databasePath));
const third = desktop();
await runCauseEffect(third.load());
assert.equal(third.removedHostId, null);
assert.equal(third.deleted, true);
assert.equal(third.cleanupPending, false);
const empty = manager(third);
await runCauseEffect(empty.initialize());
assert.deepEqual(empty.list(), []);
await assert.rejects(runCauseEffect(empty.select(LOCAL_SERVER_ID)));
await runCauseEffect(empty.stop());
const store = new RemoteServerStore({ path: file, cipher, defaultServerDeleted: true });
await runCauseEffect(store.load());
for (const id of ["joined", "member", "changed", "child"]) {
  await runCauseEffect(
    store.attachLocal({
      id,
      name: id,
      apiUrl: "http://127.0.0.1:0",
      username: "test",
      encryptedToken: "",
      publicKey: id === "changed" ? "new-key" : id,
      fingerprint: fingerprint(id),
      remoteDesktopAvailable: false,
      role: id === "member" ? "member" : "owner",
    }),
  );
}
const after = manager(third);
await runCauseEffect(after.initialize());
assert.equal(after.list().find((server) => server.active)?.id, "joined");
assert.equal(after.mobileConnectHost(), null);
await runCauseEffect(after.remove("joined"));
after.setRegisteredThisComputerServers(["member", "changed"]);
assert.equal(after.activeServerId, "member");
assert.equal(after.mobileConnectHost(), null);
await runCauseEffect(after.remove("member"));
assert.equal(after.activeServerId, "changed");
assert.equal(after.mobileConnectHost(), null);
await runCauseEffect(after.remove("changed"));
assert.equal(after.list().find((server) => server.active)?.id, "child");
assert.equal(after.mobileConnectHost(), null);
after.setRegisteredThisComputerServers(["child"]);
assert.deepEqual(after.mobileConnectHost(), { hostId: "child", fingerprint: fingerprint("child") });
assert.equal(after.list()[0]?.mobileConnectAvailable, true);
after.setRegisteredThisComputerServers([]);
assert.equal(after.mobileConnectHost(), null);
await runCauseEffect(after.detachLocalServer("child", true));
assert.deepEqual(after.list(), []);
await runCauseEffect(after.stop());
const recovered = localService(third);
user = other;
assert.equal(recovered.recoveryAvailable(), false);
await assert.rejects(runCauseEffect(recovered.recoverDefault("restore")));
await assert.rejects(runCauseEffect(recovered.recoverDefault("discard")));
user = owner;
assert.equal(recovered.recoveryAvailable(), true);
permitted = false;
await assert.rejects(runCauseEffect(recovered.recoverDefault("restore")), /agents/u);
permitted = true;
const replacement = new OpenBotDatabase(userData);
await runCauseEffect(replacement.initialize());
replacement.close();
const replacementBytes = await readFile(databasePath);
await assert.rejects(runCauseEffect(recovered.recoverDefault("restore")), /restore/u);
now += 31 * 86400000;
const conflict = desktop();
await runCauseEffect(conflict.load());
assert.ok(conflict.recoveryAvailable(owner.id));
assert.equal(moved.size, 0);
assert.deepEqual(await readFile(databasePath), replacementBytes);
assert.ok(!existsSync(workspaceFile));
for (const suffix of ["", "-wal", "-shm"]) {
  const path = databasePath + suffix;
  if (existsSync(path)) await rename(path, join(root, `replacement${suffix}`));
}
const cleared = desktop();
await runCauseEffect(cleared.load());
assert.ok(cleared.recoveryAvailable(owner.id));
let checks = 0;
const interrupted = { ...actions, busy: () => ++checks === 3 };
await assert.rejects(runCauseEffect(cleared.recover(interrupted, () => false, "restore")), /agents/u);
assert.ok(existsSync(workspaceFile));
const resume = desktop();
await runCauseEffect(resume.load());
assert.ok(resume.recoveryAvailable(owner.id));
const retryRestore = localService(resume);
await runCauseEffect(retryRestore.recoverDefault("restore"));
assert.equal(restarts, 2);
assert.equal(retryRestore.recoveryAvailable(), false);
await runCauseEffect(retryRestore.stop());
await runCauseEffect(recovered.stop());
const restored = desktop();
await runCauseEffect(restored.load());
assert.equal(restored.deleted, false);
assert.ok(restored.shouldRegister(owner.id, published.serverId));
assert.ok(!restored.shouldRegister(other.id, published.serverId));
await runCauseEffect(restored.registered(published.serverId));
assert.equal(await readFile(workspaceFile, "utf8"), "agent file");
assert.equal(await readFile(shared, "utf8"), "shared");
const restoredCredentials = new MessagingCredentialStore(join(userData, credentialsFile), cipher);
await runCauseEffect(restoredCredentials.load());
assert.equal(restoredCredentials.status("chat"), "saved");
assert.equal(await readFile(history, "utf8"), "conversation");
assert.ok(existsSync(studioHistory));
const verification = spawnSync(process.execPath, [import.meta.filename, "verify", basename(root), agent.id], {
  encoding: "utf8",
});
assert.equal(verification.status, 0, verification.stderr);
const restoredTeam = new TeamStore(join(userData, TEAM_STORE_FILE));
await runCauseEffect(restoredTeam.initialize());
await runCauseEffect(restoredTeam.activateAccount(owner));
assert.equal(restoredTeam.getIdentity()?.serverId, published.serverId);
assert.equal(restoredTeam.getIdentity()?.enabledOnLaunch, true);
await runCauseEffect(restored.request({ ...actions, team: restoredTeam }, () => false));
const retained = desktop();
await runCauseEffect(retained.load());
now += 29 * 86400000;
const day29 = desktop();
await runCauseEffect(day29.load());
assert.ok(day29.recoveryAvailable(owner.id));
now += 86400000;
const expired = desktop();
await runCauseEffect(expired.load());
assert.equal(expired.recoveryAvailable(owner.id), false);
assert.equal(expired.cleanupPending, true);
assert.equal(failures, 1);
failDatabaseTrash = false;
const retried = desktop();
await runCauseEffect(retried.load());
assert.equal(retried.cleanupPending, false);
assert.equal(retried.recoveryAvailable(owner.id), false);
for (const name of ["openbot.db", credentialsFile, "provider-handoffs"])
  assert.ok([...moved.keys()].some((path) => basename(path) === name));
assert.equal(await readFile(join(childData, "openbot.db"), "utf8"), "child");
assert.equal(await readFile(shared, "utf8"), "shared");
const standalone = join(root, "standalone");
await mkdir(standalone);
const standaloneDb = join(standalone, "openbot.db");
await writeFile(standaloneDb, "standalone");
const offlineTeam = new TeamStore(join(standalone, TEAM_STORE_FILE));
await runCauseEffect(offlineTeam.initialize());
const standaloneActions = { ...actions, team: offlineTeam, agents: () => [] };
let trashUnavailable = true;
let expiryWarnings = 0;
const fresh = () =>
  new DefaultServer({
    home,
    userData: standalone,
    now: () => now,
    serverFiles: [],
    trash: async (path) => {
      if (trashUnavailable) throw new Error("Trash unavailable");
      await rename(path, join(trash, "discarded"));
    },
    warn: () => {
      expiryWarnings++;
    },
  });
const blockedArchive = fresh();
await runCauseEffect(blockedArchive.request(standaloneActions, () => false));
const marker = JSON.parse(await readFile(join(standalone, "openbot-default-server-deleted-v1.json"), "utf8"));
const obstruction = join(standalone, `.openbot-recovery-${marker.recovery.id}`);
await writeFile(obstruction, "occupied");
const partial = fresh();
await runCauseEffect(partial.load());
assert.ok(partial.cleanupPending);
assert.ok(partial.recoveryAvailable(owner.id));
await assert.rejects(runCauseEffect(partial.recover(standaloneActions, () => false, "restore")));
await rename(obstruction, join(standalone, "moved-obstruction"));
now += 31 * 86400000;
const unblocked = fresh();
await runCauseEffect(unblocked.load());
assert.ok(unblocked.recoveryAvailable(owner.id));
await runCauseEffect(unblocked.recover(standaloneActions, () => false, "restore"));
assert.equal(await readFile(standaloneDb, "utf8"), "standalone");
assert.equal(expiryWarnings, 1);
expiryWarnings = 0;
const reopenedTeam = new TeamStore(join(standalone, TEAM_STORE_FILE));
await runCauseEffect(reopenedTeam.initialize());
const added = fresh();
await runCauseEffect(added.request({ ...standaloneActions, team: reopenedTeam }, () => false));
const archived = fresh();
await runCauseEffect(archived.load());
await writeFile(standaloneDb, "second database");
now += 30 * 86400000;
const removed = fresh();
await runCauseEffect(removed.load());
assert.equal(expiryWarnings, 1);
assert.equal(removed.cleanupPending, false);
assert.ok(removed.recoveryAvailable(owner.id));
await assert.rejects(runCauseEffect(removed.recover(standaloneActions, () => false, "discard")), /try again/u);
assert.equal(removed.recoveryAvailable(owner.id), false);
assert.equal(removed.cleanupPending, true);
trashUnavailable = false;
const discarded = fresh();
await runCauseEffect(discarded.load());
assert.equal(await readFile(join(trash, "discarded"), "utf8"), "standalone");
assert.equal(await readFile(standaloneDb, "utf8"), "second database");
assert.equal(expiryWarnings, 1);
assert.equal(discarded.deleted, true);
assert.equal(discarded.recoveryAvailable(owner.id), false);
await assert.rejects(runCauseEffect(discarded.recover(standaloneActions, () => false, "restore")));
const sharedProfile = join(root, "shared-profile");
await mkdir(sharedProfile);
const sharedDb = join(sharedProfile, "openbot.db");
await writeFile(sharedDb, "both accounts");
async function sharedDesktop() {
  const state = new DefaultServer({
    home,
    now: () => now,
    userData: sharedProfile,
    serverFiles: [],
    trash: async () => assert.fail("Unexpected trash"),
    warn: (cause) => assert.fail(String(cause)),
  });
  await runCauseEffect(state.load());
  const workspace = state.deleted ? join(sharedProfile, "desktop-client") : sharedProfile;
  const sharedTeam = new TeamStore(join(workspace, TEAM_STORE_FILE));
  await runCauseEffect(sharedTeam.initialize());
  await runCauseEffect(sharedTeam.activateAccount(user));
  const list = new RemoteServerStore({
    path: join(sharedProfile, "servers.json"),
    cipher,
    defaultServerDeleted: state.deleted,
    leftHost: (accountId) => sharedTeam.leftHost(accountId),
  });
  list.openAccount(user.id);
  const service = localService(state, {
    registryPath: join(sharedProfile, LOCAL_SERVERS_FILE),
    defaultServer: {
      state,
      owner: { ...actions, team: sharedTeam, agents: () => [] },
      restartApp: () => {
        restarts++;
      },
    },
  });
  await runCauseEffect(service.load());
  return { team: sharedTeam, state, list, service };
}
user = owner;
const firstOwner = await sharedDesktop();
const firstHost = await runCauseEffect(firstOwner.team.configureWithAccount("First server", owner));
assert.equal(firstOwner.team.sharedWithAnotherAccount, false);
user = other;
const leaving = await sharedDesktop();
const secondHost = await runCauseEffect(leaving.team.configureWithAccount("Second server", other));
assert.equal(leaving.team.sharedWithAnotherAccount, true);
const sharedManager = new RemoteServerManager(join(sharedProfile, "servers.json"), cipher, account, {
  localServerShared: () => leaving.team.sharedWithAnotherAccount,
});
await runCauseEffect(sharedManager.initialize());
assert.equal(sharedManager.list()[0]?.sharedWithAnotherAccount, true);
await runCauseEffect(sharedManager.stop());
restarts = 0;
permitted = false;
await assert.rejects(runCauseEffect(leaving.service.delete(LOCAL_SERVER_ID)), /agents/u);
assert.equal(leaving.team.getIdentity()?.serverId, secondHost.serverId);
permitted = true;
await runCauseEffect(leaving.service.delete(LOCAL_SERVER_ID));
assert.equal(restarts, 1);
const offlineRemovals: string[] = [];
removeHost = (hostId) => {
  offlineRemovals.push(hostId);
  return Effect.fail(new RemoteWorkflowError({ cause: new Error("Offline") }));
};
const left = await sharedDesktop();
assert.equal(left.state.deleted, false);
assert.equal(await readFile(sharedDb, "utf8"), "both accounts");
assert.equal(left.team.getIdentity(), null);
assert.equal(left.list.localServerGone, true);
assert.equal(left.list.activeServerId, "");
assert.equal(left.service.leftDefault(), true);
assert.equal(left.service.recoveryAvailable(), false);
await runCauseEffect(left.service.accountChanged());
assert.ok(offlineRemovals.length > 0);
assert.ok(offlineRemovals.every((id) => id === secondHost.serverId));
assert.equal(left.team.leftHost(other.id)?.serverId, secondHost.serverId);
const removals: string[] = [];
removeHost = (hostId) => {
  removals.push(hostId);
  return Effect.void;
};
user = owner;
const stays = await sharedDesktop();
assert.equal(stays.team.getIdentity()?.serverId, firstHost.serverId);
assert.equal(stays.list.localServerGone, false);
assert.equal(stays.list.activeServerId, LOCAL_SERVER_ID);
stays.list.openAccount(other.id);
assert.equal(stays.list.localServerGone, true);
stays.list.openAccount(owner.id);
assert.equal(stays.list.localServerGone, false);
await runCauseEffect(stays.service.accountChanged());
assert.deepEqual(removals, [], "another account must not remove the server that this account left");
user = other;
const online = await sharedDesktop();
await runCauseEffect(online.service.accountChanged());
assert.deepEqual([...new Set(removals)], [secondHost.serverId]);
assert.equal(online.team.leftHost(other.id)?.serverId, null);
await runCauseEffect(online.service.recoverDefault("restore"));
assert.equal(restarts, 2);
const rejoined = await sharedDesktop();
assert.equal(rejoined.list.localServerGone, false);
assert.deepEqual(rejoined.team.getIdentity(), secondHost, "a restored server must keep its identity");
assert.ok(rejoined.state.shouldRegister(other.id, secondHost.serverId));
assert.equal(rejoined.state.deleted, false);
user = owner;
const beside = await sharedDesktop();
assert.equal(beside.team.sharedWithAnotherAccount, true, "a restored account must keep its data safe");
await runCauseEffect(beside.service.delete(LOCAL_SERVER_ID));
const ownerLeft = await sharedDesktop();
await runCauseEffect(ownerLeft.service.recoverDefault("restore"));
const bothRestored = await sharedDesktop();
assert.ok(bothRestored.state.shouldRegister(owner.id, firstHost.serverId));
assert.ok(bothRestored.state.shouldRegister(other.id, secondHost.serverId), "each restored server must register again");
await runCauseEffect(bothRestored.state.registered(firstHost.serverId));
user = other;
const again = await sharedDesktop();
assert.ok(!again.state.shouldRegister(owner.id, firstHost.serverId));
assert.ok(again.state.shouldRegister(other.id, secondHost.serverId));
await runCauseEffect(again.service.delete(LOCAL_SERVER_ID));
removals.length = 0;
user = owner;
const last = await sharedDesktop();
await runCauseEffect(last.service.delete(LOCAL_SERVER_ID));
const gone = await sharedDesktop();
assert.equal(gone.state.deleted, true);
assert.equal(existsSync(sharedDb), false);
user = other;
const goneForOther = await sharedDesktop();
assert.equal(goneForOther.state.leftHost(other.id)?.serverId, secondHost.serverId);
await runCauseEffect(goneForOther.service.accountChanged());
assert.deepEqual(removals, [secondHost.serverId], "a full deletion must keep the removal that still waits");
assert.equal(goneForOther.state.leftHost(other.id), null);
user = owner;
const goneForOwner = await sharedDesktop();
await runCauseEffect(goneForOwner.service.recoverDefault("restore"));
assert.equal(await readFile(sharedDb, "utf8"), "both accounts");
const returned = await sharedDesktop();
assert.equal(returned.team.getIdentity()?.serverId, firstHost.serverId);
assert.notEqual(returned.team.leftHost(other.id), null);
const sharedTeamFile = join(sharedProfile, TEAM_STORE_FILE);
const olderRelease = JSON.parse(await readFile(sharedTeamFile, "utf8"));
olderRelease.hosts.push(olderRelease.leftHosts[0].host);
await writeFile(sharedTeamFile, JSON.stringify(olderRelease));
user = other;
const upgraded = await sharedDesktop();
assert.equal(upgraded.team.leftHost(other.id), null);
assert.equal(upgraded.team.getIdentity()?.serverId, secondHost.serverId);
for (const { service } of [
  firstOwner,
  leaving,
  left,
  stays,
  online,
  rejoined,
  beside,
  ownerLeft,
  bothRestored,
  again,
  last,
  gone,
  goneForOther,
  goneForOwner,
  returned,
  upgraded,
])
  await runCauseEffect(service.stop());
const accountServersFile = join(root, "account-servers.json");
const addressServer = {
  id: "office",
  name: "office",
  apiUrl: "https://office.invalid",
  username: "person",
  encryptedToken: "",
  fingerprint: fingerprint("office"),
  remoteDesktopAvailable: false,
  role: "member" as const,
};
const joinedServer = (id: string) => ({
  id,
  name: id,
  apiUrl: "",
  username: "",
  encryptedToken: "",
  publicKey: `key-${id}`,
  fingerprint: fingerprint(`key-${id}`),
  remoteDesktopAvailable: false,
  role: "member" as const,
  transport: "webrtc-v2" as const,
});
await writeFile(
  accountServersFile,
  JSON.stringify({
    version: 2,
    activeServerId: "a-2",
    servers: [addressServer, joinedServer("a-2"), joinedServer("a-1")],
  }),
);
let signedInAccount = "account-a";
let savedAccounts: Set<string> | null = new Set(["account-b"]);
async function openAccountServers() {
  const servers = new RemoteServerManager(accountServersFile, cipher, {
    ...account,
    getAccountId: () => signedInAccount,
    savedAccountIds: () => savedAccounts,
  });
  await runCauseEffect(servers.initialize());
  return servers;
}
function changeAccount(servers: RemoteServerManager, accountId: string) {
  savedAccounts = new Set(["account-a", "account-b"].filter((id) => id !== accountId));
  signedInAccount = accountId;
  servers.openSignedInAccount();
}
function serversOf(servers: RemoteServerManager) {
  return servers
    .list()
    .map((server) => server.id)
    .join();
}
const accountServers = await openAccountServers();
assert.equal(accountServers.activeServerId, "a-2");
const serversOfA = serversOf(accountServers);
assert.ok(serversOfA.endsWith("a-2,a-1"), serversOfA);
changeAccount(accountServers, "account-b");
assert.equal(accountServers.activeServerId, LOCAL_SERVER_ID);
assert.ok(!serversOf(accountServers).includes("a-"), "a second account must not see the servers of the first");
assert.ok(serversOf(accountServers).includes("office"), "a server with an address must stay for all accounts");
await runCauseEffect(accountServers.stop());
const restartedAccountServers = await openAccountServers();
assert.ok(!serversOf(restartedAccountServers).includes("a-"));
changeAccount(restartedAccountServers, "account-a");
assert.equal(serversOf(restartedAccountServers), serversOfA, "the server order must survive a switch and a restart");
assert.equal(restartedAccountServers.activeServerId, "a-2");
savedAccounts = null;
signedInAccount = "account-b";
restartedAccountServers.openSignedInAccount();
signedInAccount = "account-a";
restartedAccountServers.openSignedInAccount();
assert.equal(serversOf(restartedAccountServers), serversOfA, "an unknown account list must not delete servers");
await runCauseEffect(restartedAccountServers.stop());
const accountStore = new RemoteServerStore({ path: accountServersFile, cipher });
await runCauseEffect(accountStore.load());
assert.equal(accountStore.accountId, "account-a");
assert.equal(accountStore.require("a-1").publicKey, "key-a-1", "the pinned host key must survive a switch");
const sharingSaved = runCauseEffect(accountStore.setComputerSharing("a-1", "ask", ["agent-1"]));
accountStore.openAccount("account-b");
await Promise.all([sharingSaved, runCauseEffect(accountStore.persist())]);
assert.equal(accountStore.computerSharing("a-1"), null, "computer sharing must not move to another account");
assert.deepEqual(accountStore.computerUnattended("a-1"), [], "the agents of computer sharing must not move either");
await runCauseEffect(accountStore.load());
accountStore.openAccount("account-a");
assert.equal(accountStore.computerSharing("a-1"), "ask", "a switch during a write must keep computer sharing");
assert.deepEqual(
  accountStore.computerUnattended("a-1"),
  ["agent-1"],
  "a switch during a write must keep the agents of computer sharing",
);
await runCauseEffect(accountStore.setComputerSharing("a-1", null, ["agent-1"]));
assert.deepEqual(accountStore.computerUnattended("a-1"), [], "sharing off must delete the agents of computer sharing");
await runCauseEffect(accountStore.setComputerSharing("a-1", "ask", []));
assert.deepEqual(accountStore.computerUnattended("a-1"), [], "a new share must start with no agents");
await runCauseEffect(accountStore.setComputerSharing(addressServer.id, "ask", ["agent-1"]));
accountStore.openAccount("account-b");
assert.deepEqual(
  accountStore.computerUnattended(addressServer.id),
  ["agent-1"],
  "a server with an address keeps the choice of this computer for each account",
);
await runCauseEffect(accountStore.setComputerSharing(addressServer.id, null, []));
accountStore.openAccount("account-a");
assert.equal(accountStore.computerSharing(addressServer.id), null, "a switch back must not turn sharing on again");
assert.deepEqual(
  accountStore.computerUnattended(addressServer.id),
  [],
  "a switch back must not give the computer to the agents again",
);
accountStore.openAccount("account-b");
accountStore.keepAccounts(new Set());
accountStore.openAccount("account-a");
assert.ok(!accountStore.has("a-1"), "a removed account must not keep its servers");

await writeFile(
  join(out, "report.json"),
  JSON.stringify(
    {
      passed: true,
      restoredAgent: true,
      lateDirectorySyncBlocked: true,
      restoredMessagingCredentials: true,
      restoredProviderHistory: true,
      interruptedRestore: true,
      restoreConflictSurvivedExpiry: true,
      incompleteArchiveSurvivedExpiry: true,
      replacementKeptAfterDiscard: true,
      manualDiscard: true,
      leftAgentFolder: true,
      retentionDays: 30,
      restarts,
      moved: moved.size,
      retried: failures,
      remainingServers: after.list().length,
      serversPerAccount: true,
      automaticServerName: true,
    },
    null,
    2,
  ),
);
