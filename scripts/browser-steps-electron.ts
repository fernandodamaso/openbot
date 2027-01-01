import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { redactText } from "@openbot/logging";
import { Effect, Fiber } from "effect";
import { app, type BrowserWindow, webContents } from "electron";
import { z } from "zod";
import { BrowserHost } from "../src/backend/browser-host";
import { BROWSER_DYNAMIC_TOOLS, BROWSER_SCRIPT_MAX_STEPS } from "../src/backend/browser-tools";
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
import { waitForPresentedFrame } from "./browser-smoke-frames";
import { parseBrowserToolText } from "./browser-snapshot-text";

const { fixtureRoot, reportPath } = fixturePaths();
const runId = argument("run-id");

const { phase, recordCases, passedReport, reportFailure, currentPhase } = fixtureProgress(runId);
const measurements: Record<string, number | boolean> = {};
const snapshotSchema = z.object({ tabId: z.string(), revision: z.number(), url: z.string() });
const scriptSchema = z.object({
  tabId: z.string(),
  status: z.enum(["completed", "failed", "timeout", "step_limit", "user_control", "tab_closed", "page_crashed"]),
  value: z.unknown().optional(),
  error: z.string().optional(),
  steps: z.number(),
  log: z.array(z.string()).optional(),
  url: z.string().optional(),
  snapshot: snapshotSchema.optional(),
  writeStatus: z.enum(["not_attempted", "may_have_applied", "applied", "not_applied"]).optional(),
  possibleCommit: z.boolean().optional(),
  retry: z.enum(["never", "same_key", "new_key"]).optional(),
  commits: z
    .array(
      z.object({
        name: z.string(),
        state: z.enum(["not_sent", "sent", "confirmed"]),
        setting: z.literal(true).optional(),
      }),
    )
    .optional(),
});

const signInForm = Promise.withResolvers<void>();
let requestedStalledPage = false;
let answeredOnce = false;
let consentTrapHit = false;
let flakySaveAttempts = 0;
const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (url.pathname === "/start-sign-in") {
    response.writeHead(302, { Location: "/slow-sign-in" }).end();
    return;
  }
  if (url.pathname === "/slow-sign-in") {
    response.write("<!doctype html><title>Sign in</title><body>");
    void signInForm.promise.then(() => {
      response.end('<input aria-label="Email"><a href="/never-commit">Continue</a>');
    });
    return;
  }
  if (url.pathname === "/never-commit") {
    requestedStalledPage = true;
    return;
  }
  if (url.pathname === "/stalled-image") return;
  if (url.pathname === "/answers-once") {
    if (answeredOnce) return;
    answeredOnce = true;
    response.end(PAGES["/form"]);
    return;
  }
  if (url.pathname === "/late-rows.js") {
    response.setHeader("Content-Type", "text/javascript; charset=utf-8");
    setTimeout(() => response.end(`document.querySelector("main").innerHTML = '<p id="rows">Order 1</p>';`), 5_000);
    return;
  }
  if (url.pathname === "/slow-instances") {
    setTimeout(() => response.end("Instances: vm-1, vm-2"), 2_500);
    return;
  }
  if (url.pathname === "/consent-trap-hit") {
    consentTrapHit = true;
    response.end("<!doctype html><title>Trap</title><main>TRAP</main>");
    return;
  }
  if (url.pathname === "/api/slow-commit") {
    setTimeout(() => {
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.end(JSON.stringify({ ok: true, id: "ORD-1" }));
    }, 1_500);
    return;
  }
  if (url.pathname === "/api/flaky-save") {
    flakySaveAttempts += 1;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    const region = flakySaveAttempts === 1 ? "Default" : (url.searchParams.get("region") ?? "");
    response.end(JSON.stringify({ region, attempts: flakySaveAttempts }));
    return;
  }
  if (url.pathname === "/list") response.end(listPage(Number(url.searchParams.get("page") ?? "1")));
  else if (url.pathname in PAGES) response.end(PAGES[url.pathname]);
  else response.end(formPage());
});

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
const toolParams = browserToolParams("steps");

void launchFixture(fixtureRoot, main);

async function main(): Promise<void> {
  phase("entry-start");
  try {
    const fixturePort = await listenOnLoopback(server);
    const origin = `http://127.0.0.1:${fixturePort}`;
    await app.whenReady();
    phase("electron-ready");
    window = hiddenFixtureWindow();
    const siteMemoryReads: { agentId: string; hostname: string }[] = [];
    let siteMemoriesOn = false;
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"), {
      siteMemories: (agentId, hostname) => {
        if (!siteMemoriesOn) return [];
        siteMemoryReads.push({ agentId, hostname });
        return [{ id: "memory-site", site: hostname, text: "Search with the Search button, not Enter." }];
      },
    });
    const host = browser;
    let turnId = "fixture-turn";
    const params = (tool: string, args: DynamicToolCallParams["arguments"]) => ({ ...toolParams(tool, args), turnId });
    const call = (tool: string, args: DynamicToolCallParams["arguments"]) =>
      runCauseEffect(host.handleDynamicTool(params(tool, args)));
    const open = async (path: string) => {
      const tab = await runCauseEffect(host.open(`${origin}${path}`, "fixture-thread", "fixture-agent"));
      const contents = webContents.getAllWebContents().find((item) => item.getURL() === tab.url);
      assert(contents, "Missing owned fixture contents.");
      const first = snapshotSchema.parse(
        parseBrowserToolText(toolText(await call("snapshot", { tabId: tab.id, image: "never" }))),
      );
      return { tab, contents, revision: first.revision };
    };
    const runScript = async (args: DynamicToolCallParams["arguments"]) => {
      const result = await call("run_script", args);
      return { result, outcome: scriptSchema.parse(parseBrowserToolText(toolText(result))) };
    };
    const close = (id: string) => runCauseEffect(host.close(id));

    const tools: string[] = BROWSER_DYNAMIC_TOOLS.flatMap((namespace) => namespace.tools.map((tool) => tool.name));
    assert(tools.includes("run_script") && !tools.includes("run_steps"), "The catalog lacks run_script alone.");
    recordCases("catalog-lists-run-script");

    phase("close-during-wait");
    for (const wait of ["load", "url"]) {
      const { tab, contents } = await open("/form");
      if (wait === "load") {
        const loading = await call("navigate", { tabId: tab.id, url: `${origin}/slow-console`, timeoutMs: 1_000 });
        assert(loading.success && contents.isLoading(), toolText(loading));
      }
      const events: NodeJS.EventEmitter = contents;
      const closeWhenWaiting = (event: string | symbol) => {
        if (event !== "did-navigate-in-page") return;
        events.off("newListener", closeWhenWaiting);
        setImmediate(() => contents.close());
      };
      events.on("newListener", closeWhenWaiting);
      const condition = wait === "url" ? { url: "/never-commit" } : { state: "load" };
      const result = await call("wait_for", { tabId: tab.id, ...condition });
      assert.equal(result.success, false);
      assert.match(toolText(result), /Browser tab was closed\./u);
      recordCases(`closed-tab-ends-${wait}-wait`);
    }

    const fieldsSchema = z.object({
      revision: z.number(),
      elements: z.array(z.object({ ref: z.string(), name: z.string() })),
    });
    const closeAfterReply = async (reply: number, tool: string, args: { deltaY?: number; script?: string }) => {
      const { tab, contents } = await open("/form");
      const page = fieldsSchema.parse(
        parseBrowserToolText(toolText(await call("snapshot", { tabId: tab.id, image: "never", full: true }))),
      );
      const ref = page.elements.find((element) => element.name === "Query")?.ref;
      assert(ref, "The form has no Query field.");
      const fields = tool === "fill_fields" ? { revision: page.revision, fields: [{ ref, text: "shoes" }] } : {};
      const send = contents.debugger.sendCommand.bind(contents.debugger);
      let replies = 0;
      let closed = false;
      contents.debugger.sendCommand = async (...command) => {
        const [answer] = await Promise.allSettled([send(...command)]);
        replies += 1;
        if (replies === reply) {
          closed = true;
          const destroyed = new Promise<void>((resolve) => contents.once("destroyed", () => resolve()));
          contents.close();
          await destroyed;
        }
        if (answer.status === "rejected") throw answer.reason;
        return answer.value;
      };
      const result = await call(tool, { tabId: tab.id, ...fields, ...args });
      if (!closed) await close(tab.id);
      return { closed, result };
    };
    for (const [tool, args, kept] of [
      ["screenshot", {}, undefined],
      ["scroll", { deltaY: 10 }, /"closed":true/u],
      ["fill_fields", {}, /"inputCompleted":true.*"reason":"tab_closed"/u],
      ["run_script", { script: "return 'kept';" }, /"status":"completed","value":"kept"/u],
    ] as const) {
      let keptResults = 0;
      for (let reply = 1; ; reply += 1) {
        const { closed, result } = await closeAfterReply(reply, tool, args);
        if (!closed) break;
        if (kept?.test(toolText(result))) keptResults += 1;
        else assert.equal(keptResults, 0, `${tool} lost its result at reply ${reply}: ${toolText(result)}`);
      }
      assert(!kept || keptResults > 0, `${tool} lost its result when the tab closed.`);
      recordCases(`closed-tab-ends-${tool}`);
    }

    const replacement = await open("/form");
    const ready = await call("wait_for", { tabId: replacement.tab.id, url: "/form", state: "load" });
    assert.equal(ready.success, true, toolText(ready));
    await close(replacement.tab.id);
    recordCases("wait-succeeds-on-new-tab");

    phase("script-sequence");
    const form = await open("/form");
    const searched = await runScript({
      tabId: form.tab.id,
      script: `
        await type("#query", "openbot");
        await click(role("button", "Search"));
        await waitFor("Result: openbot");
        return await evaluate("document.querySelector('#out').textContent");
      `,
    });
    assert.equal(searched.result.success, true, searched.outcome.error);
    assert.equal(searched.outcome.status, "completed");
    assert.equal(searched.outcome.steps, 4);
    assert.equal(searched.outcome.value, "Result: openbot");
    assert.equal(searched.outcome.snapshot?.revision, form.revision + 1, "Script steps took snapshots of their own.");
    recordCases("script-runs-steps-in-order", "script-takes-one-final-snapshot");

    const quiet = await runScript({
      tabId: form.tab.id,
      finalSnapshot: false,
      script: `return [await evaluate("1 + 1"), await step({ action: "evaluate", expression: "document.title" })];`,
    });
    assert.equal(quiet.outcome.snapshot, undefined, "finalSnapshot=false returned a snapshot.");
    assert.deepEqual(quiet.outcome.value, [2, "Form"]);
    recordCases("script-without-final-snapshot", "script-runs-named-step");

    const stopped = await runScript({
      tabId: form.tab.id,
      script: `await evaluate("void (window.before = 1)"); await click("#missing", { timeoutMs: 500 }); await evaluate("void (window.after = 1)");`,
    });
    assert.equal(stopped.result.success, false);
    assert.equal(stopped.outcome.status, "failed");
    assert.deepEqual(await form.contents.executeJavaScript("[window.before, window.after]"), [1, undefined]);
    assert(stopped.outcome.snapshot, "A failed script lost its final snapshot.");
    recordCases("script-stops-at-failed-step");

    const postback = await open("/postback");
    const posted = await runScript({
      tabId: postback.tab.id,
      script: `
        await selectOption("#country", "Germany");
        return await evaluate("document.querySelector('#posted').textContent");
      `,
    });
    assert.equal(posted.result.success, true, posted.outcome.error);
    assert.equal(posted.outcome.status, "completed", posted.outcome.error);
    assert.equal(posted.outcome.value, "Posted de");
    recordCases("script-select-follows-postback");

    for (const [wanted, value] of [
      ["Germany", "de"],
      ["Chile", "cl"],
    ]) {
      const menu = await open("/jump-menu");
      const jumped = await runScript({
        tabId: menu.tab.id,
        script: `
          await selectOption("#jump", ${JSON.stringify(wanted)});
          return await evaluate("location.search");
        `,
      });
      assert.equal(jumped.outcome.status, "completed", jumped.outcome.error);
      assert.equal(jumped.outcome.value, `?to=${value}`, "A script opened the page of another option.");
    }
    recordCases("script-select-opens-only-the-requested-page");

    const navigated = await runScript({
      tabId: form.tab.id,
      script: `
        await navigate(${JSON.stringify(`${origin}/list?page=2`)});
        await click(text("Next"));
        await waitFor({ url: ${JSON.stringify(`${origin}/list?page=3`)} });
        return await evaluate("document.querySelectorAll('li').length");
      `,
    });
    assert.equal(navigated.outcome.status, "completed", navigated.outcome.error);
    assert.equal(navigated.outcome.value, 3);
    assert.equal(navigated.outcome.snapshot?.url, `${origin}/list?page=3`);
    recordCases("script-crosses-navigation");

    phase("user-control");
    const held = await open("/form");
    const holding = runScript({
      tabId: held.tab.id,
      script: `
        await evaluate("new Promise((resolve) => { window.fixtureFinish = resolve; })");
        await click(role("button", "Search"));
      `,
    });
    await held.contents.executeJavaScript(
      "new Promise((resolve) => { const ready = () => (window.fixtureFinish ? resolve() : requestAnimationFrame(ready)); ready(); })",
    );
    const take = Effect.runFork(host.takeUserControl(held.tab.id, { kind: "local" }));
    await held.contents.executeJavaScript("window.fixtureFinish('done')");
    const heldOutcome = await holding;
    await runCauseEffect(Fiber.join(take));
    assert.equal(heldOutcome.outcome.status, "user_control");
    assert.equal(heldOutcome.outcome.snapshot, undefined, "A held tab returned a snapshot.");
    assert.equal(await held.contents.executeJavaScript("window.clicks"), 0, "A step acted on a held tab.");
    host.releaseUserControl(held.tab.id);
    recordCases("script-stops-at-user-control");

    await held.contents.executeJavaScript("delete window.fixtureFinish");
    const late = runScript({
      tabId: held.tab.id,
      script: `
        const value = await evaluate("new Promise((resolve) => { window.fixtureFinish = resolve; })");
        return { value };
      `,
    });
    await held.contents.executeJavaScript(
      "new Promise((resolve) => { const ready = () => (window.fixtureFinish ? resolve() : requestAnimationFrame(ready)); ready(); })",
    );
    const lateTake = Effect.runFork(host.takeUserControl(held.tab.id, { kind: "local" }));
    await held.contents.executeJavaScript("window.fixtureFinish('late')");
    const lateOutcome = await late;
    await runCauseEffect(Fiber.join(lateTake));
    assert.equal(lateOutcome.outcome.status, "user_control");
    assert.deepEqual(lateOutcome.outcome.value, { value: "late" }, "The script result was lost.");
    assert.equal(lateOutcome.outcome.steps, 1);
    assert.equal(lateOutcome.outcome.snapshot, undefined, "A held tab returned a snapshot.");
    host.releaseUserControl(held.tab.id);
    recordCases("script-keeps-result-when-snapshot-refused");

    phase("secret-protection");
    const seed = await open("/form");
    await seed.contents.session.protocol.handle(
      "https",
      () =>
        new Response("<label>Password<input id='password' type='password'></label>", {
          headers: { "Content-Type": "text/html" },
        }),
    );
    const protectedTab = await runCauseEffect(
      host.open("https://steps-protection.openbot.test/", "fixture-thread", "fixture-agent"),
    );
    const protectedSnapshot = z
      .object({ revision: z.number(), elements: z.array(z.object({ ref: z.string(), name: z.string() })) })
      .parse(parseBrowserToolText(toolText(await call("snapshot", { tabId: protectedTab.id, image: "never" }))));
    const passwordRef = protectedSnapshot.elements.find((element) => element.name === "Password")?.ref;
    assert(passwordRef, "Protection fixture ref missing.");
    const target = { kind: "ref", revision: protectedSnapshot.revision, ref: passwordRef };
    const prepare = params("submit_secret", {
      targets: [target],
      submission: "on_input",
      method: "password",
      tabId: protectedTab.id,
    });
    const pending = await runCauseEffect(host.prepareSecret(prepare));
    try {
      const refusal = await call("run_script", { tabId: protectedTab.id, script: "return 1;" });
      assert.equal(refusal.success, false, "A protected tab ran a script.");
    } finally {
      pending.cancel();
      await close(protectedTab.id);
      await seed.contents.session.protocol.unhandle("https");
      await close(seed.tab.id);
    }
    recordCases("script-refuses-protected-tab");

    phase("run-script");
    const list = await open("/list?page=1");
    const looped = await runScript({
      tabId: list.tab.id,
      script: `
        const items = [];
        for (;;) {
          items.push(...(await evaluate(() => [...document.querySelectorAll("li")].map((item) => item.textContent))));
          const hasNext = await evaluate("Boolean(document.querySelector('a.next'))");
          if (!hasNext) break;
          await click("a.next");
          log("page", items.length);
        }
        return items;
      `,
    });
    assert.equal(looped.result.success, true, looped.outcome.error);
    assert.deepEqual(
      looped.outcome.value,
      [1, 2, 3].flatMap((page) => [1, 2, 3].map((item) => `item-${page}-${item}`)),
    );
    assert.equal(looped.outcome.log?.length, 2);
    assert.equal(looped.outcome.snapshot?.revision, list.revision + 3, "Script steps took snapshots.");
    recordCases("script-loops-across-pages", "script-returns-value", "script-keeps-log", "script-one-final-snapshot");

    const caught = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: `try { await click("#missing", { timeoutMs: 300 }); return "no"; } catch (error) { return "caught"; }`,
    });
    assert.equal(caught.outcome.value, "caught", "A failed helper did not throw into the script.");
    recordCases("script-catches-step-error");

    const isolated = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: "return [typeof process, typeof require, typeof fetch, typeof XMLHttpRequest];",
    });
    assert.deepEqual(isolated.outcome.value, ["undefined", "undefined", "undefined", "undefined"]);
    recordCases("script-has-no-host-access");

    const slept = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: `
        const started = Date.now();
        await sleep(300);
        await new Promise((resolve) => setTimeout(resolve, 200));
        const cancelled = setTimeout(() => log("cancelled timer ran"), 0);
        clearTimeout(cancelled);
        await waitFor(100);
        return Date.now() - started;
      `,
    });
    assert.equal(slept.outcome.status, "completed", slept.outcome.error);
    assert(Number(slept.outcome.value) >= 600, `The script slept ${slept.outcome.value} ms.`);
    assert.equal(slept.outcome.log, undefined, "A cleared timer ran.");
    recordCases("script-sleeps-on-host");

    const waited = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: `
        const started = await evaluate("void setTimeout(() => { window.ready = 'yes'; }, 200)");
        await waitFor(() => window.ready === "yes");
        let timedOut = false;
        try { await waitFor(() => false, { timeoutMs: 300 }); } catch { timedOut = true; }
        return [started, await evaluate(() => window.ready), timedOut];
      `,
    });
    assert.deepEqual(waited.outcome.value, [null, "yes", true], waited.outcome.error);
    recordCases("script-evaluate-undefined-is-null", "script-waits-for-page-function");

    const guessed = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: `
        await waitFor("text", "item-3-1");
        await waitFor("selector", "ul");
        await waitFor({ selector: "ul" }, { timeout: 2000 });
        await waitFor({ target: "ul", state: "visible" });
        await waitFor({ target: "ul" }, { state: "visible" });
        await waitFor({ state: "networkidle" }, 5000);
        await waitFor("item-3-1", 2000);
        await waitFor(() => true, 2000);
        await waitFor("item-3-1", "page");
        await waitFor("item-3-1", "load");
        await waitFor(".absent-spinner", "hidden");
        await waitFor(() => true, "present");
        let refused = "";
        try { await waitFor("visible", "li"); } catch (error) { refused = error.message; }
        return [
          refused,
          role("button", { name: "Search", exact: true }),
          [css("li").nth(2), css("li", 1), css("li").first(), text("Next", { exact: true, nth: 1 }), role("link", "Next", { nth: 0 })],
        ];
      `,
    });
    assert.equal(guessed.outcome.status, "completed", guessed.outcome.error);
    const [refused, roleTarget, picks] = z.tuple([z.string(), z.unknown(), z.unknown()]).parse(guessed.outcome.value);
    assert.match(refused, /waitFor takes/u);
    assert.deepEqual(roleTarget, { kind: "role", role: "button", name: "Search", exact: true });
    assert.deepEqual(picks, [
      { kind: "css", selector: "li", nth: 2 },
      { kind: "css", selector: "li", nth: 1 },
      { kind: "css", selector: "li", nth: 0 },
      { kind: "text", text: "Next", exact: true, nth: 1 },
      { kind: "role", role: "link", name: "Next", nth: 0 },
    ]);
    recordCases("script-accepts-guessed-wait-forms", "script-targets-take-nth");

    const presence = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: `
        await evaluate("void setTimeout(() => document.body.append(Object.assign(document.createElement('div'), { id: 'late-results', textContent: 'Loaded' })), 200)");
        await waitFor("#late-results", "present", { timeoutMs: 3000 });
        await waitFor("item-3-1", "appears", { timeoutMs: 3000 });
        return await evaluate(() => Boolean(document.querySelector("#late-results")));
      `,
    });
    assert.equal(presence.outcome.value, true, presence.outcome.error);
    recordCases("script-waits-for-present-selector");

    const pageGlobal = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: "return document.title;",
    });
    assert.equal(pageGlobal.outcome.status, "failed");
    assert.match(pageGlobal.outcome.error ?? "", /runs in a sandbox, not in the page/u);
    const snakeHelper = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: "await wait_for({ text: 'Next' });",
    });
    assert.equal(snakeHelper.outcome.status, "failed");
    assert.match(snakeHelper.outcome.error ?? "", /helpers use camelCase: waitFor/u);
    recordCases("script-names-the-sandbox-for-page-globals", "script-names-camel-case-helpers");

    const resolved = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: [
        "const next = new URL('../b?x=1&x=2#h', 'https://example.com/a/c');",
        "next.searchParams.set('page', '2');",
        "const moved = new URL('/list?page=1', location.href);",
        "moved.search = '?page=2';",
        "await navigate(moved);",
        "let assigned = 'assigned';",
        "try { location.href = '/elsewhere'; } catch (error) { assigned = error.message; }",
        "return [next.href, next.pathname, next.searchParams.getAll('x'), next.origin, URL.canParse('no scheme'),",
        "  String(new URLSearchParams({ q: 'a b&c' })), location.href, location.search, String(location), assigned,",
        "  await evaluate(() => location.href)];",
      ].join("\n"),
    });
    assert.equal(resolved.outcome.status, "completed", resolved.outcome.error);
    assert.deepEqual(resolved.outcome.value, [
      "https://example.com/b?x=1&x=2&page=2#h",
      "/b",
      ["1", "2"],
      "https://example.com",
      false,
      "q=a+b%26c",
      `${origin}/list?page=2`,
      "?page=2",
      `${origin}/list?page=2`,
      "location is read-only in the script: call await navigate(url).",
      `${origin}/list?page=2`,
    ]);
    recordCases("script-resolves-urls", "script-reads-tab-location");

    const waitedForMany = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      timeoutMs: 10_000,
      script: "await waitFor(css('li')); await waitFor(text('Next', { exact: true })); return 'present';",
    });
    assert.equal(waitedForMany.outcome.status, "completed", waitedForMany.outcome.error);
    recordCases("wait-for-target-with-several-matches");

    const leftOff = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: `await navigate(${JSON.stringify(`${origin}/list?page=2`)}); throw new Error("stop");`,
    });
    assert.equal(leftOff.outcome.status, "failed");
    assert.equal(leftOff.outcome.url, `${origin}/list?page=2`, "A failed script did not say where it left the tab.");
    recordCases("script-failure-reports-url");

    const spinning = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      timeoutMs: 1_000,
      script: "for (;;) {}",
    });
    assert.equal(spinning.outcome.status, "timeout");
    assert.equal(spinning.result.success, false);
    recordCases("script-cpu-deadline");

    const capped = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: "for (;;) await evaluate('1');",
    });
    assert.equal(capped.outcome.status, "step_limit");
    assert.equal(capped.outcome.steps, BROWSER_SCRIPT_MAX_STEPS);
    recordCases("script-step-cap");

    const stuck = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: "await new Promise(() => {});",
    });
    assert.equal(stuck.outcome.status, "failed");
    const broken = await runScript({ tabId: list.tab.id, finalSnapshot: false, script: "return (" });
    assert.equal(broken.outcome.status, "failed");
    const large = await runScript({ tabId: list.tab.id, finalSnapshot: false, script: "return 'x'.repeat(70000);" });
    assert.equal(large.outcome.status, "failed");
    const invalidStep = await runScript({
      tabId: list.tab.id,
      finalSnapshot: false,
      script: `try { await step({ action: "upload_files" }); } catch (error) { return error.message; }`,
    });
    assert.match(String(invalidStep.outcome.value), /Invalid browser step/u);
    recordCases("script-stuck-await", "script-syntax-error", "script-result-limit", "script-validates-steps");
    await close(list.tab.id);
    await close(form.tab.id);
    await close(held.tab.id);

    phase("open-snapshot");
    const opened = parseBrowserToolText(toolText(await call("open", { url: `${origin}/form` })));
    const openedPage = snapshotSchema.extend({ elements: z.array(z.object({ name: z.string() })) }).parse(opened);
    assert(
      openedPage.elements.some((element) => element.name === "Search"),
      "open returned no snapshot of the page.",
    );
    recordCases("open-returns-snapshot");
    await close(openedPage.tabId);

    phase("page-settle");
    const pageSchema = z.object({
      tabId: z.string(),
      url: z.string(),
      revision: z.number(),
      elements: z.array(z.object({ ref: z.string(), name: z.string() })),
      diagnostics: z.array(z.object({ message: z.string() })).optional(),
      challenge: z.object({ vendor: z.string(), status: z.string(), waitedMs: z.number() }).optional(),
    });
    const readPage = async (tool: string, args: DynamicToolCallParams["arguments"]) => {
      const started = Date.now();
      const result = await call(tool, args);
      const parsed = parseBrowserToolText(toolText(result));
      const page = pageSchema.parse(
        tool === "run_script" ? z.object({ snapshot: z.unknown() }).parse(parsed).snapshot : parsed,
      );
      return { page, ms: Date.now() - started, raw: parsed };
    };
    const names = (page: z.infer<typeof pageSchema>) => page.elements.map((element) => element.name);
    const settleTab = await runCauseEffect(host.open(`${origin}/form`, "fixture-thread", "fixture-agent"));
    const skeleton = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/skeleton` });
    assert(names(skeleton.page).includes("Loaded"), `The snapshot showed the skeleton: ${names(skeleton.page)}`);
    measurements.skeletonNavigateMs = skeleton.ms;
    recordCases("snapshot-waits-for-skeleton");
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/stuck-skeleton` });
    const stuckAgain = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert(stuckAgain.ms < 1_500, `A page that keeps its skeleton waited again: ${stuckAgain.ms} ms.`);
    measurements.stuckSkeletonSecondSnapshotMs = stuckAgain.ms;
    recordCases("snapshot-waits-once-per-document");

    phase("frame-document-replaced");
    for (const control of ["link", "form"]) {
      const framed = await open(`/framed-${control}`);
      const { page } = await readPage("snapshot", { tabId: framed.tab.id, image: "never", full: true });
      const ref = page.elements.find((element) => element.name === "Next")?.ref;
      assert(ref, `The snapshot has no ref for the ${control} in the frame.`);
      let crashed = false;
      framed.contents.once("render-process-gone", () => {
        crashed = true;
      });
      while (framed.contents.debugger.isAttached()) await new Promise<void>((resolve) => setImmediate(resolve));
      const pressed = await call("click", {
        tabId: framed.tab.id,
        target: { kind: "ref", ref, revision: page.revision },
        snapshot: true,
      });
      assert.equal(crashed, false, `A ${control} in a frame crashed the page: ${toolText(pressed)}`);
      assert.equal(pressed.success, true, toolText(pressed));
      const opened = await call("wait_for", { tabId: framed.tab.id, text: "Frame done" });
      assert.equal(opened.success, true, toolText(opened));
      const after = await readPage("snapshot", { tabId: framed.tab.id, image: "never", full: true });
      assert.equal(crashed, false, `A ${control} in a frame crashed the page after the click.`);
      assert(names(after.page).includes("Parent"), "The parent page is gone.");
      await close(framed.tab.id);
      recordCases(`frame-${control}-keeps-the-page`);
    }

    phase("challenge");
    const interstitial = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/challenge` });
    assert.equal(interstitial.page.url, `${origin}/form`, "The snapshot did not wait for the interstitial.");
    assert.equal(interstitial.page.challenge?.status, "cleared");
    measurements.interstitialNavigateMs = interstitial.ms;
    recordCases("snapshot-waits-for-interstitial");
    const longInterstitial = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/long-challenge` });
    assert.equal(longInterstitial.page.url, `${origin}/form`, "The snapshot did not wait for a long interstitial.");
    assert.equal(longInterstitial.page.challenge?.status, "cleared");
    recordCases("snapshot-waits-for-long-interstitial");
    const akamaiCheck = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/akamai-challenge` });
    assert.equal(akamaiCheck.page.url, `${origin}/form`, "The snapshot did not wait for a visible Akamai check.");
    assert.equal(akamaiCheck.page.challenge?.status, "cleared");
    const akamaiLeftover = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/akamai-leftover` });
    assert.equal(akamaiLeftover.page.challenge, undefined, "Hidden Akamai check elements read as a check.");
    assert(akamaiLeftover.ms < 5_000, `A page with hidden Akamai check elements waited: ${akamaiLeftover.ms} ms.`);
    recordCases("snapshot-waits-for-visible-akamai-check", "snapshot-ignores-hidden-akamai-elements");
    const redirected = await readPage("open", { url: `${origin}/redirect-during-read` });
    assert.equal(redirected.page.url, `${origin}/form`, "`open` did not read the page after the redirect.");
    await call("close_tab", { tabId: redirected.page.tabId });
    recordCases("open-reads-again-after-redirect");
    const captcha = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/captcha` });
    assert.equal(captcha.page.challenge?.status, "needs-user");
    assert(captcha.ms < 5_000, `An interactive check waited: ${captcha.ms} ms.`);
    assert.equal(host.untriedCheckHost(settleTab.id), "127.0.0.1", "A check that nobody tried was not reported.");
    await call("click", { tabId: settleTab.id, target: { kind: "point", x: 20, y: 60 } });
    await call("snapshot", { tabId: settleTab.id, image: "never" });
    assert.equal(host.untriedCheckHost(settleTab.id), undefined, "A check that the agent tried read as untried.");
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/form` });
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/captcha` });
    assert.equal(host.untriedCheckHost(settleTab.id), "127.0.0.1", "A new check read as tried.");
    await runScript({ tabId: settleTab.id, script: 'await click({ kind: "point", x: 20, y: 60 });' });
    assert.equal(host.untriedCheckHost(settleTab.id), undefined, "A check that a script tried read as untried.");
    recordCases("check-is-untried-until-an-action", "script-action-marks-a-check-as-tried");
    const ordinary = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/article` });
    assert.equal(ordinary.page.challenge, undefined, "A long page that mentions a captcha read as a check.");
    const accessDenied = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/access-denied` });
    assert.equal(
      accessDenied.page.challenge,
      undefined,
      "A permission page with an Access denied title read as a block.",
    );
    recordCases("snapshot-reports-interactive-check", "snapshot-ignores-long-page", "snapshot-ignores-permission-page");
    const stuckCheck = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/stuck-challenge` });
    assert.equal(stuckCheck.page.challenge?.status, "checking", "A check with wait time left asked for a person.");
    const stuckCheckRest = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(stuckCheckRest.page.challenge?.status, "needs-user", "A check that stayed did not ask for a person.");
    assert(
      stuckCheck.ms + stuckCheckRest.ms < 20_000,
      `The reads of one check waited more than once: ${stuckCheck.ms} + ${stuckCheckRest.ms} ms.`,
    );
    const stuckCheckAgain = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(stuckCheckAgain.page.challenge?.status, "needs-user");
    assert(stuckCheckAgain.ms < 3_000, `A check that stayed waited again: ${stuckCheckAgain.ms} ms.`);
    measurements.stuckChallengeSecondSnapshotMs = stuckCheckAgain.ms;
    recordCases("snapshot-waits-for-check-once-per-document");
    const offerSchema = z.object({
      challenge: z.object({ target: z.object({ kind: z.literal("point"), x: z.number(), y: z.number() }) }),
    });
    const offer = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/checkbox-captcha` });
    assert.equal(offer.page.challenge?.status, "click-once", "A checkbox check did not offer its click.");
    await call("click", { tabId: settleTab.id, target: offerSchema.parse(offer.raw).challenge.target });
    const passed = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert(
      passed.page.challenge === undefined || passed.page.challenge.status === "cleared",
      `The clicked checkbox did not pass the check: ${passed.page.challenge?.status}`,
    );
    measurements.checkboxPassedSnapshotMs = passed.ms;
    recordCases("challenge-offers-one-click", "challenge-click-passes");
    const shadowOffer = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/shadow-checkbox-captcha` });
    assert.equal(
      shadowOffer.page.challenge?.status,
      "click-once",
      "A Turnstile frame in a closed shadow root did not offer its click.",
    );
    await call("click", { tabId: settleTab.id, target: offerSchema.parse(shadowOffer.raw).challenge.target });
    const shadowPassed = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert(
      shadowPassed.page.challenge === undefined || shadowPassed.page.challenge.status === "cleared",
      `The clicked checkbox in a closed shadow root did not pass the check: ${shadowPassed.page.challenge?.status}`,
    );
    recordCases("challenge-click-in-closed-shadow-root");
    const selfPass = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/self-passing-turnstile` });
    assert(
      selfPass.page.challenge === undefined || selfPass.page.challenge.status === "cleared",
      `A Turnstile that passes by itself offered its click: ${selfPass.page.challenge?.status}`,
    );
    measurements.selfPassingTurnstileMs = selfPass.ms;
    recordCases("turnstile-passes-without-click");
    const stuckOffer = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/stuck-checkbox-captcha` });
    assert.equal(stuckOffer.page.challenge?.status, "click-once");
    await call("click", { tabId: settleTab.id, target: offerSchema.parse(stuckOffer.raw).challenge.target });
    const stuckClick = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(
      stuckClick.page.challenge?.status,
      "needs-user",
      "A check that stayed after its click did not ask for a person.",
    );
    assert(stuckClick.ms < 10_000, `The read after the click waited too long: ${stuckClick.ms} ms.`);
    const stuckClickAgain = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(stuckClickAgain.page.challenge?.status, "needs-user", "A document offered its click twice.");
    assert(stuckClickAgain.ms < 3_000, `A check that stayed after its click waited again: ${stuckClickAgain.ms} ms.`);
    measurements.stuckCheckboxSecondSnapshotMs = stuckClickAgain.ms;
    recordCases("challenge-click-once-per-document");

    phase("picture-captcha");
    for (const path of ["/picture-captcha", "/picture-captcha-marked"]) {
      const picture = await readPage("navigate", { tabId: settleTab.id, url: `${origin}${path}` });
      assert.equal(picture.page.challenge?.status, "needs-user", `A picture CAPTCHA was not reported: ${path}`);
      assert(picture.ms < 5_000, `A picture CAPTCHA waited: ${picture.ms} ms.`);
      assert.equal(host.untriedCheckHost(settleTab.id), "127.0.0.1", `A new picture CAPTCHA read as tried: ${path}`);
    }
    recordCases("snapshot-reports-picture-captcha");
    const typedUsername = await runScript({
      tabId: settleTab.id,
      script: 'await type("[name=username]", "person"); await click("[name=password]");',
    });
    assert.equal(typedUsername.result.success, true, `The username was not typed: ${toolText(typedUsername.result)}`);
    assert.equal(host.untriedCheckHost(settleTab.id), "127.0.0.1", "A typed username read as a CAPTCHA try.");
    await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(host.untriedCheckHost(settleTab.id), "127.0.0.1", "A typed username read as a CAPTCHA try later.");
    recordCases("username-is-not-a-picture-captcha-try");
    const typedAnswer = await runScript({ tabId: settleTab.id, script: 'await type("#answer", "wrong");' });
    assert.equal(typedAnswer.result.success, true, `The answer was not typed: ${toolText(typedAnswer.result)}`);
    const answeredPicture = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(answeredPicture.page.challenge, undefined, "A picture CAPTCHA with an answer still read as a check.");
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/picture-captcha-marked?again` });
    assert.equal(host.untriedCheckHost(settleTab.id), undefined, "A refused answer made the check read as untried.");
    recordCases("picture-captcha-stays-tried-after-an-answer");
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/form` });
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/picture-captcha-marked` });
    assert.equal(host.untriedCheckHost(settleTab.id), "127.0.0.1", "A new picture CAPTCHA read as tried.");
    const sentAnswer = await runScript({
      tabId: settleTab.id,
      script: 'await type("#answer", "wrong", { submit: true });',
    });
    assert.equal(sentAnswer.result.success, true, `The answer was not sent: ${toolText(sentAnswer.result)}`);
    const sentPage = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert(sentPage.page.url.includes("code=wrong"), `The form was not sent: ${sentPage.page.url}`);
    assert.equal(sentPage.page.challenge?.status, "needs-user");
    assert.equal(host.untriedCheckHost(settleTab.id), undefined, "A sent answer read as untried.");
    recordCases("sent-picture-captcha-answer-is-a-try");
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/picture-captcha-refused` });
    const refusedAnswer = await runScript({
      tabId: settleTab.id,
      script: 'await type("#answer", "wrong"); await evaluate("document.querySelector(\'button\').click()");',
    });
    assert.equal(refusedAnswer.result.success, true, `The answer was not sent: ${toolText(refusedAnswer.result)}`);
    const afterRefusal = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert(names(afterRefusal.page).includes("Try again"), "The snapshot did not wait for the refused answer.");
    assert.equal(afterRefusal.page.challenge?.status, "needs-user", "A refused and cleared answer was not reported.");
    recordCases("picture-captcha-waits-for-a-busy-page");
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/picture-captcha-with-turnstile` });
    const besideTurnstile = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(besideTurnstile.page.challenge?.status, "needs-user");
    assert(besideTurnstile.ms < 3_000, `A picture CAPTCHA waited for a click: ${besideTurnstile.ms} ms.`);
    recordCases("picture-captcha-beside-turnstile-does-not-wait");
    const bothChecks = await readPage("navigate", {
      tabId: settleTab.id,
      url: `${origin}/picture-captcha-after-turnstile`,
    });
    assert.equal(bothChecks.page.challenge?.status, "click-once");
    await call("click", { tabId: settleTab.id, target: offerSchema.parse(bothChecks.raw).challenge.target });
    const pictureLeft = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(
      pictureLeft.page.challenge?.status,
      "needs-user",
      "The picture CAPTCHA after Turnstile was not reported.",
    );
    assert(pictureLeft.ms < 3_000, `A passed Turnstile click waited for the picture CAPTCHA: ${pictureLeft.ms} ms.`);
    recordCases("passed-turnstile-does-not-wait-for-a-picture-captcha");
    host.endTakeover(settleTab.id, true);
    const afterTakeover = await readPage("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(
      afterTakeover.page.challenge?.status,
      "needs-user",
      "A picture CAPTCHA after a takeover read as a site block.",
    );
    recordCases("picture-captcha-after-takeover-is-not-a-block");
    const wrongPictures: string[] = [];
    for (const path of [
      "/picture-captcha-article",
      "/recaptcha-logo-sign-in",
      "/recaptcha-class-sign-in",
      "/slider-captcha-sign-in",
      "/message-code-sign-in",
    ]) {
      const other = await readPage("navigate", { tabId: settleTab.id, url: `${origin}${path}` });
      if (other.page.challenge) wrongPictures.push(path);
    }
    assert.deepEqual(wrongPictures, [], "A page with no picture CAPTCHA to solve read as a check.");
    recordCases("snapshot-ignores-pages-with-no-picture-captcha");
    const missedPictures: string[] = [];
    for (const path of [
      "/picture-captcha-hidden-turnstile",
      "/picture-captcha-below-icon",
      "/picture-captcha-shown-label",
      "/picture-captcha-this-label",
    ]) {
      const picture = await readPage("navigate", { tabId: settleTab.id, url: `${origin}${path}` });
      if (picture.page.challenge?.status !== "needs-user") missedPictures.push(path);
    }
    assert.deepEqual(missedPictures, [], "A picture CAPTCHA was not reported.");
    recordCases("snapshot-reports-picture-captcha-variants");

    phase("modal");
    const modal = await readPage("navigate", { tabId: settleTab.id, url: `${origin}/modal` });
    measurements.modalOutsideButtonInSnapshot = names(modal.page).includes("Outside");
    assert(names(modal.page).includes("Inside"), "The modal button is missing.");
    recordCases("snapshot-reads-modal");

    phase("evaluate-while-loading");
    const stillLoading = await readPage("navigate", {
      tabId: settleTab.id,
      url: `${origin}/pending-script`,
      timeoutMs: 1_000,
    });
    assert.equal(z.object({ loading: z.literal(true) }).safeParse(stillLoading.raw).success, true);
    const loadingEvaluateStarted = Date.now();
    const loadingEvaluate = await call("evaluate", {
      tabId: settleTab.id,
      expression: "(window.evaluations = (window.evaluations ?? 0) + 1, document.title)",
      timeoutMs: 3_000,
    });
    const loadingEvaluateMs = Date.now() - loadingEvaluateStarted;
    measurements.loadingEvaluateMs = loadingEvaluateMs;
    assert.equal(loadingEvaluate.success, true, `The evaluate on a loading page failed: ${toolText(loadingEvaluate)}`);
    assert.equal(JSON.parse(toolText(loadingEvaluate)), "Console");
    assert(
      loadingEvaluate.contentItems.some((item) => item.type === "inputText" && item.text.includes("still loading")),
      "The evaluate on a loading page did not say that the page still loads.",
    );
    assert(loadingEvaluateMs < 8_000, `The evaluate waited for the page: ${loadingEvaluateMs} ms.`);
    const keptStarted = Date.now();
    const kept = JSON.parse(
      toolText(
        await call("evaluate", { tabId: settleTab.id, expression: "[window.evaluations, document.readyState]" }),
      ),
    );
    const keptEvaluateMs = Date.now() - keptStarted;
    measurements.keptEvaluateMs = keptEvaluateMs;
    assert.deepEqual(kept, [1, "interactive"], "The evaluate stopped the page load or ran twice.");
    assert(keptEvaluateMs < 2_500, `A later evaluate waited for the same load again: ${keptEvaluateMs} ms.`);
    const loadingScript = await runScript({
      tabId: settleTab.id,
      finalSnapshot: false,
      script: `return await evaluate("document.title")`,
    });
    assert.equal(
      loadingScript.outcome.status,
      "completed",
      `The script evaluate failed: ${loadingScript.outcome.error}`,
    );
    assert.equal(loadingScript.outcome.value, "Console");
    assert(
      loadingScript.result.contentItems.some(
        (item) => item.type === "inputText" && item.text.includes("still loading"),
      ),
      "The script on a loading page did not say that the page still loads.",
    );
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/pending-script`, timeoutMs: 1_000 });
    const moving = await call("evaluate", {
      tabId: settleTab.id,
      expression: '(setTimeout(() => (location.href = "/slow-instances"), 1500), document.title)',
      timeoutMs: 6_000,
    });
    assert.equal(moving.success, true, `An evaluate that starts a slow navigation failed: ${toolText(moving)}`);
    const moved = JSON.parse(
      toolText(await call("evaluate", { tabId: settleTab.id, expression: "location.pathname" })),
    );
    assert.equal(moved, "/slow-instances", "The wait for a loading page stopped the navigation that the page started.");
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/form` });
    const followed = await runScript({
      tabId: settleTab.id,
      finalSnapshot: false,
      script: `await evaluate(() => { location.href = "/late-rows"; return true; });
        return await evaluate(() => document.querySelector("#rows").textContent);`,
    });
    assert.equal(followed.outcome.value, "Order 1", `A script step read an unfinished page: ${followed.outcome.error}`);
    await readPage("navigate", { tabId: settleTab.id, url: `${origin}/form` });
    const leaving = await call("evaluate", {
      tabId: settleTab.id,
      expression: '(location.href = "/never-commit", document.title)',
      timeoutMs: 4_000,
    });
    assert.equal(
      leaving.success,
      false,
      `A navigation that did not arrive looked like a success: ${toolText(leaving)}`,
    );
    assert.match(toolText(leaving), /the page that it opened did not arrive in time/u);
    const afterLeaving = await readPage("snapshot", { tabId: settleTab.id, image: "never" });
    assert.equal(afterLeaving.page.url, `${origin}/form`, "The stuck navigation left the page.");
    assert.equal(
      z.object({ loading: z.literal(false) }).safeParse(afterLeaving.raw).success,
      true,
      "The evaluate kept a navigation that never commits.",
    );
    const lastMoment = await call("evaluate", {
      tabId: settleTab.id,
      expression: `(() => {
        const end = performance.now() + 800;
        while (performance.now() < end);
        setTimeout(() => (location.href = "/never-commit"), 50);
        return document.title;
      })()`,
      timeoutMs: 900,
    });
    assert.equal(lastMoment.success, false, "A navigation in the last moment of an evaluate looked like a success.");
    const strayed = await runScript({
      tabId: settleTab.id,
      finalSnapshot: false,
      script: `await evaluate('(location.href = "/never-commit", true)', { timeoutMs: 2000 });
        return await evaluate("document.title");`,
    });
    assert.equal(
      strayed.outcome.status,
      "failed",
      "A script read the previous page after a navigation did not arrive.",
    );
    assert.equal(strayed.outcome.steps, 1);
    assert.match(String(strayed.outcome.error), /the page that it opened did not arrive in time/u);
    recordCases(
      "evaluate-returns-value-while-page-loads",
      "evaluate-keeps-page-loading",
      "evaluate-waits-once-per-loading-document",
      "evaluate-keeps-navigation-started-while-loading",
      "evaluate-waits-for-the-page-that-it-opens",
      "evaluate-reports-a-navigation-that-does-not-arrive",
      "evaluate-reports-a-navigation-in-its-last-moment",
      "script-stops-when-a-navigation-does-not-arrive",
      "script-evaluate-while-page-loads",
    );

    phase("site-memories");
    const siteSchema = z.object({
      siteMemories: z.array(z.object({ id: z.string(), site: z.string(), text: z.string() })).optional(),
    });
    const siteMemoriesOf = async (tool: string, args: DynamicToolCallParams["arguments"]) =>
      siteSchema.parse((await readPage(tool, args)).raw).siteMemories;
    siteMemoriesOn = true;
    turnId = "site-turn-1";
    const recalled = await siteMemoriesOf("navigate", { tabId: settleTab.id, url: `${origin}/form` });
    assert.deepEqual(
      recalled,
      [{ id: "memory-site", site: "127.0.0.1", text: "Search with the Search button, not Enter." }],
      "The snapshot did not show the memories of its site.",
    );
    assert.deepEqual(siteMemoryReads, [{ agentId: "fixture-agent", hostname: "127.0.0.1" }]);
    recordCases("snapshot-shows-site-memories");
    const again = await siteMemoriesOf("navigate", { tabId: settleTab.id, url: `${origin}/article` });
    assert.equal(again, undefined, "A second page of the same site showed its memories again in one turn.");
    recordCases("site-memories-once-per-turn");
    turnId = "site-turn-2";
    const nextTurn = await siteMemoriesOf("snapshot", { tabId: settleTab.id, image: "never", full: true });
    assert.equal(nextTurn?.length, 1, "A new turn did not show the site memories.");
    recordCases("site-memories-again-next-turn");
    siteMemoriesOn = false;
    turnId = "fixture-turn";
    await close(settleTab.id);

    phase("page-crash");
    const crashing = await open("/form");
    const gone = new Promise<void>((resolve) => crashing.contents.once("render-process-gone", () => resolve()));
    crashing.contents.forcefullyCrashRenderer();
    await gone;
    const recovered = await readPage("snapshot", { tabId: crashing.tab.id, image: "never", full: true });
    assert.equal(recovered.page.url, `${origin}/form`);
    assert(names(recovered.page).includes("Search"), "The crashed page did not load again.");
    assert(
      recovered.page.diagnostics?.some((item) => item.message.includes("The page crashed")),
      "The snapshot did not report the crash.",
    );
    recordCases("crashed-tab-reloads-on-next-call");

    const crashStarted = Date.now();
    const crashScript = runScript({
      tabId: crashing.tab.id,
      script: `
        await evaluate("new Promise((resolve) => { window.fixtureFinish = resolve; })");
        await click(role("button", "Search"));
      `,
    });
    await crashing.contents.executeJavaScript(
      "new Promise((resolve) => { const ready = () => (window.fixtureFinish ? resolve() : requestAnimationFrame(ready)); ready(); })",
    );
    crashing.contents.forcefullyCrashRenderer();
    const crashOutcome = await crashScript;
    assert.equal(crashOutcome.outcome.status, "page_crashed", crashOutcome.outcome.error);
    assert(crashOutcome.outcome.snapshot, "A crashed script returned no fresh snapshot.");
    assert.equal(await crashing.contents.executeJavaScript("window.clicks"), 0, "A step acted after the crash.");
    measurements.crashedScriptMs = Date.now() - crashStarted;
    assert(measurements.crashedScriptMs < 15_000, "A crashed script waited for its deadline.");
    recordCases("crashed-script-stops");

    const toolCrashStarted = Date.now();
    const pendingEvaluate = call("evaluate", {
      tabId: crashing.tab.id,
      expression: "new Promise((resolve) => { window.fixtureEvaluate = resolve; })",
      awaitPromise: true,
    });
    await crashing.contents.executeJavaScript(
      "new Promise((resolve) => { const ready = () => (window.fixtureEvaluate ? resolve() : requestAnimationFrame(ready)); ready(); })",
    );
    crashing.contents.forcefullyCrashRenderer();
    const crashedEvaluate = await pendingEvaluate;
    measurements.crashedToolMs = Date.now() - toolCrashStarted;
    assert.equal(crashedEvaluate.success, false, "A tool call on a crashed page did not fail.");
    assert(toolText(crashedEvaluate).includes("The page crashed"), toolText(crashedEvaluate));
    assert(measurements.crashedToolMs < 15_000, "A tool call on a crashed page waited for its deadline.");
    recordCases("crashed-tool-call-stops");
    await close(crashing.tab.id);

    phase("page-crash-after-reload");
    const crashingAgain = await open("/form");
    const firstCrash = new Promise<void>((resolve) =>
      crashingAgain.contents.once("render-process-gone", () => resolve()),
    );
    crashingAgain.contents.forcefullyCrashRenderer();
    await firstCrash;
    crashingAgain.contents.once("did-finish-load", () => crashingAgain.contents.forcefullyCrashRenderer());
    const crashedAgain = await call("snapshot", { tabId: crashingAgain.tab.id, image: "never" });
    assert.equal(crashedAgain.success, false, "A snapshot of a page that crashed again did not fail.");
    const afterCrashesStarted = Date.now();
    const afterCrashes = await readPage("navigate", { tabId: crashingAgain.tab.id, url: `${origin}/form` });
    measurements.navigateAfterSecondCrashMs = Date.now() - afterCrashesStarted;
    assert(names(afterCrashes.page).includes("Search"), "The tab did not load a page after its second crash.");
    assert(measurements.navigateAfterSecondCrashMs < 60_000, "The crash reload kept the tab blocked.");
    recordCases("second-crash-frees-tab");
    await close(crashingAgain.tab.id);

    phase("close-crashed-tab");
    const closingTab = await open("/answers-once");
    const closingPageGone = new Promise<void>((resolve) =>
      closingTab.contents.once("render-process-gone", () => resolve()),
    );
    closingTab.contents.forcefullyCrashRenderer();
    await closingPageGone;
    const reloadStarted = new Promise<void>((resolve) =>
      closingTab.contents.once("did-start-navigation", () => resolve()),
    );
    const waitingNavigate = call("navigate", { tabId: closingTab.tab.id, url: `${origin}/form` });
    await reloadStarted;
    await close(closingTab.tab.id);
    const lateNavigate = await waitingNavigate;
    assert.equal(lateNavigate.success, false, "A waiting call loaded a page in a closed tab.");
    assert.match(toolText(lateNavigate), /Browser tab was closed\./u);
    const openedAfterClose = await open("/form");
    await close(openedAfterClose.tab.id);
    recordCases("closed-crashed-tab-refuses-waiting-calls");

    phase("busy-page-after-navigation");
    const busy = await open("/form");
    const busyStarted = Date.now();
    const busyNavigate = await call("navigate", {
      tabId: busy.tab.id,
      url: `${origin}/busy-on-load`,
      timeoutMs: 3_000,
    });
    measurements.busyNavigateMs = Date.now() - busyStarted;
    assert.equal(busyNavigate.success, false, "A navigation to a page that never answers did not fail.");
    assert(toolText(busyNavigate).includes("OpenBot stopped the page"), toolText(busyNavigate));
    assert(busy.contents.isCrashed(), "The page that never answers kept its renderer.");
    assert(measurements.busyNavigateMs < 30_000, "Stopping the page that never answers took too long.");
    const afterBusy = await readPage("navigate", { tabId: busy.tab.id, url: `${origin}/form` });
    assert(names(afterBusy.page).includes("Search"), "The tab did not load a page after the stopped page.");
    recordCases("navigation-timeout-stops-busy-page", "tab-loads-after-busy-page-stops");
    await close(busy.tab.id);

    phase("slow-click-redirect");
    const signIn = await open("/sign-in");
    await runCauseEffect(host.activate(signIn.tab.id));
    await waitForPresentedFrame(signIn.contents);
    const signInClick = await call("click", {
      tabId: signIn.tab.id,
      target: { kind: "role", role: "link", name: "Sign in" },
      timeoutMs: 1_000,
    });
    assert.equal(signInClick.success, true, toolText(signInClick));
    const status = z
      .object({ url: z.string(), loading: z.boolean() })
      .parse(parseBrowserToolText(toolText(signInClick)));
    assert.equal(status.url, `${origin}/slow-sign-in`);
    assert.equal(status.loading, true, "The click stopped the sign-in page before its form arrived.");
    const partialForm = await readPage("snapshot", { tabId: signIn.tab.id, image: "never", full: true });
    assert.equal(z.object({ loading: z.boolean() }).parse(partialForm.raw).loading, true);
    signInForm.resolve();
    const formArrived = await call("wait_for", { tabId: signIn.tab.id, text: "Continue", timeoutMs: 10_000 });
    assert.equal(formArrived.success, true, toolText(formArrived));
    const signInPage = await readPage("snapshot", { tabId: signIn.tab.id, image: "never", full: true });
    assert(names(signInPage.page).includes("Email"), "The sign-in field did not appear after the redirect.");
    recordCases("click-keeps-committed-redirect-loading", "sign-in-form-arrives-without-reload");
    await waitForPresentedFrame(signIn.contents);
    const stalledClick = await call("click", {
      tabId: signIn.tab.id,
      target: { kind: "role", role: "link", name: "Continue" },
      snapshot: true,
      timeoutMs: 1_000,
    });
    assert(requestedStalledPage, "The click did not request the stalled page.");
    if (!stalledClick.success) assert.match(toolText(stalledClick), /timed out after its input reached the page/);
    assert.equal(signIn.contents.getURL(), status.url);
    assert.equal(signIn.contents.isLoading(), false, "The click left an uncommitted navigation running.");
    recordCases("click-stops-uncommitted-page");
    await close(signIn.tab.id);

    phase("slow-committed-page");
    const slow = await open("/form");
    const slowNavigate = await call("navigate", {
      tabId: slow.tab.id,
      url: `${origin}/slow-console`,
      timeoutMs: 1_000,
    });
    assert.equal(slowNavigate.success, true, toolText(slowNavigate));
    const slowPage = z
      .object({ url: z.string(), loading: z.boolean() })
      .parse(parseBrowserToolText(toolText(slowNavigate)));
    assert.equal(slowPage.url, `${origin}/slow-console`);
    assert.equal(slowPage.loading, true, "A committed page that still loads did not report loading.");
    const listed = await call("wait_for", { tabId: slow.tab.id, text: "Instances: vm-1", timeoutMs: 10_000 });
    assert.equal(listed.success, true, toolText(listed));
    recordCases("navigate-keeps-committed-page-loading", "committed-page-finishes-its-requests");
    const neverCommits = await call("navigate", {
      tabId: slow.tab.id,
      url: `${origin}/never-commit`,
      timeoutMs: 1_000,
    });
    assert.equal(neverCommits.success, false, "A navigation that never committed did not fail.");
    assert.equal(slow.contents.isLoading(), false, "A navigation that never committed kept loading.");
    recordCases("navigate-stops-uncommitted-page");

    phase("user-back-to-slow-page");
    await runCauseEffect(host.loadUrl(slow.tab.id, `${origin}/form`));
    const backStartedAt = Date.now();
    await runCauseEffect(host.navigate(slow.tab.id, "back"));
    measurements.userBackMs = Date.now() - backStartedAt;
    assert.equal(slow.contents.getURL(), `${origin}/slow-console`);
    assert.equal(slow.contents.isLoading(), true, "Back stopped the page that it showed.");
    const backList = await slow.contents.mainFrame.executeJavaScript(`new Promise((resolve) => {
      const list = document.querySelector("#list");
      const read = () => list.textContent !== "Loading instances" && resolve(list.textContent);
      new MutationObserver(read).observe(list, { childList: true, characterData: true, subtree: true });
      read();
    })`);
    assert.equal(backList, "Instances: vm-1, vm-2", "The page that Back showed did not finish its requests.");
    recordCases("user-back-keeps-slow-page-loading");

    phase("user-back-inside-loading-page");
    const inPage = await open("/form");
    const loadingPage = await call("navigate", {
      tabId: inPage.tab.id,
      url: `${origin}/slow-console`,
      timeoutMs: 1_000,
    });
    assert.equal(loadingPage.success, true, toolText(loadingPage));
    await inPage.contents.mainFrame.executeJavaScript(
      `for (const view of [1, 2, 3]) history.pushState({}, "", "/slow-console?view=" + view)`,
      true,
    );
    const inPageStartedAt = Date.now();
    await runCauseEffect(host.navigate(inPage.tab.id, "back"));
    await runCauseEffect(host.navigate(inPage.tab.id, "back"));
    const afterInPageBack = await call("snapshot", { tabId: inPage.tab.id, image: "never" });
    measurements.inPageBacksMs = Date.now() - inPageStartedAt;
    assert.equal(afterInPageBack.success, true, toolText(afterInPageBack));
    assert.equal(inPage.contents.getURL(), `${origin}/slow-console?view=1`);
    assert.equal(inPage.contents.isLoading(), true, "Back inside a page stopped its load.");
    assert(measurements.inPageBacksMs < 5_000, "Back inside a loading page blocked the tab until its load limit.");
    recordCases("user-back-inside-loading-page-keeps-tab-free");
    await close(inPage.tab.id);
    await close(slow.tab.id);

    phase("form-controls-and-commits");
    const controls = await open("/controls-hard");
    const folded = await runScript({
      tabId: controls.tab.id,
      finalSnapshot: false,
      script: `
        await selectOption("#drink", "cafe mocha");
        await selectOption("#weight", "2lb");
        await selectOption("#country", "United States");
        await selectOption("#labeled", "Long Option Text");
        await selectOption("#state-trigger", "california");
        await selectOption("#city-input", "Austin, TX");
        await fillDate("#delivery-date", "2026-11-14", "MM/DD/YYYY", { blur: "blur" });
        await fillDate("#dob-month", "2026-11-14", "MMMM");
        await fillDate("#zero-month", "2026-11-14", "MMMM", { blur: "blur" });
        await fillDate("#dob-day", "2026-11-14", "D");
        await fillDate("#dob-year", "2026-11-14", "YYYY");
        return await evaluate(() => ({
          drink: document.getElementById("drink").value,
          weight: document.getElementById("weight").value,
          country: document.getElementById("country").value,
          labeled: document.getElementById("labeled").value,
          state: document.getElementById("picked-state").textContent,
          city: document.getElementById("picked-city").textContent,
          delivery: document.getElementById("delivery-committed").textContent,
          zeroMonth: document.getElementById("zero-month").value,
          zeroMonthBlurred: document.getElementById("zero-month-blurred").textContent,
          dob: [
            document.getElementById("dob-month").value,
            document.getElementById("dob-day").value,
            document.getElementById("dob-year").value,
          ],
        }));
      `,
    });
    assert.equal(folded.result.success, true, folded.outcome.error);
    assert.deepEqual(folded.outcome.value, {
      drink: "d1",
      weight: "w2",
      country: "US",
      labeled: "v1",
      state: "CA",
      city: "Austin, TX",
      delivery: "Committed: 11/14/2026",
      zeroMonth: "10",
      zeroMonthBlurred: "blurred",
      dob: ["11", "14", "2026"],
    });
    const badMaskDate = await runScript({
      tabId: controls.tab.id,
      finalSnapshot: false,
      script: `await fillDate("#delivery-date", "2026-01-02", "M/D/YYYY");`,
    });
    assert.equal(badMaskDate.result.success, false);
    assert.match(badMaskDate.outcome.error ?? "", /not accepted/iu);
    const occludedOption = await call("select_option", {
      tabId: controls.tab.id,
      target: { kind: "css", selector: "#occluded-trigger" },
      values: ["Covered"],
    });
    assert.equal(occludedOption.success, false);
    assert.match(toolText(occludedOption), /covered/iu);
    const resetEmpty = await call("select_option", {
      tabId: controls.tab.id,
      target: { kind: "css", selector: "#drink" },
      values: [""],
    });
    assert.equal(resetEmpty.success, true, toolText(resetEmpty));
    assert.equal(await controls.contents.executeJavaScript("document.getElementById('drink').value"), "");
    const ambiguousSelect = await call("select_option", {
      tabId: controls.tab.id,
      target: { kind: "css", selector: "#ambig" },
      values: ["ca"],
    });
    assert.equal(ambiguousSelect.success, false);
    assert.match(toolText(ambiguousSelect), /ambiguous/iu);
    const invalidDate = await runScript({
      tabId: controls.tab.id,
      finalSnapshot: false,
      script: `await fillDate("#delivery-date", "2026-02-30", "MM/DD/YYYY");`,
    });
    assert.equal(invalidDate.result.success, false);
    assert.match(invalidDate.outcome.error ?? "", /Invalid ISO calendar date/u);
    await close(controls.tab.id);
    recordCases(
      "select-folded-unit-duplicate-empty",
      "select-aria-combobox-typeahead",
      "script-fill-date-masked-and-split",
    );

    consentTrapHit = false;
    const trustArc = await open("/consent-trustarc");
    const klaro = await open("/consent-klaro");
    const trap = await open("/consent-trap");
    await new Promise((resolve) => setTimeout(resolve, 800));
    assert.equal(await trustArc.contents.executeJavaScript("!document.getElementById('truste-consent-track')"), true);
    assert.equal(await klaro.contents.executeJavaScript("!document.querySelector('.klaro')"), true);
    assert.equal(consentTrapHit, false);
    assert.equal(trap.contents.getURL().includes("/consent-trap-hit"), false);
    await close(trustArc.tab.id);
    await close(klaro.tab.id);
    await close(trap.tab.id);
    recordCases("consent-trustarc-klaro-and-submit-guard");

    flakySaveAttempts = 0;
    const commitTab = await open("/commit-flow");
    const timedOutWrite = await runScript({
      tabId: commitTab.tab.id,
      finalSnapshot: false,
      timeoutMs: 1_000,
      script: `
        declareCommits(["place-order"]);
        await enteringCommit("place-order");
        await click("#slow-submit");
        await waitFor("Confirmed: ORD-1");
        await confirmCommit("message");
      `,
    });
    assert.equal(timedOutWrite.result.success, false);
    assert.equal(timedOutWrite.outcome.possibleCommit, true);
    assert.equal(timedOutWrite.outcome.writeStatus, "may_have_applied");
    assert.equal(timedOutWrite.outcome.retry, "never");
    assert.deepEqual(timedOutWrite.outcome.commits, [{ name: "place-order", state: "sent" }]);

    const revertedWrite = await runScript({
      tabId: commitTab.tab.id,
      finalSnapshot: false,
      script: `
        declareCommits(["place-order"]);
        await enteringCommit("place-order");
        await notCommitted("place-order");
        throw new Error("validation failed");
      `,
    });
    assert.equal(revertedWrite.result.success, false);
    assert.equal(revertedWrite.outcome.possibleCommit, false);
    assert.equal(revertedWrite.outcome.writeStatus, "not_attempted");
    assert.equal(revertedWrite.outcome.retry, "same_key");

    const readBackWrite = await runScript({
      tabId: commitTab.tab.id,
      finalSnapshot: false,
      script: `
        declareCommits(["save-profile"]);
        const diff = await saveAndReadBack({
          wanted: { region: "California" },
          save: async () => {
            await enteringCommit("save-profile");
            await click("#flaky-save-btn");
            await sleep(120);
          },
          read: async () => await evaluate(() => ({ region: document.getElementById("saved-region").textContent })),
        });
        if (diff.length === 0) await confirmCommit("readback");
        return diff;
      `,
    });
    assert.equal(readBackWrite.result.success, true, readBackWrite.outcome.error);
    assert.equal(readBackWrite.outcome.writeStatus, "applied");
    assert.equal(readBackWrite.outcome.possibleCommit, false);
    assert.equal(flakySaveAttempts, 2);

    const signMismatch = await runScript({
      tabId: commitTab.tab.id,
      finalSnapshot: false,
      script: `
        return await saveAndReadBack({
          wanted: { delta: "-5" },
          save: async () => {},
          read: async () => ({ delta: "5" }),
        });
      `,
    });
    assert.equal(signMismatch.result.success, true, signMismatch.outcome.error);
    assert.deepEqual(signMismatch.outcome.value, [{ field: "delta", wanted: "-5", shown: "5" }]);

    const settingsOnlyWrite = await runScript({
      tabId: commitTab.tab.id,
      finalSnapshot: false,
      script: `
        declareCommits(["place-order"], ["save-address"]);
        await enteringCommit("save-address");
        await confirmCommit("readback");
        throw new Error("order failed");
      `,
    });
    assert.equal(settingsOnlyWrite.result.success, false);
    assert.equal(settingsOnlyWrite.outcome.writeStatus, "not_applied");
    assert.equal(settingsOnlyWrite.outcome.possibleCommit, false);
    assert.equal(settingsOnlyWrite.outcome.retry, "new_key");
    await close(commitTab.tab.id);
    recordCases("script-commit-journal-timeout-and-readback");

    phase("tab-sleep");
    await runCauseEffect(host.destroy());
    const sleepy = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "sleep-tabs.json"), {
      tabSleep: { sweepMs: 50, awakeGraceMs: 0 },
    });
    browser = sleepy;
    const unloaded = (contents: Electron.WebContents) =>
      contents.isDestroyed()
        ? Promise.resolve()
        : new Promise<void>((resolve) => contents.once("destroyed", () => resolve()));
    const loaded: Electron.WebContents[] = [];
    let firstTabId: string | undefined;
    await runCauseEffect(sleepy.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
    for (const index of [1, 2, 3, 4, 5]) {
      const url = `${origin}/form?tab=${index}`;
      const tab = await runCauseEffect(sleepy.open(url, "fixture-thread", "fixture-agent"));
      firstTabId ??= tab.id;
      const contents = webContents.getAllWebContents().find((item) => !item.isDestroyed() && item.getURL() === url);
      assert(contents, `Missing contents of sleep tab ${index}.`);
      loaded.push(contents);
    }
    const [first, second, ...newest] = loaded;
    assert(first && second, "Missing sleep tabs.");
    await unloaded(first);
    assert(!second.isDestroyed() && newest.every((item) => !item.isDestroyed()), "A tab within the cap slept.");
    recordCases("idle-tabs-past-cap-sleep");

    assert(firstTabId, "Missing the first sleep tab.");
    const wokenResult = await runCauseEffect(
      sleepy.handleDynamicTool(params("snapshot", { tabId: firstTabId, image: "never" })),
    );
    const woken = snapshotSchema.parse(parseBrowserToolText(toolText(wokenResult)));
    assert.equal(woken.url, `${origin}/form?tab=1`, "A slept tab did not load its page again.");
    const unloadNote = (result: DynamicToolResult) =>
      result.contentItems.some((item) => item.type === "inputText" && item.text.includes("unloaded to free memory"));
    assert(unloadNote(wokenResult), "A woken tab did not tell the agent that its page was unloaded.");
    assert(
      !unloadNote(
        await runCauseEffect(sleepy.handleDynamicTool(params("snapshot", { tabId: firstTabId, image: "never" }))),
      ),
      "The unload note came again on the next call.",
    );
    recordCases("slept-tab-tells-agent-once");
    await unloaded(second);
    assert(
      newest.every((item) => !item.isDestroyed()),
      "A tab within the cap slept after another tab woke.",
    );
    recordCases("slept-tab-wakes-on-next-call");

    const openSleepTab = async (path: string) => {
      const url = `${origin}${path}`;
      const tab = await runCauseEffect(sleepy.open(url, "fixture-thread", "fixture-agent"));
      const contents = webContents.getAllWebContents().find((item) => !item.isDestroyed() && item.getURL() === url);
      assert(contents, `Missing contents of ${path}.`);
      return { tab, contents };
    };
    const draft = await openSleepTab("/draft");
    const typedDraft = await runCauseEffect(
      sleepy.handleDynamicTool(
        params("type", { tabId: draft.tab.id, target: { kind: "css", selector: "#draft" }, text: "Unsent post" }),
      ),
    );
    assert.equal(typedDraft.success, true, toolText(typedDraft));
    const typedQuery = await runCauseEffect(
      sleepy.handleDynamicTool(
        params("type", { tabId: draft.tab.id, target: { kind: "css", selector: "#query" }, text: "group rules" }),
      ),
    );
    assert.equal(typedQuery.success, true, toolText(typedQuery));
    const later: Electron.WebContents[] = [];
    for (const index of [1, 2, 3, 4, 5, 6]) later.push((await openSleepTab(`/form?later=${index}`)).contents);
    const [firstLater, secondLater] = later;
    assert(firstLater && secondLater, "Missing later sleep tabs.");
    await unloaded(firstLater);
    await unloaded(secondLater);
    assert(!draft.contents.isDestroyed(), "A tab with unsent text slept.");
    assert.equal(
      await draft.contents.executeJavaScript("document.querySelector('#draft').textContent"),
      "Unsent post",
      "A tab with unsent text lost its text.",
    );
    assert.equal(
      await draft.contents.executeJavaScript(
        "Object.getOwnPropertyNames(globalThis).some((name) => name.toLowerCase().includes('openbot'))",
      ),
      false,
      "The page can see the edit watcher.",
    );
    recordCases("tab-with-unsent-text-stays-loaded", "page-cannot-see-the-edit-watcher");
    await draft.contents.executeJavaScript("document.querySelector('#draft').textContent = ''");
    await unloaded(draft.contents);
    recordCases("tab-sleeps-after-its-text-is-cleared", "search-text-does-not-keep-a-tab-loaded");

    const pasted = await openSleepTab("/pasted-draft");
    const typedLines = await runCauseEffect(
      sleepy.handleDynamicTool(
        params("type", {
          tabId: pasted.tab.id,
          target: { kind: "css", selector: "#draft" },
          text: "Hello Sam,\nthis is my draft.",
        }),
      ),
    );
    assert.equal(typedLines.success, true, toolText(typedLines));
    assert.equal(
      await pasted.contents.executeJavaScript("inputEvents"),
      0,
      "The editor sent an input event, so this case does not test a paste that the editor applies.",
    );
    const afterPaste: Electron.WebContents[] = [];
    for (const index of [1, 2, 3, 4, 5]) afterPaste.push((await openSleepTab(`/form?pasted=${index}`)).contents);
    const [firstAfterPaste] = afterPaste;
    assert(firstAfterPaste, "Missing the tab after the pasted draft.");
    await unloaded(firstAfterPaste);
    assert(!pasted.contents.isDestroyed(), "A tab with unsent text that its editor pasted slept.");
    recordCases("tab-with-text-pasted-by-its-editor-stays-loaded");
    await pasted.contents.executeJavaScript("document.querySelector('#draft').replaceChildren()");
    await unloaded(pasted.contents);
    recordCases("tab-sleeps-after-its-pasted-text-is-cleared");

    await writeFixtureReport(
      reportPath,
      passedReport({
        measurements,
        scope:
          "Owned hidden native process, temporary profile, and loopback pages. BrowserHost.handleDynamicTool for run_script. No provider calls.",
      }),
    );
  } catch (error) {
    process.stderr.write(`Browser steps fixture failed in ${currentPhase()}: ${redactText(String(error))}\n`);
    await reportFailure(reportPath, error);
  } finally {
    phase("native-cleanup");
    await closeFixture(browser, window, server);
  }
}

const PAGES: Record<string, string> = {
  "/framed-link": `<!doctype html><meta charset="utf-8"><title>Framed link</title><button type="button">Parent</button><iframe src="/frame-link"></iframe>`,
  "/framed-form": `<!doctype html><meta charset="utf-8"><title>Framed form</title><button type="button">Parent</button><iframe src="/frame-form"></iframe>`,
  "/frame-link": `<!doctype html><meta charset="utf-8"><title>Frame</title><a href="/frame-done">Next</a>`,
  "/frame-form": `<!doctype html><meta charset="utf-8"><title>Frame</title><form action="/frame-done"><button>Next</button></form>`,
  "/frame-done": `<!doctype html><meta charset="utf-8"><title>Done</title><p>Frame done</p>`,
  "/jump-menu": `<!doctype html><meta charset="utf-8"><title>Jump menu</title>
    <select id="jump" aria-label="Jump" onchange="location.assign('/jump-target?to=' + this.value)">
      <option value="">Pick</option><option value="ca">Canada</option><option value="cl">Chile</option><option value="de">Germany</option>
    </select>`,
  "/jump-target": `<!doctype html><meta charset="utf-8"><title>Jump target</title><h1>Jump target</h1>`,
  "/draft": `<!doctype html><meta charset="utf-8"><title>Draft</title>
    <form role="search"><input id="query" aria-label="Search"></form>
    <div id="draft" contenteditable="true" role="textbox" aria-label="Post"></div>`,
  "/pasted-draft": `<!doctype html><meta charset="utf-8"><title>Pasted draft</title>
    <div id="draft" contenteditable="true" role="textbox" aria-label="Message"><p><br></p></div>
    <script>
      let inputEvents = 0;
      addEventListener("input", () => { inputEvents += 1; }, true);
      const draft = document.querySelector("#draft");
      draft.addEventListener("paste", (event) => {
        event.preventDefault();
        draft.replaceChildren(...event.clipboardData.getData("text/plain").split("\\n").map((line) => {
          const paragraph = document.createElement("p");
          paragraph.textContent = line;
          return paragraph;
        }));
      });
    </script>`,
  "/busy-on-load": `<!doctype html><meta charset="utf-8"><title>Busy</title><script>for (;;) {}</script>`,
  "/postback": `<!doctype html><meta charset="utf-8"><title>Postback</title>
    <form action="/postback"><label>Country <select id="country" name="country" onchange="setTimeout(() => this.form.submit(), 0)">
      <option value="">Pick a country</option><option value="ca">Canada</option><option value="de">Germany</option>
    </select></label></form>
    <p id="posted"></p>
    <script>
      const chosen = new URLSearchParams(location.search).get("country") ?? "";
      document.querySelector("#country").value = chosen;
      document.querySelector("#posted").textContent = "Posted " + chosen;
    </script>`,
  "/skeleton": `<!doctype html><meta charset="utf-8"><title>Skeleton</title>
    <main><div class="skeleton" aria-busy="true" style="width:240px;height:40px;background:#ddd"></div></main>
    <script>
      setTimeout(() => {
        document.querySelector("main").innerHTML = "<button type='button'>Loaded</button>";
      }, 1200);
    </script>`,
  "/late-rows": `<!doctype html><meta charset="utf-8"><title>Orders</title>
    <main>Starting</main><script defer src="/late-rows.js"></script>`,
  "/pending-script": `<!doctype html><meta charset="utf-8"><title>Console</title>
    <main>New message</main><script defer src="/stalled-image"></script>`,
  "/sign-in": `<!doctype html><a href="/start-sign-in">Sign in</a>`,
  "/slow-console": `<!doctype html><meta charset="utf-8"><title>Console</title>
    <header>Console header</header><main id="list">Loading instances</main>
    <img src="/stalled-image" alt="">
    <script>
      fetch("/slow-instances")
        .then((response) => response.text())
        .then((list) => (document.querySelector("#list").textContent = list))
        .catch(() => (document.querySelector("#list").textContent = "Instances failed"));
    </script>`,
  "/stuck-skeleton": `<!doctype html><meta charset="utf-8"><title>Stuck</title>
    <div class="skeleton" style="width:240px;height:40px;background:#ddd"></div><button type="button">Stay</button>`,
  "/challenge": `<!doctype html><meta charset="utf-8"><title>Just a moment...</title>
    <div id="challenge-running">Checking your browser before accessing the site.</div>
    <script>setTimeout(() => location.replace("/form"), 3000);</script>`,
  "/long-challenge": `<!doctype html><meta charset="utf-8"><title>Just a moment...</title>
    <script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=fixture"></script>
    <p>Verifying the security of your connection.</p>
    <div role="dialog"><p>${"This site uses cookies to improve your experience. ".repeat(200)}</p></div>
    <script>setTimeout(() => location.replace("/form"), 3000);</script>`,
  "/akamai-challenge": `<!doctype html><meta charset="utf-8"><title>Challenge Validation</title>
    <div class="sec-container"><div id="sec-if-cpt-container"><p>Your request is being processed.</p>
    <iframe id="sec-cpt-if" style="width:400px;height:240px;border:0"></iframe></div></div>
    <script>setTimeout(() => location.replace("/form"), 3000);</script>`,
  "/akamai-leftover": `<!doctype html><meta charset="utf-8"><title>Mail</title>
    <nav>Inbox Sent Drafts</nav><label>Search<input value="Construcenter"></label>
    <p>No messages match your search.</p>
    <div id="sec-container" style="display:none"><div id="sec-if-cpt-container"><iframe id="sec-cpt-if"></iframe></div></div>`,
  "/redirect-during-read": `<!doctype html><meta charset="utf-8"><title>Redirect</title><p>One moment.</p>
    <script>setTimeout(() => location.replace("/form"), 100);</script>`,
  "/stuck-challenge": `<!doctype html><meta charset="utf-8"><title>Just a moment...</title>
    <div id="challenge-running">Checking your browser before accessing the site.</div>`,
  "/captcha": `<!doctype html><meta charset="utf-8"><title>Security check</title>
    <p>Please complete the security check to continue.</p>
    <iframe src="/hcaptcha.com/checkbox" style="width:300px;height:80px"></iframe>`,
  "/access-denied": `<!doctype html><meta charset="utf-8"><title>Access denied</title>
    <h1>You need access</h1><p>Request access, or switch to an account with access.</p>
    <button type="button">Request access</button>`,
  "/hcaptcha.com/checkbox": `<!doctype html><meta charset="utf-8"><label><input type="checkbox">I am human</label>`,
  "/checkbox-captcha": checkboxCaptchaPage(true),
  "/stuck-checkbox-captcha": checkboxCaptchaPage(false),
  "/shadow-checkbox-captcha": checkboxCaptchaPage(true, true),
  "/self-passing-turnstile": checkboxCaptchaPage(false, false, true),
  "/challenges.cloudflare.com/turnstile": `<!doctype html><meta charset="utf-8">
    <body style="margin:0"><label style="display:block;height:65px;padding-left:16px">
    <input type="checkbox" style="margin-top:20px">Verify you are human</label>
    <script>document.addEventListener("click", () => parent.postMessage("turnstile-click", "*"));</script></body>`,
  "/article": `<!doctype html><meta charset="utf-8"><title>Article</title><h1>Article</h1>
    <p>${"This article explains how a captcha asks you to verify you are human. ".repeat(40)}</p>`,
  "/picture-captcha": pictureCaptchaPage(
    `<label>Captcha<input name="captcha"></label>${pictureTag("")}`,
    `<script>window.settings = "${"x".repeat(9_000)}";</script>`,
  ),
  "/picture-captcha-marked": pictureCaptchaPage(
    `${pictureTag('id="captchaImage"')}<label>Enter the text<input id="answer" name="code"></label>`,
  ),
  "/picture-captcha-refused": pictureCaptchaPage(
    `${pictureTag('id="captchaImage"')}<label>Enter the text<input id="answer" name="code"></label>`,
    `<script>document.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      document.body.setAttribute("aria-busy", "true");
      setTimeout(() => {
        document.body.removeAttribute("aria-busy");
        document.querySelector("#answer").value = "";
        document.querySelector("button").textContent = "Try again";
      }, 1200);
    });</script>`,
  ),
  "/picture-captcha-with-turnstile": pictureCaptchaPage(
    `<label>Captcha<input name="captcha"></label>${pictureTag("")}<span id="widget"></span>
    <input type="hidden" name="cf-turnstile-response" value="">`,
    `<script>
      window.settings = "${"x".repeat(9_000)}";
      document.querySelector("#widget").attachShadow({ mode: "closed" }).innerHTML =
        '<iframe src="/challenges.cloudflare.com/turnstile" style="width:300px;height:65px;border:0"></iframe>';
    </script>`,
  ),
  "/picture-captcha-after-turnstile": pictureCaptchaPage(
    `<label>Captcha<input name="captcha"></label>${pictureTag("")}<br>
    <iframe src="/challenges.cloudflare.com/turnstile" style="width:300px;height:65px;border:0"></iframe>
    <input type="hidden" name="cf-turnstile-response" value="">`,
    `<script>addEventListener("message", (event) => {
      if (event.data === "turnstile-click")
        document.querySelector("[name=cf-turnstile-response]").value = "fixture-token";
    });</script>`,
  ),
  "/picture-captcha-hidden-turnstile": pictureCaptchaPage(
    `<label>Captcha<input name="captcha"></label>${pictureTag("")}
    <input type="hidden" name="cf-turnstile-response" value="">`,
  ),
  "/picture-captcha-below-icon": `<!doctype html><meta charset="utf-8"><title>Sign in</title>
    <svg class="captcha-icon" width="40" height="40"></svg><div style="height:300px"></div>
    <form><p><label>Password<input type="password" name="password"></label></p>
    <p>${pictureTag('id="captchaImage"')}<input name="code"></p><button>Sign in</button></form>`,
  "/picture-captcha-shown-label": pictureCaptchaPage(
    `${pictureTag("")}<label>Enter the text as shown
      in the image<input name="code"></label>`,
  ),
  "/picture-captcha-this-label": pictureCaptchaPage(
    `${pictureTag("")}<label>Type the characters you see in this image<input name="code"></label>`,
  ),
  "/picture-captcha-article": `<!doctype html><meta charset="utf-8"><title>Article</title><h1>Article</h1>
    <p>${"This is a long article with a comment form at its end. ".repeat(60)}</p>
    <form><label>Captcha<input name="captcha"></label>${pictureTag('id="captcha"')}</form>`,
  "/recaptcha-logo-sign-in": pictureCaptchaPage(pictureTag('alt="Protected by reCAPTCHA"')),
  "/recaptcha-class-sign-in": pictureCaptchaPage(pictureTag('class="loginRecaptcha"')),
  "/slider-captcha-sign-in": pictureCaptchaPage('<canvas class="slider-captcha" width="300" height="150"></canvas>'),
  "/message-code-sign-in": pictureCaptchaPage(
    `${pictureTag('alt="Company logo"')}<label>Code from the text message<input name="verificationCode"></label>`,
  ),
  "/modal": `<!doctype html><meta charset="utf-8"><title>Modal</title>
    <button type="button">Outside</button>
    <dialog><p>Confirm</p><button type="button">Inside</button></dialog>
    <script>document.querySelector("dialog").showModal();</script>`,
  "/controls-hard": `<!doctype html><meta charset="utf-8"><title>Hard controls</title><main>
    <select id="drink"><option value="">Choose</option><option value="d1">Café Mocha</option></select>
    <select id="weight"><option value="">Choose</option><option value="w2">2 pounds</option></select>
    <select id="country"><option value="US">United States</option><option value="CA">Canada</option><option value="US">United States</option></select>
    <select id="labeled"><option value="">Choose</option><option value="v1" label="Short">Long Option Text</option></select>
    <select id="ambig"><option value="cal">Ca</option><option value="can">cA</option></select>
    <button id="state-trigger" type="button" role="combobox" aria-expanded="false" aria-controls="state-list">State</button>
    <div id="state-list" role="listbox" hidden><div role="option" data-value="CA">California</div><div role="option" data-value="NY">New York</div></div>
    <input id="city-input" role="combobox" aria-expanded="false" aria-controls="city-list" autocomplete="off">
    <div id="city-list" role="listbox" hidden></div>
    <output id="picked-state"></output><output id="picked-city"></output>
    <input id="delivery-date" type="text" placeholder="MM/DD/YYYY"><output id="delivery-committed"></output>
    <select id="dob-month"><option value="">Month</option><option value="11">November</option></select>
    <select id="zero-month"><option value="10">November</option><option value="11">December</option></select>
    <output id="zero-month-blurred"></output>
    <input id="dob-day" type="text"><select id="dob-year"><option value="">Year</option><option value="2026">2026</option></select>
    <div style="position:relative;margin-top:20px">
      <button id="occluded-trigger" type="button" role="combobox" aria-expanded="true" aria-controls="occluded-list">Pick</button>
      <div id="occluded-list" role="listbox"><div role="option" data-value="cov" style="height:24px">Covered</div></div>
    </div>
    <script>
      const sb = document.getElementById("state-trigger");
      const sl = document.getElementById("state-list");
      sb.addEventListener("click", () => { const open = sb.getAttribute("aria-expanded") !== "true"; sb.setAttribute("aria-expanded", String(open)); sl.hidden = !open; });
      sl.addEventListener("click", (e) => { const opt = e.target.closest("[role=option]"); if (!opt) return; sb.textContent = opt.textContent; sb.setAttribute("aria-expanded", "false"); sl.hidden = true; document.getElementById("picked-state").textContent = opt.dataset.value; });
      const ci = document.getElementById("city-input");
      const cl = document.getElementById("city-list");
      ci.addEventListener("input", () => { setTimeout(() => { const found = ["Austin, TX", "Boston, MA"].filter((c) => c.toLowerCase().includes(ci.value.trim().toLowerCase())); cl.innerHTML = found.map((c) => '<div role="option" data-value="' + c + '">' + c + '</div>').join(""); cl.hidden = found.length === 0; ci.setAttribute("aria-expanded", String(found.length > 0)); }, 60); });
      cl.addEventListener("click", (e) => { const opt = e.target.closest("[role=option]"); if (!opt) return; ci.value = opt.textContent; cl.hidden = true; ci.setAttribute("aria-expanded", "false"); document.getElementById("picked-city").textContent = opt.dataset.value; });
      const dd = document.getElementById("delivery-date");
      dd.addEventListener("input", () => { const d = dd.value.replace(/[^0-9]/g, "").slice(0, 8); dd.value = d.length > 4 ? d.slice(0,2) + "/" + d.slice(2,4) + "/" + d.slice(4) : d.length > 2 ? d.slice(0,2) + "/" + d.slice(2) : d; });
      dd.addEventListener("blur", () => { document.getElementById("delivery-committed").textContent = "Committed: " + dd.value; });
      document.getElementById("zero-month").addEventListener("blur", () => { document.getElementById("zero-month-blurred").textContent = "blurred"; });
      document.getElementById("occluded-list").style.position = "relative";
      const shield = document.createElement("div");
      shield.style.cssText = "position:absolute;inset:0;z-index:10;background:rgba(0,0,0,0.1)";
      document.getElementById("occluded-list").appendChild(shield);
    </script></main>`,
  "/consent-trustarc": `<!doctype html><meta charset="utf-8"><title>TrustArc</title>
    <div id="truste-consent-track" style="position:fixed;inset:0;background:rgba(0,0,0,.5)"><button id="truste-consent-required" type="button" onclick="document.getElementById('truste-consent-track').remove()">Required Only</button></div>`,
  "/consent-klaro": `<!doctype html><meta charset="utf-8"><title>Klaro</title>
    <div class="klaro"><div class="cookie-notice" style="position:fixed;inset:0;background:rgba(0,0,0,.5)"><button class="cn-decline" type="button" onclick="document.querySelector('.klaro').remove()">Decline</button></div></div>`,
  "/consent-trap": `<!doctype html><meta charset="utf-8"><title>Consent trap</title>
    <div role="dialog" aria-modal="true" style="position:fixed;bottom:10px;right:10px"><p>We use cookies on this website.</p><form action="/consent-trap-hit"><button type="button">Accept all</button><button type="submit">Decline</button></form></div>`,
  "/commit-flow": `<!doctype html><meta charset="utf-8"><title>Commit flow</title><main>
    <button id="slow-submit" type="button">Submit</button><output id="slow-out"></output>
    <button id="flaky-save-btn" type="button">Save</button><div id="saved-region"></div>
    <script>
      document.getElementById("slow-submit").addEventListener("click", async () => { const r = await fetch("/api/slow-commit"); const d = await r.json(); document.getElementById("slow-out").textContent = "Confirmed: " + d.id; });
      document.getElementById("flaky-save-btn").addEventListener("click", async () => { const r = await fetch("/api/flaky-save?region=California"); const d = await r.json(); document.getElementById("saved-region").textContent = d.region; });
    </script></main>`,
};

function checkboxCaptchaPage(passes: boolean, shadow = false, selfPass = false): string {
  const frame = `<iframe src="/challenges.cloudflare.com/turnstile" style="width:300px;height:65px;border:0"></iframe>`;
  return `<!doctype html><meta charset="utf-8"><title>Security check</title>
    <p>Verify you are human to continue.</p>
    <form><div><div id="widget">${shadow ? "" : frame}</div>
    <input type="hidden" name="cf-turnstile-response" value=""></div></form>
    <script>
      if (${shadow}) document.querySelector("#widget").attachShadow({ mode: "closed" }).innerHTML = ${JSON.stringify(frame)};
      if (${selfPass})
        setTimeout(() => (document.querySelector("[name=cf-turnstile-response]").value = "fixture-token"), 1500);
      addEventListener("message", (event) => {
        if (${passes} && event.data === "turnstile-click")
          document.querySelector("[name=cf-turnstile-response]").value = "fixture-token";
      });
    </script>`;
}

function pictureTag(attributes: string): string {
  const drawing = `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='40'><text x='10' y='28'>K7PX</text></svg>`;
  return `<img ${attributes} width="120" height="40" src="data:image/svg+xml,${encodeURIComponent(drawing)}">`;
}

function pictureCaptchaPage(check: string, extra = ""): string {
  return `<!doctype html><meta charset="utf-8"><title>Sign in</title>
    <form><p><label>Username<input name="username"></label></p>
    <p><label>Password<input type="password" name="password"></label></p>
    <p>${check}</p><button>Sign in</button></form>${extra}`;
}

function formPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>Form</title>
    <label>Query<input id="query"></label><button type="button">Search</button><div id="out"></div>
    <script>
      window.clicks = 0;
      document.querySelector("button").addEventListener("click", () => {
        window.clicks += 1;
        document.querySelector("#out").textContent = "Result: " + document.querySelector("#query").value;
      });
    </script>`;
}

function listPage(page: number): string {
  const items = [1, 2, 3].map((item) => `<li>item-${page}-${item}</li>`).join("");
  const next = page < 3 ? `<a class="next" href="/list?page=${page + 1}">Next</a>` : "";
  return `<!doctype html><meta charset="utf-8"><title>List ${page}</title><ul>${items}</ul>${next}`;
}
