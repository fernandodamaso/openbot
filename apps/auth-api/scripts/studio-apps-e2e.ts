import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { type CreditActivityEntry, creditsFromTenths } from "@openbot/contracts/credits";
import { decodeHostedSiteRouteManifest, hostedSiteRouteKey } from "@openbot/contracts/hosted-sites";
import {
  isStudioExploreApp,
  STUDIO_EXPLORE_COVER_MAX_BYTES,
  type StudioExploreSort,
} from "@openbot/contracts/studio-explore";
import { Effect } from "effect";
import { siteTransferStatements } from "../src/server/apps-d1";
import { creditActivity } from "../src/server/credit-activity";
import { runApiEffect } from "../src/server/effect-runtime";
import { CLEAR_SITE_END_DATES_SQL, HostedSiteService } from "../src/server/hosted-site-service";
import { LiveAppCreditsService } from "../src/server/live-app-credits";
import { StudioExploreService } from "../src/server/studio-explore";
import { createChecks, reportChecks } from "./e2e-checks";
import { migrated } from "./migrated-databases";
import { sqliteD1 } from "./sqlite-d1";

const OUT = join(resolve(import.meta.dirname, "../../.."), ".openbot-build", "studio-apps-e2e");
const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 29, 12);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

const { checks, check } = createChecks();

async function storedBytes(
  value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
): Promise<Uint8Array<ArrayBuffer>> {
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
  return new Uint8Array(await new Response(value).arrayBuffer());
}

function memoryBucket() {
  const files = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const objectOf = (key: string, file: { bytes: Uint8Array; contentType: string }): R2Object => ({
    key,
    version: "1",
    size: file.bytes.byteLength,
    etag: "etag",
    httpEtag: '"etag"',
    checksums: { toJSON: () => ({}) },
    uploaded: new Date(START),
    httpMetadata: { contentType: file.contentType },
    customMetadata: {},
    storageClass: "Standard",
    writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", file.contentType),
  });
  const unused = () => {
    throw new Error("Unused multipart upload");
  };
  const bucket: R2Bucket = {
    async head(key) {
      const file = files.get(key);
      return file ? objectOf(key, file) : null;
    },
    async get(key) {
      const file = files.get(key);
      if (!file) return null;
      const response = new Response(file.bytes.slice());
      if (!response.body) throw new Error("The stored file has no body.");
      return {
        ...objectOf(key, file),
        writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", file.contentType),
        body: response.body,
        bodyUsed: false,
        arrayBuffer: () => response.arrayBuffer(),
        text: () => response.text(),
        json: () => response.json(),
        blob: () => response.blob(),
        bytes: async () => new Uint8Array(await response.arrayBuffer()),
      };
    },
    async put(
      key: string,
      value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
      options?: R2PutOptions,
    ) {
      const metadata = options?.httpMetadata;
      const contentType = metadata && !(metadata instanceof Headers) ? metadata.contentType : undefined;
      const file = {
        bytes: await storedBytes(value),
        contentType: contentType ?? "application/octet-stream",
      };
      files.set(key, file);
      return objectOf(key, file);
    },
    async delete(keys) {
      for (const key of [keys].flat()) files.delete(key);
    },
    async list(options) {
      const matched = [...files].filter(([key]) => key.startsWith(options?.prefix ?? ""));
      return { objects: matched.map(([key, file]) => objectOf(key, file)), truncated: false, delimitedPrefixes: [] };
    },
    createMultipartUpload: unused,
    resumeMultipartUpload: unused,
  };
  const route = (hostname: string) => {
    const file = files.get(hostedSiteRouteKey(hostname));
    return file ? decodeHostedSiteRouteManifest(JSON.parse(new TextDecoder().decode(file.bytes))) : null;
  };
  return { bucket, files, route };
}

type Names = readonly (string | undefined)[];

interface SeedSite {
  id: string;
  userId: string;
  serverId?: string;
  status?: string;
  expiresAt?: number | null;
  liveCreditCap?: number;
}

function addSite(database: DatabaseSync, { id, userId, serverId, status, expiresAt, liveCreditCap }: SeedSite): void {
  database
    .prepare(
      `INSERT INTO hosted_sites(id, user_id, server_id, hostname, title, description, framework, spa_fallback, status,
         current_deployment_id, created_at, updated_at, expires_at, live_credit_cap, route_synced_at)
       VALUES (?, ?, ?, ?, 'Site', 'Desc', 'vanilla', 0, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      userId,
      serverId ?? null,
      `${id}.openbot.site`,
      status ?? "active",
      `dep-${id}`,
      START,
      START,
      expiresAt ?? null,
      liveCreditCap ?? 0,
      START,
    );
}

function setup() {
  const database = migrated("migrations");
  const d1 = sqliteD1(database);
  database.exec(`
    INSERT INTO users(id, identity_key, email, name, avatar_url, created_at, updated_at)
    VALUES ('alice', 'email:alice', 'alice@example.test', 'Alice', '/v1/avatars/alice?v=1', 100, 100),
           ('bob', 'email:bob', 'bob@example.test', 'Bob', NULL, 100, 100),
           ('cara', 'email:cara', 'cara@example.test', 'Cara', '/v1/avatars/cara?v=1', 100, 100)`);
  const clock = { now: START };
  const covers = memoryBucket();
  const files = memoryBucket();
  const copiedProfiles: string[] = [];
  const explore = new StudioExploreService(
    { DB: d1, SKILLS: covers.bucket },
    null,
    () => clock.now,
    (userId) => Effect.sync(() => copiedProfiles.push(userId)),
  );
  const sites = new HostedSiteService(d1, files.bucket, () => clock.now, "secret", undefined, false, d1, d1);
  return { database, d1, clock, covers, files, copiedProfiles, explore, sites };
}

type Setup = ReturnType<typeof setup>;
type PublishInput = Parameters<StudioExploreService["publish"]>[1];
type PublishCover = Parameters<StudioExploreService["publish"]>[2];

function publishApp(
  { explore }: Pick<Setup, "explore">,
  userId: string,
  siteId: string,
  input: Partial<PublishInput> = {},
  cover?: PublishCover,
) {
  return runApiEffect(
    explore.publish(
      userId,
      { siteId, title: "Fox Runner", description: "Jump.", category: "games", allowsRemix: true, ...input },
      cover,
    ),
  );
}

async function refusal<T>(work: Promise<T>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof Error && "code" in error ? String(error.code) : String(error);
  }
}

async function coversAndOwnership(): Promise<void> {
  const env = setup();
  const { database, clock, covers, copiedProfiles, explore } = env;
  addSite(database, { id: "fox", userId: "alice", serverId: "server-1", expiresAt: START + DAY });
  addSite(database, { id: "expired", userId: "alice", expiresAt: START - 1 });
  addSite(database, { id: "blocked", userId: "alice", status: "blocked" });

  const first = await publishApp(env, "alice", "fox", { coverAspectRatio: 1.5 }, { bytes: PNG, mimeType: "image/png" });
  const firstKeys = [...covers.files.keys()];
  const firstCover = await runApiEffect(explore.getCover(first.id));
  check(
    "a new app in Explore shows the name of its owner, its cover and its link",
    isStudioExploreApp(first) &&
      first.url === "https://fox.openbot.site/" &&
      first.creatorName === "Alice" &&
      first.owned === true &&
      first.coverUrl === `/v1/studio/explore/apps/${first.id}/cover?v=${clock.now}` &&
      firstCover?.contentType === "image/png" &&
      firstKeys.length === 1 &&
      isDeepStrictEqual(copiedProfiles, ["alice"]),
    first,
  );
  check(
    "an app in Explore gives no profile picture of its owner",
    !JSON.stringify(first).includes("/v1/avatars/"),
    first,
  );

  clock.now += 500;
  const kept = await publishApp(env, "alice", "fox", { title: "Fox Runner 2", keepCover: true });
  check(
    "an update without a new cover keeps the cover and its shape",
    kept.id === first.id &&
      kept.title === "Fox Runner 2" &&
      kept.coverAspectRatio === 1.5 &&
      isDeepStrictEqual([...covers.files.keys()], firstKeys),
    kept,
  );

  clock.now += 500;
  const replaced = await publishApp(
    env,
    "cara",
    "fox",
    { serverId: "server-1" },
    { bytes: JPEG, mimeType: "image/jpeg" },
  );
  const replacedCover = await runApiEffect(explore.getCover(first.id));
  check(
    "a member of the server updates the app, and the old cover file is removed",
    replaced.id === first.id &&
      covers.files.size === 1 &&
      !covers.files.has(firstKeys[0] ?? "") &&
      replacedCover?.contentType === "image/jpeg",
    replaced,
  );

  clock.now += 500;
  const cleared = await publishApp(env, "alice", "fox", { keepCover: false });
  check(
    "a removed cover leaves no file and no address",
    cleared.coverUrl === null && covers.files.size === 0 && (await runApiEffect(explore.getCover(first.id))) === null,
    cleared,
  );

  const oversized = new Uint8Array(STUDIO_EXPLORE_COVER_MAX_BYTES + 1);
  oversized.set(WEBP);
  const refused = [
    await refusal(publishApp(env, "bob", "fox")),
    await refusal(publishApp(env, "alice", "expired")),
    await refusal(publishApp(env, "alice", "blocked")),
    await refusal(publishApp(env, "alice", "fox", {}, { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png" })),
    await refusal(publishApp(env, "alice", "fox", {}, { bytes: oversized, mimeType: "image/webp" })),
  ];
  check(
    "a different person, an ended site, a blocked site, a false picture and a large picture are refused",
    isDeepStrictEqual(refused, ["forbidden", "site_expired", "site_not_active", "invalid_cover", "invalid_cover"]),
    refused,
  );

  const local = new StudioExploreService(
    { DB: env.d1, SKILLS: covers.bucket, SITE_LOCAL_ORIGIN: "http://openbot.localhost:3100" },
    null,
    () => clock.now,
  );
  const localApp = await publishApp({ explore: local }, "alice", "fox");
  check("a local stack gives a local link", localApp.url === "http://fox.openbot.localhost:3100/", localApp.url);
}

async function listsAndRemixes(): Promise<void> {
  const env = setup();
  const { database, clock, explore } = env;
  for (const [id, userId] of [
    ["fox", "alice"],
    ["quiz", "bob"],
    ["pixel", "alice"],
  ] as const)
    addSite(database, { id, userId });
  const fox = await publishApp(env, "alice", "fox", { title: "Fox Runner 100%" });
  clock.now += 100;
  const quiz = await publishApp(env, "bob", "quiz", { title: "Łódź Quiz", category: "quizzes" });
  clock.now += 100;
  const pixel = await publishApp(env, "alice", "pixel", {
    title: "Pixel Pad",
    category: "creative",
    allowsRemix: false,
  });
  const names = new Map([
    [fox.id, "fox"],
    [quiz.id, "quiz"],
    [pixel.id, "pixel"],
  ]);
  const listed = async (input: Parameters<StudioExploreService["list"]>[0], viewer?: string) => {
    const page = await runApiEffect(explore.list(input, viewer));
    return { ...page, ids: page.items.map((item) => names.get(item.id)) };
  };

  const remix = (userId: string, appId: string, receipt: string) =>
    runApiEffect(explore.recordRemix(userId, appId, receipt));
  const counts = [
    await remix("bob", fox.id, "receipt-1"),
    await remix("bob", fox.id, "receipt-1"),
    await remix("bob", fox.id, "receipt-1-again"),
    await remix("cara", fox.id, "receipt-2"),
  ].map(({ remixes }) => remixes);
  await remix("alice", quiz.id, "receipt-3");
  check("one person counts one time in the remix count of an app", isDeepStrictEqual(counts, [1, 1, 1, 2]), counts);
  const refusedRemix = await refusal(remix("bob", pixel.id, "receipt-4"));
  check("an app that does not allow copies refuses a remix", refusedRemix === "remix_disabled", refusedRemix);

  const feature = database.prepare("UPDATE studio_explore_apps SET featured = 1, spotlight_rank = ? WHERE id = ?");
  feature.run(1, pixel.id);
  feature.run(2, quiz.id);
  const pages: Partial<Record<StudioExploreSort, readonly [number, Names, Names, string | null]>> = {};
  for (const sort of ["trending", "remixes", "newest"] as const) {
    const first = await listed({ sort, limit: 2 }, "alice");
    const second = await listed({ sort, limit: 2, ...(first.nextCursor ? { cursor: first.nextCursor } : {}) }, "alice");
    pages[sort] = [first.total, first.ids, second.ids, second.nextCursor];
  }
  check(
    "each order gives every app one time over two pages",
    isDeepStrictEqual(pages, {
      trending: [3, ["pixel", "quiz"], ["fox"], null],
      remixes: [3, ["fox", "quiz"], ["pixel"], null],
      newest: [3, ["pixel", "quiz"], ["fox"], null],
    }),
    pages,
  );

  const searches: Record<string, Names> = {};
  for (const query of ["100%", "BOB", "łódź", "ŁÓDŹ", "Łódź", "missing"])
    searches[query] = (await listed({ query })).ids;
  check(
    "a search finds a title or a creator in any letter case, also with Polish letters, and reads % as text",
    isDeepStrictEqual(searches, {
      "100%": ["fox"],
      BOB: ["quiz"],
      łódź: ["quiz"],
      ŁÓDŹ: ["quiz"],
      Łódź: ["quiz"],
      missing: [],
    }),
    searches,
  );
  const games = await listed({ category: "games" });
  const mine = await runApiEffect(explore.get(fox.id, "alice"));
  const visitor = await runApiEffect(explore.get(fox.id));
  check(
    "a category shows only its apps, and only the owner sees an app as their own",
    isDeepStrictEqual(games.ids, ["fox"]) && games.total === 1 && mine?.owned === true && visitor?.owned === false,
    { games, mine, visitor },
  );
}

async function closedSitesLeaveExplore(): Promise<void> {
  const env = setup();
  const { database, clock, covers, explore, sites } = env;
  addSite(database, { id: "fox", userId: "alice", expiresAt: START + DAY });
  addSite(database, { id: "quiz", userId: "bob" });
  addSite(database, { id: "pixel", userId: "alice" });
  const fox = await publishApp(env, "alice", "fox", {}, { bytes: PNG, mimeType: "image/png" });
  const quiz = await publishApp(env, "bob", "quiz");
  const pixel = await publishApp(env, "alice", "pixel");
  const visible = async (id: string) => (await runApiEffect(explore.get(id))) !== null;

  const foreign = await refusal(runApiEffect(explore.unpublish("bob", fox.id)));
  await runApiEffect(explore.unpublish("alice", fox.id));
  check(
    "only the owner removes an app from Explore, and the cover file goes with it",
    foreign === "forbidden" && !(await visible(fox.id)) && covers.files.size === 0,
    foreign,
  );

  addSite(database, { id: "comet", userId: "alice" });
  const comet = await publishApp(env, "alice", "comet");
  const bySite = await runApiEffect(explore.get("comet", "alice"));
  const foreignBySite = await refusal(runApiEffect(explore.unpublish("bob", "comet")));
  const keptBySite = await visible(comet.id);
  await runApiEffect(explore.unpublish("alice", "comet"));
  check(
    "the owner finds and removes an app by its site, and another account cannot remove it",
    bySite?.id === comet.id &&
      bySite.owned === true &&
      foreignBySite === "forbidden" &&
      keptBySite &&
      !(await visible(comet.id)) &&
      (await refusal(runApiEffect(explore.unpublish("alice", "comet")))) === "app_not_found",
    { bySite, foreignBySite, keptBySite },
  );

  await runApiEffect(sites.delete({ kind: "account", userId: "bob" }, "quiz", "delete-site-quiz-1"));
  await runApiEffect(sites.setBlocked("pixel", true));
  check("a deleted site and a blocked site leave Explore", !(await visible(quiz.id)) && !(await visible(pixel.id)));

  addSite(database, { id: "maze", userId: "bob" });
  await publishApp(env, "bob", "maze", {}, { bytes: PNG, mimeType: "image/png" });
  const removeCover = () => runApiEffect(explore.removeCoverOfDeletedSite("maze"));
  await removeCover();
  const keptWhileListed = covers.files.size;
  await runApiEffect(sites.delete({ kind: "account", userId: "bob" }, "maze", "delete-site-maze-1"));
  const removeFile = covers.bucket.delete;
  covers.bucket.delete = () => Promise.reject(new Error("The storage does not answer."));
  const failed = await removeCover().then(
    () => false,
    () => true,
  );
  covers.bucket.delete = removeFile;
  const leftOver = covers.files.size;
  await removeCover();
  await removeCover();
  check(
    "the cover of a deleted site goes away, also when the first removal fails",
    keptWhileListed === 1 && failed && leftOver === 1 && covers.files.size === 0,
    { keptWhileListed, failed, leftOver, left: covers.files.size },
  );

  const again = await publishApp(env, "alice", "fox");
  const before = await visible(again.id);
  clock.now += DAY + 1;
  const lateRemix = await refusal(runApiEffect(explore.recordRemix("bob", again.id, "late")));
  check(
    "an app comes back when its owner adds it again, and a site that ended leaves Explore",
    before && !(await visible(again.id)) && lateRemix === "app_not_found",
    lateRemix,
  );
}

async function newOwnerOfServer(): Promise<void> {
  const env = setup();
  const { database, d1, explore } = env;
  addSite(database, { id: "fox", userId: "alice", serverId: "server-1", liveCreditCap: 25 });
  addSite(database, { id: "own", userId: "alice", liveCreditCap: 10 });
  const moved = await publishApp(env, "alice", "fox");
  const stays = await publishApp(env, "alice", "own");
  await d1.batch(
    siteTransferStatements(d1, { hostId: "server-1", fromUserId: "alice", toUserId: "bob", now: START + 1 }),
  );
  const sites = database
    .prepare("SELECT id, user_id, live_credit_cap, route_synced_at FROM hosted_sites ORDER BY id")
    .all()
    .map((row) => ({ ...row }));
  check(
    "the new owner of a server gets its sites with no permission to spend credits, and the public route is written again",
    isDeepStrictEqual(sites, [
      { id: "fox", user_id: "bob", live_credit_cap: 0, route_synced_at: null },
      { id: "own", user_id: "alice", live_credit_cap: 10, route_synced_at: START },
    ]),
    sites,
  );
  const hidden = (await runApiEffect(explore.get(moved.id))) === null;
  const kept = (await runApiEffect(explore.get(stays.id))) !== null;
  const oldOwner = await refusal(publishApp(env, "alice", "fox"));
  const republished = await publishApp(env, "bob", "fox");
  check(
    "the apps of the server leave Explore until the new owner adds them, with the name of the new owner",
    hidden && kept && oldOwner === "forbidden" && republished.id === moved.id && republished.creatorName === "Bob",
    { hidden, kept, oldOwner, republished },
  );
}

async function liveCreditsAndSlots(): Promise<void> {
  const { database, d1, clock, files, sites } = setup();
  const billing = new LiveAppCreditsService({
    database: d1,
    hosts: d1,
    billing: d1,
    apps: d1,
    sites,
    now: () => clock.now,
  });
  database.exec(`
    INSERT INTO credit_ledger(entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at)
    VALUES ('grant:welcome:alice', 'alice', NULL, 100, 'grant', NULL, 'welcome:alice', 100);
    INSERT INTO credit_grants(grant_id, user_id, server_id, credits_tenths, remaining_tenths, source, scope, starts_at, expires_at, status, created_at)
    VALUES ('welcome:alice', 'alice', NULL, 100, 100, 'welcome', 'welcome', 100, 253402300799999, 'active', 100)`);
  const html = "<!doctype html><title>Live</title>";
  const size = new TextEncoder().encode(html).byteLength;
  const scope = { kind: "unlinked", userId: "alice" } as const;
  const upload = await runApiEffect(
    sites.createUpload(
      scope,
      {
        title: "My App",
        description: "Live test",
        framework: "vanilla",
        spaFallback: false,
        siteId: null,
        files: [{ path: "index.html", size, mimeType: "text/html" }],
      },
      "upload-key-00000001",
    ),
  );
  await runApiEffect(
    sites.uploadFile(
      "alice",
      upload.uploadId,
      "index.html",
      new Request("https://upload.test/index.html", {
        method: "PUT",
        headers: { "Content-Type": "text/html", "Content-Length": String(size) },
        body: html,
      }),
    ),
  );
  const site = await runApiEffect(sites.activate("alice", upload.uploadId, "activate-key-00001"));
  const firstList = await runApiEffect(sites.list(scope));
  const firstRoute = files.route(site.hostname);
  check(
    "a new site has no end date and cannot spend credits",
    site.expiresAt === null &&
      site.liveCreditCap === 0 &&
      firstList.sites.length === 1 &&
      firstList.limit === 3 &&
      firstRoute?.expiresAt === null &&
      firstRoute.liveCreditCap === 0,
    { site, firstRoute },
  );

  const requestIds = Array.from(
    { length: 9 },
    (_, index) => `${String(index + 1).repeat(8)}-1111-4111-8111-111111111111`,
  );
  const charge = (index: number, credits: number) =>
    runApiEffect(
      billing.charge({ siteId: site.id, month: "2026-12", requestId: requestIds[index] ?? "", credits }),
    ).then(
      (result) => result,
      () => null,
    );
  const paidCredits = (prefix: string) =>
    creditsFromTenths(
      Number(
        database
          .prepare(
            "SELECT COALESCE(SUM(charged_tenths), 0) AS tenths FROM credit_holds WHERE job_id LIKE ? AND status = 'charged'",
          )
          .get(`${prefix}:%`)?.tenths,
      ),
    );
  check("live use is refused without a monthly limit", (await charge(0, 1)) === null && paidCredits("live-apps") === 0);

  const raised = await runApiEffect(sites.setLiveCreditCap(scope, site.id, 6));
  const first = await charge(1, 1);
  const repeated = await charge(1, 1);
  check(
    "a monthly limit reaches the public route, and one request is charged one time",
    raised.liveCreditCap === 6 &&
      files.route(site.hostname)?.liveCreditCap === 6 &&
      isDeepStrictEqual(first, {
        siteId: site.id,
        month: "2026-12",
        grantedCredits: 1,
        paidCredits: 1,
        liveCreditCap: 6,
      }) &&
      isDeepStrictEqual(repeated, first) &&
      paidCredits("live-apps") === 1,
    { first, repeated },
  );

  const together = await Promise.all([charge(2, 5), charge(3, 5)]);
  if (!together.some(Boolean)) await charge(4, 5);
  const above = await charge(5, 1);
  const held = database.prepare("SELECT COUNT(*) AS count FROM credit_holds WHERE status = 'held'").get()?.count;
  check(
    "two requests at the same time cannot pay more than the monthly limit",
    together.filter(Boolean).length <= 1 && above === null && paidCredits("live-apps") === 6 && held === 0,
    { together, above, held },
  );

  database.exec(`
    INSERT INTO credit_ledger(entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at)
    VALUES ('purchase:pack-1', 'alice', NULL, 100, 'purchase', 'alice', 'pack-1', 101)`);
  const slots = { slots: 2, requestId: requestIds[6] ?? "" };
  const bought = await runApiEffect(billing.buySiteSlots(scope, slots));
  const boughtAgain = await runApiEffect(billing.buySiteSlots(scope, slots));
  const slotLimit = (await runApiEffect(sites.list(scope))).limit;
  await runApiEffect(sites.setAccountSiteLimit("alice", 20));
  const customLimit = (await runApiEffect(sites.list(scope))).limit;
  check(
    "two more site slots cost 10 credits one time and stay on top of a custom limit",
    isDeepStrictEqual(bought, { addedSlots: 2, extraSlots: 2, creditsCharged: 10 }) &&
      isDeepStrictEqual(boughtAgain, bought) &&
      paidCredits("site-slots") === 10 &&
      slotLimit === 5 &&
      customLimit === 22,
    { bought, boughtAgain, slotLimit, customLimit },
  );

  const activity = await runApiEffect(creditActivity(d1, d1, "alice"));
  const spent = activity.entries
    .filter((entry) => entry.kind === "generation")
    .map(({ modelName, credits }: CreditActivityEntry) => ({ modelName, credits }));
  check(
    "the credit history shows one line for the live use of a site in a month and one line for the slots",
    spent.length === 2 &&
      spent.some((entry) => entry.modelName === "Live site usage" && entry.credits === -6) &&
      spent.some((entry) => entry.modelName === "Site slots" && entry.credits === -10),
    spent,
  );

  const releasedSlot = { slots: 1, requestId: requestIds[7] ?? "" };
  database
    .prepare(
      `INSERT INTO credit_holds(job_id, user_id, actor_user_id, model_id, credits_tenths, status, outcome, created_at, check_at, expires_at, settled_at)
       VALUES (?, 'alice', 'alice', 'hosted-site-slots', 50, 'released', 'canceled', 1, 1, 1, 1)`,
    )
    .run(`site-slots:alice:${releasedSlot.requestId}`);
  database.exec(`
    INSERT INTO credit_ledger(entry_id, user_id, server_id, amount_tenths, kind, actor_user_id, reference, created_at)
    VALUES ('purchase:pack-2', 'alice', NULL, 100, 'purchase', 'alice', 'pack-2', 102)`);
  const afterRelease = await runApiEffect(billing.buySiteSlots(scope, releasedSlot));
  const afterReleaseAgain = await runApiEffect(billing.buySiteSlots(scope, releasedSlot));
  check(
    "a slot purchase that was released with no charge is bought one time when the same request comes again",
    isDeepStrictEqual(afterRelease, { addedSlots: 1, extraSlots: 3, creditsCharged: 5 }) &&
      isDeepStrictEqual(afterReleaseAgain, afterRelease) &&
      paidCredits("site-slots") === 15,
    { afterRelease, afterReleaseAgain, paid: paidCredits("site-slots") },
  );

  await runApiEffect(sites.setAccountSiteLimit("alice", 297));
  const fullLimit = (await runApiEffect(sites.list(scope))).limit;
  const aboveMaximum = await refusal(
    runApiEffect(billing.buySiteSlots(scope, { slots: 1, requestId: requestIds[8] ?? "" })),
  );
  const repeatedAtMaximum = await runApiEffect(billing.buySiteSlots(scope, releasedSlot));
  const extraSlots = database.prepare("SELECT extra_slots FROM account_site_limits WHERE user_id = 'alice'").get();
  check(
    "a slot above the largest website limit is refused with no charge, and an earlier purchase still answers",
    fullLimit === 300 &&
      aboveMaximum === "site_limit_max" &&
      paidCredits("site-slots") === 15 &&
      extraSlots?.extra_slots === 3 &&
      isDeepStrictEqual(repeatedAtMaximum, afterRelease),
    { fullLimit, aboveMaximum, repeatedAtMaximum, extraSlots },
  );

  const oldEnd = clock.now + 5 * DAY;
  const routeFile = files.files.get(hostedSiteRouteKey(site.hostname));
  if (routeFile)
    routeFile.bytes = new TextEncoder().encode(JSON.stringify({ ...files.route(site.hostname), expiresAt: oldEnd }));
  database.prepare("UPDATE hosted_sites SET expires_at = ? WHERE id = ?").run(oldEnd, site.id);
  addSite(database, { id: "ended", userId: "alice", expiresAt: clock.now - DAY });
  await runApiEffect(sites.cleanup());
  const ends = Object.fromEntries(
    database
      .prepare("SELECT id, status, expires_at FROM hosted_sites")
      .all()
      .map((row) => [String(row.id), [row.status, row.expires_at]]),
  );
  const openRoute = files.route(site.hostname);
  const plan = database
    .prepare(`EXPLAIN QUERY PLAN ${CLEAR_SITE_END_DATES_SQL}`)
    .all(clock.now)
    .map((row) => String(row.detail))
    .join("\n");
  check(
    "the cleanup removes the old end date of an open site through an index, and a site that ended stays closed",
    isDeepStrictEqual(ends, { [site.id]: ["active", null], ended: ["expired", clock.now - DAY] }) &&
      openRoute?.status === "active" &&
      openRoute.expiresAt === null &&
      openRoute.liveCreditCap === 6 &&
      plan.includes("hosted_sites_expiry"),
    { ends, openRoute, plan },
  );
}

let failure: unknown;
try {
  await coversAndOwnership();
  await listsAndRemixes();
  await closedSitesLeaveExplore();
  await newOwnerOfServer();
  await liveCreditsAndSlots();
} catch (error) {
  failure = error;
}
if (!(await reportChecks(OUT, checks, { completed: failure === undefined, failure }))) process.exit(1);
