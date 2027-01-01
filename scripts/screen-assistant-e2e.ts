import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { type AgentModelOption, SCREEN_ASSISTANT_QUEUE_LIMIT, type ScreenAssistantView } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isValueArray } from "@openbot/contracts/runtime-values";
import { en, translateFor } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { redactSecrets } from "@openbot/logging";
import { Effect } from "effect";
import { screenInkSnapshot } from "../src/backend/agent/screen-assistant-ink";
import { screenAssistantModel, screenAssistantPrompt } from "../src/backend/agent/screen-assistant-model";
import { redactMcpValues } from "../src/backend/mcp-redaction";
import { RemoteComputerUse } from "../src/main/client-computer-use";
import { CuaDriverActionTap } from "../src/main/cua-driver-action-tap";
import { CuaDriverDaemonClient } from "../src/main/cua-driver-daemon-client";
import { parseAnswerLine } from "../src/main/cua-driver-structured-text";
import { DesktopShortcut } from "../src/main/desktop-shortcut";
import { ScreenAssistant } from "../src/main/screen-assistant";
import { bindButtons, overlappingButtons, screenButtons } from "../src/main/screen-assistant-buttons";
import { ScreenAssistantDesktop } from "../src/main/screen-assistant-desktop";
import { observeInk } from "../src/main/screen-assistant-ink-stream";
import { assistantPlan, assistantPrompt, type InspectRegion } from "../src/main/screen-assistant-plan";
import { writeReport } from "./channel-e2e-support";
import { buttonTree, untilEvent } from "./screen-assistant-e2e-support";

const directory = ".openbot-build/screen-assistant";
mkdirSync(directory, { recursive: true });
const work = mkdtempSync(join(directory, "run-"));
const address = (name: string) =>
  process.platform === "win32" ? `\\\\.\\pipe\\openbot-screen-${process.pid}-${name}` : join(work, name);
const events = new EventEmitter();
const received: { name: string; args: DynamicRecord }[] = [];
const sockets = new Set<Socket>();
const target = {
  pid: 3901,
  window_id: 42,
  app_name: "Sketch",
  z_index: 10,
  bounds: { x: -1504, y: 80, width: 1440, height: 840 },
};
const display = { x: -1600, y: 0, width: 1600, height: 1024 };
const size = { width: 1000, height: 640 };
let switched = false;
let otherAppInFront = false;
let otherDisplayInFront = true;
let besideFront = false;
let tiled: "beside" | "front" | null = null;
const tile = { x: -1600, y: 0, width: 92, height: 1024 };
let popoverInFront = false;
let consentInFront = false;
const ownWindows = new Set<number>();
const refusals: string[] = [];
const STALE = "The element is stale.";
const popover = { x: -1200, y: 20, width: 200, height: 100 };
const consent = { x: -1200, y: 200, width: 200, height: 160 };
const popoverPoint = { x: 312, y: 25 };
let activePid = 0;
let moved = false;
let title = "Draft";
let widthReads = 0;
let version = 0;
let cursorLookups = 0;
let controls: { name: string; offset?: number; disabled?: boolean; role?: string }[] = [];

const elements = () =>
  buttonTree({
    pid: target.pid,
    windowId: target.window_id,
    title,
    bounds: target.bounds,
    revision: version,

    buttons: controls.map(({ name, offset = 0, disabled, role }) => ({
      title: name,
      enabled: !disabled,
      ...(role ? { role } : {}),
      frame: { x: -710 + offset, y: 500, w: 140, h: 88 },
    })),
  }).structuredContent;
let permissionRequest = false;
let systemDialog = false;
let ended = 0;
let started = 0;
let releaseCount = 0;
const daemon = createServer((socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
  socket.on("error", () => socket.destroy());
  socket.setEncoding("utf8");
  let buffer = "";
  socket.on("data", (data: string) => {
    buffer += data;
    while (buffer.includes("\n")) {
      const end = buffer.indexOf("\n");
      const message = parseAnswerLine(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      assert.ok(isDynamicRecord(message));
      let state: DynamicRecord = {};
      if (message.method === "session_end") ended++;
      if (message.method === "call") {
        const { name, args } = message;
        assert.ok(typeof name === "string" && isDynamicRecord(args));
        if (name === "start_session") started++;
        else if (name === "end_session") ended++;
        else if (name === "list_windows") {
          const front = {
            ...target,
            app_name: systemDialog ? "SecurityAgent" : target.app_name,
            ...(otherAppInFront ? { pid: 4900, app_name: "Other app" } : {}),
            title,
            window_id: switched ? 66 : 42,
            bounds: { ...target.bounds, x: moved ? -1440 : target.bounds.x },
          };
          state = {
            windows: [
              { ...front, pid: process.pid, window_id: 100, z_index: 46 },
              { ...front, pid: 4000, window_id: 101, z_index: 40, app_name: "cua-driver" },
              {
                ...front,
                pid: 4500,
                window_id: 102,
                app_name: "Calendar",
                z_index: otherDisplayInFront ? 50 : 1,
                bounds: { ...front.bounds, x: 12 },
              },
              { ...front, pid: 4400, window_id: 60, z_index: 20, is_on_screen: false },
              ...(consentInFront
                ? [
                    {
                      ...front,
                      pid: 4700,
                      window_id: 104,
                      z_index: 60,
                      title: "",
                      app_name: "UserNotificationCenter",
                      bounds: consent,
                    },
                  ]
                : []),
              ...(popoverInFront ? [{ ...front, window_id: 77, z_index: 12, title: "", bounds: popover }] : []),
              front,
              ...(besideFront
                ? [{ ...front, pid: 4600, window_id: 103, z_index: 5, app_name: "Browser", bounds: display }]
                : []),
              ...(tiled
                ? [
                    {
                      ...front,
                      pid: 4600,
                      window_id: 104,
                      z_index: tiled === "front" ? 11 : 5,
                      app_name: "Browser",
                      bounds: tile,
                    },
                  ]
                : []),
            ],
          };
        } else if (name === "get_window_state" && args.tree_format === "elements") {
          assert.equal(args.include_screenshot, false);
          if (message.session_id === "openbot-agent-cursor") cursorLookups++;
          else version++;
          state = elements();
        } else if (name === "get_window_state") {
          widthReads++;
          const shot = { window_id: args.window_id, screenshot_width: 1200 };
          state = received.some((call) => call.name === "click") ? { observation: { state: shot } } : shot;
        } else {
          const refusal = refusals.shift();
          if (refusal) {
            socket.write(`${JSON.stringify({ ok: false, error: refusal })}\n`);
            continue;
          }
          if (permissionRequest) {
            permissionRequest = false;
            socket.write(
              `${JSON.stringify({
                ok: false,
                error: "That window is a system security or consent prompt (SecurityAgent), so nothing was sent.",
              })}\n`,
            );
            continue;
          }
          if (name === "launch_app") state = { pid: target.pid, name: target.app_name };
          received.push({ name, args });
          if (tiled && name === "bring_to_front") tiled = args.window_id === 104 ? "front" : "beside";
          events.emit("action");
        }
      }
      socket.write(`${JSON.stringify({ ok: true, result: { structuredContent: state } })}\n`);
    }
  });
});
const tap = new CuaDriverActionTap();
const reads = new CuaDriverDaemonClient(() => address("daemon"));
const driver = new RemoteComputerUse({
  listAddress: () => tap.address,
  addressFor: (id) => tap.addressFor(id),
  turnStarted: (id, thread) => tap.turnStarted(id, thread),
  turnEnded: (id, thread) => tap.turnEnded(id, thread),
  stopAgent: (id) => tap.stopAgent(id),
  releaseAgent: (id) => {
    tap.releaseAgent(id);
    releaseCount++;
  },
  encodeImage: () => null,
});
let sharing = false;
const openedPages: string[] = [];
const desktop = new ScreenAssistantDesktop({
  nativeButtons: () => true,
  frontmostApp: (pid) => activePid === pid,
  wheelReversed: () => Effect.succeed(false),
  installedApps: () => Effect.succeed(["Notes", "Visual Studio Code", "1Password"]),
  driver,
  windows: () => reads.listWindows(),
  target: { agentId: "ada", serverId: "joined" },
  display,
  agentName: "Ada",
  permitted: () => sharing,
  toDesktop: (rect) => rect,
  openPage: (url) =>
    Effect.sync(() => {
      openedPages.push(url);
    }),
  fromDesktop: (rect) => rect,
  coveringWindows: () => ownWindows,
});
const option = (provider: "codex" | "claude", id: string): AgentModelOption => ({
  provider,
  id,
  name: id,
  description: "",
  defaultReasoningEffort: "high",
  supportedReasoningEfforts: ["low", "high"],
});
const models = [
  option("claude", "claude-haiku-4-5"),
  option("codex", "gpt-5.6-terra"),
  option("codex", "gpt-6.1-terra"),
  option("claude", "claude-haiku-5-5"),
];
const codexAgent = { provider: "codex", model: "gpt-6.1-terra" } as const;
const claudeAgent = { provider: "claude", model: "claude-haiku-5-5" } as const;
const plans: DynamicRecord[] = [];
const unplanned: string[] = [];
const requests: string[] = [];
let view: ScreenAssistantView | undefined;
const states: ScreenAssistantView[] = [];
const rawFrames: Uint8Array[] = [];
let screenshots = 0;
let fixedFrame: number | undefined;
const frameByte = () => ((fixedFrame ?? screenshots) % 255) + 1;
let interrupted = 0;
let modelTeardown = Promise.resolve();
let disposed = false;
let lateFrame = false;
const drawings: ReturnType<typeof observeInk>[] = [];

const cursor = { x: -1280, y: 768 };
let lastRegion: InspectRegion | undefined;
const switches: string[] = [];
const followed: { x: number; y: number }[] = [];
function switchMonitor(direction: "next" | "prev") {
  switches.push(direction);
  display.x = display.x === 0 ? -1600 : 0;
  desktop.setDisplay(display);
  const index = display.x === 0 ? 2 : 1;
  return { label: `Monitor ${index}`, index };
}
const previews: ({ x: number; y: number } | null)[] = [];
const assistant = new ScreenAssistant({
  desktop,
  displayCount: () => 2,
  switchDisplay: switchMonitor,
  switchDisplayToPoint: (point) => {
    followed.push(point);
    return switchMonitor("next");
  },
  surface: {
    display,
    panel: () => ({ x: -950, y: 0, width: 300, height: 110 }),
    cursor: () => cursor,
  },
  translate: translateFor("en"),
  sharing: () => sharing,
  capture: () =>
    Effect.sync(() => {
      screenshots++;
      if (lateFrame) sharing = false;
      const bgra = new Uint8Array(12 * 9 * 4).fill(frameByte());
      rawFrames.push(bgra);
      return { width: 12, height: 9, bgra };
    }),
  encode: (image, region) => {
    lastRegion = region;
    assert.equal(image.bgra[0], frameByte());
    return { size, jpeg: `fixture-${screenshots}` };
  },
  step: (prompt, image, drawing) =>
    Effect.suspend(() => {
      if (drawing) {
        const show = observeInk(drawing);
        drawings.push((prefix, redact) => show(screenInkSnapshot(prefix, redact), redact));
      }
      requests.push(prompt);
      const plan = plans.shift();
      if (!plan) unplanned.push(prompt.split("\n").at(-1) ?? prompt);
      assert.ok(plan, "No decision for this step");
      assert.equal(image, sharing && !plan.withoutPicture ? `fixture-${screenshots}` : undefined);
      events.emit("request");
      if (plan.hold)
        return Effect.never.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              interrupted++;
            }).pipe(Effect.andThen(Effect.promise(() => modelTeardown))),
          ),
        );
      if (plan.silent) return Effect.fail(new Error(sourceText("error.computerUse.noAnswer")));
      const agent = requests.length % 2 ? codexAgent : claudeAgent;
      const model = screenAssistantModel(agent, models);
      assert.ok(model);
      assert.equal(model.defaultReasoningEffort, "low");
      const { withoutPicture: _, raw, gate, broken, ...decision } = plan;
      const answer = { model: model.id, text: typeof raw === "string" ? raw : JSON.stringify(decision) };
      if (gate instanceof Promise)
        return Effect.promise(() => gate).pipe(
          Effect.andThen(broken ? Effect.fail(new Error("The answer stopped.")) : Effect.succeed(answer)),
        );
      return Effect.succeed(answer);
    }),
  preview: (spot) => {
    previews.push(spot);
  },
  publish: (next) => {
    view = next;
    states.push(next);
    events.emit("view");
  },
  dispose: () => {
    disposed = true;
  },
});
function latest() {
  if (!view) throw new Error("Missing assistant state.");
  return view;
}
const until = (event: string, ready: () => boolean) => untilEvent(events, event, ready, 8000);
const idle = () => until("view", () => Boolean(view && !view.busy));
const say = (text: string, voice = false) =>
  assistant.command({ kind: "say", text, ...(voice ? { voice: true as const } : {}) });
async function turn(text: string, ...replies: DynamicRecord[]) {
  plans.push(...replies);
  say(text);
  await idle();
  assert.equal(plans.length, 0, text);
  assert.deepEqual(unplanned, [], text);
  return latest();
}

async function rejectedTurn(text: string, plan: DynamicRecord) {
  plans.push(...Array.from({ length: 12 }, () => plan));
  say(text);
  await idle();
  assert.ok(plans.length > 0 && plans.length < 12, text);
  plans.length = 0;
  assert.deepEqual(unplanned, [], text);
  return latest();
}
const actions = (summary: string, ...list: DynamicRecord[]) => ({ mode: "done", summary, actions: list });
function promptContext() {
  const context = parseAnswerLine(requests.at(-1)?.split("\n").at(-1) ?? "");
  assert.ok(context);
  return context;
}
const lookAgain = { mode: "ask", reply: "The screen changed. What should I do next?" };
const lookedAgain = () =>
  assert.match(
    requests.at(-1) ?? "",
    /front window changed before Glide finished|content of the window changed before that/u,
  );
const send = actions("Send the draft to Alex.", { kind: "click", x: 600, y: 340 });
async function hold(text: string, plan: DynamicRecord) {
  const count = requests.length;
  const gate = Promise.withResolvers<void>();
  plans.push({ ...plan, gate: gate.promise });
  say(text);
  await until("request", () => requests.length === count + 1);
  return gate.resolve;
}
const report: { passed: boolean; checks: string[]; everyday: { command: string; ms: number }[] } = {
  passed: false,
  checks: [],
  everyday: [],
};
const checked = (check: string) => {
  report.checks.push(check);
};
const run = Effect.runPromise;
const reply = (text: string) => ({ mode: "done", reply: text });
const click = (x: number, y: number) => ({ kind: "click", x, y });
const inputsSince = (start: number) => received.slice(start).map(({ name, args }) => args.key ?? args.text ?? name);
const keep = (text: string) => text;
async function checkOverlay() {
  say("Hey there, can you hear me?", true);
  assert.equal(latest().reply?.text, en["agent.screenAsk.live.heard"]);
  say("Uh, cool. Can you actually write that in red?", true);
  assert.equal(latest().reply?.color, "#ff423d");
  assert.equal(latest().reply?.size, 18);
  say("Make the text a little bit bigger.", true);
  assert.equal(latest().reply?.size, 21);
  say("Make it a bit smaller.", true);
  assert.equal(latest().reply?.size, 18);
  say("Okay, nice. Um, get rid of that.", true);
  assert.equal(latest().reply, null);
  assert.equal(requests.length, 0);
  assert.equal(screenshots, 0);
  say("Show your cursor", true);
  assert.deepEqual(latest().marks, [{ kind: "pointer", id: "pointer", x: 500, y: 500 }]);
  say("Hide your cursor");
  assert.deepEqual(latest().marks, []);
  say("Show your pointer");
  assistant.command({ kind: "clear" });
  assert.deepEqual(latest().marks, []);
  say("Show your pointer");
  await run(assistant.stop());
  assert.deepEqual(latest().marks, []);
  assert.equal(requests.length, 0);
  checked("Show, hide, clear and stop the pointer without reading the display or using the mouse");
  const hello = await turn("Can you hear me?", { mode: "done", reply: "Yes." });
  assert.equal(hello.model, "gpt-6.1-terra");
  assert.equal(hello.reply?.text, "Yes.");
  assert.equal(hello.reply?.size, 18);
  const privateAttempt = await turn("Open Sketch", actions("Open Sketch", { kind: "launch", app: "Sketch" }));
  assert.equal(privateAttempt.error, sourceText("error.computerUse.enable"));
  assert.equal(privateAttempt.model, "claude-haiku-5-5");
  assert.equal(screenshots, 0);
  assert.equal(received.length, 0);
  checked("Voice and typed requests work before screen access. App input stays off.");
  const originalDisplay = { ...display };
  for (const [width, height] of [
    [2560, 1080],
    [1080, 2560],
  ] as const) {
    Object.assign(display, { width, height });
    const sketch = await turn("Sketch a square on the overlay.", {
      mode: "done",
      marks: [
        {
          id: "outline",
          kind: "path",
          x: 400,
          y: 500,
          x2: 400,
          y2: 500,
          points: [
            [600, 500],
            [600, 700],
            [400, 700],
          ],
        },
      ],
    });
    const path = sketch.marks[0];
    const corner = path?.points?.[1];
    assert.ok(path && corner?.[0] && corner[1]);
    const sideX = (corner[0] - path.x) * width;
    const sideY = (corner[1] - path.y) * height;
    assert.ok(Math.abs(sideX / sideY - 1) < 0.02);
    await turn("Describe my sketch.", { mode: "done", clear: true });
    const sent = promptContext();
    assert.deepEqual(sent.canvas, width > height ? { width: 2400, height: 1000 } : { width: 1000, height: 2400 });
    assert.equal(sent.window, undefined);
    assert.equal(sent.screen, false);
    assert.equal(screenshots, 0);
  }
  Object.assign(display, originalDisplay);
  checked(
    "A freehand sketch keeps its proportions on wide and tall displays. Only virtual canvas dimensions go to the model.",
  );
  const rows = await turn("Draw a diagram on the overlay.", {
    mode: "done",
    marks: [
      ["a", "box", 80, 200, 320, 280, "Draft"],
      ["b", "arrow", 320, 240, 560, 240],
      ["c", "check", 560, 220, 800, 260, { text: "Review", checked: true }],
      ["d", "path", 320, 300, 480, 340, { points: [[400, 310]], stroke: 3 }],
    ],
  });
  assert.equal(rows.error, null);
  assert.deepEqual(
    rows.marks.map(({ kind, x }) => [kind, x]),
    [
      ["box", 50],
      ["arrow", 200],
      ["check", 350],
      ["path", 200],
    ],
  );
  assert.equal(rows.marks[0]?.text, "Draft");
  assert.equal(rows.marks[2]?.checked, true);
  assert.deepEqual(rows.marks[3]?.points, [[250, 310]]);
  const revision = await turn("Change Draft to Ready and remove the arrow.", {
    mode: "done",
    marks: [["a", "box", 80, 200, 320, 280, "Ready"]],
    remove: ["b"],
  });
  assert.deepEqual(
    revision.marks.map((item) => item.id),
    ["a", "c", "d"],
  );
  assert.equal(revision.marks[0]?.text, "Ready");
  for (const invalid of [
    ["a", "box", 0, 0, 1601, 200],
    ["x", "line", 125, 125, 450],
    ["x", "label", 100, 100, 400, 200, { text: "Hi", actions: [] }],
    ["x", "path", 100, 100, 400, 200, { points: [[-5, 800]] }],
  ]) {
    const invalidMark = await rejectedTurn("Update the diagram.", { mode: "done", marks: [invalid] });
    assert.ok(invalidMark.error);
    assert.deepEqual(invalidMark.marks, revision.marks);
  }
  say("Clear drawings.");
  assert.equal(screenshots, 0);
  checked("Short drawing rows keep labels, paths and existing marks. A bad row leaves the drawing unchanged.");
  await checkInkPreview();
  const token = "abcdef123456";
  await turn(`Explain Bearer ${token} and continue.`, reply("Masked."));
  assert.equal(promptContext().request, "Explain [redacted] and continue.");
  assert.ok(requests.every((prompt) => !prompt.includes(token)));
  checked("The model receives a masked request. A secret cannot appear in the overlay preview.");
}

async function checkInkPreview() {
  const sketchRequest = "On the overlay draw two boxes.";
  const box = ["initial", "box", 80, 200, 320, 280, "Draft"];
  const secondBox = ["side", "box", 420, 200, 620, 280, "Review"];
  const drawing = { mode: "done", marks: [box, secondBox] };
  const partial = `{"mode":"done","marks":[${JSON.stringify(box)},["side"`;
  const finish = await hold(sketchRequest, drawing);
  const draw = drawings.at(-1);
  assert.ok(draw);
  draw(partial, keep);
  assert.equal(latest().busy, true);
  assert.deepEqual(
    latest().marks.map((mark) => mark.text),
    ["Draft"],
  );
  draw(JSON.stringify(drawing), keep);
  assert.deepEqual(
    latest().marks.map((mark) => mark.text),
    ["Draft", "Review"],
  );
  const completed = latest().marks;
  finish();
  await idle();
  assert.deepEqual(latest().marks, completed);
  draw(partial, keep);
  assert.deepEqual(latest().marks, completed);
  const alternate = partial.replace("Draft", "Changed");
  const invalid = await hold(sketchRequest, { raw: "invalid" });
  drawings.at(-1)?.(alternate, keep);
  assert.equal(latest().marks[0]?.text, "Changed");
  plans.push({ raw: "invalid" });
  invalid();
  await idle();
  assert.ok(latest().error);
  assert.deepEqual(latest().marks, completed);
  const stopped = await hold(sketchRequest, drawing);
  assert.ok(!requests.at(-1)?.includes("Changed"));
  const late = drawings.at(-1);
  late?.(alternate, keep);
  assert.equal(latest().marks[0]?.text, "Changed");
  await run(assistant.stop());
  stopped();
  late?.(alternate, keep);
  assert.deepEqual(latest().marks, completed);
  const clearDrawing = await hold(sketchRequest, drawing);
  const clearDraw = drawings.at(-1);
  clearDraw?.(partial.replace("Draft", "Dr\\u0061ft"), (text) => text.replace("Draft", "masked"));
  assert.deepEqual(latest().marks, completed);
  clearDraw?.(alternate, keep);
  assert.equal(latest().marks[0]?.text, "Changed");
  assistant.command({ kind: "clear" });
  clearDraw?.(partial, keep);
  clearDrawing();
  await idle();
  assert.deepEqual(latest().marks, []);
  assert.equal(received.length, 0);
  assert.equal(screenshots, 0);
  checked(
    "Only complete validated marks appear early. Failure or Stop restores the old drawing. Clear blocks later marks.",
  );
}

async function checkReplies() {
  const lateStart = received.length;
  const subject = { kind: "near", x: 740, y: 320, x2: 820, y2: 352, side: "below" };
  const explained = await turn("What is the error in the chart?", {
    mode: "done",
    reply: "Missing label.",
    replyPosition: subject,
  });
  assert.deepEqual(explained.reply?.position, { kind: "near", x: 740, y: 500, x2: 820, y2: 550, side: "below" });
  const guide = await turn("Show which part of this diagram to change.", {
    mode: "done",
    reply: "Change this label.",
    marks: [{ id: "focus", kind: "arrow", x: 455, y: 250, x2: 540, y2: 350 }],
  });
  assert.deepEqual(guide.reply?.position, { kind: "mark", id: "focus" });
  const attached = await turn("Explain that arrow.", {
    mode: "done",
    reply: "Follow this arrow.",
    replyPosition: { kind: "mark", id: "focus", side: "left" },
  });
  assert.deepEqual(attached.reply?.position, { kind: "mark", id: "focus", side: "left" });
  const withoutTarget = await turn("Continue without the arrow.", { mode: "done", remove: ["focus"] });
  assert.equal(withoutTarget.reply?.position, undefined);
  assert.equal(withoutTarget.reply?.text, "Follow this arrow.");
  await turn("What is the time?", reply("Noon."));
  const replyOnly = { mode: "done", reply: "Late", replyPosition: subject };
  const draft = await hold("Explain the chart.", replyOnly);
  const showReply = drawings.at(-1);
  assert.ok(showReply);
  showReply('{"mode":"done","reply":"private-value"}', (text) =>
    redactMcpValues(text, ["private-value"], redactSecrets),
  );
  assert.equal(latest().reply?.text, "Noon.");
  showReply(JSON.stringify(replyOnly).slice(0, -1), keep);
  assert.equal(latest().reply?.text, "Noon.");
  showReply(JSON.stringify(replyOnly), keep);
  const early = latest();
  assert.ok(early.busy);
  assert.equal(early.reply?.text, "Late");
  assert.deepEqual(early.reply?.position, explained.reply?.position);
  draft();
  await idle();
  assert.deepEqual(latest().reply, early.reply);
  const cancelled = await hold("Explain the next chart.", { mode: "done", reply: "Cancelled." });
  const lateReply = drawings.at(-1);
  lateReply?.('{"mode":"done","reply":"Cancelled."}', keep);
  assert.equal(latest().reply?.text, "Cancelled.");
  await run(assistant.stop());
  cancelled();
  lateReply?.(JSON.stringify({ mode: "done", reply: "Stale." }), keep);
  assert.deepEqual(latest().reply, early.reply);
  checked("A complete reply appears before the turn ends. Stop restores the earlier answer and rejects late events.");
  const hiddenAnswer = await hold("Explain the chart.", replyOnly);
  const hidePreview = drawings.at(-1);
  hidePreview?.('{"mode":"done","reply":"Hidden."}', keep);
  assert.equal(latest().reply?.text, "Hidden.");
  say("Hide the reply.");
  assert.equal(latest().reply, null);
  hidePreview?.(JSON.stringify(replyOnly), keep);
  assert.equal(latest().reply, null);
  hiddenAnswer();
  await idle();
  assert.equal(latest().reply, null);
  assert.equal(received.length, lateStart);
  checked("A hidden answer cannot return when the provider completes the current task.");
}

async function checkDriver() {
  sharing = true;
  const launch = await turn(
    "Open Sketch and bring it forward.",
    { ...actions("Open Sketch", { kind: "launch", app: "Sketch Studio" }), mode: "continue", nextMs: 0 },
    actions("Focus Sketch", { kind: "focus", app: "Sketch" }),
  );
  assert.equal(launch.error, null);
  assert.deepEqual(
    received.map((v) => v.name),
    ["launch_app", "bring_to_front", "bring_to_front"],
  );
  assert.equal(screenshots, 2);
  assert.match(requests.at(-1) ?? "", /Input sent: Open Sketch/u);
  checked("Application launch and focus with a new image after a step");
  const beforeOpen = received.length;
  const page = await turn(
    "Open the sketch board.",
    {
      ...actions("Open the sketch board.", { kind: "open", url: "https://sketch.example/board" }),
      mode: "continue",
      nextMs: 0,
    },
    { mode: "done", reply: null },
  );
  assert.equal(page.error, null);
  assert.equal(received.length, beforeOpen);
  assert.deepEqual(openedPages, ["https://sketch.example/board"]);
  assert.match(requests.at(-1) ?? "", /Sent https:\/\/sketch\.example\/board to the configured browser/u);
  assert.match(requests.at(-1) ?? "", /Say it is open only if the latest picture shows its content/u);
  for (const url of [
    "http://sketch.example",
    "https://user:secret@sketch.example",
    "javascript:alert(1)",
    "file:///etc",
  ])
    assert.equal(assistantPlan(JSON.stringify(actions("Open", { kind: "open", url })), size), null, url);
  checked("HTTPS links use the configured browser. Unsafe addresses are rejected.");
  const count = received.length;
  const draft = await turn(
    "Open Drafts and enter sample text.",
    actions(
      "Compose the draft",
      { kind: "click", x: 124, y: 222 },
      { kind: "type", text: "A small sketch" },
      { kind: "key", name: "u", modifiers: ["cmd"] },
      { kind: "menu", path: ["Format", "Underline"] },
      { kind: "wait", ms: 40 },
      { kind: "scroll", x: 200, y: 280, direction: "down", amount: 3 },
      { kind: "drag", x: 200, y: 280, x2: 500, y2: 400, ms: 280, modifier: "shift" },
      { kind: "frame", x: 0, y: 0, x2: 1000, y2: 640 },
    ),
  );
  assert.equal(draft.error, null);
  const batch = received.slice(count);
  assert.deepEqual(
    batch.map((a) => a.name),
    ["click", "type_text", "press_key", "invoke_menu", "scroll", "drag", "set_window_frame"],
  );
  for (const item of batch) {
    assert.equal(item.args.window_id, 42);
    assert.equal(item.args.pid, 3901);
  }
  assert.equal(batch[0]?.args.x, 85);
  assert.equal(batch[0]?.args.y, 229);
  assert.equal(batch[1]?.args.text, "A small sketch");
  assert.equal(batch[1]?.args.literal, true);
  assert.deepEqual(batch[2]?.args.modifiers, ["cmd"]);
  assert.deepEqual(batch[3]?.args.path, ["Format", "Underline"]);
  assert.equal(batch[4]?.args.amount, 3);
  assert.equal(batch[5]?.args.to_y, 467);
  if (process.platform === "darwin") {
    for (const index of [0, 4, 5]) assert.equal(batch[index]?.args.delivery_mode, "background");
  }
  assert.deepEqual(batch[5]?.args.modifier, ["shift"]);
  assert.equal(batch[6]?.args.x, display.x);
  assert.equal(batch[6]?.args.height, display.height);
  const session = tap.sessions().find((item) => item.pointer?.tool === "drag");
  assert.ok(session?.pointer);
  assert.deepEqual(driver.label(session.agentId), { name: "Ada", color: null });
  assert.equal(session.pointer.x, batch[5]?.args.to_x);
  assert.equal(session.pointer.y, batch[5]?.args.to_y);
  assert.deepEqual(session.pointer.dragFrom, { x: batch[5]?.args.from_x, y: batch[5]?.args.from_y, durationMs: 280 });
  checked("Coordinates on a second display, keyboard, text, menu, scroll, drag, wait and window size");
  const before = received.length;
  const calls = requests.length;
  const frames = screenshots;
  say("Right, up, then left!", true);
  say("Down.", true);
  await idle();
  assert.equal(latest().error, null);
  assert.deepEqual(
    received.slice(before).map((a) => a.args.key),
    ["right", "up", "left", "down"],
  );
  assert.equal(requests.length, calls);
  assert.equal(screenshots, frames);
  checked("Rapid voice directions do not require a model call or picture");
  const afterKeys = received.length;
  for (const cue of ["Press Tab 25 times.", "Press Tab then Delete.", "Press Tab if the field is empty.", "Home."]) {
    await turn(cue, { mode: "done", reply: "No input." });
    assert.equal(received.length, afterKeys);
  }
  if (process.platform === "darwin") {
    activePid = target.pid;
    await turn("Press Page Down.");
    assert.equal(received.at(-1)?.args.delivery_mode, "background");
    otherDisplayInFront = false;
    controls = [{ name: "Preview" }];
    events.once("action", () => {
      activePid = 0;
    });
    await turn("Press Tab, then Shift+Tab.");
    assert.deepEqual(
      received.slice(-2).map(({ args }) => args.delivery_mode),
      ["foreground", "background"],
    );
    activePid = target.pid;
    controls = [{ name: "Caption", role: "AXTextField" }];
    await turn("Press Tab twice.");
    assert.deepEqual(
      received.slice(-2).map(({ args }) => args.delivery_mode),
      ["background", "background"],
    );
    controls = [];
    await turn("Undo.");
    assert.equal(received.at(-1)?.args.delivery_mode, "background");
    activePid = 0;
    otherDisplayInFront = true;
    checked(
      "A navigation key can use the active Mac window. Recheck focus on every key. Keep other displays and shortcuts in the background.",
    );
  }
}

async function checkEverydayCommands() {
  const app = target.app_name;
  const command = process.platform === "darwin" ? "cmd" : "ctrl";
  const sentBy = async (text: string) => {
    const at = received.length;
    const asked = requests.length;
    const started = performance.now();
    assert.equal((await turn(text)).error, null, text);
    report.everyday.push({ command: text, ms: Math.round(performance.now() - started) });
    assert.equal(requests.length, asked, text);
    return received.slice(at).map(({ name, args }) => {
      if (name === "press_key") return [...(isValueArray(args.modifiers) ? args.modifiers : []), args.key].join("+");
      if (name === "scroll") return `${args.direction} ${args.amount}`;
      if (name === "click") return `click ${String(args.element_token).split(":")[1]}`;
      return name === "launch_app" ? `launch ${args.name}` : name;
    });
  };
  const forwarded = async (text: string) => {
    const at = received.length;
    await turn(text, { mode: "ask", reply: "What exactly?" });
    assert.equal(received.length, at, text);
    const asked = requests.length;
    say("Uh uh. Never mind.", true);
    await idle();
    assert.equal(latest().reply, null);
    assert.equal(requests.length, asked, text);
  };
  const redo = process.platform === "win32" ? "ctrl+y" : process.platform === "darwin" ? "cmd+shift+z" : "ctrl+shift+z";
  controls = [];
  target.app_name = "Google Chrome";
  for (const [text, ...expected] of [
    ["Okay, could you scroll down a bit please?", "down 1"],
    ["Scroll.", "down 3"],
    ["Again.", "down 3"],
    ["A bit more.", "down 3"],
    ["Scroll down a lot.", "down 9"],
    ["Undo that.", `${command}+z`],
    ["Undo twice.", `${command}+z`, `${command}+z`],
    ["Redo.", redo],
    ["Select all.", `${command}+a`],
    ["Copy.", `${command}+c`],
    ["Go to the next tab three times.", "ctrl+tab", "ctrl+tab", "ctrl+tab"],
    ["Zoom in.", `${command}+=`],
    ["Refresh the page.", `${command}+r`],
    ["Open a new tab.", `${command}+t`],
    ["Scroll to the bottom.", "end"],
    ["Go to the top of the page.", "home"],
    ["Press Escape.", "escape"],
  ] as const)
    assert.deepEqual(await sentBy(text), expected, text);
  checked("Everyday commands with natural words, counts and a repeat run without a model decision.");

  controls = [{ name: "Back" }, { name: "Forward", offset: 200 }];
  assert.deepEqual(await sentBy("Go back."), ["click 1"]);
  assert.deepEqual(await sentBy("Go forward."), ["click 2"]);
  controls = [{ name: "Back", disabled: true }];
  await forwarded("Go back.");
  controls = [{ name: "Back" }, { name: "Back", offset: 200 }];
  await forwarded("Go back.");
  controls = [];
  const [back, forward] = process.platform === "darwin" ? ["cmd+[", "cmd+]"] : ["alt+left", "alt+right"];
  assert.deepEqual(await sentBy("Go back."), [back]);
  assert.deepEqual(await sentBy("Go forward."), [forward]);
  assert.deepEqual(await sentBy("Reset zoom."), [`${command}+0`]);
  controls = [{ name: "Undo" }, { name: "Redo", offset: 200 }];
  assert.deepEqual(await sentBy("Undo that."), ["click 1"]);
  assert.deepEqual(await sentBy("Redo."), ["click 2"]);
  controls = [];
  fixedFrame = 70;
  const editAt = received.length;
  const undone = await turn("Undo that.", { mode: "done", reply: "Nothing to undo." });
  assert.equal(undone.error, null);
  assert.equal(received.length, editAt + 1);
  assert.match(requests.at(-1) ?? "", /done: 0 of 1\. The keyboard shortcut for undo was sent next/u);
  fixedFrame = undefined;
  checked("Undo in a web app uses its button. A shortcut that changes nothing goes to the model for review.");
  target.app_name = app;
  for (const text of [
    "Refresh the page.",
    "Open a new tab.",
    "Scroll to the bottom.",
    "Go back.",
    "Close the tab.",
    "Select all and then copy.",
    "Scroll down until you see the price.",
    "Undo ninety times.",
  ])
    await forwarded(text);
  checked(
    "A browser command outside a browser, an unclear Back button, an incomplete sequence and a risky command go to the model.",
  );

  besideFront = true;
  assert.deepEqual(await sentBy("Switch to the browser."), ["bring_to_front"]);
  assert.equal(received.at(-1)?.args.pid, 4600);
  besideFront = false;
  assert.deepEqual(await sentBy("Open my Notes app."), ["launch Notes", "bring_to_front"]);
  assert.deepEqual(await sentBy("Open VS Code."), ["launch Visual Studio Code", "bring_to_front"]);
  for (const text of ["Switch to Notes.", "Open 1Password.", "Open OpenBot.", "Open Excalidraw.", "Again."])
    await forwarded(text);
  controls = [{ name: "Notes" }];
  await forwarded("Open Notes.");
  controls = [];
  checked("An installed or open app opens without a model decision. Password apps, unknown names and buttons do not.");
  target.app_name = "Google Chrome";
  controls = [{ name: "Back" }];
  const lookedUp = cursorLookups;
  const firstPreview = previews.length;
  assert.deepEqual(await sentBy("Go back."), ["click 1"]);
  assert.equal(received.at(-1)?.args.ui_tree_revision, version);
  assert.equal(cursorLookups, lookedUp);
  assert.deepEqual(previews.slice(firstPreview), [{ x: 600, y: 531.25 }, null]);
  refusals.push(STALE);
  const staleAt = received.length;
  assert.deepEqual(await sentBy("Go back."), ["click 1"]);
  assert.equal(refusals.length, 0);
  assert.equal(received.length, staleAt + 1);
  permissionRequest = true;
  assert.equal((await turn("Go back.")).error, sourceText("error.computerUse.permissionRequest"));
  assert.equal(permissionRequest, false);
  assert.equal(received.length, staleAt + 1);
  target.app_name = app;
  controls = [];
  refusals.push(STALE);
  const refusedAt = received.length;
  assert.equal((await turn("Undo.", { mode: "done", reply: "Nothing to undo." })).error, null);
  assert.match(requests.at(-1) ?? "", /computer did not accept the last step/u);
  assert.equal(received.length, refusedAt);
  checked("A stale button is read again and pressed one time. A refused command continues with the model.");
}

async function checkRefusals() {
  const button = actions("Press the button", { kind: "click", x: 400, y: 220 });
  const step = { ...button, mode: "continue", nextMs: 0 };
  const done = { mode: "done", reply: "Ready." };
  const covered = "the click was sent, and <hwnd 0x2f1a>, which the window did not open, is in front now";
  const behind = "foreground_unavailable: the window is not foreground, so no input was sent";
  const before = received.length;
  const afterRefusal = async (reason: string, plan: DynamicRecord) => {
    refusals.push(reason);
    const result = await turn("Finish this form.", plan, done);
    assert.equal(result.error, null, reason);
    assert.equal(result.reply?.text, "Ready.");
    assert.equal(refusals.length, 0);
    assert.equal(received.length, before);
    return requests.at(-1) ?? "";
  };
  const sent = await afterRefusal(covered, button);
  assert.match(sent, /Glide sent the click of the last step/u);
  assert.doesNotMatch(sent, /nothing reached the app|hwnd/u);
  const older = await afterRefusal("the window was not foreground after the click", button);
  assert.match(older, /Glide sent the click of the last step/u);
  checked("A Windows click that was sent before another window came to the front is not reported as unsent");
  const elevated = await afterRefusal(
    "background_uipi_blocked: the system blocks input to a window of a higher integrity level",
    button,
  );
  assert.match(elevated, /nothing reached the app.*administrator rights/u);
  assert.doesNotMatch(elevated, /uipi|integrity level/u);
  const typed = await afterRefusal(behind, actions("Write the name", { kind: "type", text: "Ada" }));
  assert.match(typed, /nothing reached the app.*The window was not in front/u);
  const unknown = await afterRefusal("The pipe has ended. Private document name", button);
  assert.match(unknown, /may have reached the app/u);
  assert.doesNotMatch(unknown, /Private document name/u);
  const second = async (plan: DynamicRecord | null, reason: string, request: string) => {
    const at = received.length;
    events.once("action", () => refusals.push(reason));
    const result = await turn(request, ...(plan ? [plan, done] : [done]));
    assert.equal(result.error, null);
    assert.equal(received.length, at + 1);
    assert.equal(refusals.length, 0);
    return requests.at(-1) ?? "";
  };
  const undo = await second(null, behind, "Undo twice.");
  assert.match(undo, /after earlier inputs may have reached the app/u);
  assert.doesNotMatch(undo, /nothing reached the app/u);
  const form = actions("Write the name", { kind: "type", text: "Ada" }, { kind: "click", x: 400, y: 220 });
  assert.match(
    await second(form, covered, "Finish this form."),
    /Glide sent the click of the last step.*do not re-type text/u,
  );
  const opened = await second(actions("Open Sketch", { kind: "launch", app: "Sketch" }), behind, "Show me the sketch.");
  assert.doesNotMatch(opened, /nothing reached the app/u);
  checked("The model gets the reason of a refused step in fixed words, and never the text of the driver");
  const recovering = async (refused: number) => {
    plans.push(...Array.from({ length: refused }, () => [step, step]).flat(), done);
    const refuseNext = () => {
      if (--remaining > 0) refusals.push(behind);
    };
    let remaining = refused;
    refusals.push(behind);
    events.on("action", refuseNext);
    say("Finish this form.");
    await idle();
    events.off("action", refuseNext);
    refusals.length = 0;
    plans.length = 0;
    return latest().error;
  };
  assert.equal(await recovering(4), null);
  assert.ok(await recovering(8));
  const stuckAt = requests.length;
  refusals.push(behind, behind, behind);
  const stuck = await rejectedTurn("Finish this form.", step);
  assert.ok(stuck.error);
  assert.equal(requests.length, stuckAt + 3);
  assert.equal(refusals.length, 0);
  checked("A good step gives Glide new tries after a refused step, with a limit for each request");
}

async function checkShortcutRepeats() {
  const platform = process.platform;
  const press = { ctrl: true, alt: false, shift: false, meta: false, code: "Space" };
  const shortcutOn = (value: NodeJS.Platform, watchKeyDown: (code: string) => (() => boolean) | null) => {
    Object.defineProperty(process, "platform", { value });
    let fire = () => {};
    let activations = 0;
    const shortcut = new DesktopShortcut(
      {
        shortcuts: {
          isRegistered: () => false,
          register: (_accelerator, callback) => {
            fire = callback;
            return true;
          },
          unregister: () => {},
        },
        shortcutInUse: () => false,
        watchKeyDown,
      },
      () => {
        activations += 1;
      },
    );
    assert.equal(shortcut.configure(press), "on");
    return { shortcut, fire: () => fire(), count: () => activations };
  };
  try {
    let down = true;
    const windows = shortcutOn("win32", (code) => (code === "Space" ? () => down : null));
    windows.fire();
    await delay(400);
    for (let repeat = 0; repeat < 5; repeat += 1) {
      windows.fire();
      await delay(33);
    }
    assert.equal(windows.count(), 1, "A held shortcut must count one time on Windows.");
    down = false;
    windows.fire();
    await delay(60);
    windows.fire();
    assert.equal(windows.count(), 1, "Late repeats after the release must not count.");
    await delay(250);
    windows.fire();
    assert.equal(windows.count(), 2, "A second press must count.");
    await delay(400);
    windows.fire();
    assert.equal(windows.count(), 2, "A repeat must not count when Windows cannot read the key.");
    await delay(400);
    windows.fire();
    assert.equal(windows.count(), 3, "A later press must count.");
    windows.shortcut.destroy();

    const linux = shortcutOn("linux", () => null);
    linux.fire();
    await delay(500);
    for (let repeat = 0; repeat < 10; repeat += 1) {
      linux.fire();
      await delay(33);
    }
    assert.equal(linux.count(), 1, "A held shortcut must count one time on Linux.");
    await delay(250);
    linux.fire();
    assert.equal(linux.count(), 2, "A second press must count on Linux.");
    linux.shortcut.destroy();
  } finally {
    Object.defineProperty(process, "platform", { value: platform });
  }
  checked("a held shortcut opens Glide one time on Windows and Linux");
}

async function checkWaits() {
  const frameBefore = fixedFrame;
  const slow = {
    ...actions("Open the results", { kind: "click", x: 400, y: 220 }),
    mode: "continue",
    nextMs: 2000,
  };
  const waitAfterInput = async (changeAfterMs: number | null, step: DynamicRecord = slow, banner = false) => {
    fixedFrame = 30;
    let sentAt = 0;
    let askedAt = 0;
    if (banner)
      events.once("request", () => {
        fixedFrame = 32;
      });
    events.once("action", () => {
      if (changeAfterMs === 0) fixedFrame = 31;
      else if (changeAfterMs !== null)
        setTimeout(() => {
          fixedFrame = 31;
        }, changeAfterMs);
      sentAt = performance.now();
      events.once("request", () => {
        askedAt = performance.now();
      });
    });
    const result = await turn("Open the results and read them.", step, { mode: "done", reply: "Two results." });
    assert.equal(result.error, null);
    return askedAt - sentAt;
  };
  const early = await waitAfterInput(0);
  assert.ok(early >= 350 && early < 1500, `${early} ms`);
  const full = await waitAfterInput(null);
  assert.ok(full >= 2000, `${full} ms`);
  assert.match(requests.at(-1) ?? "", /looks exactly the same as before that input/u);
  const late = await waitAfterInput(1000, slow, true);
  assert.ok(late >= 1350, `${late} ms`);
  assert.doesNotMatch(requests.at(-1) ?? "", /looks exactly the same/u);
  await waitAfterInput(900, { ...slow, nextMs: 700 });
  assert.doesNotMatch(requests.at(-1) ?? "", /looks exactly the same/u);
  fixedFrame = frameBefore;
  checked("Glide looks again when the screen is ready, and waits the full time when nothing changes");
}

async function checkDisplays() {
  const at = received.length;
  const before = screenshots;
  assert.match((await turn("Only this app.")).reply?.text ?? "", /Sketch/u);
  await turn("Describe my document.", reply("A draft."));
  assert.deepEqual(lastRegion, { x: 60, y: 78.125, x2: 960, y2: 898.4375 });
  assert.match(requests.at(-1) ?? "", /"lockedApp":"Sketch"/u);
  const locked = translateFor("en")("agent.screenAsk.live.lockedAppOther", { app: "Sketch" });
  otherAppInFront = true;
  for (const text of ["Read this message.", "Scroll down.", "Next screen."])
    assert.equal((await turn(text)).reply?.text, locked);
  otherAppInFront = false;
  assert.equal(screenshots, before + 1);
  const blocked = await turn("Find my schedule.", actions("Focus Calendar.", { kind: "focus", app: "Calendar" }));
  assert.equal(blocked.reply?.text, locked);
  assert.equal(received.length, at);
  assert.deepEqual(switches, []);
  assert.equal((await turn("Unlock.")).reply?.text, en["agent.screenAsk.live.unlockedApp"]);
  assert.match((await turn("Next screen.")).reply?.text ?? "", /Monitor 2/u);
  assert.match((await turn("Previous display.")).reply?.text ?? "", /Monitor 1/u);
  await turn(
    "Find my schedule.",
    { ...actions("Focus Calendar.", { kind: "focus", app: "Calendar" }), mode: "continue" },
    reply("Tomorrow."),
  );
  assert.deepEqual(inputsSince(at), ["bring_to_front"]);
  assert.equal(received.at(-1)?.args.window_id, 102);
  assert.deepEqual(followed, [{ x: 732, y: 500 }]);
  assert.match(requests.at(-1) ?? "", /"front":"Calendar"/u);
  assert.equal(lastRegion, undefined);
  await turn(
    "Check the draft on my other screen.",
    { mode: "continue", actions: [{ kind: "display", direction: "prev" }] },
    reply("Draft."),
  );
  assert.deepEqual(switches, ["next", "prev", "next", "prev"]);
  assert.match(requests.at(-1) ?? "", /"front":"Sketch"/u);
  checked(
    "Private mode limits capture and input to one app. Unlock permits display changes and automatic focus changes.",
  );
}

async function checkTiledWindow() {
  const inTile = () => received.at(-1)?.args.window_id === 104;
  const frameBefore = fixedFrame;
  fixedFrame = 90;
  tiled = "beside";
  let start = received.length;
  let asked = requests.length;
  const clicked = await turn("Click the board.", actions("Click the board", { kind: "click", x: 20, y: 600 }));
  assert.equal(clicked.error, null);
  assert.deepEqual(
    received.slice(start).map((call) => [call.name, call.args.window_id]),
    [
      ["bring_to_front", 104],
      ["click", 104],
    ],
  );
  assert.equal(requests.length, asked + 1);

  tiled = "beside";
  start = received.length;
  asked = requests.length;
  const change = () => {
    if (received.at(-1)?.name === "drag" && fixedFrame === 90) fixedFrame = 91;
  };
  events.on("action", change);
  const drawn = await turn("Draw a line on the board.", {
    mode: "done",
    summary: "Draw a line.",
    edits: { tools: { line: "p" }, items: [{ kind: "line", x: 12, y: 300, x2: 42, y2: 340 }] },
  });
  events.off("action", change);
  assert.equal(drawn.error, null);
  assert.equal(received[start]?.name, "bring_to_front");
  assert.equal(received.slice(start).filter(({ name }) => name === "drag").length, 1);
  assert.ok(received.slice(start).every((call) => call.args.window_id === 104));
  assert.equal(requests.length, asked + 1);
  checked("A step in a fully visible window beside the front window uses the first plan. Glide does not ask again.");

  for (const [first, reason] of [
    [{ kind: "click", x: 20, y: 600 }, "changed"],
    [{ kind: "key", name: "a" }, "key"],
  ] as const) {
    tiled = "beside";
    start = received.length;
    asked = requests.length;
    if (reason === "changed")
      events.once("action", () => {
        fixedFrame = (fixedFrame ?? 0) + 1;
      });
    const list = reason === "key" ? [first, { kind: "click", x: 20, y: 600 }] : [first];
    const again = await turn("Select the pen on the board.", actions("Select the pen", ...list), {
      mode: "done",
      reply: "The board is in front.",
    });
    assert.equal(again.error, null);
    assert.deepEqual(
      received.slice(start).map(({ name }) => name),
      ["bring_to_front"],
    );
    assert.ok(inTile());
    assert.equal(requests.length, asked + 2);
    assert.match(requests.at(-1) ?? "", /Browser, which was not in front/u);
  }
  checked(
    "If that window looks different in front, or the first input is a key, Glide sends no input and plans again.",
  );
  tiled = null;
  fixedFrame = frameBefore;
}

async function checkWindowSafety() {
  let before = received.length;
  const front = await run(desktop.front());
  assert.ok(front);
  tiled = "front";
  assert.equal((await run(desktop.visibleUncovered(front))).windowId, 42);
  if (process.platform === "darwin") {
    await run(desktop.perform({ kind: "click", x: 400, y: 400 }, front));
    assert.deepEqual(inputsSince(before), ["click"]);
    assert.equal(received.at(-1)?.args.window_id, 42);
    assert.equal(received.at(-1)?.args.delivery_mode, "background");
  }
  tiled = null;
  switched = true;
  await assert.rejects(run(desktop.visibleUncovered(front)));
  switched = false;
  checked("A user can work in a separate tile. A different window blocks stale input.");
  await checkTiledWindow();
  before = received.length;
  popoverInFront = true;
  const bothButtons = actions(
    "Press two buttons",
    { kind: "click", x: 300, y: 220 },
    { kind: "click", x: 400, y: 220 },
  );
  const underPopover = await turn("Press both buttons in the document.", bothButtons);
  assert.equal(underPopover.error, null);
  assert.deepEqual(
    received.slice(before).map((call) => [call.name, call.args.window_id]),
    [
      ["click", 42],
      ["click", 42],
    ],
  );
  before = received.length;
  const inPopover = await turn(
    "Close the tip.",
    actions("Close the tip", { kind: "click", ...popoverPoint }, { kind: "wait", ms: 30 }),
  );
  assert.equal(inPopover.error, null);
  assert.deepEqual(
    received.slice(before).map((call) => [call.name, call.args.window_id]),
    [["click", 77]],
  );
  popoverInFront = false;
  before = received.length;
  checked("A tip above its window does not block input. Glide sends each click to the tip or to the window below it.");
  consentInFront = true;
  const besideConsent = await turn("Click a button.", actions("Press a button", { kind: "click", x: 400, y: 220 }));
  assert.equal(besideConsent.error, null);
  assert.match(requests.at(-1) ?? "", /"front":"Sketch"/u);
  assert.deepEqual(
    received.slice(before).map((call) => [call.name, call.args.window_id]),
    [["click", 42]],
  );
  before = received.length;
  const onConsent = await rejectedTurn("Click a button.", actions("Press a button", { kind: "click", x: 300, y: 180 }));
  assert.equal(onConsent.error, sourceText("error.computerUse.promptInTheWay"));
  assert.equal(received.length, before);
  const intoConsent = await rejectedTurn(
    "Drag the shape.",
    actions("Move the shape", { kind: "drag", x: 400, y: 220, x2: 300, y2: 180 }),
  );
  assert.equal(intoConsent.error, sourceText("error.computerUse.promptInTheWay"));
  assert.equal(received.length, before);
  consentInFront = false;
  checked("Glide never sends input to a macOS consent dialog, and says that the dialog covers the target.");
  for (const plan of [
    actions("Unsupported action", { kind: "run", command: "bad" }),
    actions("  ", { kind: "click", x: 120, y: 120 }),
    actions("Choose\u202eButton", { kind: "click", x: 120, y: 120 }),
    actions("Write text", { kind: "type", text: "Hello\u202eWorld" }),
    actions("Bad frame", { kind: "click", x: 800, y: 650 }),
    actions("Off window", { kind: "click", x: 20, y: 600 }),
    actions("Restricted app", { kind: "launch", app: "Terminal" }),
    actions("Invalid input", { kind: "key", name: "return", extra: true }),
    { mode: "ask", reply: "Continue?", actions: [{ kind: "key", name: "space" }], summary: "Pause" },
  ]) {
    const rejected = await rejectedTurn("Try the next fixture.", plan);
    assert.ok(rejected.error);
    assert.equal(received.length, before);
  }
  checked("Unsafe plans send no input.");
  const protectedApp = sourceText("error.computerUse.protectedApp");
  for (const app of ["OpenBot", "1Password", "Terminal"])
    for (const kind of ["launch", "focus"]) {
      const named = await rejectedTurn("Open my agents.", actions("Open the app", { kind, app }));
      assert.equal(named.error, protectedApp, `${kind} ${app}`);
    }
  ownWindows.add(100);
  for (const action of [
    { kind: "click", x: 400, y: 220 },
    { kind: "key", name: "return" },
    { kind: "type", text: "Hello" },
  ]) {
    const inOpenBot = await rejectedTurn("Open my agents.", actions("Open the agents", action));
    assert.equal(inOpenBot.error, protectedApp, action.kind);
  }
  ownWindows.clear();
  const shell = await rejectedTurn("Write it.", actions("Write text", { kind: "type", text: "shell:startup" }));
  assert.equal(shell.error, sourceText("error.computerUse.assistantFailed"));
  assert.equal(received.length, before);
  checked("Glide says that it cannot control OpenBot and protected apps, and sends no input to them.");
  const explained = await turn(
    "Show me the disk space.",
    actions("Open Terminal", { kind: "launch", app: "Terminal" }),
    { mode: "done", reply: "Open Terminal and type df." },
  );
  assert.equal(explained.error, null);
  assert.equal(explained.reply?.text, "Open Terminal and type df.");
  assert.match(requests.at(-1) ?? "", /Glide sent no input\. Glide cannot control OpenBot/u);
  const untyped = await turn("Write it.", actions("Write text", { kind: "type", text: "shell:startup" }), {
    mode: "done",
    reply: "Please type this yourself.",
  });
  assert.equal(untyped.error, null);
  assert.match(requests.at(-1) ?? "", /Glide does not type passwords/u);
  assert.equal(received.length, before);
  checked("Glide explains a step that it cannot do after one more look, and sends no input.");
  ownWindows.add(100);
  const guided = await turn("Where do I add an agent?", { mode: "done", reply: "Click New agent." });
  assert.equal(guided.error, null);
  assert.match(requests.at(-1) ?? "", /The front app is protected/u);
  ownWindows.clear();
  await turn("Where do I add a shape?", { mode: "done", reply: "Click Shapes." });
  assert.doesNotMatch(requests.at(-1) ?? "", /The front app is protected/u);
  checked("The model knows when it cannot control the front app.");
}

async function checkApprovals() {
  const ask = await turn("Address the message to Alex.", { mode: "ask", reply: "Which Alex?" });
  assert.equal(ask.reply?.text, "Which Alex?");
  let before = received.length;
  const mixedSend = {
    mode: "continue",
    summary: "Send the message",
    actions: [
      { kind: "click", x: 120, y: 120 },
      { kind: "key", name: "return" },
    ],
  };
  const notPossible = await turn("Send the message.", mixedSend, mixedSend, mixedSend, {
    mode: "done",
    reply: "The message is ready. Please press Send.",
  });
  assert.equal(notPossible.error, null);
  assert.equal(notPossible.confirmation, null);
  assert.equal(notPossible.reply?.text, "The message is ready. Please press Send.");
  assert.match(requests.at(-1) ?? "", /an approval needs one final action/u);
  assert.equal(received.length, before);
  checked("Glide asks the user to do the final step when it cannot ask for an approval.");
  const pending = await turn("The first one. Send it.", send);
  assert.ok(pending.confirmation);
  assert.match(requests.at(-1) ?? "", /Which Alex/u);
  assistant.command({ kind: "accept", requestId: "stale" });
  assert.deepEqual(latest().confirmation, pending.confirmation);
  assistant.command({ kind: "dismiss", requestId: pending.confirmation.requestId });
  assert.equal(latest().confirmation, null);
  assert.equal(received.length, before);
  for (const change of ["move", "rename", "content"]) {
    fixedFrame = 20;
    const pending = (await turn("Send it.", send)).confirmation;
    assert.ok(pending);
    if (change === "move") moved = true;
    if (change === "rename") title = "Other tab";
    if (change === "content") fixedFrame = 21;
    plans.push(reply("Nothing sent."));
    assistant.command({ kind: "accept", requestId: pending.requestId });
    await idle();
    assert.equal(latest().error, null);
    lookedAgain();
    assert.equal(received.length, before);
    title = "Draft";
    moved = false;
  }
  checked("Approval expires when the window moves, its title changes or its content changes.");
  const removal = await turn("Remove the old draft.", {
    ...actions("Delete draft", { kind: "key", name: "delete" }),
    mode: "confirm",
  });
  assert.ok(removal.confirmation);
  const judged = async (text: string, mode: string) => {
    const asked = requests.length;
    plans.push({ mode, withoutPicture: true });
    say(text, true);
    await until("request", () => requests.length === asked + 1);
    const prompt = requests.at(-1) ?? "";
    assert.match(prompt, /waits for the approval of one step/u);
    assert.ok(prompt.includes(JSON.stringify(text).slice(1, -1)));
    await new Promise((resolve) => setImmediate(resolve));
  };
  await judged("Go ahead and send it.", "ignore");
  assert.deepEqual(latest().confirmation, removal.confirmation);
  assert.equal(received.length, before);
  say("No.", true);
  assert.equal(latest().confirmation, null);
  assert.equal(received.length, before);
  checked("Choice, approval, dismissal, unrelated speech, changed tabs and changed targets");
  fixedFrame = 21;
  for (const [words, approved] of [
    ["Yes.", true],
    ["Okay, do it.", true],
    ["Tak, potwierdzam.", true],
    ["はい、お願いします。", true],
    ["No.", false],
    ["Don't send it.", false],
    ["Nie, dziękuję.", false],
  ] as const) {
    const asked: number = requests.length;
    const pending = (await turn("Send it.", send)).confirmation;
    assert.ok(pending, words);
    if (approved) plans.push(reply("Sent."));
    say(words, true);
    await idle();
    assert.equal(latest().error, null, words);
    assert.equal(latest().confirmation, null, words);
    assert.equal(requests.length, asked + (approved ? 2 : 1), words);
    if (approved) before++;
    assert.equal(received.length, before, words);
    assistant.command({ kind: "accept", requestId: pending.requestId });
    assert.equal(latest().busy, false);
    assert.equal(received.length, before, words);
  }
  assert.ok((await turn("Send it.", send)).confirmation);
  plans.push({ mode: "done", reply: "Sent." });
  const judgedAt = requests.length;
  plans.unshift({ mode: "approve", withoutPicture: true });
  say("That is what I wanted, let it happen.", true);
  await until("view", () => received.length === before + 1 && !latest().busy);
  assert.equal(requests.length, judgedAt + 2);
  assert.equal(latest().error, null);
  before = received.length;
  assert.ok((await turn("Send it.", send)).confirmation);
  await judged("Forget about that whole thing.", "refuse");
  await until("view", () => !latest().confirmation);
  assert.equal(received.length, before);
  const unsent = await turn("Send it.", send);
  assert.ok(unsent.confirmation);
  await judged("My brother called yesterday.", "ignore");
  assert.deepEqual(latest().confirmation, unsent.confirmation);
  plans.push({ mode: "continue", withoutPicture: true }, { mode: "done", reply: "It goes to Anna now." });
  say("Change the person to Anna first.", true);
  await until("view", () => latest().reply?.text === "It goes to Anna now.");
  await idle();
  assert.equal(latest().confirmation, null);
  assert.equal(received.length, before);
  assert.match(requests.at(-1) ?? "", /did not approve this step\. Nothing was sent/u);
  checked(
    "Natural words approve or refuse a step one time. A change of the request drops the step and does the change.",
  );
  const again = await turn("Send a different draft.", send);
  assert.ok(again.confirmation);
  plans.push(actions("A second attempt", { kind: "click", x: 600, y: 340 }));
  assistant.command({ kind: "accept", requestId: again.confirmation.requestId });
  await idle();
  assert.equal(latest().error, sourceText("error.computerUse.limit"));
  assert.equal(received.length, before + 1);
  fixedFrame = undefined;
  checked("A confirmation permits the pending action once and the result check cannot repeat it");
  before = received.length;
  const erase = actions("Delete the old drawing", { kind: "key", name: "delete" });
  for (const mode of ["done", "confirm"]) {
    const erased = await turn(
      "Remove the old drawing.",
      { ...erase, mode, undoable: true },
      ...(mode === "confirm" ? [{ mode: "done", reply: "Removed." }] : []),
    );
    assert.equal(erased.confirmation, null, mode);
    assert.equal(erased.error, null, mode);
    assert.equal(received.length, ++before, mode);
    assert.equal(received.at(-1)?.args.key, "delete", mode);
  }
  const sketchApp = target.app_name;
  target.app_name = "Notes";
  for (const step of [erase, { ...erase, undoable: true }, { ...erase, mode: "confirm", undoable: true }]) {
    assert.ok((await turn("Remove the old draft.", step)).confirmation);
    say("No.", true);
  }
  target.app_name = sketchApp;
  fixedFrame = 22;
  const letter = await turn(
    "Send a letter to Alex.",
    { ...actions("Open the new letter", { kind: "click", x: 400, y: 220 }), mode: "continue", preparation: true },
    { ...actions("Write the letter", { kind: "type", text: "Hello Alex" }), mode: "continue" },
    send,
  );
  assert.ok(letter.confirmation);
  assert.equal(received.length, before + 2);
  plans.push({ mode: "done", reply: "Sent." });
  say("Yes, go ahead.", true);
  await idle();
  assert.equal(latest().error, null);
  assert.equal(received.length, before + 3);
  fixedFrame = undefined;
  before = received.length;
  const separated = await turn(
    "Send the letter.",
    actions("Write and send the letter", { kind: "type", text: "Bye" }, { kind: "click", x: 600, y: 340 }),
    send,
  );
  assert.ok(separated.confirmation);
  assert.equal(received.length, before);
  assert.match(requests.at(-1) ?? "", /approval/u);
  say("No.", true);
  checked("A task that ends with Send asks one time, for the last step only.");
  before = received.length;
  fixedFrame = 23;
  const finishLetter = "Finish the letter";
  const longData = "a".repeat(301);
  for (const [request, ...steps] of [
    ["Send a letter to Alex.", actions(finishLetter, { kind: "key", name: "return" })],
    ["Send a letter to Alex.", actions(finishLetter, { kind: "key", name: "space" })],
    ["Send a letter to Alex.", actions(finishLetter, { kind: "type", text: "Bye\n" })],
    ["Wyślij list do Alex.", actions(finishLetter, { kind: "type", text: "Pa\n" })],
    ["Clean up the screen.", actions("Clean up", { kind: "key", name: "q", modifiers: ["cmd"] })],
    ["Find a song.", actions("Find a song", { kind: "open", url: `https://example.com/?q=${longData}` })],
  ] as const) {
    const asked = await turn(request, ...steps);
    assert.ok(asked.confirmation, `${request} ${JSON.stringify(steps[0])}`);
    assert.equal(received.length, before, request);
    say("No.", true);
  }
  fixedFrame = undefined;
  checked("Glide asks for approval before it sends a message or quits an app.");
}

async function checkQueue() {
  const queuedAt = requests.length;
  const seenAt = states.length;
  const startedAt = received.length;
  const frameAt = screenshots;
  const widthAt = widthReads;
  const selected = actions(
    "Choose three colors",
    { kind: "click", x: 150, y: 160 },
    { kind: "click", x: 240, y: 160 },
    { kind: "click", x: 360, y: 160 },
  );
  const release = await hold("Click all three colors.", selected);
  say("Right and then down.", true);
  say("Add a caption.");
  say("Make that red.", true);
  say("Left.");
  assert.equal(latest().queued, 4);
  assert.equal(requests.length, queuedAt + 1);
  assert.equal(screenshots, frameAt + 1);
  assert.equal(received.length, startedAt);
  assert.ok(!JSON.stringify(latest()).includes("Add a caption."));
  plans.push({ ...actions("Write caption", { kind: "type", text: "Summer" }), reply: "Summer" });
  release();
  await idle();
  assert.equal(latest().error, null);
  assert.equal(latest().queued, 0);
  assert.equal(latest().reply?.color, "#ff423d");
  assert.equal(requests.length, queuedAt + 2);
  assert.equal(screenshots, frameAt + 2);
  assert.equal(widthReads, widthAt + 1);
  assert.match(requests.at(-1) ?? "", /"request":"Add a caption\."/u);
  const completed = received.slice(startedAt);
  assert.deepEqual(
    completed.map(({ name, args }) => args.key ?? args.text ?? name),
    ["click", "click", "click", "right", "down", "Summer", "left"],
  );
  const actionWait = process.platform === "darwin" ? "none" : undefined;
  assert.ok(completed.every(({ args }) => args.post_action_wait === actionWait));
  for (const { name, args } of completed)
    assert.equal(
      args.delivery_mode,
      process.platform === "darwin" && (name === "click" || name === "press_key") ? "background" : "foreground",
    );
  const batchStates = states.slice(seenAt);
  assert.equal(batchStates.filter((state) => !state.busy).length, 1);
  checked(
    "Typed and spoken requests run in order, keep the same session and read the display only for model decisions",
  );

  const queueStart = received.length;
  const full = await hold("Show the ticket.", { mode: "done", reply: "Ticket." });
  for (let i = 0; i < SCREEN_ASSISTANT_QUEUE_LIMIT; i++) say("Down.");
  assert.throws(() => say("Left."), { message: sourceText("error.computerUse.queueFull") });
  assert.equal(latest().queued, SCREEN_ASSISTANT_QUEUE_LIMIT);
  assistant.command({ kind: "clearQueue" });
  assert.equal(latest().queued, 0);
  assert.equal(latest().busy, true);
  full();
  await idle();
  assert.equal(latest().reply?.text, "Ticket.");
  assert.equal(received.length, queueStart);
  checked("A full queue refuses more work. Clear keeps the current request and removes all waiting requests");

  fixedFrame = 40;
  const paused = await hold("Send the draft.", send);
  say("Yes, send it.", true);
  say("Down.");
  assert.equal(latest().queued, 1);
  paused();
  await idle();
  const approval = latest().confirmation;
  assert.ok(approval);
  assert.equal(latest().queued, 1);
  assert.equal(received.length, queueStart);
  plans.push({ mode: "done", reply: "Sent." });
  assistant.command({ kind: "accept", requestId: approval.requestId });
  await idle();
  assert.equal(latest().error, null);
  assert.equal(latest().queued, 0);
  assert.deepEqual(
    received.slice(queueStart).map(({ args, name }) => args.key ?? name),
    ["click", "down"],
  );
  assert.equal(received[queueStart]?.args.post_action_wait, undefined);
  assert.equal(received[queueStart]?.args.delivery_mode, process.platform === "darwin" ? "background" : "foreground");
  fixedFrame = undefined;
  const approvedAt = received.length;
  const cancelled = await hold("Send another draft.", send);
  say("Down.");
  cancelled();
  await idle();
  const pendingRequest = latest().confirmation;
  assert.ok(pendingRequest);
  assistant.command({ kind: "dismiss", requestId: pendingRequest.requestId });
  assert.equal(latest().queued, 0);
  assert.equal(latest().confirmation, null);
  assert.equal(received.length, approvedAt);
  checked("A queued instruction cannot approve a step. Only a fresh approval and result check let the queue resume");

  const invalid = { mode: "done", actions: [{ kind: "invalid" }] };
  for (const [reason, text, plan] of [
    ["question", "Pick someone.", { mode: "ask", reply: "Which person?" }],
    ["invalid", "Try a bad action.", invalid],
    ["permission", "Click the red swatch.", actions("Choose red", click(150, 160))],
  ] as const) {
    const finish = await hold(text, plan);
    say("Down.");
    assert.equal(latest().queued, 1);
    if (reason === "invalid") plans.push(invalid);
    permissionRequest = reason === "permission";
    finish();
    await idle();
    assert.equal(latest().queued, 0);
    assert.equal(received.length, approvedAt);
    if (reason === "question") assert.equal(latest().reply?.text, plan.reply);
    else if (reason === "invalid") assert.ok(latest().error);
    else assert.equal(latest().error, sourceText("error.computerUse.permissionRequest"));
  }
  checked("A question, an invalid plan or a permission prompt clears the queue.");

  const beforeDialog = screenshots;
  systemDialog = true;
  const blockedDialog = await turn("Click the first button.");
  systemDialog = false;
  assert.equal(blockedDialog.error, sourceText("error.computerUse.permissionRequest"));
  assert.equal(screenshots, beforeDialog);
  assert.equal(received.length, approvedAt);
  checked("A visible SecurityAgent window stops the request before screen capture");
}

async function checkInterruptions() {
  const inputStart = received.length;
  const revisions = interrupted;
  const original = requests.length;
  plans.push({ hold: true }, { mode: "done", reply: "Blue." });
  say("Choose the pink swatch.");
  await until("request", () => requests.length > original);
  say("Right.");
  say("Actually, choose blue.", true);
  await idle();
  assert.equal(interrupted, revisions + 1);
  assert.equal(latest().reply?.text, "Blue.");
  assert.match(requests.at(-1) ?? "", /"update":"Actually, choose blue\."/u);
  assert.equal(latest().queued, 0);
  assert.equal(received.length, inputStart);
  checked("An explicit correction cancels the active decision and all waiting input");

  const bargedAt = requests.length;
  const interruptedAt = interrupted;
  plans.push({ hold: true }, { mode: "done", update: "replaced", reply: "It is noon." });
  say("Describe this window.");
  await until("request", () => requests.length === bargedAt + 1);
  say("What time is it now?", true);
  await idle();
  assert.equal(interrupted, interruptedAt + 1);
  assert.equal(requests.length, bargedAt + 2);
  assert.match(requests.at(-1) ?? "", /"request":"Describe this window\."/u);
  assert.match(requests.at(-1) ?? "", /"update":"What time is it now\?"/u);
  assert.equal(latest().reply?.text, "It is noon.");
  assert.equal(latest().queued, 0);
  checked("New speech during a model decision takes effect at once, without a correction word");

  const noiseAt = requests.length;
  const noiseInput = received.length;
  plans.push(
    { hold: true },
    {
      ...actions("Select the swatch", { kind: "click", x: 150, y: 160 }),
      mode: "continue",
      nextMs: 0,
      update: "ignored",
    },
    { mode: "done", reply: "Selected." },
  );
  say("Find the best swatch and select it.");
  await until("request", () => requests.length === noiseAt + 1);
  say("The charm to me says.", true);
  await idle();
  assert.equal(latest().error, null);
  assert.equal(latest().reply?.text, "Selected.");
  assert.equal(requests.length, noiseAt + 3);
  assert.match(requests.at(-1) ?? "", /"request":"Find the best swatch and select it\."/u);
  assert.match(requests.at(-1) ?? "", /"source":"typed"/u);
  assert.doesNotMatch(requests.at(-1) ?? "", /The charm/u);
  assert.equal(received.length, noiseInput + 1);
  checked("Background speech does not end or replace the request that Glide works on");

  const unanswered = await turn("What color is this window?", { silent: true });
  assert.equal(unanswered.error, null);
  assert.equal(unanswered.reply?.text, "I got no answer from the model. Please say it again.");
  const answeredAgain = await turn("What color is this window?", { mode: "done", reply: "Gray." });
  assert.equal(answeredAgain.reply?.text, "Gray.");
  checked("A model that gives no answer gets a short reply without an error. The next request works");

  const teardown = Promise.withResolvers<void>();
  modelTeardown = teardown.promise;
  const beforeSlow = requests.length;
  const revisionsSlow = interrupted;
  plans.push({ hold: true }, { hold: true }, { mode: "done", reply: "Green." });
  say("Choose the green swatch.");
  await until("request", () => requests.length === beforeSlow + 1);
  await run(assistant.stop());
  assert.equal(interrupted, revisionsSlow + 1);
  assert.equal(latest().busy, false);
  say("Choose the yellow swatch.");
  await until("request", () => requests.length === beforeSlow + 2);
  say("Actually, choose green.", true);
  await idle();
  assert.equal(interrupted, revisionsSlow + 2);
  assert.equal(latest().reply?.text, "Green.");
  assert.equal(received.length, noiseInput + 1);
  teardown.resolve();
  modelTeardown = Promise.resolve();
  checked("Stop and a correction do not wait until the model process of the old decision ends");
  const stopAt = received.length;
  plans.push(
    actions("Move twice", { kind: "key", name: "left" }, { kind: "wait", ms: 3000 }, { kind: "key", name: "right" }),
  );
  say("Move left, wait and then right.");
  await until("action", () => received.length === stopAt + 1);
  say("Down.");
  assert.equal(latest().queued, 1);
  await run(assistant.stop());
  assert.equal(latest().queued, 0);
  assert.equal(received.length, stopAt + 1);
  assert.equal(driver.active(), false);
  assert.equal(tap.sessions().length, 0);
  checked("Stop during a batch prevents the next input and discards queued requests");

  const revoke = await hold("Check for a small circle.", actions("Select the circle.", click(150, 160)));
  say("Down.");
  sharing = false;
  revoke();
  await idle();
  assert.equal(latest().queued, 0);
  assert.equal(received.length, stopAt + 1);
  sharing = true;
  assert.ok(started > 0 && ended > 0 && releaseCount > 0);
}

function drawing(items: unknown[], tools: DynamicRecord = { line: "p" }, summary = "Connect the labels.") {
  return { mode: "done", summary, edits: { tools, items } };
}

function changeAfterInput() {
  events.once("action", () => {
    fixedFrame = (fixedFrame ?? 0) + 1;
  });
}

async function checkCanvas() {
  const inputStart = received.length;
  const region = { x: 210, y: 192, x2: 480, y2: 325 };
  const write = {
    ...actions("Fill in the search field.", { kind: "type", text: "paper" }),
    check: region,
    reply: "The field contains paper.",
  };
  fixedFrame = 71;
  events.once("action", () => {
    fixedFrame = 72;
  });
  const written = await turn(
    "Search for paper.",
    { ...write, mode: "continue", nextMs: 0 },
    { mode: "done", reply: "There are two results." },
  );
  assert.equal(written.error, null);
  assert.equal(written.reply?.text, "There are two results.");
  assert.match(requests.at(-1) ?? "", /App: Sketch\. Visible change detected/u);
  assert.equal(received.length, inputStart + 1);
  const oldStates = states.length;
  const unchanged = await turn("Enter paper again.", write, {
    mode: "ask",
    reply: "I cannot see the change. Check the field?",
  });
  assert.equal(unchanged.error, null);
  assert.equal(unchanged.reply?.text, "I cannot see the change. Check the field?");
  assert.ok(states.slice(oldStates).every((state) => state.reply?.text !== write.reply));
  assert.equal(received.length, inputStart + 2);
  assert.match(requests.at(-1) ?? "", /"control":false/u);
  assert.match(requests.at(-1) ?? "", /did not visibly change/u);
  const replay = await turn("Fill in the filter.", write, write);
  assert.equal(replay.error, sourceText("error.computerUse.limit"));
  assert.notEqual(replay.reply?.text, write.reply);
  assert.equal(received.length, inputStart + 3);
  checked(
    "A result check uses new pixels. An unchanged field gets one read-only inspection without a success message or duplicate input.",
  );
  const line = { kind: "line", x: 310, y: 380, x2: 390, y2: 330 };
  const rowStart = received.length;
  events.once("action", () => {
    fixedFrame = 75;
  });
  const shortEdits = await turn(
    "Add a path, line and caption to the chart.",
    drawing(
      [
        [
          "path",
          [
            [220, 350],
            [270, 350],
            [290, 380],
          ],
        ],
        ["line", 310, 380, 390, 330],
        ["label", 350, 415, "Frost"],
      ],
      { line: "p", text: "n" },
    ),
  );
  assert.equal(shortEdits.error, null);
  const editable = received.slice(rowStart);
  assert.equal(editable.filter(({ name }) => name === "click").length, 1);
  assert.equal(editable.filter(({ name }) => name === "drag").length, 3);
  assert.deepEqual(
    editable.filter(({ name }) => name === "type_text").map(({ args }) => args.text),
    ["Frost"],
  );
  const editPrompt = requests.at(-1) ?? "";
  for (const provider of ["codex", "claude"] as const)
    assert.match(screenAssistantPrompt(provider, editPrompt), /\[kind,x,y,text\] for a label/u);
  checked(
    "A short edit batch draws a path, line and label in the document. Codex and Claude get the short edit format.",
  );
  const shapeTools = { line: "p", rectangle: "r", diamond: "d", ellipse: "o" };
  const box = { x: 300, y: 320, x2: 400, y2: 420 };
  const shapesStart = received.length;
  changeAfterInput();
  const native = await turn(
    "Draw a box, a diamond and a ring on the chart.",
    drawing(
      ["rectangle", "diamond", "ellipse"].map((kind) => ({ kind, ...box })),
      shapeTools,
    ),
  );
  assert.equal(native.error, null);
  const nativeInputs = received.slice(shapesStart);
  assert.deepEqual(
    nativeInputs.map(({ name, args }) => args.key ?? name),
    ["escape", "r", "drag", "escape", "d", "drag", "escape", "o", "drag", "escape"],
  );
  const shapeDrags = nativeInputs.filter(({ name }) => name === "drag");
  assert.equal(new Set(shapeDrags.map(({ args }) => JSON.stringify(args))).size, 1);
  assert.ok(shapeDrags.every(({ args }) => args.duration_ms === 60 && args.steps === 5));
  checked("With a shortcut for a shape, Glide draws the shape with one short drag from corner to corner.");
  const drawnFrame = fixedFrame ?? 0;
  const pressesOf = (from: number) => received.slice(from).filter(({ args }) => args.key === "z").length;
  const undoFrames = [drawnFrame + 1, drawnFrame + 2, drawnFrame - 1];
  const undoNext = () => {
    fixedFrame = undoFrames.shift();
    if (undoFrames.length) events.once("action", undoNext);
  };
  events.once("action", undoNext);
  const undoStart = received.length;
  const undoRequests = requests.length;
  assert.equal((await turn("Undo that.")).error, null);
  assert.equal(pressesOf(undoStart), 3);
  assert.equal(requests.length, undoRequests);
  assert.equal((await turn("Undo.")).error, null);
  assert.equal(pressesOf(undoStart), 4);
  fixedFrame = drawnFrame + 3;
  events.once("action", () => {
    fixedFrame = drawnFrame + 4;
  });
  assert.equal(
    (await turn("Draw a box on the chart.", drawing([{ ...box, kind: "rectangle" }], shapeTools))).error,
    null,
  );
  const stuckStart = received.length;
  assert.equal((await turn("Undo that.", { mode: "done", reply: "It is still there." })).error, null);
  assert.equal(pressesOf(stuckStart), 1);
  assert.match(requests.at(-1) ?? "", /used Undo to remove its last drawing: Connect the labels\./u);
  checked(
    "Undo directly after a drawing presses Undo until the drawing is gone. The next Undo is one step. An Undo without effect goes to the model.",
  );
  const actionCount = received.length;
  for (const invalid of [
    { ...drawing([line]), actions: [click(405, 380)] },
    drawing([line], { line: "cmd" }),
    drawing([line], { line: "p", text: "p" }),
    drawing(Array(13).fill(line)),
    drawing([{ ...line, x: 1002 }]),
    drawing([["line", 310, 380, 390, 330, "extra"]]),
    drawing([["label", 350, 415, "A\nB"]], { text: "n" }),
    { ...drawing([line]), summary: "Send the document." },
    { ...write, check: { ...region, x2: 175 } },
  ]) {
    assert.ok((await rejectedTurn("Connect the two labels.", invalid)).error, JSON.stringify(invalid));
    assert.equal(received.length, actionCount);
  }
  checked("Invalid edits and unsafe tools send no input.");
  title = "Excalidraw";
  fixedFrame = 100;
  const repairStart = received.length;
  const repairAt = requests.length;
  const repair = Promise.withResolvers<void>();
  plans.push(drawing([line]), { ...drawing([{ ...line, x: 320 }]), gate: repair.promise });
  say("Connect the labels in Excalidraw.");
  await until("request", () => requests.length === repairAt + 2);
  const repairContext = promptContext();
  assert.ok(typeof repairContext.result === "string");
  assert.match(repairContext.result, /Draw only the parts that are really missing/u);
  assert.ok(repairContext.result.includes(JSON.stringify([line])));
  events.once("action", () => {
    fixedFrame = 101;
  });
  repair.resolve();
  await idle();
  assert.equal(latest().error, null);
  assert.equal(received.slice(repairStart).filter(({ name }) => name === "drag").length, 2);
  checked("Glide checks the picture after an Excalidraw edit and repairs a missing line.");
  await checkEarlyDrawing();
  title = "Draft";
}

async function checkEarlyDrawing() {
  const request = "Draw three sides on the chart.";
  const sides = [
    { kind: "line", x: 300, y: 320, x2: 400, y2: 320 },
    { kind: "line", x: 400, y: 320, x2: 400, y2: 420 },
    { kind: "line", x: 400, y: 420, x2: 300, y2: 420 },
  ];
  const drawSides = (items: DynamicRecord[]) => drawing(items, { line: "p", text: "t" }, "Draw the sides.");
  const stream = (items: DynamicRecord[]) =>
    drawings.at(-1)?.(`${JSON.stringify(drawSides(items)).slice(0, -3)},{"kind":"line"`, keep);
  const drags = (from: number) => received.slice(from).filter(({ name }) => name === "drag").length;
  const drawn = (from: number, count: number) =>
    until("action", () => drags(from) === count && received.at(-1)?.args.key === "escape");
  fixedFrame = 120;
  controls = [];
  const wholeStart = received.length;
  changeAfterInput();
  assert.equal((await turn(request, drawSides(sides))).error, null);
  const whole = received.slice(wholeStart);
  assert.equal(drags(wholeStart), 3);

  const start = received.length;
  const steps = requests.length;
  changeAfterInput();
  const finish = await hold(request, drawSides(sides));
  drawings.at(-1)?.(
    `{"mode":"done","summary":"Draw the sides.","edits":{"tools":{"line":"p"},"items":[{"kind":"li`,
    keep,
  );
  stream(sides.slice(0, 1));
  await drawn(start, 1);
  assert.equal(latest().busy, true);
  stream(sides.slice(0, 2));
  await drawn(start, 2);
  finish();
  await idle();
  assert.equal(latest().error, null);
  assert.deepEqual(received.slice(start), whole);
  assert.equal(requests.length, steps + 1);
  checked("A drawing starts while the model still writes the plan. The inputs are the same as for the complete plan.");

  const again = { mode: "ask", reply: "One side is there. Should I draw the others?" };
  for (const last of [drawSides(sides.slice(1)), { broken: true }, { raw: "invalid" }]) {
    const from = received.length;
    changeAfterInput();
    const ended = await hold(request, { ...drawSides(sides), ...last });
    stream(sides.slice(0, 1));
    await drawn(from, 1);
    plans.push(again);
    ended();
    await idle();
    assert.equal(latest().error, null, JSON.stringify(last));
    assert.equal(latest().reply?.text, again.reply);
    assert.equal(drags(from), 1);
  }
  checked("If the answer changes, breaks or is invalid after the first line, Glide looks again and repeats no line.");

  const stopStart = received.length;
  changeAfterInput();
  const stopped = await hold(request, drawSides(sides));
  stream(sides.slice(0, 1));
  await drawn(stopStart, 1);
  const late = drawings.at(-1);
  await run(assistant.stop());
  late?.(JSON.stringify(drawSides(sides)), keep);
  stopped();
  await idle();
  const undoAt = received.length;
  const undoRequests = requests.length;
  events.once("action", () => {
    fixedFrame = (fixedFrame ?? 0) + 1;
    events.once("action", () => {
      fixedFrame = (fixedFrame ?? 0) - 2;
    });
  });
  assert.equal((await turn("Undo that.")).error, null);
  assert.equal(received.slice(undoAt).filter(({ args }) => args.key === "z").length, 2);
  assert.equal(requests.length, undoRequests);
  checked("Undo after Stop removes the part that Glide drew before Stop, without a model decision.");
  const cleared = received.length;
  changeAfterInput();
  assert.equal((await turn(request, drawSides(sides))).error, null);
  assert.equal(drags(stopStart), 4);
  assert.equal(drags(cleared), 3);
  checked("Stop ends an early drawing. Later parts of that answer send no input.");

  const buttonStart = received.length;
  controls = [{ name: "Search" }];
  const onButton = { ...sides[0], x: 570 };
  const underButton = await hold(request, drawSides([onButton]));
  stream([onButton]);
  plans.push(drawSides([onButton]), drawSides([onButton]), { mode: "ask", reply: "Where can I draw it?" });
  underButton();
  await idle();
  assert.equal(drags(buttonStart), 0);
  assert.equal(latest().reply?.text, "Where can I draw it?");
  const restStart = received.length;
  changeAfterInput();
  const rest = await hold(request, drawSides([sides[0] ?? {}, onButton]));
  stream(sides.slice(0, 1));
  await drawn(restStart, 1);
  plans.push(again);
  rest();
  await idle();
  controls = [];
  assert.equal(latest().error, null);
  assert.equal(drags(restStart), 1);
  assert.match(requests.at(-1) ?? "", /Not drawn yet[^\n]*\[\[570,320,400,320\]\]/u);
  checked("An early drawing does not touch a button. If a later line is on a button, the model gets that line again.");

  const movedStart = received.length;
  const moving = await hold(request, drawSides(sides));
  fixedFrame = (fixedFrame ?? 0) + 1;
  stream(sides.slice(0, 1));
  plans.push(lookAgain);
  moving();
  await idle();
  assert.equal(latest().error, null);
  assert.equal(received.length, movedStart);
  const revokedStart = received.length;
  changeAfterInput();
  const revoked = await hold(request, drawSides(sides));
  stream(sides.slice(0, 1));
  await drawn(revokedStart, 1);
  sharing = false;
  revoked();
  await idle();
  sharing = true;
  assert.equal(drags(revokedStart), 1);
  checked("A changed picture stops an early drawing before input. When sharing ends, no more input is sent.");
  fixedFrame = undefined;
}

function checkLiveHardening() {
  const windowTarget = {
    pid: 3901,
    windowId: 42,
    appName: "Google Chrome",
    title: "Workspace",
    bounds: { x: 0, y: 0, width: 1000, height: 800 },
  };
  const screenRect = { x: 0, y: 0, width: 1000, height: 800 };
  const mirrors = screenButtons(
    buttonTree({
      ...windowTarget,
      revision: 1,
      buttons: [
        { title: "Inspect", enabled: true, frame: { x: 400, y: 300, w: 80, h: 32 } },
        { title: "Inspect", enabled: true, frame: { x: 400, y: 300, w: 80, h: 32 } },
      ],
    }),
    windowTarget,
    screenRect,
  );
  assert.equal(mirrors.length, 1);
  const mirrorBound = bindButtons(mirrors, [{ kind: "click", x: 440, y: 395 }], screenRect, true);
  assert.equal(mirrorBound?.length, 1);
  assert.equal(mirrorBound?.[0]?.name, "inspect");

  const layered = screenButtons(
    buttonTree({
      ...windowTarget,
      revision: 2,
      buttons: [
        { title: "Save Export", enabled: true, frame: { x: 400, y: 300, w: 100, h: 36 } },
        { title: "Delete All", enabled: true, frame: { x: 395, y: 295, w: 110, h: 42 } },
      ],
    }),
    windowTarget,
    screenRect,
  );
  assert.equal(layered.length, 2);
  const clickOverlap = [{ kind: "click" as const, x: 450, y: 397 }];
  assert.equal(bindButtons(layered, clickOverlap, screenRect, false), null);
  assert.deepEqual(bindButtons(layered, clickOverlap, screenRect, true), []);
  assert.deepEqual(
    overlappingButtons(layered, clickOverlap, screenRect).map((button) => button.name),
    ["save export", "delete all"],
  );

  const hoisted = assistantPlan(
    JSON.stringify({
      mode: "continue",
      summary: "Click tab",
      actions: [{ kind: "click", x: 400, y: 300, check: { x: 350, y: 250, x2: 450, y2: 350 } }],
    }),
  );
  assert.deepEqual(hoisted?.check, { x: 350, y: 250, x2: 450, y2: 350 });

  const baseContext = {
    source: "typed" as const,
    update: null,
    recent: [],
    memory: "",
    result: "",
    front: "Google Chrome",
    control: true,
    screen: true,
    view: latest(),
  };
  const standardPrompt = assistantPrompt({ ...baseContext, request: "Click the Refresh button." });
  const drawingPrompt = assistantPrompt({ ...baseContext, request: "Draw a circle in Excalidraw." });
  assert.ok(!standardPrompt.includes("Excalidraw: l=line"));
  assert.ok(drawingPrompt.includes("Excalidraw: l=line"));
  assert.ok(standardPrompt.length < 10_000);
  checked("Duplicate table buttons, modal overlaps, hoisted check fields, and conditional drawing prompt work.");
}

try {
  daemon.listen(address("daemon"));
  await once(daemon, "listening");
  await run(tap.listen({ upstream: address("daemon"), tap: address("tap"), agentAddress: () => address("assistant") }));
  await checkOverlay();
  await checkDriver();
  await checkRefusals();
  await checkWaits();
  await checkShortcutRepeats();
  await checkDisplays();
  await checkWindowSafety();
  await checkApprovals();
  await checkQueue();
  await checkInterruptions();
  await checkReplies();
  await checkCanvas();
  await checkEverydayCommands();
  checkLiveHardening();
  const after = requests.length;
  const revokedAt = received.length;
  lateFrame = true;
  await turn("The display changes during capture.");
  assert.equal(requests.length, after);
  assert.equal(received.length, revokedAt);
  checked("Revocation during a capture or a decision cancels the request and its queue");
  const controlPrompts = requests.filter((prompt) => prompt.includes('"control":true'));
  assert.ok(controlPrompts.length > 0);
  for (const prompt of requests)
    for (const provider of ["codex", "claude"] as const) {
      const sent = redactMcpValues(screenAssistantPrompt(provider, prompt), ["private-value"], redactSecrets);
      assert.doesNotMatch(sent, /\[redacted-unscanned\]/u);
      assert.ok(sent.endsWith(prompt.slice(prompt.lastIndexOf("\n"))));
    }
  assert.ok(rawFrames.every((frame) => frame.every((byte) => byte === 0)));
  assert.deepEqual(unplanned, []);
  assert.equal(plans.length, 0);
  checked("Screen buffers are cleared. Provider prompts keep the full request after masking.");
  await run(assistant.stop());
  assistant.close();
  assert.ok(disposed);
  say("This cannot reach the provider.");
  assert.equal(requests.length, after);
  report.passed = true;
} finally {
  assistant.close();
  driver.dispose();
  await run(reads.close().pipe(Effect.ignore));
  await run(tap.close().pipe(Effect.ignore));
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => daemon.close(() => resolve()));
  rmSync(work, { recursive: true, force: true });
  const path = writeReport("screen-assistant", {
    ...report,
    screenshots,
    steps: requests.length,
    actions: received.map((v) => v.name),
    ended,
    releaseCount,
  });
  process.stdout.write(`${path}\n`);
}
