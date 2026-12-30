import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { GAME_STUDIO_PROFILE, type StudioShareResult } from "@openbot/contracts/game-studio";
import { HOSTED_SITE_UNLINKED_LIMIT, HOSTED_SITE_UPLOAD_LIMITS } from "@openbot/contracts/hosted-sites";
import { DEFAULT_AGENT_DEFAULTS } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import {
  isStudioExploreApp,
  type StudioExploreApp,
  type StudioExploreHostInput,
} from "@openbot/contracts/studio-explore";
import { replaceSecretValueGroup } from "@openbot/logging";
import { Effect } from "effect";
import { chromium, type Locator } from "playwright-core";
import { z } from "zod";
import { quote } from "../apps/auth-api/scripts/test-keys";
import { gameProject } from "../src/backend/agent/game-build";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { CentralAuthOperationError } from "../src/main/central-auth-effects";
import { type HostedSiteAuthClient, HostedSiteDesktopService } from "../src/main/hosted-site-service";
import { SHARED_GAMES_FILE, SharedGamesStore } from "../src/main/shared-games-store";
import { type StudioExploreApi, StudioGameSharing } from "../src/main/studio-game-sharing";
import { createLiveKeys } from "../src/main/studio-live-link";
import { parseRemix, STUDIO_REMIX_FILE } from "../src/main/studio-remix";
import { threeGameHost } from "../src/main/three-game-builder";
import { fixtureOption } from "./browser-fixture";
import { d1 } from "./local-auth-d1";
import { threeGameLibrary } from "./three-game-library-vite-plugin";

const api = fixtureOption("api");
assert.ok(api, "Pass --api=<origin> with the address of the local account service that `bun run dev:api` reports.");
assert.ok(["127.0.0.1", "localhost"].includes(new URL(api).hostname), "Use a local account service.");
const origin = new URL(api);
const godotGame = fixtureOption("godot-game");
const executablePath = fixtureOption("browser-executable");
const repository = resolve(import.meta.dirname, "..");
const out = join(repository, ".openbot-build", "studio-share-e2e");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "openbot-studio-share-"));
const home = join(root, "home");
await mkdir(home);
const userId = `e2e-studio-share-${randomBytes(6).toString("hex")}`;
const otherUserId = `${userId}-other`;
const token = randomBytes(24).toString("base64url");
const otherToken = randomBytes(24).toString("base64url");
let accountToken = token;
const report: { passed: boolean; checks: string[] } = { passed: false, checks: [] };

function pass(name: string) {
  report.checks.push(name);
  process.stdout.write(`PASS ${name}\n`);
}

class RequestRefused extends Error {
  constructor(
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

const auth: HostedSiteAuthClient = {
  requestAuthorized: (path, init, decoder) =>
    Effect.tryPromise({
      try: async () => {
        const headers = new Headers(init.headers);
        headers.set("Authorization", `Bearer ${accountToken}`);
        const response = await fetch(new URL(path, origin), { ...init, headers });
        const body = await response.json();
        if (response.ok) return decoder(body);
        const error = isDynamicRecord(body) && isDynamicRecord(body.error) ? body.error : {};
        throw new RequestRefused(isString(error.code) ? error.code : undefined, `${response.status} ${path}`);
      },
      catch: (cause) => new CentralAuthOperationError({ cause }),
    }),
};

const database = new OpenBotDatabase(join(root, "profile"));
const agents = new AgentStore(join(root, "profile"), home, database, () => DEFAULT_AGENT_DEFAULTS);
await runCauseEffect(agents.initialize());
const folder = join(root, "shared-games");
let signedIn = true;

let lostPublishAnswers = 0;
const exploreApp = (value: unknown) => z.custom<StudioExploreApp>(isStudioExploreApp).parse(value);
const exploreApi: StudioExploreApi = {
  publish: (input) =>
    auth
      .requestAuthorized(
        "/v1/studio/explore/apps",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
        exploreApp,
      )
      .pipe(
        Effect.filterOrFail(
          () => lostPublishAnswers === 0,
          () => {
            lostPublishAnswers -= 1;
            return new CentralAuthOperationError({ cause: new TypeError("The connection closed.") });
          },
        ),
      ),
  unpublish: (appOrSiteId) =>
    auth.requestAuthorized(`/v1/studio/explore/apps/${appOrSiteId}`, { method: "DELETE" }, () => undefined),
  find: (appOrSiteId) =>
    auth.requestAuthorized(`/v1/studio/explore/apps/${appOrSiteId}`, { method: "GET" }, exploreApp),
};

async function openSharing() {
  const store = new SharedGamesStore(join(root, SHARED_GAMES_FILE));
  await runCauseEffect(store.initialize());
  const sites = new HostedSiteDesktopService(
    auth,
    () => null,
    (siteId) => sharing.siteDeleted(siteId),
  );
  const sharing: StudioGameSharing = new StudioGameSharing({
    store,
    agent: (agentId) => agents.get(agentId),
    sites,
    folder,
    localSites: true,
    signedIn: () => signedIn,
    saveAnswers: () => Effect.void,
    exploreApi,
  });
  sharing.start();
  return { store, sharing };
}

const createGame = (name: string) =>
  runCauseEffect(agents.createAgent({ name, description: GAME_STUDIO_PROFILE, avatarSeed: "game", avatarHue: null }));
let { store, sharing } = await openSharing();
type Game = Awaited<ReturnType<typeof createGame>>;
const ask = (kind: "status" | "share" | "stop", agent: Game) =>
  runCauseEffect(sharing.request({ kind, agentId: agent.id }, agent));
const page = (agent: Game, html: string) => writeFile(join(agent.workspacePath, "index.html"), html);

function startNewPublishHour() {
  d1(
    `UPDATE site_deployments SET activation_authorized_at = activation_authorized_at - 3600000
     WHERE user_id IN (${quote(userId)}, ${quote(otherUserId)})`,
    z.unknown(),
  );
  d1(
    `UPDATE site_creation_events SET created_at = created_at - 3600000
     WHERE user_id IN (${quote(userId)}, ${quote(otherUserId)})`,
    z.unknown(),
  );
}

function sharedLink(result: StudioShareResult) {
  assert.equal(result.kind, "shared", JSON.stringify(result));
  return result;
}

function localAddress(url: string) {
  const label = new URL(url).hostname.split(".")[0];
  return `${origin.protocol}//${label}.openbot.localhost:${origin.port}/`;
}

async function expectChange(canvas: Locator, before: Buffer) {
  for (const end = Date.now() + 10_000; Date.now() < end; ) {
    if (!before.equals(await canvas.screenshot())) return;
  }
  assert.fail("The game picture does not move.");
}

async function openLink(url: string) {
  const response = await fetch(localAddress(url), { headers: { Accept: "text/html" } });
  return { status: response.status, text: await response.text(), policy: response.headers };
}

async function closed(url: string) {
  let gone = await openLink(url);
  for (const end = Date.now() + 30_000; gone.status === 200 && Date.now() < end; ) {
    await Effect.runPromise(Effect.sleep("1 second"));
    gone = await openLink(url);
  }
  assert.ok(gone.status === 404 || gone.status === 410, String(gone.status));
  return gone.text;
}

try {
  const now = Date.now();
  const account = (id: string, session: string) => [
    `INSERT INTO users(id, identity_key, email, name, created_at, updated_at)
     VALUES (${quote(id)}, ${quote(`e2e:${id}`)}, ${quote(`${id}@example.com`)}, 'Share e2e', ${now}, ${now})`,
    `INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at)
     VALUES (${quote(randomUUID())}, ${quote(id)}, ${quote(createHash("sha256").update(session).digest("base64url"))},
       ${now + 3_600_000}, ${now}, ${now})`,
  ];
  d1([...account(userId, token), ...account(otherUserId, otherToken)].join("; "), z.unknown());

  const web = await createGame("Star <Catcher> & Friends");
  assert.deepEqual(await ask("status", web), { kind: "private" });
  assert.deepEqual(await ask("share", web), { kind: "refused", problem: "empty" });
  pass("a new project is private, and an empty project cannot be shared");

  await page(web, `<!doctype html><title>Stars</title><p>key: sk-ant-api03-${"a1B2c3D4e5".repeat(4)}</p>`);
  assert.deepEqual(await ask("share", web), { kind: "refused", problem: "secret" });
  const hidden = Buffer.from(`const key = "sk-ant-api03-${"a1B2c3D4e5".repeat(4)}";`).toString("base64");
  await page(web, `<!doctype html><title>Stars</title><script src="data:text/javascript;base64,${hidden}"></script>`);
  assert.deepEqual(await ask("share", web), { kind: "refused", problem: "secret" });
  await page(web, `<!doctype html><title>Stars</title><p>${"x".repeat(HOSTED_SITE_UPLOAD_LIMITS.totalBytes)}</p>`);
  assert.deepEqual(await ask("share", web), { kind: "refused", problem: "large" });
  const savedPassword = "Maple-River-58";
  replaceSecretValueGroup("studio-share-e2e", [{ values: [savedPassword], allowShort: true, onlyBeforePublish: true }]);
  await page(web, `<!doctype html><title>Stars</title><p>${savedPassword}</p>`);
  assert.deepEqual(await ask("share", web), { kind: "refused", problem: "secret" });
  pass("a page with a saved password that no agent used is refused");
  await page(web, "<!doctype html><title>Stars</title><p>First game</p>");
  signedIn = false;
  assert.deepEqual(await ask("share", web), { kind: "refused", problem: "signIn" });
  signedIn = true;
  assert.deepEqual(await ask("status", web), { kind: "private" });
  pass("a game with a key, a game that is too large and a signed-out computer are refused");

  const first = sharedLink(await ask("share", web));
  assert.equal(first.current, true);
  assert.equal(first.expiresAt, 0);
  const opened = await openLink(first.url);
  assert.equal(opened.status, 200);
  assert.ok(opened.text.includes("First game"));
  pass("a shared web game opens from its link without a sign-in");

  await page(web, "<!doctype html><title>Stars</title><p>Second game</p>");
  assert.equal(sharedLink(await ask("status", web)).current, false);
  assert.ok((await openLink(first.url)).text.includes("First game"));
  const second = sharedLink(await ask("share", web));
  assert.equal(second.url, first.url);
  assert.equal(sharedLink(await ask("status", web)).current, true);
  let latest = await openLink(first.url);
  for (const end = Date.now() + 30_000; !latest.text.includes("Second game") && Date.now() < end; ) {
    await Effect.runPromise(Effect.sleep("1 second"));
    latest = await openLink(first.url);
  }
  assert.ok(latest.text.includes("Second game"));
  pass("friends keep the old version until an update, and the update keeps the same link");

  const copyOf = async (url: string, godot = true) => {
    const agent = await createGame("My app");
    return { agent, result: await runCauseEffect(sharing.copy(localAddress(url), agent, { godot })) };
  };
  const remixAddress = (url: string) => new URL(STUDIO_REMIX_FILE, localAddress(url));
  const waitForRemix = async (url: string, open: boolean) => {
    for (const end = Date.now() + 30_000; Date.now() < end; await Effect.runPromise(Effect.sleep("1 second")))
      if ((await fetch(remixAddress(url))).ok === open) return;
    assert.fail(`The source file of the shared app is still ${open ? "closed" : "open"}.`);
  };
  assert.deepEqual((await copyOf(first.url)).result, { kind: "not-copied", problem: "closed" });
  await runCauseEffect(sharing.allowRemix(web.id, true));
  assert.equal(sharedLink(await ask("status", web)).current, false);
  assert.equal(sharedLink(await ask("share", web)).url, first.url);
  await waitForRemix(first.url, true);
  const own = await copyOf(first.url);
  assert.deepEqual(own.result, { kind: "copied", name: "Star <Catcher> & Friends" });
  const secondGame = "<!doctype html><title>Stars</title><p>Second game</p>";
  assert.equal(await readFile(join(own.agent.workspacePath, "index.html"), "utf8"), secondGame);
  assert.equal(sharing.isCopied(own.agent.id), true);
  assert.equal(sharing.isCopied(web.id), false);
  assert.deepEqual(await runCauseEffect(sharing.copy(localAddress(first.url), own.agent, { godot: true })), {
    kind: "not-copied",
    problem: "failed",
  });
  assert.equal(await readFile(join(own.agent.workspacePath, "index.html"), "utf8"), secondGame);
  const scripted = await createGame("Runner");
  const playerScript = "import * as THREE from 'three';\ndocument.title = THREE.REVISION;\n";
  await writeFile(
    join(scripted.workspacePath, "game.html"),
    '<!doctype html><html><head><title>Runner</title></head><body><script type="module" src="openbot-three.js"></script><script type="module" src="player.js"></script></body></html>',
  );
  await writeFile(join(scripted.workspacePath, "player.js"), playerScript);
  const threeLibrary = join(root, "three-library.js");
  await writeFile(threeLibrary, await threeGameLibrary(resolve(import.meta.dirname, "..")));
  await Effect.runPromise(threeGameHost(threeLibrary).build(gameProject(scripted)));
  await runCauseEffect(sharing.allowRemix(scripted.id, true));
  const scriptedLink = sharedLink(await ask("share", scripted));
  await waitForRemix(scriptedLink.url, true);
  const ownScripted = await copyOf(scriptedLink.url);
  assert.equal(ownScripted.result.kind, "copied");
  assert.equal(await readFile(join(ownScripted.agent.workspacePath, "player.js"), "utf8"), playerScript);
  pass("a copy of an app has the scripts next to its page");

  const DAY = 86_400_000;
  const saveOldEndDate = async (agent: Game, expiresAt: number) => {
    const game = store.get(agent.id);
    assert.ok(game);
    await runCauseEffect(store.set(agent.id, { ...game, expiresAt }));
    await runCauseEffect(sharing.clearOldEndDates());
    return sharedLink(await ask("status", agent));
  };
  await writeFile(join(scripted.workspacePath, "player.js"), "const secretPlan = 1;\n");
  assert.equal((await saveOldEndDate(scripted, Date.now() + 2 * DAY)).expiresAt, 0);
  assert.ok(!(await (await fetch(remixAddress(scriptedLink.url))).text()).includes("secretPlan"));
  await ask("stop", scripted);
  pass("an old end date goes away without a publish of the changed sources");

  await runCauseEffect(sharing.allowRemix(web.id, false));
  assert.equal(sharedLink(await ask("share", web)).url, first.url);
  await waitForRemix(first.url, false);
  assert.deepEqual((await copyOf(first.url)).result, { kind: "not-copied", problem: "closed" });
  pass("a friend gets an own copy only while the switch is on, and a copy never replaces an app");

  const refusedCopies = [
    { path: "../index.html", text: "" },
    { path: "/tmp/index.html", text: "" },
    { path: "parts/../../index.html", text: "" },
    { path: "AGENTS.md", text: "" },
    { path: "CLAUDE.md", text: "" },
    { path: ".claude/settings.json", text: "" },
    { path: "export_presets.cfg", text: "" },
    { path: "package.json", text: "" },
    { path: "tsconfig.json", text: "" },
    { path: "opencode.json", text: "" },
    { path: "vite.config.js", text: "" },
    { path: "override.cfg", text: "" },
    { path: "other.html", text: "" },
    { path: "run.sh", text: "" },
    { path: "tool.gd", text: "@tool\nextends Node\n" },
  ];
  const remixText = (files: { path: string; text: string }[]) =>
    JSON.stringify({
      version: 1,
      name: "Game",
      files: files.map(({ path, text }) => ({ path, data: Buffer.from(text).toString("base64") })),
    });
  const project = { path: "project.godot", text: "config_version=5\n" };
  assert.equal(parseRemix(remixText([project, { path: "main.gd", text: "extends Node\n" }])).files.length, 2);
  for (const file of refusedCopies) assert.throws(() => parseRemix(remixText([project, file])), Error, file.path);
  assert.throws(() => parseRemix(remixText([{ path: "main.gd", text: "" }])));
  assert.throws(() => parseRemix(remixText([project, { path: "Main.gd", text: "" }, { path: "main.gd", text: "" }])));
  pass("a copy with a file outside the project, agent instructions or an editor script is refused");

  const fillers: Game[] = [];
  while (fillers.length < HOSTED_SITE_UNLINKED_LIMIT - 1) {
    const filler = await createGame(`Filler ${fillers.length + 1}`);
    await page(filler, "<!doctype html><title>Filler</title><p>Filler game</p>");
    sharedLink(await ask("share", filler));
    fillers.push(filler);
  }

  const other = await createGame("Second project");
  await page(other, "<!doctype html><title>Other</title><p>Other game</p>");
  assert.deepEqual(await ask("share", other), { kind: "refused", problem: "limit" });
  assert.deepEqual(await ask("status", other), { kind: "private" });
  for (const filler of fillers) assert.deepEqual(await ask("stop", filler), { kind: "private" });
  pass("the free limit gives a clear answer and changes nothing");

  await runCauseEffect(sharing.stop());
  ({ store, sharing } = await openSharing());
  assert.equal(sharedLink(await ask("status", web)).url, first.url);
  pass("the link stays after a restart");

  accountToken = otherToken;
  assert.deepEqual(await ask("stop", web), { kind: "refused", problem: "failed" });
  await page(web, "<!doctype html><title>Stars</title><p>Third game</p>");
  assert.deepEqual(await ask("share", web), { kind: "refused", problem: "failed" });
  assert.equal(sharedLink(await ask("status", web)).url, first.url);
  assert.equal((await openLink(first.url)).status, 200);
  accountToken = token;
  pass("a second account cannot lose the link that the first account made");

  const kept = await saveOldEndDate(web, Date.now() - DAY);
  assert.deepEqual(kept, { kind: "shared", url: first.url, expiresAt: 0, current: false });
  await page(web, secondGame);
  pass("an app that is online stays shared after its old end date");

  const saveOffline = async () => {
    const game = store.get(web.id);
    assert.ok(game);
    await runCauseEffect(store.set(web.id, { ...game, expiresAt: Date.now() - DAY }));
    signedIn = false;
    await runCauseEffect(sharing.clearOldEndDates());
    signedIn = true;
    assert.deepEqual(await ask("status", web), { kind: "private" });
  };
  await saveOffline();
  assert.equal(sharedLink(await ask("share", web)).url, first.url);
  pass("a share after an old end date updates the site that is still online and keeps its link");
  await saveOffline();
  sharing.signInChanged();
  for (const end = Date.now() + 15_000; store.get(web.id)?.expiresAt !== 0 && Date.now() < end; )
    await Effect.runPromise(Effect.sleep("100 millis"));
  assert.equal(sharedLink(await ask("status", web)).url, first.url);
  pass("a sign-in clears the old end date of a site that is online");

  const live = { status: 500, type: "application/json", deleted: 0, calls: "", answers: Promise.resolve() };
  const liveServer = createServer(async (request, response) => {
    await live.answers;
    live.calls += `${request.method} `;
    if (request.method === "DELETE" && live.status === 200) live.deleted += 1;
    response.writeHead(live.status, { "Content-Type": live.type });
    response.end(JSON.stringify(request.method === "GET" ? { answers: [], more: false } : { ok: true }));
  });
  await new Promise<void>((ready) => liveServer.listen(0, "127.0.0.1", ready));
  try {
    const address = liveServer.address();
    assert.ok(address && !isString(address));
    const keys = await runCauseEffect(createLiveKeys());
    const liveGame = async () => {
      const { url } = sharedLink(await ask("share", web));
      const game = store.get(web.id);
      assert.ok(game);
      await runCauseEffect(store.set(web.id, { ...game, url: `http://127.0.0.1:${address.port}/`, live: keys }));
      return url;
    };
    const forgotten = async () => {
      for (const end = Date.now() + 15_000; store.get(web.id) && Date.now() < end; )
        await Effect.runPromise(Effect.sleep("100 millis"));
      assert.equal(store.get(web.id), undefined);
    };
    for (const [index, [status, type]] of (
      [
        [500, "application/json"],
        [503, "text/html"],
        [503, "application/json"],
      ] as const
    ).entries()) {
      live.status = 200;
      const url = await liveGame();
      Object.assign(live, { status, type });
      assert.deepEqual(await ask("stop", web), { kind: "private" });
      assert.deepEqual(await ask("status", web), { kind: "private" });
      await closed(url);
      assert.equal(store.get(web.id)?.live?.privateKey, keys.privateKey);
      assert.deepEqual(await ask("stop", web), { kind: "private" });
      assert.deepEqual(await ask("share", web), { kind: "refused", problem: "failed" });
      Object.assign(live, { status: 200, type: "application/json" });
      await runCauseEffect(sharing.stop());
      ({ store, sharing } = await openSharing());
      await forgotten();
      assert.equal(live.deleted, index + 1);
    }
    for (const status of [200, 401, 404]) {
      await liveGame();
      live.status = status;
      assert.deepEqual(await ask("stop", web), { kind: "private" });
      await forgotten();
      live.status = 200;
    }
    const slow = Promise.withResolvers<void>();
    live.answers = slow.promise;
    const slowUrl = await liveGame();
    assert.deepEqual(await ask("stop", web), { kind: "private" });
    assert.deepEqual(await ask("status", web), { kind: "private" });
    await closed(slowUrl);
    assert.equal(store.get(web.id)?.stopped, true);
    slow.resolve();
    await forgotten();
    startNewPublishHour();
    const goneUrl = await liveGame();
    const gone = store.get(web.id);
    assert.ok(gone);
    await runCauseEffect(
      auth.requestAuthorized(
        `/v1/sites/${gone.siteId}`,
        { method: "DELETE", headers: { "Idempotency-Key": randomUUID() } },
        (body) => body,
      ),
    );
    Object.assign(live, { status: 500, calls: "" });
    assert.deepEqual(await ask("share", web), { kind: "refused", problem: "failed" });
    assert.equal(store.get(web.id)?.siteId, gone.siteId);
    assert.ok(live.calls.startsWith("GET ") && !live.calls.includes("DELETE"), live.calls);
    Object.assign(live, { status: 200, calls: "" });
    assert.notEqual(await liveGame(), goneUrl);
    assert.equal(live.calls, "GET DELETE ");
    await ask("stop", web);
    await forgotten();
    startNewPublishHour();
    await liveGame();
    const capped = store.get(web.id);
    assert.ok(capped);
    const setCap = (liveCreditCap: number) =>
      runCauseEffect(sharing.explore({ kind: "liveBudget", agentId: web.id, liveCreditCap }, web));
    assert.deepEqual(await setCap(5), { kind: "liveBudget", liveCreditCap: 5, liveCreditsUsed: 0 });
    assert.equal(store.get(web.id)?.liveCreditCap, 5);
    await runCauseEffect(
      auth.requestAuthorized(
        `/v1/sites/${capped.siteId}`,
        { method: "DELETE", headers: { "Idempotency-Key": randomUUID() } },
        (body) => body,
      ),
    );
    live.status = 500;
    assert.equal((await setCap(10)).kind, "refused");
    assert.equal(store.get(web.id)?.live?.privateKey, keys.privateKey);
    live.status = 200;
    await ask("stop", web);
    await forgotten();
  } finally {
    liveServer.close();
  }
  assert.equal(live.deleted, 8);
  pass("a new monthly limit for an app that another device deleted keeps its last answers until they are saved");
  pass("an app that another device deleted gets a new link only after its last answers are saved");
  pass("a stop does not wait for a live app that answers slowly");
  pass("a stop closes the link at once and keeps the key until the last answers are saved");

  const raced = sharedLink(await ask("share", web));
  const endingGame = store.get(web.id);
  assert.ok(endingGame);
  await runCauseEffect(store.set(web.id, { ...endingGame, expiresAt: Date.now() + 2 * DAY }));
  await Promise.all([runCauseEffect(sharing.clearOldEndDates()), ask("stop", web)]);
  assert.deepEqual(await ask("status", web), { kind: "private" });
  await closed(raced.url);
  pass("a cleared end date never opens a link again that the person stops at the same time");

  const last = sharedLink(await ask("share", web));
  assert.deepEqual(await ask("stop", web), { kind: "private" });
  assert.deepEqual(await ask("status", web), { kind: "private" });
  assert.ok(!(await closed(last.url)).includes("Second game"));
  assert.deepEqual(await ask("stop", web), { kind: "private" });
  pass("a stopped game does not open any more, and a second stop is safe");

  startNewPublishHour();
  const listed = await createGame("Listed game");
  await page(listed, "<!doctype html><title>Listed</title><p>Listed game</p>");
  const inExplore = (input: StudioExploreHostInput, game = listed) => runCauseEffect(sharing.explore(input, game));
  const listInExplore = (game = listed) =>
    inExplore(
      {
        kind: "publish",
        agentId: game.id,
        title: "Listed game",
        description: "A game for the share check.",
        category: "games",
        allowsRemix: true,
      },
      game,
    );
  const exploreState = async () => (await inExplore({ kind: "status", agentId: listed.id })).kind;
  const forgetExplore = async () => {
    const game = store.get(listed.id);
    assert.ok(game?.explore);
    const { explore: _, ...forgotten } = game;
    await runCauseEffect(store.set(listed.id, forgotten));
  };
  lostPublishAnswers = 1;
  assert.equal((await listInExplore()).kind, "published");
  assert.equal(lostPublishAnswers, 0);
  assert.equal((await inExplore({ kind: "status", agentId: listed.id })).kind, "published");
  const listing = store.get(listed.id);
  assert.ok(listing?.explore?.appId);
  await Effect.runPromise(exploreApi.unpublish(listing.explore.appId));
  assert.equal((await inExplore({ kind: "status", agentId: listed.id })).kind, "unlisted");
  assert.equal(store.get(listed.id)?.explore, undefined);
  assert.equal((await openLink(listing.url)).status, 200);
  pass("an app that left Explore on another device shows as not listed and keeps its link");

  lostPublishAnswers = 2;
  assert.equal((await listInExplore()).kind, "refused");
  assert.equal(store.get(listed.id)?.explore, undefined);
  const recovered = await inExplore({ kind: "statuses", agentId: listed.id });
  assert.ok(recovered.kind === "statuses" && recovered.items.find(({ agentId }) => agentId === listed.id)?.public);
  assert.ok(store.get(listed.id)?.explore?.appId);
  assert.equal(await exploreState(), "published");
  pass("an app that is in Explore shows as listed when the answer to its publish was lost");

  accountToken = otherToken;
  startNewPublishHour();
  const remixed = await createGame("Remixed game");
  await page(remixed, "<!doctype html><title>Remixed</title><p>Remixed game</p>");
  assert.equal((await listInExplore(remixed)).kind, "published");
  const remixSite = store.get(remixed.id);
  assert.ok(remixSite);
  const catalogAllowsRemix = async () => (await Effect.runPromise(exploreApi.find(remixSite.siteId))).allowsRemix;
  const savedAllowsRemix = () => store.get(remixed.id)?.explore?.allowsRemix;
  const shareWithRemix = async (allow: boolean) => {
    await runCauseEffect(sharing.allowRemix(remixed.id, allow));
    return ask("share", remixed);
  };
  const isCurrent = (result: StudioShareResult) => result.kind === "shared" && result.current;
  assert.equal(await catalogAllowsRemix(), true);
  assert.ok(isCurrent(await shareWithRemix(false)));
  assert.equal(await catalogAllowsRemix(), false);
  assert.equal(savedAllowsRemix(), false);
  lostPublishAnswers = 1;
  assert.ok(!isCurrent(await shareWithRemix(true)));
  assert.equal(lostPublishAnswers, 0);
  assert.equal(savedAllowsRemix(), false);
  assert.ok(isCurrent(await ask("share", remixed)));
  assert.equal(await catalogAllowsRemix(), true);
  assert.equal(savedAllowsRemix(), true);
  assert.ok(isCurrent(await ask("status", remixed)));
  await Effect.runPromise(exploreApi.unpublish(remixSite.siteId));
  assert.ok(isCurrent(await shareWithRemix(false)));
  assert.equal((await inExplore({ kind: "status", agentId: remixed.id }, remixed)).kind, "unlisted");
  assert.deepEqual(await ask("stop", remixed), { kind: "private" });
  accountToken = token;
  pass("a new link version tells Explore if a remix is permitted, and never lists a removed app again");

  const remixInBrowser = () =>
    fetch(new URL(`/api/browser/v1/studio/explore/apps/${listing.siteId}/remix`, origin), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `__Host-openbot-web=${otherToken}`,
        Origin: origin.origin,
        "X-OpenBot-Browser": "1",
      },
      body: JSON.stringify({ receiptId: "" }),
    });
  const remixAnswers = await Promise.all(Array.from({ length: 80 }, remixInBrowser));
  assert.deepEqual([...new Set(remixAnswers.map(({ status }) => status))].sort(), [400, 429]);
  const limited = remixAnswers.find(({ status }) => status === 429);
  assert.ok(Number(limited?.headers.get("Retry-After")) > 0);
  assert.ok(JSON.stringify(await limited?.json()).includes('"rate_limited"'));
  pass("too many remixes in the web client get a clear answer to try again later");

  await forgetExplore();
  await inExplore({ kind: "unpublish", agentId: listed.id });
  assert.equal(await exploreState(), "unlisted");
  assert.equal((await listInExplore()).kind, "published");
  await Effect.runPromise(exploreApi.unpublish(listing.siteId));
  assert.equal((await inExplore({ kind: "unpublish", agentId: listed.id })).kind, "unlisted");
  assert.equal(await exploreState(), "unlisted");
  pass("an app leaves Explore with no local record, and a second removal is safe");

  d1(
    [
      `DELETE FROM site_hostname_reservations WHERE hostname IN (SELECT hostname FROM hosted_sites WHERE id = ${quote(listing.siteId)})`,
      `DELETE FROM site_deployments WHERE site_id = ${quote(listing.siteId)}`,
      `DELETE FROM hosted_sites WHERE id = ${quote(listing.siteId)}`,
    ].join("; "),
    z.unknown(),
  );
  startNewPublishHour();
  assert.notEqual(sharedLink(await ask("share", listed)).url, listing.url);
  assert.deepEqual(await ask("stop", listed), { kind: "private" });
  pass("an app with no site row on the service gets a new link");

  const removed = sharedLink(await ask("share", other));
  signedIn = false;
  await runCauseEffect(sharing.removeAgent(other.id));
  assert.equal(store.pendingDeletes().length, 1);
  await runCauseEffect(sharing.stop());
  ({ store, sharing } = await openSharing());
  assert.equal(store.pendingDeletes().length, 1);
  signedIn = true;
  accountToken = otherToken;
  sharing.resumeDeletes();
  await runCauseEffect(sharing.stop());
  assert.equal(store.pendingDeletes().length, 1);
  accountToken = token;
  ({ store, sharing } = await openSharing());
  sharing.resumeDeletes();
  await runCauseEffect(sharing.stop());
  assert.deepEqual(store.pendingDeletes(), []);
  assert.notEqual((await openLink(removed.url)).status, 200);
  ({ store, sharing } = await openSharing());
  pass("a deleted project removes its shared game, also after a sign-out and a restart");

  startNewPublishHour();
  const copied = await createGame("Copied computer");
  await page(copied, "<!doctype html><title>Copied</title><p>Old server game</p>");
  const oldServer = sharedLink(await ask("share", copied));
  const waiting = await createGame("Waiting delete");
  await page(waiting, "<!doctype html><title>Waiting</title><p>Waiting game</p>");
  sharedLink(await ask("share", waiting));
  signedIn = false;
  await runCauseEffect(sharing.removeAgent(waiting.id));
  assert.equal(store.pendingDeletes().length, 1);
  signedIn = true;
  await runCauseEffect(sharing.forgetShares());
  assert.deepEqual(await ask("status", copied), { kind: "private" });
  assert.deepEqual(store.pendingDeletes(), []);
  await runCauseEffect(sharing.stop());
  ({ store, sharing } = await openSharing());
  assert.deepEqual(await ask("status", copied), { kind: "private" });
  assert.equal((await openLink(oldServer.url)).status, 200);
  startNewPublishHour();
  const newServer = sharedLink(await ask("share", copied));
  assert.notEqual(newServer.url, oldServer.url);
  assert.deepEqual(await ask("stop", copied), { kind: "private" });
  assert.equal((await openLink(oldServer.url)).status, 200);
  pass("a new server forgets the links of the old server and does not delete them");

  if (godotGame) {
    startNewPublishHour();
    const godot = await createGame("Duck <Hop>");
    await cp(resolve(godotGame), godot.workspacePath, { recursive: true });
    await writeFile(join(godot.workspacePath, "extra.gd"), `var key = "sk-ant-api03-${"a1B2c3D4e5".repeat(4)}"\n`);
    assert.deepEqual(await ask("share", godot), { kind: "refused", problem: "secret" });
    await writeFile(join(godot.workspacePath, "extra.gd"), `var hint = "${savedPassword}"\n`);
    assert.deepEqual(await ask("share", godot), { kind: "refused", problem: "secret" });
    await writeFile(join(godot.workspacePath, "extra.gd"), "var speed = 2\n");
    assert.deepEqual(await ask("share", godot), { kind: "refused", problem: "failed" });
    await rm(join(godot.workspacePath, "extra.gd"));
    for (const name of ["extra.scn", "extra.res"]) {
      const text = Buffer.from(`sk-ant-api03-${"a1B2c3D4e5".repeat(4)}\0`);
      await writeFile(
        join(godot.workspacePath, name),
        Buffer.concat([
          Buffer.from("RSRC"),
          Buffer.from([0, 0xff, 0xfe, 0x80]),
          Buffer.from([text.length, 0, 0, 0]),
          text,
        ]),
      );
      assert.deepEqual(await ask("share", godot), { kind: "refused", problem: "secret" });
      await rm(join(godot.workspacePath, name));
    }
    const builtPage = await readFile(join(godot.workspacePath, "index.html"), "utf8");
    const pageKey = `<script>const key = "sk-ant-api03-${"a1B2c3D4e5".repeat(4)}"</script></body>`;
    await writeFile(join(godot.workspacePath, "index.html"), builtPage.replace("</body>", pageKey));
    assert.deepEqual(await ask("share", godot), { kind: "refused", problem: "secret" });
    await writeFile(join(godot.workspacePath, "index.html"), builtPage);
    const link = sharedLink(await ask("share", godot));
    const browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
    try {
      const tab = await browser.newPage({ viewport: { width: 1100, height: 700 } });
      const problems: string[] = [];
      tab.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      tab.on("pageerror", (error) => problems.push(error.message));
      const requested: string[] = [];
      tab.on("request", (request) => requested.push(request.url()));
      await tab.goto(localAddress(link.url));
      assert.equal(await tab.title(), "Duck <Hop>");
      try {
        await tab.locator("canvas").waitFor({ timeout: 25_000 });
        await tab.locator("#game-loading").waitFor({ state: "hidden", timeout: 25_000 });
      } catch {
        await tab.screenshot({ path: join(out, "shared-godot-game-failed.png") });
        assert.fail(JSON.stringify({ problems, requested, text: await tab.locator("body").innerText() }));
      }
      await tab.screenshot({ path: join(out, "shared-godot-game.png") });
      const canvas = tab.locator("canvas");
      const before = await canvas.screenshot();
      await canvas.click();
      await tab.keyboard.press("Space");
      await expectChange(canvas, before);
      const own = new URL(localAddress(link.url)).origin;
      assert.deepEqual(
        requested.filter((url) => !url.startsWith(own) && !url.startsWith("blob:") && !url.startsWith("data:")),
        [],
      );
      assert.deepEqual(problems, []);
    } finally {
      await browser.close();
    }
    await runCauseEffect(sharing.allowRemix(godot.id, true));
    sharedLink(await ask("share", godot));
    await waitForRemix(link.url, true);
    assert.deepEqual((await copyOf(link.url, false)).result, { kind: "not-copied", problem: "engine" });
    const ownGodot = await copyOf(link.url);
    assert.deepEqual(ownGodot.result, { kind: "copied", name: "Duck <Hop>" });
    const settings = (agent: Game) => readFile(join(agent.workspacePath, "project.godot"), "utf8");
    assert.equal(await settings(ownGodot.agent), await settings(godot));
    assert.ok(!(await readdir(ownGodot.agent.workspacePath)).includes("index.html"));
    assert.deepEqual(await ask("stop", godot), { kind: "private" });
    pass("a Godot game is copied as its source files, and only to a computer with the engine");
    pass("a shared Godot game plays in Chrome with the hosted engine");
  }

  assert.deepEqual(await readdir(folder), []);
  pass("no copy of a shared game stays in the temporary folder");
  report.passed = true;
} finally {
  await runCauseEffect(sharing.stop());
  database.close();
  const ids = `(${quote(userId)}, ${quote(otherUserId)})`;
  d1(
    [
      `DELETE FROM site_hostname_reservations WHERE hostname IN (SELECT hostname FROM hosted_sites WHERE user_id IN ${ids})`,
      `DELETE FROM studio_explore_apps WHERE owner_user_id IN ${ids}`,
      `DELETE FROM site_deployments WHERE user_id IN ${ids}`,
      `DELETE FROM hosted_sites WHERE user_id IN ${ids}`,
      `DELETE FROM site_creation_events WHERE user_id IN ${ids}`,
      `DELETE FROM auth_sessions WHERE user_id IN ${ids}`,
      `DELETE FROM users WHERE id IN ${ids}`,
    ].join("; "),
    z.unknown(),
  );
  await rm(root, { recursive: true, force: true });
  await writeFile(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
}
process.stdout.write(`Report: ${join(out, "report.json")}\n`);
process.exit(0);
