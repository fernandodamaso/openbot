import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { type AgentModelOption, isGlideModel, SCREEN_INK_LIMIT, type ScreenInkMark } from "@openbot/contracts/ipc";
import { MASKED_VALUE } from "@openbot/contracts/masked-text";
import {
  GLIDE_STATE_MARKER,
  isScreenAssistantProvider,
  parseScreenAssistantStep,
  SCREEN_ASSISTANT_PROVIDERS,
  SCREEN_ASSISTANT_REPLY_LIMIT,
  type ScreenAssistantPreparation,
} from "@openbot/contracts/team-protocol/screen-assistant-v1";
import type { AppTranslate } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { redactSecrets } from "@openbot/logging";
import { Effect, Fiber } from "effect";
import { ProfileClients } from "../src/backend/agent/profile-clients";
import { ProfileGenerationFailed } from "../src/backend/agent/profile-generation";
import { formattedScreenAnswer } from "../src/backend/agent/screen-answer-format";
import { answerWithinLimit, screenAnswerLimits } from "../src/backend/agent/screen-answer-limit";
import { ScreenAssistantController } from "../src/backend/agent/screen-assistant-controller";
import { redactScreenAnswer, screenInkObserver, screenInkSnapshot } from "../src/backend/agent/screen-assistant-ink";
import { automaticScreenModel, screenAssistantModel } from "../src/backend/agent/screen-assistant-model";
import { isLostProvider, screenFailure } from "../src/backend/agent/screen-provider-health";
import { WarmGenerations } from "../src/backend/agent/warm-generations";
import type { AgentClient, DiagnosticOrigin } from "../src/backend/agent-client";
import { AgentUsage } from "../src/backend/database/agent-usage";
import { DatabaseCore } from "../src/backend/database/database-core";
import { redactMcpValues } from "../src/backend/mcp-redaction";
import {
  type AppServerNotification,
  type AppServerRequest,
  getString,
  isRecord,
  type ResponseDecoder,
} from "../src/backend/protocol";
import { providerSync } from "../src/backend/provider-client-effects";
import { ScreenAssistant } from "../src/main/screen-assistant";
import { screenButtons, windowWithoutTextField } from "../src/main/screen-assistant-buttons";
import { consequentialButton } from "../src/main/screen-assistant-consequence";
import { type AssistantTarget, ScreenAssistantDesktop } from "../src/main/screen-assistant-desktop";
import { observeInk } from "../src/main/screen-assistant-ink-stream";
import { localCommand } from "../src/main/screen-assistant-local";
import {
  assistantPlan,
  assistantPrompt,
  type InspectRegion,
  intersectRegion,
  needsAssistantConfirmation,
  privateModeCommand,
  switchDisplayCommand,
  windowRegion,
} from "../src/main/screen-assistant-plan";
import { gridToRegionImage } from "../src/main/screen-geometry";
import { writeReport } from "./channel-e2e-support";
import { untilEvent } from "./screen-assistant-e2e-support";

interface FakeClientEvents {
  notification: [notification: AppServerNotification];
  request: [request: AppServerRequest];
  exit: [error: Error];
  diagnostic: [message: string, origin?: DiagnosticOrigin];
}

type GlideProvider = "claude" | "codex" | "antigravity";
type Outcome =
  | "answer"
  | "exit"
  | "silent"
  | "draw-then-fail"
  | { message: string; causeCode?: string; codexErrorInfo?: string };

class ProviderScript {
  readonly outcomes: Record<GlideProvider, Outcome[]> = { claude: [], codex: [], antigravity: [] };
  readonly asked: GlideProvider[] = [];
  servers: Record<string, { command: string }> = {};
  opened: Promise<void> | null = null;
  silent: () => void = () => undefined;
}

const PARTIAL_DRAWING = '{"mode":"done","marks":[["a","box",80,90,400,270]';

class FakeScreenClient extends EventEmitter<FakeClientEvents> implements AgentClient {
  readonly provider: GlideProvider;
  readonly imageInput = () => true;
  readonly #script: ProviderScript;
  running = false;
  threads = 0;
  readonly releasedThreads: string[] = [];
  readonly interruptedThreads: string[] = [];
  readonly turns: Array<{ threadId: string; text: string; tier: string | null }> = [];

  constructor(provider: GlideProvider, script = new ProviderScript()) {
    super();
    this.provider = provider;
    this.#script = script;
  }

  start(): void {
    this.running = true;
  }

  stop() {
    return Effect.sync(() => {
      this.running = false;
    });
  }

  readonly releaseThread = (threadId: string) =>
    Effect.sync(() => {
      this.releasedThreads.push(threadId);
    });

  request<T>(method: string, params: unknown, decoder: ResponseDecoder<T>) {
    const { opened } = this.#script;
    const ready = method === "initialize" && opened ? Effect.promise(() => opened) : Effect.void;
    return ready.pipe(Effect.andThen(providerSync(() => decoder(this.#reply(method, params)))));
  }

  notify(): void {}
  respond(): void {}
  respondError(): void {}

  #reply(method: string, params: unknown) {
    if (method === "config/read") return { config: { mcp_servers: this.#script.servers } };
    if (method === "thread/start") {
      this.threads += 1;
      return { thread: { id: `${this.provider}-${this.threads}` } };
    }
    if (method === "turn/interrupt") this.interruptedThreads.push(getString(params, "threadId") ?? "");
    if (method !== "turn/start") return {};
    const threadId = getString(params, "threadId") ?? "";
    const input = isRecord(params) && Array.isArray(params.input) ? params.input : [];
    this.turns.push({
      threadId,
      text: getString(input[0], "text") ?? "",
      tier: getString(params, "serviceTierForTurn") ?? null,
    });
    this.#script.asked.push(this.provider);
    const outcome = this.#script.outcomes[this.provider].shift() ?? "answer";
    const turnId = `turn-${this.turns.length}`;
    queueMicrotask(() => this.#finish(threadId, turnId, outcome));
    return { turn: { id: turnId } };
  }

  #send(method: string, params: AppServerNotification["params"]) {
    this.emit("notification", { method, params });
  }

  #finish(threadId: string, turnId: string, outcome: Outcome) {
    if (outcome === "silent") return this.#script.silent();
    if (outcome === "exit") {
      this.running = false;
      this.emit("exit", new Error("The process stopped."));
      return;
    }
    if (outcome === "answer") {
      for (const [thread, reply] of [
        ["unrelated", "wrong"],
        [threadId, "ok"],
      ]) {
        const text = JSON.stringify({ mode: "done", reply });
        this.#send("item/completed", { threadId: thread, item: { id: turnId, type: "agentMessage", text } });
        this.#send("turn/completed", { threadId: thread, turn: { id: turnId, status: "completed" } });
      }
      return;
    }
    if (outcome === "draw-then-fail")
      this.#send("item/agentMessage/delta", { threadId, itemId: turnId, delta: PARTIAL_DRAWING });
    const { causeCode, ...error } = outcome === "draw-then-fail" ? OVERLOADED : outcome;
    this.#send("error", { threadId, turnId, message: error.message, error, causeCode, willRetry: false });
    this.#send("turn/completed", { threadId, turn: { id: turnId, status: "failed", error } });
  }
}

const OVERLOADED = { message: "API Error: 529 Overloaded", causeCode: "provider_unavailable" };
const SIGNED_OUT = { message: "Please run /login", causeCode: "authentication" };
const ANSWER = '{"mode":"done","reply":"ok"}';
const glideModel = (provider: GlideProvider, id: string, fastServiceTier?: string): AgentModelOption => ({
  provider,
  id,
  name: id,
  description: "",
  defaultReasoningEffort: "medium",
  supportedReasoningEfforts: ["low", "medium", "high"],
  ...(fastServiceTier ? { fastServiceTier } : {}),
});
const sonnet = glideModel("claude", "claude-sonnet-5-6");
const terra = glideModel("codex", "gpt-6.1-terra", "priority");
const gemini = glideModel("antigravity", "gemini-4-hydrogen");

async function runChecks() {
  assert.deepEqual(SCREEN_ASSISTANT_PROVIDERS, ["codex", "claude", "antigravity"]);
  assert.equal(isScreenAssistantProvider("antigravity"), true);
  assert.equal(isGlideModel(gemini), true);
  assert.equal(automaticScreenModel([gemini], (provider) => provider === "antigravity")?.id, "gemini-4-hydrogen");
  assert.equal(
    screenAssistantModel({ provider: "antigravity", model: gemini.id }, [gemini])?.defaultReasoningEffort,
    "low",
  );
  const compact = assistantPlan(
    JSON.stringify({
      mode: "continue",
      summary: "Compact actions",
      actions: [
        ["click", 500, 250],
        ["type", "hello"],
        ["key", "return"],
        ["key", "t", ["cmd"]],
        ["scroll", 500, 500, "down", 3],
        ["drag", 100, 100, 300, 200, 180],
        ["wait", 250],
      ],
    }),
    { width: 1000, height: 1000 },
  );
  assert.deepEqual(compact?.actions, [
    { kind: "click", x: 500, y: 250 },
    { kind: "type", text: "hello" },
    { kind: "key", name: "return" },
    { kind: "key", name: "t", modifiers: ["cmd"] },
    { kind: "scroll", x: 500, y: 500, direction: "down", amount: 3 },
    { kind: "drag", x: 100, y: 100, x2: 300, y2: 200, ms: 180 },
    { kind: "wait", ms: 250 },
  ]);

  const inspect = assistantPlan(JSON.stringify({ mode: "continue", actions: [["inspect", 200, 100, 600, 500]] }), {
    width: 1000,
    height: 1000,
  });
  assert.deepEqual(inspect?.actions, [{ kind: "inspect", x: 200, y: 100, x2: 600, y2: 500 }]);

  const zoomedClick = assistantPlan(
    JSON.stringify({ mode: "done", actions: [["click", 200, 100]], summary: "Click zoomed target" }),
    { width: 400, height: 400 },
    { width: 400, height: 400 },
    { x: 200, y: 100, x2: 600, y2: 500 },
  );
  assert.deepEqual(zoomedClick?.actions, [{ kind: "click", x: 400, y: 200 }]);

  const partialWithoutSummary = screenInkSnapshot('{"mode":"continue","actions":[["click",120,240]', (t) => t);
  assert.equal(partialWithoutSummary, "");

  const partialWithSummary = screenInkSnapshot(
    '{"mode":"continue","summary":"Click search","actions":[["click",120,240],["type","abc"]',
    (t) => t,
  );
  assert.equal(partialWithSummary, "");

  const partialWithRepeat = screenInkSnapshot(
    '{"mode":"continue","summary":"Nudge","actions":[["key","right"]],"repeat":{"count":4',
    (t) => t,
  );
  assert.equal(partialWithRepeat, "");

  assert.equal(
    screenInkSnapshot('{"mode":"confirm","summary":"Send","actions":[["click",120,240]', (t) => t),
    "",
  );

  const owner = new FakeScreenClient("antigravity");
  const created: FakeScreenClient[] = [];
  const warm = new WarmGenerations({
    ownerFor: () => owner,
    createClient: () => {
      const client = new FakeScreenClient("antigravity");
      created.push(client);
      return client;
    },
    profileClients: new ProfileClients(),
  });
  const staticRules = "STATIC GLIDE RULES";
  try {
    await Effect.runPromise(
      warm.generate(
        "antigravity",
        gemini,
        `${staticRules}${GLIDE_STATE_MARKER}{"step":0}`,
        undefined,
        [],
        null,
        "screen",
        "task-1",
      ),
    );
    await Effect.runPromise(
      warm.generate(
        "antigravity",
        gemini,
        `${staticRules}${GLIDE_STATE_MARKER}{"step":1}`,
        undefined,
        [],
        null,
        "screen",
        "task-1",
      ),
    );
    await Effect.runPromise(
      warm.generate(
        "antigravity",
        gemini,
        `${staticRules}${GLIDE_STATE_MARKER}{"step":0}`,
        undefined,
        [],
        null,
        "screen",
        "task-2",
      ),
    );
    const client = created[0];
    assert.ok(client);
    assert.equal(client.turns.length, 3);
    assert.equal(client.turns[0]?.threadId, client.turns[1]?.threadId);
    assert.ok(client.turns[0]?.text.includes(staticRules));
    assert.ok(!client.turns[1]?.text.includes(staticRules));
    assert.ok(client.turns[1]?.text.includes('{"step":1}'));
    assert.notEqual(client.turns[2]?.threadId, client.turns[0]?.threadId);
    assert.ok(client.turns[2]?.text.includes(staticRules));
    assert.ok(client.releasedThreads.includes(client.turns[0]?.threadId ?? ""));
  } finally {
    await Effect.runPromise(warm.dispose());
  }

  assert.equal(parseScreenAssistantStep({ prompt: "Click Save", taskId: "task-123" }).taskId, "task-123");
  const promptA = assistantPrompt({
    request: "Open inbox",
    source: "typed",
    update: null,
    recent: [],
    memory: "",
    result: "",
    front: "Mail",
    control: true,
    screen: true,
    elapsedMs: 120,
    zoomed: true,
    view: { busy: true, title: "", model: "", reply: null, marks: [], error: null, confirmation: null },
  });
  const promptB = assistantPrompt({
    request: "Close sidebar",
    source: "voice",
    update: null,
    recent: ["User: Open inbox"],
    memory: "notes",
    result: "ok",
    front: "Mail",
    control: true,
    screen: true,
    view: { busy: true, title: "", model: "", reply: null, marks: [], error: null, confirmation: null },
  });
  assert.equal(promptA.split(GLIDE_STATE_MARKER)[0], promptB.split(GLIDE_STATE_MARKER)[0]);

  const winTarget = {
    pid: 10,
    windowId: 20,
    appName: "App",
    bounds: { x: 0, y: 0, width: 800, height: 600 },
    title: "Main",
  };
  const makeTree = (role: string, action: string, extraRole: string) => ({
    structuredContent: {
      pid: 10,
      window_id: 20,
      window_title: "Main",
      truncated: false,
      degraded: false,
      snapshot_id: "s1234abcd",
      ui_tree_revision: 1,
      returned_element_count: 2,
      total_element_count: 2,
      window_bounds: { x: 0, y: 0, width: 1600, height: 1200 },
      elements: [
        {
          role,
          title: "Search",
          element_index: 0,
          element_token: "s1234abcd:0",
          enabled: true,
          hidden: false,
          actions: [action],
          frame: { x: 200, y: 200, w: 160, h: 60 },
        },
        {
          role: extraRole,
          title: "Box",
          element_index: 1,
          element_token: "s1234abcd:1",
          enabled: true,
          hidden: false,
          actions: [],
          frame: { x: 400, y: 200, w: 240, h: 60 },
        },
      ],
    },
  });
  const halfScale = (rect: { x: number; y: number; width: number; height: number }) => ({
    x: rect.x / 2,
    y: rect.y / 2,
    width: rect.width / 2,
    height: rect.height / 2,
  });
  const winTree = makeTree("Button", "Invoke", "Edit");
  const linuxTree = makeTree("push-button", "click", "entry");
  assert.deepEqual(
    screenButtons(winTree, winTarget, { x: 0, y: 0, width: 800, height: 600 }, halfScale).map((b) => b.name),
    ["search"],
  );
  assert.deepEqual(
    screenButtons(linuxTree, winTarget, { x: 0, y: 0, width: 800, height: 600 }, halfScale).map((b) => b.name),
    ["search"],
  );
  assert.equal(windowWithoutTextField(winTree, winTarget), false);
  assert.equal(windowWithoutTextField(linuxTree, winTarget), false);

  const memory = { answering: false, previous: null };
  assert.equal(localCommand("last tab", memory)?.[0]?.kind, "input");
  assert.equal(localCommand("first tab", memory)?.[0]?.kind, "input");
  assert.equal(localCommand("switch to tab 3", memory)?.[0]?.kind, "input");
  assert.equal(localCommand("find on this page", memory)?.[0]?.kind, "input");
  assert.equal(localCommand("address bar", memory)?.[0]?.kind, "browser");

  const chromeTarget: AssistantTarget = {
    pid: 42,
    windowId: 7,
    appName: "Google Chrome",
    bounds: { x: 0, y: 0, width: 1200, height: 800 },
    title: "Docs",
  };
  const safariTarget: AssistantTarget = {
    pid: 99,
    windowId: 8,
    appName: "Safari",
    bounds: { x: 0, y: 0, width: 1200, height: 800 },
    title: "Private",
  };
  let activeWin: AssistantTarget = chromeTarget;
  let extraWindows: Array<{
    pid: number;
    window_id: number;
    app_name: string;
    title: string;
    bounds: { x: number; y: number; width: number; height: number };
    z_index: number;
  }> = [];
  const driverCalls: Array<{ tool: string; windowId: unknown; key: unknown }> = [];
  const cdpCalls: Array<{ targetId: string; tabId: string; method: string }> = [];
  const desktop = new ScreenAssistantDesktop({
    driver: {
      available: () => true,
      stopped: () => false,
      windowWidth: () => Effect.succeed(1200),
      windowElements: () => Effect.succeed(null),
      browserState: () =>
        Effect.succeed({
          target_id: "t1",
          tabs: [
            { tab_id: "tab-a", title: "Docs", url: "https://user:pass@example.com/guide?token=abc", active: true },
            { tab_id: "tab-b", title: "Inbox", url: "https://mail.example.com", active: false },
          ],
        }),
      browserCdp: (_agent, targetId, tabId, method) => {
        cdpCalls.push({ targetId, tabId, method });
        if (method === "Runtime.evaluate")
          return Effect.succeed({ result: { value: "Account status OK token=secret123456" } });
        return Effect.succeed({ ok: true });
      },
      call: (_agent, tool, args) => {
        driverCalls.push({ tool, windowId: args.window_id, key: args.key });
        if (tool === "bring_to_front") {
          const targetId = args.window_id;
          extraWindows = extraWindows.map((win) =>
            win.window_id === targetId ? { ...win, z_index: 99 } : { ...win, z_index: Math.min(win.z_index, 1) },
          );
        }
        return Effect.succeed({ text: "", image: null });
      },
      launchApp: () => Effect.succeed(null),
      stop: () => Effect.succeed(false),
      releaseSession: () => Effect.void,
      finishActions: () => undefined,
    },
    windows: () =>
      Effect.succeed({
        windows: [
          {
            pid: activeWin.pid,
            window_id: activeWin.windowId,
            app_name: activeWin.appName,
            title: activeWin.title,
            bounds: activeWin.bounds,
            z_index: 5,
          },
          ...extraWindows,
        ],
      }),
    toDesktop: (r) => r,
    fromDesktop: (r) => r,
    coveringWindows: () => new Set(),
    display: { x: 0, y: 0, width: 1200, height: 800 },
    target: { serverId: "local", agentId: "glide" },
    agentName: "Glide",
    permitted: () => true,
  });
  const info = await Effect.runPromise(desktop.browserContext(chromeTarget));
  assert.equal(info?.url, "https://example.com/guide?token=[redacted]");
  assert.equal(info?.tabs?.length, 2);

  const readText = await Effect.runPromise(desktop.readBrowserPage(chromeTarget));
  assert.ok(readText?.includes("Account status OK"));
  assert.ok(!readText?.includes("secret123456"));

  activeWin = safariTarget;
  assert.equal(await Effect.runPromise(desktop.readBrowserPage(safariTarget)), null);

  activeWin = chromeTarget;
  await Effect.runPromise(desktop.perform({ kind: "tab", id: 2 }, chromeTarget));
  assert.ok(cdpCalls.some((call) => call.method === "Page.bringToFront" && call.tabId === "tab-b"));

  for (const terminalApp of ["xterm", "XTerm", "mintty", "Tilix", "Terminator"]) {
    const terminalTarget = { ...chromeTarget, pid: 901, windowId: 90, appName: terminalApp, title: terminalApp };
    activeWin = terminalTarget;
    await assert.rejects(Effect.runPromise(desktop.perform({ kind: "type", text: "ls\n" }, terminalTarget)));
  }
  activeWin = chromeTarget;

  const browserTabs = [
    { tab_id: "tab-0", title: "", url: "about:blank", active: false },
    { tab_id: "tab-1", title: "Docs", url: "https://example.com", active: true },
    { tab_id: "tab-2", title: "Inbox", url: "https://mail.example.com", active: false },
  ];
  const fallbackKeys: unknown[] = [];
  const fallbackDesktop = new ScreenAssistantDesktop({
    driver: {
      available: () => true,
      stopped: () => false,
      windowWidth: () => Effect.succeed(1200),
      windowElements: () => Effect.succeed(null),
      browserState: () => Effect.succeed({ target_id: "t1", tabs: browserTabs }),
      call: (_agent, tool, args) => {
        if (tool === "press_key") fallbackKeys.push(args.key);
        return Effect.succeed({ text: "", image: null });
      },
      launchApp: () => Effect.succeed(null),
      stop: () => Effect.succeed(false),
      releaseSession: () => Effect.void,
      finishActions: () => undefined,
    },
    windows: () =>
      Effect.succeed({
        windows: [
          {
            pid: chromeTarget.pid,
            window_id: chromeTarget.windowId,
            app_name: chromeTarget.appName,
            title: chromeTarget.title,
            bounds: chromeTarget.bounds,
            z_index: 5,
          },
        ],
      }),
    toDesktop: (r) => r,
    fromDesktop: (r) => r,
    coveringWindows: () => new Set(),
    display: { x: 0, y: 0, width: 1200, height: 800 },
    target: { serverId: "local", agentId: "glide" },
    agentName: "Glide",
    permitted: () => true,
  });
  const ctxWithUntitled = await Effect.runPromise(fallbackDesktop.browserContext(chromeTarget));
  assert.equal(ctxWithUntitled?.tabs?.length, 2);
  await Effect.runPromise(fallbackDesktop.perform({ kind: "tab", id: 2 }, chromeTarget));
  assert.deepEqual(fallbackKeys, ["3"]);

  extraWindows = [
    {
      pid: 303,
      window_id: 30,
      app_name: "Discord",
      title: "Discord",
      bounds: { x: 1600, y: 100, width: 1000, height: 700 },
      z_index: 2,
    },
  ];
  assert.deepEqual(await Effect.runPromise(desktop.appAction("Discord", false)), { kind: "focus", app: "Discord" });
  driverCalls.length = 0;
  await Effect.runPromise(desktop.perform({ kind: "focus", app: "Discord" }, chromeTarget));
  assert.equal(driverCalls.at(-1)?.tool, "bring_to_front");
  assert.equal(driverCalls.at(-1)?.windowId, 30);
  assert.deepEqual(desktop.takeAppOnOtherDisplay(), {
    appName: "Discord",
    bounds: { x: 1600, y: 100, width: 1000, height: 700 },
  });
  assert.equal(desktop.takeAppOnOtherDisplay(), null);

  if (process.platform === "darwin") {
    extraWindows = [
      {
        pid: chromeTarget.pid,
        window_id: 99,
        app_name: chromeTarget.appName,
        title: "YouTube",
        bounds: { x: 1600, y: 100, width: 1000, height: 700 },
        z_index: 20,
      },
    ];
    driverCalls.length = 0;
    await Effect.runPromise(desktop.perform({ kind: "key", name: "l" }, chromeTarget, { shortcut: true }));
    const bringIndex = driverCalls.findIndex(
      (call) => call.tool === "bring_to_front" && call.windowId === chromeTarget.windowId,
    );
    const keyIndex = driverCalls.findIndex((call) => call.tool === "press_key" && call.key === "l");
    assert.ok(bringIndex >= 0 && keyIndex > bringIndex);
  }
  extraWindows = [];

  const hoistedUndo = assistantPlan(
    '{"mode":"continue","summary":"Delete board","actions":[{"kind":"key","name":"delete","undoable":true}]}',
  );
  assert.equal(hoistedUndo?.undoable, true);
  assert.deepEqual(hoistedUndo?.actions, [{ kind: "key", name: "delete" }]);

  const collapsedDisplay = assistantPlan(
    '{"mode":"continue","summary":"Switch to Discord","actions":[["display","next"],["focus","Discord"]]}',
  );
  assert.deepEqual(collapsedDisplay?.actions, [{ kind: "display", direction: "next" }]);

  const nullUpdate = assistantPlan(
    '{"mode":"continue","update":null,"summary":"Open Discord","actions":[["launch","Discord"]]}',
  );
  assert.deepEqual(nullUpdate?.actions, [{ kind: "launch", app: "Discord" }]);

  const launchText = assistantPlan(
    '{"mode":"continue","summary":"Launch Discord","actions":[{"kind":"launch","text":"Discord"}]}',
  );
  assert.deepEqual(launchText?.actions, [{ kind: "launch", app: "Discord" }]);

  const keyAliasPlan = assistantPlan(
    '{"mode":"done","memory":null,"check":null,"summary":"Submit","actions":[{"kind":"key","name":"Enter","modifiers":["command"]}]}',
  );
  assert.deepEqual(keyAliasPlan?.actions, [{ kind: "key", name: "return", modifiers: ["cmd"] }]);
  assert.ok(desktop.openApps().includes("Google Chrome"));

  if (process.platform === "darwin") {
    const rightHalfChrome: AssistantTarget = {
      pid: 42,
      windowId: 7,
      appName: "Google Chrome",
      bounds: { x: 600, y: 0, width: 600, height: 800 },
      title: "Docs",
    };
    activeWin = rightHalfChrome;
    extraWindows = [
      {
        pid: 88,
        window_id: 88,
        app_name: "T3 Code",
        title: "Editor",
        bounds: { x: 0, y: 0, width: 580, height: 800 },
        z_index: 50,
      },
    ];
    driverCalls.length = 0;
    await Effect.runPromise(desktop.perform({ kind: "click", x: 750, y: 500 }, rightHalfChrome, { shortcut: true }));
    assert.ok(!driverCalls.some((call) => call.tool === "bring_to_front"));
    assert.ok(driverCalls.some((call) => call.tool === "click"));
    extraWindows = [];
    activeWin = chromeTarget;
  }

  assert.equal(privateModeCommand("only this app"), "lock");
  assert.equal(privateModeCommand("unlock"), "unlock");
  assert.equal(privateModeCommand("full screen"), null);
  assert.equal(switchDisplayCommand("switch to the other screen"), "next");
  assert.equal(switchDisplayCommand("previous display"), "prev");
  assert.equal(switchDisplayCommand("click next"), null);

  const region = windowRegion({ x: 0, y: 0, width: 2000, height: 1000 }, { x: 500, y: 200, width: 1000, height: 600 });
  assert.deepEqual(region, { x: 250, y: 200, x2: 750, y2: 800 });
  assert.deepEqual(region ? intersectRegion(region, { x: 100, y: 100, x2: 400, y2: 400 }) : undefined, {
    x: 250,
    y: 200,
    x2: 400,
    y2: 400,
  });
  assert.deepEqual(region ? gridToRegionImage({ x: 500, y: 500 }, { width: 1000, height: 600 }, region) : null, {
    x: 500,
    y: 300,
  });

  assert.equal(consequentialButton("Authorize acme-app"), true);
  assert.equal(consequentialButton("Subscribe now"), true);
  assert.equal(consequentialButton("Always Allow"), true);
  assert.equal(consequentialButton("Settings"), false);
  assert.equal(
    needsAssistantConfirmation(
      { mode: "done", actions: [{ kind: "key", name: "f4", modifiers: ["alt"] }], summary: "Press shortcut" },
      "check next",
    ),
    true,
  );
  const notes: AssistantTarget = {
    pid: 101,
    windowId: 1,
    appName: "Notes",
    title: "Draft",
    bounds: { x: 200, y: 100, width: 800, height: 600 },
  };
  const slack: AssistantTarget = {
    pid: 202,
    windowId: 2,
    appName: "Slack",
    title: "Private DM",
    bounds: { x: 0, y: 0, width: 1600, height: 1000 },
  };
  let currentFront: AssistantTarget = notes;
  const captureCalls: Array<boolean | undefined> = [];
  const encodeRegions: Array<InspectRegion | undefined> = [];
  const modelPrompts: string[] = [];
  const performed: string[] = [];
  const switchedDirections: Array<"next" | "prev"> = [];
  const switchedPoints: Array<{ x: number; y: number }> = [];
  let pendingOtherDisplayApp: {
    appName: string;
    bounds: { x: number; y: number; width: number; height: number };
  } | null = null;
  const replies: string[] = [];
  const replyRevisions: number[] = [];
  const requestOutcomes: string[] = [];
  const queuedAnswers: string[] = [];
  let onStep: ((prompt: string) => void) | null = null;
  const viewEvents = new EventEmitter();
  let busy = false;
  let lastError: string | null = null;
  const translate: AppTranslate = (key, ...args) => (args[0] ? `${key}:${JSON.stringify(args[0])}` : key);

  const assistant = new ScreenAssistant({
    surface: {
      display: { x: 0, y: 0, width: 2000, height: 1000 },
      panel: () => null,
      cursor: () => ({ x: 400, y: 300 }),
    },
    desktop: {
      available: () => true,
      stopped: () => false,
      stop: () => Effect.void,
      front: () => Effect.succeed(currentFront),
      buttons: () => Effect.succeed([]),
      checkButton: (_target, button) => Effect.succeed(button),
      navigationWithoutField: () => Effect.succeed(false),
      containsPoints: () => true,
      promptCovers: () => false,
      focusAt: () => Effect.succeed(null),
      returnToWindow: () => Effect.succeed(currentFront),
      inputWindow: () => Effect.succeed(currentFront),
      besidePopover: () => Effect.succeed(null),
      appAction: () => Effect.succeed(null),
      prepareClick: (target) => Effect.succeed({ target, width: target.bounds.width }),
      pageOnOtherDisplay: false,
      takeAppOnOtherDisplay: () => {
        const match = pendingOtherDisplayApp;
        pendingOtherDisplayApp = null;
        return match;
      },
      perform: (action) =>
        Effect.sync(() => {
          performed.push(action.kind);
          if (action.kind === "focus" && action.app === "Discord") {
            pendingOtherDisplayApp = { appName: "Discord", bounds: { x: 2200, y: 100, width: 1000, height: 700 } };
          }
          return currentFront;
        }),
      finish: () => undefined,
    },
    translate,
    sharing: () => true,
    displayCount: () => 2,
    switchDisplay: (direction) => {
      switchedDirections.push(direction);
      return { label: direction === "next" ? "Monitor 2" : null, index: direction === "next" ? 2 : 1 };
    },
    switchDisplayToPoint: (point) => {
      switchedPoints.push(point);
      return { label: "Monitor 2", index: 2 };
    },
    capture: (fullRes) =>
      Effect.sync(() => {
        captureCalls.push(fullRes);
        return { bgra: new Uint8Array(16), width: 2, height: 2 };
      }),
    encode: (_image, region) => {
      encodeRegions.push(region);
      return { jpeg: "AA==", size: { width: 1000, height: 500 } };
    },
    step: (prompt) =>
      Effect.sync(() => {
        modelPrompts.push(prompt);
        onStep?.(prompt);
        return { text: queuedAnswers.shift() ?? '{"mode":"done","reply":"ok"}', model: "test-model" };
      }),
    onRequest: (report) => {
      requestOutcomes.push(report.outcome);
    },
    preview: () => undefined,
    publish: (view) => {
      busy = view.busy;
      lastError = view.error;
      if (view.reply?.text) {
        replies.push(view.reply.text);
        if (view.reply.revision !== undefined) replyRevisions.push(view.reply.revision);
      }
      if (!busy) viewEvents.emit("idle");
    },
    dispose: () => undefined,
  });

  const waitIdle = () => untilEvent(viewEvents, "idle", () => !busy, 4_000);

  try {
    assistant.command({ kind: "say", text: "only this app" });
    await waitIdle();
    assert.equal(lastError, null);
    assert.ok(replies.at(-1)?.includes("agent.screenAsk.live.lockedApp"));

    queuedAnswers.push('{"mode":"done","reply":"Read Notes"}');
    assistant.command({ kind: "say", text: "summarize this" });
    await waitIdle();
    assert.equal(lastError, null);
    assert.equal(captureCalls.at(-1), true);
    assert.deepEqual(encodeRegions.at(-1), { x: 100, y: 100, x2: 500, y2: 700 });

    const capturesBefore = captureCalls.length;
    const promptsBefore = modelPrompts.length;
    currentFront = slack;
    assistant.command({ kind: "say", text: "read this message" });
    await waitIdle();
    assert.equal(lastError, null);
    assert.equal(captureCalls.length, capturesBefore);
    assert.equal(modelPrompts.length, promptsBefore);
    assert.ok(replies.at(-1)?.includes("agent.screenAsk.live.lockedAppOther"));

    currentFront = notes;
    const promptsBeforeLaunch = modelPrompts.length;
    const repliesBeforeLaunch = replies.length;
    queuedAnswers.push('{"mode":"continue","actions":[["launch","Slack"]],"summary":"Open Slack"}');
    assistant.command({ kind: "say", text: "open slack" });
    await waitIdle();
    assert.equal(lastError, null);
    assert.equal(modelPrompts.length, promptsBeforeLaunch + 1);
    assert.equal(queuedAnswers.length, 0);
    assert.ok(replies.length > repliesBeforeLaunch);
    assert.ok(replies.at(-1)?.includes("agent.screenAsk.live.lockedAppOther"));
    assert.deepEqual(performed, []);

    assistant.command({ kind: "say", text: "unlock" });
    assert.ok(replies.at(-1)?.includes("agent.screenAsk.live.unlockedApp"));

    const promptsBeforeSwitch = modelPrompts.length;
    assistant.command({ kind: "say", text: "switch to the other screen" });
    await waitIdle();
    assert.deepEqual(switchedDirections, ["next"]);
    assert.equal(modelPrompts.length, promptsBeforeSwitch);
    assert.ok(replies.at(-1)?.includes("Monitor 2"));

    queuedAnswers.push(
      '{"mode":"continue","actions":[["inspect",200,100,600,500]]}',
      '{"mode":"done","reply":"Tiny text"}',
    );
    assistant.command({ kind: "say", text: "read the small label" });
    await waitIdle();
    assert.equal(captureCalls.at(-2), false);
    assert.equal(captureCalls.at(-1), true);
    assert.deepEqual(encodeRegions.at(-1), { x: 200, y: 200, x2: 600, y2: 1000 });

    queuedAnswers.push(
      '{"mode":"continue","actions":[["display","prev"]]}',
      '{"mode":"done","reply":"Checked Monitor 1"}',
    );
    assistant.command({ kind: "say", text: "check my first monitor" });
    await waitIdle();
    assert.deepEqual(switchedDirections, ["next", "prev"]);
    assert.equal(replies.at(-1), "Checked Monitor 1");

    queuedAnswers.push(
      '{"mode":"continue","summary":"Focus Discord","actions":[["focus","Discord"]]}',
      '{"mode":"done","reply":"Ready in Discord"}',
    );
    assistant.command({ kind: "say", text: "go to Discord" });
    await waitIdle();
    assert.deepEqual(switchedPoints, [{ x: 2700, y: 450 }]);
    assert.ok(modelPrompts.at(-1)?.includes("Focused Discord and switched Glide to Monitor 2"));
    assert.equal(replies.at(-1), "Ready in Discord");

    let drawCalls = 0;
    onStep = () => {
      if (++drawCalls === 2) assistant.command({ kind: "say", text: "tell me the next step" });
    };
    queuedAnswers.push(
      '{"mode":"done","summary":"Draw a line","edits":{"tools":{"line":"l"},"items":[["line",200,200,500,200]]}}',
      '{"mode":"done","summary":"Retry the line","edits":{"tools":{"line":"l"},"items":[["line",200,200,500,200]]}}',
      '{"mode":"done","reply":"Next step handled"}',
    );
    assistant.command({ kind: "say", text: "draw a line" });
    await waitIdle();
    onStep = null;
    assert.equal(lastError, null);
    assert.equal(replies.at(-1), "Next step handled");

    queuedAnswers.push('{"mode":"ask","reply":"Which file?"}');
    assistant.command({ kind: "say", text: "delete it" });
    await waitIdle();
    assert.equal(requestOutcomes.at(-1), "ask");

    queuedAnswers.push('{"mode":"done","reply":"Same answer"}', '{"mode":"done","reply":"Same answer"}');
    const revCountBefore = replyRevisions.length;
    assistant.command({ kind: "say", text: "repeat once" });
    await waitIdle();
    const firstRev = replyRevisions.at(-1) ?? 0;
    assistant.command({ kind: "say", text: "repeat twice" });
    await waitIdle();
    const secondRev = replyRevisions.at(-1) ?? 0;
    assert.ok(replyRevisions.length >= revCountBefore + 2);
    assert.ok(secondRev > firstRev);
  } finally {
    assistant.close();
  }
}

async function checkDrawingStream() {
  const size = { width: 1600, height: 900 };
  const marksOf = (prefix: string) => {
    const shown: ScreenInkMark[][] = [];
    screenInkObserver(() => redactSecrets, observeInk({ size, show: (marks) => shown.push(marks) }))(prefix);
    return shown.at(-1) ?? null;
  };
  const label = 'A "quoted" label with ]}, [ and \\ 路線';
  const start = '{"mode":"done","marks":[';
  const formats = [
    [
      ["a", "box", 80, 90, 400, 270, label],
      ["b", "check", 720, 90, 880, 270, { checked: true, text: "Ready" }],
    ],
    [
      { kind: "box", id: "a", x: 80, y: 90, x2: 400, y2: 270, text: label },
      { kind: "check", id: "b", x: 720, y: 90, x2: 880, y2: 270, text: "Ready", checked: true },
    ],
  ];
  const finals = formats.map((marks) => {
    const [first, second] = marks.map((mark) => JSON.stringify(mark));
    const text = `${start}${first},${second}],"summary":"Two marks."}`;
    const final = assistantPlan(text, size)?.marks ?? [];
    assert.equal(final.length, 2);
    assert.equal(final[0]?.text, label);
    const ends = [`${start}${first}`, `${start}${first},${second}`].map((part) => Buffer.byteLength(part));
    const bytes = Buffer.from(text);
    for (const chunk of [1, 17, 211]) {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let prefix = "";
      for (let from = 0; from < bytes.length; from += chunk) {
        const to = Math.min(from + chunk, bytes.length);
        prefix += decoder.decode(bytes.subarray(from, to), { stream: to < bytes.length });
        const complete = ends.filter((end) => end <= to).length;
        assert.deepEqual(marksOf(prefix), complete ? final.slice(0, complete) : null);
      }
    }
    return final;
  });
  assert.deepEqual(finals[0], finals[1]);

  const list = `${start}["a","box",80,90,400,270]`;
  for (const [reason, prefix] of [
    ["app action", `${list}],"actions":[{"kind":"click","x":400,"y":500}],"summary":"Click"}`],
    ["app edit", `${list}],"edits":{"tools":{},"items":[`],
    ["question", '{"mode":"ask","reply":"Proceed?","marks":[["a","box",80,90,400,270]'],
    ["duplicate field", `${list}],"mode":"done"}`],
    ["duplicate ID", `${list},["a","box",80,90,400,270]`],
    ["unknown option", `${start}["b","line",30,90,120,90,{"command":"paste"}]`],
    ["off screen", `${list},["b","line",20,30,1700,30]`],
    ["oversize", list + " ".repeat(SCREEN_ASSISTANT_REPLY_LIMIT)],
  ] as const)
    assert.equal(marksOf(prefix), null, reason);
  const full = Array.from({ length: SCREEN_INK_LIMIT }, (_, n) => JSON.stringify([`id${n}`, "line", 10, n, 80, n]));
  assert.equal(marksOf(start + full.join(","))?.length, SCREEN_INK_LIMIT);
  assert.equal(marksOf(`${start}${full.join(",")},[`), null);

  const redact = (text: string) => redactMcpValues(text, ["Private label"], redactSecrets);
  const escaped = `${start}["a","box",80,90,400,270,"Private\\u0020label"]]}`;
  assert.equal(screenInkSnapshot(escaped, redact), "");
  assert.equal(assistantPlan(redactScreenAnswer(escaped, redact), size)?.marks?.[0]?.text, MASKED_VALUE);
  assert.equal(redactScreenAnswer(escaped + " ".repeat(SCREEN_ASSISTANT_REPLY_LIMIT), redact), "");
  const editsOffered = (summary: string) => {
    const edits = { tools: { rectangle: "r" }, items: [["rectangle", 320, 180, 640, 360]] };
    const text = JSON.stringify({ mode: "done", summary, edits });
    let offered = 0;
    const observe = observeInk({ size, display: size, edits: (plan) => (offered += plan ? 1 : 0) });
    for (let end = 1; end < text.length; end++)
      observe(screenInkSnapshot(text.slice(0, end), redactSecrets), redactSecrets);
    return offered;
  };
  assert.equal(editsOffered("Draw a card."), 1);
  assert.equal(editsOffered("Draw password=hunter2hunter2."), 0);
}

async function checkWarmThreads() {
  const models = [terra, sonnet];
  assert.equal(
    automaticScreenModel(models, () => true),
    sonnet,
  );
  assert.equal(
    automaticScreenModel(models, (provider) => provider !== "claude"),
    terra,
  );
  assert.equal(
    automaticScreenModel(models, () => false),
    undefined,
  );
  const fast = screenAssistantModel({ provider: "codex", model: terra.id }, [terra], { fastMode: true });
  const standard = screenAssistantModel({ provider: "codex", model: terra.id }, [terra], { fastMode: false });
  assert.ok(fast && standard);
  const sol = { ...glideModel("codex", "gpt-6.2-sol", "priority"), ultrafastServiceTier: "ultrafast" };
  const tier = (model: AgentModelOption, choice: ScreenAssistantPreparation) =>
    screenAssistantModel({ provider: "codex", model: model.id }, [model], choice)?.fastServiceTier;
  const ultrafast = { fastMode: true, ultrafast: true };
  assert.equal(tier(sol, { ...ultrafast, model: sol.id }), "ultrafast");
  assert.equal(tier(sol, { fastMode: true, model: sol.id }), "priority");
  assert.equal(tier(sol, { ...ultrafast, fastMode: false, model: sol.id }), undefined);
  assert.equal(tier(sol, ultrafast), "priority");
  assert.equal(tier(terra, { ...ultrafast, model: terra.id }), "priority");

  const script = new ProviderScript();
  const clients: FakeScreenClient[] = [];
  const createClient = () => {
    const client = new FakeScreenClient("codex", script);
    clients.push(client);
    return client;
  };
  let owner = createClient();
  const warm = new WarmGenerations({ ownerFor: () => owner, createClient, profileClients: new ProfileClients() });
  const generate = (model: AgentModelOption, signal?: AbortSignal) =>
    Effect.runPromise(
      warm.generate("codex", model, "Open settings", undefined, [], null, "screen"),
      signal && { signal },
    );
  const turn = async (model = fast) => {
    assert.equal(await generate(model), ANSWER);
    const client = clients.at(-1);
    assert.ok(client?.running);
    const last = client.turns.at(-1);
    assert.ok(last && client.releasedThreads.includes(last.threadId));
    return [last.threadId, last.tier];
  };
  try {
    await Effect.runPromise(
      Effect.all([warm.prepareScreen(fast), warm.prepareScreen(fast)], { concurrency: "unbounded" }),
    );
    await Effect.runPromise(warm.prepareScreen(fast));
    assert.deepEqual([clients.length, clients[1]?.threads, clients[1]?.turns.length], [2, 1, 0]);
    assert.deepEqual(await turn(), ["codex-1", "priority"]);
    assert.deepEqual(await turn(), ["codex-2", "priority"]);
    script.servers = { notes: { command: "notes" } };
    assert.deepEqual(await turn(), ["codex-4", "priority"]);
    assert.ok(clients[1]?.releasedThreads.includes("codex-3"));
    assert.deepEqual(await turn(standard), ["codex-6", null]);
    assert.ok(clients[1]?.releasedThreads.includes("codex-5"));

    await Effect.runPromise(warm.ownerStopped(owner));
    assert.equal(clients[1]?.running, false);
    owner = createClient();
    assert.deepEqual(await turn(), ["codex-1", "priority"]);

    const cancel = new AbortController();
    script.silent = () => cancel.abort();
    script.outcomes.codex.push("silent");
    await assert.rejects(generate(fast, cancel.signal));
    assert.ok(cancel.signal.aborted && clients.at(-1)?.running === false);
    assert.deepEqual(await turn(), ["codex-1", "priority"]);

    await Effect.runPromise(warm.dispose());
    const opening = Promise.withResolvers<void>();
    script.opened = opening.promise;
    const asked = script.asked.length;
    const discarded = assert.rejects(generate(fast));
    const disposed = Effect.runPromise(warm.dispose());
    opening.resolve();
    await Promise.all([discarded, disposed]);
    assert.equal(script.asked.length, asked);
    assert.ok(clients.every((client) => !client.running));
  } finally {
    await Effect.runPromise(warm.dispose());
  }
}

async function checkAnswerLimits() {
  const formatted = async (provider: GlideProvider, answers: string[]) => {
    const schemas: boolean[] = [];
    const answer = await Effect.runPromise(
      formattedScreenAnswer(provider, (schema) =>
        Effect.sync(() => {
          schemas.push(schema !== null);
          return answers[schemas.length - 1] ?? "";
        }),
      ),
    );
    return [answer, schemas];
  };
  assert.deepEqual(await formatted("claude", [`\`\`\`json\n${ANSWER}\n\`\`\``]), [ANSWER, [false]]);
  assert.deepEqual(await formatted("claude", [ANSWER.slice(0, -4), ANSWER]), [ANSWER, [false, true]]);
  assert.deepEqual(await formatted("claude", ['{"summary":"No mode"}', ANSWER]), [ANSWER, [false, true]]);
  assert.deepEqual(await formatted("codex", ["broken", ANSWER]), ["broken", [false]]);

  const lost = Effect.fail(
    new ProfileGenerationFailed({ cause: new Error(sourceText("error.agent.profileDisconnected")) }),
  );
  const limited = (attempts: Effect.Effect<string, ProfileGenerationFailed>[]) => {
    let asked = 0;
    return Effect.runPromise(
      answerWithinLimit({
        attempt: () => attempts[asked++] ?? Effect.never,
        observe: () => undefined,
        isLost: isLostProvider,
        limits: { firstOutputMs: [20, 20], nextOutputMs: 20, stopMs: 20 },
      }).pipe(
        Effect.match({
          onSuccess: (answer) => ({ asked, answer }),
          onFailure: (failure) => ({ asked, lost: isLostProvider(failure), ...screenFailure(failure) }),
        }),
      ),
    );
  };
  const text = sourceText("error.computerUse.noAnswer");
  assert.deepEqual(await limited([Effect.never, Effect.succeed("late")]), { asked: 2, answer: "late" });
  assert.deepEqual(await limited([lost, Effect.succeed("again")]), { asked: 2, answer: "again" });
  assert.deepEqual(await limited([]), { asked: 2, lost: false, text, restMs: 60_000, otherProvider: false });
  assert.deepEqual(await limited([lost, lost]), { asked: 2, lost: true, text, restMs: 60_000, otherProvider: true });
}

async function checkInterruptedRequests() {
  const interrupted = async (provider: GlideProvider, model: AgentModelOption, keeps: boolean) => {
    const script = new ProviderScript();
    script.outcomes[provider] = ["answer", "silent"];
    const owner = new FakeScreenClient(provider, script);
    const created: FakeScreenClient[] = [];
    const warm = new WarmGenerations({
      ownerFor: () => owner,
      createClient: () => {
        const client = new FakeScreenClient(provider, script);
        created.push(client);
        return client;
      },
      profileClients: new ProfileClients(),
    });
    const ask = (taskId: string) =>
      warm.generateWith(provider, model, `Rules${GLIDE_STATE_MARKER}{}`, {
        keepsClient: () => keeps,
        mode: "screen",
        taskId,
      });
    try {
      await Effect.runPromise(ask("task-1"));
      const silent = new Promise<void>((resolve) => (script.silent = resolve));
      const running = Effect.runFork(ask("task-2"));
      await silent;
      await Effect.runPromise(Fiber.interrupt(running));
      await Effect.runPromise(ask("task-3"));
      const [client] = created;
      assert.ok(client);
      return { client, processes: created.length, stopped: client.turns[1]?.threadId ?? "" };
    } finally {
      await Effect.runPromise(warm.dispose());
    }
  };
  for (const [provider, model] of [
    ["claude", sonnet],
    ["codex", terra],
    ["antigravity", gemini],
  ] as const) {
    const kept = await interrupted(provider, model, true);
    assert.equal(kept.processes, 1, provider);
    assert.equal(kept.client.turns.length, 3, provider);
    assert.notEqual(kept.client.turns[2]?.threadId, kept.stopped, provider);
    assert.equal(kept.client.releasedThreads.filter((thread) => thread === kept.stopped).length, 1, provider);
    assert.deepEqual(kept.client.interruptedThreads, provider === "claude" ? [] : [kept.stopped], provider);
    assert.equal((await interrupted(provider, model, false)).processes, 2, provider);
  }

  const decisions = async (firstOutputMs: number, started: boolean, waitMs: number) => {
    let keeps = () => false;
    const stopped: boolean[] = [];
    const limits = { firstOutputMs: [firstOutputMs], nextOutputMs: 10_000, stopMs: 20 };
    const running = Effect.runFork(
      answerWithinLimit({
        attempt: (observe, keepsClient) => {
          keeps = keepsClient;
          if (started) observe({ method: "item/started", params: { item: { type: "agentMessage" } } });
          return Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => stopped.push(keeps()))));
        },
        observe: () => undefined,
        limits,
      }).pipe(Effect.ignore),
    );
    await Effect.runPromise(Effect.sleep(waitMs));
    await Effect.runPromise(Fiber.interrupt(running));
    return stopped;
  };
  assert.deepEqual(await decisions(10_000, false, 20), [true]);
  assert.deepEqual(await decisions(20, false, 100), [false]);
  assert.deepEqual(await decisions(200, true, 150), [true]);
  assert.deepEqual(await decisions(200, false, 150), [false]);
  assert.deepEqual(screenAnswerLimits("antigravity").firstOutputMs, [20_000, 15_000]);
  assert.deepEqual(screenAnswerLimits("claude").firstOutputMs, [12_000, 15_000]);
}

async function withGlide(
  test: (script: ProviderScript, ask: (model?: string) => Promise<[string, GlideProvider[]]>) => Promise<void>,
) {
  const script = new ProviderScript();
  const owners = {
    claude: new FakeScreenClient("claude", script),
    codex: new FakeScreenClient("codex", script),
    antigravity: new FakeScreenClient("antigravity", script),
  };
  const warmGenerations = new WarmGenerations({
    ownerFor: (provider) => (isScreenAssistantProvider(provider) ? owners[provider] : null),
    createClient: (provider) => {
      assert.ok(isScreenAssistantProvider(provider));
      return new FakeScreenClient(provider, script);
    },
    profileClients: new ProfileClients(),
  });
  const usage = new AgentUsage(new DatabaseCore({ userDataPath: tmpdir() }));
  const controller = new ScreenAssistantController({
    startingModels: () => [gemini, terra, sonnet],
    providerAvailable: () => true,
    preference: () => ({ provider: "claude", model: null }),
    providersStatus: () => [],
    developmentDefaults: () => false,
    listProviderModels: () => Effect.void,
    ensureProvider: () => Effect.void,
    reportSideRefusal: () => undefined,
    acceptSideAnswer: () => undefined,
    onStatus: () => () => undefined,
    isStopping: () => false,
    profileClientsBusy: () => false,
    warmGenerations,
    usage: () => usage,
    redactionSnapshot: () => redactSecrets,
  });
  try {
    await test(script, async (model) => {
      script.asked.length = 0;
      const step = controller.step({ prompt: "Open the settings.", ...(model ? { model } : {}) }, () => undefined);
      const answer = await Effect.runPromise(
        step.pipe(
          Effect.match({
            onSuccess: (answered) => answered.model,
            onFailure: ({ cause }) => (cause instanceof Error ? cause.message : String(cause)),
          }),
        ),
      );
      return [answer, [...script.asked]];
    });
  } finally {
    await Effect.runPromise(warmGenerations.dispose());
  }
}

async function checkProviderFailover() {
  const overloaded = sourceText("error.computerUse.overloaded");
  await withGlide(async ({ outcomes }, ask) => {
    assert.deepEqual(await ask(), [sonnet.id, ["claude"]]);
    outcomes.claude.push(SIGNED_OUT);
    assert.deepEqual(await ask(), [terra.id, ["claude", "codex"]]);
    assert.deepEqual(await ask(), [terra.id, ["codex"]]);
    outcomes.codex.push({ message: "Selected model is at capacity.", codexErrorInfo: "serverOverloaded" });
    assert.deepEqual(await ask(), [gemini.id, ["codex", "antigravity"]]);
    outcomes.antigravity.push(OVERLOADED);
    assert.deepEqual(await ask(), [overloaded, ["antigravity"]]);
    assert.deepEqual(await ask(), [sonnet.id, ["claude"]]);
  });
  await withGlide(async ({ outcomes }, ask) => {
    outcomes.claude.push(OVERLOADED, SIGNED_OUT);
    assert.deepEqual(await ask(sonnet.id), [overloaded, ["claude"]]);
    assert.deepEqual(await ask(sonnet.id), [sourceText("error.computerUse.signedOut"), ["claude"]]);
    assert.deepEqual(await ask(sonnet.id), [sonnet.id, ["claude"]]);
  });
  const cases: Array<[Outcome[], Outcome[], string, GlideProvider[]]> = [
    [[OVERLOADED], [SIGNED_OUT], overloaded, ["claude", "codex"]],
    [["draw-then-fail"], [], overloaded, ["claude"]],
    [["exit"], [], sonnet.id, ["claude", "claude"]],
    [["exit", "exit"], [], terra.id, ["claude", "claude", "codex"]],
    [[{ message: "getaddrinfo ENOTFOUND api.example.com" }], [], sourceText("error.computerUse.offline"), ["claude"]],
  ];
  for (const [claude, codex, answer, asked] of cases)
    await withGlide(async ({ outcomes }, ask) => {
      outcomes.claude.push(...claude);
      outcomes.codex.push(...codex);
      assert.deepEqual(await ask(), [answer, asked]);
    });
}

const passed: string[] = [];
const checks = [
  runChecks,
  checkDrawingStream,
  checkWarmThreads,
  checkAnswerLimits,
  checkInterruptedRequests,
  checkProviderFailover,
];
try {
  for (const check of checks) {
    await check();
    passed.push(check.name);
  }
} finally {
  writeReport("screen-assistant-upgrades", { passed: passed.length === checks.length, checks: passed });
}
process.stdout.write("screen-assistant-upgrades-e2e: PASS\n");
