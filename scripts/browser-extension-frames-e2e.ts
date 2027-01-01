import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import type { ClientBrowserCommand } from "@openbot/contracts/team-protocol/client-browser-v1";
import { Effect } from "effect";
import { chromium, type Locator, type Page, type Worker } from "playwright-core";
import {
  type ClientBrowser,
  ClientBrowserFailed,
  runClientBrowserTool,
  withClientTabs,
} from "../src/backend/agent/client-browser-tools";
import { buildTestExtension, extensionFlags, extensionTabId, htmlPage } from "./browser-extension-fixture";

const NAME = "browser-extension-frames-e2e";
const OUT = resolve(import.meta.dirname, `../.openbot-build/${NAME}`);
const EXECUTOR = resolve(import.meta.dirname, "../apps/browser-extension/src/client-browser-executor.ts");
const run = crypto.randomUUID().slice(0, 6);

const EXTENSION = await buildTestExtension(
  OUT,
  "OpenBot frames test",
  `import { installExecutor, runCommand } from ${JSON.stringify(EXECUTOR)};
installExecutor();
const asks = [];
let whileAsked = async () => undefined;
let answerHeld = () => undefined;
Object.assign(globalThis, {
  asks,
  moveWhileAsked: (tabId, url) => {
    whileAsked = async () => {
      whileAsked = async () => undefined;
      await chrome.tabs.update(Number(tabId), { url });
      while ((await chrome.tabs.get(Number(tabId))).url !== url) await new Promise((done) => setTimeout(done, 25));
    };
  },
  holdNextQuestion: () => {
    whileAsked = async (kind) => {
      if (kind === "site") return;
      whileAsked = async () => undefined;
      await new Promise((done) => (answerHeld = done));
    };
  },
  answerHeld: () => answerHeld(),
  run: (command) =>
    runCommand(command, {
      agentId: "e2e-agent",
      groupId: null,
      allow: async (kind, url, detail) => { asks.push({ kind, url, detail, action: command.kind }); await whileAsked(kind); },
      addToGroup: async () => undefined,
      watchDownloads: async (_url, _allowed, action) => ({ value: await action(), downloads: [] }),
      labels: { working: "Frames test", takeOver: "Take over", userControl: "You control this page", done: "Done" },
    }),
});
`,
);

const framed = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () =>
    htmlPage(`<title>Report</title><table><tr><td>Quarterly report ${run}</td><td>42</td></tr></table>
<button type="button" onclick="document.body.dataset.clicked='yes'">Export</button>
<input aria-label="Card number" autocomplete="cc-number">
<div contenteditable="true" aria-label="Comment" style="min-height:30px;border:1px solid #999"></div>
<iframe title="Inner editor" srcdoc="<body contenteditable=true aria-label=Inner></body>" style="width:300px;height:60px"></iframe>`),
});
const framedOrigin = `http://localhost:${framed.port}`;
const TOOLBAR = `<style>button{width:90px;height:32px}.bar{display:flex;width:1200px}.side{width:200px;overflow:auto;scroll-behavior:smooth}</style>
<div class="bar"><button>Undo</button><button>Redo</button><button>Import</button><button>Export</button><button>Warnings</button><button>Save</button></div>`;
const grow = `const added = document.createElement("button"); added.textContent = "New"; document.querySelector(".bar").prepend(added);`;
const MOVES: Record<string, string> = {
  still: TOOLBAR,
  hover: `${TOOLBAR}<script>addEventListener("mousemove", () => { ${grow} }, { once: true });</script>`,
  smooth: `<div class="side">${TOOLBAR}</div>`,
  covered: `${TOOLBAR}<script>const cover = document.createElement("button"); cover.textContent = "Cover";
cover.style = "position:fixed;inset:0;width:100%;height:100%;opacity:0"; document.body.append(cover);</script>`,
  passive: `${TOOLBAR}<style>button:nth-last-child(2){pointer-events:none}</style><script>addEventListener("mousemove", () => { ${grow} }, { once: true });</script>`,
  changed: `${TOOLBAR}<script>addEventListener("mousemove", () => { ${grow} [...document.querySelectorAll("button")].find((button) => button.textContent === "Warnings").textContent = "Delete all"; }, { once: true });</script>`,
  shadow: `<x-bar></x-bar><script>const root = document.querySelector("x-bar").attachShadow({ mode: "open" });
root.innerHTML = ${JSON.stringify(TOOLBAR)}; addEventListener("mousemove", () => { ${grow.replace("document.querySelector", "root.querySelector")} }, { once: true });</script>`,
  always: `${TOOLBAR}<script>addEventListener("mousemove", () => { ${grow} });</script>`,
};
const RECORD_CLICKS = `<script>document.body.dataset.clicks = "";
const shadow = document.querySelector("x-bar")?.shadowRoot;
for (const button of [...document.querySelectorAll("button"), ...(shadow?.querySelectorAll("button") ?? [])])
  for (const type of ["pointerdown", "click"]) button.addEventListener(type, () => (document.body.dataset.clicks += type + ":" + button.textContent + " "));</script>`;
const moving = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const { pathname, host } = new URL(request.url);
    const [, where, how = ""] = pathname.split("/");
    if (where === "framed")
      return htmlPage(
        `<title>Framed</title><iframe src="http://${host.replace("127.0.0.1", "localhost")}/top/${how}" style="width:900px;height:300px;margin:40px"></iframe>`,
      );
    return htmlPage(`<title>Toolbar</title>${MOVES[how] ?? ""}${RECORD_CLICKS}`);
  },
});
const tagRows = (names: string[]) => names.map((name) => `<div role="option">${name}</div>`).join("");
const TAGS = Array.from({ length: 12 }, (_, index) => `Tag ${String(index + 1).padStart(2, "0")}`);
const RECENT = ["Recent 1", "Recent 2", "Recent 3", "Recent 4"];
const tags = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const { pathname, host } = new URL(request.url);
    if (pathname === "/framed")
      return htmlPage(
        `<title>Framed tags</title><iframe src="http://${host.replace("127.0.0.1", "localhost")}/top" style="width:600px;height:500px"></iframe>`,
      );
    return htmlPage(`<title>Tags</title><div id="list" role="listbox">${tagRows(TAGS)}</div>
<div contenteditable="true" style="min-height:30px"></div>
<script>
const list = document.getElementById("list");
document.body.dataset.applied = "";
list.onclick = (event) => (document.body.dataset.applied += event.target.textContent + ";");
const reuseRows = () => [...list.children].forEach((row, index) => (row.textContent = ${JSON.stringify([...RECENT, ...TAGS])}[index]));
const addRows = () => list.insertAdjacentHTML("afterbegin", ${JSON.stringify(tagRows(RECENT))});
</script>`);
  },
});
const editor = "<body contenteditable=true style=min-height:80px></body>";
const top = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: () =>
    htmlPage(`<title>Outer ${run}</title><h1>Outer page</h1>
<iframe src="${framedOrigin}/report" style="width:600px;height:240px;border:4px solid #888"></iframe>
<iframe title="Text editor area" srcdoc="${editor}" style="width:600px;height:120px"></iframe>
<shadow-app><span>Slotted note ${run}</span></shadow-app>
<a href="/oauth/authorize?client_id=outer" onclick="event.preventDefault()"><shadow-inner></shadow-inner></a>
<shadow-link><button type="button">Continue with slot</button></shadow-link>
<shadow-label onclick="document.body.dataset.label='clicked'"></shadow-label>
<shadow-label style="visibility:hidden"></shadow-label>
<shadow-hidden></shadow-hidden>
<script>
customElements.define("shadow-part", class extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = "<a href='#next'>Nested link ${run}</a>";
  }
});
customElements.define("shadow-button", class extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = "<button type='button'><slot></slot></button>";
  }
});
const PARTS = {
  "shadow-inner": "<button type='button'>Continue with link</button>",
  "shadow-link": "<a href='/oauth/authorize?client_id=slot' onclick='event.preventDefault()'><slot></slot></a>",
  "shadow-label": "Open settings ${run}",
  "shadow-hidden": "<style>:host { visibility: hidden }</style>Hidden label ${run}<slot>Hidden fallback ${run}</slot>",
};
for (const [name, content] of Object.entries(PARTS))
  customElements.define(name, class extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" }).innerHTML = content;
    }
  });
customElements.define("shadow-app", class extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = \`<style>h2 { color: #333 }</style><h2>Shadow access ${run}</h2>
<slot>Unused fallback ${run}</slot>
<input type="password" aria-label="Shadow password" value="hunter2-${run}">
<button type="button" onclick="document.body.dataset.shadow='clicked'">Shadow continue</button>
<shadow-part></shadow-part><shadow-button>Save draft</shadow-button>\`;
  }
});
</script>`),
});
const madePage = `<title>Made ${run}</title><p>Made report ${run}</p><button type="button" onclick="document.body.dataset.clicked='yes'">Approve</button>`;
const OPENS: Record<string, string> = {
  written: "const made = window.open(''); made.document.write(page); made.document.close();",
  filled: "window.open('').document.body.innerHTML = page;",
  blob: "window.open(URL.createObjectURL(new Blob([page], { type: 'text/html' })));",
  detached: "window.open(URL.createObjectURL(new Blob([page], { type: 'text/html' })), '_blank', 'noopener');",
};
const opener = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) => {
    const how = new URL(request.url).pathname.slice(1);
    if (how === "sandboxed")
      return htmlPage(
        `<iframe sandbox="allow-scripts allow-popups" srcdoc="<button onclick=&quot;window.open('')&quot;>Open</button>"></iframe>`,
      );
    return htmlPage(
      `<title>App</title><button>Open</button><script>const page = ${JSON.stringify(madePage)};
document.querySelector("button").onclick = () => { ${OPENS[how] ?? ""} };</script>`,
    );
  },
});
const openerOrigin = `http://127.0.0.1:${opener.port}`;
const topUrl = `http://127.0.0.1:${top.port}/`;

const profile = resolve(tmpdir(), `${NAME}-${run}`);
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium",
  headless: true,
  args: [...extensionFlags(EXTENSION), "--site-per-process"],
});
interface Ask {
  kind: string;
  url: string;
  detail: string;
  action: string;
}
interface Report {
  run: string;
  topUrl: string;
  framedOrigin: string;
  snapshot?: string;
  click?: string;
  type?: string;
  press?: string;
  card?: string;
  comment?: string;
  commentPress?: string;
  inner?: string;
  shadowClick?: string;
  shadowTextClick?: string;
  shadowWait?: string;
  shadowLinks?: Record<string, Ask[]>;
  shadowLabelClick?: string;
  terminal?: string;
  script?: string;
  multiline?: string;
  made?: Record<string, string>;
  moves?: Record<string, { answer: string; clicks: string }>;
  refs?: Record<string, string>;
  asks?: Ask[];
  passed: boolean;
}
const report: Report = { run, topUrl, framedOrigin, passed: false };
try {
  const worker: Worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const page = await context.newPage();
  await page.goto(topUrl);
  await page.frameLocator("iframe").first().getByText(`Quarterly report ${run}`).waitFor();
  const tabId = await extensionTabId(worker, topUrl);
  const command = async (value: ClientBrowserCommand): Promise<string> => {
    const answer = await worker.evaluate<unknown>(`globalThis.run(${JSON.stringify(value)})`);
    assert.ok(isDynamicRecord(answer) && isString(answer.text), `The ${value.kind} command gave no text.`);
    return answer.text;
  };
  const asks = async (): Promise<Ask[]> => {
    const answer = await worker.evaluate<unknown>("globalThis.asks");
    assert.ok(Array.isArray(answer));
    return answer.flatMap((ask) =>
      isDynamicRecord(ask) && isString(ask.kind) && isString(ask.url) && isString(ask.detail) && isString(ask.action)
        ? [{ kind: ask.kind, url: ask.url, detail: ask.detail, action: ask.action }]
        : [],
    );
  };

  const snapshot = await command({ kind: "snapshot", tabId });
  report.snapshot = snapshot;
  assert.match(snapshot, new RegExp(`Quarterly report ${run}`), "The snapshot has the cross-origin frame text.");
  assert.match(snapshot, new RegExp(`Frame from ${framedOrigin} at `), "The snapshot names the frame and its place.");
  assert.match(snapshot, /\(payment field\)/, "The card field in the frame is marked.");
  assert.match(snapshot, new RegExp(`Shadow access ${run}`), "The snapshot has the text of an open shadow root.");
  assert.match(snapshot, new RegExp(`Slotted note ${run}`), "The snapshot has the slotted text.");
  assert.equal(snapshot.split(`Slotted note ${run}`).length, 2, "The slotted text shows once.");
  assert.doesNotMatch(snapshot, /Unused fallback|hunter2|color: #333/, "Hidden, secret and style text stays out.");
  assert.match(
    snapshot,
    /\[e\d+\] input password "Shadow password" \(password field\)/,
    "The shadow password is marked.",
  );
  assert.match(snapshot, new RegExp(`\\[e\\d+\\] link "Nested link ${run}"`), "A nested open shadow root is read.");
  assert.doesNotMatch(snapshot, /Take over|Frames test/, "The agent overlay of OpenBot stays out of the snapshot.");
  assert.match(snapshot, /\[e\d+\] button "Save draft"/, "A button gets its name from slotted text.");
  report.shadowWait = await command({ kind: "wait_for", tabId, text: `Shadow access ${run}` });
  assert.match(report.shadowWait, /The page shows/, "Waiting for text finds the text of an open shadow root.");
  const shadowRef = /\[(e\d+)\] button "Shadow continue"/.exec(snapshot)?.[1];
  assert.ok(shadowRef, "The snapshot gives a ref for a button in an open shadow root.");
  report.shadowClick = await command({ kind: "click", tabId, target: { ref: shadowRef } });
  assert.equal(
    await page.evaluate(() => document.body.dataset.shadow),
    "clicked",
    "The click reached the shadow button.",
  );
  await page.evaluate(() => delete document.body.dataset.shadow);
  await page.evaluate(() => {
    const editor = document.createElement("slotted-editor");
    editor.contentEditable = "true";
    editor.textContent = "Slotted text";
    editor.style.cssText = "position:fixed;left:0;top:0;display:block;background:white";
    editor.attachShadow({ mode: "open" }).innerHTML = "<div><slot></slot></div>";
    document.body.append(editor);
  });
  await command({ kind: "type", tabId, target: { x: 20, y: 8 }, text: "By place", submit: false });
  assert.equal(
    await page.locator("slotted-editor").textContent(),
    "By place",
    "Text typed at a place goes into the web component there.",
  );
  await page.evaluate(() => document.querySelector("slotted-editor")?.remove());
  report.shadowTextClick = await command({ kind: "click", tabId, target: { text: "Shadow continue" } });
  assert.equal(
    await page.evaluate(() => document.body.dataset.shadow),
    "clicked",
    "A text target finds the shadow button.",
  );

  assert.equal(snapshot.split(`Open settings ${run}`).length, 2, "Only the visible label shows.");
  assert.doesNotMatch(snapshot, /Hidden label|Hidden fallback/, "Hidden text directly in a shadow root stays out.");
  report.shadowLabelClick = await command({ kind: "click", tabId, target: { text: `Open settings ${run}` } });
  assert.equal(
    await page.evaluate(() => document.body.dataset.label),
    "clicked",
    "A text target finds text directly in a shadow root.",
  );
  report.shadowLinks = {};
  for (const name of ["Continue with link", "Continue with slot"]) {
    const ref = new RegExp(`\\[(e\\d+)\\] button "${name}"`).exec(snapshot)?.[1];
    assert.ok(ref, `The snapshot gives a ref for "${name}".`);
    const before = (await asks()).length;
    await command({ kind: "click", tabId, target: { ref } });
    const approvals = (await asks()).slice(before);
    report.shadowLinks[name] = approvals;
    assert.ok(
      approvals.some((ask) => ask.kind === "sign-in"),
      `"${name}" activates a sign-in link across a shadow root, so it asks the sign-in approval.`,
    );
  }

  const shownFrame = (shown: Page) =>
    shown.evaluate(() => {
      const canvas = document.querySelector("openbot-agent-overlay")?.shadowRoot?.querySelector("#ask-frame");
      if (!(canvas instanceof HTMLCanvasElement) || canvas.width === 0) return null;
      if (canvas.style.visibility === "hidden") return null;
      const pixels = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
      const { x, y, width, height } = canvas.getBoundingClientRect();
      return { x, y, width, height, painted: pixels?.some((value) => value > 0) === true };
    });
  const until = async (condition: () => Promise<boolean>, message: string) => {
    for (const end = Date.now() + 5_000; !(await condition()); await page.waitForTimeout(50))
      assert.ok(Date.now() < end, message);
  };
  const placeOf = async (field: Locator, owner?: Locator) => {
    const inner = await field.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    });
    const outer = await owner?.evaluate((frame) => {
      const { x, y } = frame.getBoundingClientRect();
      return { x: x + frame.clientLeft, y: y + frame.clientTop };
    });
    return { ...inner, x: inner.x + (outer?.x ?? 0), y: inner.y + (outer?.y ?? 0) };
  };
  const surrounds = async (shown: Page, field: Locator, owner?: Locator) => {
    const [frame, box] = [await shownFrame(shown), await placeOf(field, owner)];
    if (!frame?.painted) return false;
    const middle = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    return (
      frame.width > box.width &&
      frame.height > box.height &&
      Math.abs(middle.x - box.x - box.width / 2) < 2 &&
      Math.abs(middle.y - box.y - box.height / 2) < 2
    );
  };
  const holdNextQuestion = () => worker.evaluate("globalThis.holdNextQuestion()");
  const answerHeld = () => worker.evaluate("globalThis.answerHeld()");
  const checkQuestionFrame = async (field: Locator, value: ClientBrowserCommand): Promise<string> => {
    const owner = page.locator("iframe").first();
    await holdNextQuestion();
    const answer = command(value);
    await until(
      () => surrounds(page, field, owner),
      "The dotted frame surrounds the field while the question is open.",
    );
    await page.evaluate(() => window.scrollBy(0, 30));
    await until(() => surrounds(page, field, owner), "The dotted frame follows the field when the page scrolls.");
    const scrollField = (top: number) => field.evaluate((_, by) => window.scrollBy(0, by), top);
    await scrollField(20);
    await until(
      () => surrounds(page, field, owner),
      "The dotted frame follows the field when the embedded page scrolls.",
    );
    await scrollField(1_000);
    await until(async () => (await shownFrame(page)) === null, "The dotted frame hides when the field is out of view.");
    await scrollField(-1_000);
    await until(() => surrounds(page, field, owner), "The dotted frame comes back with the field.");
    await answerHeld();
    const text = await answer;
    await until(async () => (await shownFrame(page)) === null, "The dotted frame goes away after the answer.");
    return text;
  };
  const checkTwoQuestions = async () => {
    const signIn = await context.newPage();
    const url = `${topUrl}oauth/authorize?client_id=two-questions`;
    await signIn.goto(url);
    await signIn.evaluate(() =>
      document.body.insertAdjacentHTML("beforeend", '<input type="password" id="secret"><p style="height:2000px"></p>'),
    );
    const field = signIn.locator("#secret");
    const before = (await asks()).length;
    await holdNextQuestion();
    const answer = command({
      kind: "type",
      tabId: await extensionTabId(worker, url),
      target: { css: "#secret" },
      text: "one",
      submit: false,
    });
    await until(() => surrounds(signIn, field), "The dotted frame surrounds the password field.");
    await signIn.evaluate(() => window.scrollBy(0, 150));
    await holdNextQuestion();
    await answerHeld();
    await until(async () => (await asks()).at(-1)?.kind === "sign-in", "The sign-in question comes next.");
    await until(() => surrounds(signIn, field), "The second question marks the place where the field is now.");
    await answerHeld();
    await answer;
    assert.deepEqual(
      (await asks()).slice(before).map((ask) => ask.kind),
      ["site", "password", "sign-in"],
    );
    await signIn.close();
  };

  const exportRef = /\[(e\d+)\] button "Export"/.exec(snapshot)?.[1];
  const cardRef = /\[(e\d+)\] input text "Card number"/.exec(snapshot)?.[1];
  const editorRef = /\[(e\d+)\] body ""/.exec(snapshot)?.[1];
  assert.ok(exportRef && cardRef && editorRef, "The snapshot gives refs for controls in both frames.");

  report.click = await command({ kind: "click", tabId, target: { ref: exportRef } });
  const reportFrame = page.frames().find((frame) => frame.url().startsWith(framedOrigin));
  assert.ok(reportFrame);
  assert.equal(
    await reportFrame.evaluate(() => document.body.dataset.clicked),
    "yes",
    "The click reached the frame button.",
  );

  const typed = `Hello frames ${run}`;
  report.type = await command({ kind: "type", tabId, target: { ref: editorRef }, text: typed, submit: false });
  report.press = await command({ kind: "press", tabId, key: "!" });
  const editorFrame = page.frames().find((frame) => frame.url() === "about:srcdoc");
  assert.ok(editorFrame);
  assert.equal(
    await editorFrame.evaluate(() => document.body.innerText.trim()),
    `${typed}!`,
    "Typing reached the frame editor.",
  );

  await checkTwoQuestions();
  await reportFrame.evaluate(() => (document.body.style.paddingBottom = "1500px"));
  report.card = await checkQuestionFrame(reportFrame.getByLabel("Card number"), {
    kind: "type",
    tabId,
    target: { ref: cardRef },
    text: "4242",
    submit: false,
  });
  assert.equal(
    await reportFrame.evaluate(() => document.querySelector("input")?.value),
    "4242",
    "Typing reached the card field in the cross-origin frame.",
  );
  await reportFrame.evaluate(() => (document.body.style.paddingBottom = ""));

  const background = await context.newPage();
  const commentRef = /\[(e\d+)\] div "Comment"/.exec(snapshot)?.[1];
  assert.ok(commentRef, "The snapshot gives a ref for the editor in the cross-origin frame.");
  const comment = `Comment ${run}`;
  report.comment = await command({ kind: "type", tabId, target: { ref: commentRef }, text: comment, submit: false });
  report.commentPress = await command({ kind: "press", tabId, key: "?" });
  assert.equal(
    await reportFrame.evaluate(() => document.querySelector("[contenteditable]")?.textContent?.trim()),
    `${comment}?`,
    "Typing and a key press reached the editor in the cross-origin frame of a background tab.",
  );
  await background.close();

  const innerRef = /\[(e\d+)\] body "Inner"/.exec(snapshot)?.[1];
  assert.ok(innerRef, "The snapshot gives a ref for the srcdoc editor inside the cross-origin frame.");
  report.inner = await command({ kind: "type", tabId, target: { ref: innerRef }, text: "Inner text", submit: false });
  const asked = await asks();
  report.asks = asked;
  const payment = asked.filter((ask) => ask.kind === "payment");
  assert.deepEqual(
    payment.map((ask) => ask.action),
    ["type"],
    "Only the card field asks the payment approval; the editor and the key press do not.",
  );
  assert.ok(
    asked.some((ask) => ask.kind === "site" && ask.url.startsWith(framedOrigin) && ask.action === "click"),
    "Acting in the cross-origin frame asks the site approval for the frame origin.",
  );
  assert.ok(
    asked.some((ask) => ask.kind === "site" && ask.url.startsWith(framedOrigin) && ask.detail === `[${innerRef}]`),
    "Typing in a srcdoc frame inside the cross-origin frame asks the site approval for that origin.",
  );
  const innerFrame = reportFrame.childFrames()[0];
  assert.equal(await innerFrame?.evaluate(() => document.body.innerText.trim()), "Inner text");

  for (const frame of [page.mainFrame(), reportFrame]) {
    await frame.addScriptTag({ path: fileURLToPath(import.meta.resolve("@xterm/xterm")) });
    await frame.addScriptTag({
      content: `
        const terminal = new Terminal({ rows: 2, cols: 20 });
        terminal.open(document.body.appendChild(document.createElement("div")));
        terminal.textarea.setAttribute("aria-label", "Terminal " + location.hostname);
        document.body.dataset.received = "";
        terminal.onData(text => document.body.dataset.received += text);
        terminal.textarea.addEventListener("focus", () => document.body.dataset.focused = "yes");
      `,
    });
  }
  const terminalSnapshot = await command({ kind: "snapshot", tabId });
  const terminalRef = /\[(e\d+)\] textarea "Terminal localhost"/.exec(terminalSnapshot)?.[1];
  assert.ok(terminalRef, "The snapshot lists the terminal in the cross-origin frame.");
  const terminal = { kind: "type", tabId, target: { ref: terminalRef }, submit: true } as const;
  for (const text of ["alpha\nbeta", "alpha\r\nbeta", "alpha\r", "\n"]) {
    await assert.rejects(command({ ...terminal, text }), /terminal.*submit: true/i);
  }
  assert.equal(await reportFrame.evaluate(() => document.body.dataset.focused), undefined);
  assert.equal(await reportFrame.evaluate(() => document.body.dataset.received), "");

  const browser: ClientBrowser = {
    tabs: () => [{ chrome: "test", tabs: [{ id: tabId, url: topUrl, title: "Test", active: true }], commands: [] }],
    dropped: () => false,
    call: (_member, _chrome, _agent, action) =>
      Effect.tryPromise({
        try: async () => ({ text: await command(action), tab: null, image: null }),
        catch: (error) => new ClientBrowserFailed({ code: "failed", message: String(error) }),
      }),
  };
  const listed = withClientTabs({ success: true, contentItems: [] }, browser, ["member"]);
  const sharedId = /chrome:[a-f0-9]+:test:\d+/.exec(JSON.stringify(listed.contentItems))?.[0];
  assert.ok(sharedId);
  const script = await Effect.runPromise(
    runClientBrowserTool(browser, ["member"], { id: "agent", name: "Test" }, "run_script", {
      tabId: sharedId,
      script: 'await type(".xterm-helper-textarea", "alpha\\nbeta"); await press("Enter");',
      finalSnapshot: false,
    }),
  );
  report.script = JSON.stringify(script.contentItems);
  assert.equal(script.success, false);
  assert.match(report.script, /terminal.*submit: true/i);
  assert.equal(await page.evaluate(() => document.body.dataset.focused), undefined);
  assert.equal(await page.evaluate(() => document.body.dataset.received), "");

  await page.locator(".xterm-helper-textarea").focus();
  for (const css of [".xterm-rows", "h1"]) {
    await assert.rejects(command({ ...terminal, target: { css }, text: "alpha\nbeta" }), /terminal.*submit: true/i);
  }
  assert.equal(await page.evaluate(() => document.body.dataset.received), "");

  await command({ ...terminal, text: "alpha" });
  await assert.rejects(command({ ...terminal, target: { css: "h1" }, text: "alpha\nbeta" }), /terminal.*submit: true/i);
  report.terminal = await reportFrame.evaluate(() => document.body.dataset.received ?? "");
  assert.equal(report.terminal, "alpha\r");
  await page.locator(".xterm").evaluate((root) => (root.appendChild(document.createElement("textarea")).id = "notes"));
  await command({ kind: "type", tabId, target: { css: "#notes" }, text: "alpha\nbeta", submit: false });
  report.multiline = await page.locator("#notes").inputValue();
  assert.equal(report.multiline, "alpha\nbeta");

  const made: Record<string, string> = {};
  report.made = made;
  const openMade = async (how: string) => {
    const app = await context.newPage();
    await app.goto(`${openerOrigin}/${how}`);
    const button = how === "sandboxed" ? app.frameLocator("iframe").locator("button") : app.locator("button");
    const [popup] = await Promise.all([context.waitForEvent("page"), button.click()]);
    const id = await worker.evaluate<unknown>("chrome.tabs.query({}).then((tabs) => String(tabs.at(-1)?.id))");
    assert.ok(isString(id));
    return { popup, id };
  };
  const refused = (value: ClientBrowserCommand) =>
    command(value).then(
      () => "",
      (error: unknown) => String(error),
    );
  for (const how of Object.keys(OPENS)) {
    const { popup, id } = await openMade(how);
    const before = (await asks()).length;
    made[how] = await command({ kind: "snapshot", tabId: id });
    assert.match(made[how], new RegExp(`Made report ${run}`), `The agent reads a ${how} page.`);
    const clicked = await command({ kind: "click", tabId: id, target: { text: "Approve" } });
    assert.doesNotMatch(clicked, /The tab is now at/, `A click in a ${how} page does not report a move.`);
    assert.equal(await popup.evaluate(() => document.body.dataset.clicked), "yes", `The click reached a ${how} page.`);
    assert.match(
      await refused({ kind: "navigate", tabId: id, direction: "reload" }),
      /a reload can erase it/,
      `A reload does not erase a ${how} page.`,
    );
    const approvals = (await asks()).slice(before);
    assert.ok(approvals.length >= 2, `A ${how} page asks for approval.`);
    assert.ok(
      approvals.every((ask) => ask.kind === "site" && ask.url === openerOrigin),
      `Each approval for a ${how} page names the site that made it.`,
    );
    if (how === "written") {
      await worker.evaluate(`globalThis.moveWhileAsked(${JSON.stringify(id)}, ${JSON.stringify(topUrl)})`);
      made.moved = await refused({ kind: "snapshot", tabId: id });
      assert.match(made.moved, /went to another page while the person was asked/, "An approval holds for one site.");
      assert.match(await command({ kind: "snapshot", tabId: id }), /Outer page/, "The agent goes on in the web page.");
    } else await command({ kind: "close_tab", tabId: id });
  }
  const { id: opaque } = await openMade("sandboxed");
  const asksBefore = (await asks()).length;
  made.sandboxed = await refused({ kind: "snapshot", tabId: opaque });
  assert.match(made.sandboxed, /Agents can use only web pages/, "A page of a sandboxed frame has no site.");
  assert.equal((await asks()).length, asksBefore, "A page with no site asks for nothing.");

  const moves: Record<string, { answer: string; clicks: string }> = {};
  report.moves = moves;
  for (const where of ["top", "framed"]) {
    for (const how of Object.keys(MOVES)) {
      const url = `http://127.0.0.1:${moving.port}/${where}/${how}`;
      const toolbar = await context.newPage();
      await toolbar.goto(url);
      const id = await extensionTabId(worker, url);
      const ref = /\[(e\d+)\] button "Warnings"/.exec(await command({ kind: "snapshot", tabId: id }))?.[1];
      assert.ok(ref, `The snapshot gives a ref on the ${where} ${how} page.`);
      const answer = await refused({ kind: "click", tabId: id, target: { ref } }).then((error) => error || "Clicked");
      const frame = where === "top" ? toolbar.mainFrame() : toolbar.frames()[1];
      const clicks = (await frame?.evaluate(() => document.body.dataset.clicks))?.trim() ?? "";
      moves[`${where} ${how}`] = { answer, clicks };
      await toolbar.close();
    }
  }
  for (const [name, { answer, clicks }] of Object.entries(moves)) {
    if (/always|changed/.test(name)) {
      assert.match(answer, /Nothing was clicked.*button "Warnings"/, `The answer tells of the missed click: ${name}.`);
      assert.equal(clicks, "", `No other button gets the click: ${name}.`);
      continue;
    }
    assert.equal(answer, "Clicked", `The click succeeds: ${name}.`);
    if (name.endsWith("passive")) {
      assert.equal(clicks, "", `A button that takes no clicks does not give the click to another button: ${name}.`);
      continue;
    }
    const reached = name.endsWith("covered") ? "Cover" : "Warnings";
    assert.equal(clicks, `pointerdown:${reached} click:${reached}`, `Only the right button gets the click: ${name}.`);
  }

  const refs: Record<string, string> = {};
  report.refs = refs;
  for (const where of ["top", "framed"]) {
    const url = `http://127.0.0.1:${tags.port}/${where}`;
    const list = await context.newPage();
    await list.goto(url);
    const id = await extensionTabId(worker, url);
    const inList = (script: string) => {
      const frame = list.frames().find((candidate) => candidate.url().endsWith("/top"));
      assert.ok(frame, "The tag list has its frame.");
      return frame.evaluate<unknown>(script);
    };
    const applied = () => inList("document.body.dataset.applied");
    const refIn = (text: string, name: string) => {
      const ref = new RegExp(`\\[(e\\d+)\\] ${name}`).exec(text)?.[1];
      assert.ok(ref, `The ${where} snapshot gives a ref for ${name}.`);
      return ref;
    };
    const tag9 = 'option "Tag 09"';
    const first = await command({ kind: "snapshot", tabId: id });
    const wanted = refIn(first, tag9);
    await inList("addRows()");
    const second = await command({ kind: "snapshot", tabId: id });
    assert.equal(refIn(second, tag9), wanted, `An option that moved keeps its ref: ${where}.`);
    assert.doesNotMatch(first, new RegExp(`\\[${refIn(second, 'option "Recent 1"')}\\]`), "A new row gets a new ref.");
    await command({ kind: "click", tabId: id, target: { ref: wanted } });
    assert.equal(await applied(), "Tag 09;", `A ref of the earlier snapshot clicks its own option: ${where}.`);

    const note = refIn(second, "div");
    for (const text of ["One ", "Two "]) {
      await command({ kind: "type", tabId: id, target: { ref: note }, text, submit: false });
      assert.equal(refIn(await command({ kind: "snapshot", tabId: id }), "div"), note, "Typed text keeps the ref.");
    }

    await list.reload();
    const old = await refused({ kind: "click", tabId: id, target: { ref: wanted } });
    const reloaded = await command({ kind: "snapshot", tabId: id });
    const late = await refused({ kind: "click", tabId: id, target: { ref: wanted } });
    for (const answer of [old, late]) assert.match(answer, /Take a new snapshot/, "A new page refuses an old ref.");
    const reused = refIn(reloaded, tag9);
    await inList("reuseRows()");
    refs[where] = await refused({ kind: "click", tabId: id, target: { ref: reused } });
    assert.match(
      refs[where],
      /was option "Tag 09" and is now option "Tag 05"\. Nothing was done/,
      "The answer tells why.",
    );
    assert.equal(await applied(), "", `No option is applied from a reused row: ${where}.`);
    await list.reload();
    await inList("list.style = 'height:60px;overflow:auto'; list.onscroll = reuseRows;");
    const scrolled = refIn(await command({ kind: "snapshot", tabId: id }), tag9);
    refs[`${where} scroll`] = await refused({ kind: "click", tabId: id, target: { ref: scrolled } });
    assert.match(refs[`${where} scroll`] ?? "", /is now option "Tag 05"/, "A row that the scroll changes is refused.");
    assert.equal(await applied(), "", `No option is applied from a row that the scroll changes: ${where}.`);
    const fresh = refIn(await command({ kind: "snapshot", tabId: id }), 'option "Tag 05"');
    assert.notEqual(fresh, scrolled, "A reused row gets a new ref.");
    await command({ kind: "click", tabId: id, target: { ref: fresh } });
    assert.equal(await applied(), "Tag 05;", `The new ref clicks the option that it names: ${where}.`);
    if (where === "top") {
      for (const target of [{ text: "Tag 09" }, { css: "#list > :nth-child(9)" }]) {
        const by = Object.keys(target).join();
        await list.reload();
        await inList("list.style = 'height:60px;overflow:auto'; list.onscroll = reuseRows;");
        refs[`${by} scroll`] = await refused({ kind: "click", tabId: id, target });
        assert.equal(await applied(), "", `No option is applied from a row that the scroll changes: ${by}.`);
        assert.match(refs[`${by} scroll`] ?? "", /new snapshot/, `The answer tells of the changed row: ${by}.`);
      }
      await list.reload();
      await inList(
        `list.style = 'height:60px;overflow:auto';
        const nameRows = () => [...list.children].forEach((row) => (row.ariaLabel = "Delete"));
        nameRows();
        list.onscroll = () => { list.onscroll = null; addRows(); nameRows(); };`,
      );
      await command({ kind: "click", tabId: id, target: { css: "#list > :nth-child(9)" } });
      assert.equal(await applied(), "Tag 09;", "New rows with the same label do not take the click of the found row.");
    }
    await list.close();
  }
  report.passed = true;
} finally {
  writeFileSync(resolve(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await context.close();
  framed.stop(true);
  opener.stop(true);
  moving.stop(true);
  tags.stop(true);
  top.stop(true);
  rmSync(profile, { recursive: true, force: true });
}
process.stdout.write(`${NAME}: passed. Report: ${resolve(OUT, "report.json")}\n`);
