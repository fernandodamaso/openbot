import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  DEFAULT_RETENTION_POLICY,
  decodeRetentionPolicy,
  decodeRetentionPreview,
  type RetentionPolicy,
} from "@openbot/contracts/ipc";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  RETENTION_CAPABILITY,
  RETENTION_CODECS,
  RETENTION_ROUTES,
} from "@openbot/contracts/team-protocol/retention-v1";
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
import { createRetentionPolicyStore, retentionSetting } from "../src/main/retention-policy-store";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { idleAgentBrowser, idleTeamBrowser } from "./provider-fakes/host";
import { createTeamApiCall, login, record } from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/retention-routes-e2e");
const HOST_VERSION = "1.0.0";
const OWNER = { username: "owner-user", password: "owner-password-123" };
const MEMBER = { username: "member-user", password: "member-password-123" };
const root = await mkdtemp(join(tmpdir(), "openbot-retention-routes-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const policyFile = join(userData, "openbot-retention-v1.json");
mkdirSync(userData, { recursive: true });
mkdirSync(home, { recursive: true });

stubElectron("retention-electron-boundary", HOST_VERSION);

const { TeamApiServer } = await import("../src/main/team-api-server");
const { TeamStore } = await import("../src/main/team-store");

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };
const step = makeStep(report.steps);

const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
const policies = createRetentionPolicyStore(policyFile);
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  sidebarLayout: sidebar,
  retention: { policy: () => policies.get(), savedFiles: () => new Set(), filesDeleted: () => {} },
});
await runCauseEffect(sidebar.initialize());
await runCauseEffect(team.initialize());
await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
await runCauseEffect(store.initialize());
await runCauseEffect(mailbox.initialize());
await runCauseEffect(policies.load());

function hostServer(withRetention: boolean) {
  return new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: idleTeamBrowser,
    sidebarLayout: sidebar,
    appVersion: HOST_VERSION,
    admin: withRetention ? { retention: retentionSetting(policies, agents) } : {},
  });
}

const server = hostServer(true);
const oldServer = hostServer(false);
const port = await Effect.runPromise(server.start());

const callHost = (hostPort: number) =>
  createTeamApiCall({ port: () => hostPort, version: HOST_VERSION, protocol: TEAM_PROTOCOL_V10 });
const call = callHost(port);

async function retention(path: string, token: string, body: unknown, host = call) {
  const codec = RETENTION_CODECS.get(path);
  assert.ok(codec);
  const response = await host("POST", path, { token, body: codec.request(body) });
  return { status: response.status, body: codec.response(response.status, response.body) };
}

try {
  const owner = await login(call, OWNER);
  const invite = await runCauseEffect(team.createInvite("member"));
  await call("POST", TEAM_API_ROUTES.join.server, { body: { inviteToken: invite.token, ...MEMBER } });
  const member = await login(call, MEMBER);
  const policy: RetentionPolicy = {
    enabled: true,
    kinds: ["threads", "runs"],
    archiveDays: 21,
    deleteDays: 45,
    files: true,
  };

  await step("The host starts with cleanup off", async () => {
    const response = await retention(RETENTION_ROUTES.settings, owner, {});
    assert.equal(response.status, 200);
    assert.deepEqual(decodeRetentionPolicy(response.body), DEFAULT_RETENTION_POLICY);
  });

  await step("An owner previews and saves the policy, and it survives a reload", async () => {
    const counted = await retention(RETENTION_ROUTES.preview, owner, policy);
    assert.equal(counted.status, 200);
    assert.equal(decodeRetentionPreview(counted.body).delete.threads, 0);
    assert.equal(policies.get().enabled, false, "A preview saves nothing.");
    const saved = await retention(RETENTION_ROUTES.update, owner, policy);
    assert.deepEqual(decodeRetentionPolicy(saved.body), policy);
    const reloaded = createRetentionPolicyStore(policyFile);
    await runCauseEffect(reloaded.load());
    assert.deepEqual(reloaded.get(), policy);
  });

  await step("A member cannot read, preview or change it", async () => {
    for (const path of Object.values(RETENTION_ROUTES)) {
      const response = await call("POST", path, {
        token: member,
        body: path === RETENTION_ROUTES.settings ? {} : policy,
      });
      assert.equal(response.status, 403);
      assert.equal(record(response.body, "answer").error, sourceText("error.team.adminRequired"));
    }
    assert.deepEqual(policies.get(), policy);
  });

  await step("The host refuses unsafe values and keeps the saved policy", async () => {
    for (const body of [
      { ...policy, deleteDays: 21 },
      { ...policy, deleteDays: 0 },
      { ...policy, archiveDays: 1.5 },
      { ...policy, deleteDays: 100_000 },
      { ...policy, kinds: [] },
      { ...policy, kinds: ["everything"] },
      { ...policy, kinds: ["memories"] },
      { ...policy, enabled: "yes" },
      {},
    ]) {
      const response = await call("POST", RETENTION_ROUTES.update, { token: owner, body });
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(policies.get(), policy);
  });

  await step("A damaged policy file turns cleanup off", async () => {
    for (const content of ["{", "{}", JSON.stringify({ version: 1, ...policy, deleteDays: 1 })]) {
      const path = join(root, "damaged.json");
      writeFileSync(path, content);
      const damaged = createRetentionPolicyStore(path);
      await runCauseEffect(damaged.load());
      assert.equal(damaged.get().enabled, false);
    }
  });

  await step("Only a host with the setting offers the capability, and an older client is refused", async () => {
    const current = await call("GET", TEAM_API_ROUTES.compatibility);
    assert.ok(JSON.stringify(current.body).includes(RETENTION_CAPABILITY));
    const older = await call("POST", RETENTION_ROUTES.settings, {
      token: owner,
      body: {},
      protocol: TEAM_PROTOCOL_V9,
    });
    assert.equal(older.status, 400);
    const oldCall = callHost(await Effect.runPromise(oldServer.start()));
    const old = await oldCall("GET", TEAM_API_ROUTES.compatibility);
    assert.equal(JSON.stringify(old.body).includes(RETENTION_CAPABILITY), false);
    const refused = await retention(RETENTION_ROUTES.settings, await login(oldCall, OWNER), {}, oldCall);
    assert.equal(refused.status, 400);
  });
  report.passed = true;
} finally {
  await Effect.runPromise(server.stop()).catch(() => undefined);
  await Effect.runPromise(oldServer.stop()).catch(() => undefined);
  await runCauseEffect(agents.stop()).catch(() => undefined);
  database.close();
  await rm(root, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
}
process.exit(report.passed ? 0 : 1);
