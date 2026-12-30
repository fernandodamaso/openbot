import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { join } from "node:path";
import type { BrowserTab } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { app, type BrowserWindow, type WebContents } from "electron";
import { BrowserHost } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  argument,
  destroyFixture,
  fixturePaths,
  fixtureProgress,
  hiddenFixtureWindow,
  launchFixture,
  listenOnLoopback,
  loadedContents,
  writeFixtureReport,
} from "./browser-electron-fixture";
import { selfSignedCertificate } from "./self-signed-certificate";

const PUBLIC_HOST = "public-camera.example";
const DIGEST_NONCE = "fixture-nonce";

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");

app.commandLine.appendSwitch("ignore-certificate-errors");
app.commandLine.appendSwitch("host-resolver-rules", `MAP ${PUBLIC_HOST} 127.0.0.1`);

const USERNAME = "fixture-user";
const PASSWORD = "fixture-password";
const WRONG_PASSWORD = "fixture-wrong";
const FORM = `<input id="name"><input id="password" type="password"><button id="send" onclick="send('/api/form')">Sign in</button>
<script>
window.answers = [];
window.send = (url, options = {}) => {
  fetch(url, { method: "POST", body: "staff", ...options }).then(
    (response) => window.answers.push(response.status),
    () => window.answers.push("failed"),
  );
};
</script>`;
const { phase, recordCases, passedReport, reportFailure } = fixtureProgress(runId);
const requests: { path: string; authorization: "none" | "right" | "wrong" }[] = [];

const md5 = (text: string) => createHash("md5").update(text).digest("hex");

function digestAuthorization(request: IncomingMessage, header: string): "right" | "wrong" {
  const fields = new Map(
    [...header.slice("Digest ".length).matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]+))/gu)].map((match) => [
      match[1] ?? "",
      match[2] ?? match[3] ?? "",
    ]),
  );
  const known = md5(`${USERNAME}:Camera:${PASSWORD}`);
  const method = md5(`${request.method ?? "GET"}:${fields.get("uri") ?? ""}`);
  const expected = md5(
    `${known}:${DIGEST_NONCE}:${fields.get("nc") ?? ""}:${fields.get("cnonce") ?? ""}:${fields.get("qop") ?? ""}:${method}`,
  );
  return fields.get("username") === USERNAME && fields.get("response") === expected ? "right" : "wrong";
}

function authorization(request: IncomingMessage): "none" | "right" | "wrong" {
  const header = request.headers.authorization;
  if (!header) return "none";
  if (header.startsWith("Digest ")) return digestAuthorization(request, header);
  return header === `Basic ${Buffer.from(`${USERNAME}:${PASSWORD}`).toString("base64")}` ? "right" : "wrong";
}

function page(response: ServerResponse, status: number, title: string, body = "", headers = {}): void {
  response.writeHead(status, { "Content-Type": "text/html; charset=utf-8", ...headers });
  response.end(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
}

function site(request: IncomingMessage, response: ServerResponse): void {
  const url = new URL(request.url ?? "/", "https://fixture");
  const sent = authorization(request);
  requests.push({ path: url.pathname, authorization: sent });
  if (url.pathname === "/open") {
    const embed = url.searchParams.has("image")
      ? '<img src="/image">'
      : url.searchParams.has("frame")
        ? '<iframe src="/frame"></iframe>'
        : "";
    page(response, 200, "open", embed);
    return;
  }
  if (url.pathname === "/form") {
    page(response, 200, "form", FORM);
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    if (sent === "right") page(response, 200, "signed-in");
    else page(response, 401, "unauthorized", "", { "WWW-Authenticate": 'Basic realm="Gate"' });
    return;
  }
  if (url.pathname === "/camera") {
    if (sent === "right") page(response, 200, "camera-open");
    else
      page(response, 401, "unauthorized", "", {
        "WWW-Authenticate": `Digest realm="Camera", qop="auth", nonce="${DIGEST_NONCE}", algorithm=MD5`,
      });
    return;
  }
  const realm =
    url.pathname === "/other"
      ? "Other"
      : url.pathname === "/image"
        ? "Image"
        : url.pathname === "/frame"
          ? "Frame"
          : "Files";
  if (sent === "right" && url.pathname === "/files") {
    page(response, 200, "files-open");
    return;
  }
  page(response, 401, "unauthorized", "", { "WWW-Authenticate": `Basic realm="${realm}"` });
}

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
let secureServer: ReturnType<typeof createHttpsServer> | undefined;
const plain = createHttpServer(site);

void launchFixture(fixtureRoot, main);

async function main(): Promise<void> {
  phase("entry-start");
  try {
    secureServer = createHttpsServer(selfSignedCertificate(fixtureRoot, "127.0.0.1"), site);
    const secureOrigin = `https://127.0.0.1:${await listenOnLoopback(secureServer)}`;
    const plainOrigin = `http://127.0.0.1:${await listenOnLoopback(plain)}`;
    await app.whenReady();
    phase("electron-ready");
    window = hiddenFixtureWindow();
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"));
    const host = browser;
    const tabOf = (tabId: string) => host.listTabs().find((tab) => tab.id === tabId);
    const changed = (test: () => boolean) =>
      new Promise<void>((resolve) => {
        if (test()) {
          resolve();
          return;
        }
        const stop = host.onChanged(() => {
          if (!test()) return;
          stop();
          resolve();
        });
      });
    const settled = (tabId: string, test: (tab: BrowserTab) => boolean) =>
      changed(() => {
        const tab = tabOf(tabId);
        return tab !== undefined && !tab.loading && test(tab);
      });

    phase("cases");
    const tab = await runCauseEffect(host.open(`${secureOrigin}/files`, "fixture-thread", "fixture-agent"));
    await settled(tab.id, (current) => current.httpSignIn !== undefined && current.title === "unauthorized");
    assert.deepEqual(tabOf(tab.id)?.httpSignIn, { origin: secureOrigin });
    recordCases("https-prompt-shows-and-page-loads");

    const snapshot = await runCauseEffect(host.snapshot(tab.id));
    assert.equal(snapshot.challenge?.vendor, "http-sign-in");
    assert.equal(snapshot.challenge?.status, "needs-user");
    assert.equal(snapshot.emptyPageNote, undefined, "A page that needs a sign-in has the empty page note.");
    assert.match(snapshot.challenge?.next ?? "", /request_takeover/u);
    recordCases("snapshot-tells-agent-to-ask-for-takeover");

    const beforeWrong = requests.length;
    await runCauseEffect(host.answerHttpSignIn({ tabId: tab.id, username: USERNAME, password: WRONG_PASSWORD }));
    await settled(tab.id, (current) => current.httpSignIn?.refused === true);
    assert.deepEqual(tabOf(tab.id)?.httpSignIn, { origin: secureOrigin, refused: true });
    const wrongTries = requests.slice(beforeWrong).filter((entry) => entry.authorization === "wrong");
    assert.equal(wrongTries.length, 1, "The host sent the wrong answer more than once.");
    recordCases("wrong-answer-sent-once-and-refused");

    const beforeRight = requests.length;
    await runCauseEffect(host.answerHttpSignIn({ tabId: tab.id, username: USERNAME, password: PASSWORD }));
    await settled(tab.id, (current) => current.title === "files-open");
    assert.equal(tabOf(tab.id)?.httpSignIn, undefined);
    assert.ok(requests.slice(beforeRight).some((entry) => entry.path === "/files" && entry.authorization === "right"));
    recordCases("right-answer-signs-in-and-closes-prompt");

    await assert.rejects(
      runCauseEffect(host.answerHttpSignIn({ tabId: tab.id, username: USERNAME, password: PASSWORD })),
      (error: unknown) => String(error).includes(sourceText("error.backend.browserHttpSignInInactive")),
    );
    recordCases("answer-without-prompt-refused");

    const other = await runCauseEffect(host.open(`${secureOrigin}/other`, "fixture-thread", "fixture-agent"));
    await settled(other.id, (current) => current.httpSignIn !== undefined);
    const beforeCancel = requests.length;
    await runCauseEffect(host.answerHttpSignIn({ tabId: other.id, cancel: true }));
    await settled(other.id, (current) => current.httpSignIn === undefined);
    assert.equal(tabOf(other.id)?.title, "unauthorized");
    assert.equal(requests.length, beforeCancel, "A cancel loaded the page again.");
    recordCases("cancel-closes-prompt-and-keeps-page");

    await runCauseEffect(host.loadUrl(other.id, `${secureOrigin}/other`));
    await settled(other.id, (current) => current.httpSignIn !== undefined);
    await runCauseEffect(host.loadUrl(other.id, `${secureOrigin}/open`));
    await settled(other.id, (current) => current.title === "open");
    assert.equal(tabOf(other.id)?.httpSignIn, undefined);
    recordCases("navigation-closes-prompt");

    const cameraTab = await runCauseEffect(host.open(`${plainOrigin}/camera`, "fixture-thread", "fixture-agent"));
    await settled(cameraTab.id, (current) => current.httpSignIn !== undefined && current.title === "unauthorized");
    assert.deepEqual(tabOf(cameraTab.id)?.httpSignIn, { origin: plainOrigin });
    assert.equal((await runCauseEffect(host.snapshot(cameraTab.id))).challenge?.status, "needs-user");
    await assert.rejects(
      runCauseEffect(
        host.answerHttpSignIn({
          tabId: cameraTab.id,
          username: USERNAME,
          password: PASSWORD,
          origin: "http://other.local",
        }),
      ),
      (error: unknown) => String(error).includes(sourceText("error.backend.browserHttpSignInInactive")),
    );
    assert.deepEqual(tabOf(cameraTab.id)?.httpSignIn, { origin: plainOrigin });
    recordCases("answer-for-another-origin-refused");
    await assert.rejects(
      runCauseEffect(host.answerHttpSignIn({ tabId: cameraTab.id, username: USERNAME, password: PASSWORD })),
      (error: unknown) => String(error).includes(sourceText("error.backend.browserHttpSignInInactive")),
    );
    assert.deepEqual(tabOf(cameraTab.id)?.httpSignIn, { origin: plainOrigin });
    recordCases("local-http-answer-without-origin-refused");
    await runCauseEffect(
      host.answerHttpSignIn({ tabId: cameraTab.id, username: USERNAME, password: PASSWORD, origin: plainOrigin }),
    );
    await settled(cameraTab.id, (current) => current.title === "camera-open");
    assert.equal(tabOf(cameraTab.id)?.httpSignIn, undefined);
    recordCases("local-http-digest-prompt-signs-in");

    const publicOrigin = `http://${PUBLIC_HOST}:${new URL(plainOrigin).port}`;
    const publicTab = await runCauseEffect(host.open(`${publicOrigin}/files`, "fixture-thread", "fixture-agent"));
    await settled(publicTab.id, (current) => current.title === "unauthorized");
    assert.equal(tabOf(publicTab.id)?.httpSignIn, undefined);
    const publicSnapshot = await runCauseEffect(host.snapshot(publicTab.id));
    assert.equal(publicSnapshot.challenge?.vendor, "http-sign-in");
    assert.equal(publicSnapshot.challenge?.status, "blocked");
    assert.equal(publicSnapshot.emptyPageNote, undefined, "A page that needs a sign-in has the empty page note.");
    assert.doesNotMatch(publicSnapshot.challenge?.next ?? "", /call request_takeover:/u);
    await runCauseEffect(host.loadUrl(publicTab.id, `${publicOrigin}/open`));
    await settled(publicTab.id, (current) => current.title === "open");
    assert.equal((await runCauseEffect(host.snapshot(publicTab.id))).challenge, undefined);
    recordCases("public-http-prompt-not-shown-agent-told");

    const imageTab = await runCauseEffect(host.open(`${secureOrigin}/open?image`, "fixture-thread", "fixture-agent"));
    await changed(() => requests.some((entry) => entry.path === "/image"));
    await settled(imageTab.id, (current) => current.title === "open");
    assert.equal(tabOf(imageTab.id)?.httpSignIn, undefined);
    recordCases("subresource-prompt-not-shown");

    const frameTab = await runCauseEffect(host.open(`${secureOrigin}/open?frame`, "fixture-thread", "fixture-agent"));
    await changed(() => requests.some((entry) => entry.path === "/frame"));
    await settled(frameTab.id, (current) => current.title === "open");
    assert.equal(tabOf(frameTab.id)?.httpSignIn, undefined);
    recordCases("frame-prompt-not-shown");

    const openForm = async (name: string) => {
      const url = `${secureOrigin}/form?${name}`;
      const loaded = loadedContents(host, url);
      const formTab = await runCauseEffect(host.open(url, "fixture-thread", "fixture-agent"));
      const contents = await loaded;
      await contents.session.clearAuthCache();
      await contents.session.closeAllConnections();
      return { id: formTab.id, contents };
    };
    const send = (contents: WebContents, path: string, options = "{}") =>
      contents.executeJavaScript(`window.send(${JSON.stringify(path)}, ${options})`);
    const until = async (what: string, test: () => boolean | Promise<boolean>) => {
      const deadline = Date.now() + 10_000;
      while (!(await test())) {
        assert(Date.now() < deadline, `This did not occur: ${what}.`);
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    const arrived = (path: string) => until(`request ${path}`, () => requests.some((entry) => entry.path === path));
    const answers = async (contents: WebContents, count: number): Promise<unknown[]> => {
      let list: unknown[] = [];
      await until(`${count} answers`, async () => {
        list = await contents.executeJavaScript("window.answers");
        return list.length >= count;
      });
      return list;
    };
    const boxOpen = (tabId: string) => until("the box opens", () => tabOf(tabId)?.httpSignIn !== undefined);
    const boxClosed = (tabId: string) => until("the box closes", () => tabOf(tabId)?.httpSignIn === undefined);
    const right = { username: USERNAME, password: PASSWORD };

    const form = await openForm("answer");
    await form.contents.executeJavaScript('document.querySelector("#name").value = "typed"');
    let refusals = 0;
    form.contents.on("login", (_event, details) => {
      if (!details.firstAuthAttempt) refusals += 1;
    });
    await send(form.contents, "/api/first");
    await boxOpen(form.id);
    await send(form.contents, "/api/second");
    await arrived("/api/second");
    assert.deepEqual(tabOf(form.id)?.httpSignIn, { origin: secureOrigin });
    assert.deepEqual(await answers(form.contents, 0), [], "A background request did not wait for the box.");
    const waiting = (await runCauseEffect(host.snapshot(form.id))).challenge;
    assert.equal(waiting?.status, "needs-user");
    assert.match(waiting?.next ?? "", /request of this page waits/u);
    recordCases("background-request-waits-and-agent-told");
    await runCauseEffect(host.answerHttpSignIn({ tabId: form.id, username: USERNAME, password: WRONG_PASSWORD }));
    assert.deepEqual(tabOf(form.id)?.httpSignIn, { origin: secureOrigin, refused: true });
    await until("both requests ask again", () => refusals === 2);
    recordCases("background-wrong-answer-asks-again");
    const loads = requests.filter((entry) => entry.path === "/form").length;
    await runCauseEffect(host.answerHttpSignIn({ tabId: form.id, ...right }));
    assert.deepEqual(await answers(form.contents, 2), [200, 200]);
    assert.equal(tabOf(form.id)?.httpSignIn, undefined);
    assert.equal(await form.contents.executeJavaScript('document.querySelector("#name").value'), "typed");
    assert.equal(requests.filter((entry) => entry.path === "/form").length, loads, "The answer loaded the page again.");
    recordCases("background-answer-continues-every-request-without-reload");

    const polling = await openForm("limit");
    for (const index of [1, 2, 3, 4, 5, 6]) await send(polling.contents, `/api/limit-${index}`);
    assert.deepEqual(await answers(polling.contents, 2), [401, 401], "More than 4 requests wait.");
    await runCauseEffect(host.answerHttpSignIn({ tabId: polling.id, ...right }));
    assert.deepEqual(await answers(polling.contents, 6), [401, 401, 200, 200, 200, 200]);
    recordCases("background-requests-that-wait-have-a-limit");

    const cancelled = await openForm("cancel");
    await send(cancelled.contents, "/api/cancel");
    await boxOpen(cancelled.id);
    await runCauseEffect(host.answerHttpSignIn({ tabId: cancelled.id, cancel: true }));
    assert.deepEqual(await answers(cancelled.contents, 1), [401]);
    await send(cancelled.contents, "/api/cancel");
    assert.deepEqual(await answers(cancelled.contents, 2), [401, 401]);
    assert.equal(tabOf(cancelled.id)?.httpSignIn, undefined);
    recordCases("background-cancel-stays-quiet");
    await runCauseEffect(host.reload(cancelled.id));
    await send(cancelled.contents, "/api/cancel");
    await boxOpen(cancelled.id);
    recordCases("background-prompt-returns-after-page-load");
    await runCauseEffect(host.loadUrl(cancelled.id, `${secureOrigin}/open`));
    await settled(cancelled.id, (current) => current.title === "open");
    assert.equal(tabOf(cancelled.id)?.httpSignIn, undefined);
    recordCases("navigation-closes-background-prompt");

    const stopped = await openForm("abort");
    await send(stopped.contents, "/api/abort", "{ signal: (window.stop1 = new AbortController()).signal }");
    await boxOpen(stopped.id);
    await stopped.contents.executeJavaScript("window.stop1.abort()");
    await boxClosed(stopped.id);
    assert.deepEqual(await answers(stopped.contents, 1), ["failed"]);
    recordCases("ended-background-request-closes-prompt");
    await send(
      stopped.contents,
      `${plainOrigin.replace("127.0.0.1", "localhost")}/api/other`,
      '{ mode: "no-cors", credentials: "include" }',
    );
    await answers(stopped.contents, 2);
    assert.equal(tabOf(stopped.id)?.httpSignIn, undefined);
    recordCases("other-site-background-prompt-not-shown");
    await send(stopped.contents, "/api/close");
    await boxOpen(stopped.id);
    await runCauseEffect(host.close(stopped.id));
    recordCases("tab-with-background-prompt-closes");

    const secretForm = await openForm("secret");
    const prepared = await runCauseEffect(
      host.prepareSecret({
        namespace: "openbot_browser",
        tool: "submit_secret",
        threadId: "fixture-thread",
        ownerAgentId: "fixture-agent",
        turnId: "fixture-turn",
        callId: "fixture-secret",
        arguments: {
          tabId: secretForm.id,
          method: "password",
          targets: [{ kind: "css", selector: "#password" }],
          submission: "click",
          submitTarget: { kind: "css", selector: "#send" },
        },
      }),
    );
    const submitted = runCauseEffect(prepared.submit("staff-password", true));
    await arrived("/api/form");
    assert.equal(tabOf(secretForm.id)?.httpSignIn, undefined, "The box shows during a secure fill.");
    await submitted;
    assert.deepEqual(tabOf(secretForm.id)?.httpSignIn, { origin: secureOrigin });
    await runCauseEffect(host.answerHttpSignIn({ tabId: secretForm.id, ...right }));
    assert.deepEqual(await answers(secretForm.contents, 1), [200]);
    recordCases("background-prompt-shows-after-secure-fill");

    await writeFixtureReport(
      reportPath,
      passedReport({
        scope:
          "Owned hidden native process, temporary profile, and loopback HTTP and HTTPS fixture sites with HTTP Basic and Digest sign-in; a public-looking name mapped to loopback by host-resolver-rules. BrowserHost only: no Team API transport, no renderer, no real site, no proxy.",
      }),
    );
  } catch (error) {
    await reportFailure(reportPath, error);
  } finally {
    phase("native-cleanup");
    await destroyFixture(browser, window);
    for (const server of [secureServer, plain]) {
      if (!server?.listening) continue;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    app.exit(Number(process.exitCode ?? 0));
  }
}
