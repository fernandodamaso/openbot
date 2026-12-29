import "./agent-context-platform";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { GAME_STUDIO_PROFILE } from "@openbot/contracts/game-studio";
import { type AgentSummary, DEFAULT_AGENT_DEFAULTS } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { userComputerTurnNote } from "../src/backend/agent/client-computer-tools";
import {
  type DeveloperInstructionOptions,
  developerInstructionParts,
  localTimeBlock,
  type MemoryContext,
  memoryContextUpdate,
} from "../src/backend/agent/developer-instructions";
import { finishCheckPrompt } from "../src/backend/agent/finish-check";
import {
  BUILTIN_TOOL_CATALOG,
  discoverTools,
  visibleDynamicTools,
  withCatalogTools,
  withChannelTools,
} from "../src/backend/agent/tool-catalog";
import { toolGuidance } from "../src/backend/agent/tool-guidance";
import { TurnContext } from "../src/backend/agent/turn-context";
import { OPENBOT_BROWSER_NAMESPACE } from "../src/backend/browser-tools";
import { claudeBrowserTools, claudeOpenBotTools } from "../src/backend/claude-client";
import type { DynamicToolNamespace } from "../src/backend/local-mcp-bridge";

const ROOT = resolve(import.meta.dirname, "..");
const label = process.argv.find((arg) => arg.startsWith("--label="))?.slice("--label=".length) ?? "latest";
const OUT_DIR = resolve(ROOT, ".openbot-build/hill-climb/harness-10x");

const bytes = (value: unknown) => Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value));
const tokens = (size: number) => Math.ceil(size / 4);

const baseAgent: AgentSummary = {
  id: "agent-1",
  name: "Ada",
  title: "Software Engineer",
  description: "Builds and maintains TypeScript services.",
  notifications: false,
  provider: "codex",
  model: "gpt-5.5",
  reasoningEffort: "high",
  threadId: null,
  workspacePath: "/workspace/repo",
  preview: "",
  updatedAt: null,
  avatarSeed: "agent-1",
  avatarHue: null,
  avatarUrl: null,
};

const minimalOptions = (provider: AgentSummary["provider"]): DeveloperInstructionOptions => ({
  platform: "darwin",
  sideThread: false,
  passwordVault: false,
  storedMemoryCount: 0,
  memoriesInTurns: true,
  teammatesInTurns: true,
  agentContextInTurns: provider === "claude",
  instructionsFileInTurns: provider === "claude",
  sectionTeammates: null,
  homeSkills: [],
});

const typicalDefaults = {
  ...DEFAULT_AGENT_DEFAULTS,
  computerUse: true,
  allowAutomation: true,
  quickAcknowledgement: true,
  commitCoAuthor: true,
};

const typicalOptions = (provider: AgentSummary["provider"]): DeveloperInstructionOptions => ({
  platform: "darwin",
  sideThread: false,
  passwordVault: true,
  vaultItems: { available: true, cards: true, contacts: true },
  agentCursorDrawn: true,
  mcpApps: true,
  deferredMcpServers: ["github", "linear", "notion"],
  storedMemoryCount: 8,
  memoriesInTurns: true,
  teammatesInTurns: true,
  agentContextInTurns: provider === "claude",
  instructionsFileInTurns: provider === "claude",
  folders: ["/workspace/extra"],
  sectionTeammates: {
    name: "Engineering",
    members: [
      { id: "agent-2", name: "Bob", title: "QA" },
      { id: "agent-3", name: "Cara", title: "Design" },
    ],
  },
  homeSkills: [
    {
      slug: "ship",
      description: "Review diff, open PR, wait for CI, and merge.",
      directory: "/home/user/.agents/skills/ship",
      file: "/home/user/.agents/skills/ship/SKILL.md",
    },
    {
      slug: "smoke",
      description: "Run local dev instance and verify user flows.",
      directory: "/home/user/.agents/skills/smoke",
      file: "/home/user/.agents/skills/smoke/SKILL.md",
    },
    {
      slug: "triage",
      description: "Check and fix confirmed bug reports.",
      directory: "/home/user/.agents/skills/triage",
      file: "/home/user/.agents/skills/triage/SKILL.md",
    },
    {
      slug: "openbot-charts",
      description: "Create interactive charts with Vega-Lite.",
      directory: "/home/user/.agents/skills/openbot-charts",
      file: "/home/user/.agents/skills/openbot-charts/SKILL.md",
    },
  ],
  workspaceSkills: ["repo-conventions", "release-checklist"],
});

async function measureClaudeMcp() {
  const empty = async () => ({ content: [] });
  const openbotDefs = claudeOpenBotTools(empty);
  const browserDefs = claudeBrowserTools(empty);
  const listed: Array<{ name: string; description?: string | undefined; inputSchema: unknown; alwaysLoad: boolean }> =
    [];
  for (const [serverName, defs] of [
    ["openbot", openbotDefs],
    [OPENBOT_BROWSER_NAMESPACE, browserDefs],
  ] as const) {
    const server = createSdkMcpServer({ name: serverName, version: "0.1.0", tools: [...defs] });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverTransport);
    const client = new Client({ name: "openbot-harness-bench", version: "0.0.0" });
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      for (const tool of tools) {
        const alwaysLoad = isDynamicRecord(tool._meta) && tool._meta["anthropic/alwaysLoad"] === true;
        listed.push({
          name: `mcp__${serverName}__${tool.name}`,
          description: tool.description,
          inputSchema: tool.inputSchema,
          alwaysLoad,
        });
      }
    } finally {
      await client.close();
      await server.instance.close();
    }
  }
  const allPayload = listed.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  const alwaysLoadPayload = listed
    .filter((tool) => tool.alwaysLoad)
    .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  return {
    allCount: allPayload.length,
    allBytes: bytes(allPayload),
    alwaysLoadCount: alwaysLoadPayload.length,
    alwaysLoadBytes: bytes(alwaysLoadPayload),
    alwaysLoadNames: alwaysLoadPayload.map((tool) => tool.name),
  };
}

const SEARCH_QUERIES: ReadonlyArray<{ query: string; expectedTop1?: string; expectedAny: string }> = [
  { query: "create routine", expectedTop1: "openbot.create_routine", expectedAny: "openbot.create_routine" },
  { query: "browser open", expectedAny: "openbot_browser.open" },
  { query: "send email gmail", expectedAny: "openbot.email_send" },
  { query: "list tables", expectedTop1: "openbot.list_tables", expectedAny: "openbot.list_tables" },
  { query: "create workflow", expectedAny: "openbot.edit_workflow" },
  { query: "fill credit card", expectedAny: "openbot_browser.fill_card" },
  { query: "publish site", expectedTop1: "openbot.publish_site", expectedAny: "openbot.publish_site" },
  { query: "search history", expectedAny: "openbot.history_search" },
  { query: "save mcp server", expectedTop1: "openbot.save_mcp_server", expectedAny: "openbot.save_mcp_server" },
  { query: "list channels", expectedTop1: "openbot.list_channels", expectedAny: "openbot.list_channels" },
  { query: "read document pdf", expectedAny: "openbot.read_document" },
  {
    query: "create webhook routine",
    expectedTop1: "openbot.create_webhook_routine",
    expectedAny: "openbot.create_webhook_routine",
  },
];

function measureToolSearch() {
  let totalBytes = 0;
  let maxBytes = 0;
  let top1Hits = 0;
  let top1Total = 0;
  let anyHits = 0;
  const details: Record<string, { bytes: number; top1: string | null; hitTop1: boolean | null; hitAny: boolean }> = {};
  for (const item of SEARCH_QUERIES) {
    const result = discoverTools(
      {
        threadId: "t",
        turnId: "t",
        callId: "c",
        namespace: "openbot",
        tool: "tool_search",
        arguments: { query: item.query },
      },
      "codex",
    );
    const size = bytes(result);
    totalBytes += size;
    if (size > maxBytes) maxBytes = size;
    const rawTools = isDynamicRecord(result) && Array.isArray(result.tools) ? result.tools : [];
    const matches = rawTools.flatMap((item) => (isDynamicRecord(item) && isString(item.name) ? [item.name] : []));
    const top1 = matches[0] ?? null;
    const hitAny = matches.includes(item.expectedAny);
    if (hitAny) anyHits += 1;
    let hitTop1: boolean | null = null;
    if (item.expectedTop1) {
      top1Total += 1;
      hitTop1 = top1 === item.expectedTop1;
      if (hitTop1) top1Hits += 1;
    }
    details[item.query] = { bytes: size, top1, hitTop1, hitAny };
  }
  return {
    queryCount: SEARCH_QUERIES.length,
    totalBytes,
    avgBytes: Math.round(totalBytes / SEARCH_QUERIES.length),
    maxBytes,
    top1Accuracy: `${top1Hits}/${top1Total}`,
    recallAccuracy: `${anyHits}/${SEARCH_QUERIES.length}`,
    details,
  };
}

function measurePrefixStability() {
  const baselineClaude = developerInstructionParts(
    { ...baseAgent, provider: "claude" },
    "/shared",
    [],
    "/automation",
    DEFAULT_AGENT_DEFAULTS,
    typicalOptions("claude"),
  ).instructions;
  const mutations: Array<{ name: string; instructions: string }> = [
    {
      name: "workspacePath",
      instructions: developerInstructionParts(
        { ...baseAgent, provider: "claude", workspacePath: "/workspace/other-repo" },
        "/shared",
        [],
        "/automation",
        DEFAULT_AGENT_DEFAULTS,
        typicalOptions("claude"),
      ).instructions,
    },
    {
      name: "workspaceSkills",
      instructions: developerInstructionParts(
        { ...baseAgent, provider: "claude" },
        "/shared",
        [],
        "/automation",
        DEFAULT_AGENT_DEFAULTS,
        { ...typicalOptions("claude"), workspaceSkills: ["repo-conventions", "new-skill"] },
      ).instructions,
    },
    {
      name: "folders",
      instructions: developerInstructionParts(
        { ...baseAgent, provider: "claude" },
        "/shared",
        [],
        "/automation",
        typicalDefaults,
        { ...typicalOptions("claude"), folders: ["/workspace/extra", "/workspace/another"] },
      ).instructions,
    },
    {
      name: "computerUseNotReady",
      instructions: developerInstructionParts(
        { ...baseAgent, provider: "claude" },
        "/shared",
        [],
        "/automation",
        typicalDefaults,
        { ...typicalOptions("claude"), computerUseNotReady: true },
      ).instructions,
    },
    {
      name: "reactionsRefused",
      instructions: developerInstructionParts(
        { ...baseAgent, provider: "claude" },
        "/shared",
        [],
        "/automation",
        DEFAULT_AGENT_DEFAULTS,
        { ...typicalOptions("claude"), reactionsRefused: true },
      ).instructions,
    },
  ];
  const broken = mutations.filter((m) => m.instructions !== baselineClaude).map((m) => m.name);
  return { tested: mutations.length, brokenCount: broken.length, broken };
}

function measureMultiTurn() {
  const turnContext = new TurnContext();
  const baseMemory: MemoryContext = {
    memories: [{ id: "m1", text: "User prefers concise TypeScript.", origin: "manual" }],
    storedCount: 1,
    limit: 256,
  };
  const updatedSearchableMemory: MemoryContext = {
    memories: baseMemory.memories,
    storedCount: 2,
    limit: 256,
  };
  turnContext.set(
    "t1",
    {
      turnStyleReminder: true,
      memoryContext: baseMemory,
      agentContext: "agent-context-v1",
      sectionTeammates: null,
      savedLogins: false,
    },
    false,
  );

  const computerNote = userComputerTurnNote([
    {
      id: "c1",
      name: "MacBook Pro",
      platform: "darwin",
      home: "/Users/ada",
      shell: "zsh",
      access: "full",
      computerUse: true,
    },
  ]);
  const computerNoteBytes = bytes(computerNote);
  let turnContext20Bytes = 0;
  let localTime20Bytes = 0;
  let computerNote20TurnsBytes = 0;
  for (let turn = 1; turn <= 20; turn += 1) {
    if (turn === 5) {
      turnContext.set("t1", { turnStyleReminder: true, memoryContext: updatedSearchableMemory }, false);
    }
    const localTime = localTimeBlock(
      `Monday, 2026-12-28 20:${String(turn).padStart(2, "0")} in Europe/Warsaw (GMT+01:00)`,
    );
    const blocks = turnContext.take("t1", { openBotLocalTime: localTime, openBotSharedComputers: computerNote }, false);
    const sharedBlock = blocks.find((b) => b.includes("<openbot_shared_computers>"));
    if (sharedBlock) computerNote20TurnsBytes += bytes(sharedBlock);
    turnContext20Bytes += bytes(blocks.join("\n\n"));
    localTime20Bytes += bytes(localTime);
  }
  const searchableMemoryDeltaBytes = bytes(memoryContextUpdate(baseMemory, updatedSearchableMemory) ?? "");
  const finishCheckBytes = bytes(
    finishCheckPrompt({
      request: ["Fix the bug in parser.ts"],
      answer: "Updated parser.ts and verified the test passes.",
      earlierAnswers: [],
      context: [],
      steps: [
        {
          id: "s1",
          kind: "tool",
          toolName: "Edit",
          startedAt: "2026-12-28T20:00:00.000Z",
          endedAt: "2026-12-28T20:00:01.000Z",
          tool: "Edit",
          input: "parser.ts",
          result: "ok",
        },
      ],
      plan: null,
      continuations: 0,
      agentInstructions: "Rule line.\n".repeat(4000),
      agentInstructionsTruncated: false,
    }),
  );
  return {
    turnContext20Bytes,
    localTime20Bytes,
    searchableMemoryDeltaBytes,
    computerNotePerTurnBytes: computerNoteBytes,
    computerNote20TurnsBytes,
    finishCheckWith40KbAgentsMdBytes: finishCheckBytes,
  };
}

const claudeMin = developerInstructionParts(
  { ...baseAgent, provider: "claude" },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  minimalOptions("claude"),
);
const claudeTyp = developerInstructionParts(
  { ...baseAgent, provider: "claude" },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  typicalOptions("claude"),
);
const codexMin = developerInstructionParts(
  { ...baseAgent, provider: "codex" },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  minimalOptions("codex"),
);
const codexTyp = developerInstructionParts(
  { ...baseAgent, provider: "codex" },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  typicalOptions("codex"),
);
const piTyp = developerInstructionParts(
  { ...baseAgent, provider: "pi" },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  typicalOptions("pi"),
);
const opencodeTyp = developerInstructionParts(
  { ...baseAgent, provider: "opencode" },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  typicalOptions("opencode"),
);
const studio2d = developerInstructionParts(
  { ...baseAgent, provider: "claude", name: "App Studio", title: "App Studio", description: GAME_STUDIO_PROFILE },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  { ...minimalOptions("claude"), godotGames: false },
);
const studioGodot = developerInstructionParts(
  { ...baseAgent, provider: "claude", name: "App Studio", title: "App Studio", description: GAME_STUDIO_PROFILE },
  "/shared",
  [],
  "/automation",
  DEFAULT_AGENT_DEFAULTS,
  { ...minimalOptions("claude"), godotGames: true },
);

function asNamespaces(value: ReturnType<typeof visibleDynamicTools>): DynamicToolNamespace[] {
  return value.map((namespace) => ({
    type: "namespace" as const,
    name: namespace.name,
    description: namespace.description,
    tools: namespace.tools.map((tool) => {
      const properties: { [key: string]: object } = {};
      if (isDynamicRecord(tool.inputSchema.properties)) {
        for (const [key, item] of Object.entries(tool.inputSchema.properties)) {
          if (isDynamicRecord(item)) properties[key] = item;
        }
      }
      return {
        type: "function" as const,
        name: tool.name,
        description: tool.description,
        inputSchema: {
          type: "object" as const,
          ...(Object.keys(properties).length > 0 ? { properties } : {}),
          ...(Array.isArray(tool.inputSchema.required) ? { required: tool.inputSchema.required.filter(isString) } : {}),
        },
      };
    }),
  }));
}

const claudeMcp = await measureClaudeMcp();
const codexTools = visibleDynamicTools("codex");
const piTools = visibleDynamicTools("pi");
const opencodeTools = visibleDynamicTools("opencode");
const antigravityTools = visibleDynamicTools("antigravity");
const grokChannelTools = withChannelTools(asNamespaces(visibleDynamicTools("grok")));
const hermesTools = withCatalogTools(asNamespaces(visibleDynamicTools("hermes")), "hermes");

const guidanceSet = new Set(BUILTIN_TOOL_CATALOG.flatMap((entry) => toolGuidance(entry.namespace, entry.tool)));
const createRoutineSchema = BUILTIN_TOOL_CATALOG.find((e) => e.name === "openbot.create_routine")?.inputSchema;
const fillCardSchema = BUILTIN_TOOL_CATALOG.find((e) => e.name === "openbot_browser.fill_card")?.inputSchema;

const instructionsReport = {
  claudeMinimalBytes: bytes(claudeMin.instructions) + bytes(claudeMin.agentContext),
  claudeMinimalSystemBytes: bytes(claudeMin.instructions),
  claudeTypicalTotalBytes: bytes(claudeTyp.instructions) + bytes(claudeTyp.agentContext),
  claudeTypicalSystemBytes: bytes(claudeTyp.instructions),
  claudeTypicalAgentContextBytes: bytes(claudeTyp.agentContext),
  codexMinimalBytes: bytes(codexMin.instructions) + bytes(codexMin.agentContext),
  codexTypicalBytes: bytes(codexTyp.instructions) + bytes(codexTyp.agentContext),
  piTypicalBytes: bytes(piTyp.instructions) + bytes(piTyp.agentContext),
  opencodeTypicalBytes: bytes(opencodeTyp.instructions) + bytes(opencodeTyp.agentContext),
  studio2dTotalBytes: bytes(studio2d.instructions) + bytes(studio2d.agentContext),
  studioGodotTotalBytes: bytes(studioGodot.instructions) + bytes(studioGodot.agentContext),
};

const toolsReport = {
  claudeMcp,
  codexVisibleCount: codexTools.reduce((n, ns) => n + ns.tools.length, 0),
  codexVisibleBytes: bytes(codexTools),
  piVisibleCount: piTools.reduce((n, ns) => n + ns.tools.length, 0),
  piVisibleBytes: bytes(piTools),
  opencodeVisibleCount: opencodeTools.reduce((n, ns) => n + ns.tools.length, 0),
  opencodeVisibleBytes: bytes(opencodeTools),
  antigravityVisibleCount: antigravityTools.reduce((n, ns) => n + ns.tools.length, 0),
  antigravityVisibleBytes: bytes(antigravityTools),
  grokChannelCount: grokChannelTools.reduce((n, ns) => n + ns.tools.length, 0),
  grokChannelBytes: bytes(grokChannelTools),
  hermesCount: hermesTools.reduce((n, ns) => n + ns.tools.length, 0),
  hermesBytes: bytes(hermesTools),
  catalogSchemasBytes: BUILTIN_TOOL_CATALOG.reduce((s, e) => s + bytes(e.inputSchema), 0),
  catalogDescriptionsBytes: BUILTIN_TOOL_CATALOG.reduce((s, e) => s + bytes(e.description), 0),
  guidanceBytes: [...guidanceSet].reduce((s, g) => s + bytes(g), 0),
  createRoutineSchemaBytes: bytes(createRoutineSchema),
  fillCardSchemaBytes: bytes(fillCardSchema),
};

const searchReport = measureToolSearch();
const prefixReport = measurePrefixStability();
const multiTurnReport = measureMultiTurn();

const summary = {
  claudeFirstTurnBytes: instructionsReport.claudeTypicalTotalBytes + claudeMcp.alwaysLoadBytes,
  claudeFirstTurnEstTokens: tokens(instructionsReport.claudeTypicalTotalBytes + claudeMcp.alwaysLoadBytes),
  claudeFallbackFirstTurnBytes: instructionsReport.claudeTypicalTotalBytes + claudeMcp.allBytes,
  claudeFallbackFirstTurnEstTokens: tokens(instructionsReport.claudeTypicalTotalBytes + claudeMcp.allBytes),
  codexFirstTurnBytes: instructionsReport.codexTypicalBytes + toolsReport.codexVisibleBytes,
  codexFirstTurnEstTokens: tokens(instructionsReport.codexTypicalBytes + toolsReport.codexVisibleBytes),
  piFirstTurnBytes: instructionsReport.piTypicalBytes + toolsReport.piVisibleBytes,
  piFirstTurnEstTokens: tokens(instructionsReport.piTypicalBytes + toolsReport.piVisibleBytes),
  opencodeFirstTurnBytes: instructionsReport.opencodeTypicalBytes + toolsReport.opencodeVisibleBytes,
  opencodeFirstTurnEstTokens: tokens(instructionsReport.opencodeTypicalBytes + toolsReport.opencodeVisibleBytes),
  hermesFirstTurnBytes: instructionsReport.opencodeTypicalBytes + toolsReport.hermesBytes,
  hermesFirstTurnEstTokens: tokens(instructionsReport.opencodeTypicalBytes + toolsReport.hermesBytes),
  t3CodeReference: {
    claudeAppendPlusEagerBytes: 6965 + 2542,
    codexContextPlusDirectBytes: 8756 + 3010,
    acpDeferredProxyEagerBytes: 4389,
  },
};

const report = {
  label,
  summary,
  instructions: instructionsReport,
  tools: toolsReport,
  toolSearch: searchReport,
  prefixStability: prefixReport,
  multiTurn: multiTurnReport,
};

await mkdir(OUT_DIR, { recursive: true });
const outPath = resolve(OUT_DIR, `${label}.json`);
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
process.stdout.write(`report: ${outPath}\n`);
