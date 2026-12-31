import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import type { BrowserSignInCookie } from "@openbot/contracts/team-protocol/browser-sign-in-v1";
import { app, type BrowserWindow, session, type WebContents, webContents } from "electron";
import { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { LocalSignInWindows } from "../src/main/local-sign-in-window";
import {
  argument,
  closeFixture,
  fixturePaths,
  fixtureProgress,
  hiddenFixtureWindow,
  launchFixture,
  listenOnLoopback,
  nextWindow,
  writeFixtureReport,
} from "./browser-electron-fixture";

function assertSandboxed(contents: WebContents, name: string): void {
  const metric = app.getAppMetrics().find((entry) => entry.pid === contents.getOSProcessId());
  assert.equal(metric?.sandboxed, true, `${name} is not in a sandbox.`);
}

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");

const { phase, recordCases, passedReport, reportFailure } = fixtureProgress(runId);
const SESSION_VALUE = "fixture-session";
const TOKEN_VALUE = "fixture-token";
const LOCATION_STATE = "navigator.permissions.query({ name: 'geolocation' }).then((state) => state.state)";
const PASSKEY_REQUEST = `(() => {
  const stop = new AbortController();
  const answer = navigator.credentials
    .get({ publicKey: { challenge: new Uint8Array(32) }, signal: stop.signal })
    .then(() => "signed in", (error) => error.name);
  stop.abort();
  return answer;
})()`;

let selfPageLoads = 0;
const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://fixture");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (url.pathname === "/sign-in") {
    response.setHeader("Set-Cookie", [
      `session=${SESSION_VALUE}; Path=/; HttpOnly`,
      "pref=dark; Path=/; Max-Age=3600; SameSite=Lax",
      "__cf_bm=fixture; Path=/",
      "cf_clearance=fixture; Path=/",
    ]);
    const other = url.searchParams.get("other") ?? "";
    response.end(
      `<!doctype html><meta charset="utf-8"><title>Sign in</title><script>document.cookie = "js=1; path=/"; localStorage.setItem("token", "${TOKEN_VALUE}");</script><iframe src="${other}/other"></iframe>`,
    );
    return;
  }
  if (url.pathname === "/welcome") {
    response.end(
      `<!doctype html><meta charset="utf-8"><title>Welcome</title><form method="post" action="/account"><input type="password" name="secret" value="fixture"></form><script>setTimeout(() => { document.title = "welcome-ready"; }, 1500);</script>`,
    );
    return;
  }
  if (url.pathname === "/account" && request.method === "POST") {
    response.writeHead(302, { "Set-Cookie": `session=${SESSION_VALUE}; Path=/; HttpOnly`, Location: "/code" });
    response.end();
    return;
  }
  if (url.pathname === "/code" && request.method === "GET") {
    response.setHeader("Set-Cookie", "step=code; Path=/; HttpOnly");
    response.end(
      `<!doctype html><meta charset="utf-8"><title>code</title><form method="post" action="/code"><input name="code" inputmode="numeric"></form><script>setTimeout(() => { document.title = "code-ready"; }, 1500);</script>`,
    );
    return;
  }
  if (url.pathname === "/code" && request.method === "POST") {
    response.writeHead(302, { Location: "/feed" });
    response.end();
    return;
  }
  if (url.pathname === "/self" && request.method === "GET") {
    selfPageLoads += 1;
    response.end(
      `<!doctype html><meta charset="utf-8"><title>self-form</title><form method="post"><input type="password" name="secret" value="fixture"></form>`,
    );
    return;
  }
  if (url.pathname === "/guarded") {
    response.end(
      `<!doctype html><meta charset="utf-8"><title>guarded</title><script>addEventListener("beforeunload", (event) => event.preventDefault());</script>`,
    );
    return;
  }
  if (url.pathname === "/reject" || url.pathname === "/self") {
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: "invalid_grant" }));
    return;
  }
  if (url.pathname === "/passkey") {
    const frame = url.searchParams.get("frame") ?? "";
    response.end(
      `<!doctype html><meta charset="utf-8"><title>Passkey</title><iframe allow="publickey-credentials-get *; geolocation *" src="${frame}/home"></iframe>`,
    );
    return;
  }
  if (url.pathname === "/other") {
    response.setHeader("Set-Cookie", "other=fixture; Path=/; SameSite=None; Secure");
    response.end("<!doctype html><title>Other</title>");
    return;
  }
  const signedIn = (request.headers.cookie ?? "").split("; ").includes(`session=${SESSION_VALUE}`);
  response.end(`<!doctype html><meta charset="utf-8"><title>${signedIn ? "signed-in" : "signed-out"}</title>`);
});

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
const signIns = new LocalSignInWindows(argument("page-preload"));

void launchFixture(fixtureRoot, main);

async function main(): Promise<void> {
  phase("entry-start");
  try {
    const fixturePort = await listenOnLoopback(server);
    const origin = `http://127.0.0.1:${fixturePort}`;
    const otherOrigin = `http://localhost:${fixturePort}`;
    await app.whenReady();
    phase("electron-ready");
    window = hiddenFixtureWindow();
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"), {
      browserProfile: (agentId) => (agentId === "own-session-agent" ? { kind: "agent" } : { kind: "shared" }),
    });
    const host = browser;
    const target = { serverId: "fixture-server", tabId: "" };

    phase("cases");
    const tab = await runCauseEffect(host.open(`${origin}/home`, "fixture-thread", "fixture-agent"));
    target.tabId = tab.id;
    const tabContents = webContents.getAllWebContents().find((item) => item.getURL() === tab.url);
    assert(tabContents, "Missing the tab contents.");
    assert.equal(tabContents.getTitle(), "signed-out");

    const created = nextWindow();
    const opened = runCauseEffect(signIns.open(target, `${origin}/sign-in?other=${encodeURIComponent(otherOrigin)}`));
    const signInWindow = await created;
    const contents = signInWindow.webContents;
    await loaded(contents);
    const signInSession = contents.session;
    assert.notEqual(signInSession, session.defaultSession, "The sign-in used the app session.");
    assert.notEqual(signInSession, tabContents.session, "The sign-in used the server browser session.");
    assert.equal(signInSession.isPersistent(), false, "The sign-in session is on disk.");
    if (process.platform !== "linux") {
      assertSandboxed(contents, "The sign-in page");
      recordCases("window-sandboxed");
    }
    assert.equal(await contents.executeJavaScript("typeof require"), "undefined");
    assert.deepEqual(await signInSession.cookies.get({ name: "session", url: origin }).then(names), ["session"]);
    assert.deepEqual(await session.defaultSession.cookies.get({ url: origin }).then(names), []);
    assert.deepEqual(await tabContents.session.cookies.get({ url: origin }).then(names), []);
    recordCases("window-own-memory-session", "window-no-node-require", "app-and-tab-sessions-untouched");

    assert.equal(
      await contents.executeJavaScript(
        "navigator.permissions.query({ name: 'geolocation' }).then((state) => state.state)",
      ),
      "denied",
    );
    recordCases("permission-refused");

    const popupCreated = nextWindow();
    await contents.executeJavaScript(`void window.open(${JSON.stringify(`${origin}/home`)}); true`, true);
    const popup = await popupCreated;
    assert.equal(popup.webContents.session, signInSession, "The popup has another session.");
    assert.equal(await popup.webContents.executeJavaScript("typeof require"), "undefined");
    if (process.platform !== "linux") assertSandboxed(popup.webContents, "The popup");
    assert.equal(await contents.executeJavaScript("window.open('about:blank') === null", true), true);
    recordCases("popup-same-session", "popup-other-scheme-refused");

    assert.deepEqual(
      await signInSession.cookies.get({ name: "other" }).then(names),
      ["other"],
      "No other-site cookie.",
    );
    const collected = await runCauseEffect(signIns.collect(false));
    assert.deepEqual(names(collected), ["js", "pref", "session"]);
    const byName = new Map(collected.map((cookie) => [cookie.name, cookie]));
    assert.equal(byName.get("session")?.domain, "127.0.0.1", "A host-only cookie got a domain.");
    assert.equal(byName.get("session")?.httpOnly, true);
    assert.equal(byName.get("session")?.expirationDate, null);
    assert.equal(byName.get("pref")?.sameSite, "lax");
    assert.equal(Number.isInteger(byName.get("pref")?.expirationDate), true);
    assert.deepEqual(signIns.target(), { ...target, host: "127.0.0.1" });
    recordCases("collect-site-only", "collect-drops-address-bound", "collect-keeps-attributes");
    const storage = await runCauseEffect(signIns.collectStorage());
    assert.equal(storage?.origin, origin);
    assert.deepEqual(storage?.entries, [{ name: "token", value: TOKEN_VALUE }]);
    recordCases("collect-storage-of-tab-site");

    const popupClosed = closed(popup);
    popup.close();
    await popupClosed;
    const windowClosed = closed(signInWindow);
    signInWindow.close();
    await windowClosed;
    await opened;
    assert.deepEqual(names(await runCauseEffect(signIns.collect(false))), ["js", "pref", "session"]);
    assert.deepEqual(await runCauseEffect(signIns.collectStorage()), storage, "A closed window lost the storage.");
    const reopenedCreated = nextWindow();
    const reopened = runCauseEffect(signIns.open(target, `${origin}/home`));
    const reopenedWindow = await reopenedCreated;
    assert.equal(reopenedWindow.webContents.session, signInSession, "Reopen made a new session.");
    recordCases("closed-window-keeps-sign-in", "closed-window-keeps-storage", "reopen-same-session");

    const foreign: BrowserSignInCookie = {
      name: "foreign",
      value: "fixture",
      domain: ".example.com",
      path: "/",
      secure: false,
      httpOnly: false,
      sameSite: "lax",
      expirationDate: null,
    };
    const none = { cookies: 0, storage: 0 };
    assert.deepEqual(await runCauseEffect(host.importSignIn(tab.id, [foreign])), none, "A foreign cookie was set.");
    const crafted = { ...foreign, name: "crafted", domain: "localhost#.127.0.0.1" };
    assert.deepEqual(await runCauseEffect(host.importSignIn(tab.id, [crafted])), none, "A crafted domain was set.");
    const foreignStorage = { origin: otherOrigin, entries: [{ name: "foreign", value: "fixture" }] };
    assert.deepEqual(await runCauseEffect(host.importSignIn(tab.id, [], foreignStorage)), none);
    assert.equal(await tabContents.executeJavaScript('localStorage.getItem("foreign")'), null);
    const reloaded = loaded(tabContents);
    assert.deepEqual(await runCauseEffect(host.importSignIn(tab.id, collected, storage)), { cookies: 3, storage: 1 });
    await reloaded;
    assert.equal(tabContents.getTitle(), "signed-in");
    assert.equal(await tabContents.executeJavaScript('localStorage.getItem("token")'), TOKEN_VALUE);
    assert.deepEqual(await tabContents.session.cookies.get({ url: origin }).then(names), ["js", "pref", "session"]);
    assert.deepEqual(await tabContents.session.cookies.get({ name: "foreign" }).then(names), []);
    assert.deepEqual(await tabContents.session.cookies.get({ name: "crafted" }).then(names), []);
    recordCases(
      "import-refuses-other-site",
      "import-refuses-crafted-domain",
      "import-refuses-other-origin-storage",
      "import-sets-site-cookies",
      "import-sets-tab-origin-storage",
      "import-reloads-signed-in",
    );

    const before = new Set(webContents.getAllWebContents());
    const ownTab = await runCauseEffect(host.open(`${origin}/home`, "own-session-thread", "own-session-agent"));
    const ownContents = webContents.getAllWebContents().find((item) => !before.has(item));
    assert(ownContents, "Missing the own-session tab contents.");
    assert.notEqual(ownContents.session, tabContents.session, "The agent tab uses the shared session.");
    const own: BrowserSignInCookie = { ...foreign, name: "own", domain: "127.0.0.1" };
    assert.deepEqual(await runCauseEffect(host.importSignIn(ownTab.id, [own])), { cookies: 1, storage: 0 });
    assert.deepEqual(await ownContents.session.cookies.get({ name: "own" }).then(names), ["own"]);
    assert.deepEqual(
      await tabContents.session.cookies.get({ name: "own" }).then(names),
      [],
      "Went to the shared session.",
    );
    await runCauseEffect(host.close(ownTab.id));
    recordCases("import-uses-agent-session");

    await runCauseEffect(signIns.discard());
    await reopened;
    assert.equal(reopenedWindow.isDestroyed(), true);
    assert.equal(signIns.target(), null);
    assert.deepEqual(await signInSession.cookies.get({}).then(names), []);
    assert.deepEqual(await runCauseEffect(signIns.collect(false)), []);
    recordCases("discard-closes-window", "discard-clears-session");

    const firstCreated = nextWindow();
    const first = runCauseEffect(signIns.open(target, `${origin}/sign-in`));
    const firstWindow = await firstCreated;
    await loaded(firstWindow.webContents);
    assert.deepEqual(await firstWindow.webContents.session.cookies.get({ name: "session" }).then(names), ["session"]);
    const secondCreated = nextWindow();
    const second = runCauseEffect(signIns.open({ ...target, tabId: "other-tab" }, `${origin}/home`));
    await first;
    assert.equal(firstWindow.isDestroyed(), true);
    const secondWindow = await secondCreated;
    await loaded(secondWindow.webContents);
    assert.equal(secondWindow.webContents.getTitle(), "signed-out", "The other tab got the sign-in of the first tab.");
    assert.deepEqual(await secondWindow.webContents.session.cookies.get({}).then(names), []);
    assert.equal(await secondWindow.webContents.executeJavaScript('localStorage.getItem("token")'), null);
    assert.deepEqual(signIns.target(), { ...target, tabId: "other-tab", host: "127.0.0.1" });
    await runCauseEffect(signIns.discard());
    await second;
    recordCases("other-tab-replaces-sign-in");

    const waitTarget = { ...target, tabId: "wait-tab" };
    const waitCreated = nextWindow();
    let waitEnded = false;
    const waitOpened = runCauseEffect(signIns.open(waitTarget, `${origin}/welcome`)).then(() => {
      waitEnded = true;
    });
    const waitWindow = await waitCreated;
    const waitContents = waitWindow.webContents;
    await titled(waitContents, "welcome-ready");
    const codeReady = titled(waitContents, "code-ready");
    await submitAndLoad(waitContents);
    assert.equal(new URL(waitContents.getURL()).pathname, "/code");
    await codeReady;
    assert.equal(waitEnded, false, "The wait ended at the code step.");
    assert.equal(waitWindow.isDestroyed(), false, "The window closed at the code step.");
    recordCases("code-step-keeps-window");

    await submitAndLoad(waitContents);
    assert.equal(new URL(waitContents.getURL()).pathname, "/feed");
    assert.equal(waitContents.getTitle(), "signed-in");
    assert.deepEqual(await waitContents.session.cookies.get({ name: "session" }).then(names), ["session"]);
    assert.equal(waitEnded, false, "The wait ended without Done.");
    assert.equal(waitWindow.isDestroyed(), false, "The window closed without Done.");
    recordCases("signed-in-page-keeps-window");

    const waitClosed = closed(waitWindow);
    waitWindow.close();
    await waitClosed;
    await waitOpened;
    assert.equal(waitEnded, true);
    assert.deepEqual(names(await runCauseEffect(signIns.collect(false))), ["session", "step"]);
    await runCauseEffect(signIns.discard());
    recordCases("close-ends-wait", "close-keeps-session-for-done");

    phase("restart");
    const restartTarget = { ...target, tabId: "restart-tab" };
    const restartCreated = nextWindow();
    let restartEnded = false;
    const restartOpened = runCauseEffect(signIns.open(restartTarget, `${origin}/welcome`)).then(() => {
      restartEnded = true;
    });
    const restartWindow = await restartCreated;
    const restartContents = restartWindow.webContents;
    await titled(restartContents, "welcome-ready");
    const rejected = loaded(restartContents);
    await restartContents.loadURL(`${origin}/reject`);
    await rejected;
    assert.equal(new URL(restartContents.getURL()).pathname, "/reject");
    await runCauseEffect(signIns.restart({ ...restartTarget, tabId: "other-tab" }));
    assert.equal(new URL(restartContents.getURL()).pathname, "/reject", "Another tab restarted the sign-in.");
    recordCases("restart-other-tab-ignored");

    await restartContents.session.cookies.set({ url: origin, name: "attempt", value: "1" });
    const restarted = titled(restartContents, "welcome-ready");
    await runCauseEffect(signIns.restart(restartTarget));
    await restarted;
    assert.equal(new URL(restartContents.getURL()).pathname, "/welcome");
    assert.equal(restartWindow.isDestroyed(), false, "The restart closed the window.");
    assert.equal(restartEnded, false, "The restart ended the wait.");
    assert.deepEqual(
      await restartContents.session.cookies.get({ name: "attempt" }).then(names),
      ["attempt"],
      "The restart cleared the session.",
    );
    recordCases("restart-loads-first-page", "restart-keeps-window-and-session");

    const restartClosed = closed(restartWindow);
    restartWindow.close();
    await restartClosed;
    await restartOpened;
    await runCauseEffect(signIns.discard());

    phase("restart-same-address");
    const selfTarget = { ...target, tabId: "self-tab" };
    const selfCreated = nextWindow();
    const selfOpened = runCauseEffect(signIns.open(selfTarget, `${origin}/self#sign-in`));
    const selfWindow = await selfCreated;
    const selfContents = selfWindow.webContents;
    await loaded(selfContents);
    await submitAndLoad(selfContents);
    assert.equal(selfContents.getURL(), `${origin}/self#sign-in`);
    assert.match(await selfContents.executeJavaScript("document.body.innerText"), /invalid_grant/u);
    const selfRestarted = titled(selfContents, "self-form");
    await runCauseEffect(signIns.restart(selfTarget));
    await selfRestarted;
    assert.equal(selfContents.getURL(), `${origin}/self#sign-in`);
    assert.equal(selfPageLoads, 2, "The restart did not load the sign-in page again.");
    recordCases("restart-same-address-with-fragment");

    phase("restart-leave-guard");
    await selfContents.loadURL(`${origin}/guarded`);
    assert.equal(await leaveRefused(selfContents, `${origin}/home`), true, "The page did not refuse to be left.");
    assert.equal(new URL(selfContents.getURL()).pathname, "/guarded");
    const guardPassed = titled(selfContents, "self-form");
    await runCauseEffect(signIns.restart(selfTarget));
    await guardPassed;
    assert.equal(selfWindow.isDestroyed(), false, "The restart closed the window of a guarded page.");
    recordCases("restart-passes-leave-guard");
    await selfContents.loadURL(`${origin}/guarded`);
    assert.equal(
      await leaveRefused(selfContents, `${origin}/home`),
      true,
      "The leave guard stayed off after a restart.",
    );
    recordCases("restart-restores-leave-guard");
    await runCauseEffect(signIns.discard());
    await selfOpened;

    if (process.platform !== "win32") {
      phase("passkey");
      const passkeyCreated = nextWindow();
      const frameOrigin = `http://frame.localhost:${fixturePort}`;
      const passkeyOpened = runCauseEffect(
        signIns.open(
          { ...target, tabId: "passkey-tab" },
          `${otherOrigin}/passkey?frame=${encodeURIComponent(frameOrigin)}`,
        ),
      );
      const passkeyContents = (await passkeyCreated).webContents;
      await loaded(passkeyContents);
      const passkeyPopupCreated = nextWindow();
      await passkeyContents.executeJavaScript(`void window.open(${JSON.stringify(`${otherOrigin}/home`)}); true`, true);
      const passkeyPopup = (await passkeyPopupCreated).webContents;
      await loaded(passkeyPopup);
      const passkeyFrame = passkeyContents.mainFrame.frames.find((frame) => frame.origin === frameOrigin);
      assert(passkeyFrame, "Missing the frame of the other site.");
      assert.deepEqual(
        {
          window: await passkeyContents.executeJavaScript(PASSKEY_REQUEST),
          popup: await passkeyPopup.executeJavaScript(PASSKEY_REQUEST),
          frame: await passkeyFrame.executeJavaScript(PASSKEY_REQUEST),
        },
        { window: "NotAllowedError", popup: "NotAllowedError", frame: "NotAllowedError" },
        "A passkey request with no window to answer it was not refused at once.",
      );
      assert.equal(await passkeyFrame.executeJavaScript("typeof require"), "undefined");
      assert.equal(await passkeyPopup.executeJavaScript(LOCATION_STATE), "denied");
      assert.equal(await passkeyFrame.executeJavaScript(LOCATION_STATE), "denied");
      await runCauseEffect(signIns.discard());
      await passkeyOpened;
      recordCases(
        "passkey-refused-in-window-popup-and-frame",
        "frame-no-node-require",
        "popup-and-frame-permission-refused",
      );
    }

    phase("site-scope");
    const siteOrigin = `http://account.shop.localhost:${fixturePort}`;
    const siteTab = await runCauseEffect(host.open(`${siteOrigin}/home`, "site-thread", "fixture-agent"));
    const siteCreated = nextWindow();
    const siteOpened = runCauseEffect(signIns.open({ ...target, tabId: siteTab.id }, `${siteOrigin}/home`));
    const siteWindow = await siteCreated;
    const siteSession = siteWindow.webContents.session;
    await siteSession.cookies.set({
      url: `http://manager.shop.localhost:${fixturePort}/`,
      name: "manager",
      value: "fixture",
    });
    await siteSession.cookies.set({
      url: `http://other.localhost:${fixturePort}/`,
      name: "elsewhere",
      value: "fixture",
    });
    assert.deepEqual(names(await runCauseEffect(signIns.collect(false))), []);
    const siteCookies = await runCauseEffect(signIns.collect(true));
    assert.deepEqual(names(siteCookies), ["manager"]);
    assert.equal(siteCookies[0]?.domain, "manager.shop.localhost", "The sibling cookie got a domain.");
    recordCases("collect-host-scope-drops-sibling", "collect-site-scope-keeps-sibling-only");
    assert.deepEqual(await runCauseEffect(host.importSignIn(siteTab.id, siteCookies)), none);
    const malformed = { ...foreign, name: "malformed", domain: "manager.shop.localhost/x" };
    assert.deepEqual(await runCauseEffect(host.importSignIn(siteTab.id, [malformed], null, true)), none);
    const elsewhere = { ...foreign, name: "elsewhere", domain: "other.localhost" };
    assert.deepEqual(await runCauseEffect(host.importSignIn(siteTab.id, [elsewhere], null, true)), none);
    assert.deepEqual(await runCauseEffect(host.importSignIn(siteTab.id, siteCookies, null, true)), {
      cookies: 1,
      storage: 0,
    });
    assert.deepEqual(await tabContents.session.cookies.get({ name: "manager" }).then(names), ["manager"]);
    assert.deepEqual(await tabContents.session.cookies.get({ name: "elsewhere" }).then(names), []);
    await runCauseEffect(signIns.discard());
    await siteOpened;
    await runCauseEffect(host.close(siteTab.id));
    recordCases(
      "import-host-scope-refuses-sibling",
      "import-site-scope-refuses-other-site",
      "import-site-scope-refuses-malformed-domain",
      "import-site-scope-sets-sibling",
    );

    await writeFixtureReport(
      reportPath,
      passedReport({
        scope:
          "Owned hidden native process, temporary profile, and loopback pages on two host names. The sign-in window on this computer and BrowserHost.importSignIn. No Team API transport, no remote host, no real site.",
      }),
    );
  } catch (error) {
    await reportFailure(reportPath, error);
  } finally {
    phase("native-cleanup");
    await runCauseEffect(signIns.discard());
    await closeFixture(browser, window, server);
  }
}

function names(cookies: readonly { name: string }[]): string[] {
  return cookies.map((cookie) => cookie.name).sort();
}

function loaded(contents: WebContents): Promise<void> {
  return new Promise((resolve) => contents.once("did-finish-load", () => resolve()));
}

async function submitAndLoad(contents: WebContents): Promise<void> {
  const done = loaded(contents);
  await contents.executeJavaScript("document.forms[0].submit(); true");
  await done;
}

async function leaveRefused(contents: WebContents, url: string): Promise<boolean> {
  const asked = new Promise<boolean>((resolve) =>
    contents.once("will-prevent-unload", (event) => resolve(!event.defaultPrevented)),
  );
  await contents.executeJavaScript(`location.href = ${JSON.stringify(url)}; true`, true);
  return asked;
}

function titled(contents: WebContents, title: string): Promise<void> {
  return new Promise((resolve) => {
    const listener = (_event: Electron.Event, value: string) => {
      if (value !== title) return;
      contents.off("page-title-updated", listener);
      resolve();
    };
    contents.on("page-title-updated", listener);
  });
}

function closed(window: BrowserWindow): Promise<void> {
  return new Promise((resolve) => window.once("closed", () => resolve()));
}
