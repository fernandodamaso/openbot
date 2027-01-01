import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { app, type BrowserWindow, type WebContents, webContents } from "electron";
import { z } from "zod";
import { BrowserHost } from "../src/backend/browser-host";
import { pageHoldsUnsentText } from "../src/backend/browser-unsent-text";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DynamicToolCallParams, DynamicToolResult } from "../src/backend/protocol";
import {
  argument,
  browserToolParams,
  closeFixture,
  fixturePaths,
  fixtureProgress,
  hiddenFixtureWindow,
  launchFixture,
  listenOnLoopback,
  toolText,
  writeFixtureReport,
} from "./browser-electron-fixture";
import { parseBrowserToolText } from "./browser-snapshot-text";

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");

const CLOSE_MS = 1_500;
const KEPT_WINDOW_MS = CLOSE_MS * 3;
const TEXT_CHECK_MS = 2_000;
const STATE_DEADLINE_MS = 20_000;
const VIEW_BOUNDS = { x: 0, y: 0, width: 800, height: 600 };
const AGENT_ID = "fixture-agent";
const THREAD_ID = "fixture-thread";
const ROOM_THREAD_ID = "fixture-room-thread";
const OTHER_THREAD_ID = "fixture-other-thread";
const OWNERS = [{ id: AGENT_ID, threadId: THREAD_ID }];

const PAGE = `<!doctype html><meta charset="utf-8"><title>idle close</title>
<main><label>Draft <input id="draft" type="text"></label></main>`;
const LAUNCH_PAGE = `<!doctype html><meta charset="utf-8"><title>launcher</title>
<main><a id="popup" href="/popup-draft" target="_blank" rel="opener">Open popup</a></main>`;
const NESTED_FRAME = `<iframe id="slot" src="/middle"></iframe>`;
const FRAMED_PAGE = `${PAGE}${NESTED_FRAME}`;
const MIDDLE_PAGE = `<!doctype html><meta charset="utf-8"><title>middle</title><body><script>
  const frame = document.createElement("iframe");
  frame.src = "http://localhost:" + location.port + "/leaving";
  document.body.append(frame);
</script></body>`;
const LEAVING_PAGE = `<!doctype html><meta charset="utf-8"><title>leaving</title><script>
  addEventListener("unload", () => {
    const until = performance.now() + 1000;
    while (performance.now() < until);
  });
</script>`;
const SAVE_PAGE = `<!doctype html><meta charset="utf-8"><title>save</title>
<main><label>Note <textarea id="note"></textarea></label><button id="save" type="button">Save</button>
<div role="toolbar"><button id="bold" type="button">Bold</button></div><button id="preview" role="tab" type="button">Preview</button>
<button id="render" type="button">Preview</button><p id="status"></p></main><script>
  const mode = new URLSearchParams(location.search).get("mode");
  const requests = {
    form: ["PUT", "/save-empty"],
    multipart: ["PATCH", "/save-empty"],
    failed: ["POST", "/save-failed"],
    expired: ["POST", "/save-expired"],
    refused: ["POST", "/save-answer"],
    posted: ["POST", "/save-empty"],
    validated: ["PUT", "/save-validation"],
    render: ["POST", "/save-preview"],
    other: ["POST", "http://localhost:" + location.port + "/save", "no-cors"],
  };
  const [method, path, fetchMode] = requests[mode] ?? ["POST", "/save"];
  const save = async () => {
    const text = mode === "event" ? "click" : note.value;
    const fields = new FormData();
    fields.append("text", text);
    const bodies = { form: new URLSearchParams({ text }), multipart: fields };
    const body = bodies[mode] ?? JSON.stringify({ text });
    await fetch(path, { method, mode: fetchMode, body }).catch(() => undefined);
    if (mode === "rewrite") note.value = "A rewritten text that nobody sent";
    document.getElementById("status").textContent = "Request finished";
  };
  document.getElementById("save").onclick = save;
  document.getElementById("bold").onclick = save;
  document.getElementById("preview").onclick = save;
  document.getElementById("render").onclick = save;
</script>`;
const SAVE_ANSWERS: Record<string, { status: number; headers?: Record<string, string>; body?: string }> = {
  "/save": { status: 201, headers: { Location: "/notes/1" } },
  "/save-empty": { status: 204 },
  "/save-failed": { status: 500 },
  "/save-expired": { status: 302, headers: { Location: "/login" } },
  "/save-answer": { status: 200, body: JSON.stringify({ errors: [{ message: "Not saved" }] }) },
  "/save-validation": { status: 204, headers: { Precognition: "true", "Precognition-Success": "true" } },
  "/save-preview": { status: 201, body: "<p>Preview</p>" },
};
const PAGES: Record<string, string> = {
  "/launch": LAUNCH_PAGE,
  "/framed": FRAMED_PAGE,
  "/middle": MIDDLE_PAGE,
  "/leaving": LEAVING_PAGE,
};

const openedSchema = z.object({ tabId: z.string().min(1) });

const { phase, recordCases, passedReport, reportFailure } = fixtureProgress(runId);
const measurements: Record<string, number> = {};
let uploads = 0;
const server = createServer((request, response) => {
  if (request.url === "/upload") {
    request.resume();
    uploads += 1;
    return;
  }
  const answer = request.method === "GET" ? undefined : SAVE_ANSWERS[request.url ?? ""];
  if (answer) {
    request.resume();
    response.writeHead(answer.status, answer.headers).end(answer.body);
    return;
  }
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (request.url?.startsWith("/note?")) {
    response.end(SAVE_PAGE);
    return;
  }
  response.end(PAGES[request.url ?? ""] ?? PAGE);
});

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
const toolParams = browserToolParams("idle-close");

void launchFixture(fixtureRoot, main);

async function main(): Promise<void> {
  phase("entry-start");
  try {
    const fixturePort = await listenOnLoopback(server);
    const origin = `http://127.0.0.1:${fixturePort}`;
    await app.whenReady();
    phase("electron-ready");
    window = hiddenFixtureWindow();
    const statePath = join(fixtureRoot, "tabs.json");
    const running = new Set<string>([THREAD_ID]);
    const agentChat = () => ({ agentId: AGENT_ID, sideThread: null });
    const idleOptions = {
      agentChat,
      runningThreadIds: () => running,
      tabSleep: { sweepMs: 100, awakeGraceMs: 10 * 60_000, freezeMs: 10 * 60_000, closeMs: CLOSE_MS },
    };
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), statePath, idleOptions);
    const host = browser;

    phase("running-chat-keeps-tab");
    const idleTab = await agentOpen(host, THREAD_ID, `${origin}/idle`);
    await stayOpen(host, idleTab, "A tab of a running chat closed.");
    recordCases("running-chat-keeps-idle-tab");

    phase("idle-tab-closes");
    const personTab = await runCauseEffect(host.open(`${origin}/person`, THREAD_ID, AGENT_ID));
    const draftTab = await agentOpen(host, THREAD_ID, `${origin}/draft`);
    const keptTab = await agentOpen(host, THREAD_ID, `${origin}/kept`, true);
    const typed = await call(host, THREAD_ID, "type", {
      tabId: draftTab,
      target: { kind: "css", selector: "#draft" },
      text: "Unsent note",
    });
    assert(typed.success, `The fixture could not type into the draft tab: ${toolText(typed)}`);
    const uploadUrl = `${origin}/uploading`;
    const uploadTab = await agentOpen(host, THREAD_ID, uploadUrl);
    const uploadPage = webContents.getAllWebContents().find((item) => item.getURL() === uploadUrl);
    assert(uploadPage, "The upload tab did not load.");
    await uploadPage.executeJavaScript(
      `void fetch("/upload", { method: "PUT", body: new Blob(["part"]) }).catch(() => undefined)`,
    );
    const idleSince = Date.now();
    running.delete(THREAD_ID);
    await waitForClosed(host, idleTab, "An idle tab of an idle chat stayed open.");
    measurements.idleCloseObservedMs = Date.now() - idleSince;
    recordCases("idle-agent-tab-closes");
    const closedAnswer = await call(host, THREAD_ID, "snapshot", { tabId: idleTab, image: "never" });
    assert(!closedAnswer.success, "A tool call on a closed tab succeeded.");
    assert.match(
      toolText(closedAnswer),
      /no one used it for some time/u,
      "The agent got no reason for the closed tab.",
    );
    recordCases("agent-learns-why-tab-closed");
    await stayOpen(host, personTab.id, "A tab that the person opened closed.");
    recordCases("person-opened-tab-stays");
    assert(isOpen(host, draftTab), "A tab with typed text closed.");
    recordCases("tab-with-typed-text-stays");
    assert(isOpen(host, keptTab), "A tab that the agent opened with keep closed.");
    recordCases("kept-agent-tab-stays");
    assert.equal(uploads, 1, "The fixture did not get the upload.");
    assert(isOpen(host, uploadTab), "A tab closed while its page sent a file.");
    recordCases("uploading-tab-stays");
    await runCauseEffect(host.close(uploadTab));

    phase("shown-tab-stays");
    running.add(THREAD_ID);
    const shownTab = await agentOpen(host, THREAD_ID, `${origin}/shown`);
    await runCauseEffect(host.activate(shownTab));
    await runCauseEffect(host.setVisible({ visible: true, bounds: VIEW_BOUNDS }));
    running.delete(THREAD_ID);
    await stayOpen(host, shownTab, "The tab that the person looks at closed.");
    recordCases("shown-selected-tab-stays");
    await runCauseEffect(host.setVisible({ visible: false }));
    await waitForClosed(host, shownTab, "A tab stayed open after the person stopped looking at it.");
    recordCases("tab-closes-after-person-stops-looking");

    phase("same-agent-running-chat-keeps-tab");
    running.add(THREAD_ID);
    const sharedAgentTab = await agentOpen(host, THREAD_ID, `${origin}/shared-agent`);
    running.add(OTHER_THREAD_ID);
    running.delete(THREAD_ID);
    await stayOpen(host, sharedAgentTab, "A tab closed while another chat of its agent ran.");
    recordCases("running-chat-of-same-agent-keeps-tab");
    running.delete(OTHER_THREAD_ID);
    await waitForClosed(host, sharedAgentTab, "A tab stayed open after the chats of its agent stopped.");
    recordCases("tab-closes-after-agent-chats-stop");

    phase("saved-text-lets-tab-close");
    running.add(THREAD_ID);
    const note = { kind: "css", selector: "#note" };
    const saveNote = async (mode: string, button = "#save", again = false) => {
      const url = `${origin}/note?mode=${mode}`;
      const tabId = await agentOpen(host, THREAD_ID, url);
      const steps: [string, DynamicToolCallParams["arguments"]][] = [
        ["type", { tabId, target: note, text: 'Call "Zoë" back\nMonday & pay 5€' }],
        ["click", { tabId, target: { kind: "css", selector: button } }],
        ["wait_for", { tabId, text: "Request finished" }],
        ...(again
          ? [
              ["type", { tabId, target: note, text: "A new draft" }] satisfies [
                string,
                DynamicToolCallParams["arguments"],
              ],
            ]
          : []),
      ];
      for (const [tool, args] of steps) {
        const result = await call(host, THREAD_ID, tool, args);
        assert(result.success, `The fixture could not run ${tool} for ${mode}: ${toolText(result)}`);
      }
      return tabId;
    };
    const savedTabs = [await saveNote("json"), await saveNote("form"), await saveNote("multipart")];
    const unsavedTabs = {
      "failed-save": await saveNote("failed"),
      "request-without-the-text": await saveNote("event"),
      "request-to-another-site": await saveNote("other"),
      "save-that-redirects-to-sign-in": await saveNote("expired"),
      "save-answered-200-with-an-error": await saveNote("refused"),
      "preview-answered-201": await saveNote("render", "#render"),
      "validation-answered-204": await saveNote("validated"),
      "post-answered-204": await saveNote("posted"),
      "text-that-the-page-writes-after-the-save": await saveNote("rewrite"),
      "preview-tab": await saveNote("preview", "#preview"),
      "toolbar-button": await saveNote("bold", "#bold"),
      "edit-after-save": await saveNote("again", "#save", true),
    };
    running.delete(THREAD_ID);
    for (const tabId of savedTabs) await waitForClosed(host, tabId, "A tab with saved text stayed open.");
    recordCases("tab-with-text-saved-by-a-button-closes");
    const keptUntil = Date.now() + KEPT_WINDOW_MS;
    while (Date.now() < keptUntil) {
      for (const [name, tabId] of Object.entries(unsavedTabs))
        assert(isOpen(host, tabId), `A tab with an unsent draft closed: ${name}.`);
      await tabsChanged(host, Math.min(keptUntil, Date.now() + 250));
    }
    for (const [name, tabId] of Object.entries(unsavedTabs)) {
      recordCases(`${name}-keeps-draft-tab`);
      await runCauseEffect(host.close(tabId));
    }

    phase("popup-typed-text-keeps-opener");
    running.add(THREAD_ID);
    const launcherTab = await agentOpen(host, THREAD_ID, `${origin}/launch`);
    const clicked = await call(host, THREAD_ID, "click", {
      tabId: launcherTab,
      target: { kind: "css", selector: "#popup" },
    });
    assert(clicked.success, `The fixture could not open the popup: ${toolText(clicked)}`);
    const popupTab = await waitForPopup(host, launcherTab);
    const popupTyped = await call(host, THREAD_ID, "type", {
      tabId: popupTab,
      target: { kind: "css", selector: "#draft" },
      text: "Unsent popup note",
    });
    assert(popupTyped.success, `The fixture could not type into the popup: ${toolText(popupTyped)}`);
    await runCauseEffect(host.setVisible({ visible: false }));
    running.delete(THREAD_ID);
    await stayOpen(host, launcherTab, "A tab closed while its popup held typed text.");
    assert(isOpen(host, popupTab), "A popup with typed text closed.");
    recordCases("popup-with-typed-text-keeps-opener");

    phase("removed-frame-still-unloads");
    const uncaught: unknown[] = [];
    const recordUncaught = (error: unknown) => uncaught.push(error);
    process.on("uncaughtException", recordUncaught);
    running.add(THREAD_ID);
    const framedTab = await agentOpen(host, THREAD_ID, `${origin}/framed`);
    const framed = await waitForNestedFrame(host, `${origin}/framed`);
    const framedTyped = await call(host, THREAD_ID, "type", {
      tabId: framedTab,
      target: { kind: "css", selector: "#draft" },
      text: "Unsent framed note",
    });
    assert(framedTyped.success, `The fixture could not type into the framed tab: ${toolText(framedTyped)}`);
    await removeNestedFrame(framed, NESTED_FRAME);
    const evaluated = await call(host, THREAD_ID, "evaluate", { tabId: framedTab, expression: "document.title" });
    assert(evaluated.success, `An agent call failed while a removed frame unloaded: ${toolText(evaluated)}`);
    recordCases("agent-call-works-while-removed-frame-unloads");
    await waitForNestedFrame(host, `${origin}/framed`);
    assert.deepEqual(uncaught, [], "A frame navigation threw while a removed frame unloaded.");
    recordCases("frame-navigation-does-not-throw-while-removed-frame-unloads");
    running.delete(THREAD_ID);
    await stayOpen(host, framedTab, "A tab with typed text closed before its frame was removed.");
    await removeNestedFrame(framed, NESTED_FRAME);
    await stayOpen(host, framedTab, "A tab with typed text closed while a removed frame unloaded.");
    recordCases("tab-with-typed-text-stays-while-removed-frame-unloads");
    await waitForNestedFrame(host, `${origin}/framed`);
    await removeNestedFrame(framed);
    const heldText = await Promise.race([
      pageHoldsUnsentText(framed),
      new Promise((resolve) => setTimeout(resolve, TEXT_CHECK_MS, "no answer")),
    ]);
    assert.equal(heldText, true, "The check for typed text waited for the removed frame.");
    recordCases("typed-text-is-found-without-an-answer-from-removed-frame");
    process.off("uncaughtException", recordUncaught);
    await runCauseEffect(host.close(framedTab));

    phase("restore-keeps-person-tab");
    await runCauseEffect(host.destroy());
    browser = undefined;
    const restored = new BrowserHost(window, join(fixtureRoot, "downloads"), statePath, idleOptions);
    browser = restored;
    await runCauseEffect(restored.restore(OWNERS));
    assert(isOpen(restored, personTab.id), "The tab that the person opened was not restored.");
    await stayOpen(restored, personTab.id, "A restored tab that the person opened closed.");
    recordCases("restored-person-tab-stays");
    assert(isOpen(restored, keptTab), "The tab that the agent kept was not restored.");
    await stayOpen(restored, keptTab, "A restored tab that the agent kept closed.");
    recordCases("restored-kept-tab-stays");
    await runCauseEffect(restored.destroy());
    browser = undefined;

    phase("tab-limit-makes-room");
    running.add(ROOM_THREAD_ID);
    const limited = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "room-tabs.json"), {
      agentChat,
      runningThreadIds: () => running,
      tabLimit: () => 2,
      tabSleep: { sweepMs: 100, awakeGraceMs: 10 * 60_000, freezeMs: 10 * 60_000, closeMs: 10 * 60_000, roomMs: 0 },
    });
    browser = limited;
    const first = await agentOpen(limited, ROOM_THREAD_ID, `${origin}/first`);
    const second = await agentOpen(limited, ROOM_THREAD_ID, `${origin}/second`);
    await call(limited, ROOM_THREAD_ID, "snapshot", { tabId: second, image: "never" });
    const third = await agentOpen(limited, ROOM_THREAD_ID, `${origin}/third`);
    assert(!isOpen(limited, first), "The least recently used tab stayed open at the tab limit.");
    assert(isOpen(limited, second) && isOpen(limited, third), "A recently used tab closed at the tab limit.");
    recordCases("tab-limit-closes-least-recent-tab", "tab-limit-opens-new-tab");
    const roomAnswer = await call(limited, ROOM_THREAD_ID, "snapshot", { tabId: first, image: "never" });
    assert.match(toolText(roomAnswer), /make room for a new tab/u, "The agent got no reason for the tab-limit close.");
    recordCases("agent-learns-tab-limit-close");
    const badOpen = await call(limited, ROOM_THREAD_ID, "open", { url: "ftp://example.invalid/file" });
    assert(!badOpen.success, "The fixture opened a tab with a URL that the browser refuses.");
    assert(isOpen(limited, second) && isOpen(limited, third), "A failed open closed a tab at the tab limit.");
    recordCases("failed-open-at-limit-keeps-tabs");
    await assert.rejects(
      runCauseEffect(limited.open(`${origin}/person-at-limit`, ROOM_THREAD_ID, AGENT_ID)),
      "A tab that the person opened at the limit closed a tab of a running chat.",
    );
    assert(isOpen(limited, second) && isOpen(limited, third), "A person's open closed a tab of a running chat.");
    recordCases("person-open-at-limit-keeps-running-chat-tabs");
    for (const tabId of [second, third]) {
      const draft = await call(limited, ROOM_THREAD_ID, "type", {
        tabId,
        target: { kind: "css", selector: "#draft" },
        text: "Keep me",
      });
      assert(draft.success, `The fixture could not type into a tab: ${toolText(draft)}`);
    }
    const refused = await call(limited, ROOM_THREAD_ID, "open", { url: `${origin}/fourth` });
    assert(!refused.success, "The tab limit closed a tab with typed text.");
    assert(isOpen(limited, second) && isOpen(limited, third), "A tab with typed text closed at the tab limit.");
    recordCases("tab-limit-keeps-tabs-with-typed-text");

    await writeFixtureReport(
      reportPath,
      passedReport({
        platform: process.platform,
        measurements,
        scope:
          "Owned hidden native process, temporary profile, and a loopback page. BrowserHost idle tab close with a short delay, the running chat check, tabs that the person opened, tabs that the agent kept, typed text, a removed frame that still unloads, the shown tab, restore, and the tab limit. No provider calls.",
      }),
    );
  } catch (error) {
    await reportFailure(reportPath, error, { measurements });
  } finally {
    phase("native-cleanup");
    await closeFixture(browser, window, server);
  }
}

function call(
  host: BrowserHost,
  threadId: string,
  tool: string,
  args: DynamicToolCallParams["arguments"],
): Promise<DynamicToolResult> {
  return runCauseEffect(host.handleDynamicTool({ ...toolParams(tool, args), threadId }));
}

async function agentOpen(host: BrowserHost, threadId: string, url: string, keep = false): Promise<string> {
  const result = await call(host, threadId, "open", keep ? { url, keep } : { url });
  assert(result.success, `The agent could not open ${url}: ${toolText(result)}`);
  return openedSchema.parse(parseBrowserToolText(toolText(result))).tabId;
}

function isOpen(host: BrowserHost, tabId: string): boolean {
  return host.listTabs().some((tab) => tab.id === tabId);
}

async function waitForNestedFrame(host: BrowserHost, url: string): Promise<WebContents> {
  const deadline = Date.now() + STATE_DEADLINE_MS;
  for (;;) {
    const contents = webContents.getAllWebContents().find((item) => item.getURL() === url && !item.isLoading());
    const frames: (Electron.WebFrameMain | null)[] = contents?.mainFrame.framesInSubtree ?? [];
    if (contents && !frames.includes(null) && frames.some((frame) => frame?.url.endsWith("/leaving"))) return contents;
    if (Date.now() >= deadline) throw new Error("The nested frame did not load.");
    await tabsChanged(host, Math.min(deadline, Date.now() + 50));
  }
}

async function removeNestedFrame(contents: WebContents, replacement = ""): Promise<void> {
  await contents.executeJavaScript(
    `document.getElementById("slot").outerHTML = ${JSON.stringify(replacement)}; undefined`,
  );
  const frames: (Electron.WebFrameMain | null)[] = contents.mainFrame.framesInSubtree;
  assert(frames.includes(null), "Electron gave no null frame, so this case does not test the removed frame.");
}

async function waitForPopup(host: BrowserHost, openerTabId: string): Promise<string> {
  const deadline = Date.now() + STATE_DEADLINE_MS;
  for (;;) {
    const popup = host.listTabs().find((tab) => tab.openerTabId === openerTabId);
    if (popup) return popup.id;
    if (Date.now() >= deadline) throw new Error("The popup tab did not open.");
    await tabsChanged(host, Math.min(deadline, Date.now() + 250));
  }
}

function tabsChanged(host: BrowserHost, untilMs: number): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(finish, Math.max(0, untilMs - Date.now()));
    const stop = host.onChanged(finish);
  });
}

async function waitForClosed(host: BrowserHost, tabId: string, message: string): Promise<void> {
  const deadline = Date.now() + STATE_DEADLINE_MS;
  while (isOpen(host, tabId)) {
    if (Date.now() >= deadline) throw new Error(message);
    await tabsChanged(host, Math.min(deadline, Date.now() + 250));
  }
}

async function stayOpen(host: BrowserHost, tabId: string, message: string): Promise<void> {
  const until = Date.now() + KEPT_WINDOW_MS;
  while (Date.now() < until) {
    assert(isOpen(host, tabId), message);
    await tabsChanged(host, Math.min(until, Date.now() + 250));
  }
  assert(isOpen(host, tabId), message);
}
