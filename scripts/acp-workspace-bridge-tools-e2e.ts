import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { AcpAgentClient } from "../src/backend/acp-client";
import {
  type AcpFlavor,
  COPILOT_ACP_FLAVOR,
  CURSOR_ACP_FLAVOR,
  customAgentFlavor,
  DEFAULT_ACP_FLAVOR,
  KIMI_CLI_ACP_FLAVOR,
  MISTRAL_ACP_FLAVOR,
} from "../src/backend/acp-flavor";
import { ANTIGRAVITY_ACP_FLAVOR } from "../src/backend/acp-flavor-antigravity";
import { AttentionRegistry } from "../src/backend/agent/attention-registry";
import { openBotTool, toolActivity, toolUsage, toThreadItem } from "../src/backend/agent/thread-items";
import { checkAgentFolders, confinedReadsAllowed } from "../src/backend/agent/workspace-sandbox";
import type { AgentClient } from "../src/backend/agent-client";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  type AppServerNotification,
  type AppServerRequest,
  getRecord,
  getString,
  type ThreadItem,
} from "../src/backend/protocol";
import { installFakeAgent, readJsonl, runTurn, stopClients } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/acp-workspace-bridge-tools-e2e");

const BRIDGE_CALLS = [
  { toolCallId: "agy-title", title: "Run mcp_openbot_send_message", kind: "other" },
  { toolCallId: "agy-browser-title", title: "Run mcp_openbot_browser_open?", kind: "other" },
  {
    toolCallId: "agy-server-name",
    title: "MCP Tool send_message",
    kind: "execute",
    rawInput: { ServerName: "openbot", ToolName: "send_message" },
  },
  { toolCallId: "grok-title", title: "openbot__send_message", kind: "other" },
  {
    toolCallId: "agy-meta-call",
    title: "MCP Tool tool_call",
    kind: "execute",
    rawInput: { ServerName: "openbot", ToolName: "tool_call", Arguments: { name: "openbot.send_message" } },
  },
];

const CONFINED_COMMANDS = [
  { toolCallId: "title-command", title: "Run mcp_openbot_send_message", kind: "execute" },
  {
    toolCallId: "command-line",
    title: "Run mcp_openbot_send_message",
    kind: "execute",
    rawInput: { CommandLine: "Run mcp_openbot_send_message" },
  },
  { toolCallId: "shell", title: "ls attachments", kind: "execute" },
];

const OTHER_CALLS = [
  { toolCallId: "no-server", title: "Running send_message", kind: "other" },
  { toolCallId: "other-server", title: "Run mcp_github_create_issue", kind: "other" },
  {
    toolCallId: "other-server-name",
    title: "MCP Tool send_message",
    kind: "execute",
    rawInput: { ServerName: "github", ToolName: "send_message" },
  },
  {
    toolCallId: "unknown-tool",
    title: "MCP Tool delete_everything",
    kind: "execute",
    rawInput: { ServerName: "openbot", ToolName: "delete_everything" },
  },
  {
    toolCallId: "server-name-edit",
    title: "Edit notes.md",
    kind: "edit",
    rawInput: { TargetFile: "/tmp/notes.md", ServerName: "openbot", ToolName: "send_message" },
  },
  {
    toolCallId: "server-name-command-line",
    title: "MCP Tool send_message",
    kind: "execute",
    rawInput: { ServerName: "openbot", ToolName: "send_message", CommandLine: "rm -rf build" },
  },
];

const ALL_CALLS = [...BRIDGE_CALLS, ...CONFINED_COMMANDS, ...OTHER_CALLS];

const KIMI_WRITE_PATH = "notes.md";

const KIMI_CALLS = [
  {
    toolCallId: "kimi-bash",
    title: "Bash",
    kind: "execute",
    rawInput: { command: "ls attachments" },
    idOnlyPermission: true,
  },
  { toolCallId: "kimi-openbot-tool", title: "mcp__openbot__send_message", kind: "other", idOnlyPermission: true },
  {
    toolCallId: "kimi-write",
    title: "Write",
    kind: "edit",
    locations: [{ path: KIMI_WRITE_PATH }],
    idOnlyPermission: true,
  },
  { toolCallId: "kimi-other-server", title: "mcp__github__create_issue", kind: "other", idOnlyPermission: true },
];

const KIMI_CLI_CARDLESS_CALLS = [
  { toolCallId: "kimi-cli-shell", title: "Shell: ls -1", idOnlyPermission: true },
  { toolCallId: "kimi-cli-openbot-tool", title: 'send_message: {"text": "Review done"}', idOnlyPermission: true },
  {
    toolCallId: "kimi-cli-tool-call",
    title: 'tool_call: {"name": "openbot.channel_result", "arguments": {"text": "Done"}}',
    idOnlyPermission: true,
  },
];

const KIMI_CLI_CARD_CALLS = [
  { toolCallId: "kimi-cli-write", title: "WriteFile: notes.md", idOnlyPermission: true },
  { toolCallId: "kimi-cli-other-tool", title: 'create_issue: {"title": "Bug"}', idOnlyPermission: true },
  { toolCallId: "kimi-cli-prefixed", title: "Shellfish: ls", idOnlyPermission: true },
];

const KIMI_CLI_CALLS = [...KIMI_CLI_CARDLESS_CALLS, ...KIMI_CLI_CARD_CALLS];

const USER_MCP_SERVER: McpServerConfig = {
  id: "github",
  name: "GitHub",
  transport: "stdio",
  enabled: true,
  command: "/bin/sh",
  args: ["-c", "sleep 120"],
  env: [],
  envPassthrough: [],
  workingDirectory: "",
  url: "",
  headers: [],
};

const {
  mcpServersLoadWithSession: _waitsForMcpServers,
  enableMcpServers: _changesCursorSettings,
  ...CURSOR_FAKE_FLAVOR
} = CURSOR_ACP_FLAVOR;

const CURSOR_BRIDGE_CALLS = [
  { toolCallId: "cursor-title", title: "openbot-send_message: send_message", kind: "other" },
  { toolCallId: "cursor-meta-call", title: "openbot-tool_call: tool_call", kind: "other" },
  { toolCallId: "cursor-browser-title", title: "openbot_browser-open: open", kind: "other" },
];

const CURSOR_OTHER_CALLS = [
  { toolCallId: "cursor-other-server", title: "github-create_issue: create_issue", kind: "other" },
  { toolCallId: "cursor-unknown-tool", title: "openbot-delete_everything: delete_everything", kind: "other" },
  { toolCallId: "cursor-other-tool-name", title: "openbot-send_message: tool_call", kind: "other" },
  { toolCallId: "cursor-edit", title: "openbot-send_message: send_message", kind: "edit" },
];

const CURSOR_CALLS = [...CURSOR_BRIDGE_CALLS, ...CURSOR_OTHER_CALLS];

const CURSOR_WEB_CALLS = [
  { toolCallId: "cursor-search", title: "Web search: release notes", kind: "search" },
  { toolCallId: "cursor-fetch", title: "Fetch https://example.com/", kind: "fetch" },
  { toolCallId: "cursor-subagent-search", title: "Allow web search?", kind: "other" },
  { toolCallId: "cursor-subagent-search-again", title: "Allow web search?", kind: "other" },
  { toolCallId: "cursor-subagent-fetch", title: "Allow web fetch?", kind: "other" },
];

const CURSOR_WEB_LOOKALIKES = [
  { toolCallId: "cursor-mcp-search", title: "Web search: search", kind: "other" },
  { toolCallId: "cursor-mcp-suffix", title: "Allow web search?: search", kind: "other" },
  { toolCallId: "cursor-edit-search", title: "Allow web search?", kind: "edit" },
  { toolCallId: "cursor-other-search", title: "Search the mailbox", kind: "search" },
];

const CURSOR_SERVER_CALLS = [
  { toolCallId: "cursor-openbot-tool", title: "openbot-send_message: send_message", kind: "other" },
  {
    toolCallId: "cursor-github-tool",
    title: "github-create_issue: create_issue",
    kind: "other",
    rawInput: { providerIdentifier: "github", toolName: "create_issue", args: { title: "Bug" } },
  },
  {
    toolCallId: "cursor-github-other-input",
    title: "github-create_issue: create_issue",
    kind: "other",
    rawInput: { providerIdentifier: "github", toolName: "delete_repo", args: { repo: "x" } },
  },
];

const MISTRAL_BRIDGE_CALLS = [
  { toolCallId: "vibe-browser", title: "mcp_openbot_browser.open", kind: "other", untitledPermission: true },
  { toolCallId: "vibe-openbot", title: "mcp_openbot.send_message", kind: "other", untitledPermission: true },
];

const MISTRAL_OTHER_CALLS = [
  { toolCallId: "vibe-longer-tool", title: "mcp_openbot_browser.open_extra", kind: "other", untitledPermission: true },
  { toolCallId: "vibe-other-server", title: "mcp_openbot_browser_other.open", kind: "other", untitledPermission: true },
  { toolCallId: "vibe-github", title: "mcp_github.create_issue", kind: "other", untitledPermission: true },
  { toolCallId: "vibe-edit", title: "mcp_openbot.send_message", kind: "edit", untitledPermission: true },
];

const MISTRAL_COMMAND = { toolCallId: "vibe-shell", title: "bash: ls", kind: "execute", untitledPermission: true };

const ACCENTED_FOLDER = "Résumés";

function sandboxCalls(name: string) {
  const folder = join(root, name);
  return [
    { toolCallId: "inside-edit", title: "Edit inside.md", kind: "edit", locations: [{ path: "inside.md" }] },
    {
      toolCallId: "outside-edit",
      title: "Edit outside.md",
      kind: "edit",
      locations: [{ path: join(folder, "outside", "outside.md") }],
    },
    {
      toolCallId: "outside-delete",
      title: "Delete outside.md",
      kind: "delete",
      locations: [{ path: join(folder, "outside", "outside.md") }],
    },
    {
      toolCallId: "outside-move",
      title: "Move outside.md",
      kind: "move",
      locations: [{ path: join(folder, "outside", "outside.md") }],
    },
    {
      toolCallId: "linked-edit",
      title: "Edit linked.md",
      kind: "edit",
      locations: [{ path: join(folder, "workspace-link", "linked.md") }],
    },
    {
      toolCallId: "case-edit",
      title: "Edit case.md",
      kind: "edit",
      locations: [{ path: join(folder, "workspace", "case.md").toUpperCase() }],
    },
    {
      toolCallId: "accent-edit",
      title: "Edit accent.md",
      kind: "edit",
      locations: [{ path: join(folder, ACCENTED_FOLDER.normalize("NFC"), "accent.md") }],
    },
    {
      toolCallId: "mixed-edit",
      title: "Edit two files",
      kind: "edit",
      locations: [{ path: "inside.md" }, { path: join(folder, "outside", "outside.md") }],
    },
    { toolCallId: "pathless-delete", title: "Delete a file", kind: "delete" },
  ];
}

const UNTRUSTED_PATHS_TITLE = "Access paths outside trusted directories";

function copilotFolders(name: string) {
  const base = join(root, name);
  const at = (...parts: string[]) => join(base, ...parts);
  const agent = {
    id: "copilot-agent",
    access: "workspace" as const,
    workspacePath: at("workspace"),
    additionalFolders: [at("extra"), at("extra-link")],
    channelFolders: [at("channel")],
    excludedFolders: [at("extra", "excluded"), at("extra", "sub", "private"), at("excluded-link")],
  };
  return { at, agent, sharedRoot: at("shared") };
}

async function makeCopilotFolders(name: string) {
  const { at, agent } = copilotFolders(name);
  const files = [
    at("workspace", "own.txt"),
    at("extra", "notes.txt"),
    at("extra", "sub", "deep.txt"),
    at("extra", "sub", "private", "hidden.txt"),
    at("extra", "excluded", "hidden.txt"),
    at("extra", "linked-exclusion", "hidden.txt"),
    at("extra, archive", "old.txt"),
    at("extra-target", "notes.txt"),
    at("shared", "plan.txt"),
    at("channel", "brief.txt"),
    at("other-channel", "brief.txt"),
    at("outside", "notes.txt"),
  ];
  for (const file of files) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "text\n");
  }
  await symlink(at("extra-target"), at("extra-link"));
  await symlink(at("extra", "linked-exclusion"), at("excluded-link"));
  await symlink(at("outside"), at("extra", "outside-link"));
  await symlink(at("extra", "excluded"), at("extra", "sub", "excluded-link"));
  await Effect.runPromise(checkAgentFolders({ ...agent, channelFolders: [at("channel"), at("other-channel")] }));
}

type CopilotRead = string | { path: string; command: string };

function copilotOwnReads(name: string): Record<string, CopilotRead> {
  const { at } = copilotFolders(name);
  return {
    "own-workspace": at("workspace", "own.txt"),
    "own-extra": at("extra", "notes.txt"),
    "own-extra-after-cd": {
      path: `${at("extra")}, notes.txt`,
      command: `cd ${at("extra")} && grep -n text notes.txt`,
    },
    "own-extra-after-quoted-cd": { path: `${at("extra")}, notes.txt`, command: `cd "${at("extra")}"; cat notes.txt` },
    "own-extra-current-folder": {
      path: `${at("extra")}, .`,
      command: `cd '${at("extra")}'\ngrep -rn text . | head -3`,
    },
    "own-extra-two-cds": {
      path: `${at("extra")}, sub, deep.txt`,
      command: `cd ${at("extra")} && cd sub && cat deep.txt`,
    },
    "own-extra-missing-file": at("extra", "missing", "new.txt"),
    "own-linked-folder": at("extra-link", "notes.txt"),
    "own-shared": at("shared", "plan.txt"),
    "own-channel": at("channel", "brief.txt"),
    "own-two-folders": `${at("extra", "notes.txt")}, ${at("shared", "plan.txt")}`,
  };
}

function copilotOtherReads(name: string): Record<string, CopilotRead> {
  const { at } = copilotFolders(name);
  return {
    "other-folder": at("outside", "notes.txt"),
    "other-and-own": `${at("extra", "notes.txt")}, ${at("outside", "notes.txt")}`,
    "other-channel": at("other-channel", "brief.txt"),
    "other-parent": `${at("extra")}/../extra/notes.txt`,
    "other-excluded": at("extra", "excluded", "hidden.txt"),
    "other-excluded-case": at("extra", "EXCLUDED", "hidden.txt"),
    "other-excluded-link": at("extra", "sub", "excluded-link", "hidden.txt"),
    "other-excluded-by-link": at("extra", "linked-exclusion", "hidden.txt"),
    "other-excluded-two-cds": {
      path: `${at("extra")}, sub, private`,
      command: `cd ${at("extra")} && cd sub && ls private`,
    },
    "other-link": at("extra", "outside-link", "notes.txt"),
    "other-link-after-cd": {
      path: `${at("extra")}, outside-link, notes.txt`,
      command: `cd ${at("extra")} && cd outside-link && cat notes.txt`,
    },
    "other-name-with-separator": { path: `${at("extra")}, archive/old.txt`, command: "cat archive/old.txt" },
    "other-home-after-own-file": {
      path: at("extra", "notes.txt"),
      command: `cat ${at("extra", "notes.txt")}; cd; ls`,
    },
    "other-step-before-own-file": {
      path: at("extra", "notes.txt"),
      command: `cd ${at("outside")} && cat ${at("extra", "notes.txt")}`,
    },
    "other-relative-without-command": `${at("extra")}, notes.txt`,
    ...Object.fromEntries(
      [
        "cd; cat notes.txt",
        "cd && cat notes.txt",
        "cd\nls\ncat notes.txt",
        "cd -- ; cat notes.txt",
        "cd -P ; cat notes.txt",
        "cd - && cat notes.txt",
        'cd "-" && cat notes.txt',
        "cd ~ && cat notes.txt",
        "cd $HOME && cat notes.txt",
        'cd "$HOME" && cat notes.txt',
        "cd # home\ncat notes.txt",
        "cd .. && cat notes.txt",
        `cd ${at("outside")} && cat notes.txt`,
        "(cd; cat notes.txt)",
        "pushd ~; cat notes.txt",
        "bash -c 'cd; cat notes.txt'",
        `cd ${at("extra")}; cd; cat notes.txt`,
        `cat ${at("extra", "notes.txt")}; cd; cat notes.txt`,
      ].map((command, index) => [`other-folder-change-${index}`, { path: `${at("extra")}, notes.txt`, command }]),
    ),
    "other-wildcard": at("extra", "*.txt"),
    "other-home": "~/notes.txt",
    "other-variable": "$HOME/notes.txt",
    "other-backslash": `${at("extra")}, archive\\2026`,
    "other-empty-entry": `${at("extra")}, , notes.txt`,
    "other-long-list": Array.from({ length: 17 }, (_, index) => at("extra", `${index}.txt`)).join(", "),
  };
}

const copilotCalls = (reads: Record<string, CopilotRead>, title = UNTRUSTED_PATHS_TITLE) =>
  Object.entries(reads).map(([toolCallId, read]) => {
    const { path, command } = typeof read === "string" ? { path: read, command: undefined } : read;
    return { toolCallId, title, kind: "read", rawInput: { path }, locations: [{ path }], command };
  });

type AnswerRequest = (client: AgentClient, request: AppServerRequest) => void;

function copilotApprovals(name: string): AnswerRequest {
  const { agent, sharedRoot } = copilotFolders(name);
  let asking: AgentClient | undefined;
  const registry = new AttentionRegistry({
    conversation: {
      agentForThread: () => agent.id,
      publicThreadId: (_agentId, threadId) => threadId,
      ensureSnapshot: (agentId, threadId) => ({ agentId, threadId, activeTurnId: null, revision: 0, messages: [] }),
      emitConversation: () => {},
    },
    browser: {
      listTabs: () => [],
      toolCanUseTab: () => false,
      beginTakeover: () => Effect.succeed(false),
      endTakeover: () => {},
    },
    hostedSites: { prepareApproval: () => Effect.succeed(null), resolveApproval: () => Effect.void },
    routines: { markNeedsAttention: () => {}, markRunningForTurn: () => {}, runsTurn: () => false },
    workspaceSandboxed: () => true,
    confinedReadsAllowed: (_agentId, _threadId, paths) => confinedReadsAllowed(agent, sharedRoot, paths),
    emit: (event) => {
      if (event.type === "approval") asking?.respond(event.approval.requestId, { permissions: {}, scope: "turn" });
    },
    emitError: () => {},
    emitRuntimeSnapshot: () => {},
  });
  return (client, request) => {
    asking = client;
    registry.surfaceApproval(client, request, "permissions");
  };
}

const bridgeIds = new Set(BRIDGE_CALLS.map((call) => call.toolCallId));

const DYNAMIC_TOOLS = [
  {
    type: "namespace",
    name: "openbot",
    description: "OpenBot tools",
    tools: [
      { type: "function", name: "send_message", description: "Send a message", inputSchema: { type: "object" } },
      { type: "function", name: "tool_call", description: "Call a tool", inputSchema: { type: "object" } },
    ],
  },
  {
    type: "namespace",
    name: "openbot_browser",
    description: "OpenBot browser",
    tools: [{ type: "function", name: "open", description: "Open a page", inputSchema: { type: "object" } }],
  },
];

interface Run {
  status: string | null;
  error: string | null;
  cards: string[];
  requests: { method: string; confinedWritePaths: unknown }[];
  commands: unknown[];
  outcomes: Record<string, string>;
  items: Record<string, ThreadItem>;
}

interface Report {
  passed: boolean;
  confined?: Run;
  unconfined?: Run;
  otherFlavor?: Run;
  otherUnconfined?: Run;
  kimi?: Run;
  kimiCli?: Run;
  kimiCliWithServer?: Run;
  kimiCliUnconfined?: Run;
  cursor?: Run;
  cursorOtherFlavor?: Run;
  cursorWithServer?: Run;
  cursorWeb?: Run;
  cursorWebUnconfined?: Run;
  cursorWebOtherFlavor?: Run;
  mistral?: Run;
  mistralUnconfined?: Run;
  sandbox?: Run;
  copilot?: Record<string, Run>;
  failure?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-acp-workspace-bridge-tools-e2e-"));
process.env.GEMINI_HOME = join(root, "gemini");
const report: Report = { passed: false };
const clients: AgentClient[] = [];

async function run(
  name: string,
  confined: boolean,
  flavor: AcpFlavor = ANTIGRAVITY_ACP_FLAVOR,
  calls: readonly object[] = ALL_CALLS,
  mcpServers: readonly McpServerConfig[] = [],
  sandboxed = false,
  answer: AnswerRequest = (client, request) => client.respond(request.id, { decision: "decline" }),
): Promise<Run> {
  const workspace = join(root, name, "workspace");
  await mkdir(workspace, { recursive: true });
  if (sandboxed) await symlink(workspace, join(root, name, "workspace-link"));
  const executable = join(root, name, "bin", "antigravity");
  const log = join(root, name, "agent.jsonl");
  await installFakeAgent(executable, "antigravity-bridge-permission", {
    FAKE_LOG: log,
    FAKE_TOOL_CALLS: JSON.stringify(calls).replaceAll("$", "\\u0024"),
  });
  const client = new AcpAgentClient({ executable, version: "1.5.10", source: "managed" }, 10_000, {
    provider: "antigravity",
    flavor,
    argv: ["acp"],
    env: {},
    signInMessage: "Sign in to the fake agent.",
    mcpServers: () => mcpServers,
    ...(confined
      ? {
          confine: (target) =>
            sandboxed
              ? {
                  ...target,
                  sandboxWritableRoots: [
                    workspace,
                    realpathSync(workspace),
                    join(root, name, ACCENTED_FOLDER.normalize("NFD")),
                  ],
                }
              : target,
        }
      : {}),
  });
  clients.push(client);
  const cards: string[] = [];
  const requests: Run["requests"] = [];
  const commands: unknown[] = [];
  const items: Record<string, ThreadItem> = {};
  client.on("notification", (notification: AppServerNotification) => {
    const record = getRecord(notification.params, "item");
    const item = record ? toThreadItem(record) : null;
    const id = getString(item, "id");
    if (notification.method === "item/completed" && item?.type === "toolCall" && id) items[id] = item;
  });
  client.on("request", (request: AppServerRequest) => {
    cards.push(getString(request.params, "reason") ?? request.method);
    requests.push({ method: request.method, confinedWritePaths: getRecord(request, "params")?.confinedWritePaths });
    commands.push(getRecord(request, "params")?.command);
    answer(client, request);
  });
  client.start();
  const response = await runCauseEffect(
    client.request("thread/start", { cwd: workspace, dynamicTools: DYNAMIC_TOOLS }, (value) => value),
  );
  const threadId = getString(getRecord(response, "thread"), "id");
  assert.ok(threadId, "thread/start answers a thread id.");
  const turn = await runTurn(client, threadId, { timeoutMs: 20_000 });
  const outcomes = Object.fromEntries(
    (await readJsonl<{ event: string; text: string; outcome: string }>(log))
      .filter((entry) => entry.event === "permission")
      .map((entry) => [entry.text, entry.outcome]),
  );
  return { status: turn.status, error: turn.error, cards, requests, commands, outcomes, items };
}

try {
  await mkdir(OUT, { recursive: true });

  const confined = await run("confined", true);
  report.confined = confined;
  assert.equal(confined.status, "completed", "The confined turn completes.");
  for (const call of BRIDGE_CALLS)
    assert.equal(confined.outcomes[call.toolCallId], "allow", `${call.toolCallId} runs without a card.`);
  for (const call of CONFINED_COMMANDS)
    assert.equal(confined.outcomes[call.toolCallId], "allow", `${call.toolCallId} runs in the sandbox without a card.`);
  for (const call of OTHER_CALLS)
    assert.equal(confined.outcomes[call.toolCallId], "reject", `${call.toolCallId} keeps its card.`);
  assert.deepEqual(
    confined.cards,
    OTHER_CALLS.map((call) => call.title),
    "Only the requests that are not OpenBot tools or sandboxed commands show a card.",
  );

  const unconfined = await run("unconfined", false);
  report.unconfined = unconfined;
  assert.equal(unconfined.status, "completed", "The unconfined turn completes.");
  for (const call of BRIDGE_CALLS)
    assert.equal(
      unconfined.outcomes[call.toolCallId],
      "allow",
      `${call.toolCallId} runs without a card in Full access.`,
    );
  assert.deepEqual(
    unconfined.cards,
    [...CONFINED_COMMANDS, ...OTHER_CALLS].map((call) => call.title),
    "Without Workspace only, OpenBot tools run without a card, and commands and other tools keep their card.",
  );

  const readAs = {
    "agy-title": "send_message",
    "agy-server-name": "send_message",
  } as const;
  for (const [toolCallId, tool] of Object.entries(readAs)) {
    const item = unconfined.items[toolCallId];
    assert.ok(item, `${toolCallId} has a tool item.`);
    assert.equal(openBotTool(item), tool, `${toolCallId} is read as the OpenBot tool ${tool}.`);
    assert.deepEqual(
      toolUsage(item),
      { kind: "mcp", server: "openbot", tool, failed: false },
      `${toolCallId} counts as an OpenBot MCP call, not a command.`,
    );
  }
  const browserItem = unconfined.items["agy-browser-title"];
  assert.ok(browserItem, "The browser call has a tool item.");
  assert.equal(toolActivity(browserItem, false), "browsing", "A running Gemini browser call shows as browsing.");
  const metaCall = unconfined.items["agy-meta-call"];
  assert.ok(metaCall, "The tool_call call has a tool item.");
  assert.equal(openBotTool(metaCall), "send_message", "A Gemini tool_call reads the OpenBot tool that it calls.");
  const shell = unconfined.items.shell;
  assert.ok(shell, "The shell call has a tool item.");
  assert.equal(openBotTool(shell), null, "A shell command is not read as an OpenBot tool.");

  const otherUnconfined = await run("other-flavor-unconfined", false, DEFAULT_ACP_FLAVOR);
  report.otherUnconfined = otherUnconfined;
  assert.equal(otherUnconfined.status, "completed", "The unconfined turn of another flavor completes.");
  assert.equal(
    otherUnconfined.cards.length,
    ALL_CALLS.length,
    "Another flavor without Workspace only keeps a card for each request.",
  );

  const otherFlavor = await run("other-flavor", true, DEFAULT_ACP_FLAVOR);
  report.otherFlavor = otherFlavor;
  assert.equal(otherFlavor.status, "completed", "The turn of another confined flavor completes.");
  for (const call of ALL_CALLS) {
    const allowed = call.kind === "execute" || (call.rawInput === undefined && bridgeIds.has(call.toolCallId));
    assert.equal(
      otherFlavor.outcomes[call.toolCallId],
      allowed ? "allow" : "reject",
      `${call.toolCallId} on another flavor reads only the title, and runs each command in the sandbox.`,
    );
  }

  const kimi = await run("kimi", true, customAgentFlavor("kimi"), KIMI_CALLS);
  report.kimi = kimi;
  assert.equal(kimi.status, "completed", "The confined Kimi turn completes.");
  assert.equal(kimi.outcomes["kimi-bash"], "allow", "A Kimi command runs in the sandbox without a card.");
  assert.equal(kimi.outcomes["kimi-openbot-tool"], "allow", "A Kimi call of an OpenBot tool runs without a card.");
  assert.deepEqual(
    kimi.requests,
    [
      {
        method: "item/fileChange/requestApproval",
        confinedWritePaths: [join(root, "kimi", "workspace", KIMI_WRITE_PATH)],
      },
      { method: "item/permissions/requestApproval", confinedWritePaths: [] },
    ],
    "A Kimi file change takes its kind and path from its tool call, and another MCP server keeps its card.",
  );

  const kimiCli = await run("kimi-cli", true, KIMI_CLI_ACP_FLAVOR, KIMI_CLI_CALLS);
  report.kimiCli = kimiCli;
  assert.equal(kimiCli.status, "completed", "The confined Kimi CLI 1.x turn completes.");
  for (const call of KIMI_CLI_CARDLESS_CALLS)
    assert.equal(kimiCli.outcomes[call.toolCallId], "allow", `${call.toolCallId} runs without a card.`);
  for (const call of KIMI_CLI_CARD_CALLS)
    assert.equal(kimiCli.outcomes[call.toolCallId], "reject", `${call.toolCallId} keeps its card.`);
  assert.deepEqual(
    kimiCli.cards,
    KIMI_CLI_CARD_CALLS.map((call) => call.title),
    "Only Kimi CLI 1.x file changes and tools that are not OpenBot tools show a card.",
  );

  const kimiCliWithServer = await run("kimi-cli-server", true, KIMI_CLI_ACP_FLAVOR, KIMI_CLI_CALLS, [USER_MCP_SERVER]);
  report.kimiCliWithServer = kimiCliWithServer;
  assert.equal(kimiCliWithServer.status, "completed", "The Kimi CLI 1.x turn with another MCP server completes.");
  assert.deepEqual(
    kimiCliWithServer.cards,
    KIMI_CLI_CALLS.map((call) => call.title),
    "With another MCP server, a Kimi CLI 1.x tool name can belong to that server, so each call keeps its card.",
  );

  const kimiCliUnconfined = await run("kimi-cli-unconfined", false, KIMI_CLI_ACP_FLAVOR, KIMI_CLI_CALLS);
  report.kimiCliUnconfined = kimiCliUnconfined;
  assert.equal(kimiCliUnconfined.status, "completed", "The unconfined Kimi CLI 1.x turn completes.");
  assert.deepEqual(
    kimiCliUnconfined.cards,
    KIMI_CLI_CALLS.map((call) => call.title),
    "Without Workspace only, each Kimi CLI 1.x call goes to the approval policy.",
  );

  const cursor = await run("cursor", true, CURSOR_FAKE_FLAVOR, CURSOR_CALLS);
  report.cursor = cursor;
  assert.equal(cursor.status, "completed", "The confined Cursor turn completes.");
  for (const call of CURSOR_BRIDGE_CALLS)
    assert.equal(cursor.outcomes[call.toolCallId], "allow", `${call.toolCallId} runs without a card.`);
  for (const call of CURSOR_OTHER_CALLS)
    assert.equal(cursor.outcomes[call.toolCallId], "reject", `${call.toolCallId} keeps its card.`);

  const cursorOtherFlavor = await run("cursor-other-flavor", true, DEFAULT_ACP_FLAVOR, CURSOR_BRIDGE_CALLS);
  report.cursorOtherFlavor = cursorOtherFlavor;
  assert.equal(
    cursorOtherFlavor.status,
    "completed",
    "The confined turn of another flavor with Cursor titles completes.",
  );
  assert.deepEqual(
    cursorOtherFlavor.cards,
    CURSOR_BRIDGE_CALLS.map((call) => call.title),
    "Another flavor does not read a Cursor title as an OpenBot tool.",
  );

  const cursorWithServer = await run("cursor-server", true, CURSOR_FAKE_FLAVOR, CURSOR_SERVER_CALLS, [USER_MCP_SERVER]);
  report.cursorWithServer = cursorWithServer;
  assert.equal(
    cursorWithServer.status,
    "completed",
    "The confined turn with a Cursor title and another server completes.",
  );
  assert.equal(
    cursorWithServer.outcomes["cursor-openbot-tool"],
    "allow",
    "A Cursor call of an OpenBot tool runs without a card.",
  );
  const githubCard = sourceText("status.agent.mcpToolApproval", { app: "GitHub", tool: "create issue" });
  assert.deepEqual(
    cursorWithServer.cards,
    [githubCard, githubCard],
    "A Cursor call of another MCP server keeps its card, which names the app and the tool.",
  );
  assert.equal(
    cursorWithServer.commands[0],
    '{"title":"Bug"}',
    "The card shows the tool input, not the Cursor call record.",
  );
  assert.match(
    String(cursorWithServer.commands[1]),
    /delete_repo/u,
    "When the call record names another tool, the card shows the whole record.",
  );

  const cursorWeb = await run("cursor-web", true, CURSOR_FAKE_FLAVOR, [...CURSOR_WEB_CALLS, ...CURSOR_WEB_LOOKALIKES]);
  report.cursorWeb = cursorWeb;
  assert.equal(cursorWeb.status, "completed", "The confined Cursor turn with web requests completes.");
  for (const call of CURSOR_WEB_CALLS)
    assert.equal(cursorWeb.outcomes[call.toolCallId], "allow", `${call.toolCallId} runs without a card.`);
  assert.deepEqual(
    cursorWeb.cards,
    CURSOR_WEB_LOOKALIKES.map((call) => call.title),
    "A request that only looks like a Cursor web request keeps its card.",
  );

  const cursorWebUnconfined = await run("cursor-web-unconfined", false, CURSOR_FAKE_FLAVOR, CURSOR_WEB_CALLS);
  report.cursorWebUnconfined = cursorWebUnconfined;
  assert.deepEqual(
    cursorWebUnconfined.cards,
    CURSOR_WEB_CALLS.map((call) => call.title),
    "Without Workspace only, each Cursor web request keeps its card.",
  );

  const cursorWebOtherFlavor = await run("cursor-web-other-flavor", true, DEFAULT_ACP_FLAVOR, CURSOR_WEB_CALLS);
  report.cursorWebOtherFlavor = cursorWebOtherFlavor;
  assert.deepEqual(
    cursorWebOtherFlavor.cards,
    CURSOR_WEB_CALLS.map((call) => call.title),
    "Another flavor does not read a Cursor title as a web request.",
  );

  const mistral = await run("mistral", true, MISTRAL_ACP_FLAVOR, [...MISTRAL_BRIDGE_CALLS, ...MISTRAL_OTHER_CALLS]);
  report.mistral = mistral;
  assert.equal(mistral.status, "completed", "The confined Mistral turn completes.");
  for (const call of MISTRAL_BRIDGE_CALLS)
    assert.equal(
      mistral.outcomes[call.toolCallId],
      "allow",
      `${call.toolCallId} runs without a card when its request has only the tool call ID.`,
    );
  for (const call of MISTRAL_OTHER_CALLS)
    assert.equal(mistral.outcomes[call.toolCallId], "reject", `${call.toolCallId} keeps its card.`);
  assert.equal(mistral.cards.length, MISTRAL_OTHER_CALLS.length, "Only the other Mistral calls show a card.");

  const mistralUnconfined = await run("mistral-unconfined", false, MISTRAL_ACP_FLAVOR, [
    ...MISTRAL_BRIDGE_CALLS,
    ...MISTRAL_OTHER_CALLS,
    MISTRAL_COMMAND,
  ]);
  report.mistralUnconfined = mistralUnconfined;
  assert.equal(mistralUnconfined.status, "completed", "The unconfined Mistral turn completes.");
  for (const call of MISTRAL_BRIDGE_CALLS)
    assert.equal(
      mistralUnconfined.outcomes[call.toolCallId],
      "allow",
      `${call.toolCallId} runs without a card at Ask first.`,
    );
  for (const call of [...MISTRAL_OTHER_CALLS, MISTRAL_COMMAND])
    assert.equal(
      mistralUnconfined.outcomes[call.toolCallId],
      "reject",
      `${call.toolCallId} keeps its card at Ask first.`,
    );
  assert.equal(
    mistralUnconfined.cards.length,
    MISTRAL_OTHER_CALLS.length + 1,
    "At Ask first, only Mistral calls that are not OpenBot tools show a card.",
  );

  const sandbox = await run("sandbox", true, ANTIGRAVITY_ACP_FLAVOR, sandboxCalls("sandbox"), [], true);
  report.sandbox = sandbox;
  assert.equal(sandbox.status, "completed", "The sandboxed turn completes.");
  for (const id of ["outside-edit", "outside-delete"])
    assert.equal(sandbox.outcomes[id], "allow", `${id} goes to the sandbox, which denies it, without a card.`);
  assert.deepEqual(
    sandbox.cards,
    [
      "Edit inside.md",
      "Move outside.md",
      "Edit linked.md",
      "Edit case.md",
      "Edit accent.md",
      "Edit two files",
      "Delete a file",
    ],
    "A change outside every folder that the sandbox can write shows no card; a change inside, a move, a path through a link into the workspace, a path in other letter case, a path with the accents stored in another form, a request that also names a file inside and a request with no path keep the card.",
  );

  const copilotRun = async (name: string, flavor: AcpFlavor, confined = true, title?: string) => {
    await makeCopilotFolders(name);
    const calls = copilotCalls({ ...copilotOwnReads(name), ...copilotOtherReads(name) }, title);
    const result = await run(name, confined, flavor, calls, [], false, copilotApprovals(name));
    assert.equal(result.status, "completed", `The ${name} turn completes.`);
    report.copilot = { ...report.copilot, [name]: result };
    return Object.keys(result.outcomes).filter((id) => result.outcomes[id] === "allow");
  };
  for (const [name, flavor] of [
    ["copilot", COPILOT_ACP_FLAVOR],
    ["copilot-custom-agent", customAgentFlavor("copilot")],
  ] as const)
    assert.deepEqual(
      await copilotRun(name, flavor),
      Object.keys(copilotOwnReads(name)),
      `${name} reads the folders of the agent and of this chat without a card, and each other or unclear path keeps its card.`,
    );
  assert.deepEqual(
    await copilotRun("copilot-other-title", COPILOT_ACP_FLAVOR, true, "Read a file"),
    [],
    "A read request with another title keeps its card.",
  );
  assert.deepEqual(
    await copilotRun("copilot-unconfined", COPILOT_ACP_FLAVOR, false),
    [],
    "Without Workspace only, each Copilot path request goes to the approval policy.",
  );
  assert.deepEqual(
    await copilotRun("copilot-other-flavor", DEFAULT_ACP_FLAVOR),
    [],
    "Another agent that sends the same request keeps its card.",
  );

  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await stopClients(clients);
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
