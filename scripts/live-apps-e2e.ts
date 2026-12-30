import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { join, resolve } from "node:path";
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import {
  CHAT_VISUAL_FRAME_SANDBOX,
  CHAT_VISUAL_SAVE_DATA,
  chatVisualDocument,
  chatVisualStandaloneFrame,
} from "@openbot/contracts/chat-visual";
import { GAME_ENGINE_VERSION, hostedGameEngineKey } from "@openbot/contracts/game-studio";
import { hostedSiteDeploymentPrefix } from "@openbot/contracts/hosted-sites";
import {
  LIVE_APP_FILE,
  LIVE_APP_PATH,
  LIVE_CREDITS_INTERNAL_PATH,
  LIVE_MICRODOLLARS_PER_CREDIT,
  LIVE_PAUSE_FILE,
} from "@openbot/contracts/live-apps";
import type { StudioAnswer, StudioAppPatch } from "@openbot/contracts/studio-apps";
import { Effect } from "effect";
import { chromium, type Page } from "playwright-core";
import { unstable_dev } from "wrangler";
import { StudioAppData } from "../src/backend/agent/studio-app-data";
import { runCauseEffect } from "../src/backend/effect-boundary";
import {
  collectLiveAnswers,
  createLiveKeys,
  deleteLiveData,
  type LiveLink,
  liveConfig,
  livePage,
  readLiveData,
  resetLiveData,
} from "../src/main/studio-live-link";

const HIBERNATION_MS = 12_000;
const repository = resolve(import.meta.dirname, "..");
const out = join(repository, ".openbot-build", "live-apps-e2e");
const work = join(out, "worker");
await rm(work, { recursive: true, force: true });
await mkdir(work, { recursive: true });
const report: {
  passed: boolean;
  checks: string[];
  milliseconds: Record<string, number>;
  storageReads: Record<string, number>;
  paidReads: Record<string, number>;
} = {
  passed: false,
  checks: [],
  milliseconds: {},
  storageReads: {},
  paidReads: {},
};
const label = `live-${randomBytes(4).toString("hex")}`;
const hostname = `${label}.openbot.site`;
const prefix = "sites/live-e2e/deployments/first/";
const entry = join(work, "worker.ts");
const config = join(work, "wrangler.json");
const router = JSON.stringify(join(repository, "apps", "site-router", "src", "worker.ts"));

await writeFile(
  entry,
  `import app, { LiveBudget, LiveRoom as Room, LiveSite } from ${router};
export { LiveBudget, LiveSite };
export class LiveRoom extends Room {
  nextAlarm() {
    return this.ctx.storage.getAlarm();
  }
}
const reads = {};
const objectCalls = {};
const countedObjects = (namespace, site) => ({
  idFromName: (name) => namespace.idFromName(name),
  get: (id) => ({
    fetch(request) {
      objectCalls[site] = (objectCalls[site] ?? 0) + 1;
      return namespace.get(id).fetch(request);
    },
  }),
});
const counted = (bucket) => new Proxy(bucket, {
  get(target, name) {
    if (name !== "get") return typeof target[name] === "function" ? target[name].bind(target) : target[name];
    return (key, ...rest) => {
      reads[key] = (reads[key] ?? 0) + 1;
      return target.get(key, ...rest);
    };
  },
});
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/seed") {
      for (const { key, text, base64 } of await request.json())
        await env.SITES.put(key, base64 ? Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) : text);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/reads") return Response.json(reads);
    if (url.pathname === "/object-calls") return Response.json(objectCalls);
    if (url.pathname === "/room-alarm") {
      const room = env.LIVE_ROOMS.idFromName(url.searchParams.get("room"));
      return Response.json(await env.LIVE_ROOMS.get(room).nextAlarm());
    }
    const headers = new Headers(request.headers);
    const site = headers.get("Host").split(".")[0] + ".openbot.site";
    const target = new URL(url.pathname + url.search, "https://" + site);
    headers.set("CF-Connecting-IP", headers.get("X-Test-Address") ?? "192.0.2.1");
    if (new URL(headers.get("Origin") ?? "null://none").host === headers.get("Host")) headers.set("Origin", target.origin);
    const bindings = {
      ...env,
      SITES: counted(env.SITES),
      LIVE_SITES: countedObjects(env.LIVE_SITES, site),
      LIVE_ROOMS: countedObjects(env.LIVE_ROOMS, site),
    };
    return app.fetch(new Request(target, new Request(request, { headers })), bindings, ctx);
  },
};
`,
);
interface RateSetting {
  name: string;
  namespace_id: string;
  simple: { limit: number; period: number };
}
const workerConfig = (more: { ratelimits?: RateSetting[] }, vars: Record<string, string> = {}) =>
  JSON.stringify({
    name: "live-apps-e2e",
    main: entry,
    compatibility_date: "2026-08-18",
    compatibility_flags: ["nodejs_compat"],
    vars: { SITE_SERVE_ENABLED: "true", LIVE_ENABLED: "true", ...vars },
    r2_buckets: [{ binding: "SITES", bucket_name: "live-apps-e2e" }],
    durable_objects: {
      bindings: [
        { name: "LIVE_SITES", class_name: "LiveSite" },
        { name: "LIVE_ROOMS", class_name: "LiveRoom" },
        { name: "LIVE_BUDGET", class_name: "LiveBudget" },
      ],
    },
    migrations: [{ tag: "live-v1", new_sqlite_classes: ["LiveSite", "LiveRoom", "LiveBudget"] }],
    ...more,
  });
const RATE = 200;
const tightConfig = join(work, "tight.json");
await writeFile(config, workerConfig({}));
await writeFile(
  tightConfig,
  workerConfig(
    {
      ratelimits: ["SITE_VISITOR_RATE", "LIVE_VISITOR_RATE"].map((name, index) => ({
        name,
        namespace_id: String(7_401 + index),
        simple: { limit: RATE, period: 60 },
      })),
    },
    { LIVE_BUDGET_ALL: "0.005/0.05", LIVE_BUDGET_ACCOUNT: "0.003/0.03" },
  ),
);

interface CreditRequest {
  siteId: string;
  month: string;
  requestId: string;
  credits: number;
}
const creditsSecret = randomBytes(16).toString("hex");
const creditRequests: CreditRequest[] = [];
let answersToLose = 0;
const SITE_WITH_NO_CREDITS = "site-empty";
const creditServer = createServer((request, response) => {
  const parts: Buffer[] = [];
  request.on("data", (part: Buffer) => parts.push(part));
  request.on("end", () => {
    assert.equal(request.url, LIVE_CREDITS_INTERNAL_PATH);
    assert.equal(request.headers.authorization, `Bearer ${creditsSecret}`);
    const asked: CreditRequest = JSON.parse(Buffer.concat(parts).toString("utf8"));
    creditRequests.push(asked);
    if (answersToLose > 0) {
      answersToLose -= 1;
      request.socket.destroy();
      return;
    }
    setTimeout(() => {
      response.setHeader("Content-Type", "application/json");
      if (asked.siteId === SITE_WITH_NO_CREDITS) {
        response.statusCode = 409;
        response.end(JSON.stringify({ error: { code: "credits_spend_not_enough", message: "No credits." } }));
        return;
      }
      response.end(JSON.stringify({ grantedCredits: asked.credits }));
    }, 150);
  });
});
await new Promise<void>((done) => creditServer.listen(0, "127.0.0.1", done));
const creditAddress = creditServer.address();
assert.ok(creditAddress && typeof creditAddress === "object");
const paidConfig = join(work, "paid.json");
await writeFile(
  paidConfig,
  workerConfig(
    {},
    {
      LIVE_BUDGET_ACCOUNT: "0/0",
      LIVE_CREDITS_SECRET: creditsSecret,
      ACCOUNT_ORIGIN: `http://127.0.0.1:${creditAddress.port}`,
    },
  ),
);

const READ_COST = 2;
const PAUSE_TITLE = "This app is taking a nap";

function pass(name: string) {
  report.checks.push(name);
  process.stdout.write(`PASS ${name}\n`);
}

const startWorker = (settingsFile: string, state: string) =>
  unstable_dev(entry, {
    config: settingsFile,
    persistTo: join(work, state),
    local: true,
    logLevel: "error",
    experimental: { disableExperimentalWarning: true },
  });
const [worker, tightWorker, paidWorker] = await Promise.all([
  startWorker(config, "state"),
  startWorker(tightConfig, "tight-state"),
  startWorker(paidConfig, "paid-state"),
]);
const origin = `http://${label}.localhost:${worker.port}`;
const tightOrigin = (name: string) => `http://${name}.localhost:${tightWorker.port}`;
const paidOrigin = (name: string) => `http://${name}.localhost:${paidWorker.port}`;
const live = await runCauseEffect(createLiveKeys());
const link: LiveLink = { url: `${origin}/`, live };
const html = livePage("<!doctype html><html><head><title>Live</title></head><body><h1>Live</h1></body></html>", live);
const settings = JSON.stringify(liveConfig(live));

interface SiteCredits {
  siteId: string;
  liveCreditCap: number;
}

async function publish(status: "active" | "deleted", at = origin, accountKey = "account", credits?: SiteCredits) {
  const site = `${new URL(at).hostname.split(".")[0]}.openbot.site`;
  const folder = credits ? hostedSiteDeploymentPrefix(credits.siteId, "first") : prefix;
  const file = (name: string, text: string, mimeType: string) => ({
    key: `${folder}${name}`,
    size: Buffer.byteLength(text),
    mimeType,
  });
  const route = {
    version: 1,
    status,
    accountKey,
    siteId: "live-e2e",
    ...credits,
    deploymentId: "first",
    expiresAt: Date.now() + 86_400_000,
    spaFallback: false,
    files: {
      "index.html": file("index.html", html, "text/html"),
      [LIVE_APP_FILE]: file(LIVE_APP_FILE, settings, "application/json"),
    },
  };
  const response = await fetch(`${at}/seed`, {
    method: "POST",
    body: JSON.stringify([
      { key: `${folder}index.html`, text: html },
      { key: `${folder}${LIVE_APP_FILE}`, text: settings },
      { key: `routes/${site}.json`, text: JSON.stringify(route) },
    ]),
  });
  assert.equal(response.status, 200, await response.text());
}

async function objectCalls(at: string): Promise<number> {
  const calls: Record<string, number> = await (await fetch(`${at}/object-calls`)).json();
  return calls[`${new URL(at).hostname.split(".")[0]}.openbot.site`] ?? 0;
}

const readShared = async (at: string, address: string) =>
  (await fetch(`${at}${LIVE_APP_PATH}shared`, { headers: { "X-Test-Address": address } })).status;

async function readUntilClosed(at: string): Promise<number> {
  for (let paid = 0, turn = 0; turn < 40; turn++) {
    const address = `198.51.100.${turn}`;
    const answers = await Promise.all(Array.from({ length: 50 }, () => readShared(at, address)));
    paid += answers.filter((status) => status === 200).length;
    if (answers.at(-1) === 429) return paid;
  }
  throw new Error("The app has no cost limit.");
}

async function checkPauseScreen(at: string, page: Page) {
  const refusal = await fetch(`${at}${LIVE_APP_PATH}shared`, { headers: { "X-Test-Address": "203.0.113.30" } });
  const { opensAt }: { opensAt?: number } = await refusal.json();
  const now = new Date();
  assert.ok(
    [
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
    ].some((opening) => opening === opensAt),
    `The app opens at ${opensAt}.`,
  );
  const screen = page.getByRole("dialog", { name: PAUSE_TITLE });
  await screen.waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, "pause-screen.png") });
  await screen.getByRole("button", { name: "Continue" }).click();
  assert.equal(await screen.count(), 0);
  assert.equal(await run(page, "refused(() => openbot.joinRoom())"), "limit");
  assert.equal(await run(page, "refused(() => openbot.scores.top())"), "limit");
  assert.equal(await screen.count(), 0);
  const calls = await objectCalls(at);
  const polish = await fetch(`${at}${LIVE_APP_PATH}${LIVE_PAUSE_FILE}`, {
    headers: { "Accept-Language": "pl-PL,pl;q=0.9", "X-Test-Address": "203.0.113.31" },
  });
  assert.equal(polish.status, 200);
  assert.ok((await polish.text()).includes("Ta aplikacja"));
  assert.equal(await objectCalls(at), calls);
  pass("an app at its cost limit shows one friendly screen with the opening time, and it stays closed");

  const sent: string[] = [];
  page.on("request", (request) => sent.push(request.url()));
  page.on("websocket", (socket) => sent.push(socket.url()));
  await page.clock.install();
  await run(page, "void openbot.shared.on(() => {})");
  await page.clock.runFor(5 * 60_000);
  assert.deepEqual(sent, []);
  pass("an open page of an app at its cost limit sends no requests while it waits");
}

const creditsOf = (siteId: string) => {
  const purchases = new Map(
    creditRequests.filter((asked) => asked.siteId === siteId).map((asked) => [asked.requestId, asked.credits]),
  );
  return [...purchases.values()].reduce((sum, credits) => sum + credits, 0);
};

async function readInParallelUntilClosed(at: string): Promise<number> {
  let paid = 0;
  for (let turn = 0; turn < 100; turn++) {
    const answers = await Promise.all(
      Array.from({ length: 400 }, (_, index) => readShared(at, `198.18.${turn}.${index % 10}`)),
    );
    paid += answers.filter((status) => status === 200).length;
    if (answers.at(-1) === 429) return paid;
  }
  throw new Error("The site has no credit limit.");
}

async function untilOpen(at: string, address: string) {
  const deadline = Date.now() + 40_000;
  while ((await readShared(at, address)) !== 200) {
    assert.ok(Date.now() < deadline, "The app did not open again.");
    await new Promise((done) => setTimeout(done, 250));
  }
}

async function checkPaidCredits() {
  const [capped, off, lost, empty] = ["capped", "off", "lost", "empty"].map(paidOrigin);
  assert.ok(capped && off && lost && empty);
  const cap = 2;
  await publish("active", off, "ada", { siteId: "site-off", liveCreditCap: 0 });
  assert.equal(await readShared(off, "203.0.113.40"), 429);
  assert.equal(creditsOf("site-off"), 0);
  pass("a site with no credit limit stops at the free allowance and spends no credits");

  await publish("active", capped, "ada", { siteId: "site-capped", liveCreditCap: cap });
  const paidReads = await readInParallelUntilClosed(capped);
  report.paidReads.credits = paidReads;
  assert.equal(creditsOf("site-capped"), cap);
  const affordable = (cap * LIVE_MICRODOLLARS_PER_CREDIT) / READ_COST;
  assert.ok(paidReads > affordable * 0.9 && paidReads <= affordable, `The app made ${paidReads} reads.`);
  const player = await visitor(`${capped}/`);
  assert.equal(await run(player, "refused(() => openbot.joinRoom())"), "limit");
  await player.context().close();
  assert.equal(creditsOf("site-capped"), cap);
  pass("visitors that come at the same time never spend more than the credit limit of the site");

  await publish("active", capped, "ada", { siteId: "site-capped", liveCreditCap: cap + 1 });
  await untilOpen(capped, "203.0.113.41");
  assert.equal(creditsOf("site-capped"), cap + 1);
  pass("a higher credit limit opens the site again and spends only the difference");

  await publish("active", lost, "ada", { siteId: "site-lost", liveCreditCap: cap });
  answersToLose = 1;
  assert.equal(await readShared(lost, "203.0.113.42"), 429);
  await untilOpen(lost, "203.0.113.42");
  const asked = creditRequests.filter((request) => request.siteId === "site-lost");
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[1], asked[0]);
  pass("a credit charge with a lost answer is asked again with the same request ID");

  const asksOfEmpty = () => creditRequests.filter((request) => request.siteId === SITE_WITH_NO_CREDITS).length;
  await publish("active", empty, "ada", { siteId: SITE_WITH_NO_CREDITS, liveCreditCap: cap });
  const startedAt = Date.now();
  assert.equal(await readShared(empty, "203.0.113.43"), 429);
  const asks = asksOfEmpty();
  assert.ok(asks >= 1 && asks <= 2, `The router asked ${asks} times.`);
  while (Date.now() < startedAt + 6_000) {
    assert.equal(await readShared(empty, "203.0.113.43"), 429);
    await new Promise((done) => setTimeout(done, 500));
  }
  assert.equal(asksOfEmpty(), asks);
  pass("an account with no credits pauses the site, and visitors do not make the router ask for credits again");
}

async function checkManyQuietSites() {
  const addresses = Array.from({ length: 30 }, (_, index) => `http://quiet-${index}.localhost:${worker.port}`);
  for (const at of addresses) {
    await publish("active", at, "eve");
    for (let read = 0; read < 5; read++) assert.equal(await readShared(at, "203.0.113.50"), 200, `${at} is closed.`);
  }
  pass("30 apps with few visitors all stay open on the free allowance of one account");
}

async function checkCostLimits() {
  const [app, sibling, other, late] = ["app", "sibling", "other", "late"].map(tightOrigin);
  assert.ok(app && sibling && other && late);
  await publish("active", app, "ada");
  await publish("active", sibling, "ada");
  await publish("active", other, "bo");
  await publish("active", late, "cy");
  const players = await Promise.all([visitor(`${other}/`), visitor(`${other}/`)]);
  for (const page of players) await run(page, `enter({ name: "Bo", code: "PARTY" })`);
  assert.deepEqual(await runCauseEffect(readLiveData({ url: `${other}/`, live })).then((data) => data?.players), 2);
  pass("a room with an own code is known to a new app");

  const paid = {
    app: await readUntilClosed(app),
    sibling: await readUntilClosed(sibling),
    other: await readUntilClosed(other),
    late: await readUntilClosed(late),
  };
  Object.assign(report.paidReads, paid);
  assert.ok(paid.app > 1_000 && paid.app <= 1_500, `One app made ${paid.app} paid reads.`);
  assert.equal(paid.sibling, 0);
  assert.ok(paid.other > 500 && paid.other <= 1_000, `The app of another account made ${paid.other} paid reads.`);
  assert.equal(paid.late, 0);
  pass("all apps of one account share its free allowance, and all apps together stop at the cost limit of the service");

  const before = await objectCalls(app);
  for (let call = 0; call < 50; call++) assert.equal(await readShared(app, "203.0.113.9"), 429);
  assert.equal(await objectCalls(app), before);
  assert.equal((await fetch(`${app}/`)).status, 200);
  pass("a closed app keeps its page and makes no more calls to its objects");

  assert.ok(await runCauseEffect(readLiveData({ url: `${app}/`, live })));
  const latecomer = await visitor(`${other}/`);
  assert.equal(await run(latecomer, "refused(() => openbot.joinRoom())"), "limit");
  assert.equal(await run(latecomer, `refused(() => openbot.sendAnswer({ Name: "Cy" }))`), "limit");
  await checkPauseScreen(other, latecomer);
  await players[1]?.context().close();
  assert.ok(players[0]);
  await until(players[0], `log.some(([name, reason]) => name === "closed" && reason === "limit")`);
  await players[0].getByRole("dialog", { name: PAUSE_TITLE }).waitFor();
  pass("at the cost limit the owner still reads data, visitors get a reason and open rooms close");

  await runCauseEffect(deleteLiveData({ url: `${app}/`, live }));
  assert.equal(await readShared(app, "203.0.113.10"), 429);
  pass("deleting the data of an app does not reset its cost limit");

  const pages = await Promise.all(
    Array.from(
      { length: RATE + 50 },
      async () => (await fetch(`${app}/`, { headers: { "X-Test-Address": "203.0.113.20" } })).status,
    ),
  );
  assert.ok(pages.includes(429) && pages.includes(200));
  const networks = await Promise.all(
    Array.from({ length: RATE + 50 }, (_, index) => ownerStatus(app, `2001:db8:1:2::${index.toString(16)}`)),
  );
  assert.ok(networks.includes(429));
  assert.notEqual(await ownerStatus(app, "2001:db8:1:3::1"), 429);
  pass("one network, also with many IPv6 addresses, stops at its rate limit");
}

const ownerStatus = async (at: string, address: string) =>
  (await fetch(`${at}${LIVE_APP_PATH}owner/data`, { headers: { "X-Test-Address": address } })).status;

async function storageReads(key: string): Promise<number> {
  const reads: Record<string, number> = await (await fetch(`${origin}/reads`)).json();
  return reads[key] ?? 0;
}

async function checkSavedAppData() {
  const root = join(out, "app-data");
  const agentId = `agent-${randomUUID()}`;
  await rm(root, { recursive: true, force: true });
  const journal = join(root, agentId, "data.json.journal");
  let host = new StudioAppData(root);
  const save = async (patch: Partial<StudioAppPatch>) => {
    const text = JSON.stringify({ clear: false, set: {}, remove: [], ...patch });
    const request = { kind: "write", agentId, id: randomUUID(), part: 0, last: true, text } as const;
    assert.equal((await runCauseEffect(host.request(request))).kind, "written");
  };
  const reopened = async () => {
    host = new StudioAppData(root);
    const saved = await runCauseEffect(host.request({ kind: "read", agentId, from: 0 }));
    assert.equal(saved.kind, "saved");
    return saved.kind === "saved" ? { revision: saved.revision, items: JSON.parse(saved.text) } : null;
  };
  await save({ set: { theme: "night", old: "1" } });
  await save({ set: { score: "1" } });
  await save({ set: { score: "2" }, remove: ["old"] });
  assert.ok((await readFile(journal, "utf8")).split("\n").length === 3);
  assert.deepEqual(await reopened(), { revision: 3, items: { theme: "night", score: "2" } });
  await appendFile(journal, '{"revision":4,"patch":{"clear":false,"set":{"score":"9');
  assert.deepEqual(await reopened(), { revision: 3, items: { theme: "night", score: "2" } });
  await save({ set: { score: "3" } });
  await save({ set: { level: "7" } });
  assert.deepEqual(await reopened(), { revision: 5, items: { theme: "night", score: "3", level: "7" } });
  const kept = await readFile(journal, "utf8");
  for (let turn = 0; turn < 40; turn++) await save({ set: { art: `${turn}${"x".repeat(4_000)}` } });
  assert.ok((await readFile(journal)).byteLength <= 65_536);
  const full = await reopened();
  assert.deepEqual([full?.revision, full?.items.level, full?.items.art.slice(0, 3)], [45, "7", "39x"]);
  await writeFile(journal, kept);
  const older = await reopened();
  assert.deepEqual([older?.items.level, (older?.revision ?? 0) > 5], ["7", true]);
  await save({ clear: true });
  assert.equal(await readFile(journal, "utf8"), "");
  assert.deepEqual((await reopened())?.items, {});
  pass("saved app data survives a restart, a half-written change and an old journal");
}

const engineBytes = Buffer.from("godot ".repeat(2_000));

function loadEngine(encodings: string): Promise<Buffer> {
  return new Promise((done, failed) => {
    const url = new URL(`/_openbot/game-engine/${GAME_ENGINE_VERSION}/boot.js`, origin);
    httpRequest(url, { headers: { "Accept-Encoding": encodings } }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (part: Buffer) => parts.push(part));
      response.on("error", failed);
      response.on("end", () => {
        const body = Buffer.concat(parts);
        done(response.headers["content-encoding"] === "br" ? brotliDecompressSync(body) : gunzipSync(body));
      });
    })
      .on("error", failed)
      .end();
  });
}

async function checkStorageReads() {
  const page = `${prefix}index.html`;
  for (let view = 0; view < 5; view++) {
    const response = await fetch(`${origin}/`);
    assert.equal(await response.text(), html);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  report.storageReads.pageForFiveViews = await storageReads(page);
  const br = hostedGameEngineKey("boot.js", "br");
  const gzip = hostedGameEngineKey("boot.js", "gzip");
  const seeded = await fetch(`${origin}/seed`, {
    method: "POST",
    body: JSON.stringify([
      { key: br, base64: brotliCompressSync(engineBytes).toString("base64") },
      { key: gzip, base64: gzipSync(engineBytes).toString("base64") },
    ]),
  });
  assert.equal(seeded.status, 200);
  for (let load = 0; load < 3; load++) assert.deepEqual(await loadEngine("br, gzip"), engineBytes);
  assert.deepEqual([await storageReads(br), await storageReads(gzip)], [1, 0]);
  for (let load = 0; load < 3; load++) assert.deepEqual(await loadEngine("gzip"), engineBytes);
  assert.deepEqual([await storageReads(br), await storageReads(gzip)], [1, 1]);
  report.storageReads.engineForThreeLoads = await storageReads(br);
  const route = `routes/${hostname}.json`;
  const routeReads = await storageReads(route);
  for (let miss = 0; miss < 20; miss++) assert.equal((await fetch(`${origin}/missing-${miss}`)).status, 404);
  report.storageReads.routeForTwentyMissingPages = (await storageReads(route)) - routeReads;
  assert.ok(report.storageReads.routeForTwentyMissingPages <= 2);
  assert.equal(report.storageReads.pageForFiveViews, 1);
  pass("repeated page views and engine loads read each file from storage one time");
}

const START = `
window.log = [];
window.enter = async (settings) => {
  window.room = await openbot.joinRoom(settings);
  for (const name of ["state", "players", "player", "message", "connection", "closed"])
    room.on(name, (...values) => log.push([name, ...JSON.parse(JSON.stringify(values))]));
  return { code: room.code, isHost: room.isHost, me: room.me.id, players: room.players.map(({ name }) => name) };
};
window.refused = (work) => Promise.resolve().then(work).then(() => "accepted", (error) => error.reason || String(error));
`;

const browser = await chromium.launch({ channel: "chrome" });
const problems: string[] = [];

async function visitor(address = `${origin}/`): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(address);
  await page.evaluate(START);
  return page;
}

const run = <Value = unknown>(page: Page, script: string) => page.evaluate<Value>(script);
const until = (page: Page, condition: string) =>
  page.waitForFunction(condition, undefined, { timeout: 8_000, polling: 20 });

async function checkReloadKeepsSavedData() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const app = chatVisualDocument("<title>Counter</title>", { standalone: true });
  const frameTag = `<iframe id="app" name='${chatVisualStandaloneFrame({ saved: { count: "0" } })}' sandbox="${CHAT_VISUAL_FRAME_SANDBOX}" src="https://app.test/"></iframe>`;
  await context.route("https://studio.test/", (route) => route.fulfill({ contentType: "text/html", body: frameTag }));
  await context.route("https://app.test/", (route) => route.fulfill({ contentType: "text/html", body: app }));
  await page.goto("https://studio.test/");
  const count = () => page.frameLocator("#app").locator("html");
  for (let value = 1; value <= 5; value += 1) {
    const loaded = page.waitForResponse("https://app.test/");
    await count().evaluate((_, next) => {
      localStorage.setItem("count", next);
      location.reload();
    }, String(value));
    await loaded;
    await page.waitForFunction(() => document.querySelector("iframe") !== null);
    const saved = await count().evaluate(() => localStorage.getItem("count"));
    assert.equal(saved, String(value));
  }
  await context.close();
  pass("an app that reloads itself keeps the data that it saved just before");
}

async function checkRestartKeepsLastSave() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const app = chatVisualDocument(
    `<title>Counter</title><button id="add" onclick="localStorage.setItem('count',Number(localStorage.getItem('count'))+1)">Add</button>`,
    { standalone: true },
  );
  const studio = `<button id="restart">Restart</button>
<iframe id="app" name='${chatVisualStandaloneFrame({ saved: { count: "0" } })}' sandbox="${CHAT_VISUAL_FRAME_SANDBOX}" src="https://app.test/"></iframe>
<script>
let kept="0";
const frame=document.getElementById("app");
addEventListener("message",(event)=>{
  if(event.source===frame.contentWindow&&event.data.method==="${CHAT_VISUAL_SAVE_DATA}")kept=event.data.params.set.count??kept;
});
document.getElementById("restart").onclick=()=>setTimeout(()=>{frame.remove();document.title="kept "+kept;},20);
</script>`;
  await context.route("https://studio.test/", (route) => route.fulfill({ contentType: "text/html", body: studio }));
  await context.route("https://app.test/", (route) => route.fulfill({ contentType: "text/html", body: app }));
  await page.goto("https://studio.test/");
  const add = page.frameLocator("#app").locator("#add");
  await add.click();
  await add.evaluate((button: HTMLButtonElement) => {
    for (let press = 0; press < 5; press += 1) button.click();
  });
  await page.locator("#restart").click();
  await page.waitForFunction(() => document.title.startsWith("kept"));
  assert.equal(await page.title(), "kept 6");
  await context.close();
  pass("an app that is restarted right after a save keeps that save");
}

try {
  await checkSavedAppData();
  await checkReloadKeepsSavedData();
  await checkRestartKeepsLastSave();
  await publish("active");
  await checkStorageReads();
  await checkManyQuietSites();
  await checkCostLimits();
  await checkPaidCredits();
  const idleOrigin = `http://idle.localhost:${worker.port}`;
  await publish("active", idleOrigin);
  const idle = await visitor(`${idleOrigin}/`);
  await run(idle, "enter()");
  const idleSince = Date.now();
  const first = await visitor();
  const second = await visitor();

  const joined = await run<{ code: string; isHost: boolean; me: string }>(first, `enter({ name: "Ada", max: 2 })`);
  assert.equal(joined.isHost, true);
  assert.match(joined.code, /^[A-Z]{4}$/u);
  assert.ok(first.url().endsWith(`?room=${joined.code}`));
  const guest = await run<{ isHost: boolean; me: string; players: string[] }>(
    second,
    `enter({ name: "Bo", code: ${JSON.stringify(joined.code.toLowerCase())}, existing: true })`,
  );
  assert.deepEqual({ isHost: guest.isHost, players: guest.players }, { isHost: false, players: ["Ada", "Bo"] });
  await until(first, "room.players.length === 2");
  pass("a second visitor joins the room of the first visitor with its code");

  await run(first, `room.set("ball", { x: 4, y: 2 }); room.setMe({ lives: 3 })`);
  await until(second, "room.state.ball?.x === 4 && room.players[0].data?.lives === 3");
  await run(second, `room.send({ jump: true }); room.send("only Ada", room.host)`);
  await until(first, `log.filter(([name]) => name === "message").length === 2`);
  assert.deepEqual(
    await run(first, `log.filter(([name]) => name === "message").map(([, data, from]) => [data, from.name])`),
    [
      [{ jump: true }, "Bo"],
      ["only Ada", "Bo"],
    ],
  );
  pass("room state, player data and messages reach the other visitor");

  await run(second, `room.on("message", (at) => room.send(at))`);
  const trips = await run<number[]>(
    first,
    `(async () => { const trips = []; for (let turn = 0; turn < 10; turn++) { const start = performance.now();
      await new Promise((done) => { const stop = room.on("message", () => { stop(); done(); }); room.send(turn); });
      trips.push(performance.now() - start); await new Promise((next) => setTimeout(next, 60)); } return trips; })()`,
  );
  trips.sort((a, b) => a - b);
  report.milliseconds.messageThereAndBack = Math.round(trips[5] ?? 0);
  assert.ok((trips[5] ?? 1_000) < 100, `A message takes ${trips[5]} ms there and back.`);
  pass("a message goes there and back in less than 100 ms");

  const third = await visitor();
  const code = JSON.stringify(joined.code);
  assert.equal(await run(third, `refused(() => openbot.joinRoom({ code: ${code} }))`), "full");
  assert.equal(await run(third, `refused(() => openbot.joinRoom({ code: "ZZZZ", existing: true }))`), "missing");
  pass("a full room and an unknown code are refused");

  const firstFriend = await visitor();
  const otherFriends = await Promise.all([visitor(), visitor(), visitor(`${origin}/?room=${joined.code}`)]);
  const friends = [firstFriend, ...otherFriends];
  const places = await Promise.all(
    friends.map((friend, index) => run<{ code: string }>(friend, `enter({ name: "Friend ${index}", max: 2 })`)),
  );
  const codes = places.map(({ code: room }) => room);
  assert.deepEqual(
    codes.map((room) => codes.filter((other) => other === room).length),
    [2, 2, 2, 2],
  );
  assert.ok(!codes.includes(joined.code));
  const own = await run<{ code: string }>(firstFriend, `room.leave(), enter({ name: "Friend", code: "PARTY" })`);
  assert.equal(own.code, "PARTY");
  const minutesToReport = async () => {
    const answer = await fetch(`${origin}/room-alarm?room=${hostname}/PARTY`);
    return (Number(await answer.json()) - Date.now()) / 60_000;
  };
  await run(firstFriend, "room.leave()");
  for (const end = Date.now() + 8_000; (await minutesToReport()) < 9; ) assert.ok(Date.now() < end);
  await run(firstFriend, `enter({ name: "Friend", code: "PARTY" })`);
  assert.ok((await minutesToReport()) <= 5, "A room that opens again reports its play time too late.");
  const later = await visitor();
  const place = await run<{ code: string }>(later, `enter({ name: "Late", max: 8 })`);
  assert.match(place.code, /^[A-Z]{4}$/u);
  await Promise.all([...friends, later].map((friend) => friend.context().close()));
  pass("friends who only open the app link meet, and a full or private room is left alone");

  await run(first, "openbot.shared.on((values) => { window.list = values; })");
  await until(first, "window.list");
  await run(third, `openbot.shared.set("item:milk", { done: false }).then(() => openbot.shared.add("votes"))`);
  await Promise.all([run(second, `openbot.shared.add("votes", 2)`), run(third, `openbot.shared.add("votes")`)]);
  await until(first, `list.votes === 4 && list["item:milk"].done === false`);
  await run(third, `openbot.shared.remove("item:milk")`);
  await until(first, `!("item:milk" in list)`);
  assert.equal(await run(second, `openbot.shared.get("votes")`), 4);
  pass("shared values are kept, counted together and shown at once");

  await run(first, `openbot.scores.add(120, { name: "Ada" })`);
  await run(second, `openbot.scores.add(300, { name: "Bo" })`);
  await run(first, `openbot.scores.add(90, { name: "Ada" })`);
  assert.deepEqual(await run(first, "openbot.scores.top()"), {
    top: [
      { rank: 1, name: "Bo", score: 300, you: false },
      { rank: 2, name: "Ada", score: 120, you: true },
    ],
    you: { rank: 2, name: "Ada", score: 120, you: true },
  });
  await run(third, `openbot.scores.add(300, { name: "Cy", limit: 1 })`);
  assert.deepEqual(await run(third, "openbot.scores.top({ limit: 1 })"), {
    top: [{ rank: 1, name: "Bo", score: 300, you: false }],
    you: { rank: 2, name: "Cy", score: 300, you: true },
  });
  pass("the leaderboard keeps the best score of each visitor, and the first of two equal scores is ahead");

  await run(first, `openbot.sendAnswer({ Name: "Ada", Rating: 5, Likes: ["Pizza", "Cats"] })`);
  await run(second, `openbot.sendAnswer({ Name: "Bo", Rating: 3 }, { form: "party" })`);
  const waiting = await fetch(new URL(`${LIVE_APP_PATH}owner/answers?after=0`, origin), {
    headers: { Authorization: `Bearer ${live.ownerKey}` },
  });
  const sealed = await waiting.text();
  assert.equal(waiting.status, 200);
  assert.ok(
    sealed.includes('"party"') && !sealed.includes("Ada") && !sealed.includes(Buffer.from("Ada").toString("base64")),
  );
  const saved: StudioAnswer[] = [];
  const collect = () =>
    runCauseEffect(collectLiveAnswers(link, (answers) => Effect.sync(() => void saved.push(...answers))));
  await collect();
  await collect();
  assert.deepEqual(
    saved.map(({ form, test, fields }) => ({ form, test, fields })),
    [
      { form: "main", test: false, fields: { Name: "Ada", Rating: "5", Likes: "Pizza\nCats" } },
      { form: "party", test: false, fields: { Name: "Bo", Rating: "3" } },
    ],
  );
  pass("survey answers are sealed on the server, and only the owner reads them, one time");

  await run(first, `openbot.sendAnswer({ Story: "\u3042".repeat(9_900) })`);
  await collect();
  assert.equal(saved.at(-1)?.fields.Story, "\u3042".repeat(9_900));
  pass("the longest answer in Japanese reaches the owner");

  await run(first, `{ for (let i = 0; i < 20; i += 1) room.set("big" + i, "x".repeat(4000)); }`);
  const bigKeys = `Object.keys(room.state).filter((key) => key.startsWith("big")).length`;
  await until(first, `${bigKeys} === 16`);
  await until(second, `${bigKeys} === 16`);
  await run(first, `{ for (let i = 0; i < 20; i += 1) room.set("big" + i, null); }`);
  await until(second, `${bigKeys} === 0`);
  pass("a room at its size limit shows the same state to the writer and to the others");

  await run(
    first,
    `{ room.setMe({ note: "y".repeat(4_000) }); for (let i = 0; i < 12; i += 1) room.set("full" + i, "x".repeat(4_094)); }`,
  );
  const fullKeys = `Object.values(room.state).filter((value) => value?.length === 4_094).length`;
  await until(second, `${fullKeys} === 12 && room.players.some((player) => player.data?.note?.length === 4_000)`);
  await run(first, `{ room.setMe({ note: null }); for (let i = 0; i < 12; i += 1) room.set("full" + i, null); }`);
  await until(second, `${fullKeys} === 0`);
  pass("many values of the largest size reach the others");

  await new Promise((done) => setTimeout(done, HIBERNATION_MS));
  await run(first, `room.set("round", 2)`);
  await until(second, "room.state.round === 2 && room.state.ball.x === 4 && room.players.length === 2");
  await run(third, `openbot.shared.set("theme", "night")`);
  await until(first, `list.theme === "night" && list.votes === 4`);
  pass("a quiet room and shared values work again after a pause");

  await first.reload();
  await first.evaluate(START);
  const again = await run<{ me: string; code: string }>(first, `enter({ name: "Ada" })`);
  assert.equal(again.code, joined.code);
  await until(second, "room.players.length === 2");
  assert.equal(await run(first, "room.state.round"), 2);
  await first.context().close();
  await until(second, "room.players.length === 1 && room.isHost");
  pass("a visitor comes back after a reload, and another visitor becomes the host");

  await idle.waitForFunction(`Date.now() - ${idleSince} > 14_000`, undefined, { timeout: 20_000 });
  await idle.context().close();
  await new Promise((done) => setTimeout(done, 500));
  const idleData = await runCauseEffect(readLiveData({ url: `${idleOrigin}/`, live }));
  assert.ok(idleData && idleData.players === 0 && idleData.seconds <= 11, `${idleData?.seconds} seconds were counted.`);
  pass("a quiet room uses no play time");

  const leaver = await visitor();
  const stayer = await visitor();
  const { code: lastRoom } = await run<{ code: string }>(leaver, `enter({ name: "Di" })`);
  await run(stayer, `enter({ name: "Ed", code: ${JSON.stringify(lastRoom)} })`);
  await until(leaver, "room.players.length === 2");
  await run(leaver, `{ room.set("count", 1); room.set("phase", "over"); room.leave(); }`);
  await until(stayer, `room.players.length === 1 && room.state.phase === "over" && room.state.count === 1`);
  await Promise.all([leaver.context().close(), stayer.context().close()]);
  pass("the last changes of a visitor who leaves reach the others");

  const player = await visitor();
  const friend = await visitor();
  await run(
    player,
    `{ window.told = []; openbotGodot.listen((text) => told.push(JSON.parse(text)));
    window.ask = (value) => openbotGodot.ask(JSON.stringify(value));
    window.replyTo = (id) => told.find((event) => event.event === "reply" && event.id === id); }`,
  );
  const { code: godotRoom } = await run<{ code: string }>(friend, `enter({ name: "Flo", private: true })`);
  const godotJoin = `{ do: "join", name: "Gus", code: ${JSON.stringify(godotRoom)} }`;
  await run(player, `{ ask({ ...${godotJoin}, id: 1 }); ask({ do: "leave", id: 2 }); }`);
  await until(player, "replyTo(1) && replyTo(2)");
  assert.deepEqual(await run(player, "[replyTo(1).ok, replyTo(1).reason, replyTo(2).ok]"), [false, "replaced", true]);
  await until(friend, "room.players.length === 1");
  await run(player, `{ ask({ ...${godotJoin}, id: 3 }); ask({ ...${godotJoin}, id: 4 }); }`);
  await until(player, "replyTo(3) && replyTo(4)");
  assert.deepEqual(await run(player, "[replyTo(3).ok, replyTo(3).reason, replyTo(4).ok]"), [false, "replaced", true]);
  await until(friend, "room.players.length === 2");
  await run(player, `ask({ do: "set", key: "round", value: 9, id: 5 })`);
  await until(friend, "room.state.round === 9 && room.players.length === 2");
  await run(player, `ask({ do: "leave", id: 6 })`);
  await until(friend, "room.players.length === 1");
  await Promise.all([player.context().close(), friend.context().close()]);
  pass("a Godot game that leaves or joins again while it joins keeps only its newest room");

  const qr = await fetch(`${origin}${LIVE_APP_PATH}qr?room=${joined.code}`);
  assert.equal(qr.headers.get("Content-Type"), "image/svg+xml");
  const post = (
    path: string,
    body: { op: string; key: string; value: number | string },
    headers: Record<string, string> = {},
  ) =>
    fetch(`${origin}${LIVE_APP_PATH}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const change = { op: "set", key: "votes", value: 0 };
  assert.equal((await post("shared", change)).status, 403);
  assert.equal((await post("shared", change, { Origin: "https://other.example" })).status, 403);
  assert.equal((await post("shared", { ...change, value: "x".repeat(5_000) }, { Origin: origin })).status, 400);
  assert.equal((await post("shared", { ...change, value: "x".repeat(50_000) }, { Origin: origin })).status, 413);
  pass("another website and values that are too large are refused");

  const wrong: LiveLink = { url: link.url, live: { ...live, ownerKey: randomBytes(32).toString("base64url") } };
  const refusedOwner = await fetch(new URL(`${LIVE_APP_PATH}owner/data`, link.url), {
    headers: { Authorization: `Bearer ${wrong.live.ownerKey}` },
  });
  assert.equal(refusedOwner.status, 401);
  assert.equal(await runCauseEffect(readLiveData(wrong)), null);
  assert.equal(await runCauseEffect(resetLiveData(wrong, "scores")), null);
  assert.equal(await runCauseEffect(deleteLiveData(wrong)), null);
  const data = await runCauseEffect(readLiveData(link));
  assert.deepEqual(data?.shared, { votes: 4, theme: "night" });
  assert.deepEqual(data?.scores, {
    main: [
      { name: "Bo", score: 300 },
      { name: "Cy", score: 300 },
      { name: "Ada", score: 120 },
    ],
  });
  pass("only the owner key reads and changes the data of the app");

  await runCauseEffect(resetLiveData(link, "scores"));
  await runCauseEffect(resetLiveData(link, "shared", "votes"));
  const reset = await runCauseEffect(readLiveData(link));
  assert.deepEqual({ shared: reset?.shared, scores: reset?.scores }, { shared: { theme: "night" }, scores: {} });
  const refusedWrites = await run<number>(
    third,
    `Promise.all(Array.from({ length: 150 }, () => refused(() => openbot.shared.add("flood")))).then((all) => all.filter((reason) => reason === "limit").length)`,
  );
  assert.ok(refusedWrites > 0 && refusedWrites < 150, `${refusedWrites} writes were refused.`);
  assert.equal(await third.getByRole("dialog").count(), 0);
  pass("the owner clears data, and one visitor cannot flood the app");

  await publish("deleted");
  await runCauseEffect(deleteLiveData(link));
  await until(second, `log.some(([name, reason]) => name === "closed" && reason === "ended")`);
  assert.equal(await runCauseEffect(readLiveData(link)), null);
  pass("deleting the app closes its rooms and deletes its data");
  assert.deepEqual(problems, []);
  report.passed = true;
} finally {
  await writeFile(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await browser.close();
  await Promise.all([worker.stop(), tightWorker.stop(), paidWorker.stop()]);
  creditServer.close();
}
process.exit(report.passed ? 0 : 1);
