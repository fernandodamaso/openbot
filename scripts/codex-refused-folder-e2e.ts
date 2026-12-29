import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { TRANSLATED_LOCALES } from "@openbot/i18n/locale";
import { sourceText } from "@openbot/i18n/source";
import { teeLogLines } from "@openbot/logging";
import { userErrorMessage } from "@openbot/user-errors";
import { getString, isRecord } from "../src/backend/protocol";
import { readJsonLines } from "./complete-lines";
import { fakeCodexProgram } from "./provider-fakes/codex-app-server";
import { idleAgentBrowser as browser } from "./provider-fakes/host";
import { waitFor } from "./wait-for";

const OUT = resolve(import.meta.dirname, "../.openbot-build/codex-refused-folder-e2e");
const SHOWN_TEXT_LIMIT = 300;
const root = await mkdtemp(join(tmpdir(), "openbot-refused-folder-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const logPath = join(root, "protocol.jsonl");
const controlPath = join(root, "control.json");
const fakeCodex = join(root, "codex");

process.env.HOME = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
mkdirSync(home, { recursive: true });

const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { codexRefusedFolders } = await import("../src/backend/codex-sandbox-log");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");

const POLICY_REFUSES_NETWORK = "sandboxPolicy exceeds the built-in permissions. Select an allowed permission profile.";
const POLICY_REFUSES_FULL_ACCESS = "managed requirements do not allow `:danger-full-access`";
const POLICY_REFUSES_USER_REVIEW =
  "invalid thread settings override: invalid value for `approvals_reviewer`: `User` is not in the allowed set [AutoReview]";

const FAKE_CODEX = fakeCodexProgram({
  version: "0.179.0",
  models: [{ model: "gpt-5.5", displayName: "GPT-5.5" }],
  logPath,
  setup: `const fs = require("node:fs");
const control = () => JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8"));
const ownThreads = new Set();
const lostThreads = new Set();`,
  cases: `    case "configRequirements/read": {
      const { reviewers } = control();
      return reviewers ? reply(message, { requirements: { allowedApprovalsReviewers: reviewers } }) : refuse(message);
    }
    case "thread/start":
    case "thread/resume": {
      if (message.method === "thread/resume" && lostThreads.has(params.threadId))
        return write({ id: message.id, error: { code: -32600, message: "no rollout found for thread id " + params.threadId } });
      const threadId = message.method === "thread/start" ? "thread-" + process.pid + "-" + (++threads) : params.threadId;
      if (message.method === "thread/start") ownThreads.add(threadId);
      reply(message, { thread: { id: threadId, turns: [] } });
      return;
    }
    case "turn/start": {
      const { log: lines, ageMinutes, managed, loseOldThreads, reviewers } = control();
      if (reviewers && !reviewers.includes(params.approvalsReviewer))
        return write({ id: message.id, error: { code: -32600, message: ${JSON.stringify(POLICY_REFUSES_USER_REVIEW)} } });
      if (loseOldThreads && !ownThreads.has(params.threadId)) {
        lostThreads.add(params.threadId);
        return write({ id: message.id, error: { code: -32600, message: "thread not found: " + params.threadId } });
      }
      if (managed) {
        const refusal = params.sandboxPolicy.type === "dangerFullAccess"
          ? ${JSON.stringify(POLICY_REFUSES_FULL_ACCESS)}
          : params.sandboxPolicy.networkAccess ? ${JSON.stringify(POLICY_REFUSES_NETWORK)} : null;
        if (refusal) return write({ id: message.id, error: { code: -32600, message: refusal } });
      }
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const threadId = params.threadId;
      const roots = params.sandboxPolicy.writableRoots || [];
      const failing = lines.filter((line) => !line.root || roots.includes(line.root));
      const failed = params.sandboxPolicy.type === "workspaceWrite" && failing.length > 0;
      startTurn(message, turnId);
      setTimeout(() => {
        const now = new Date();
        const time = new Date(now.getTime() - ageMinutes * 60000).toISOString().replace("Z", "000000+00:00");
        const folder = require("node:path").join(process.env.CODEX_HOME, ".sandbox");
        fs.mkdirSync(folder, { recursive: true });
        const text = failing.filter((line) => line.text).map((line) => "[" + time + "] " + line.text + "\\n").join("");
        if (failed && text) fs.appendFileSync(folder + "/sandbox." + now.toISOString().slice(0, 10) + ".log", text);
        for (const index of [1, 2]) {
          const item = {
            type: "commandExecution",
            id: "command-" + turnId + "-" + index,
            command: "Get-ChildItem",
            cwd: params.cwd,
            status: failed ? "failed" : "completed",
            exitCode: failed ? null : 0,
            aggregatedOutput: failed
              ? "Failed to create unified exec process: helper_unknown_error: setup refresh had errors"
              : "report.txt",
          };
          write({ method: "item/started", params: { threadId, turnId, item: { ...item, status: "inProgress", aggregatedOutput: null } } });
          write({ method: "item/completed", params: { threadId, turnId, item } });
        }
        setTimeout(() => finish(threadId, turnId), 100);
      }, 20);
      return;
    }`,
  onMessage: `log({ method: message.method ?? null, id: message.id ?? null, params: message.params ?? null });`,
});

const REFUSED = "SetSecurityInfo failed: 87";
const FOLDERS_FAILED = sourceText("error.agent.codexSandboxFoldersFailed");
const UNAVAILABLE = sourceText("error.agent.codexSandboxUnavailable");
const POLICY_REFUSED = sourceText("error.provider.codexManagedPolicyRefused");
const folderRefused = (folder: string) => sourceText("error.agent.codexSandboxFolderRefused", { folder });

interface LogLine {
  root?: string;
  text?: string;
}

interface FolderCase {
  name: string;
  folders: string[];
  access: "workspace" | "full";
  log: (folders: string[]) => LogLine[];
  ageMinutes?: number;
  warning: string | null;
  leftOut: boolean;
}

interface PolicyTurn {
  name: string;
  status: string | null;
  error: string | null;
  starts: { threadId: string | null; messageId: string | null; access: string | null; network: boolean | null }[];
}

interface ReviewerRequest {
  method: string;
  reviewer: string | null;
}

interface TurnReport {
  roots: string[];
  workspaceRoots: string[];
  warnings: string[];
}

const report: {
  cases: { name: string; turns: TurnReport[]; instructionsNameFolder: boolean; passed: boolean }[];
  windowsPaths: { name: string; refused: string[]; passed: boolean }[];
  managedPolicy: PolicyTurn[];
  requiredReview: { reviewers: string[] | null; requests: ReviewerRequest[]; notices: number }[];
  texts: { locale: string; longest: number }[];
  passed: boolean;
  error?: string;
} = { cases: [], windowsPaths: [], managedPolicy: [], requiredReview: [], texts: [], passed: false };

function requests(method: string) {
  return readJsonLines<unknown>(logPath).flatMap((entry) =>
    isRecord(entry) && getString(entry, "method") === method && isRecord(entry.params) ? [entry.params] : [],
  );
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

const cases: FolderCase[] = [
  {
    name: "Codex names the added folder",
    folders: ["Reports", "Local"],
    access: "workspace",
    log: ([reports = ""]) => [{ root: reports, text: `write ACE grant failed on ${reports}: ${REFUSED}` }],
    warning: folderRefused("Reports"),
    leftOut: true,
  },
  {
    name: "Codex names a protected folder inside the added folder",
    folders: ["Project"],
    access: "workspace",
    log: ([project = ""]) => [{ root: project, text: `deny ACE failed on ${join(project, ".git")}: ${REFUSED}` }],
    warning: folderRefused("Project"),
    leftOut: true,
  },
  {
    name: "Codex names no added folder",
    folders: ["Kept"],
    access: "workspace",
    log: () => [{ text: `write ACE grant failed on ${join(root, "runtime")}: ${REFUSED}` }],
    warning: FOLDERS_FAILED,
    leftOut: false,
  },
  {
    name: "Codex writes no log",
    folders: ["Silent"],
    access: "workspace",
    log: () => [{}],
    warning: FOLDERS_FAILED,
    leftOut: false,
  },
  {
    name: "The log line is from before the turn",
    folders: ["Earlier"],
    access: "workspace",
    log: ([earlier = ""]) => [{ text: `write ACE grant failed on ${earlier}: ${REFUSED}` }],
    ageMinutes: 5,
    warning: FOLDERS_FAILED,
    leftOut: false,
  },
  {
    name: "The agent has no added folder",
    folders: [],
    access: "workspace",
    log: () => [{ text: `write ACE grant failed on ${join(root, "runtime")}: ${REFUSED}` }],
    warning: UNAVAILABLE,
    leftOut: false,
  },
  {
    name: "Full access",
    folders: ["Open"],
    access: "full",
    log: ([open = ""]) => [{ text: `write ACE grant failed on ${open}: ${REFUSED}` }],
    warning: null,
    leftOut: false,
  },
];

const WORKSPACE = "C:\\Users\\user\\OpenBot\\Agents\\Ada";
const SHARED = "C:\\Users\\user\\OpenBot\\Shared";
const windowsPaths = [
  {
    name: "Letter case and a long path prefix",
    added: ["G:\\My Drive\\Reports"],
    line: "write ACE grant failed on \\\\?\\g:\\my drive\\REPORTS",
    refused: ["G:\\My Drive\\Reports"],
  },
  { name: "Drive root", added: ["E:\\"], line: "write ACE grant failed on E:\\", refused: ["E:\\"] },
  {
    name: "Only the inner one of two nested folders",
    added: ["G:\\Team", "G:\\Team\\Plans"],
    line: "deny ACE failed on G:\\Team\\Plans\\.git",
    refused: ["G:\\Team\\Plans"],
  },
  {
    name: "A write line for a child does not name the parent",
    added: ["G:\\Team"],
    line: "write ACE grant failed on G:\\Team\\Plans",
    refused: [],
  },
  {
    name: "A folder with the same start of its name",
    added: ["G:\\Team"],
    line: "deny ACE failed on G:\\Team 2\\.git",
    refused: [],
  },
  {
    name: "The workspace inside an added folder",
    added: ["C:\\Users\\user\\OpenBot"],
    line: `deny ACE failed on ${WORKSPACE}\\.git`,
    refused: [],
  },
  {
    name: "The Shared folder that is also an added folder",
    added: [SHARED],
    line: `write ACE grant failed on ${SHARED}`,
    refused: [],
  },
];

await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
await writeFile(controlPath, JSON.stringify({ log: [], ageMinutes: 0 }));
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const agents = new AgentService({
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
});
const warnings: { agentId: string | null; message: string }[] = [];
agents.on("event", (event) => {
  if (event.type === "error" && event.code === "agent_warning")
    warnings.push({ agentId: event.agentId ?? null, message: event.message });
});
const startErrors: string[] = [];
agents.on("event", (event) => {
  if (event.type === "error" && event.code === "delivery_start_failed") startErrors.push(event.message);
});
const reviewNotices: { agentId: string | null; message: string }[] = [];
agents.on("event", (event) => {
  if (event.type === "error" && event.code === "codex_auto_review_required")
    reviewNotices.push({ agentId: event.agentId ?? null, message: event.message });
});
const reviewSeverities: (string | null)[] = [];
agents.on("failure", (failure) => {
  if (failure.code === "codex_auto_review_required") reviewSeverities.push(failure.severity ?? null);
});
const logLines: string[] = [];
const stopLog = teeLogLines(["codex-app-server"], (line) => logLines.push(line));

async function runTurn(agentId: string, text: string): Promise<TurnReport> {
  const firstTurn = requests("turn/start").length;
  const firstWarning = warnings.length;
  await runCauseEffect(agents.sendMessage({ agentId, text }));
  await waitFor(`the message "${text}" to end`, () => {
    const deliveries = agents.listQueue(agentId).deliveries;
    return deliveries.length > 0 && deliveries.every((item) => item.status === "completed" || item.status === "failed");
  });
  const [turn] = requests("turn/start").slice(firstTurn);
  const policy = isRecord(turn?.sandboxPolicy) ? turn.sandboxPolicy : {};
  return {
    roots: texts(policy.writableRoots),
    workspaceRoots: texts(turn?.runtimeWorkspaceRoots),
    warnings: warnings
      .slice(firstWarning)
      .filter((warning) => warning.agentId === agentId)
      .map((warning) => warning.message),
  };
}

async function runPolicyTurn(agentId: string, name: string): Promise<PolicyTurn> {
  const firstStart = requests("turn/start").length;
  await runCauseEffect(agents.sendMessage({ agentId, text: name }));
  const delivery = await waitFor(`the message "${name}" to end`, () =>
    agents
      .listQueue(agentId)
      .deliveries.find((item) => item.text === name && (item.status === "completed" || item.status === "failed")),
  );
  const turn = {
    name,
    status: delivery.status,
    error: delivery.error,
    starts: requests("turn/start")
      .slice(firstStart)
      .map((params) => {
        const policy = isRecord(params.sandboxPolicy) ? params.sandboxPolicy : {};
        return {
          threadId: getString(params, "threadId"),
          messageId: getString(params, "clientUserMessageId"),
          access: getString(policy, "type"),
          network: typeof policy.networkAccess === "boolean" ? policy.networkAccess : null,
        };
      }),
  };
  report.managedPolicy.push(turn);
  return turn;
}

async function createPolicyAgent(name: string): Promise<string> {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: "Checks a managed Codex policy.",
      avatarSeed: name.toLowerCase().replace(" ", "-"),
      avatarHue: null,
      initialMessage: "First message.",
    }),
  );
  await waitFor("the first message to end", () =>
    agents.listQueue(agent.id).deliveries.some((item) => item.status === "completed"),
  );
  await runCauseEffect(store.updateAgent({ agentId: agent.id, access: "workspace" }));
  return agent.id;
}

const networks = (turn: PolicyTurn) => turn.starts.map((start) => start.network);

async function checkManagedPolicy(): Promise<void> {
  const setPolicy = (managed: boolean, loseOldThreads = false) =>
    writeFile(controlPath, JSON.stringify({ log: [], ageMinutes: 0, managed, loseOldThreads }));
  await setPolicy(false);
  const first = await createPolicyAgent("Policy 1");
  const second = await createPolicyAgent("Policy 2");

  const open = await runPolicyTurn(first, "No managed policy");
  assert.deepEqual([open.status, networks(open)], ["completed", [true]], "no managed policy keeps network access");

  await setPolicy(true);
  const refused = await runPolicyTurn(first, "The policy refuses network access");
  assert.deepEqual(
    [refused.status, networks(refused)],
    ["completed", [true, false]],
    "the refused turn runs again once",
  );
  assert.equal(new Set(refused.starts.map((start) => `${start.threadId} ${start.messageId}`)).size, 1);

  const next = await runPolicyTurn(first, "The next message");
  assert.deepEqual([next.status, networks(next)], ["completed", [false]], "the next turn asks for no network access");

  const firstSession = requests("thread/start").length;
  const other = await runPolicyTurn(second, "Another agent of the same Codex process");
  assert.deepEqual([other.status, networks(other)], ["completed", [false]], "another agent asks for no network access");
  const sessions = requests("thread/start").slice(firstSession);
  assert.ok(sessions.length > 0, "the other agent has no new session");
  for (const { config } of sessions) {
    const sandbox = isRecord(config) ? config.sandbox_workspace_write : null;
    assert.ok(isRecord(sandbox) && sandbox.network_access === false, "a new session asks for network access");
  }
  assert.deepEqual(startErrors, [], "the network refusal shows an error");

  await runCauseEffect(store.updateAgent({ agentId: second, access: "full" }));
  const full = await runPolicyTurn(second, "The policy refuses full access");
  assert.deepEqual([full.status, full.error], ["failed", POLICY_REFUSED], "the refused full access has another text");
  assert.equal(full.starts.length, 1, "the refused full access runs again");
  assert.deepEqual(startErrors, [POLICY_REFUSED], "the chat shows another text");

  await runCauseEffect(agents.restartProvider("codex"));
  await setPolicy(true, true);
  const recovered = await runPolicyTurn(first, "A lost session after a Codex restart");
  assert.deepEqual(
    [recovered.status, networks(recovered)],
    ["completed", [true, true, false]],
    "the start on the new session does not run again without network access",
  );
  const [lost, again, retried] = recovered.starts;
  assert.notEqual(again?.threadId, lost?.threadId);
  assert.equal(retried?.threadId, again?.threadId);
  assert.equal(new Set(recovered.starts.map((start) => start.messageId)).size, 1);
}

const REVIEWED_METHODS = ["thread/start", "thread/resume", "turn/start"];

function reviewerRequests(): ReviewerRequest[] {
  return readJsonLines<unknown>(logPath).flatMap((entry) => {
    const method = isRecord(entry) ? getString(entry, "method") : null;
    if (!isRecord(entry) || !method || !REVIEWED_METHODS.includes(method)) return [];
    return [{ method, reviewer: getString(entry.params, "approvalsReviewer") }];
  });
}

async function checkRequiredReview(reviewers: string[] | null, expected: string, notices: number): Promise<void> {
  const setReviewers = () => writeFile(controlPath, JSON.stringify({ log: [], ageMinutes: 0, reviewers }));
  await setReviewers();
  const firstRequest = reviewerRequests().length;
  const agentId = await createPolicyAgent(`Review ${report.requiredReview.length + 1}`);
  const label = reviewers ? reviewers.join(", ") : "no answer from Codex";
  const second = await runPolicyTurn(agentId, `Second message: ${label}`);
  await runCauseEffect(agents.restartProvider("codex"));
  const resumed = await runPolicyTurn(agentId, `Message after a Codex restart: ${label}`);
  assert.deepEqual([second.status, resumed.status], ["completed", "completed"], label);
  const requestsNow = reviewerRequests().slice(firstRequest);
  const shown = reviewNotices.filter((notice) => notice.agentId === agentId);
  report.requiredReview.push({ reviewers, requests: requestsNow, notices: shown.length });
  assert.deepEqual([...new Set(requestsNow.map(({ method }) => method))].sort(), [...REVIEWED_METHODS].sort(), label);
  assert.ok(
    requestsNow.every(({ reviewer }) => reviewer === expected),
    `${label}: a request does not send ${expected}`,
  );
  assert.deepEqual(
    shown.map(({ message }) => message),
    Array.from({ length: notices }, () => sourceText("error.backend.codexAutoReviewRequired")),
    `${label}: the notice`,
  );
}

try {
  for (const locale of TRANSLATED_LOCALES) {
    const shown = [folderRefused("x".repeat(32)), FOLDERS_FAILED].map((text) => userErrorMessage(text, "", locale));
    const longest = Math.max(...shown.map((text) => text.length));
    report.texts.push({ locale, longest });
    assert.ok(
      shown.every((text) => text.length > 0),
      `${locale}: a text is hidden`,
    );
    assert.ok(longest <= SHOWN_TEXT_LIMIT, `${locale}: a text of ${longest} characters is cut off`);
    if (locale !== "en") assert.notEqual(shown[0], folderRefused("x".repeat(32)), `${locale}: the text is English`);
  }

  for (const [index, entry] of windowsPaths.entries()) {
    const codexHome = join(root, `windows-${index}`);
    mkdirSync(join(codexHome, ".sandbox"), { recursive: true });
    const now = new Date();
    writeFileSync(
      join(codexHome, ".sandbox", `sandbox.${now.toISOString().slice(0, 10)}.log`),
      `[${now.toISOString().replace("Z", "997400+00:00")}] ${entry.line}: ${REFUSED}\r\n`,
    );
    const refused = await runCauseEffect(
      codexRefusedFolders(codexHome, {
        startedAt: now.getTime() - 1_000,
        kept: [WORKSPACE, SHARED],
        added: entry.added,
      }),
    );
    const result = { name: entry.name, refused, passed: false };
    report.windowsPaths.push(result);
    assert.deepEqual(refused, entry.refused, entry.name);
    result.passed = true;
  }

  await runCauseEffect(agents.initialize());
  for (const [index, entry] of cases.entries()) {
    const folders = entry.folders.map((name) => join(root, "added", name));
    for (const folder of folders) mkdirSync(folder, { recursive: true });
    await writeFile(controlPath, JSON.stringify({ log: [], ageMinutes: 0 }));
    const agent = await runCauseEffect(
      agents.createAgent({
        name: `Folder ${index + 1}`,
        description: "Checks the folders of the Codex sandbox.",
        avatarSeed: `folder-${index}`,
        avatarHue: null,
        initialMessage: "First message.",
      }),
    );
    await waitFor("the first message to end", () =>
      agents.listQueue(agent.id).deliveries.some((item) => item.status === "completed"),
    );
    await runCauseEffect(store.updateAgent({ agentId: agent.id, access: entry.access, additionalFolders: folders }));
    await writeFile(controlPath, JSON.stringify({ log: entry.log(folders), ageMinutes: entry.ageMinutes ?? 0 }));
    const turns = [await runTurn(agent.id, "List the files."), await runTurn(agent.id, "List the files again.")];
    const [first, second] = turns;
    assert.ok(first && second);
    const named = [...requests("thread/start"), ...requests("thread/resume")].some((params) =>
      (getString(params, "developerInstructions") ?? "").includes(
        `Windows does not let the sandbox cover them: ${folders[0]}.`,
      ),
    );
    const result = { name: entry.name, turns, instructionsNameFolder: named, passed: false };
    report.cases.push(result);
    assert.deepEqual(first.warnings, entry.warning ? [entry.warning] : [], `${entry.name}: first turn`);
    if (entry.access === "workspace")
      for (const folder of folders) assert.ok(first.roots.includes(folder), `${entry.name}: ${folder} is not a root`);
    if (entry.leftOut) {
      const [refused = "", ...others] = folders;
      assert.ok(!second.roots.includes(refused), `${entry.name}: the folder is still a writable root`);
      assert.ok(!second.workspaceRoots.includes(refused), `${entry.name}: the folder is still a workspace root`);
      for (const folder of others) assert.ok(second.roots.includes(folder), `${entry.name}: ${folder} was left out`);
      assert.deepEqual(second.warnings, [], `${entry.name}: the next turn still warns`);
      await runCauseEffect(store.updateAgent({ agentId: agent.id, access: "full" }));
      const firstSession = requests("thread/start").length;
      const open = await runTurn(agent.id, "List the files with full access.");
      turns.push(open);
      assert.ok(open.workspaceRoots.includes(refused), `${entry.name}: full access does not give the folder back`);
      assert.deepEqual(open.warnings, [], `${entry.name}: full access warns`);
      const [session] = requests("thread/start").slice(firstSession);
      const instructions = getString(session, "developerInstructions") ?? "";
      assert.ok(
        instructions.includes(`folders to work in: ${folders.join(", ")}.`),
        `${entry.name}: the instructions for full access do not name the folder`,
      );
      assert.ok(!instructions.includes("does not let the sandbox cover"), `${entry.name}: full access has a limit`);
    } else {
      assert.deepEqual(second.roots, first.roots, `${entry.name}: the roots changed`);
      assert.deepEqual(second.warnings, first.warnings, `${entry.name}: the next turn has another warning`);
    }
    assert.equal(named, entry.leftOut, `${entry.name}: the agent instructions`);
    result.passed = true;
  }
  assert.ok(
    logLines.every((line) => !line.includes(join(root, "added"))),
    "A log line has a folder path",
  );
  await checkManagedPolicy();
  await checkRequiredReview(null, "user", 0);
  await checkRequiredReview(["user", "auto_review"], "user", 0);
  await checkRequiredReview(["auto_review"], "auto_review", 1);
  assert.deepEqual(reviewSeverities, ["warning"], "the notice counts as a failure of the turn");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  stopLog();
  await runCauseEffect(agents.stop()).catch(() => {});
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
