import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeImage, type WebContents, webContents } from "electron";
import { z } from "zod";
import type { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DynamicToolCallParams } from "../src/backend/protocol";
import { bitwardenLoginFixture, runBitwardenBrowserSmoke } from "./bitwarden-browser-smoke";
import { contentsAt, presentedContentsAt, secretCall } from "./browser-secret-fixture";
import { waitForPresentedFrame } from "./browser-smoke-frames";
import type { SecretPart } from "./browser-smoke-tasks";
import { writeJsonReport } from "./electron-fixture";

const FRAME_HOSTS = ["login.openbot.test", "login.other-site.test"];
const FRAME_PASSWORD = "fixture-frame-password-201938";
const HASH_PASSWORD = "fixture-hash-password-640283";
const HIDDEN_PASSWORD = "fixture-hidden-password-480317";

async function runFrameScenario(browser: BrowserHost): Promise<void> {
  const report: {
    vaultOrigin?: string;
    vaultFillable?: boolean;
    submission?: string;
    completed?: boolean;
    snapshotHasValue?: boolean;
    otherSiteRefused?: boolean;
  } = {};
  for (const path of ["framed", "framed-other"] as const) {
    const tab = await runCauseEffect(
      browser.open(`https://authentication.openbot.test/${path}`, "secret-thread", "secret-agent"),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const deadline = Date.now() + 10_000;
      let read = await runCauseEffect(browser.snapshot(tab.id));
      const element = (name: string) => read.elements.find((item) => item.name === name);
      while ((!element("Frame password") || !element("Frame sign in")) && Date.now() < deadline) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            contents.off("did-frame-finish-load", done);
            resolve();
          };
          const timer = setTimeout(done, Math.max(0, deadline - Date.now()));
          contents.once("did-frame-finish-load", done);
        });
        read = await runCauseEffect(browser.snapshot(tab.id));
      }
      const password = element("Frame password");
      const submit = element("Frame sign in");
      if (!password || !submit) throw new Error(`The ${path} snapshot does not show the frame's fields.`);
      const prepared = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `frame-${path}`, {
            tabId: tab.id,
            method: "password",
            targets: [{ kind: "ref", ref: password.ref, revision: read.revision }],
            submission: "click",
            submitTarget: { kind: "ref", ref: submit.ref, revision: read.revision },
          }),
        ),
      ).then(
        (handoff) => ({ handoff, error: null }),
        (error: unknown) => ({ handoff: null, error: error instanceof Error ? error.message : String(error) }),
      );
      if (path === "framed-other") {
        report.otherSiteRefused = prepared.error?.includes("frame of another site") === true;
        continue;
      }
      if (!prepared.handoff) throw new Error(`Secure fill refused the same-site frame: ${prepared.error}`);
      report.vaultOrigin = prepared.handoff.request.origin;
      report.vaultFillable = prepared.handoff.vaultFillable;
      report.submission = await runCauseEffect(prepared.handoff.submit(FRAME_PASSWORD, true));
      const after = await runCauseEffect(browser.snapshot(tab.id));
      report.completed = after.url.endsWith("/complete");
      report.snapshotHasValue = JSON.stringify(after).includes(FRAME_PASSWORD);
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  const passed =
    report.vaultOrigin === `https://${FRAME_HOSTS[0]}` &&
    report.vaultFillable === true &&
    report.submission === "submitted" &&
    report.completed === true &&
    report.snapshotHasValue === false &&
    report.otherSiteRefused === true;
  await writeJsonReport(".openbot-build/browser-secret-frame.json", {
    status: passed ? "passed" : "issues_found",
    ...report,
  });
  if (!passed) throw new Error(`Secure fill in a frame is wrong: ${JSON.stringify(report)}`);
}

function hashSignInPage(url: URL): string {
  const target = url.searchParams.get("target") ?? "";
  const separator = url.searchParams.get("part") === "query" ? "?" : "#";
  const send =
    target === "page"
      ? "location.href = address"
      : "const frame = document.createElement('iframe'); frame.style.display = 'none'; document.body.append(frame); frame.contentWindow.location.replace(address)";
  return `<!doctype html><body>
    <label>Password<input id="password" type="password"></label>
    <button id="sign-in" type="button" onclick="signIn()">Sign in</button><p id="answers"></p>
    <script>
    function signIn() {
      const message = encodeURIComponent(JSON.stringify({ password: document.querySelector('#password').value }));
      const address = 'https://${target === "page" ? "authentication.openbot.test" : target}${url.searchParams.get("part") === "redirect" ? "/hash-redirect" : "/hash-frame"}${separator}' + message;
      ${send};
    }
    addEventListener('message', (event) => { if (event.data === 'signed-in') document.querySelector('#answers').textContent += 'Signed in. '; });
    </script></body>`;
}

async function frameSignInStopped(contents: WebContents, redirected: boolean): Promise<boolean> {
  const stopped = new Promise<boolean>((resolve) => {
    const settle = (event: { defaultPrevented: boolean }) => setImmediate(() => resolve(event.defaultPrevented));
    if (redirected) contents.once("will-redirect", settle);
    else contents.once("will-frame-navigate", settle);
  });
  await contents.mainFrame.executeJavaScript(
    `document.querySelector('#password').value = ${JSON.stringify(HASH_PASSWORD)}; signIn()`,
    true,
  );
  return stopped;
}

async function runHashSignInScenario(browser: BrowserHost): Promise<void> {
  const cases: { name: string; outcome: string; laterStopped: boolean; signIns: number; passed: boolean }[] = [];
  const [sameSite, otherSite] = FRAME_HOSTS;
  for (const { name, target, part, signsIn } of [
    { name: "same-site-frame-hash", target: sameSite, part: "hash", signsIn: true },
    { name: "same-site-frame-query", target: sameSite, part: "query", signsIn: false },
    { name: "other-site-frame-hash", target: otherSite, part: "hash", signsIn: false },
    { name: "same-site-frame-redirects-to-other-site", target: sameSite, part: "redirect", signsIn: false },
    { name: "main-page-hash", target: "page", part: "hash", signsIn: false },
    { name: "agent-scripted-frame-site", target: sameSite, part: "hash", signsIn: false },
  ]) {
    const scripted =
      name === "agent-scripted-frame-site"
        ? await runCauseEffect(browser.open(`https://${sameSite}/hash-frame`, "secret-thread", "secret-agent"))
        : undefined;
    if (scripted)
      await runCauseEffect(
        browser.handleDynamicTool(
          secretCall("evaluate", `hash-script-${name}`, { tabId: scripted.id, expression: "1" }),
        ),
      );
    const tab = await runCauseEffect(
      browser.open(
        `https://authentication.openbot.test/hash-sign-in?target=${target}&part=${part}`,
        "secret-thread",
        "secret-agent",
      ),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const prepared = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `hash-${name}`, {
            tabId: tab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#sign-in" },
          }),
        ),
      );
      const outcome = await runCauseEffect(prepared.submit(HASH_PASSWORD, true));
      const laterStopped =
        target === "page" ? contents.getURL() === tab.url : await frameSignInStopped(contents, part === "redirect");
      const answers = z
        .string()
        .parse(
          await contents.mainFrame.executeJavaScript(
            `new Promise((resolve) => { const answers = document.querySelector('#answers'); const done = () => answers.textContent.split('Signed in.').length > 2; if (${!signsIn} || done()) resolve(answers.textContent); else { const seen = new MutationObserver(() => { if (done()) resolve(answers.textContent); }); seen.observe(answers, { childList: true }); setTimeout(() => resolve(answers.textContent), 10000); } })`,
            true,
          ),
        );
      const snapshot = JSON.stringify(await runCauseEffect(browser.snapshot(tab.id)));
      const signIns = answers.split("Signed in.").length - 1;
      const snapshotHasValue = snapshot.includes(HASH_PASSWORD);
      cases.push({
        name,
        outcome,
        laterStopped,
        signIns,
        passed:
          (signsIn ? outcome === "submitted" : outcome === "address-blocked") &&
          laterStopped === !signsIn &&
          signIns === (signsIn ? 2 : 0) &&
          !snapshotHasValue,
      });
    } finally {
      await runCauseEffect(browser.close(tab.id));
      if (scripted) await runCauseEffect(browser.close(scripted.id));
    }
  }
  const passed = cases.every((item) => item.passed);
  await writeJsonReport(".openbot-build/browser-secret-hash-sign-in.json", {
    status: passed ? "passed" : "issues_found",
    cases,
  });
  if (!passed) throw new Error(`A sign-in with the password after # is wrong: ${JSON.stringify(cases)}`);
}

async function failedFillEndsView(browser: BrowserHost, liveViewContents: WebContents): Promise<string | null> {
  const tab = await runCauseEffect(
    browser.open("https://authentication.openbot.test/long-form", "secret-thread", "secret-agent"),
  );
  try {
    const contents = webContents
      .getAllWebContents()
      .find((item) => item !== liveViewContents && item.getURL() === tab.url);
    if (!contents) throw new Error("Missing failed fill live view fixture.");
    let ended: (reason: string) => void = () => {};
    const viewEnded = new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 20_000);
      ended = (reason) => {
        clearTimeout(timer);
        resolve(reason);
      };
    });
    const stopView = await runCauseEffect(
      browser.startView(
        tab.id,
        () => {},
        (reason) => ended(reason),
      ),
    );
    try {
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", "live-view-failed-fill", {
            tabId: tab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "on_input",
          }),
        ),
      );
      await contents.executeJavaScript("document.querySelector('#password').id = 'rendered-again'", true);
      await runCauseEffect(handoff.submit("fixture-password-337120", false)).catch(() => undefined);
      return await viewEnded;
    } finally {
      await runCauseEffect(stopView());
    }
  } finally {
    await runCauseEffect(browser.close(tab.id));
  }
}

const STUCK_SUBMIT_ENDINGS = ["reload", "done", "view"] as const;

function settlesWithin(work: Promise<unknown>, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    void work.then(
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      () => {
        clearTimeout(timer);
        resolve(false);
      },
    );
  });
}

async function runStuckSubmitScenario(browser: BrowserHost): Promise<void> {
  const results: Record<string, { passed: boolean; [detail: string]: boolean | number | string }> = {};
  for (const ending of STUCK_SUBMIT_ENDINGS) {
    const existingIds = new Set(webContents.getAllWebContents().map((contents) => contents.id));
    const tab = await runCauseEffect(
      browser.open("https://authentication.openbot.test/hangs-on-submit", "secret-thread", "secret-agent"),
    );
    try {
      await runCauseEffect(browser.activate(tab.id));
      const contents = webContents
        .getAllWebContents()
        .find((item) => !existingIds.has(item.id) && item.getURL() === tab.url);
      if (!contents) throw new Error("Missing stuck sign-in fixture.");
      await waitForPresentedFrame(contents);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `stuck-submit-${ending}`, {
            tabId: tab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#sign-in" },
          }),
        ),
      );
      const failure = await runCauseEffect(handoff.submit("fixture-password-902114", true)).then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      await runCauseEffect(browser.beginTakeover(tab.id));
      const title = () => browser.listTabs().find((item) => item.id === tab.id)?.title;
      const protectedAtTakeover = title() === "Secure authentication";
      const started = Date.now();
      let frames = 0;
      let finished = true;
      if (ending === "reload") finished = await settlesWithin(runCauseEffect(browser.reload(tab.id)), 30_000);
      else if (ending === "done") browser.endTakeover(tab.id, true);
      else {
        const view = runCauseEffect(
          browser.startView(tab.id, () => {
            frames += 1;
          }),
        );
        finished = await settlesWithin(view, 30_000);
        if (finished) {
          const deadline = Date.now() + 10_000;
          while (frames === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
          await runCauseEffect((await view)());
        }
      }
      const deadline = Date.now() + 30_000;
      while (title() === "Secure authentication" && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 50));
      const released = title() !== "Secure authentication";
      const recoveryMs = Date.now() - started;
      if (ending !== "done") browser.endTakeover(tab.id, true);
      const snapshot = await runCauseEffect(browser.snapshot(tab.id)).then(
        (read) => read,
        () => null,
      );
      const snapshotWorks = snapshot !== null;
      const reloadedFixture = snapshot?.url.endsWith("/hangs-on-submit") === true && title() === "Stuck sign in";
      const timedOut = failure.includes("Authentication submission timed out");
      results[ending] = {
        passed:
          timedOut &&
          protectedAtTakeover &&
          finished &&
          released &&
          snapshotWorks &&
          reloadedFixture &&
          (ending !== "view" || frames > 0),
        timedOut,
        protectedAtTakeover,
        finished,
        released,
        reloadedFixture,
        snapshotWorks,
        frames,
        recoveryMs,
      };
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  const report = {
    status: Object.values(results).every((result) => result.passed) ? "passed" : "issues_found",
    ...results,
  };
  await writeJsonReport(".openbot-build/browser-secret-stuck-submit.json", report);
  if (report.status !== "passed")
    throw new Error(`A tab stayed stuck after its sign-in page stopped answering: ${JSON.stringify(report)}`);
}

const PASSCODE_PAGES = [
  { name: "newPageAtOnce", method: "password", moves: "new-page", after: 0, signsIn: true },
  { name: "newPageAfter300ms", method: "password", moves: "new-page", after: 300, signsIn: true },
  { name: "newPageAfter2500ms", method: "password", moves: "new-page", after: 2_500, signsIn: true },
  { name: "buttonOnAfter3000ms", method: "password", moves: "button-on", after: 3_000, signsIn: true },
  { name: "codeButtonOnAfter3000ms", method: "authenticator", moves: "button-on", after: 3_000, signsIn: false },
  { name: "inPagePassword", method: "password", moves: "in-page", after: 300, signsIn: true },
  { name: "inPageCode", method: "authenticator", moves: "in-page", after: 300, signsIn: true },
  { name: "inPageFieldStays", method: "password", moves: "address-only", after: 300, signsIn: false },
] as const;

interface TakeoverMoves {
  atStart: boolean;
  afterReload: boolean;
  afterNewPage: boolean;
}

async function takeoverMovesAfterStop(
  browser: BrowserHost,
  tabId: string,
  contents: WebContents,
): Promise<TakeoverMoves> {
  await runCauseEffect(browser.beginTakeover(tabId));
  const atStart = browser.takeoverMoved(tabId);
  const [address] = contents.getURL().split("?");
  await contents.loadURL(`${address}?state=2`);
  const afterReload = browser.takeoverMoved(tabId);
  await contents.loadURL("https://authentication.openbot.test/wrong");
  const afterNewPage = browser.takeoverMoved(tabId);
  browser.endTakeover(tabId, true);
  return { atStart, afterReload, afterNewPage };
}

async function runPasscodeSignsInCase(browser: BrowserHost): Promise<void> {
  const results: Record<string, { passed: boolean; outcome: string; url: string; moved?: TakeoverMoves }> = {};
  for (const { name, method, moves, after, signsIn } of PASSCODE_PAGES) {
    const value = method === "password" ? "4821" : "482193";
    const tab = await runCauseEffect(
      browser.open(
        `https://authentication.openbot.test/passcode-signs-in?method=${method}&moves=${moves}&after=${after}&length=${value.length}`,
        "secret-thread",
        "secret-agent",
      ),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `passcode-signs-in-${name}`, {
            tabId: tab.id,
            method,
            targets: [{ kind: "css", selector: "#passcode" }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#sign-in" },
          }),
        ),
      );
      const outcome = await runCauseEffect(handoff.submit(value, true)).then(
        (result) => result,
        (error: unknown) => `failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      if (!signsIn) {
        const moved = await takeoverMovesAfterStop(browser, tab.id, contents);
        const passed = outcome.startsWith("failed: ") && !moved.atStart && !moved.afterReload && moved.afterNewPage;
        results[name] = { passed, outcome, url: contents.getURL(), moved };
        continue;
      }
      const snapshot = await runCauseEffect(browser.snapshot(tab.id));
      const read = JSON.stringify(snapshot);
      results[name] = {
        passed:
          outcome === "submitted" &&
          snapshot.url.endsWith("/complete") &&
          read.includes("Signed in") &&
          !read.includes(value),
        outcome,
        url: snapshot.url,
      };
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  const report = {
    status: Object.values(results).every((result) => result.passed) ? "passed" : "issues_found",
    ...results,
  };
  await writeJsonReport(".openbot-build/browser-secret-passcode-signs-in.json", report);
  if (report.status !== "passed") throw new Error(`A passcode page got the wrong result: ${JSON.stringify(report)}`);
}

async function runLiveViewScenario(browser: BrowserHost): Promise<void> {
  const tab = await runCauseEffect(
    browser.open("https://authentication.openbot.test/long-form", "secret-thread", "secret-agent"),
  );
  let frameWaiter: (() => void) | undefined;
  let endedReason: string | null = null;
  const nextFrame = (label: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        frameWaiter = undefined;
        reject(new Error(`No live view frame ${label}.`));
      }, 10_000);
      frameWaiter = () => {
        clearTimeout(timer);
        frameWaiter = undefined;
        resolve();
      };
    });
  const stopView = await runCauseEffect(
    browser.startView(
      tab.id,
      () => frameWaiter?.(),
      (reason) => {
        endedReason = reason;
      },
    ),
  );
  try {
    const contents = contentsAt(tab.url);
    const scrollY = async () => Number(await contents.executeJavaScript("window.scrollY", true));
    const scroll = async (label: string) => {
      const before = await scrollY();
      let frame = nextFrame(label);
      await runCauseEffect(
        browser.dispatchViewInput(tab.id, {
          type: "pointer",
          action: "wheel",
          x: 100,
          y: 100,
          button: "left",
          clickCount: 1,
          deltaX: 0,
          deltaY: 800,
          modifiers: 0,
        }),
      );
      for (let frames = 0; frames < 20; frames += 1) {
        await frame;
        if ((await scrollY()) > before) return true;
        frame = nextFrame(label);
      }
      return false;
    };
    await nextFrame("before the card");
    const handoff = await runCauseEffect(
      browser.prepareSecret(
        secretCall("submit_secret", "live-view", {
          tabId: tab.id,
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "on_input",
        }),
      ),
    );
    const scrolledWithCard = await scroll("while the card is open").catch(() => false);
    const secret = "fixture-password-905126";
    const submission = await runCauseEffect(handoff.submit(secret, false)).catch(() => "failed" as const);
    const scrolledAfterSubmit = await scroll("after the card").catch(() => false);
    const page = String(
      await contents.executeJavaScript("JSON.stringify([document.title, document.body.innerText])", true),
    );
    const passwordKept =
      (await contents.executeJavaScript("document.querySelector('#password')?.value", true)) === secret;
    const failedFillViewEnded = await failedFillEndsView(browser, contents);
    const report = {
      status:
        submission === "submitted" &&
        scrolledWithCard &&
        scrolledAfterSubmit &&
        endedReason === null &&
        !page.includes(secret) &&
        passwordKept &&
        failedFillViewEnded !== null
          ? "passed"
          : "issues_found",
      submission,
      scrolledWithCard,
      scrolledAfterSubmit,
      viewEnded: endedReason,
      secretInPage: page.includes(secret),
      passwordKept,
      failedFillViewEnded,
    };
    await writeJsonReport(".openbot-build/browser-secret-live-view.json", report);
    if (report.status !== "passed")
      throw new Error(`The live view did not stay usable around a password card: ${JSON.stringify(report)}`);
  } finally {
    await runCauseEffect(stopView());
    await runCauseEffect(browser.close(tab.id));
  }
}

const UNMARKED_PICTURE_BODY = `const box = document.querySelector('#captcha-box'); box.id = 'box'; const picture = new Image(300, 200); picture.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#0f0"/></svg>'); picture.style.cssText = 'position:absolute;left:0;top:0'; box.prepend(picture); const answer = document.createElement('input'); answer.name = 'captcha'; answer.style.cssText = 'position:absolute;left:200px;top:420px'; document.body.append(answer);`;

const CAPTCHA_PAGE_VARIANTS = {
  separate: { visible: true, body: "" },
  "password-text": { visible: false, body: "document.querySelector('#puzzle').append(value);" },
  "split-password-text": {
    visible: false,
    body: "for (const letter of value) { const span = document.createElement('span'); span.textContent = letter; document.querySelector('#puzzle').append(span); }",
  },
  "password-field": {
    visible: false,
    body: "document.querySelector('#password').style.cssText = 'position:absolute;left:220px;top:220px';",
  },
  "other-frame": {
    visible: false,
    body: "const frame = document.createElement('iframe'); frame.srcdoc = value; frame.style.cssText = 'position:absolute;left:220px;top:220px;width:60px;height:40px'; document.body.append(frame);",
  },
  "vendor-name-in-address": {
    visible: false,
    body: "const frame = document.createElement('iframe'); frame.src = 'https://login.openbot.test/frame-form?next=hcaptcha.com/recaptcha/api2/'; frame.style.cssText = 'position:absolute;left:220px;top:220px;width:60px;height:40px'; document.body.append(frame);",
  },
  "picture-beside-field": { visible: true, body: UNMARKED_PICTURE_BODY },
  "password-text-on-picture": {
    visible: false,
    body: `${UNMARKED_PICTURE_BODY} document.querySelector('#puzzle').append(value);`,
  },
  "drawn-box-beside-icon": {
    visible: true,
    body: `document.querySelector('#captcha-box').style.backgroundImage = 'linear-gradient(#0f0, #0f0)'; const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); icon.style.cssText = 'position:absolute;left:310px;top:420px;width:40px;height:40px'; const answer = document.createElement('input'); answer.name = 'captcha'; answer.style.cssText = 'position:absolute;left:360px;top:420px'; document.body.append(icon, answer);`,
  },
  "no-captcha": { visible: false, body: "document.querySelector('#captcha-box').remove();" },
} as const;

function captchaAfterPasswordPage(variant: string): string {
  const body = Object.entries(CAPTCHA_PAGE_VARIANTS).find(([name]) => name === variant)?.[1].body ?? "";
  return `<!doctype html><body style="margin:0;background:#f00;height:700px">
    <label>Password<input id="password" type="password"></label>
    <button id="sign-in" onclick="signIn()">Sign in</button>
    <div id="captcha-box" hidden style="position:absolute;left:200px;top:200px;width:300px;height:200px;background:#0f0">
      <div id="puzzle"></div>
      <button id="tile" onclick="document.title = 'Solved'" style="position:absolute;left:240px;top:150px;width:40px;height:30px;border:0;background:#0f0"></button>
    </div>
    <script>function signIn() { const value = document.querySelector('#password').value; document.querySelector('#captcha-box').hidden = false; ${body} }</script></body>`;
}

async function runCaptchaAfterPasswordScenario(browser: BrowserHost): Promise<void> {
  const secret = "fixture-password-318846";
  const results: object[] = [];
  let passed = true;
  for (const [variant, { visible }] of Object.entries(CAPTCHA_PAGE_VARIANTS)) {
    const tab = await runCauseEffect(
      browser.open(
        `https://authentication.openbot.test/captcha-after-password?variant=${variant}`,
        "secret-thread",
        "secret-agent",
      ),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const params = (tool: string, args: DynamicToolCallParams["arguments"]): DynamicToolCallParams =>
        secretCall(tool, `captcha-${variant}-${tool}`, args);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          params("submit_secret", {
            tabId: tab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#sign-in" },
          }),
        ),
      );
      const outcome = await runCauseEffect(handoff.submit(secret, false));
      const shot = await runCauseEffect(browser.handleDynamicTool(params("screenshot", { tabId: tab.id }))).then(
        (result) => (result.success ? result : null),
        () => null,
      );
      const refusal = await runCauseEffect(
        browser.handleDynamicTool(params("screenshot", { tabId: tab.id, ref: "1:main:1" })),
      ).then(
        (result) => JSON.stringify(result.contentItems),
        (error: unknown) => String(error),
      );
      const full = await runCauseEffect(browser.screenshot(tab.id)).then(
        () => true,
        () => false,
      );
      const item = shot?.contentItems.find((content) => content.type === "inputImage");
      const text = shot?.contentItems.find((content) => content.type === "inputText")?.text ?? "";
      const image = item ? nativeImage.createFromDataURL(item.imageUrl) : null;
      const size = image?.getSize() ?? null;
      const pixels = image?.toBitmap();
      const outside = pixels
        ? Array.from({ length: pixels.length / 4 }, (_, index) => index * 4).filter(
            (offset) => (pixels[offset + 1] ?? 0) < 200 || (pixels[offset + 2] ?? 0) > 80,
          ).length
        : null;
      const offset = /at x (\d+), y (\d+) of the page/u.exec(text);
      let solved = false;
      if (offset) {
        await runCauseEffect(
          browser.handleDynamicTool(
            params("click", {
              tabId: tab.id,
              target: { kind: "point", x: Number(offset[1]) + 260, y: Number(offset[2]) + 165 },
            }),
          ),
        );
        solved = (await contents.executeJavaScript("document.title", true)) === "Solved";
      }
      const ok =
        !full &&
        (!visible || refusal.includes("call screenshot without a ref")) &&
        (visible
          ? shot !== null && size?.width === 300 && size.height === 200 && outside === 0 && solved
          : shot === null);
      if (!ok) passed = false;
      results.push({ variant, ok, outcome, shown: shot !== null, fullPageShown: full, size, outside, solved });
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  await writeJsonReport(".openbot-build/browser-captcha-after-password.json", {
    status: passed ? "passed" : "issues_found",
    variants: results,
  });
  if (!passed) throw new Error(`The CAPTCHA image after a password was wrong: ${JSON.stringify(results)}`);
}

async function runLetterCodeScenario(browser: BrowserHost): Promise<void> {
  const code = "a7K9Q2";
  const results: { path: string; method: string; passed: boolean; submitted: string; agentGetsCode: boolean }[] = [];
  for (const [method, letters, outcome, typed, path] of [
    ["otp", true, "page-stayed", code, "wrong-code"],
    ["otp", true, "submitted", code, "wrong-code?capitals"],
    ["authenticator", undefined, "refused", "", "wrong-code"],
  ] as const) {
    const tab = await runCauseEffect(
      browser.open(`https://authentication.openbot.test/${path}`, "secret-thread", "secret-agent"),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `secret-letters-${method}`, {
            tabId: tab.id,
            method,
            digits: 6,
            targets: [{ kind: "css", selector: "#sms-code" }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#sms-continue" },
          }),
        ),
      );
      const submitted = await runCauseEffect(handoff.submit(code, false)).catch(() => "refused");
      handoff.cancel();
      const received = z.string().parse(await contents.executeJavaScript("window.receivedCode ?? ''", true));
      const agentGets = JSON.stringify([await runCauseEffect(browser.snapshot(tab.id)), handoff.pageAlert()]);
      const agentGetsCode = agentGets.toLowerCase().includes(code.toLowerCase());
      const passed =
        handoff.request.letters === letters && submitted === outcome && received === typed && !agentGetsCode;
      results.push({ path, method, passed, submitted, agentGetsCode });
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  const passed = results.every((result) => result.passed);
  await writeJsonReport(".openbot-build/browser-secret-letter-code.json", {
    status: passed ? "passed" : "issues_found",
    results,
  });
  if (!passed) throw new Error(`A code with letters was handled wrongly: ${JSON.stringify(results)}`);
}

async function runStayedCodeScenario(browser: BrowserHost): Promise<void> {
  const tab = await runCauseEffect(
    browser.open("https://authentication.openbot.test/wrong-code", "secret-thread", "secret-agent"),
  );
  try {
    const contents = await presentedContentsAt(tab.url);
    const handoff = await runCauseEffect(
      browser.prepareSecret(
        secretCall("submit_secret", "secret-wrong-code", {
          tabId: tab.id,
          method: "otp",
          digits: 6,
          targets: [{ kind: "css", selector: "#sms-code" }],
          submission: "click",
          submitTarget: { kind: "css", selector: "#sms-continue" },
        }),
      ),
    );
    const code = "318204";
    const outcome = await runCauseEffect(handoff.submit(code, false));
    const page = z
      .object({ field: z.string(), answer: z.string() })
      .parse(
        await contents.executeJavaScript(
          "({ field: document.querySelector('#sms-code').value, answer: document.querySelector('#sms-answer').textContent })",
          true,
        ),
      );
    const snapshot = await runCauseEffect(browser.snapshot(tab.id));
    const report = {
      outcome,
      fieldCleared: page.field === "",
      pageAnswered: page.answer === "Wrong code",
      snapshotHasCode: JSON.stringify(snapshot).includes(code),
    };
    const passed =
      report.outcome === "page-stayed" && report.fieldCleared && report.pageAnswered && !report.snapshotHasCode;
    await writeJsonReport(".openbot-build/browser-secret-stayed-code.json", {
      status: passed ? "passed" : "issues_found",
      ...report,
    });
    if (!passed) throw new Error(`A code on a page that stayed was not reported: ${JSON.stringify(report)}`);
  } finally {
    await runCauseEffect(browser.close(tab.id));
  }
}

const DOWNLOAD_PASSWORD = "Fixture p@ss!word+7301";
const DOWNLOAD_CODE = "730164";
const STATEMENT_START = "statement ";
const STATEMENT_END = "complete";

function slowStatement(): ReadableStream<Uint8Array> {
  const text = new TextEncoder();
  return new ReadableStream({
    async start(controller) {
      controller.enqueue(text.encode(STATEMENT_START));
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      controller.enqueue(text.encode(STATEMENT_END));
      controller.close();
    },
  });
}

function downloadAfterSecretPage(url: URL): string {
  const name = JSON.stringify(url.searchParams.get("name"));
  const leaves = url.searchParams.has("leaves");
  const field =
    url.searchParams.get("method") === "otp" ? 'autocomplete="one-time-code" inputmode="numeric"' : 'type="password"';
  return `<!doctype html><body>
    <label>Document secret<input id="secret" ${field}></label>
    <button id="open" type="button" onclick="openDocument()">Open</button>
    <button type="button" onclick="save('later')">Download again</button><p id="answer"></p>
    <script>
    function save(tag) {
      const link = document.createElement('a');
      link.download = ${name} + '-' + tag + '.pdf';
      link.href = URL.createObjectURL(new Blob(['${STATEMENT_START}${STATEMENT_END}'], { type: 'application/pdf' }));
      link.click();
      document.querySelector('#answer').textContent = 'Download completed';
    }
    function openDocument() {
      if (!${leaves}) return save('first');
      const link = document.createElement('a');
      link.href = '/slow-statement?name=' + encodeURIComponent(${name} + '-' + document.querySelector('#secret').value + '.pdf');
      link.click();
      setTimeout(() => { location.href = '/complete'; }, 500);
    }
    </script></body>`;
}

async function runDownloadScenario(browser: BrowserHost, downloadsRoot: string): Promise<void> {
  const texts: string[] = [];
  const cases = await Promise.all(
    (
      [
        { name: "password", method: "password", leaves: false },
        { name: "code", method: "otp", leaves: false },
        { name: "password-in-name", method: "password", leaves: true },
        { name: "code-in-name", method: "otp", leaves: true },
      ] as const
    ).map(async ({ name, method, leaves }) => {
      const address = `https://authentication.openbot.test/download-after-secret?name=${name}&method=${method}${leaves ? "&leaves" : ""}`;
      const tab = await runCauseEffect(browser.open(address, "secret-thread", "secret-agent"));
      try {
        const handoff = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `download-${name}`, {
              tabId: tab.id,
              method,
              ...(method === "otp" ? { digits: 6 } : {}),
              targets: [{ kind: "css", selector: "#secret" }],
              submission: "click",
              submitTarget: { kind: "css", selector: "#open" },
            }),
          ),
        );
        await runCauseEffect(handoff.submit(method === "otp" ? DOWNLOAD_CODE : DOWNLOAD_PASSWORD, false));
        const readUntilComplete = async (count: number) => {
          const deadline = Date.now() + 8_000;
          const paths = () => [
            ...new Set(
              texts.flatMap((text) =>
                text.startsWith(`Browser download in tab ${tab.id}: Download complete`)
                  ? [...text.matchAll(/saved at (.+\.pdf) \(/gu)].map((match) => match[1] ?? "")
                  : [],
              ),
            ),
          ];
          for (;;) {
            const result = await runCauseEffect(
              browser.handleDynamicTool(
                secretCall("snapshot", `download-read-${name}-${texts.length}`, { tabId: tab.id, image: "never" }),
              ),
            );
            for (const item of result.contentItems) if (item.type === "inputText") texts.push(...item.text.split("\n"));
            if (paths().length >= count || Date.now() > deadline) return paths();
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        };
        let paths = await readUntilComplete(1);
        if (!leaves) {
          const page = await runCauseEffect(browser.snapshot(tab.id));
          const again = page.elements.find((element) => element.name === "Download again");
          if (!again) throw new Error("The page has no second download button.");
          await runCauseEffect(browser.act(tab.id, page.revision, { type: "click", ref: again.ref }));
          paths = await readUntilComplete(2);
        }
        const contents = await Promise.all(paths.map((path) => readFile(path, "utf8").catch(() => "")));
        const seen = [...texts, ...(await readdir(downloadsRoot).catch(() => []))].join("\n");
        return {
          name,
          reported: paths.length,
          expected: leaves ? 1 : 2,
          whole: contents.every((content) => content === `${STATEMENT_START}${STATEMENT_END}`),
          namedAsSuggested: paths.every((path) => path.startsWith(join(downloadsRoot, `${name}-`))),
          secretSeen: [DOWNLOAD_PASSWORD, "p_ss_word_7301", "p@ss", DOWNLOAD_CODE].some((form) => seen.includes(form)),
          leaves,
        };
      } finally {
        await runCauseEffect(browser.close(tab.id));
      }
    }),
  );
  const passed = cases.every(
    (item) =>
      item.reported === item.expected && item.whole && !item.secretSeen && item.namedAsSuggested === !item.leaves,
  );
  await writeJsonReport(".openbot-build/browser-secret-downloads.json", {
    status: passed ? "passed" : "issues_found",
    cases,
  });
  if (!passed)
    throw new Error(`A download after a secure fill was lost or showed the secret: ${JSON.stringify(cases)}`);
}

const RECORDED_PASSWORD = "fixture-recorded-password-551873";
const recordingAnswerSchema = z.object({
  artifact: z.object({ path: z.string(), bytes: z.number(), stoppedReason: z.string() }),
  note: z.string().optional(),
});

async function runRecordingScenario(browser: BrowserHost, downloadsRoot: string): Promise<void> {
  const videos = async () =>
    (await readdir(downloadsRoot).catch(() => [])).filter((name) => name.endsWith(".webm")).sort();
  const results: Record<string, Record<string, boolean | string | undefined>> = {};
  let passed = true;
  for (const ending of ["new-page", "same-page", "cancelled", "takeover", "takeover-while-recording"] as const) {
    const samePage = ending === "same-page";
    const tab = await runCauseEffect(
      browser.open(
        `https://authentication.openbot.test/${samePage ? "resend" : "signup"}`,
        "secret-thread",
        "secret-agent",
      ),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const callId = `secret-recording-${ending}`;
      const record = async (tool: "recording_start" | "recording_stop") => {
        const result = await runCauseEffect(browser.handleDynamicTool(secretCall(tool, callId, { tabId: tab.id })));
        const text = result.contentItems.map((item) => (item.type === "inputText" ? item.text : "")).join("");
        return { success: result.success, text };
      };
      const savedVideo = async (before: string[]) => {
        const deadline = Date.now() + 20_000;
        while (Date.now() < deadline) {
          contents.invalidate();
          const name = (await videos()).find((candidate) => !before.includes(candidate));
          if (name && (await stat(join(downloadsRoot, name))).size > 0) return join(downloadsRoot, name);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error("The sign-in recording has no video data.");
      };
      const before = await videos();
      const started = await record("recording_start");
      if (!started.success) throw new Error(`The sign-in recording did not start: ${started.text}`);
      const file = await savedVideo(before);
      if (ending === "takeover-while-recording") {
        await runCauseEffect(browser.beginTakeover(tab.id));
        browser.endTakeover(tab.id);
        const stopped = await record("recording_stop");
        const ok = !stopped.success && (await videos()).length === before.length;
        if (!ok) passed = false;
        results[ending] = { ok };
        continue;
      }
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", callId, {
            tabId: tab.id,
            method: "password",
            targets: (samePage ? ["#password"] : ["#password", "#confirm"]).map((selector) => ({
              kind: "css",
              selector,
            })),
            submission: "click",
            submitTarget: { kind: "css", selector: samePage ? "#continue" : "#submit" },
          }),
        ),
      );
      const savedBeforeEntry = await readFile(file).catch(() => null);
      if (ending === "new-page" || samePage) await runCauseEffect(handoff.submit(RECORDED_PASSWORD, false));
      else handoff.cancel();
      if (ending === "takeover") {
        await runCauseEffect(browser.beginTakeover(tab.id));
        browser.endTakeover(tab.id);
      }
      const stopped = await record("recording_stop");
      const answer = stopped.success ? recordingAnswerSchema.parse(JSON.parse(stopped.text)) : null;
      const saved = await readFile(file).catch(() => null);
      const beforeNext = await videos();
      const again = await record("recording_start");
      if (again.success) await savedVideo(beforeNext);
      const next = again.success
        ? recordingAnswerSchema.parse(JSON.parse((await record("recording_stop")).text))
        : null;
      const checks = {
        returnsTheVideo: answer?.artifact.path === file && answer.artifact.bytes === saved?.length,
        videoIsWebm: saved?.subarray(0, 4).toString("hex") === "1a45dfa3",
        endedBeforeEntry: savedBeforeEntry !== null && saved?.equals(savedBeforeEntry) === true,
        saysWhy:
          answer?.artifact.stoppedReason === "secret-entry" && answer.note?.includes("before a password") === true,
        nextRecording: samePage
          ? again.text.includes("received a secret")
          : next?.artifact.stoppedReason === "requested" && next.note === undefined,
      };
      if (Object.values(checks).includes(false)) passed = false;
      results[ending] = { ...checks, stopped: stopped.success ? undefined : stopped.text };
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  await writeJsonReport(".openbot-build/browser-secret-recording.json", {
    status: passed ? "passed" : "issues_found",
    ...results,
  });
  if (!passed) throw new Error(`A recording before a password was wrong: ${JSON.stringify(results)}`);
}

const TRANSLATED_CODE_FIELDS = [
  ["pt", "Código de verificação", "Introduza o código da sua app de autenticação.", true],
  ["pt-short", "Insira o código", "Abra o aplicativo de autenticação.", true],
  ["pt-spotify", "Insira o código do app de autenticação", "", true],
  ["es", "Introduzca su código", "Abre tu aplicación de autenticación.", true],
  ["fr", "Saisir le code", "Ouvrez votre application d’authentification.", true],
  ["it", "Inserisci il codice", "Apri l’app di autenticazione.", true],
  ["de", "Bestätigungscode", "Öffnen Sie Ihre Authentifizierungs-App.", true],
  ["de-tan", "TAN", "Öffnen Sie Ihre Authenticator-App.", true],
  ["nl", "Verificatiecode", "Open je authenticatie-app.", true],
  ["pl", "Wpisz kod", "Otwórz aplikację uwierzytelniającą.", true],
  ["cs", "Zadejte kód", "Otevřete ověřovací aplikaci.", true],
  ["cs-recovery", "Obnovovací kód", "Bez ověřovací aplikace?", false],
  ["tr", "Kodu girin", "Kimlik doğrulama uygulamasını açın.", true],
  ["id", "Masukkan kode", "Buka aplikasi autentikasi.", true],
  ["ru", "Введите код", "Откройте приложение для аутентификации.", true],
  ["ar", "أدخل الرمز", "افتح تطبيق المصادقة.", true],
  ["he", "הזן קוד", "פתח את אפליקציית האימות.", true],
  ["th", "รหัส", "เปิดแอปยืนยันตัวตน", true],
  ["ja", "コードを入力", "認証アプリを開いてください。", true],
  ["ko", "코드 입력", "Google OTP 앱을 여세요.", true],
  ["zh", "请输入 6 位验证码", "请输入谷歌验证器中的 6 位验证码", true],
  ["zh-hant", "輸入驗證碼", "開啟驗證器應用程式。", true],
  ["ja-google", "コードを入力", "Google 認証システム アプリを開いてください。", true],
  ["ja-google-joined", "コードを入力", "Google認証システムのコードを入力", true],
  ["tr-verifier", "Kodu girin", "Doğrulayıcı uygulamanızı açın.", true],
  ["pt-no-app", "Código de verificação", "Digite o código.", false],
  ["pt-email", "Código", "Enviamos um e-mail. Ou use o app de autenticação.", false],
  ["pt-sms", "Código", "Enviamos uma mensagem de texto. Ou use o app de autenticação.", false],
  ["es-email", "Código", "Revisa tu correo. O usa tu aplicación de autenticación.", false],
  ["zh-sms", "验证码", "短信已发送。或使用身份验证器。", false],
  ["ko-email", "코드 입력", "이메일을 확인하세요. 또는 인증 앱을 사용하세요.", false],
  ["nl-email", "Code", "We hebben een code naar je e-mailadres gestuurd. Of gebruik je authenticatie-app.", false],
  ["nl-sms", "Code", "Je krijgt een smsje. Of gebruik je authenticatie-app.", false],
  ["pl-email", "Wpisz kod", "Kod wysłano e-mailem. Lub otwórz aplikację uwierzytelniającą.", false],
  ["de-mail", "Code", "Wir haben den Code per Mail gesendet. Oder Authentifizierungs-App öffnen.", false],
  ["fr-mail", "Code", "Code envoyé par mail. Ou utilisez votre application d’authentification.", false],
  ["tr-mail", "Kodu girin", "Kodu mail adresinize gönderdik. Veya kimlik doğrulama uygulamasını açın.", false],
  ["ja-text", "コード", "テキスト メッセージでコードを送信しました。または認証アプリを使用", false],
  ["ja-system", "コード", "認証システムの確認です。", false],
  ["ar-text", "الرمز", "أرسلنا الرمز في الرسالة النصية. أو استخدم تطبيق المصادقة.", false],
  ["ar-texts", "الرمز", "نرسل الرمز عبر الرسائل النصية. أو استخدم تطبيق المصادقة.", false],
  ["he-texts", "קוד", "שלחנו הודעות טקסט. או פתח את אפליקציית האימות.", false],
  ["he-verb", "קוד", "אנחנו מאמתים את זהותך. שלחנו קוד למספר שלך", false],
  ["tr-text", "Kodu girin", "Metin mesajı gönderdik. Veya kimlik doğrulama uygulamasını açın.", false],
  ["pl-post", "Wpisz kod", "Kod wysłano pocztą elektroniczną. Lub otwórz aplikację uwierzytelniającą.", false],
  ["pl-verb", "Wpisz kod", "Ta aplikacja uwierzytelnia użytkowników.", false],
  ["pt-post", "Código", "Enviámos o código por correio electrónico. Ou use a app de autenticação.", false],
  ["ru-mail", "Введите код", "Код отправлен на ваш имейл. Или откройте приложение для аутентификации.", false],
  ["fr-text", "Code", "Code envoyé par texto. Ou utilisez votre application d’authentification.", false],
  ["zh-hant-text", "輸入驗證碼", "已傳送文字訊息。或開啟驗證器應用程式。", false],
  ["fr-backup", "Code de sauvegarde", "Sans votre application d’authentification ?", false],
  ["es-backup", "Código de copia de seguridad", "¿Sin tu aplicación de autenticación?", false],
  ["es-alternative", "Código alternativo", "¿Sin tu aplicación de autenticación?", false],
  ["pt-alternative", "Código alternativo", "Sem o app de autenticação?", false],
  ["nl-backup", "Back-up code", "Zonder je authenticatie-app?", false],
  ["pl-emergency", "Kod awaryjny", "Bez aplikacji uwierzytelniającej?", false],
  ["ru-spare", "Запасной код", "Нет приложения для аутентификации?", false],
  ["ru-emergency", "Аварийный код", "Нет приложения для аутентификации?", false],
  ["ar-restore", "رمز الاستعادة", "بدون تطبيق المصادقة؟", false],
  ["zh-emergency", "应急代码", "没有身份验证器？", false],
  ["pt-recovery", "Código de recuperação", "Sem o app de autenticação?", false],
  ["de-recovery", "Wiederherstellung: Sicherheitscode", "Ohne Authentifizierungs-App?", false],
  ["ja-backup", "バックアップコード", "認証アプリを使えない場合", false],
  ["pt-comment", "Comentário", "Abra o aplicativo de autenticação.", false],
] as const;

const SECOND_FACTOR_TEXT = "Your second factor is required to complete the login.";
const SECOND_FACTOR_INPUT = '<input type="text" name="key" maxlength="6">';

const SECOND_FACTOR_FIELDS = [
  ["whmcs", `<form><p>${SECOND_FACTOR_TEXT}</p>${SECOND_FACTOR_INPUT}</form>`, true],
  ["text-outside-form", `<section><p>${SECOND_FACTOR_TEXT}</p><form>${SECOND_FACTOR_INPUT}</form></section>`, true],
  [
    "backup-link",
    `<form><p>${SECOND_FACTOR_TEXT}</p>${SECOND_FACTOR_INPUT}<a href="#">Login using a backup code</a></form>`,
    true,
  ],
  ["two-factor", `<form><h2>Two-factor authentication</h2>${SECOND_FACTOR_INPUT}</form>`, true],
  ["no-size", `<form><p>${SECOND_FACTOR_TEXT}</p><input type="text" name="key"></form>`, false],
  ["masked", `<form><p>${SECOND_FACTOR_TEXT}</p><input type="password" name="key" maxlength="6"></form>`, false],
  ["coupon-name", `<form><p>${SECOND_FACTOR_TEXT}</p><input type="text" name="couponKey" maxlength="6"></form>`, false],
  ["other-text", `<form><p>Enter your license key.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  [
    "second-input",
    `<form><p>${SECOND_FACTOR_TEXT}</p>${SECOND_FACTOR_INPUT}<input type="text" name="pet"></form>`,
    false,
  ],
  ["email", `<form><p>${SECOND_FACTOR_TEXT} We emailed you a code.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  ["text-message", `<form><p>${SECOND_FACTOR_TEXT} Check your text message.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  ["sent", `<form><p>Two-step verification. Enter the code we sent you.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  ["phone", `<form><p>${SECOND_FACTOR_TEXT} Use the code from your phone.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  ["backup-text", `<form><p>Enter a backup code for your second factor.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  ["footer", `<form><p>${SECOND_FACTOR_TEXT}</p>${SECOND_FACTOR_INPUT}<p>All rights reserved.</p></form>`, true],
  [
    "dialog",
    `<p>We sent the report.</p><div role="dialog"><p>${SECOND_FACTOR_TEXT}</p>${SECOND_FACTOR_INPUT}</div>`,
    true,
  ],
  [
    "email-outside-form",
    `<p>We emailed you a code.</p><form><h2>Two-step verification</h2>${SECOND_FACTOR_INPUT}</form>`,
    false,
  ],
  [
    "backup-tab",
    `<form><p>${SECOND_FACTOR_TEXT}</p><button aria-selected="true">Backup code</button>${SECOND_FACTOR_INPUT}</form>`,
    false,
  ],
  [
    "hidden-backup-link",
    `<form><h2>Recovery code</h2><p>${SECOND_FACTOR_TEXT}</p><a href="#" hidden>Recovery code</a>${SECOND_FACTOR_INPUT}</form>`,
    false,
  ],
  ["pin-name", `<form><p>${SECOND_FACTOR_TEXT}</p><input type="tel" name="pin" maxlength="6"></form>`, false],
  ["pin-text", `<form><p>Two-step verification. Enter your account PIN.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  [
    "newsletter-form",
    `<section><form><p>${SECOND_FACTOR_TEXT}</p>${SECOND_FACTOR_INPUT}</form><form><input name="news"></form></section>`,
    true,
  ],
  [
    "email-beside-forms",
    `<section><p>We emailed you a code.</p><form><h2>Two-step verification</h2>${SECOND_FACTOR_INPUT}</form><form><input name="news"></form></section>`,
    false,
  ],
  [
    "text-messages",
    `<form><p>Two-step verification. Check your text messages for the code.</p>${SECOND_FACTOR_INPUT}</form>`,
    false,
  ],
  ["text-you", `<form><p>Two-step verification. We will text you a code.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  ["inbox", `<form><p>Two-step verification. Check your inbox.</p>${SECOND_FACTOR_INPUT}</form>`, false],
  [
    "component-email",
    `<div><template shadowrootmode="open"><p>We emailed you a code.</p><form><h2>Two-step verification</h2>${SECOND_FACTOR_INPUT}</form></template></div>`,
    false,
  ],
  [
    "component-inputs",
    `<form><p>${SECOND_FACTOR_TEXT}</p><div><template shadowrootmode="open">${SECOND_FACTOR_INPUT}</template></div><div><template shadowrootmode="open"><input name="pet"></template></div></form>`,
    false,
  ],
  [
    "whatsapp",
    `<form><p>Two-step verification. Enter the 6-digit code from WhatsApp.</p>${SECOND_FACTOR_INPUT}</form>`,
    false,
  ],
] as const;

const APP_CODE_TEXT = "Enter the code from your authenticator app.";

function digitBoxes(attributes: (index: number) => string = () => 'type="text"', count = 6): string {
  return `<div>${Array.from({ length: count }, (_, index) => `<span><input id="box-${index}" ${attributes(index)}></span>`).join("")}</div>`;
}

const numberedBoxes = digitBoxes((index) => `type="text" maxlength="1" aria-label="Digit ${index + 1} of 6"`);

const DIGIT_BOX_PAGES = [
  [
    "unlabeled-dialog",
    `<form><input name="email"><input type="password"></form><div role="dialog"><p>Ingresa los seis dígitos que genera tu app de autenticación de dos factores</p>${digitBoxes()}<button>Continuar</button></div>`,
    true,
  ],
  ["numbered", `<form><h1>Verify</h1><p>${APP_CODE_TEXT}</p>${numberedBoxes}</form>`, true],
  [
    "security-code",
    `<div><h1>Enter security code</h1><p>${APP_CODE_TEXT}</p>${digitBoxes((index) => `type="tel" maxlength="1" aria-label="Security code digit ${index + 1}."`)}</div>`,
    true,
  ],
  [
    "number-inputs",
    `<div><h2>Verificatie</h2><p>Vul hier de 6-cijferige verificatiecode in uit je authenticator-app</p>${digitBoxes(() => 'type="number"')}<button>Stuur code per e-mail</button></div>`,
    true,
  ],
  ["two-factor-text", `<div><p>2FA ativado, insira o código</p>${digitBoxes(() => 'maxlength="1"')}</div>`, true],
  ["paste-size", `<form><p>${APP_CODE_TEXT}</p>${digitBoxes(() => 'maxlength="6"')}</form>`, true],
  ["trust-device", `<form><p>${APP_CODE_TEXT}</p>${numberedBoxes}<input type="checkbox"></form>`, true],
  ["no-text", `<form><h1>Verify</h1>${numberedBoxes}</form>`, false],
  [
    "emailed",
    `<form><p>We emailed you a code.</p>${numberedBoxes}<a href="#">Use an authenticator app</a></form>`,
    false,
  ],
  [
    "emailed-app-button",
    `<form><p>Enter the code we sent you.</p>${numberedBoxes}<button>Use your authenticator app</button></form>`,
    false,
  ],
  [
    "emailed-outside",
    `<main><p>We emailed you a code.</p><section><p>Two-step verification, or ${APP_CODE_TEXT}</p>${numberedBoxes}</section></main>`,
    false,
  ],
  [
    "two-factor-resend",
    `<form><h2>Two-factor authentication</h2>${numberedBoxes}<button>Resend SMS</button></form>`,
    false,
  ],
  [
    "called",
    `<form><p>We called your phone with a code. You can also use your authenticator app.</p>${numberedBoxes}</form>`,
    false,
  ],
  [
    "called-outside",
    `<main><p>We called you with a code.</p><section><p>${APP_CODE_TEXT}</p>${numberedBoxes}</section></main>`,
    false,
  ],
  [
    "phone-tab",
    `<div><div role="tablist"><button role="tab" aria-selected="true">Phone</button><button role="tab" aria-selected="false">Authenticator app</button></div><p>Enter the code.</p>${numberedBoxes}</div>`,
    false,
  ],
  [
    "unnamed-tab",
    `<div><div role="tablist"><button role="tab" aria-selected="true">Code</button><button role="tab" aria-selected="false">Authenticator app</button></div><p>Enter the code.</p>${numberedBoxes}</div>`,
    false,
  ],
  [
    "app-tab",
    `<div><div role="tablist"><button role="tab" aria-selected="true">Authenticator app</button><button role="tab" aria-selected="false">Phone</button></div><p>Enter the code.</p>${numberedBoxes}</div>`,
    true,
  ],
  ["app-on-phone", `<form><p>Open the authenticator app on your phone.</p>${numberedBoxes}</form>`, true],
  [
    "resend-app",
    `<form><h2>Two-factor authentication</h2><p>Enter the 6-digit code. You can also use your authenticator app.</p>${numberedBoxes}<button>Resend SMS</button></form>`,
    false,
  ],
  [
    "translated-recovery",
    `<form><p>Kein Zugriff auf Google Authenticator? Geben Sie einen Wiederherstellungscode ein.</p>${numberedBoxes}</form>`,
    false,
  ],
  [
    "backup-outside",
    `<main><h1>Enter a backup code</h1><section><p>Can't use your authenticator app?</p>${numberedBoxes}</section></main>`,
    false,
  ],
  [
    "support-phone",
    `<div><form><p>${APP_CODE_TEXT}</p>${numberedBoxes}</form><footer>Need help? Call 1-800-555-0100</footer></div>`,
    true,
  ],
  ["code-changes", `<form><p>${APP_CODE_TEXT} It shows a new code every 30 seconds.</p>${numberedBoxes}</form>`, true],
  [
    "translated-app-on-phone",
    `<form><p>Öffnen Sie die Authenticator-App auf Ihrem Telefon.</p>${numberedBoxes}</form>`,
    true,
  ],
  [
    "translated-app-name-de",
    `<form><p>Öffnen Sie die Authentifizierungs-App auf Ihrem Telefon.</p>${numberedBoxes}</form>`,
    true,
  ],
  [
    "translated-app-name-es",
    `<form><p>Abre la aplicación de autenticación en tu teléfono.</p>${numberedBoxes}</form>`,
    true,
  ],
  [
    "translated-app-recovery",
    `<form><p>Ohne Authentifizierungs-App? Geben Sie einen Wiederherstellungscode ein.</p>${numberedBoxes}</form>`,
    false,
  ],
  ["alternatively", `<form><p>${APP_CODE_TEXT} Alternatively, use a security key.</p>${numberedBoxes}</form>`, true],
  ["app-new-code", `<form><p>Open your authenticator app to get a new code.</p>${numberedBoxes}</form>`, true],
  ["new-code-button", `<form><p>${APP_CODE_TEXT}</p>${numberedBoxes}<button>Get a new code</button></form>`, false],
  [
    "translated-backup",
    `<form><p>Google Authenticator indisponible ? Saisissez un code de secours.</p>${numberedBoxes}</form>`,
    false,
  ],
  ["on-phone-app", `<form><p>On your phone, open your authenticator app.</p>${numberedBoxes}</form>`, true],
  ["backup", `<form><p>No authenticator app? Enter a backup code.</p>${numberedBoxes}</form>`, false],
  ["pin", `<form><p>Enter your PIN. You can also use your authenticator app.</p>${numberedBoxes}</form>`, false],
  [
    "backup-names",
    `<form><p>${APP_CODE_TEXT}</p>${digitBoxes((index) => `maxlength="1" name="backup-${index}"`)}</form>`,
    false,
  ],
  ["other-input", `<form><p>${APP_CODE_TEXT}</p>${numberedBoxes}<input name="pet"></form>`, false],
  ["long-inputs", `<form><p>${APP_CODE_TEXT}</p>${digitBoxes(() => 'maxlength="40"')}</form>`, false],
  ["more-boxes", `<form><p>${APP_CODE_TEXT}</p>${digitBoxes(() => 'maxlength="1"', 8)}</form>`, false],
] as const;

async function runDigitBoxScenario(browser: BrowserHost): Promise<void> {
  const results: CodeFieldResult[] = [];
  const code = "604213";
  for (const [index, [id, , expected]] of DIGIT_BOX_PAGES.entries()) {
    const tab = await runCauseEffect(
      browser.open(`https://authentication.openbot.test/digit-boxes?page=${index}`, "secret-thread", "secret-agent"),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `digit-boxes-${id}`, {
            tabId: tab.id,
            method: "authenticator",
            targets: Array.from({ length: 6 }, (_, box) => ({ kind: "css", selector: `#box-${box}` })),
            submission: "on_input",
          }),
        ),
      );
      results.push({ id, expected, fillable: handoff.vaultFillable });
      if (!handoff.vaultFillable) {
        handoff.cancel();
        continue;
      }
      const outcome = await runCauseEffect(handoff.submit(code, true));
      const path = new URL(contents.getURL()).pathname;
      if (outcome !== "submitted" || path !== "/digits-accepted")
        throw new Error(`The code did not reach the boxes of ${id}: ${outcome} at ${path}.`);
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  await reportCodeFields("digit-boxes", results);
}

async function runTranslatedCodeFieldScenario(browser: BrowserHost): Promise<void> {
  const fields = await fillableCodeFields(
    browser,
    "translated-codes",
    TRANSLATED_CODE_FIELDS.map((_, index) => `#field-${index}`),
  );
  await reportCodeFields(
    "translated-codes",
    TRANSLATED_CODE_FIELDS.map(([id, , , expected], index) => ({ id, expected, fillable: fields[index] })),
  );
}

async function runSecondFactorFieldScenario(browser: BrowserHost): Promise<void> {
  const results: CodeFieldResult[] = [];
  for (const [index, [id, , expected]] of SECOND_FACTOR_FIELDS.entries()) {
    const [fillable] = await fillableCodeFields(browser, `second-factor-codes?field=${index}`, ["#field"]);
    results.push({ id, expected, fillable });
  }
  await reportCodeFields("second-factor-codes", results);
}

interface CodeFieldResult {
  id: string;
  expected: boolean;
  fillable: boolean | undefined;
}

async function fillableCodeFields(browser: BrowserHost, path: string, selectors: string[]): Promise<boolean[]> {
  const tab = await runCauseEffect(
    browser.open(`https://authentication.openbot.test/${path}`, "secret-thread", "secret-agent"),
  );
  const fillable: boolean[] = [];
  try {
    for (const selector of selectors) {
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `${path}-${selector}`, {
            tabId: tab.id,
            method: "authenticator",
            targets: [{ kind: "css", selector }],
            submission: "enter",
          }),
        ),
      );
      handoff.cancel();
      fillable.push(handoff.vaultFillable);
    }
  } finally {
    await runCauseEffect(browser.close(tab.id));
  }
  return fillable;
}

async function reportCodeFields(name: string, results: CodeFieldResult[]): Promise<void> {
  const wrong = results.filter(({ expected, fillable }) => fillable !== expected).map(({ id }) => id);
  const fields = Object.fromEntries(results.map(({ id, fillable }) => [id, fillable]));
  await writeJsonReport(`.openbot-build/browser-secret-${name}.json`, {
    status: wrong.length === 0 ? "passed" : "issues_found",
    wrong,
    fields,
  });
  if (wrong.length > 0) throw new Error(`Fields of ${name} were classified wrongly: ${wrong.join(", ")}.`);
}

async function runNewPasswordFieldScenario(browser: BrowserHost): Promise<void> {
  const newPasswordTab = await runCauseEffect(
    browser.open("https://authentication.openbot.test/new-password", "secret-thread", "secret-agent"),
  );
  const newPasswordFields: Record<string, boolean> = {};
  try {
    await presentedContentsAt(newPasswordTab.url);
    for (const [selector, expected] of [
      ["#plain", false],
      ["#new-label", true],
      ["#newPassword", true],
      ["#new-autocomplete", true],
      ["#current", false],
      ["#again", true],
    ] as const) {
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `new-password-${selector}`, {
            tabId: newPasswordTab.id,
            method: "password",
            targets: [{ kind: "css", selector }],
            submission: "on_input",
          }),
        ),
      );
      handoff.cancel();
      newPasswordFields[selector] = handoff.newPassword;
      if (handoff.newPassword !== expected)
        throw new Error(`${selector} was classified wrongly as a new-password field.`);
    }
  } finally {
    await runCauseEffect(browser.close(newPasswordTab.id));
  }
  await writeJsonReport(".openbot-build/browser-secret-new-password.json", { status: "passed", newPasswordFields });
}

const ASTERISK_PASSWORD = "fixture-Asterisk#4417";

function asteriskPasswordPage(variant: string | null): string {
  return `<!doctype html><title>Router sign in</title><body>
    <form onsubmit="event.preventDefault()">
    <label>Password<input id="shown" type="password" autocomplete="off"></label>
    <label>Visible password<input id="real" type="text" autocomplete="off" style="display:none"></label>
    <button id="eye" type="button">Show password</button>
    <button id="sign-in" type="button" disabled>Sign in</button></form>
    <script>
    const shown = document.querySelector("#shown");
    const real = document.querySelector("#real");
    const signIn = document.querySelector("#sign-in");
    const variant = ${JSON.stringify(variant)};
    shown.addEventListener("input", () => {
      const start = shown.value.match(/^[*]*/)[0].length;
      const typed = shown.value.slice(start);
      real.value = real.value.slice(0, start) + (variant === "filter" ? typed.replace("#", "") : typed);
      shown.value = "*".repeat(real.value.length);
      signIn.disabled = real.value === "";
    });
    document.querySelector("#eye").onclick = () => {
      shown.style.display = "none";
      real.style.display = "";
    };
    if (variant === "eye") document.querySelector("#eye").click();
    signIn.onclick = () => {
      const signedIn = real.value === ${JSON.stringify(ASTERISK_PASSWORD)};
      if (variant === "stay") document.title = signedIn ? "Accepted" : "Refused";
      else location.href = signedIn ? "/complete" : "/wrong";
    };
    </script></body>`;
}

async function runAsteriskPasswordScenario(browser: BrowserHost): Promise<void> {
  for (const { variant, selector, vault } of [
    { variant: "mask", selector: "#shown", vault: true },
    { variant: "mask", selector: "#shown", vault: false },
    { variant: "eye", selector: "#real", vault: true },
    { variant: "stay", selector: "#shown", vault: true },
    { variant: "filter", selector: "#shown", vault: true },
  ] as const) {
    const label = `an asterisk password page with variant=${variant} and vault=${vault}`;
    const tab = await runCauseEffect(
      browser.open(
        `https://authentication.openbot.test/asterisk-password?variant=${variant}`,
        "secret-thread",
        "secret-agent",
      ),
    );
    try {
      const contents = await presentedContentsAt(tab.url);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `secret-asterisk-${variant}-${vault}`, {
            tabId: tab.id,
            method: "password",
            targets: [{ kind: "css", selector }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#sign-in" },
          }),
        ),
      );
      const outcome = await runCauseEffect(handoff.submit(ASTERISK_PASSWORD, vault)).catch((error: unknown) =>
        error instanceof Error ? error.message : String(error),
      );
      if (variant === "filter") {
        if (!outcome.includes("Authentication field did not keep the value."))
          throw new Error(`A changed password was accepted on ${label}: ${outcome}`);
        continue;
      }
      if (outcome !== "submitted") throw new Error(`The password was not entered on ${label}: ${outcome}`);
      if (variant === "stay") {
        if (contents.getTitle() !== "Accepted") throw new Error(`The page refused the password on ${label}.`);
        await contents.executeJavaScript(`document.querySelector("#eye").click()`);
      }
      const snapshot = await runCauseEffect(browser.snapshot(tab.id));
      if (JSON.stringify(snapshot).includes(ASTERISK_PASSWORD))
        throw new Error(`The password reached a snapshot on ${label}.`);
      if (variant === "stay" && !JSON.stringify(snapshot).includes("•••"))
        throw new Error(`The shown password was not hidden in the snapshot on ${label}.`);
      if (variant !== "stay" && !snapshot.url.endsWith("/complete"))
        throw new Error(`The page did not get the password on ${label}.`);
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
}

export async function runSecretHandoffScenario(
  browser: BrowserHost,
  localOrigin: string,
  downloadsRoot?: string,
  part?: SecretPart,
): Promise<void> {
  const runs = (name: SecretPart) => part === undefined || part === name;
  const seed = await runCauseEffect(browser.open(localOrigin, "secret-thread", "secret-agent"));
  const seedContents = contentsAt(seed.url);
  const protocol = seedContents.session.protocol;
  let mirroredPageLoads = 0;
  let resendLeaks = 0;
  let modalPageLoads = 0;
  let stuckPageLoads = 0;
  let lostPageLoads = 0;
  let lostPageOffline = false;
  await protocol.handle("https", (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/frame-form" && FRAME_HOSTS.includes(url.hostname))
      return new Response(
        `<!doctype html><body>
        <label>Frame password<input id="frame-password" type="password"></label>
        <button id="frame-submit" onclick="parent.postMessage(document.querySelector('#frame-password').value === '${FRAME_PASSWORD}', 'https://authentication.openbot.test')">Frame sign in</button>
        </body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/hash-redirect")
      return new Response(null, { status: 302, headers: { Location: `https://${FRAME_HOSTS[1]}/hash-frame` } });
    if (url.pathname === "/hash-frame")
      return new Response(
        `<!doctype html><body>Sign-in frame<script>
        const sent = decodeURIComponent((location.hash || location.search).slice(1));
        if (sent && JSON.parse(sent).password === '${HASH_PASSWORD}') parent.postMessage('signed-in', 'https://authentication.openbot.test');
        </script></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.hostname !== "authentication.openbot.test") return new Response("Not found", { status: 404 });
    if (url.pathname === "/download-after-secret")
      return new Response(downloadAfterSecretPage(url), { headers: { "Content-Type": "text/html" } });
    if (url.pathname === "/slow-statement")
      return new Response(slowStatement(), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(url.searchParams.get("name") ?? "")}`,
        },
      });
    if (url.pathname === "/hash-sign-in")
      return new Response(hashSignInPage(url), { headers: { "Content-Type": "text/html" } });
    if (url.pathname === "/captcha-after-password")
      return new Response(captchaAfterPasswordPage(url.searchParams.get("variant") ?? "separate"), {
        headers: { "Content-Type": "text/html" },
      });
    if (url.pathname === "/wrong-code")
      return new Response(
        `<!doctype html><body>
        <label>SMS code<input id="sms-code" autocomplete="one-time-code" inputmode="numeric"></label>
        <button id="sms-continue" onclick="window.receivedCode = document.querySelector('#sms-code').value; document.querySelector('#sms-answer').textContent = 'Wrong code'; ${url.searchParams.has("capitals") ? "document.querySelector('#sms-answer').textContent += ' ' + receivedCode.toUpperCase(); alert('Wrong code ' + receivedCode.toUpperCase());" : ""}">Continue</button>
        <p id="sms-answer"></p></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/framed" || url.pathname === "/framed-other")
      return new Response(
        `<!doctype html><body>
        <iframe title="Sign in" width="400" height="200" src="https://${url.pathname === "/framed" ? FRAME_HOSTS[0] : FRAME_HOSTS[1]}/frame-form"></iframe>
        <script>addEventListener('message', (event) => { if (event.origin.startsWith('https://login.')) location.href = event.data === true ? '/complete' : '/wrong'; });</script>
        </body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/hangs-on-submit")
      return new Response(
        `<!doctype html><title>Stuck sign in</title><body>
        <label>Password<input id="password" type="password"></label>
        <button id="sign-in" type="button" onclick="while (true) {}">Sign in</button></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/passcode-signs-in") {
      const after = Number(url.searchParams.get("after"));
      const moves = url.searchParams.get("moves");
      const field =
        url.searchParams.get("method") === "password"
          ? 'type="password"'
          : 'type="text" inputmode="numeric" autocomplete="one-time-code"';
      const signIn =
        moves === "new-page"
          ? "location.href = '/complete'"
          : moves === "button-on"
            ? "document.querySelector('#sign-in').disabled = false"
            : `history.pushState({}, '', '/complete')${moves === "in-page" ? "; document.body.innerHTML = '<h1>Signed in</h1>'" : ""}`;
      return new Response(
        `<!doctype html><title>Passcode</title><body>
        <label>Passcode<input id="passcode" ${field} oninput="if (this.value.length === ${url.searchParams.get("length")}) { ${after === 0 ? signIn : `setTimeout(() => { ${signIn}; }, ${after})`} }"></label>
        <button id="sign-in" type="button" disabled onclick="location.href = '/complete'">Sign in</button></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    }
    if (url.pathname === "/stuck") stuckPageLoads += 1;
    if (url.pathname === "/lost") {
      lostPageLoads += 1;
      if (lostPageOffline) return Response.error();
      return new Response(`<!doctype html><body><label>Password<input id="password" type="password"></label></body>`, {
        headers: { "Content-Type": "text/html" },
      });
    }
    if (url.pathname === "/long-form")
      return new Response(
        `<!doctype html><body style="margin:0">
        <div style="height:1500px"></div>
        <label>Password<input id="password" type="password"></label>
        <div style="height:1500px"></div></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/hidden-password")
      return new Response(
        `<!doctype html><body><form onsubmit="event.preventDefault(); location.href = [...document.querySelector('#real-password').value].reverse().join('') === '${[...HIDDEN_PASSWORD].reverse().join("")}' ? '/complete' : '/wrong'">
        <label>User<input id="user" type="text" value="someone"></label>
        <label>Password<input id="masked-visible" class="mask" type="text" oninput="document.querySelector('#real-password').value = this.value"></label>
        <input id="real-password" name="password" type="password" style="display:none">
        <button id="hidden-submit">Sign in</button></form>
        <script>document.body.addEventListener("change", (event) => { if (event.target.matches("[name=password]")) event.target.value = ""; });</script></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/asterisk-password")
      return new Response(asteriskPasswordPage(url.searchParams.get("variant")), {
        headers: { "Content-Type": "text/html" },
      });
    if (url.pathname === "/modal") {
      modalPageLoads += 1;
      return new Response(
        `<!doctype html><body>
        <label for="behind">Upload Behind</label><input id="behind" type="file" style="display:none">
        <dialog id="verify"><form method="dialog">
        <label>Password<input id="password" type="password" oninput="const copy = document.querySelector('#strength'); copy.dataset.value = this.value; copy.textContent = this.value; document.title = this.value"></label>
        <label>Code<input id="code" inputmode="numeric"></label>
        <span id="strength"></span>
        <button id="validate" type="button">Validate</button>
        <label for="resume">Upload Resume</label><input id="resume" type="file" style="display:none">
        <label for="cover">Upload Cover Letter</label><input id="cover" type="file" style="opacity:0"></form></dialog></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    }
    if (url.pathname === "/bitwarden-password") return bitwardenLoginFixture("password");
    if (url.pathname === "/bitwarden-authenticator") return bitwardenLoginFixture("authenticator");
    if (url.pathname === "/new-password")
      return new Response(
        `<!doctype html><body>
        <label>Password<input id="plain" type="password"></label>
        <label>New password<input id="new-label" type="password"></label>
        <input id="newPassword" type="password" aria-label="Choose">
        <input id="new-autocomplete" type="password" aria-label="Password" autocomplete="new-password">
        <label>New password<input id="current" type="password" autocomplete="current-password"></label>
        <label>Re-enter password<input id="again" type="password"></label>
        </body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/translated-codes")
      return new Response(
        `<!doctype html><meta charset="utf-8"><body>${TRANSLATED_CODE_FIELDS.map(
          ([, label, text], index) =>
            `<form><p>${text}</p><label>${label}<input id="field-${index}" type="text" autocomplete="off"></label></form>`,
        ).join("")}</body>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    if (url.pathname === "/second-factor-codes") {
      const html = SECOND_FACTOR_FIELDS[Number(url.searchParams.get("field"))]?.[1] ?? "";
      return new Response(
        `<!doctype html><meta charset="utf-8"><body>${html.replace("<input", '<input id="field"')}</body>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }
    if (url.pathname === "/digit-boxes") {
      const html = DIGIT_BOX_PAGES[Number(url.searchParams.get("page"))]?.[1] ?? "";
      return new Response(
        `<!doctype html><meta charset="utf-8"><body><main>${html}</main><script>
        const boxes = [...document.querySelectorAll('[id^="box-"]')];
        document.addEventListener('input', (event) => {
          boxes[boxes.indexOf(event.target) + 1]?.focus();
          if (boxes.map((box) => box.value).join('') === '604213') location.href = '/digits-accepted';
        });
        </script></body>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }
    if (url.pathname === "/signup")
      return new Response(
        `<!doctype html><body>
        <label>Name<input id="name" type="text"></label>
        <label>Password<input id="password" type="password"></label>
        <label>Confirm password<input id="confirm" type="password"></label>
        <button id="submit" onclick="const password = document.querySelector('#password').value; if (password && password === document.querySelector('#confirm').value) location.href = '/complete'">Register</button>
        </body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/resend-leak") resendLeaks += 1;
    if (url.pathname === "/resend")
      return new Response(
        `<!doctype html><body>
        <label>Password<input id="password" type="password" oninput="this.setAttribute('value', this.value)"></label>
        <button id="continue" onclick="document.querySelector('#code-step').hidden = false">Continue</button>
        <div id="code-step" hidden><label>Email code<input id="email-code" autocomplete="one-time-code" inputmode="numeric"></label>
        <button id="verify" onclick="if (document.querySelector('#password').value && /^[0-9]{6}$/.test(document.querySelector('#email-code').value)) location.href = '/complete'; else document.querySelector('#answer').textContent = 'Please complete all required fields'">Verify</button></div>
        <p id="answer"></p></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    if (url.pathname === "/mirrored") {
      mirroredPageLoads += 1;
      return new Response(
        `<!doctype html><body>
        <label>Password<input id="password" type="password" oninput="this.setAttribute('value', this.value)"></label>
        <button id="submit" onclick="document.querySelector('#answer').textContent = 'Wrong password'">Sign in</button>
        <p id="answer"></p></body>`,
        { headers: { "Content-Type": "text/html" } },
      );
    }
    const html =
      url.pathname === "/complete"
        ? "<h1>Signed in</h1>"
        : `
      <label>Password<input id="password" type="password"></label>
      <label>Code<input id="code" inputmode="numeric"></label>
      ${
        url.pathname.startsWith("/combined")
          ? `<label>Authenticator code<input id="combined-code" ${url.pathname === "/combined-masked" ? 'type="password"' : 'autocomplete="one-time-code"'} inputmode="numeric"></label>
      <button id="combined-submit" onclick="if (document.querySelector('#password').value && /^[0-9]{6}$/.test(document.querySelector('#combined-code').value)) location.href = '/complete'">Sign in with code</button>`
          : ""
      }
      ${
        url.pathname === "/login"
          ? `<form method="get" action="/search"><label>Search password<input id="get-password" name="password" type="password"></label></form>
      <form action="/search"><label>Default password<input id="default-password" name="password" type="password"></label></form>
      <form method="post" action="/search"><label>Override password<input id="override-password" name="password" type="password"></label><button id="override-submit" formmethod="get">Go</button></form>
      <label>One-time code<input id="otp" name="otp" type="text" autocomplete="off"></label>
      <label>MFA code<input id="totpmfa" name="totpmfa" type="text"></label>
      <label>Recovery code<input id="recovery-otp" name="recoveryOtp" type="text"></label>
      <label>SMS code<input id="sms-otp" name="smsOtp" type="text"></label>
      <label>Phone<input id="two-factor-phone" name="twoFactorPhone" type="tel"></label>
      <form><h2>Verify with Google Authenticator</h2><p>Enter the temporary code generated in your Google Authenticator app.</p><label for="okta-code">Enter code</label><input id="okta-code" name="credentials.passcode" type="text" autocomplete="off"><a href="#">Verify with something else</a></form>
      <form><h2>Verify with your email</h2><p>We sent an email to you.</p><label for="okta-second-code">Enter code</label><input id="okta-second-code" name="credentials.passcode" type="text" autocomplete="off"></form>
      <form><p>We emailed you a code.</p><label>Enter code<input id="fallback-code" type="text"></label><a href="#">Use an authenticator app instead</a></form>
      <form><label>Authentication code<input id="squarespace-code" name="code" type="text"></label></form>
      <form><input id="userid" type="number" placeholder="••••••"><label for="userid">External TOTP</label></form>
      <div><h3>Two-factor authentication</h3><p>Please enter your two-factor authentication code.</p><form><label for="twofa_code">Code</label><input id="twofa_code" name="twofa_code" type="text" autocomplete="off"></form></div>
      <form><label>Code<input id="twofa-sms-code" name="twofa_sms_code" type="text"></label></form>
      <form><h1>Enter your code</h1><p>Enter the code generated by your authenticator app.</p><input id="floatingLabelInput5" name="floatingLabelInput5" type="text"><label for="floatingLabelInput5">Code</label></form>
      <form><p>Enter the code generated by your authenticator app.</p><input id="floatingLabelInput6" name="floatingLabelInput6" type="text"><label for="floatingLabelInput6">Recovery code</label></form>
      <form><input id="floatingLabelInput7" name="floatingLabelInput7" type="text"><label for="floatingLabelInput7">Authenticator label</label></form>
      <form><p>We emailed you a code.</p><input id="floatingLabelInput8" name="floatingLabelInput8" type="text"><label for="floatingLabelInput8">Code</label></form>
      <form><p>Open your Google Authenticator app.</p><label>Enter code<input id="answer" name="answer" type="text"></label><label>Promo code<input id="promo-code" type="text"></label></form>
      <form><script>const totpEnabled = true;</script><p hidden>Authenticator</p><label>Enter code<input id="plain-form-code" type="text"></label></form>
      <div><h2>Enter security code</h2><p>Go to your authentication app. Enter the 6-digit code from the app.</p><input id="page-code" aria-label="Code" type="text"><button type="button">Continue</button></div>
      <div><h1>Open your authenticator app</h1><form><label for="heading-code">Code</label><input id="heading-code" type="text"></form></div>
      <div role="dialog"><h2>Set up authenticator app</h2><p>Enter the 6-digit code you see in the app</p><input id="dialog-code" aria-label="Enter Code" type="text"></div>
      <section><p>Use an authenticator app</p><div role="dialog"><p>Enter the code</p><input id="plain-dialog-code" aria-label="Code" type="text"></div></section>
      <section><p>Use an authenticator app</p><div><p>We emailed you a code.</p><input id="emailed-page-code" aria-label="Code" type="text"></div></section>
      <div><section><h2>Two-step verification</h2><p>Enter the code.</p><input id="headed-code" aria-label="Code" type="text"></section><p>Use an authenticator app instead</p></div>
      <form><p>Use your authenticator app</p><label for="sign_in_totp_code">Authenticator code</label><input id="sign_in_totp_code" name="user[totp_code]" type="password" maxlength="6" autocomplete="off"></form>
      <form><label>One-time password<input id="masked-otp" type="password"></label></form>
      <form><label>Backup code<input id="masked-backup" name="otp_backup" type="password"></label></form>
      <form><p>Open your authenticator app</p><label>Code<input id="masked-plain-code" type="password"></label></form>
      <form><label>Password for two-factor account<input id="two-factor-password" type="password"></label></form>
      <form><label>Secret<input id="mfa-login" type="password" autocomplete="current-password"></label></form>
      <form method="post" action="/session"><label>Post password<input id="post-password" type="password"></label></form>
      <form method="post" action="/session"><label>Masked password<input id="masked-password" type="text" style="-webkit-text-security: disc"></label></form>
      <form action="/search" onsubmit="event.preventDefault(); location.href = '/complete'"><label>Script password<input id="script-password" name="password" type="password"></label></form>
      <form action="/search" onsubmit="event.preventDefault(); setTimeout(() => this.submit())"><label>Checked password<input id="checked-password" name="password" type="password"></label></form>`
          : ""
      }
      <div>${Array.from({ length: 6 }, (_, index) => `<input aria-label="Digit ${index + 1}" id="digit-${index}" maxlength="1">`).join("")}</div>
      <button id="submit" disabled onclick="${url.pathname === "/native-submit" ? "if (!event.isTrusted) return; " : ""}${url.pathname === "/same-page" ? "history.replaceState({}, '', '/complete')" : "location.href='/complete'"}">Sign in</button>
      <script>
      ${url.pathname === "/component" ? `const host = document.createElement('div'); document.body.append(host); const root = host.attachShadow({mode: 'open'}); root.append(...document.querySelectorAll('input'));` : ""}
      document.addEventListener('input', event => { if (${url.pathname === "/component"} && !event.isTrusted) return; ${url.pathname === "/native-submit" ? "setTimeout(() => { document.querySelector('#submit').disabled = false; }, 100);" : "document.querySelector('#submit').disabled = false;"} console.error(event.target.value); document.title = event.target.value; });</script>`;
    return new Response(`<!doctype html><body>${html}</body>`, { headers: { "Content-Type": "text/html" } });
  });
  await runCauseEffect(browser.close(seed.id));
  try {
    if (runs("captcha")) {
      await runTranslatedCodeFieldScenario(browser);
      await runSecondFactorFieldScenario(browser);
      await runDigitBoxScenario(browser);
      await runStayedCodeScenario(browser);
      await runLetterCodeScenario(browser);
      await runCaptchaAfterPasswordScenario(browser);
    }
    if (downloadsRoot && runs("recording")) await runRecordingScenario(browser, downloadsRoot);
    if (runs("passcode")) await runPasscodeSignsInCase(browser);
    if (downloadsRoot && runs("downloads")) await runDownloadScenario(browser, downloadsRoot);
    if (runs("stuck-submit")) await runStuckSubmitScenario(browser);
    if (runs("sign-in-pages")) {
      await runLiveViewScenario(browser);
      await runFrameScenario(browser);
      await runHashSignInScenario(browser);
      await runNewPasswordFieldScenario(browser);
    }
    if (!runs("forms")) return;
    await runBitwardenBrowserSmoke(browser);
    await runAsteriskPasswordScenario(browser);
    for (const [method, path] of [
      ["password", "login"],
      ["otp", "login"],
      ["authenticator", "login"],
      ["password", "same-page"],
      ["password", "component"],
      ["password", "native-submit"],
    ] as const) {
      const tab = await runCauseEffect(
        browser.open(`https://authentication.openbot.test/${path}`, "secret-thread", "secret-agent"),
      );
      await presentedContentsAt(tab.url);
      const params = secretCall("submit_secret", `secret-${method}`, {
        tabId: tab.id,
        method,
        targets:
          method === "authenticator"
            ? Array.from({ length: 6 }, (_, index) => ({ kind: "css", selector: `#digit-${index}` }))
            : [{ kind: "css", selector: method === "password" ? "#password" : "#code" }],
        submission: "click",
        submitTarget: { kind: "css", selector: "#submit" },
      });
      try {
        const handoff = await runCauseEffect(browser.prepareSecret(params));
        if (handoff.vaultFillable !== (method === "password"))
          throw new Error(`The ${method} fields were classified wrongly for a vault fill.`);
        for (const tool of ["snapshot", "screenshot"]) {
          const capture = await runCauseEffect(
            browser.handleDynamicTool({ ...params, tool, arguments: { tabId: tab.id } }),
          );
          if (capture.success) throw new Error("Agent capture was not blocked while awaiting consent.");
        }
        const result = await runCauseEffect(
          browser.handleDynamicTool({
            ...params,
            tool: "evaluate",
            arguments: { tabId: tab.id, expression: "document.body.innerText" },
          }),
        );
        if (result.success) throw new Error("Authentication evaluation was not blocked.");
        const secret = method === "password" ? "fixture-password-729104" : "729104";
        if ((await runCauseEffect(handoff.submit(secret, false))) !== "submitted")
          throw new Error(`Secure ${method} submission did not navigate.`);
        const snapshot = await runCauseEffect(browser.snapshot(tab.id));
        if (JSON.stringify(snapshot).includes(secret)) throw new Error("Authentication value reached a snapshot.");
        if (!snapshot.url.endsWith("/complete")) throw new Error("Authentication fixture did not complete.");
      } finally {
        await runCauseEffect(browser.close(tab.id));
      }
    }
    for (const { selector, submission, vault } of [
      { selector: "#real-password", submission: "enter", vault: true },
      { selector: "#real-password", submission: "click", vault: true },
      { selector: "#masked-visible", submission: "click", vault: true },
      { selector: "#masked-visible", submission: "click", vault: false },
    ] as const) {
      const tab = await runCauseEffect(
        browser.open("https://authentication.openbot.test/hidden-password", "secret-thread", "secret-agent"),
      );
      try {
        await presentedContentsAt(tab.url);
        const label = `${selector} with submission=${submission} and vault=${vault}`;
        const prepared = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `secret-hidden-${selector}-${submission}-${vault}`, {
              tabId: tab.id,
              method: "password",
              targets: [{ kind: "css", selector }],
              submission,
              ...(submission === "click" ? { submitTarget: { kind: "css", selector: "#hidden-submit" } } : {}),
            }),
          ),
        ).then(
          (handoff) => ({ handoff, error: null }),
          (error: unknown) => ({ handoff: null, error: error instanceof Error ? error.message : String(error) }),
        );
        if (submission === "enter") {
          prepared.handoff?.cancel();
          if (!prepared.error?.includes("password field is hidden"))
            throw new Error("Enter submission was accepted for a hidden password field.");
          continue;
        }
        if (!prepared.handoff) throw new Error(`The hidden password form was refused for ${label}: ${prepared.error}`);
        if (!prepared.handoff.vaultFillable)
          throw new Error(`The hidden password form was not vault-fillable for ${label}.`);
        if ((await runCauseEffect(prepared.handoff.submit(HIDDEN_PASSWORD, vault))) !== "submitted")
          throw new Error(`The password was not entered for ${label}.`);
        const snapshot = await runCauseEffect(browser.snapshot(tab.id));
        if (JSON.stringify(snapshot).includes(HIDDEN_PASSWORD))
          throw new Error(`A hidden password value reached a snapshot for ${label}.`);
        if (!snapshot.url.endsWith("/complete"))
          throw new Error(`The hidden password form did not get the password for ${label}.`);
      } finally {
        await runCauseEffect(browser.close(tab.id));
      }
    }
    {
      const tab = await runCauseEffect(
        browser.open("https://authentication.openbot.test/address-change", "secret-thread", "secret-agent"),
      );
      try {
        const contents = await presentedContentsAt(tab.url);
        const handoff = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", "secret-address-change", {
              tabId: tab.id,
              method: "password",
              targets: [{ kind: "css", selector: "#password" }],
              submission: "click",
              submitTarget: { kind: "css", selector: "#submit" },
            }),
          ),
        );
        await contents.executeJavaScript(
          "history.replaceState({}, '', '/address-change?step=password'); history.pushState({}, '', '/address-change/password'); location.hash = 'password'",
        );
        const secret = "fixture-address-change-password-5531";
        if ((await runCauseEffect(handoff.submit(secret, false))) !== "submitted")
          throw new Error("A same-document address change stopped the secure password fill.");
        const snapshot = await runCauseEffect(browser.snapshot(tab.id));
        if (JSON.stringify(snapshot).includes(secret)) throw new Error("Authentication value reached a snapshot.");
        if (!snapshot.url.endsWith("/complete")) throw new Error("The address change fixture did not complete.");
      } finally {
        await runCauseEffect(browser.close(tab.id));
      }
    }
    const combinedPassword = "fixture-combined-password-418";
    const combinedCode = "604213";
    for (const path of ["combined", "combined-masked"]) {
      const tab = await runCauseEffect(
        browser.open(`https://authentication.openbot.test/${path}`, "secret-thread", "secret-agent"),
      );
      try {
        await presentedContentsAt(tab.url);
        const params = ({ saved = true, codeSelector = "#combined-code" } = {}): DynamicToolCallParams =>
          secretCall("submit_secret", "secret-combined", {
            tabId: tab.id,
            method: "password",
            ...(saved ? { loginId: "combined-login" } : {}),
            targets: [
              { kind: "css", selector: "#password" },
              { kind: "css", selector: codeSelector },
            ],
            digits: 6,
            submission: "click",
            submitTarget: { kind: "css", selector: "#combined-submit" },
          });
        const refused = await runCauseEffect(browser.prepareSecret(params({ saved: false }))).then(
          () => false,
          () => true,
        );
        if (!refused) throw new Error("Password and code targets were accepted without a saved login.");
        const wrongField = await runCauseEffect(browser.prepareSecret(params({ codeSelector: "#code" })));
        wrongField.cancel();
        if (wrongField.vaultFillable || !wrongField.withCode)
          throw new Error("A field that does not ask for a code was classified as a code field.");
        const handoff = await runCauseEffect(browser.prepareSecret(params()));
        if (!handoff.vaultFillable || !handoff.withCode)
          throw new Error("The password and code fields were classified wrongly for a vault fill.");
        if ((await runCauseEffect(handoff.submit(combinedPassword, true, combinedCode))) !== "submitted")
          throw new Error("The combined sign-in did not go on: a field was empty at the submit.");
        const snapshot = await runCauseEffect(browser.snapshot(tab.id));
        if ([combinedPassword, combinedCode].some((value) => JSON.stringify(snapshot).includes(value)))
          throw new Error("A combined sign-in value reached a snapshot.");
        if (!snapshot.url.endsWith("/complete")) throw new Error("Combined sign-in fixture did not complete.");
      } finally {
        await runCauseEffect(browser.close(tab.id));
      }
    }
    const vaultPassword = "fixture vault+password/518302";
    for (const [selector, fillable, path, outcome] of [
      ["#code", false, undefined, undefined],
      ["#get-password", true, "/login", "address-blocked"],
      ["#default-password", true, "/login", "address-blocked"],
      ["#override-password", true, "/login", "address-blocked"],
      ["#checked-password", true, "/login", "address-blocked"],
      ["#post-password", true, "/session", "submitted"],
      ["#masked-password", true, "/session", "submitted"],
      ["#script-password", true, "/complete", "submitted"],
    ] as const) {
      const tab = await runCauseEffect(
        browser.open("https://authentication.openbot.test/login", "secret-thread", "secret-agent"),
      );
      try {
        const handoff = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `vault-${selector}`, {
              tabId: tab.id,
              method: "password",
              targets: [{ kind: "css", selector }],
              submission: "enter",
            }),
          ),
        );
        if (handoff.vaultFillable !== fillable) {
          handoff.cancel();
          throw new Error(`${selector} was classified wrongly for a vault password.`);
        }
        if (!path) {
          handoff.cancel();
          continue;
        }
        const result = await runCauseEffect(handoff.submit(vaultPassword, true));
        const snapshot = await runCauseEffect(browser.snapshot(tab.id));
        if (new URL(snapshot.url).pathname !== path || result !== outcome)
          throw new Error(
            `A vault password in ${selector} reached ${snapshot.url} (${result}), not ${path} (${outcome}).`,
          );
      } finally {
        await runCauseEffect(browser.close(tab.id));
      }
    }
    const layoutTab = await runCauseEffect(
      browser.open("https://authentication.openbot.test/login", "secret-thread", "secret-agent"),
    );
    try {
      for (const [selector, fillable] of [
        ["#otp", true],
        ["#totpmfa", true],
        ["#okta-code", true],
        ["#okta-second-code", false],
        ["#fallback-code", false],
        ["#squarespace-code", true],
        ["#userid", true],
        ["#answer", true],
        ["#promo-code", false],
        ["#plain-form-code", false],
        ["#recovery-otp", false],
        ["#sms-otp", false],
        ["#two-factor-phone", false],
        ["#code", false],
        ["#page-code", true],
        ["#twofa_code", true],
        ["#twofa-sms-code", false],
        ["#floatingLabelInput5", true],
        ["#floatingLabelInput6", false],
        ["#floatingLabelInput7", false],
        ["#floatingLabelInput8", false],
        ["#heading-code", true],
        ["#dialog-code", true],
        ["#plain-dialog-code", false],
        ["#emailed-page-code", false],
        ["#headed-code", false],
        ["#sign_in_totp_code", true],
        ["#masked-otp", true],
        ["#masked-backup", false],
        ["#masked-plain-code", false],
        ["#two-factor-password", false],
        ["#mfa-login", false],
        ["#post-password", false],
      ] as const) {
        const handoff = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `vault-code-layout-${selector}`, {
              tabId: layoutTab.id,
              method: "authenticator",
              targets: [{ kind: "css", selector }],
              submission: "enter",
            }),
          ),
        );
        handoff.cancel();
        if (handoff.vaultFillable !== fillable) throw new Error(`${selector} was classified wrongly for a vault code.`);
      }
    } finally {
      await runCauseEffect(browser.close(layoutTab.id));
    }
    for (const [selector, method, change] of [
      ["#code", "otp", "document.querySelector('#code').name = 'changed'"],
      [
        "#post-password",
        "password",
        "const button = document.createElement('button'); button.setAttribute('formmethod', 'get'); document.querySelector('#post-password').form.append(button)",
      ],
    ] as const) {
      const staleTab = await runCauseEffect(
        browser.open("https://authentication.openbot.test/login", "secret-thread", "secret-agent"),
      );
      try {
        const handoff = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `stale-${selector}`, {
              tabId: staleTab.id,
              method,
              targets: [{ kind: "css", selector }],
              submission: "on_input",
            }),
          ),
        );
        const contents = contentsAt(staleTab.url);
        await contents.executeJavaScript(`${change}; true`);
        let rejected = false;
        try {
          await runCauseEffect(handoff.submit(method === "otp" ? "729104" : "fixture-password-729104", false));
        } catch {
          rejected = true;
        }
        if (!rejected) throw new Error(`A changed authentication target ${selector} was accepted.`);
        if ((await contents.executeJavaScript(`document.querySelector('${selector}').value`)) !== "")
          throw new Error(`A changed authentication target ${selector} received a value.`);
      } finally {
        await runCauseEffect(browser.close(staleTab.id));
      }
    }
    for (const [targets, submitTarget, expected] of [
      [
        [{ kind: "css", selector: "#password" }],
        { kind: "css", selector: "#missing-submit" },
        "submitTarget: No element matches CSS selector: #missing-submit. Correct",
      ],
      [[{ kind: "css", selector: "#submit" }], { kind: "css", selector: "#submit" }, "The field target is not"],
      [[{ kind: "css", selector: "#password" }], undefined, "submission=click needs submitTarget"],
    ] as const) {
      const wrongTab = await runCauseEffect(
        browser.open("https://authentication.openbot.test/login", "secret-thread", "secret-agent"),
      );
      try {
        const failure = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `wrong-${expected}`, {
              tabId: wrongTab.id,
              method: "password",
              targets,
              submission: "click",
              ...(submitTarget ? { submitTarget } : {}),
            }),
          ),
        ).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        if (!failure?.includes(expected))
          throw new Error(`A wrong authentication target gave an unclear error: ${failure ?? "none"}`);
      } finally {
        await runCauseEffect(browser.close(wrongTab.id));
      }
    }
    let vaultFillable = false;
    const signup: Array<{ confirm: string; result: string; path: string }> = [];
    for (const [confirm, expected] of [
      ["#confirm", "submitted"],
      ["#name", "must both be password fields"],
    ] as const) {
      const signupTab = await runCauseEffect(
        browser.open("https://authentication.openbot.test/signup", "secret-thread", "secret-agent"),
      );
      try {
        await presentedContentsAt(signupTab.url);
        const result = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `signup-${confirm}`, {
              tabId: signupTab.id,
              method: "password",
              targets: [
                { kind: "css", selector: "#password" },
                { kind: "css", selector: confirm },
              ],
              submission: "click",
              submitTarget: { kind: "css", selector: "#submit" },
            }),
          ),
        ).then(
          async (handoff) => {
            vaultFillable ||= handoff.vaultFillable;
            if (!handoff.newPassword) throw new Error("A sign-up password and confirmation were not a new password.");
            return runCauseEffect(handoff.submit(vaultPassword, true));
          },
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        const snapshot = await runCauseEffect(browser.snapshot(signupTab.id));
        signup.push({ confirm, result, path: new URL(snapshot.url).pathname });
        if (!result.includes(expected) || (expected === "submitted") !== snapshot.url.endsWith("/complete"))
          throw new Error(`A sign-up fill with ${confirm} gave ${result} at ${snapshot.url}.`);
        if (JSON.stringify(snapshot).includes(vaultPassword)) throw new Error("A sign-up password reached a snapshot.");
      } finally {
        await runCauseEffect(browser.close(signupTab.id));
      }
    }
    if (!vaultFillable) throw new Error("A sign-up password and confirmation were not vault-fillable.");
    await writeJsonReport(".openbot-build/browser-secret-confirm-password.json", {
      status: "passed",
      vaultFillable,
      signup,
    });
    const mirroredTab = await runCauseEffect(
      browser.open("https://authentication.openbot.test/mirrored", "secret-thread", "secret-agent"),
    );
    try {
      const mirroredContents = await presentedContentsAt(mirroredTab.url);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", "mirrored-value", {
            tabId: mirroredTab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "click",
            submitTarget: { kind: "css", selector: "#submit" },
          }),
        ),
      );
      const secret = "fixture-password-385617";
      const submission = await runCauseEffect(handoff.submit(secret, false));
      const page = z
        .object({ answer: z.string(), value: z.string(), attribute: z.string().nullable() })
        .parse(
          await mirroredContents.executeJavaScript(
            "({ answer: document.querySelector('#answer').textContent, value: document.querySelector('#password').value, attribute: document.querySelector('#password').getAttribute('value') })",
            true,
          ),
        );
      const snapshot = JSON.stringify(await runCauseEffect(browser.snapshot(mirroredTab.id)));
      const report = {
        status:
          submission === "submitted" &&
          mirroredPageLoads === 1 &&
          page.answer === "Wrong password" &&
          page.value === secret &&
          !page.attribute &&
          !snapshot.includes(secret)
            ? "passed"
            : "issues_found",
        submission,
        pageLoads: mirroredPageLoads,
        answerKept: page.answer === "Wrong password",
        passwordKept: page.value === secret,
        attributeEmpty: !page.attribute,
        snapshotHasValue: snapshot.includes(secret),
      };
      await writeJsonReport(".openbot-build/browser-secret-mirrored-value.json", report);
      if (report.status !== "passed")
        throw new Error(`A same-document sign-in lost its answer: ${JSON.stringify(report)}`);
    } finally {
      await runCauseEffect(browser.close(mirroredTab.id));
    }
    await runResendPasswordCase(browser, () => resendLeaks);
    const modalTab = await runCauseEffect(
      browser.open("https://authentication.openbot.test/modal", "secret-thread", "secret-agent"),
    );
    try {
      const modalContents = await presentedContentsAt(modalTab.url);
      await modalContents.executeJavaScript(
        "document.querySelector('#verify').showModal(); document.querySelector('#code').value = '482913';",
        true,
      );
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", "dialog-value", {
            tabId: modalTab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "on_input",
          }),
        ),
      );
      const secret = "fixture-password-964301";
      const submission = await runCauseEffect(handoff.submit(secret, false));
      const page = z
        .object({ open: z.boolean(), code: z.string(), copy: z.string().optional() })
        .parse(
          await modalContents.executeJavaScript(
            "({ open: document.querySelector('#verify').open, code: document.querySelector('#code').value, copy: document.querySelector('#strength').dataset.value })",
            true,
          ),
        );
      const read = await runCauseEffect(browser.snapshot(modalTab.id));
      const snapshot = JSON.stringify(read);
      const listed = JSON.stringify(browser.listTabs().find((tab) => tab.id === modalTab.id));
      let dialogCall = 0;
      const run = (name: string, args: DynamicToolCallParams["arguments"]) =>
        runCauseEffect(browser.handleDynamicTool(secretCall(name, `dialog-${name}-${++dialogCall}`, args))).then(
          (result) => ({
            success: result.success,
            text: result.contentItems.map((item) => (item.type === "inputText" ? item.text : "")).join(" "),
          }),
          (error: unknown) => ({ success: false, text: String(error) }),
        );
      const tool = (name: string, args: DynamicToolCallParams["arguments"]) =>
        run(name, args).then((result) => result.success);
      const partialWaitRefused = !(await tool("wait_for", {
        tabId: modalTab.id,
        text: secret.slice(0, 4),
        timeoutMs: 1_000,
      }));
      const cssTargetRefused = !(await tool("click", {
        tabId: modalTab.id,
        target: { kind: "css", selector: `[data-value^="${secret.slice(0, 4)}"]` },
      }));
      const validate = read.elements.find((element) => element.name === "Validate");
      const refClickWorks =
        validate !== undefined &&
        (await tool("click", {
          tabId: modalTab.id,
          target: { kind: "ref", ref: validate.ref, revision: read.revision },
        }));
      const freshRef = async (name: string) => {
        const fresh = await runCauseEffect(browser.snapshot(modalTab.id));
        const element = fresh.elements.find((item) => item.name === name);
        return element && { kind: "ref", ref: element.ref, revision: fresh.revision };
      };
      const uploadRoot = await mkdtemp(join(tmpdir(), "openbot-secret-upload-"));
      const inputBehindModalHidden = (await freshRef("Upload Behind")) === undefined;
      const { hiddenUploadWorks, transparentUploadWorks, hiddenRefClickRefused, uploadedNames } = await (async () => {
        try {
          const resumePath = join(uploadRoot, "resume.txt");
          await writeFile(resumePath, "resume fixture");
          const uploadByRef = async (name: string) => {
            const target = await freshRef(name);
            return (
              target !== undefined && (await tool("upload_files", { tabId: modalTab.id, target, paths: [resumePath] }))
            );
          };
          const hiddenTarget = await freshRef("Upload Resume");
          const hiddenClick = hiddenTarget && (await run("click", { tabId: modalTab.id, target: hiddenTarget }));
          return {
            hiddenUploadWorks: await uploadByRef("Upload Resume"),
            transparentUploadWorks: await uploadByRef("Upload Cover Letter"),
            hiddenRefClickRefused:
              hiddenClick !== undefined && !hiddenClick.success && hiddenClick.text.includes("Use upload_files"),
            uploadedNames: z
              .array(z.string())
              .parse(
                await modalContents.executeJavaScript(
                  "['#resume', '#cover'].map((selector) => document.querySelector(selector).files[0]?.name ?? '')",
                  true,
                ),
              ),
          };
        } finally {
          await rm(uploadRoot, { recursive: true, force: true });
        }
      })();
      const hiddenUploadsReachPage = uploadedNames.every((name) => name === "resume.txt");
      const screenshotRefused = await runCauseEffect(browser.screenshot(modalTab.id)).then(
        () => false,
        () => true,
      );
      const snapshotNames = async (body: string, script = "") => {
        await modalContents.executeJavaScript(
          `document.body.innerHTML = ${JSON.stringify(body)}; ${script}; true`,
          true,
        );
        const { elements } = await runCauseEffect(browser.snapshot(modalTab.id));
        return elements.map((element) => element.name);
      };
      const upload = (name: string) => `<label for="file">${name}</label><input id="file" type="file" hidden>`;
      const strayInputKeepsHiddenPage = (
        await snapshotNames(
          '<input type="file" hidden aria-label="Stray"><main aria-hidden="true"><button>Main</button></main>',
        )
      ).includes("Main");
      const ariaHiddenInputKeepsHiddenPage = (
        await snapshotNames(
          '<input type="file" aria-hidden="true" aria-label="Stray"><main aria-hidden="true"><button>Main</button></main>',
        )
      ).includes("Main");
      const modalNames = await snapshotNames(
        `<input type="file" aria-label="Behind"><dialog><button>First</button></dialog><dialog><button>Second</button>${upload("Top file")}</dialog>`,
        "document.querySelectorAll('dialog').forEach((dialog) => dialog.showModal())",
      );
      const shownInputBehindModalHidden = modalNames.includes("Second") && !modalNames.includes("Behind");
      const topModalUploadListed = modalNames.includes("Top file");
      const formFieldNamesKeepUpload = (
        await snapshotNames(
          `<dialog><form><input name="matches"><input name="getRootNode"><input name="parentElement">${upload("Form file")}</form></dialog>`,
          "document.querySelector('dialog').showModal()",
        )
      ).includes("Form file");
      const hiddenDialogUploadListed = (
        await snapshotNames(
          `<p>Page</p><div role="dialog" aria-hidden="true" style="position:fixed;inset:0">${upload("Dialog file")}</div>`,
        )
      ).includes("Dialog file");
      const report = {
        status:
          submission === "submitted" &&
          modalPageLoads === 1 &&
          page.open &&
          page.code === "482913" &&
          page.copy === secret &&
          !snapshot.includes(secret) &&
          !listed.includes(secret) &&
          screenshotRefused &&
          partialWaitRefused &&
          cssTargetRefused &&
          refClickWorks &&
          hiddenUploadWorks &&
          transparentUploadWorks &&
          hiddenRefClickRefused &&
          inputBehindModalHidden &&
          strayInputKeepsHiddenPage &&
          ariaHiddenInputKeepsHiddenPage &&
          shownInputBehindModalHidden &&
          topModalUploadListed &&
          formFieldNamesKeepUpload &&
          hiddenDialogUploadListed &&
          hiddenUploadsReachPage
            ? "passed"
            : "issues_found",
        submission,
        pageLoads: modalPageLoads,
        dialogOpen: page.open,
        codeKept: page.code === "482913",
        pageKeepsCopy: page.copy === secret,
        snapshotHasValue: snapshot.includes(secret),
        tabListHasValue: listed.includes(secret),
        screenshotRefused,
        partialWaitRefused,
        cssTargetRefused,
        refClickWorks,
        hiddenUploadWorks,
        transparentUploadWorks,
        hiddenRefClickRefused,
        inputBehindModalHidden,
        strayInputKeepsHiddenPage,
        ariaHiddenInputKeepsHiddenPage,
        shownInputBehindModalHidden,
        topModalUploadListed,
        formFieldNamesKeepUpload,
        hiddenDialogUploadListed,
        uploadedNames,
      };
      await writeJsonReport(".openbot-build/browser-secret-dialog.json", report);
      if (report.status !== "passed")
        throw new Error(`A password fill in a dialog lost the dialog or showed the value: ${JSON.stringify(report)}`);
    } finally {
      await runCauseEffect(browser.close(modalTab.id));
    }
    const stuckTab = await runCauseEffect(
      browser.open("https://authentication.openbot.test/stuck", "secret-thread", "secret-agent"),
    );
    try {
      const stuckContents = contentsAt(stuckTab.url);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", "takeover-view", {
            tabId: stuckTab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "on_input",
          }),
        ),
      );
      const secret = "fixture-password-640271";
      const loadsBefore = stuckPageLoads;
      const submission = await runCauseEffect(handoff.submit(secret, false)).catch(() => "failed" as const);
      const keptAfterSubmit = stuckPageLoads === loadsBefore;
      const refused = await runCauseEffect(browser.startView(stuckTab.id, () => {})).then(
        async (stop) => {
          await runCauseEffect(stop());
          return false;
        },
        () => true,
      );
      await runCauseEffect(browser.beginTakeover(stuckTab.id));
      let frames = 0;
      const stopView = await runCauseEffect(
        browser.startView(stuckTab.id, () => {
          frames += 1;
        }),
      );
      try {
        const deadline = Date.now() + 10_000;
        while (frames === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        await runCauseEffect(stopView());
      }
      const page = await stuckContents.executeJavaScript(
        "JSON.stringify([document.title, document.querySelector('#password')?.value ?? null, document.body.innerText])",
        true,
      );
      browser.endTakeover(stuckTab.id);
      const report = {
        status:
          submission === "submitted" && keptAfterSubmit && refused && frames > 0 && !page.includes(secret)
            ? "passed"
            : "issues_found",
        submission,
        keptAfterSubmit,
        viewRefusedBeforeTakeover: refused,
        takeoverViewFrames: frames > 0,
        secretInPage: page.includes(secret),
      };
      await writeJsonReport(".openbot-build/browser-secret-takeover-view.json", report);
      if (report.status !== "passed")
        throw new Error(`The takeover view of a protected tab is wrong: ${JSON.stringify(report)}`);
    } finally {
      await runCauseEffect(browser.close(stuckTab.id));
    }
    const lostResults: Record<string, { passed: boolean; [detail: string]: boolean | number | string }> = {};
    for (const ending of [
      "after-fill",
      "after-fill-online",
      "during-fill",
      "fragment-after-fill",
      "fragment-after-fill-online",
    ] as const) {
      lostPageOffline = false;
      const fragment = ending.startsWith("fragment-") ? "#/sign-up" : "";
      const staysOffline = ending.endsWith("after-fill");
      const lostTab = await runCauseEffect(
        browser.open(`https://authentication.openbot.test/lost${fragment}`, "secret-thread", "secret-agent"),
      );
      try {
        const lostContents = contentsAt(lostTab.url);
        const handoff = await runCauseEffect(
          browser.prepareSecret(
            secretCall("submit_secret", `lost-${ending}`, {
              tabId: lostTab.id,
              method: "password",
              targets: [{ kind: "css", selector: "#password" }],
              submission: "on_input",
            }),
          ),
        );
        await lostContents.executeJavaScript("document.querySelector('#password').id = 'rendered-again'", true);
        const loadsBefore = lostPageLoads;
        const title = () => browser.listTabs().find((tab) => tab.id === lostTab.id)?.title;
        let protectedAfterFill: boolean | "none" = "none";
        let recovery: { cleared: boolean; agentSnapshotAtOnce: boolean } | undefined;
        if (ending !== "during-fill") {
          await runCauseEffect(handoff.submit("fixture-password-118204", true)).catch(() => undefined);
          protectedAfterFill = title() === "Secure authentication";
          lostPageOffline = staysOffline;
          await runCauseEffect(browser.beginTakeover(lostTab.id));
          browser.endTakeover(lostTab.id, true);
          const recovered = browser.takeoverRecovery(lostTab.id);
          const cleared = recovered ? await runCauseEffect(recovered) : undefined;
          const agentSnapshot = await runCauseEffect(
            browser.handleDynamicTool(secretCall("snapshot", `lost-snapshot-${ending}`, { tabId: lostTab.id })),
          ).then(
            (result) => result.success,
            () => false,
          );
          recovery = cleared === undefined ? undefined : { cleared, agentSnapshotAtOnce: agentSnapshot };
        } else {
          const fill = runCauseEffect(handoff.submit("fixture-password-118204", true)).catch(() => undefined);
          browser.endTakeover(lostTab.id);
          await fill;
        }
        const deadline = Date.now() + 15_000;
        while (title() === "Secure authentication" && Date.now() < deadline)
          await new Promise((resolve) => setTimeout(resolve, 50));
        const released = title() !== "Secure authentication";
        const address = lostContents.getURL();
        const snapshotWorks = await runCauseEffect(browser.snapshot(lostTab.id)).then(
          () => true,
          () => false,
        );
        const closed = await runCauseEffect(
          browser.handleDynamicTool(secretCall("close_tab", `lost-close-${ending}`, { tabId: lostTab.id })),
        ).then(
          (result) =>
            result.success || result.contentItems.map((item) => (item.type === "inputText" ? item.text : "")).join(" "),
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        const recoveryPassed =
          ending === "during-fill" ||
          (protectedAfterFill === true &&
            recovery?.agentSnapshotAtOnce === true &&
            recovery.cleared === staysOffline &&
            address === (staysOffline ? "about:blank" : lostTab.url));
        lostResults[ending] = {
          passed: released && snapshotWorks && closed === true && recoveryPassed,
          protectedAfterFill,
          recoveryCleared: recovery === undefined ? "none" : recovery.cleared,
          agentSnapshotAtOnce: recovery?.agentSnapshotAtOnce ?? "none",
          address,
          reloadAttempts: lostPageLoads - loadsBefore,
          released,
          snapshotWorks,
          closed,
        };
      } finally {
        await runCauseEffect(browser.close(lostTab.id));
      }
    }
    lostPageOffline = false;
    await runFragmentAddressViewCase(browser);
    const heldTab = await runCauseEffect(
      browser.open("https://authentication.openbot.test/lost", "secret-thread", "secret-agent"),
    );
    try {
      const heldContents = contentsAt(heldTab.url);
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", "held-fill", {
            tabId: heldTab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "on_input",
          }),
        ),
      );
      const tool = (name: string, args: DynamicToolCallParams["arguments"]) =>
        runCauseEffect(browser.handleDynamicTool(secretCall(name, `held-${name}`, args))).then(
          (result) =>
            result.success || result.contentItems.map((item) => (item.type === "inputText" ? item.text : "")).join(" "),
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
      const protectedError = (result: unknown) =>
        typeof result === "string" && result.includes("protected during authentication");
      const closeWithCardRefused = protectedError(await tool("close_tab", { tabId: heldTab.id }));
      await heldContents.executeJavaScript("document.querySelector('#password').id = 'rendered-again'", true);
      await runCauseEffect(handoff.submit("fixture-password-118204", true)).catch(() => undefined);
      const held = browser.listTabs().find((tab) => tab.id === heldTab.id)?.title === "Secure authentication";
      const snapshotRefused = protectedError(await tool("snapshot", { tabId: heldTab.id }));
      const navigateRefused = protectedError(await tool("navigate", { tabId: heldTab.id, direction: "reload" }));
      const closed = await tool("close_tab", { tabId: heldTab.id });
      lostResults.held = {
        passed:
          held &&
          closeWithCardRefused &&
          snapshotRefused &&
          navigateRefused &&
          closed === true &&
          !browser.listTabs().some((tab) => tab.id === heldTab.id),
        held,
        closeWithCardRefused,
        snapshotRefused,
        navigateRefused,
        closed,
      };
    } finally {
      await runCauseEffect(browser.close(heldTab.id));
    }
    const lostReport = {
      status: Object.values(lostResults).every((result) => result.passed) ? "passed" : "issues_found",
      ...lostResults,
    };
    await writeJsonReport(".openbot-build/browser-secret-ended-fill.json", lostReport);
    if (lostReport.status !== "passed")
      throw new Error(`A tab stayed locked after its saved login ended: ${JSON.stringify(lostReport)}`);
    process.stdout.write("BrowserHost: secure password, OTP and authenticator handoff passed.\n");
  } finally {
    protocol.unhandle("https");
  }
}

async function runFragmentAddressViewCase(browser: BrowserHost): Promise<void> {
  const results: Record<string, { passed: boolean; [detail: string]: boolean | number | string }> = {};
  for (const [name, path] of [
    ["failed-entry", "/lost"],
    ["page-shows-password", "/stuck"],
  ] as const) {
    const tab = await runCauseEffect(
      browser.open(`https://authentication.openbot.test${path}#/sign-up`, "secret-thread", "secret-agent"),
    );
    try {
      const contents = contentsAt(tab.url);
      const secret = "fixture-fragment-password-7315";
      const handoff = await runCauseEffect(
        browser.prepareSecret(
          secretCall("submit_secret", `fragment-${name}`, {
            tabId: tab.id,
            method: "password",
            targets: [{ kind: "css", selector: "#password" }],
            submission: "on_input",
          }),
        ),
      );
      if (name === "failed-entry")
        await contents.executeJavaScript("document.querySelector('#password').id = 'rendered-again'", true);
      const submission = await runCauseEffect(handoff.submit(secret, false)).catch(() => "failed" as const);
      let documents = 0;
      contents.on("did-navigate", (_event, url) => {
        if (url === tab.url) documents += 1;
      });
      await runCauseEffect(browser.beginTakeover(tab.id));
      const view = await runCauseEffect(browser.startView(tab.id, () => {})).then(
        async (stop) => {
          await runCauseEffect(stop());
          return "shown";
        },
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      const password = await contents.executeJavaScript("document.querySelector('#password')?.value ?? null", true);
      browser.endTakeover(tab.id);
      const recovery = browser.takeoverRecovery(tab.id);
      if (recovery) await runCauseEffect(recovery);
      const snapshot = await runCauseEffect(browser.snapshot(tab.id));
      const canGoBack = browser.listTabs().find((item) => item.id === tab.id)?.canGoBack === true;
      results[name] = {
        passed:
          submission === (name === "failed-entry" ? "failed" : "submitted") &&
          view === "shown" &&
          documents === 1 &&
          password === "" &&
          snapshot.url === tab.url &&
          snapshot.elements.length > 0 &&
          !JSON.stringify(snapshot).includes(secret) &&
          !canGoBack,
        submission,
        view,
        documents,
        formIsEmpty: password === "",
        addressAfterCancel: snapshot.url,
        elementsAfterCancel: snapshot.elements.length,
        canGoBack,
      };
    } finally {
      await runCauseEffect(browser.close(tab.id));
    }
  }
  const report = {
    status: Object.values(results).every((result) => result.passed) ? "passed" : "issues_found",
    ...results,
  };
  await writeJsonReport(".openbot-build/browser-secret-fragment-address.json", report);
  if (report.status !== "passed")
    throw new Error(`A sign-in page with a # in its address did not load again: ${JSON.stringify(report)}`);
}

async function runResendPasswordCase(browser: BrowserHost, leaks: () => number): Promise<void> {
  const tab = await runCauseEffect(
    browser.open("https://authentication.openbot.test/resend", "secret-thread", "secret-agent"),
  );
  try {
    const contents = await presentedContentsAt(tab.url);
    const secret = "fixture-resend-password-2207";
    const password = await runCauseEffect(
      browser.prepareSecret(
        secretCall("submit_secret", "resend-password", {
          tabId: tab.id,
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "click",
          submitTarget: { kind: "css", selector: "#continue" },
        }),
      ),
    );
    const passwordSubmission = await runCauseEffect(password.submit(secret, false));
    const page = z
      .object({ kept: z.boolean(), attribute: z.string().nullable() })
      .parse(
        await contents.executeJavaScript(
          `({ kept: document.querySelector('#password').value === ${JSON.stringify(secret)}, attribute: document.querySelector('#password').getAttribute('value') })`,
          true,
        ),
      );
    await contents.executeJavaScript(
      "location.href = '/resend-leak?password=' + encodeURIComponent(document.querySelector('#password').value)",
      true,
    );
    await contents.executeJavaScript(
      "window.open('/resend-leak?popup=' + encodeURIComponent(document.querySelector('#password').value))",
      true,
    );
    await contents.executeJavaScript("document.querySelector('#password').type = 'text'", true);
    const shownScreenshotRefused = await runCauseEffect(browser.screenshot(tab.id)).then(
      () => false,
      () => true,
    );
    await contents.executeJavaScript("document.querySelector('#password').type = 'password'", true);
    const read = await runCauseEffect(browser.snapshot(tab.id));
    const codeField = read.elements.find((element) => element.name === "Email code");
    const verify = read.elements.find((element) => element.name === "Verify");
    if (!codeField || !verify) throw new Error("The same-page code step is not in the snapshot.");
    const code = await runCauseEffect(
      browser.prepareSecret(
        secretCall("submit_secret", "resend-code", {
          tabId: tab.id,
          method: "otp",
          targets: [{ kind: "ref", ref: codeField.ref, revision: read.revision }],
          submission: "click",
          submitTarget: { kind: "ref", ref: verify.ref, revision: read.revision },
        }),
      ),
    );
    const codeSubmission = await runCauseEffect(code.submit("482913", false));
    const done = await runCauseEffect(browser.snapshot(tab.id));
    const report = {
      status:
        passwordSubmission === "submitted" &&
        codeSubmission === "submitted" &&
        page.kept &&
        !page.attribute &&
        shownScreenshotRefused &&
        !JSON.stringify(read).includes(secret) &&
        leaks() === 0 &&
        done.url.endsWith("/complete")
          ? "passed"
          : "issues_found",
      passwordSubmission,
      codeSubmission,
      passwordKept: page.kept,
      attributeEmpty: !page.attribute,
      shownScreenshotRefused,
      snapshotHasValue: JSON.stringify(read).includes(secret),
      leakedNavigations: leaks(),
      signedIn: done.url.endsWith("/complete"),
    };
    await writeJsonReport(".openbot-build/browser-secret-resend-password.json", report);
    if (report.status !== "passed")
      throw new Error(`A same-page code step lost the password: ${JSON.stringify(report)}`);
  } finally {
    await runCauseEffect(browser.close(tab.id));
  }
}
