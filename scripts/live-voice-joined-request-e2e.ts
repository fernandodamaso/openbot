import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { AGENT_PROVIDERS, GEMINI_LIVE_ANSWERED_MARK, GEMINI_LIVE_LONG_ANSWER_MARK } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { getRecord, getString, isRecord } from "../src/backend/protocol";
import { completeLines } from "./complete-lines";
import { installFakeAgent } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/live-voice-joined-request-e2e");
const TASK = "TASK-HOLD Check my Trello board.";
const WEATHER = "What is the weather in Lisbon tomorrow?";
const TRAIN = "When does my train leave?";
const TRELLO = "Your Trello board has 3 overdue cards.";
const LISBON = "Lisbon tomorrow: sunny, 22 degrees.";
const TRAIN_TIME = "Your train leaves at nine.";
const CHAT_REMINDER = "End with one sentence that says that the full answer is in the chat.";
const LONG_TRELLO = `Your Trello board has 3 overdue cards. ${"One card waits for a review. ".repeat(24)}`.trim();

interface Reply {
  readonly text: string;
  readonly phase?: "commentary" | "final_answer";
  readonly retried?: boolean;
  readonly cut?: boolean;
  readonly visual?: boolean;
  readonly unread?: boolean;
}

interface Scenario {
  readonly voice: "gpt" | "gemini";
  readonly provider?: "pi";
  readonly thread?: true;
  readonly task?: string;
  readonly asks: readonly string[];
  readonly weather?: readonly Reply[];
  readonly train?: readonly Reply[];
  readonly last?: string;
  readonly openPlan?: true;
  readonly beforeJoin?: readonly Reply[];
  readonly spoken: readonly string[];
}

interface ControlChange {
  readonly ask?: string;
  readonly askId?: string;
  readonly release?: boolean;
}

const note = (text: string): Reply => ({ text, phase: "commentary" });
const final = (text: string): Reply => ({ text, phase: "final_answer" });
const cut = (text: string): Reply => ({ text, phase: "final_answer", cut: true });
const unreadNote = (text: string): Reply => ({ text, phase: "commentary", unread: true });
const cutNote = (text: string): Reply => ({ text, phase: "commentary", cut: true });
const visual = (text: string): Reply => ({ text, phase: "final_answer", visual: true });
const retried = (text: string): Reply => ({ text, phase: "final_answer", retried: true });

const SCENARIOS: Readonly<Record<string, Scenario>> = {
  "gpt-progress-reply": { voice: "gpt", asks: [WEATHER], weather: [note(LISBON)], spoken: [LISBON, TRELLO] },
  "gpt-final-reply": { voice: "gpt", asks: [WEATHER], weather: [final(LISBON)], spoken: [LISBON, TRELLO] },
  "gpt-final-reply-then-note": {
    voice: "gpt",
    asks: [WEATHER],
    weather: [final(LISBON), note("I continue with Trello.")],
    spoken: [LISBON, "I continue with Trello.", TRELLO],
  },
  "gpt-retried-reply": {
    voice: "gpt",
    asks: [WEATHER],
    weather: [retried("Lisbon tomorrow: rain."), note("I check the weather again."), final(LISBON)],
    spoken: ["I check the weather again.", LISBON, TRELLO],
  },
  "gpt-same-last-answer": { voice: "gpt", asks: [WEATHER], weather: [final(LISBON)], last: LISBON, spoken: [LISBON] },
  "gpt-one-character-reply": { voice: "gpt", asks: [WEATHER], weather: [final("5")], spoken: ["5", TRELLO] },
  "gpt-same-long-answer": {
    voice: "gpt",
    asks: [WEATHER],
    weather: [final(LONG_TRELLO), note(LISBON)],
    last: LONG_TRELLO,
    spoken: [`Long answer: ${JSON.stringify(LONG_TRELLO)} End by saying that the full answer is in the chat.`, LISBON],
  },
  "gpt-two-requests": {
    voice: "gpt",
    asks: [WEATHER, TRAIN],
    weather: [final(LISBON)],
    train: [final(TRAIN_TIME)],
    spoken: [LISBON, TRAIN_TIME, TRELLO],
  },
  "gemini-progress-reply": {
    voice: "gemini",
    asks: [WEATHER],
    weather: [note(LISBON)],
    spoken: [`${LISBON} ${TRELLO}`],
  },
  "gemini-final-reply": {
    voice: "gemini",
    asks: [WEATHER],
    weather: [final(LISBON)],
    spoken: [`${LISBON} ${TRELLO}`],
  },
  "gemini-two-requests": {
    voice: "gemini",
    asks: [WEATHER, TRAIN],
    weather: [note(LISBON)],
    train: [note(TRAIN_TIME)],
    spoken: [LISBON, `${TRAIN_TIME} ${TRELLO}`],
  },
  "gemini-long-answer": {
    voice: "gemini",
    asks: [WEATHER],
    weather: [note(LISBON)],
    last: LONG_TRELLO,
    spoken: [`${GEMINI_LIVE_LONG_ANSWER_MARK}\n${CHAT_REMINDER}\n${LISBON}\n\n${LONG_TRELLO}`],
  },
  "gemini-own-turn-then-joined": {
    voice: "gemini",
    task: "",
    asks: [TASK, WEATHER],
    weather: [note(LISBON)],
    spoken: [GEMINI_LIVE_ANSWERED_MARK, `${LISBON} ${TRELLO}`],
  },
  "gemini-own-answer-before-joined": {
    voice: "gemini",
    task: "",
    asks: [TASK, WEATHER],
    beforeJoin: [final(TRELLO)],
    last: LISBON,
    spoken: [TRELLO, LISBON],
  },
  "gpt-own-answer-before-joined": {
    voice: "gpt",
    task: "",
    asks: [TASK, WEATHER],
    beforeJoin: [final(TRELLO)],
    last: LISBON,
    spoken: ["I open your Trello board.", TRELLO, LISBON],
  },
  "gemini-own-answer-cut": {
    voice: "gemini",
    task: "",
    asks: [TASK, WEATHER],
    beforeJoin: [cut("Your Trello board has")],
    last: `${LISBON} ${TRELLO}`,
    spoken: [GEMINI_LIVE_ANSWERED_MARK, `${LISBON} ${TRELLO}`],
  },
  "gpt-own-answer-cut": {
    voice: "gpt",
    task: "",
    asks: [TASK, WEATHER],
    beforeJoin: [cut("Your Trello board has")],
    last: `${LISBON} ${TRELLO}`,
    spoken: ["I open your Trello board.", `${LISBON} ${TRELLO}`],
  },
  "gemini-joined-reply-cut": {
    voice: "gemini",
    asks: [WEATHER, TRAIN],
    weather: [cut("Lisbon tomorrow: sun")],
    train: [note(`${LISBON} ${TRAIN_TIME}`)],
    spoken: [GEMINI_LIVE_ANSWERED_MARK, `${LISBON} ${TRAIN_TIME} ${TRELLO}`],
  },
  "gemini-joined-reply-cut-without-phase": {
    voice: "gemini",
    asks: [WEATHER, TRAIN],
    weather: [{ text: "Lisbon tomorrow: sun", cut: true }],
    train: [{ text: `${LISBON} ${TRAIN_TIME}` }],
    spoken: [GEMINI_LIVE_ANSWERED_MARK, `${LISBON} ${TRAIN_TIME} ${TRELLO}`],
  },
  "gpt-joined-reply-cut-without-phase": {
    voice: "gpt",
    asks: [WEATHER, TRAIN],
    weather: [{ text: "Lisbon tomorrow: sun", cut: true }],
    train: [{ text: `${LISBON} ${TRAIN_TIME}` }],
    spoken: [`${LISBON} ${TRAIN_TIME}`, TRELLO],
  },
  "gemini-retried-reply-without-phase": {
    voice: "gemini",
    asks: [WEATHER, TRAIN],
    weather: [{ text: "Lisbon tomorrow: rain.", retried: true }],
    train: [{ text: `${LISBON} ${TRAIN_TIME}` }],
    spoken: [GEMINI_LIVE_ANSWERED_MARK, `${LISBON} ${TRAIN_TIME} ${TRELLO}`],
  },
  "gemini-joined-update-cut": {
    voice: "gemini",
    asks: [WEATHER, TRAIN],
    weather: [cutNote("Lisbon tomorrow: sun")],
    train: [note(`${LISBON} ${TRAIN_TIME}`)],
    spoken: [GEMINI_LIVE_ANSWERED_MARK, `${LISBON} ${TRAIN_TIME} ${TRELLO}`],
  },
  "gpt-joined-update-cut": {
    voice: "gpt",
    asks: [WEATHER, TRAIN],
    weather: [cutNote("Lisbon tomorrow: sun")],
    train: [note(`${LISBON} ${TRAIN_TIME}`)],
    spoken: [`${LISBON} ${TRAIN_TIME}`, TRELLO],
  },
  "gemini-retried-reply-then-joined": {
    voice: "gemini",
    asks: [WEATHER, TRAIN],
    weather: [retried("Lisbon tomorrow: rain.")],
    train: [final(`${LISBON} ${TRAIN_TIME}`)],
    spoken: [GEMINI_LIVE_ANSWERED_MARK, `${LISBON} ${TRAIN_TIME} ${TRELLO}`],
  },
  "gpt-retried-reply-then-joined": {
    voice: "gpt",
    asks: [WEATHER, TRAIN],
    weather: [retried("Lisbon tomorrow: rain.")],
    train: [final(`${LISBON} ${TRAIN_TIME}`)],
    spoken: [`${LISBON} ${TRAIN_TIME}`, TRELLO],
  },
  "gpt-reply-while-voice-speaks": {
    voice: "gpt",
    asks: [WEATHER, TRAIN],
    weather: [note(LISBON)],
    train: [note(TRAIN_TIME), note("I continue with Trello.")],
    spoken: [LISBON, TRAIN_TIME, TRELLO],
  },
  "gpt-reply-after-unread-note": {
    voice: "gpt",
    asks: [WEATHER, TRAIN],
    weather: [note(LISBON)],
    train: [unreadNote("I still read the board."), note(TRAIN_TIME), note("I continue with Trello.")],
    spoken: [LISBON, TRAIN_TIME, TRELLO],
  },
  "gpt-reply-after-code": {
    voice: "gpt",
    asks: [WEATHER, TRAIN],
    weather: [note(LISBON)],
    train: [note("```\nconst cards = 3;\n```"), note(TRAIN_TIME), note("I continue with Trello.")],
    spoken: [LISBON, TRAIN_TIME, TRELLO],
  },
  "gemini-reply-after-unread-note": {
    voice: "gemini",
    asks: [WEATHER],
    weather: [unreadNote("I still read the board."), note(LISBON)],
    spoken: [`${LISBON} ${TRELLO}`],
  },
  "gpt-pi-own-turn-broken": { voice: "gpt", provider: "pi", task: "", asks: [WEATHER], spoken: [LISBON] },
  "gpt-pi-joined-broken": {
    voice: "gpt",
    provider: "pi",
    asks: [WEATHER],
    weather: [final(LISBON)],
    spoken: [LISBON, TRELLO],
  },
  "gemini-pi-joined-broken": {
    voice: "gemini",
    provider: "pi",
    asks: [WEATHER],
    weather: [final(LISBON)],
    spoken: [`${LISBON} ${TRELLO}`],
  },
  "gemini-joined-turn-continues": {
    voice: "gemini",
    asks: [WEATHER],
    weather: [note(LISBON)],
    openPlan: true,
    spoken: [`${LISBON} ${TRELLO} OK.`],
  },
  "gemini-own-turn-continues-after-join": {
    voice: "gemini",
    task: "",
    asks: [TASK, WEATHER],
    beforeJoin: [final(TRELLO)],
    last: LISBON,
    openPlan: true,
    spoken: [TRELLO, `${LISBON} OK.`],
  },
  "gemini-visual-after-joined": {
    voice: "gemini",
    asks: [WEATHER],
    weather: [visual("Weather chart"), note(LISBON)],
    spoken: [`${LISBON} ${TRELLO}`],
  },
  "gemini-visual-before-joined": {
    voice: "gemini",
    task: "",
    asks: [TASK, WEATHER],
    beforeJoin: [final(TRELLO), visual("Card chart")],
    last: LISBON,
    spoken: [TRELLO, LISBON],
  },
  "gemini-thread-reply": {
    voice: "gemini",
    thread: true,
    asks: [WEATHER],
    weather: [note(LISBON)],
    spoken: [`${LISBON} ${TRELLO}`],
  },
  "gpt-thread-reply": {
    voice: "gpt",
    thread: true,
    asks: [WEATHER],
    weather: [final(LISBON)],
    spoken: [LISBON, TRELLO],
  },
  "gemini-own-turn": {
    voice: "gemini",
    task: "",
    asks: ["OWN-TURN Which seat do I have?"],
    spoken: ["The seat is 12."],
  },
};

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) { process.stdout.write("codex-cli 0.179.0\\n"); process.exit(0); }
const log = (e) => fs.appendFileSync(process.env.OPENBOT_FAKE_CODEX_LOG, JSON.stringify({ pid: process.pid, ...e }) + "\\n");
const control = () => { try { return JSON.parse(fs.readFileSync(process.env.OPENBOT_FAKE_CODEX_CONTROL, "utf8")); } catch { return {}; } };
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
const P = process.pid; let buffer = "", threads = 0, turns = 0, items = 0, relayThread = null, asked = null, steerId = "";
process.stdout.on("error", (e) => { if (e.code === "EPIPE") process.exit(0); throw e; });
const write = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const textOf = (i) => (i || []).filter((p) => p.type === "text").map((p) => p.text).join("\\n");
const item = (threadId, turnId, it) => { write({ method: "item/started", params: { threadId, turnId, item: it } }); write({ method: "item/completed", params: { threadId, turnId, item: it } }); };
const say = (t, u, text, phase) => item(t, u, { type: "agentMessage", id: "msg_" + (P * 1000 + (++items)).toString(16), text, phase });
const sayLine = (t, u, line) => {
  if (line.visual) { const id = "visual-" + P + "-" + (++items); return write({ id, method: "item/tool/call", params: { threadId: t, turnId: u, callId: id, namespace: "openbot", tool: "html_render", arguments: { html: "<p>" + line.text + "</p>", title: line.text } } }); }
  if (line.unread) return item(t, u, { type: "agentMessage", id: u + ":narration:before:" + steerId.slice(0, 6) + ":narration:" + (++items), text: line.text, phase: line.phase });
  if (!line.cut) return say(t, u, line.text, line.phase);
  const id = "msg_" + (P * 1000 + (++items)).toString(16);
  write({ method: "item/started", params: { threadId: t, turnId: u, item: { type: "agentMessage", id, text: "", phase: line.phase } } });
  write({ method: "item/agentMessage/delta", params: { threadId: t, turnId: u, itemId: id, delta: line.text } });
};
const user = (t, u, input) => item(t, u, { type: "userMessage", id: "user-" + P + "-" + (++items), content: input });
const done = (t, u, text) => { say(t, u, text, "final_answer"); write({ method: "turn/completed", params: { threadId: t, turn: { id: u, status: "completed" } } }); };
const held = new Map(), questions = new Map();
const hold = (t, u, final) => { held.set(t + "/" + u, true); const timer = setInterval(() => { if (!held.has(t + "/" + u)) return clearInterval(timer); if (!control().release) return; clearInterval(timer); held.delete(t + "/" + u); if (control().openPlan) write({ method: "turn/plan/updated", params: { threadId: t, turnId: u, plan: [{ step: "Read the board", status: "completed" }, { step: "Close the board", status: "inProgress" }] } }); done(t, u, final); }, 25); };
setInterval(() => { const c = control(); if (!relayThread || !c.ask || c.askId === asked) return; asked = c.askId;
  write({ method: "thread/realtime/transcript/done", params: { threadId: relayThread, role: "user", text: c.ask } });
  write({ method: "thread/realtime/itemAdded", params: { threadId: relayThread, item: { type: "handoff_request", handoff_id: c.askId, input_transcript: c.ask } } }); }, 25).unref();
const answer = (m) => { const p = m.params || {};
  switch (m.method) {
    case "initialize": return write({ id: m.id, result: {} });
    case "account/read": return write({ id: m.id, result: { account: { type: "chatgpt", email: "c@example.com" } } });
    case "account/rateLimits/read": return write({ id: m.id, result: { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null } });
    case "model/list": return write({ id: m.id, result: { data: [{ model: "gpt-5.5", displayName: "GPT-5.5" }] } });
    case "plugin/list": return write({ id: m.id, result: { marketplaces: [] } });
    case "config/read": return write({ id: m.id, result: config });
    case "thread/start": case "thread/resume": { const relay = String(p.baseInstructions || "").startsWith("OpenBot sends each request"); const id = m.method === "thread/resume" ? p.threadId : relay ? "relay-" + P : "thread-" + P + "-" + (++threads); if (relay) relayThread = id; return write({ id: m.id, result: { thread: { id, turns: [] } } }); }
    case "thread/realtime/start": write({ id: m.id, result: {} }); return write({ method: "thread/realtime/sdp", params: { threadId: p.threadId, sdp: "answer" } });
    case "thread/turns/list": case "thread/items/list": return write({ id: m.id, result: { data: [], nextCursor: null } });
    case "thread/read": return write({ id: m.id, result: { thread: { id: p.threadId, turns: [] } } });
    case "turn/start": { const u = "turn-" + P + "-" + (++turns), t = p.threadId, text = textOf(p.input); const last = text.split("\\n").pop();
      write({ id: m.id, result: { turn: { id: u, status: "inProgress", items: [] } } }); write({ method: "turn/started", params: { threadId: t, turn: { id: u } } }); user(t, u, p.input);
      if (last.includes("TASK-HOLD")) { say(t, u, "I open your Trello board.", "commentary"); for (const line of control().beforeJoin || []) sayLine(t, u, line); return hold(t, u, control().last); }
      if (last.includes("TASK-DRAFT")) { say(t, u, "I write the message to Anna.", "commentary"); return hold(t, u, "I sent the message to Anna."); }
      if (last.includes("TASK-ASK")) { const id = "q-" + u; questions.set(id, [t, u]); return write({ id, method: "item/tool/requestUserInput", params: { threadId: t, turnId: u, itemId: "item-" + u, questions: [{ id: "day", header: "Day", question: "Which day?", isOther: true, isSecret: false, options: [{ label: "Monday", description: "" }, { label: "Friday", description: "" }] }] } }); }
      const reply = text.includes("OWN-TURN") ? "The seat is 12." : text.includes("Lisbon") ? "Lisbon tomorrow: sunny, 22 degrees." : text.includes("Marta") ? "I sent a second message, to Marta." : text.includes("Friday") ? "Booked for Friday." : "OK.";
      return void setTimeout(() => done(t, u, reply), 30); }
    case "turn/steer": { const t = p.threadId, u = p.expectedTurnId, k = t + "/" + u, text = textOf(p.input); if (!held.has(k)) return write({ id: m.id, error: { code: -32600, message: "no active turn to steer" } });
      write({ id: m.id, result: { turnId: u } }); steerId = String(p.clientUserMessageId); user(t, u, p.input);
      if (text.includes("Marta")) { held.delete(k); return done(t, u, "I sent the message to Marta, not to Anna."); }
      const asked = text.includes("Lisbon") ? "weather" : "train";
      for (const line of control().replies[asked]) {
        sayLine(t, u, line);
        if (line.retried) write({ method: "error", params: { threadId: t, turnId: u, willRetry: true, error: { message: "stream disconnected" } } });
      }
      return; }
    case "turn/interrupt": held.delete(p.threadId + "/" + p.turnId); write({ id: m.id, result: {} }); return write({ method: "turn/completed", params: { threadId: p.threadId, turn: { id: p.turnId, status: "interrupted" } } });
    default: return write({ id: m.id, result: {} });
  } };
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => { buffer += c; let n; while ((n = buffer.indexOf("\\n")) >= 0) { const line = buffer.slice(0, n); buffer = buffer.slice(n + 1); if (!line) continue; const m = JSON.parse(line);
  log({ method: m.method ?? null, id: m.id ?? null, params: m.params ?? null, result: m.result ?? null });
  if (m.method && m.id !== undefined) answer(m); else if (!m.method && questions.has(m.id)) { const [t, u] = questions.get(m.id); questions.delete(m.id); const a = JSON.stringify(m.result ?? null); done(t, u, "Question closed with " + a); } } });
process.stdin.on("end", () => process.exit(0));
`;
const unused = () => Effect.die(new Error("Not used by this check."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  toolCanUseTab: () => false,
  beginTakeover: unused,
  endTakeover: () => {},
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};

async function runScenario(name: string, scenario: Scenario) {
  const root = await mkdtemp(join(tmpdir(), "openbot-joined-request-"));
  const userData = join(root, "user-data");
  const home = join(root, "home");
  const logPath = join(root, "protocol.jsonl");
  const controlPath = join(root, "control.json");
  const fakeCodex = join(root, "codex");
  process.env.HOME = home;
  process.env.CODEX_HOME = join(home, ".codex");
  process.env.OPENBOT_CODEX_PATH = fakeCodex;
  process.env.OPENBOT_FAKE_CODEX_LOG = logPath;
  process.env.OPENBOT_FAKE_CODEX_CONTROL = controlPath;
  mkdirSync(home, { recursive: true });
  if (scenario.provider === "pi") {
    const fakePi = join(root, "bin", "pi");
    const piDirectory = join(root, "pi-agent");
    process.env.OPENBOT_PI_PATH = fakePi;
    process.env.PI_CODING_AGENT_DIR = piDirectory;
    mkdirSync(piDirectory, { recursive: true });
    writeFileSync(join(piDirectory, "auth.json"), JSON.stringify({ openrouter: { type: "api_key", key: "fake" } }));
    await installFakeAgent(fakePi, "pi-broken-answer", {
      FAKE_DIR: root,
      FAKE_LOG: logPath,
      FAKE_CONTROL: controlPath,
    });
  }

  const { AgentService } = await import("../src/backend/agent-service");
  const { AgentStore } = await import("../src/backend/agent-store");
  const { runCauseEffect } = await import("../src/backend/effect-boundary");
  const { MailboxStore } = await import("../src/backend/mailbox-store");
  const { OpenBotDatabase } = await import("../src/backend/openbot-database");

  const replies = { weather: scenario.weather ?? [], train: scenario.train ?? [] };
  const control = {
    replies,
    last: scenario.last ?? TRELLO,
    beforeJoin: scenario.beforeJoin,
    openPlan: scenario.openPlan,
  };
  const setControl = async (value: ControlChange) => {
    await writeFile(`${controlPath}.next`, JSON.stringify({ ...control, ...value }));
    await rename(`${controlPath}.next`, controlPath);
  };
  const requests = (method: string) => {
    let text = "";
    try {
      text = readFileSync(logPath, "utf8");
    } catch {
      return [];
    }
    return completeLines(text)
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((entry) => isRecord(entry) && entry.method === method)
      .map((entry) => getRecord(entry, "params"));
  };
  const speeches = () =>
    requests("thread/realtime/appendSpeech")
      .map((params) => getString(params, "text") ?? "")
      .filter((speech) => !speech.startsWith("Your request is in the queue"))
      .map((speech) => {
        const label = ["Update: ", "Final answer: "].find((name) => speech.startsWith(name));
        return label ? JSON.parse(speech.slice(label.length)) : speech;
      });

  await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
  await setControl({});
  const database = new OpenBotDatabase(userData);
  const store = new AgentStore(userData, home, database);
  const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
  const agents = new AgentService({
    store,
    mailbox,
    browser,
    preferredProvider: "codex",
    offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex" && provider !== scenario.provider),
    busyMessageMode: () => "steer",
    geminiLiveKey: () => "test-key",
    geminiLiveFetch: async () => new Response(JSON.stringify({ name: "auth_tokens/test" })),
  });
  const results: string[] = [];
  agents.on("geminiLive", (event) => {
    if (event.type === "answer") results.push(event.text);
  });
  try {
    await runCauseEffect(agents.initialize());
    const agent = await runCauseEffect(
      agents.createAgent({
        name: "Voice",
        description: "Joined request",
        avatarSeed: "voice",
        avatarHue: null,
        initialMessage: "Hello.",
        ...(scenario.provider === "pi" ? { provider: "pi", model: "openrouter/fake/broken" } : {}),
      }),
    );
    let taskId: string | undefined;
    const read = async () =>
      taskId ? agents.readTask(agent.id, taskId) : await runCauseEffect(agents.readConversation(agent.id));
    const shows = async ({ text, cut }: Reply) =>
      (await read()).messages.some(
        (message) => message.text === text || (cut && message.text.length > 5 && text.startsWith(message.text)),
      );
    const has = async (text: string) => (await read()).messages.some((message) => message.text === text);
    await waitFor("the welcome turn", async () => !(await read()).activeTurnId && (await has("OK.")));
    const task = scenario.task ?? TASK;
    if (task) {
      if (scenario.thread) taskId = (await runCauseEffect(agents.startTask({ agentId: agent.id, text: task }))).id;
      else await runCauseEffect(agents.sendMessage({ agentId: agent.id, text: task }));
      await waitFor("the task", () => has("I open your Trello board."));
    }
    const thread = taskId ? { taskId } : {};
    const gemini =
      scenario.voice === "gemini"
        ? await runCauseEffect(agents.startGeminiLive({ agentId: agent.id, ...thread }))
        : null;
    if (!gemini) await runCauseEffect(agents.startLiveVoice({ agentId: agent.id, sdp: "offer", ...thread }, null));
    for (const [index, ask] of scenario.asks.entries()) {
      if (gemini)
        await runCauseEffect(
          agents.askGeminiLive({
            sessionId: gemini.sessionId,
            callId: `call-${index}`,
            request: ask,
            heard: [{ role: "user", text: ask }],
          }),
        );
      else await setControl({ ask, askId: `${name}-${index}` });
      await waitFor(`the request ${index}`, () => has(ask));
      const joins = task ? index + 1 : index;
      await waitFor(`the join of request ${index}`, () => requests("turn/steer").length >= joins);
      for (const reply of ask === TASK ? (scenario.beforeJoin ?? []) : [])
        await waitFor(`the text before the join ${reply.text}`, () => shows(reply));
      const replied = ask === WEATHER ? replies.weather : replies.train;
      for (const reply of replied.filter((line) => !line.retried))
        await waitFor(`the reply ${reply.text}`, () => shows(reply));
    }
    await setControl({ release: true });
    const spoken = () => (gemini ? results : speeches());
    await waitFor("the end of the work", async () => !(await read()).activeTurnId);
    await waitFor("the spoken text", () => spoken().length >= scenario.spoken.length, 5_000).catch(() => undefined);
    await sleep(300);
    return spoken();
  } finally {
    await runCauseEffect(agents.stop()).catch(() => undefined);
    database.close();
    await rm(root, { recursive: true, force: true });
  }
}

async function waitFor(label: string, ready: () => boolean | Promise<boolean>, limitMs = 40_000) {
  const end = Date.now() + limitMs;
  while (!(await ready())) {
    if (Date.now() > end) throw new Error(`Timed out: ${label}`);
    await sleep(25);
  }
}

function runInOwnProcess(name: string) {
  return new Promise<{ name: string; passed: boolean; output: string }>((done) => {
    const child = spawn(process.execPath, [import.meta.filename, name], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("close", (code) => done({ name, passed: code === 0, output }));
  });
}

mkdirSync(OUT, { recursive: true });
const only = process.argv[2];
if (only) {
  const scenario = SCENARIOS[only];
  assert.ok(scenario, `Unknown scenario: ${only}`);
  const spoken = await runScenario(only, scenario);
  writeFileSync(join(OUT, `${only}.json`), `${JSON.stringify({ asks: scenario.asks, spoken }, null, 2)}\n`);
  assert.deepEqual(spoken, scenario.spoken);
  process.exit(0);
}
const names = Object.keys(SCENARIOS);
const runs: Awaited<ReturnType<typeof runInOwnProcess>>[] = [];
for (let from = 0; from < names.length; from += 5)
  runs.push(...(await Promise.all(names.slice(from, from + 5).map(runInOwnProcess))));
for (const { name, passed, output } of runs) {
  process.stdout.write(`${passed ? "PASS" : "FAIL"} ${name}\n`);
  if (!passed) process.stdout.write(`${output.slice(-1_500)}\n`);
}
writeFileSync(
  join(OUT, "report.json"),
  `${JSON.stringify(
    runs.map(({ name, passed }) => ({ name, passed })),
    null,
    2,
  )}\n`,
);
process.exit(runs.every(({ passed }) => passed) ? 0 : 1);
