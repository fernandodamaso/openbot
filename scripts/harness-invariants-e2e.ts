import assert from "node:assert/strict";
import {
  type AgentSummary,
  type BrowserElement,
  type BrowserSnapshot,
  type ConversationMessage,
  DEFAULT_AGENT_DEFAULTS,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { z } from "zod";
import { advertisedJsonSchema } from "../src/backend/agent/advertised-json-schema";
import { SHARED_COMPUTERS_CLEARED_NOTE } from "../src/backend/agent/client-computer-tools";
import {
  agentContextUpdate,
  developerInstructionParts,
  isTurnContextBlock,
  localTimeBlock,
  type MemoryContext,
  memoryContextUpdate,
  SHARED_COMPUTERS_START,
  withoutTurnContext,
} from "../src/backend/agent/developer-instructions";
import { finishCheckPrompt } from "../src/backend/agent/finish-check";
import { renderProviderHandoff } from "../src/backend/agent/handoff-history";
import { mcpToolCallResponse } from "../src/backend/agent/mcp-tools";
import { NATURAL_TURN_REMINDER, openBotOpeningPersonality } from "../src/backend/agent/openbot-personality";
import { openBotToolResult } from "../src/backend/agent/openbot-tool-result";
import { RunawayRepetitionWatch } from "../src/backend/agent/runaway-repetition";
import {
  BUILTIN_TOOL_CATALOG,
  discoverTools,
  resolveDeferredTool,
  visibleDynamicTools,
  withCatalogTools,
  withChannelTools,
} from "../src/backend/agent/tool-catalog";
import { toolGuidance } from "../src/backend/agent/tool-guidance";
import { TurnContext } from "../src/backend/agent/turn-context";
import {
  type DeliveredSnapshotPayload,
  deliverSnapshot,
  type FullSnapshotPayload,
  MAX_DELIVERED_SNAPSHOT_BYTES,
} from "../src/backend/browser-snapshot-delivery";
import { BROWSER_DYNAMIC_TOOLS, parseBrowserToolCall } from "../src/backend/browser-tools";
import type { DynamicToolNamespace } from "../src/backend/local-mcp-bridge";
import type { DynamicToolCallParams } from "../src/backend/protocol";
import { routineScheduleZodSchema } from "../src/backend/routine-tool-schema";

type CheckCase = {
  name: string;
  run: () => void;
};

const BASE_AGENT: AgentSummary = {
  id: "agent-1",
  name: "Mina",
  title: "Operations",
  description: "Handles daily checks.",
  notifications: false,
  provider: "claude",
  model: "claude-sonnet-4-6",
  reasoningEffort: "medium",
  threadId: null,
  workspacePath: "/workspaces/alpha",
  preview: "",
  updatedAt: null,
  avatarSeed: "mina",
  avatarHue: null,
  avatarUrl: null,
  computerUse: true,
};

function requireJsonObject(value: unknown): DynamicRecord {
  if (!isDynamicRecord(value)) throw new Error("Expected a JSON object.");
  return value;
}

function sampleMemories(): MemoryContext {
  return {
    memories: [
      {
        id: "mem-1",
        text: "The user prefers concise bullet-point reports with exact timestamps in Europe/Warsaw timezone.",
        origin: "manual",
      },
      {
        id: "mem-2",
        text: "Primary deployment staging cluster is eu-central-1 and requires smoke verification before release.",
        origin: "automatic",
      },
      {
        id: "mem-3",
        text: "Weekly engineering sync happens every Tuesday at 10:00 local time with the platform leads.",
        origin: "manual",
      },
      {
        id: "mem-4",
        text: "Always format currency figures with two decimal places and ISO currency codes.",
        origin: "automatic",
      },
    ],
    storedCount: 4,
    limit: 500,
  };
}

function toolCallParams(tool: string, args: unknown): DynamicToolCallParams {
  return {
    threadId: "thread-1",
    turnId: "turn-1",
    callId: "call-1",
    namespace: "openbot",
    tool,
    arguments: args,
  };
}

function browserElement(overrides: Partial<BrowserElement> & Pick<BrowserElement, "ref" | "name">): BrowserElement {
  return {
    role: "button",
    description: "",
    tag: "button",
    value: null,
    states: [],
    disabled: false,
    bounds: { x: 10, y: 20, width: 100, height: 32 },
    frame: null,
    ...overrides,
  };
}

function browserSnapshot(overrides: Partial<BrowserSnapshot> = {}): BrowserSnapshot {
  return {
    tabId: "tab-1",
    revision: 1,
    title: "Checkout",
    url: "https://shop.example.com/checkout",
    loading: false,
    viewport: {
      mode: "custom",
      width: 1280,
      height: 800,
      deviceScaleFactor: 2,
      preset: "desktop",
    },
    text: "Review order and pay.",
    elements: [],
    truncated: false,
    focus: null,
    diagnostics: [],
    actions: [],
    ...overrides,
  };
}

function requireFullSnapshot(payload: DeliveredSnapshotPayload): FullSnapshotPayload {
  if (!("elements" in payload)) throw new Error("Expected a full snapshot payload.");
  return payload;
}

function dynamicToolNamespaces(provider: "hermes" | "grok"): DynamicToolNamespace[] {
  return visibleDynamicTools(provider).map((namespace) => ({
    ...namespace,
    tools: namespace.tools.map((tool) => ({
      ...tool,
      inputSchema: { ...tool.inputSchema, type: "object" as const },
    })),
  }));
}

function historyMessage(
  id: string,
  author: "user" | "assistant",
  text: string,
  createdAt: string,
): ConversationMessage {
  return {
    id,
    author,
    text,
    createdAt,
    status: "completed",
  };
}

const CASES: readonly CheckCase[] = [
  {
    name: "advertisedJsonSchema merges routineScheduleZodSchema into a single object schema with a kind enum",
    run: () => {
      const schema = advertisedJsonSchema(routineScheduleZodSchema);
      assert.equal(schema.type, "object");
      assert.equal(schema.oneOf, undefined);
      assert.equal(schema.anyOf, undefined);
      assert.equal(schema.additionalProperties, false);
      assert.deepEqual(schema.required, ["kind"]);
      const properties = requireJsonObject(schema.properties);
      assert.deepEqual(properties.kind, {
        type: "string",
        enum: ["hourly", "daily", "weekdays", "weekly", "monthly", "interval", "advanced", "custom", "once"],
      });
      const days = requireJsonObject(properties.days);
      assert.equal(days.type, "object");
      assert.equal(days.oneOf, undefined);
      assert.equal(days.anyOf, undefined);
    },
  },
  {
    name: "advertisedJsonSchema merges discriminated object unions even when branches have descriptions",
    run: () => {
      const union = z.discriminatedUnion("kind", [
        z
          .object({
            kind: z.literal("alpha"),
            sharedId: z.string(),
            alphaValue: z.string(),
          })
          .strict()
          .describe("Alpha branch."),
        z
          .object({
            kind: z.literal("beta"),
            sharedId: z.string(),
            betaValue: z.number(),
          })
          .strict()
          .describe("Beta branch."),
        z
          .object({
            kind: z.literal("gamma"),
            sharedId: z.string(),
            gammaFlag: z.boolean(),
          })
          .strict()
          .describe("Gamma branch."),
      ]);

      const schema = advertisedJsonSchema(union);
      assert.equal(schema.type, "object");
      assert.equal(schema.oneOf, undefined);
      assert.equal(schema.anyOf, undefined);
      assert.equal(schema.additionalProperties, false);
      assert.deepEqual(schema.required, ["kind", "sharedId"]);
      const properties = requireJsonObject(schema.properties);
      assert.deepEqual(properties.kind, { type: "string", enum: ["alpha", "beta", "gamma"] });
      assert.deepEqual(properties.sharedId, { type: "string" });
      assert.deepEqual(properties.alphaValue, { type: "string" });
      assert.deepEqual(properties.betaValue, { type: "number" });
      assert.deepEqual(properties.gammaFlag, { type: "boolean" });
    },
  },
  {
    name: "advertisedJsonSchema strips unrestricted additionalProperties and MAX_SAFE_INTEGER / MIN_SAFE_INTEGER bounds",
    run: () => {
      const input = z.looseObject({
        count: z.number().int(),
        tagged: z.number().meta({
          upperBound: Number.MAX_SAFE_INTEGER,
          lowerBound: Number.MIN_SAFE_INTEGER,
          default: Number.MAX_SAFE_INTEGER,
        }),
        freeform: z.object({}).meta({ additionalProperties: {} }),
        strictChild: z.strictObject({ key: z.string() }),
        typedMap: z.record(z.string(), z.string()),
      });

      const schema = advertisedJsonSchema(input);
      assert.equal(schema.additionalProperties, undefined);
      const serialized = JSON.stringify(schema);
      assert.equal(serialized.includes('"additionalProperties":true'), false);
      const properties = requireJsonObject(schema.properties);
      const count = requireJsonObject(properties.count);
      assert.equal(count.minimum, undefined);
      assert.equal(count.maximum, undefined);
      const tagged = requireJsonObject(properties.tagged);
      assert.equal(tagged.upperBound, undefined);
      assert.equal(tagged.lowerBound, undefined);
      assert.equal(tagged.default, Number.MAX_SAFE_INTEGER);
      const freeform = requireJsonObject(properties.freeform);
      assert.equal(freeform.additionalProperties, undefined);
      const strictChild = requireJsonObject(properties.strictChild);
      assert.equal(strictChild.additionalProperties, false);
      const typedMap = requireJsonObject(properties.typedMap);
      assert.deepEqual(typedMap.additionalProperties, { type: "string" });
    },
  },
  {
    name: "advertisedJsonSchema keeps the required intersection across branches and drops additionalProperties when any branch is not strict",
    run: () => {
      const strictUnion = z.discriminatedUnion("mode", [
        z.strictObject({
          mode: z.literal("first"),
          common: z.string(),
          sharedOptional: z.string().optional(),
          onlyInTwo: z.string(),
        }),
        z.strictObject({
          mode: z.literal("second"),
          common: z.string(),
          onlyInTwo: z.string(),
          secondOnly: z.number(),
        }),
        z.strictObject({
          mode: z.literal("third"),
          common: z.string(),
          thirdOnly: z.boolean(),
        }),
      ]);

      const strictSchema = advertisedJsonSchema(strictUnion);
      assert.equal(strictSchema.type, "object");
      assert.deepEqual(strictSchema.required, ["mode", "common"]);
      assert.equal(strictSchema.additionalProperties, false);

      const mixedUnion = z.discriminatedUnion("mode", [
        z.strictObject({
          mode: z.literal("strict"),
          common: z.string(),
          extraA: z.string(),
        }),
        z.looseObject({
          mode: z.literal("loose"),
          common: z.string(),
          extraB: z.number(),
        }),
        z.strictObject({
          mode: z.literal("another"),
          common: z.string(),
          extraC: z.boolean(),
        }),
      ]);

      const mixedSchema = advertisedJsonSchema(mixedUnion);
      assert.equal(mixedSchema.type, "object");
      assert.deepEqual(mixedSchema.required, ["mode", "common"]);
      assert.equal(mixedSchema.additionalProperties, undefined);
    },
  },
  {
    name: "TurnContext emits NATURAL_TURN_REMINDER on turn 1, omits on turns 2..N, and re-emits after resend and noteCompaction",
    run: () => {
      const context = new TurnContext();
      const threadId = "thread-style";

      context.set(threadId, { turnStyleReminder: true }, false);

      assert.ok(context.take(threadId, {}).includes(NATURAL_TURN_REMINDER));
      assert.equal(context.take(threadId, {}).includes(NATURAL_TURN_REMINDER), false);
      assert.equal(context.take(threadId, {}).includes(NATURAL_TURN_REMINDER), false);

      context.resend(threadId);
      assert.ok(context.take(threadId, {}).includes(NATURAL_TURN_REMINDER));
      assert.equal(context.take(threadId, {}).includes(NATURAL_TURN_REMINDER), false);

      context.noteCompaction(threadId);
      assert.ok(context.take(threadId, {}).includes(NATURAL_TURN_REMINDER));
      assert.equal(context.take(threadId, {}).includes(NATURAL_TURN_REMINDER), false);
    },
  },
  {
    name: "TurnContext tracks openBotSharedComputers across unchanged turns, changes, clears, resend, and noteCompaction",
    run: () => {
      const context = new TurnContext();
      const threadId = "thread-shared-computers";
      const computerA = `${SHARED_COMPUTERS_START}\nWorkstation A\n</openbot_shared_computers>`;
      const computerB = `${SHARED_COMPUTERS_START}\nWorkstation B\n</openbot_shared_computers>`;

      assert.deepEqual(context.take(threadId, { openBotSharedComputers: computerA }), [computerA]);
      assert.deepEqual(context.take(threadId, { openBotSharedComputers: computerA }), []);
      assert.deepEqual(context.take(threadId, { openBotSharedComputers: computerB }), [computerB]);

      assert.deepEqual(context.take(threadId, { openBotSharedComputers: "" }), [SHARED_COMPUTERS_CLEARED_NOTE]);
      assert.deepEqual(context.take(threadId, { openBotSharedComputers: "" }), []);
      assert.deepEqual(context.take(threadId, { openBotSharedComputers: computerB }), [computerB]);

      context.resend(threadId);
      assert.deepEqual(context.take(threadId, { openBotSharedComputers: computerB }), [computerB]);
      assert.deepEqual(context.take(threadId, { openBotSharedComputers: computerB }), []);

      context.noteCompaction(threadId);
      assert.ok(context.take(threadId, { openBotSharedComputers: computerB }).includes(computerB));
      assert.deepEqual(context.take(threadId, { openBotSharedComputers: computerB }), []);
    },
  },
  {
    name: "memoryContextUpdate returns null when delivered is non-null and essential memories are unchanged even if storedCount increases",
    run: () => {
      const delivered = sampleMemories();
      const current: MemoryContext = {
        ...delivered,
        memories: delivered.memories.map((memory) => ({ ...memory })),
        storedCount: delivered.storedCount + 12,
      };

      assert.equal(memoryContextUpdate(delivered, current), null);
    },
  },
  {
    name: "memoryContextUpdate returns <openbot_saved_memories_update> when an essential memory is added, edited, or removed",
    run: () => {
      const delivered = sampleMemories();

      const added = memoryContextUpdate(delivered, {
        ...delivered,
        storedCount: 5,
        memories: [...delivered.memories, { id: "mem-5", text: "Send release notes in plain text.", origin: "manual" }],
      });
      assert.ok(added !== null);
      assert.equal(added.startsWith("<openbot_saved_memories_update>\n"), true);
      assert.ok(added.includes("mem-5"));
      assert.ok(added.includes("Send release notes in plain text."));
      assert.equal(added.endsWith("</openbot_saved_memories_update>"), true);

      const edited = memoryContextUpdate(delivered, {
        ...delivered,
        memories: delivered.memories.map((memory) =>
          memory.id === "mem-2" ? { ...memory, text: "Primary staging cluster moved to eu-west-1." } : memory,
        ),
      });
      assert.ok(edited !== null);
      assert.equal(edited.startsWith("<openbot_saved_memories_update>\n"), true);
      assert.ok(edited.includes("Primary staging cluster moved to eu-west-1."));
      assert.equal(edited.endsWith("</openbot_saved_memories_update>"), true);

      const removed = memoryContextUpdate(delivered, {
        ...delivered,
        storedCount: 3,
        memories: delivered.memories.filter((memory) => memory.id !== "mem-3"),
      });
      assert.ok(removed !== null);
      assert.equal(removed.startsWith("<openbot_saved_memories_update>\n"), true);
      assert.ok(removed.includes('No longer essential: ["mem-3"]'));
      assert.equal(removed.endsWith("</openbot_saved_memories_update>"), true);
    },
  },
  {
    name: "isTurnContextBlock returns true for OpenBot turn context blocks and false for normal user text",
    run: () => {
      const sharedComputers = `${SHARED_COMPUTERS_START}\nMac Studio\n</openbot_shared_computers>`;
      const localTime = localTimeBlock("2026-12-28 14:30");
      const agentContext = agentContextUpdate(undefined, "Workspace: /work") ?? "";
      const savedMemories = memoryContextUpdate(null, sampleMemories()) ?? "";

      assert.equal(isTurnContextBlock(sharedComputers), true);
      assert.equal(isTurnContextBlock(localTime), true);
      assert.equal(isTurnContextBlock(NATURAL_TURN_REMINDER), true);
      assert.equal(isTurnContextBlock(agentContext), true);
      assert.equal(isTurnContextBlock(savedMemories), true);

      assert.equal(isTurnContextBlock("Please summarize the open pull requests."), false);
      assert.equal(isTurnContextBlock("Can you explain <openbot_local_time> in plain English?"), false);
      assert.equal(isTurnContextBlock("<openbot_shared_computers> inline text without newline"), false);
    },
  },
  {
    name: "developerInstructionParts keeps instructions byte-identical while updating agentContext when mutable agent fields change",
    run: () => {
      const baseOptions = {
        agentContextInTurns: true,
        platform: "darwin" as const,
        folders: ["/data/a"],
        workspaceSkills: ["deploy-check"],
        computerUseNotReady: false,
        reactionsRefused: false,
      };
      const baseline = developerInstructionParts(
        BASE_AGENT,
        "/shared",
        [],
        "/automation",
        DEFAULT_AGENT_DEFAULTS,
        baseOptions,
      );

      const variants = [
        developerInstructionParts(
          { ...BASE_AGENT, workspacePath: "/workspaces/beta" },
          "/shared",
          [],
          "/automation",
          DEFAULT_AGENT_DEFAULTS,
          baseOptions,
        ),
        developerInstructionParts(BASE_AGENT, "/shared", [], "/automation", DEFAULT_AGENT_DEFAULTS, {
          ...baseOptions,
          workspaceSkills: ["deploy-check", "triage-alerts"],
        }),
        developerInstructionParts(BASE_AGENT, "/shared", [], "/automation", DEFAULT_AGENT_DEFAULTS, {
          ...baseOptions,
          folders: ["/data/a", "/data/b"],
        }),
        developerInstructionParts(BASE_AGENT, "/shared", [], "/automation", DEFAULT_AGENT_DEFAULTS, {
          ...baseOptions,
          computerUseNotReady: true,
        }),
        developerInstructionParts(BASE_AGENT, "/shared", [], "/automation", DEFAULT_AGENT_DEFAULTS, {
          ...baseOptions,
          reactionsRefused: true,
        }),
        developerInstructionParts(
          { ...BASE_AGENT, title: "Incident Commander" },
          "/shared",
          [],
          "/automation",
          DEFAULT_AGENT_DEFAULTS,
          baseOptions,
        ),
      ];

      const baselineContext = baseline.agentContext.join("\n");
      for (const variant of variants) {
        assert.equal(variant.instructions, baseline.instructions);
        assert.notEqual(variant.agentContext.join("\n"), baselineContext);
      }
    },
  },
  {
    name: "discoverTools and resolveDeferredTool rank expected tools first and hide legacy openbot_browser.act from search while keeping it resolvable",
    run: () => {
      const createRoutine = discoverTools(toolCallParams("tool_search", { query: "create routine" }), "claude");
      assert.equal(createRoutine.tools[0]?.name, "openbot.create_routine");
      assert.notEqual(createRoutine.tools[0]?.name, "openbot.channel_create_routine");

      const onePassword = discoverTools(toolCallParams("tool_search", { query: "1Password" }), "claude");
      assert.equal(
        onePassword.tools.some((tool) => tool.name === "openbot_browser.list_logins"),
        true,
      );

      const browserOpen = discoverTools(toolCallParams("tool_search", { query: "browser open" }), "claude");
      assert.equal(browserOpen.tools[0]?.name, "openbot_browser.open");

      for (const query of ["openbot_browser.act", "act", "legacy compatibility"]) {
        const search = discoverTools(toolCallParams("tool_search", { query, limit: 10 }), "claude");
        assert.equal(
          search.tools.some((tool) => tool.name === "openbot_browser.act"),
          false,
        );
      }

      const resolved = resolveDeferredTool(
        toolCallParams("tool_call", {
          name: "openbot_browser.act",
          arguments: { tabId: "tab-1", revision: 2, action: { type: "reload" } },
        }),
        "claude",
      );
      assert.ok(resolved !== null);
      assert.equal(resolved.namespace, "openbot_browser");
      assert.equal(resolved.tool, "act");
    },
  },
  {
    name: "parseBrowserToolCall validates full ref and css targets on fill_card, submit_secret, and drag despite compacted advertised schemas",
    run: () => {
      const browserTools = BROWSER_DYNAMIC_TOOLS[0]?.tools ?? [];
      for (const name of ["fill_card", "submit_secret", "drag"]) {
        const tool = browserTools.find((entry) => entry.name === name);
        assert.notEqual(tool, undefined);
        const serialized = JSON.stringify(tool?.inputSchema);
        assert.equal(serialized.includes('"anyOf"'), false);
        assert.equal(serialized.includes('"selector"'), true);
        assert.equal(serialized.includes('"nth"'), true);
      }

      const fillCardRef = parseBrowserToolCall("fill_card", {
        tabId: "tab-1",
        cardId: "card-1",
        targets: {
          number: { kind: "ref", ref: "2:main:11", revision: 2 },
          securityCode: { kind: "ref", ref: "2:main:12", revision: 2 },
        },
      });
      assert.equal(fillCardRef.tool, "fill_card");

      const fillCardCss = parseBrowserToolCall("fill_card", {
        tabId: "tab-1",
        cardId: "card-1",
        targets: {
          number: { kind: "css", selector: "input[name=cardnumber]" },
          expiry: { kind: "css", selector: "input[name=exp-date]" },
        },
      });
      assert.equal(fillCardCss.tool, "fill_card");

      const submitSecretRef = parseBrowserToolCall("submit_secret", {
        tabId: "tab-1",
        method: "password",
        targets: [{ kind: "ref", ref: "3:main:4", revision: 3 }],
        submission: "click",
        submitTarget: { kind: "ref", ref: "3:main:5", revision: 3 },
      });
      assert.equal(submitSecretRef.tool, "submit_secret");

      const submitSecretCss = parseBrowserToolCall("submit_secret", {
        tabId: "tab-1",
        method: "otp",
        targets: [{ kind: "css", selector: "input[autocomplete=one-time-code]" }],
        submission: "click",
        submitTarget: { kind: "css", selector: "button[type=submit]" },
      });
      assert.equal(submitSecretCss.tool, "submit_secret");

      const dragRef = parseBrowserToolCall("drag", {
        tabId: "tab-1",
        source: { kind: "ref", ref: "4:main:1", revision: 4 },
        target: { kind: "ref", ref: "4:main:2", revision: 4 },
      });
      assert.equal(dragRef.tool, "drag");

      const dragCss = parseBrowserToolCall("drag", {
        tabId: "tab-1",
        source: { kind: "css", selector: ".card[data-id='a']" },
        target: { kind: "css", selector: ".column[data-id='done']" },
      });
      assert.equal(dragCss.tool, "drag");

      assert.throws(() =>
        parseBrowserToolCall("fill_card", {
          tabId: "tab-1",
          cardId: "card-1",
          targets: { number: { kind: "css" } },
        }),
      );
      assert.throws(() =>
        parseBrowserToolCall("submit_secret", {
          tabId: "tab-1",
          method: "password",
          targets: [{ kind: "ref", ref: "not-a-valid-ref", revision: 1 }],
          submission: "enter",
        }),
      );
      assert.throws(() =>
        parseBrowserToolCall("drag", {
          tabId: "tab-1",
          source: { kind: "css", selector: ".a" },
          target: { kind: "css" },
        }),
      );
    },
  },
  {
    name: "toolGuidance documents routine sign-in handling on request_takeover",
    run: () => {
      const guidance = toolGuidance("openbot_browser", "request_takeover").join("\n");
      assert.ok(guidance.includes("report a sign-in that needs the user, not a takeover"));
    },
  },
  {
    name: "catalog tool adapters keep Hermes withCatalogTools free of duplicated toolGuidance essays and restrict Grok withChannelTools",
    run: () => {
      const hermesNamespaces = withCatalogTools(dynamicToolNamespaces("hermes"), "hermes");
      const openbotNamespace = hermesNamespaces.find((namespace) => namespace.name === "openbot");
      const browserNamespace = hermesNamespaces.find((namespace) => namespace.name === "openbot_browser");
      assert.notEqual(openbotNamespace, undefined);
      assert.notEqual(browserNamespace, undefined);
      assert.equal(
        openbotNamespace?.tools.some((tool) => tool.name === "tool_search"),
        false,
      );
      assert.equal(
        openbotNamespace?.tools.some((tool) => tool.name === "tool_describe"),
        true,
      );

      const catalogByName = new Map(BUILTIN_TOOL_CATALOG.map((entry) => [entry.name, entry]));
      for (const namespace of hermesNamespaces) {
        for (const tool of namespace.tools) {
          const qualified = `${namespace.name}.${tool.name}`;
          const catalogEntry = catalogByName.get(qualified);
          if (!catalogEntry) continue;
          assert.equal(tool.description, catalogEntry.description);
          for (const essay of toolGuidance(namespace.name, tool.name)) {
            assert.equal(tool.description.includes(essay), false);
          }
        }
      }

      const grokBase = dynamicToolNamespaces("grok");
      const grokWithChannel = withChannelTools(grokBase);
      const baseOpenbotNames = new Set(
        grokBase.find((namespace) => namespace.name === "openbot")?.tools.map((tool) => tool.name) ?? [],
      );
      const addedOpenbotNames = (
        grokWithChannel.find((namespace) => namespace.name === "openbot")?.tools.map((tool) => tool.name) ?? []
      ).filter((name) => !baseOpenbotNames.has(name));
      assert.deepEqual(addedOpenbotNames.sort(), ["channel_reply", "channel_result"]);

      const baseBrowserNames =
        grokBase.find((namespace) => namespace.name === "openbot_browser")?.tools.map((tool) => tool.name) ?? [];
      const nextBrowserNames =
        grokWithChannel.find((namespace) => namespace.name === "openbot_browser")?.tools.map((tool) => tool.name) ?? [];
      assert.deepEqual(nextBrowserNames, baseBrowserNames);
    },
  },
  {
    name: "TurnContext command resets shared computers and withoutTurnContext strips shared/lost blocks",
    run: () => {
      const turnContext = new TurnContext();
      const computersNote = `${SHARED_COMPUTERS_START}\n"MacBook" (macOS, id comp-1)\n</openbot_shared_computers>`;
      assert.deepEqual(turnContext.take("thread-cmd", { openBotSharedComputers: computersNote }), [computersNote]);
      assert.deepEqual(turnContext.take("thread-cmd", { openBotSharedComputers: computersNote }), []);
      assert.deepEqual(turnContext.take("thread-cmd", { openBotSharedComputers: computersNote }, true), []);
      assert.deepEqual(turnContext.take("thread-cmd", { openBotSharedComputers: computersNote }), [computersNote]);

      const prefixed = `${computersNote}\n\n<openbot_lost_background_work>\nStopped job.\n</openbot_lost_background_work>\n\nHello user`;
      assert.equal(withoutTurnContext(prefixed), "Hello user");
    },
  },
  {
    name: "RunawayRepetitionWatch catches periodic repetition around 4,000 chars and ignores varied text",
    run: () => {
      const watch = new RunawayRepetitionWatch();
      const unit = "Checking the status of the deployment pipeline before proceeding to step two.\n";
      let fed = 0;
      let triggeredAt: number | null = null;
      for (let index = 0; index < 300; index++) {
        fed += unit.length;
        if (watch.feed(unit)) {
          triggeredAt = fed;
          break;
        }
      }
      assert.ok(triggeredAt !== null);
      assert.ok(triggeredAt >= 4_000);
      assert.ok(triggeredAt < 6_000);

      const variedWatch = new RunawayRepetitionWatch();
      for (let index = 0; index < 120; index++) {
        const line = `Unique report entry #${index} with hash ${(index * 2654435761) >>> 0} and status ok.\n`;
        assert.equal(variedWatch.feed(line), false);
      }
    },
  },
  {
    name: "finishCheckPrompt summarizes compacted browser snapshots",
    run: () => {
      const snapshot = deliverSnapshot(
        browserSnapshot({
          tabId: "tab-fc",
          title: "Order Receipt",
          url: "https://example.test/receipt",
          text: "Total paid: 42 EUR",
          elements: [],
          diagnostics: [],
        }),
        undefined,
        { threadId: "t1", turnId: "u1", full: true },
        1,
        () => true,
      );
      assert.equal(snapshot.payload.loading, false);

      const prompt = finishCheckPrompt({
        request: ["Check the receipt total."],
        context: [],
        steps: [
          {
            id: "step-1",
            kind: "tool",
            toolName: "openbot_browser.read_page",
            tool: "openbot_browser.read_page",
            result: JSON.stringify(snapshot.payload),
            startedAt: "2026-12-28T10:00:00.000Z",
            endedAt: "2026-12-28T10:00:01.000Z",
          },
        ],
        plan: null,
        answer: "The receipt total is 42 EUR.",
        continuations: 0,
      });

      assert.ok(prompt.includes("Order Receipt"));
      assert.ok(prompt.includes("Total paid: 42 EUR"));
    },
  },
  {
    name: "developerInstructionParts tells agents to discuss ideas first and clarify open-ended tasks before acting",
    run: () => {
      const claudeInstructions = developerInstructionParts(
        { ...BASE_AGENT, provider: "claude" },
        "/shared",
        [],
        "/automation",
        DEFAULT_AGENT_DEFAULTS,
        { platform: "linux" },
      ).instructions;
      const codexInstructions = developerInstructionParts(
        { ...BASE_AGENT, provider: "codex" },
        "/shared",
        [],
        "/automation",
        DEFAULT_AGENT_DEFAULTS,
        { platform: "linux" },
      ).instructions;

      for (const [instructions, askTool] of [
        [claudeInstructions, "AskUserQuestion"],
        [codexInstructions, "openbot.ask_user"],
      ] as const) {
        assert.ok(
          instructions.includes("Discuss ideas first; do not draft or open openbot.ask_ui cards until asked to act."),
        );
        assert.ok(instructions.includes(`ask via ${askTool} to align on goals/direction before starting.`));
        assert.ok(instructions.includes("Act with smart defaults on clear reversible steps."));
      }

      const agentsLead = openBotOpeningPersonality("natural", "AGENTS.md", "Mina", "Editor");
      assert.ok(agentsLead.includes("Profile and AGENTS.md/CLAUDE.md override these defaults:"));
      assert.equal(agentsLead.match(/AGENTS\.md/g)?.length, 1);

      const claudeLead = openBotOpeningPersonality("natural", "CLAUDE.md", "Mina", "Editor");
      assert.ok(claudeLead.includes("Profile and CLAUDE.md/AGENTS.md override these defaults:"));
      assert.equal(claudeLead.match(/CLAUDE\.md/g)?.length, 1);

      const ideaCheckPrompt = finishCheckPrompt({
        request: ["I am thinking about running one new creative test campaign each day."],
        context: [],
        steps: [],
        plan: null,
        answer: "Let us talk through the budget and goal before we create a draft campaign.",
        continuations: 0,
      });
      assert.ok(
        ideaCheckPrompt.includes("Questions, ideas, chat messages, or opinion requests are done once answered."),
      );
      assert.ok(ideaCheckPrompt.includes("missing goal or direction on open-ended work"));
    },
  },
  {
    name: "mcpToolCallResponse caps single MCP text items at 48,000 chars and aggregate multi-item responses at 96,000 chars",
    run: () => {
      const singleRaw = `HEAD_MARKER_${"a".repeat(80_000)}_TAIL_MARKER`;
      const single = mcpToolCallResponse({
        content: [{ type: "text", text: singleRaw }],
      });
      assert.equal(single.success, true);
      assert.equal(single.contentItems.length, 1);
      const singleText = single.contentItems[0]?.type === "inputText" ? single.contentItems[0].text : "";
      assert.ok(singleText.length <= 48_000);
      assert.ok(singleText.includes("HEAD_MARKER_"));
      assert.ok(singleText.includes("_TAIL_MARKER"));
      assert.ok(singleText.includes("...[truncated "));

      const multi = mcpToolCallResponse({
        content: [
          { type: "text", text: `ITEM1_${"b".repeat(45_000)}` },
          { type: "text", text: `ITEM2_${"c".repeat(45_000)}` },
          { type: "text", text: `ITEM3_${"d".repeat(45_000)}` },
          { type: "text", text: `ITEM4_${"e".repeat(45_000)}` },
        ],
      });
      assert.equal(multi.success, true);
      const totalLength = multi.contentItems.reduce(
        (sum, item) => sum + (item.type === "inputText" ? item.text.length : 0),
        0,
      );
      assert.ok(totalLength <= 96_000);
      const joined = multi.contentItems
        .filter((item): item is { type: "inputText"; text: string } => item.type === "inputText")
        .map((item) => item.text)
        .join("\n");
      assert.ok(joined.includes("remaining content items"));
    },
  },
  {
    name: "openBotToolResult preserves valid JSON for large payloads",
    run: () => {
      const small = openBotToolResult({ ok: true, count: 3 });
      assert.equal(small.success, true);
      assert.equal(small.contentItems[0]?.text, '{"ok":true,"count":3}');

      const largeBody = "z".repeat(160_000);
      const large = openBotToolResult({
        lead: "START_PAYLOAD",
        body: largeBody,
        tail: "END_PAYLOAD",
      });
      assert.equal(large.success, true);
      const parsed = JSON.parse(large.contentItems[0]?.text ?? "{}");
      assert.ok(isDynamicRecord(parsed));
      assert.equal(parsed.lead, "START_PAYLOAD");
      assert.equal(parsed.body, largeBody);
      assert.equal(parsed.tail, "END_PAYLOAD");
    },
  },
  {
    name: "deliverSnapshot omits main-frame annotations, strips default-false states, preserves top-level fields, keeps viewport, and enforces 32 KB ceiling",
    run: () => {
      const compact = requireFullSnapshot(
        deliverSnapshot(
          browserSnapshot({
            elements: [
              browserElement({
                ref: "1:main:1",
                name: "Pay now",
                states: ["disabled:false", "focused:false", "readonly:false", "required:false", "checked:true"],
                frame: { id: "main", url: "https://shop.example.com/checkout" },
              }),
              browserElement({
                ref: "1:frame-2:5",
                name: "Card number",
                role: "textbox",
                tag: "input",
                states: ["disabled:false", "required:true"],
                frame: { id: "frame-2", url: "https://js.stripe.com/v3/elements-inner-card" },
              }),
            ],
          }),
          undefined,
          { threadId: "t1", turnId: "u1", full: true },
          1,
          () => true,
        ).payload,
      );

      assert.deepEqual(compact.viewport, {
        mode: "custom",
        width: 1280,
        height: 800,
        deviceScaleFactor: 2,
        preset: "desktop",
      });
      assert.equal(compact.loading, false);
      assert.equal(compact.truncated, false);
      assert.equal(compact.focus, null);
      assert.deepEqual(compact.diagnostics, []);
      assert.deepEqual(compact.actions, []);

      const [mainLine, subframeLine] = compact.elements;
      assert.ok(mainLine !== undefined);
      assert.equal(mainLine.includes("frame="), false);
      assert.equal(mainLine.includes("frameUrl="), false);
      assert.equal(mainLine.includes("disabled:false"), false);
      assert.equal(mainLine.includes("focused:false"), false);
      assert.equal(mainLine.includes("readonly:false"), false);
      assert.equal(mainLine.includes("required:false"), false);
      assert.ok(mainLine.includes("checked:true"));

      assert.ok(subframeLine !== undefined);
      assert.ok(subframeLine.includes("frame=frame-2"));
      assert.ok(subframeLine.includes('frameUrl="https://js.stripe.com/v3/elements-inner-card"'));
      assert.equal(subframeLine.includes("disabled:false"), false);
      assert.ok(subframeLine.includes("required:true"));

      const stageOneElements = Array.from({ length: 40 }, (_, index) =>
        browserElement({
          ref: `1:main:${index + 1}`,
          name: `Field ${index + 1}`,
          role: "textbox",
          tag: "input",
          value: `v${index}-${"x".repeat(900)}`,
          description: `d${index}-${"y".repeat(300)}`,
        }),
      );
      const stageOne = requireFullSnapshot(
        deliverSnapshot(
          browserSnapshot({ elements: stageOneElements }),
          undefined,
          { threadId: "t1", turnId: "u2", full: true },
          1,
          () => true,
        ).payload,
      );
      assert.ok(Buffer.byteLength(JSON.stringify(stageOne), "utf8") <= MAX_DELIVERED_SNAPSHOT_BYTES);
      assert.equal(stageOne.elements.length, 40);
      assert.ok(stageOne.elements[0]?.includes("…"));

      const hugeElements = Array.from({ length: 500 }, (_, index) =>
        browserElement({
          ref: `1:main:${index + 1}`,
          name: `Row action item number ${index + 1} with long accessible label`,
          value: "w".repeat(400),
        }),
      );
      const huge = requireFullSnapshot(
        deliverSnapshot(
          browserSnapshot({
            text: "word ".repeat(8_000),
            elements: hugeElements,
            diagnostics: Array.from({ length: 50 }, (_, index) => ({
              timestamp: "2026-12-28T10:00:00.000Z",
              kind: "console" as const,
              level: "error" as const,
              message: `Console error ${index}: ${"m".repeat(200)}`,
            })),
          }),
          undefined,
          { threadId: "t1", turnId: "u3", full: true },
          1,
          () => true,
        ).payload,
      );
      assert.ok(Buffer.byteLength(JSON.stringify(huge), "utf8") <= MAX_DELIVERED_SNAPSHOT_BYTES);
      assert.equal(huge.truncated, true);
      assert.ok(huge.elements.length < hugeElements.length);
    },
  },
  {
    name: "renderProviderHandoff preserves work-step error tails in chronological order",
    run: () => {
      const first = historyMessage("msg-1", "assistant", "Tried build step one.", "2026-12-28T09:00:00.000Z");
      const second = historyMessage("msg-2", "assistant", "Tried build step two.", "2026-12-28T09:05:00.000Z");
      const row1 = { message: first, providerSessionId: "s1", beforeReset: false, progressNote: false };
      const row2 = { message: second, providerSessionId: "s1", beforeReset: false, progressNote: false };

      const steps = new Map<string, string>([
        ["msg-1", `${"compiling module alpha\n".repeat(150)}FATAL_TAIL_STEP_ONE: missing artifact A`],
        ["msg-2", `${"running migration check\n".repeat(150)}FATAL_TAIL_STEP_TWO: lock timeout B`],
      ]);

      const handoff = renderProviderHandoff(
        {
          recent: [row2, row1],
          latest: [row2],
          hasOlder: false,
          resetMessageId: null,
        },
        new Map(),
        steps,
      );

      assert.ok(handoff !== null);
      const workStepsSection = handoff.split("--- captured work steps ---")[1] ?? "";
      assert.ok(workStepsSection.includes("FATAL_TAIL_STEP_ONE: missing artifact A"));
      assert.ok(workStepsSection.includes("FATAL_TAIL_STEP_TWO: lock timeout B"));
      assert.ok(
        workStepsSection.indexOf("FATAL_TAIL_STEP_ONE: missing artifact A") <
          workStepsSection.indexOf("FATAL_TAIL_STEP_TWO: lock timeout B"),
      );
      assert.ok(workStepsSection.indexOf("[messageId: msg-1]") < workStepsSection.indexOf("[messageId: msg-2]"));
    },
  },
];

let passed = 0;
const failures: Array<{ name: string; error: unknown }> = [];

for (const entry of CASES) {
  try {
    entry.run();
    passed += 1;
    process.stdout.write(`ok ${entry.name}\n`);
  } catch (error) {
    failures.push({ name: entry.name, error });
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`FAIL ${entry.name}\n${message}\n`);
  }
}

process.stdout.write(`harness invariants e2e: ${passed}/${CASES.length} passed\n`);
if (failures.length > 0) {
  process.exit(1);
}
