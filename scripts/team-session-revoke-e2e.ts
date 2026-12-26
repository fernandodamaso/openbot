import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInviteUrl, parseInviteUrl } from "@openbot/contracts/invite-links";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  TEAM_PROTOCOL_V1_WEBSOCKET,
  TEAM_PROTOCOL_V7,
  TEAM_PROTOCOL_V7_CAPABILITIES,
} from "@openbot/contracts/team-protocol";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { AgentService } from "../src/backend/agent-service";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { SidebarLayoutStore } from "../src/backend/sidebar-layout-store";
import type { TeamApiBrowser, TeamApiOptions } from "../src/main/team-api/dependencies";
import { type E2eStep, makeStep } from "./e2e-report";
import { stubElectron } from "./electron-stub";
import { idleAgentBrowser, idleTeamBrowser } from "./provider-fakes/host";
import { createTeamApiCall, login, record, text } from "./team-api-test-client";

const OUT = resolve(import.meta.dirname, "../.openbot-build/team-session-revoke-e2e");
const HOST_VERSION = "0.0.0-e2e";
const OWNER = { username: "owner-user", password: "owner-password-123" };
const MEMBER = { username: "member-user", password: "member-password-123" };
const STEP_DEADLINE_MS = 30_000;

type HostMessage =
  | { type: "ready"; port: number }
  | { type: "revoked"; sessionId: string }
  | { type: "released"; sessionId: string };
const HOST_LINE = "team-revoke-host ";

async function runHost(root: string, configure: boolean): Promise<void> {
  stubElectron("team-revoke-electron-boundary", HOST_VERSION);
  const { TeamApiServer } = await import("../src/main/team-api-server");
  const { TeamStore } = await import("../src/main/team-store");

  const teamBrowser: TeamApiBrowser = {
    ...idleTeamBrowser,
    releaseUserControlHeldBy: (holder) => {
      if (holder.kind === "session") send({ type: "released", sessionId: holder.sessionId });
    },
  };
  const send = (message: HostMessage) => process.stdout.write(`${HOST_LINE}${JSON.stringify(message)}\n`);

  const userData = join(root, "user-data");
  const database = new OpenBotDatabase(userData);
  const agentStore = new AgentStore(userData, join(root, "home"), database);
  const mailbox = new MailboxStore(userData, agentStore.sharedRoot, agentStore.database);
  const sidebar = new SidebarLayoutStore(join(userData, "sidebar-layout.json"));
  const team = new TeamStore(join(userData, "openbot-team-server-v2.json"));
  await runCauseEffect(sidebar.initialize());
  await runCauseEffect(agentStore.initialize());
  await runCauseEffect(mailbox.initialize());
  await runCauseEffect(team.initialize());
  if (configure) await runCauseEffect(team.configure("E2E Host", OWNER.username, OWNER.password));
  const agents = new AgentService({ store: agentStore, mailbox, browser: idleAgentBrowser, sidebarLayout: sidebar });
  let port = 0;
  const createInvite: TeamApiOptions["createInvite"] = (input) =>
    Effect.gen(function* () {
      const identity = team.getIdentity();
      assert.ok(identity, "The host has no identity.");
      const invite = yield* team.createInvite(
        input.role,
        input.email,
        input.permanent === undefined ? {} : { permanent: input.permanent },
      );
      return {
        id: invite.id,
        role: input.role,
        expiresAt: invite.expiresAt,
        usedAt: null,
        inviteUrl: createInviteUrl(
          {
            apiUrl: `http://localhost:${port}`,
            serverId: identity.serverId,
            fingerprint: identity.fingerprint,
            token: invite.token,
          },
          { allowLocalDevelopmentApiUrl: true },
        ),
        email: invite.email,
        permanent: invite.permanent,
        useCount: invite.useCount,
      };
    });
  const server = new TeamApiServer({
    store: team,
    agents,
    mailbox,
    browser: teamBrowser,
    sidebarLayout: sidebar,
    appVersion: HOST_VERSION,
    createInvite,
    onSessionRevoked: (sessionId) => Effect.sync(() => send({ type: "revoked", sessionId })),
  });
  port = await Effect.runPromise(server.start());
  send({ type: "ready", port });
  await Bun.stdin.text();
  await Effect.runPromise(server.stop());
  await runCauseEffect(agents.stop());
  database.close();
}

if (process.argv[2] === "--host") {
  const root = process.argv[3];
  assert.ok(root, "The host needs a profile directory.");
  await runHost(root, process.argv[4] === "--configure");
  process.exit(0);
}

const report: { passed: boolean; steps: E2eStep[] } = { passed: false, steps: [] };
const step = makeStep(report.steps, { deadlineMs: STEP_DEADLINE_MS });

function decodeHostLine(line: string): HostMessage | null {
  if (!line.startsWith(HOST_LINE)) return null;
  const value = record(JSON.parse(line.slice(HOST_LINE.length)), "host line");
  if (value.type === "ready" && typeof value.port === "number") return { type: "ready", port: value.port };
  if (value.type === "revoked") return { type: "revoked", sessionId: text(value.sessionId, "session id") };
  if (value.type === "released") return { type: "released", sessionId: text(value.sessionId, "session id") };
  throw new Error(`Unknown host line: ${line}`);
}

function assertRefused(response: Awaited<ReturnType<typeof call>>, reason: string, label: string): void {
  assert.equal(response.status, 400, label);
  assert.equal(record(response.body, label).error, reason, label);
}

const root = await mkdtemp(join(tmpdir(), "openbot-team-revoke-"));
let host: { process: Bun.Subprocess<"pipe", "pipe", "inherit">; exited: Promise<number> } | null = null;
let port = 0;
const sockets: WebSocket[] = [];
const revokedForGateway: string[] = [];
const revokedWaiters: ((sessionId: string) => void)[] = [];
const releasedSessions: string[] = [];
const releasedWaiters: ((sessionId: string) => void)[] = [];

async function startHost(configure: boolean): Promise<void> {
  const child = Bun.spawn([process.execPath, import.meta.path, "--host", root, ...(configure ? ["--configure"] : [])], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  host = { process: child, exited: child.exited };
  const ready = Promise.withResolvers<number>();
  void (async () => {
    let buffered = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      buffered += chunk;
      let end = buffered.indexOf("\n");
      while (end >= 0) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        end = buffered.indexOf("\n");
        const message = decodeHostLine(line);
        if (!message) process.stdout.write(`${line}\n`);
        else if (message.type === "ready") ready.resolve(message.port);
        else if (message.type === "released") {
          releasedSessions.push(message.sessionId);
          releasedWaiters.shift()?.(message.sessionId);
        } else {
          revokedForGateway.push(message.sessionId);
          revokedWaiters.shift()?.(message.sessionId);
        }
      }
    }
    ready.reject(new Error("The host process stopped before it listened."));
  })();
  port = await ready.promise;
}

async function stopHost(): Promise<void> {
  for (const socket of sockets.splice(0)) socket.close();
  if (!host) return;
  const { process: child, exited } = host;
  host = null;
  child.stdin.end();
  assert.equal(await exited, 0, "The host process did not stop cleanly.");
}

function nextRevokedForGateway(): Promise<string> {
  return new Promise((resolveRevoked) => revokedWaiters.push(resolveRevoked));
}

function nextReleasedSession(): Promise<string> {
  return new Promise((resolveReleased) => releasedWaiters.push(resolveReleased));
}

const call = createTeamApiCall({
  port: () => port,
  version: HOST_VERSION,
  protocol: TEAM_PROTOCOL_V7,
  capabilities: TEAM_PROTOCOL_V7_CAPABILITIES,
});

async function meStatus(token: string): Promise<number> {
  return (await call("GET", TEAM_API_ROUTES.me, { token })).status;
}

async function sessionIds(ownerToken: string): Promise<string[]> {
  const listed = await call("GET", TEAM_API_ROUTES.team.sessions, { token: ownerToken });
  assert.equal(listed.status, 200);
  assert.ok(Array.isArray(listed.body));
  return listed.body.map((session) => text(record(session, "session").id, "session id"));
}

async function loginDevice(ownerToken: string): Promise<{ token: string; sessionId: string }> {
  const before = new Set(await sessionIds(ownerToken));
  const token = await login(call, MEMBER);
  const added = (await sessionIds(ownerToken)).filter((id) => !before.has(id));
  assert.equal(added.length, 1, "Sign-in did not add exactly one session.");
  return { token, sessionId: added[0] ?? "" };
}

async function openEvents(token: string): Promise<{ closed: Promise<number>; close: () => void }> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${TEAM_API_ROUTES.events}`, [
    TEAM_PROTOCOL_V1_WEBSOCKET,
    `openbot-token.${token}`,
  ]);
  sockets.push(socket);
  const closed = new Promise<number>((resolveClose) =>
    socket.addEventListener("close", (event) => resolveClose(event.code), { once: true }),
  );
  await new Promise<void>((resolveOpen, reject) => {
    socket.addEventListener("open", () => resolveOpen(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The event socket did not open.")), { once: true });
  });
  return { closed, close: () => socket.close() };
}

async function inviteMember(ownerToken: string): Promise<{ id: string; token: string }> {
  const created = await call("POST", TEAM_API_ROUTES.team.invites, { token: ownerToken, body: { role: "member" } });
  assert.equal(created.status, 201, `Invite creation returned ${created.status}.`);
  const invite = record(created.body, "invite");
  const link = parseInviteUrl(text(invite.inviteUrl, "invite link"), { allowLocalDevelopmentApiUrl: true });
  assert.equal(new URL(link.apiUrl).port, String(port));
  return { id: text(invite.id, "invite id"), token: link.token };
}

try {
  await startHost(true);
  let ownerToken = await login(call, OWNER);

  const member = await step(
    "setup: a member joins by link and signs in on two devices",
    async () => {
      const invite = await inviteMember(ownerToken);
      const joined = await call("POST", TEAM_API_ROUTES.join.server, {
        body: { inviteToken: invite.token, ...MEMBER },
      });
      assert.equal(joined.status, 201);
      const id = text(record(record(joined.body, "join").member, "member").id, "member id");
      const laptop = await loginDevice(ownerToken);
      const phone = await loginDevice(ownerToken);
      assert.equal(await meStatus(laptop.token), 200);
      assert.equal(await meStatus(phone.token), 200);
      return { id, laptop, phone };
    },
    ({ id }) => ({ memberId: id, devices: 2 }),
  );
  const memberId = member.id;

  await step("client goes away: the last event socket of a session gives back its browser control", async () => {
    const phoneSession = member.phone.sessionId;
    const first = await openEvents(member.phone.token);
    const second = await openEvents(member.phone.token);
    first.close();
    await first.closed;
    const released = nextReleasedSession();
    second.close();
    await second.closed;
    assert.equal(await released, phoneSession, "The last socket did not give back the browser control.");
    const releases = releasedSessions.filter((sessionId) => sessionId === phoneSession).length;
    assert.equal(releases, 1, "A socket gave back the browser control while the session had another socket.");
    assert.equal(await meStatus(member.phone.token), 200, "Closing the sockets ended the session.");
    return { releases };
  });

  await step("revoke session: one device loses access at once, the other keeps it", async () => {
    const laptopSession = member.laptop.sessionId;
    const laptopEvents = (await openEvents(member.laptop.token)).closed;
    const memberAttempt = await call("DELETE", TEAM_API_ROUTES.team.session(laptopSession), {
      token: member.phone.token,
    });
    assert.equal(memberAttempt.status, 403, "A member without admin role revoked a session.");
    const gateway = nextRevokedForGateway();
    const revoked = await call("DELETE", TEAM_API_ROUTES.team.session(laptopSession), { token: ownerToken });
    assert.equal(revoked.status, 204);
    assert.equal(await laptopEvents, 1008, "The revoked device kept its event socket.");
    assert.equal(await meStatus(member.laptop.token), 401);
    assert.equal(await meStatus(member.phone.token), 200, "Revoking one session ended another.");
    assert.equal(await gateway, laptopSession, "The WebRTC gateway was not told to end the session.");
    assert.ok(!(await sessionIds(ownerToken)).includes(laptopSession), "A revoked session is listed.");
    return { revokedSession: laptopSession, memberRevokeStatus: memberAttempt.status, socketClose: 1008 };
  });

  const relogin = await step(
    "reconnect after revoke: the device signs in again with a new session",
    async () => {
      const device = await loginDevice(ownerToken);
      assert.notEqual(device.sessionId, member.laptop.sessionId);
      assert.equal(await meStatus(device.token), 200);
      const { closed: events } = await openEvents(device.token);
      return { token: device.token, events };
    },
    () => ({ signedIn: true, eventsOpen: true }),
  );

  const revokedInvite = await step(
    "revoke invitation: the link stops working before anyone joins",
    async () => {
      const invite = await inviteMember(ownerToken);
      const preview = await call("POST", TEAM_API_ROUTES.join.invitationPreview, {
        body: { inviteToken: invite.token },
      });
      assert.equal(preview.status, 200);
      const revoked = await call("DELETE", TEAM_API_ROUTES.team.invite(invite.id), { token: ownerToken });
      assert.equal(revoked.status, 204);
      const listed = await call("GET", TEAM_API_ROUTES.team.invites, { token: ownerToken });
      assert.ok(Array.isArray(listed.body));
      assert.ok(
        !listed.body.some((value) => record(value, "invite").id === invite.id),
        "A revoked invitation is listed.",
      );
      const afterPreview = await call("POST", TEAM_API_ROUTES.join.invitationPreview, {
        body: { inviteToken: invite.token },
      });
      assertRefused(afterPreview, sourceText("error.team.inviteInvalid"), "Preview of a revoked invitation");
      const join = await call("POST", TEAM_API_ROUTES.join.server, {
        body: { inviteToken: invite.token, username: "late-user", password: MEMBER.password },
      });
      assertRefused(join, sourceText("error.team.inviteInvalid"), "Join with a revoked invitation");
      return {
        inviteId: invite.id,
        inviteToken: invite.token,
        previewStatus: afterPreview.status,
        joinStatus: join.status,
      };
    },
    ({ inviteToken: _secret, ...summary }) => summary,
  );

  await step("disable member: every session ends and sign-in is refused", async () => {
    const disabled = await call("PATCH", TEAM_API_ROUTES.team.member(memberId), {
      token: ownerToken,
      body: { disabled: true },
    });
    assert.equal(disabled.status, 200);
    assert.equal(record(disabled.body, "member").disabled, true);
    assert.equal(await relogin.events, 1008, "A disabled member kept the event socket.");
    assert.equal(await meStatus(relogin.token), 401);
    assert.equal(await meStatus(member.phone.token), 401);
    const attempt = await call("POST", TEAM_API_ROUTES.auth.login, { body: MEMBER });
    assertRefused(attempt, sourceText("error.team.loginIncorrect"), "Sign-in of a disabled member");
    const members = await call("GET", TEAM_API_ROUTES.team.members, { token: ownerToken });
    assert.ok(Array.isArray(members.body));
    const owner = members.body.map((value) => record(value, "member")).find((value) => value.role === "owner");
    const ownerAttempt = await call("PATCH", TEAM_API_ROUTES.team.member(text(owner?.id, "owner id")), {
      token: ownerToken,
      body: { disabled: true },
    });
    assertRefused(ownerAttempt, sourceText("error.team.ownerCannotChange"), "Disabling the owner");
    return { signInStatus: attempt.status, disableOwnerStatus: ownerAttempt.status };
  });

  await step("restart while disabled: the host keeps every revocation", async () => {
    const previousPort = port;
    await stopHost();
    await startHost(false);
    ownerToken = await login(call, OWNER);
    assert.equal(await meStatus(member.laptop.token), 401, "A revoked session came back after restart.");
    assert.equal(await meStatus(member.phone.token), 401, "A session of a disabled member came back after restart.");
    const attempt = await call("POST", TEAM_API_ROUTES.auth.login, { body: MEMBER });
    assertRefused(attempt, sourceText("error.team.loginIncorrect"), "Sign-in of a disabled member after restart");
    const preview = await call("POST", TEAM_API_ROUTES.join.invitationPreview, {
      body: { inviteToken: revokedInvite.inviteToken },
    });
    assertRefused(preview, sourceText("error.team.inviteInvalid"), "A revoked invitation after restart");
    const listed = await call("GET", TEAM_API_ROUTES.team.members, { token: ownerToken });
    assert.ok(Array.isArray(listed.body));
    const stored = listed.body.map((value) => record(value, "member")).find((value) => value.id === memberId);
    assert.equal(stored?.disabled, true);
    return { previousPort, port, memberDisabled: true };
  });

  const enabledToken = await step(
    "enable member: the same account signs in again and keeps its identity",
    async () => {
      const enabled = await call("PATCH", TEAM_API_ROUTES.team.member(memberId), {
        token: ownerToken,
        body: { disabled: false },
      });
      assert.equal(enabled.status, 200);
      assert.equal(record(enabled.body, "member").disabled, false);
      const token = await login(call, MEMBER);
      const me = await call("GET", TEAM_API_ROUTES.me, { token });
      assert.equal(me.status, 200);
      assert.equal(record(me.body, "me").id, memberId, "Enabling made a new member.");
      return token;
    },
    () => ({ memberId, sameIdentity: true }),
  );

  await step("remove member: access ends, and a new invitation lets the person join again", async () => {
    const token = enabledToken;
    const { closed: events } = await openEvents(token);
    const removed = await call("DELETE", TEAM_API_ROUTES.team.member(memberId), { token: ownerToken });
    assert.equal(removed.status, 204);
    assert.equal(await events, 1008, "A removed member kept the event socket.");
    assert.equal(await meStatus(token), 401);
    const attempt = await call("POST", TEAM_API_ROUTES.auth.login, { body: MEMBER });
    assertRefused(attempt, sourceText("error.team.loginIncorrect"), "Sign-in of a removed member");
    const invite = await inviteMember(ownerToken);
    const joined = await call("POST", TEAM_API_ROUTES.join.server, { body: { inviteToken: invite.token, ...MEMBER } });
    assert.equal(joined.status, 201, "A removed member cannot join again with a new invitation.");
    const newId = text(record(record(joined.body, "join").member, "member").id, "member id");
    assert.equal(await meStatus(await login(call, MEMBER)), 200);
    return { removedId: memberId, rejoinedId: newId, signInStatusWhileRemoved: attempt.status };
  });

  report.passed = report.steps.every((entry) => entry.passed);
} finally {
  await stopHost().catch(() => undefined);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}

process.stdout.write(`Team session revoke and reconnect passed. Report: ${join(OUT, "report.json")}\n`);
