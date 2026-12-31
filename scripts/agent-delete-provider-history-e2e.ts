import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentProviderId, ServerSummary } from "@openbot/contracts/ipc";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { AGENT_DELETE_PROVIDER_HISTORY_CAPABILITY } from "@openbot/contracts/team-protocol/agent-delete-provider-history-v1";
import { TEAM_CURRENT_CAPABILITIES } from "@openbot/contracts/team-protocol/current";
import { TEAM_PROTOCOL_V9_CAPABILITIES } from "@openbot/contracts/team-protocol/v9";
import { Effect } from "effect";
import { serverSupportsCapability } from "../src/renderer/src/features/servers/server-capabilities";
import { idleAgentBrowser } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/agent-delete-provider-history-e2e");
const root = await mkdtemp(join(tmpdir(), "openbot-delete-history-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const claudeConfig = join(root, "claude-config");
const piAgent = join(root, "pi-agent");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = join(root, "missing-codex");
process.env.CLAUDE_CONFIG_DIR = claudeConfig;
process.env.PI_CODING_AGENT_DIR = piAgent;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { AgentThreadStore } = await import("../src/backend/agent-threads/agent-thread-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const unused = () => Effect.die(new Error("Not used by this check."));

const report: { checks: { name: string; passed: boolean }[]; passed: boolean; error?: string } = {
  checks: [],
  passed: false,
};

function pass(name: string, condition: boolean) {
  report.checks.push({ name, passed: condition });
  assert.ok(condition, name);
}

function file(path: string, text = "{}\n") {
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const claudeFile = (folder: string, id: string) => file(join(claudeConfig, "projects", folder, `${id}.jsonl`));
const claudeSubagent = (folder: string, id: string) =>
  file(join(claudeConfig, "projects", folder, id, "subagents", "agent-1.jsonl"));
const piFile = (name: string) => file(join(piAgent, "sessions", "--workspace--", name));

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const removedShares: string[] = [];
let shareRemovalFails = false;
const agents = new AgentService({
  store,
  mailbox,
  browser: idleAgentBrowser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
  studioShare: {
    request: unused,
    explore: unused,
    removeAgent: (agentId) =>
      Effect.suspend(() => {
        removedShares.push(agentId);
        return shareRemovalFails ? Effect.fail({ cause: new Error("Offline.") }) : Effect.void;
      }),
    allowsRemix: () => false,
    allowRemix: () => Effect.void,
    isCopied: () => false,
    markCopied: () => Effect.void,
    copy: () => Effect.succeed({ kind: "not-copied", problem: "failed" }),
    collectAnswers: () => Effect.succeed(true),
    liveData: () => Effect.succeed(null),
    resetLiveData: () => Effect.succeed(false),
  },
  approvalAutomation: {
    autoApproves: () => true,
    set: () => Effect.succeed({ defaultAutoApprove: true, autoApproveOverrides: {} }),
  },
});

function bind(threadId: string, provider: AgentProviderId, externalSessionId: string) {
  store.database.bindProviderSession({ threadId, provider, externalSessionId, model: "model", effort: "medium" });
}

function openBotCopies(threadId: string) {
  const paths = store.database
    .listProviderSessions(threadId)
    .flatMap((session) => [
      join(userData, "provider-handoffs", sha256(session.externalSessionId)),
      join(userData, "provider-work-steps", sha256(session.externalSessionId)),
      join(userData, "provider-work-steps", "v2", sha256(session.id)),
    ])
    .map((path) => file(path, "SECRET"));
  assert.ok(paths.length > 0, "The thread has no session.");
  return () => paths.filter((path) => existsSync(path)).length;
}

function extraThread(agentId: string, threadId: string) {
  const now = new Date().toISOString();
  store.database.connection
    .prepare("INSERT INTO projection_threads VALUES (?, ?, ?, NULL, ?, ?, ?)")
    .run(threadId, agentId, "Task", now, now, 0);
}

const profile = (name: string) =>
  runCauseEffect(
    agents.createAgentProfile({ name, description: name, avatarSeed: name.toLowerCase(), avatarHue: null }),
  );

function server(kind: ServerSummary["kind"], capabilities: readonly string[] | null): ServerSummary {
  return {
    notificationsMuted: false,
    notificationsMutedUntil: null,
    notificationLevel: "all",
    id: kind,
    name: kind,
    kind,
    state: "online",
    apiUrl: null,
    remoteDesktopAvailable: false,
    logoUrl: null,
    role: "owner",
    active: true,
    compatibility: capabilities && {
      localAppVersion: "1.0.0",
      hostAppVersion: "1.0.0",
      localProtocol: { minimum: 9, maximum: 10 },
      hostProtocol: { minimum: 9, maximum: 10 },
      negotiatedProtocol: 10,
      capabilities: [...capabilities],
    },
  };
}

let lockedFolder: string | null = null;
try {
  pass(
    "the host lists the provider history capability",
    TEAM_CURRENT_CAPABILITIES.some((capability) => capability === AGENT_DELETE_PROVIDER_HISTORY_CAPABILITY),
  );
  pass(
    "a joined host without the capability keeps the released dialog text",
    !serverSupportsCapability(
      server("remote", TEAM_PROTOCOL_V9_CAPABILITIES),
      AGENT_DELETE_PROVIDER_HISTORY_CAPABILITY,
    ),
  );
  pass(
    "a joined host with the capability gets the new dialog text",
    serverSupportsCapability(
      server("remote", [...TEAM_PROTOCOL_V9_CAPABILITIES, AGENT_DELETE_PROVIDER_HISTORY_CAPABILITY]),
      AGENT_DELETE_PROVIDER_HISTORY_CAPABILITY,
    ),
  );
  pass(
    "the local server gets the new dialog text",
    serverSupportsCapability(server("local", null), AGENT_DELETE_PROVIDER_HISTORY_CAPABILITY),
  );
  await runCauseEffect(agents.initialize());
  const doomed = await profile("Doomed");
  const keeper = await profile("Keeper");
  const stubborn = await profile("Stubborn");
  const olderClient = await profile("Older");
  const doomedThread = store.ensureThreadIdNow(doomed.id);
  const keeperThread = store.ensureThreadIdNow(keeper.id);
  const stubbornThread = store.ensureThreadIdNow(stubborn.id);
  extraThread(doomed.id, "doomed-task-thread");

  const mainClaude = "11111111-1111-4111-8111-111111111111";
  const taskClaude = "22222222-2222-4222-8222-222222222222";
  const otherClaude = "44444444-4444-4444-8444-444444444444";
  const lockedClaude = "55555555-5555-4555-8555-555555555555";
  const keptClaude = "66666666-6666-4666-8666-666666666666";
  const files = {
    mainClaude: claudeFile("-agents-doomed", mainClaude),
    mainClaudeSubagent: claudeSubagent("-agents-doomed", mainClaude),
    taskClaude: claudeFile("-agents-doomed-task", taskClaude),
    otherClaude: claudeFile("-agents-doomed", otherClaude),
    piInside: piFile("2026-12-22T00-00-00-000Z_aaaa.jsonl"),
    piOutside: file(join(root, "elsewhere", "2026-12-22T00-00-00-000Z_bbbb.jsonl")),
    lockedClaude: claudeFile("-agents-stubborn", lockedClaude),
    keptClaude: claudeFile("-agents-older-client", keptClaude),
  };

  bind(doomedThread, "claude", mainClaude);
  bind("doomed-task-thread", "claude", taskClaude);
  bind(doomedThread, "pi", files.piInside);
  bind(doomedThread, "pi", files.piOutside);
  bind(doomedThread, "opencode", "ses_opencode_without_client");
  bind(keeperThread, "claude", otherClaude);
  bind(stubbornThread, "claude", lockedClaude);
  bind(store.ensureThreadIdNow(olderClient.id), "claude", keptClaude);

  await runCauseEffect(agents.deleteAgent(doomed.id));
  pass("the agent is deleted", !agents.listAgents().some((agent) => agent.id === doomed.id));
  pass("the main chat's Claude transcript is deleted", !existsSync(files.mainClaude));
  pass(
    "the main chat's Claude subagent folder is deleted",
    !existsSync(join(resolve(files.mainClaude, ".."), mainClaude)),
  );
  pass("a second thread's Claude transcript is deleted", !existsSync(files.taskClaude));
  pass("another agent's Claude transcript in the same folder stays", existsSync(files.otherClaude));
  pass("the Pi session file in the Pi sessions folder is deleted", !existsSync(files.piInside));
  pass("a recorded Pi path outside the Pi sessions folder stays", existsSync(files.piOutside));
  pass(
    "the main chat's provider session records are gone",
    store.database.listProviderSessions(doomedThread).length === 0,
  );

  pass("the shared app of the deleted agent is removed once", removedShares.join() === doomed.id);

  shareRemovalFails = true;
  await runCauseEffect(agents.deleteAgent(olderClient.id, "keep"));
  pass("a shared app that cannot be removed does not stop the delete", removedShares.at(-1) === olderClient.id);
  pass(
    "a delete that keeps the provider history deletes the agent",
    !agents.listAgents().some((agent) => agent.id === olderClient.id),
  );
  pass("a delete that keeps the provider history leaves the Claude transcript", existsSync(files.keptClaude));

  const chatty = await profile("Chatty");
  const chattyThread = store.ensureThreadIdNow(chatty.id);
  extraThread(chatty.id, "chatty-side-thread");
  const chatIds = Array.from({ length: 7 }, (_, index) => `7777777${index}-7777-4777-8777-777777777777`);
  const [
    oldClaude = "",
    activeClaude = "",
    sideClaude = "",
    keptChat = "",
    channelClaude = "",
    unreadClaude = "",
    newClaude = "",
  ] = chatIds;
  const chatFile = (id: string) => claudeFile("-agents-chatty", id);
  const chatFiles = {
    old: chatFile(oldClaude),
    active: chatFile(activeClaude),
    side: chatFile(sideClaude),
    kept: chatFile(keptChat),
    channel: chatFile(channelClaude),
  };
  bind(chattyThread, "claude", oldClaude);
  bind("chatty-side-thread", "claude", sideClaude);
  bind(chattyThread, "claude", activeClaude);
  const stage = (threadId: string) => {
    const session = store.database.listProviderSessions(threadId).at(-1);
    assert.ok(session, "The thread has no session.");
    store.database.ensureProviderHistoryImport({
      sessionId: session.id,
      threadId,
      provider: session.provider,
      externalSessionId: session.externalSessionId,
    });
    store.database.stageProviderHistoryFragment({
      sessionId: session.id,
      fragment: {
        turnId: `turn-${threadId}`,
        items: [{ id: "item-1", type: "agentMessage", text: "SECRET" }],
        complete: false,
      },
    });
    return () => ({
      items: store.database.stagedProviderHistoryItems({ sessionId: session.id, turnId: `turn-${threadId}` }).length,
      state: store.database.providerHistoryImport(session.id)?.state,
    });
  };
  const chatImport = stage(chattyThread);
  pass("the test stages one provider item of the chat", chatImport().items === 1);
  const chatCopies = openBotCopies(chattyThread);
  const sideCopies = openBotCopies("chatty-side-thread");
  await runCauseEffect(agents.deleteAgentHistory(chatty.id));
  pass("Delete history of a chat deletes OpenBot's handoff and work-step files of each session", chatCopies() === 0);
  pass("Delete history of a chat keeps the handoff and work-step files of a side thread", sideCopies() === 3);
  pass("Delete history of a chat deletes its active Claude transcript", !existsSync(chatFiles.active));
  pass("Delete history of a chat deletes the transcript of its earlier session", !existsSync(chatFiles.old));
  pass("Delete history of a chat keeps the transcript of a side thread", existsSync(chatFiles.side));
  pass(
    "Delete history of a chat deletes the staged provider items and closes the import",
    chatImport().items === 0 && chatImport().state === "complete",
  );
  pass(
    "Delete history of a chat keeps the agent and its session records inactive",
    agents.listAgents().some((agent) => agent.id === chatty.id) &&
      store.database.listProviderSessions(chattyThread).every((session) => session.state === "inactive"),
  );
  bind(chattyThread, "claude", keptChat);
  const keptImport = stage(chattyThread);
  const keptCopies = openBotCopies(chattyThread);
  await runCauseEffect(agents.deleteAgentHistory(chatty.id, "keep"));
  pass("Delete history for an older client deletes OpenBot's handoff and work-step files", keptCopies() === 0);
  pass("Delete history for an older client keeps the Claude transcript", existsSync(chatFiles.kept));
  pass("Delete history for an older client deletes the staged provider items", keptImport().items === 0);

  bind(chattyThread, "claude", unreadClaude);
  chatFile(unreadClaude);
  const newTurnFile = chatFile(newClaude);
  const deactivate = store.database.deactivateProviderSessions.bind(store.database);
  store.database.deactivateProviderSessions = (threadId) => {
    deactivate(threadId);
    if (threadId === chattyThread) bind(chattyThread, "claude", newClaude);
  };
  await runCauseEffect(agents.deleteAgentHistory(chatty.id));
  store.database.deactivateProviderSessions = deactivate;
  const [unreadSession, newSession] = store.database.listProviderSessions(chattyThread).slice(-2);
  assert.ok(unreadSession && newSession, "The chat has no two last sessions.");
  pass(
    "a session without an import record is closed, so the next start does not read it again",
    store.database.providerHistoryImport(unreadSession.id)?.state === "complete",
  );
  pass(
    "a session that starts while the old one closes stays active, with its transcript",
    newSession.externalSessionId === newClaude && newSession.state === "active" && existsSync(newTurnFile),
  );

  const threads = new AgentThreadStore(database);
  const sideThread = (title: string) =>
    threads.create({ agentId: chatty.id, origin: "user", title, titleSource: "agent" });
  const removedThread = sideThread("Removed");
  const keptThread = sideThread("Kept");
  const threadFile = (index: number) => {
    const id = `8888888${index}-8888-4888-8888-888888888888`;
    return { id, path: chatFile(id) };
  };
  const [earlier, current, other] = [threadFile(0), threadFile(1), threadFile(2)];
  const threadPi = piFile("2026-12-31T00-00-00-000Z_cccc.jsonl");
  bind(removedThread.threadId, "claude", earlier.id);
  bind(removedThread.threadId, "claude", current.id);
  bind(removedThread.threadId, "pi", threadPi);
  bind(removedThread.threadId, "codex", "codex-side-thread");
  bind(keptThread.threadId, "claude", other.id);
  await runCauseEffect(agents.deleteTask({ agentId: chatty.id, taskId: removedThread.taskId }));
  const deadline = Date.now() + 10_000;
  while ([earlier.path, current.path, threadPi].some((path) => existsSync(path)) && Date.now() < deadline)
    await new Promise((done) => setTimeout(done, 20));
  pass("the side thread is deleted", threads.task(removedThread.taskId) === null);
  pass("the delete of a side thread deletes its active Claude transcript", !existsSync(current.path));
  pass("the delete of a side thread deletes the transcript of its earlier session", !existsSync(earlier.path));
  pass("the delete of a side thread deletes its Pi session file", !existsSync(threadPi));
  pass("the delete of a side thread keeps the transcript of another side thread", existsSync(other.path));
  pass(
    "the delete of a side thread keeps the archive request of its Codex session",
    readFileSync(join(userData, "provider-archive-retries.json"), "utf8").includes('"codex-side-thread":"archived-at:'),
  );

  const channelId = randomUUID();
  const person = { id: "local", name: "Alex" };
  await runCauseEffect(
    agents.channels.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: {
          name: "team",
          title: "",
          instructions: "",
          members: [{ agentId: chatty.id }],
          leadAgentId: chatty.id,
        },
      },
      person,
    ),
  );
  const channelThread = agents.channels.store.context(channelId, chatty.id).threadId;
  bind(channelThread, "claude", channelClaude);
  const channelImport = stage(channelThread);
  const channelCopies = openBotCopies(channelThread);
  await runCauseEffect(agents.deleteChannelHistory(channelId));
  pass("Delete history of a channel deletes OpenBot's handoff and work-step files", channelCopies() === 0);
  pass("Delete history of a channel deletes the member's Claude transcript", !existsSync(chatFiles.channel));
  pass("Delete history of a channel deletes the staged provider items", channelImport().items === 0);
  pass("Delete history of a channel keeps the transcript of the member's side thread", existsSync(chatFiles.side));

  lockedFolder = resolve(files.lockedClaude, "..");
  await chmod(lockedFolder, 0o500);
  await runCauseEffect(agents.deleteAgent(stubborn.id));
  pass(
    "a Claude transcript that cannot be removed does not stop the delete",
    !agents.listAgents().some((agent) => agent.id === stubborn.id),
  );
  pass("the Claude transcript that could not be removed stays", existsSync(files.lockedClaude));
  pass(
    "the other agent stays",
    agents.listAgents().some((agent) => agent.id === keeper.id),
  );
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  if (lockedFolder) await chmod(lockedFolder, 0o700).catch(() => {});
  await Promise.race([runCauseEffect(agents.stop()).catch(() => {}), new Promise((done) => setTimeout(done, 5_000))]);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
process.exit(process.exitCode ?? 0);
