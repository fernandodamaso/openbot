import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { HostKeyHandover } from "@openbot/contracts/host-key-handover";
import type { Unstable_DevWorker } from "wrangler";
import type { AuthUser } from "../src/server/types";
import { type HostKey, hostKey, sign } from "./host-keys.ts";
import type { ProbeRequest, ProbeResult } from "./host-list-copy-worker";
import { probeCaller, startProbeWorker } from "./probe-stack.ts";
import { localRateLimiters } from "./scale-step-stack.ts";
import { quote, ticketKeys, tokenHash } from "./test-keys.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "auth-api");
const PROBE_WORKER = join(APP, "scripts", "host-list-copy-worker.ts");
const OUT = join(ROOT, ".openbot-build", "host-list-copy-e2e");
const FAR_FUTURE = 4_102_444_800_000;
const REVOKE_LIMIT_MS = 130_000;
const COPY_KEPT_MS = 100_000;
const REVOKE_POLL_MS = 2_000;
const HOST_A = "host-copy-a";
const HOST_B = "host-copy-b";
const LIST_TABLES = /\b(remote_hosts|remote_memberships|remote_owner_transfers|remote_host_key_handovers)\b/u;
const USERS = ["alice", "bob", "carol", "dave"] as const;
type UserId = (typeof USERS)[number];

const steps: { mode: string; name: string; passed: boolean; detail?: unknown }[] = [];
let currentMode = "";
function check(name: string, passed: boolean, detail?: unknown) {
  steps.push({ mode: currentMode, name, passed, ...(detail === undefined ? {} : { detail }) });
  console.log(
    `${passed ? "ok" : "FAIL"} [${currentMode}] ${name}${passed ? "" : ` ${JSON.stringify(detail ?? null)}`}`,
  );
}

const sessionToken = (userId: string) => `copy-session-token-${userId}-0123456789`;

function authUser(id: UserId): AuthUser {
  return { id, email: `${id}@example.test`, name: id, avatarUrl: null, analyticsEnabled: null, chatColor: null };
}

function membershipSql(userId: UserId, role: string): string {
  return `INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (${quote(`${HOST_A}:${userId}`)}, ${quote(HOST_A)}, ${quote(userId)}, ${quote(role)}, 'active', 1, 1);`;
}

function seedSql(): string {
  return [
    ...USERS.flatMap((userId) => [
      `INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (${quote(userId)}, ${quote(`email:${userId}@example.test`)}, ${quote(`${userId}@example.test`)}, ${quote(userId)}, 1, 1);`,
      `INSERT INTO auth_sessions(id, user_id, token_hash, expires_at, created_at, last_used_at, revoked_at) VALUES (${quote(`auth-${userId}`)}, ${quote(userId)}, ${quote(tokenHash(sessionToken(userId)))}, ${FAR_FUTURE}, 1, ${Date.now()}, NULL);`,
    ]),
    `INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, device_public_key, auth_epoch, created_at, updated_at) VALUES (${quote(HOST_A)}, 'alice', ${quote(HOST_A)}, ${quote(tokenHash("host-copy-machine-token"))}, 'host-copy-device-key', 1, 1, 1);`,
    membershipSql("alice", "owner"),
    membershipSql("bob", "member"),
    membershipSql("carol", "member"),
    membershipSql("dave", "member"),
    `INSERT INTO hosted_sites(id, user_id, hostname, title, description, framework, status, created_at, updated_at) VALUES ('remix-site', 'alice', 'remix-site.openbot.site', 'Remix', '', 'vanilla', 'active', 1, 1);`,
    `INSERT INTO studio_explore_apps(id, owner_user_id, site_id, title, description, created_at, updated_at) VALUES ('remix-app', 'alice', 'remix-site', 'Remix', '', 1, 1);`,
    ...(process.env.HOST_D1_CAPTURE === "on" ? ["UPDATE host_d1_capture SET enabled = 1 WHERE id = 1;"] : []),
  ].join("\n");
}

async function handover(probe: Probe, previous: HostKey, next: HostKey): Promise<HostKeyHandover> {
  const fields = { hostId: HOST_B, issuedAt: Date.now(), previousPublicKey: previous.pem, publicKey: next.pem };
  const text = await probe.mutate({ op: "handover-statement", handover: fields });
  if (typeof text !== "string") throw new Error("The probe did not give the handover statement.");
  const statement = new TextEncoder().encode(text);
  return {
    ...fields,
    previousSignature: await sign(previous.privateKey, statement),
    signature: await sign(next.privateKey, statement),
  };
}

const vars = await ticketKeys("ticket-copy-1");
const ratelimits = await localRateLimiters(9_400);

function startProbe(mode: "on" | "off"): Promise<Unstable_DevWorker> {
  return startProbeWorker({
    work: join(OUT, mode),
    name: `host-list-copy-e2e-${mode}`,
    main: PROBE_WORKER,
    seeds: { "openbot-auth": seedSql() },
    config: {
      rules: [
        { type: "Text", globs: ["**/*.md?raw"], fallthrough: true },
        { type: "Data", globs: ["**/*.webp"], fallthrough: true },
      ],
      durable_objects: {
        bindings: [
          { name: "ACCOUNT_LIVE", class_name: "CountedAccountLive" },
          { name: "ACCOUNT_LIVE_COUNTED", class_name: "CountedAccountLive" },
        ],
      },
      migrations: [{ tag: "host-list-copy-v1", new_sqlite_classes: ["CountedAccountLive"] }],
      r2_buckets: ["AVATARS", "SKILLS", "SITES"].map((binding) => ({
        binding,
        bucket_name: `host-list-copy-e2e-${binding.toLowerCase()}`,
      })),
      ratelimits,
      vars: {
        HOST_LIST_COPY_MODE: mode,
        ...vars,
        SITE_REPORT_HASH_SECRET: "host-list-copy-e2e-secret-not-for-production",
      },
    },
  });
}

interface ListedHost {
  hostId: string;
  role: string;
  devicePublicKey: string | null;
  keyHandovers: unknown[];
  authEpoch: number;
}

interface IncomingTransfer {
  transferId: string;
  hostId: string;
}

interface HostListBody {
  hosts: ListedHost[];
  pendingIncomingTransfers: IncomingTransfer[];
}

interface Listed {
  status: number;
  retryAfter: string | null;
  text: string;
  body: HostListBody;
}

interface Queries {
  list: number;
  other: number;
  object: number;
  sql: string[];
}

class Probe {
  readonly worker: Unstable_DevWorker;
  readonly call: (request: ProbeRequest) => Promise<ProbeResult>;

  constructor(worker: Unstable_DevWorker) {
    this.worker = worker;
    this.call = probeCaller(worker, "/__probe");
  }

  async mutate(request: ProbeRequest): Promise<unknown> {
    const result = await this.call(request);
    if (!result.ok) throw new Error(`${request.op} failed: ${result.error ?? "no error"}`);
    return result.value;
  }

  async list(userId: UserId): Promise<Listed> {
    const response = await this.worker.fetch("http://probe.test/v2/remote/hosts/", {
      headers: { Authorization: `Bearer ${sessionToken(userId)}` },
    });
    const text = await response.text();
    if (!response.headers.get("content-type")?.includes("json"))
      throw new Error(`List failed with ${response.status}: ${text.slice(0, 2_000)}`);
    return { status: response.status, retryAfter: response.headers.get("retry-after"), text, body: JSON.parse(text) };
  }

  async browserList(userId: UserId): Promise<Listed> {
    const response = await this.worker.fetch("http://probe.test/api/browser/v2/remote/hosts", {
      headers: { Cookie: `__Host-openbot-web=${sessionToken(userId)}` },
    });
    const text = await response.text();
    if (!response.headers.get("content-type")?.includes("json"))
      throw new Error(`Browser list failed with ${response.status}: ${text.slice(0, 2_000)}`);
    return { status: response.status, retryAfter: response.headers.get("retry-after"), text, body: JSON.parse(text) };
  }

  async browserRemix(userId: UserId, appId: string, body: object): Promise<{ status: number; body: unknown }> {
    const response = await this.worker.fetch(
      `http://probe.test/api/browser/v1/studio/explore/apps/${encodeURIComponent(appId)}/remix`,
      {
        method: "POST",
        headers: {
          Cookie: `__Host-openbot-web=${sessionToken(userId)}`,
          Origin: "http://probe.test",
          "X-OpenBot-Browser": "1",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    return { status: response.status, body: await response.json() };
  }

  async queries(userId: UserId): Promise<Queries> {
    const result = await this.call({ op: "queries", userId });
    const main = result.main ?? [];
    const object = result.object ?? [];
    const list = main.filter((sql) => LIST_TABLES.test(sql)).length;
    const sql = [...main, ...object].map((entry) => entry.slice(0, 160));
    return { list, other: main.length - list, object: object.length, sql };
  }
}

function host(listed: Listed, hostId: string): ListedHost | undefined {
  return listed.body.hosts.find((entry) => entry.hostId === hostId);
}

function machineToken(value: unknown): string {
  if (typeof value === "object" && value !== null && "machineToken" in value && typeof value.machineToken === "string")
    return value.machineToken;
  throw new Error("The host did not get a machine token.");
}

interface QueryCounts {
  list: number;
  other: number;
  object: number;
}

interface CopyReport {
  off?: { first: Queries; second: Queries };
  on?: { first: Queries; repeated: QueryCounts[]; authQueriesPerList: number | undefined };
  silentRevokeGoneAfterMs?: number | null;
}

const report: CopyReport = {};

async function offMode(): Promise<string> {
  currentMode = "off";
  const probe = new Probe(await startProbe("off"));
  try {
    const first = await probe.list("alice");
    const firstQueries = await probe.queries("alice");
    const second = await probe.list("alice");
    const secondQueries = await probe.queries("alice");
    check("the list answers", first.status === 200 && second.status === 200, { first: first.status });
    check("each list reads the host tables in D1", firstQueries.list > 0 && secondQueries.list > 0, {
      first: firstQueries,
      second: secondQueries,
    });
    check("the account object reads nothing", firstQueries.object === 0 && secondQueries.object === 0);
    report.off = { first: firstQueries, second: secondQueries };
    return first.text;
  } finally {
    await probe.worker.stop();
  }
}

async function onMode(offBody: string): Promise<void> {
  currentMode = "on";
  const probe = new Probe(await startProbe("on"));
  try {
    const order = await probe.mutate({ op: "ordered-reads", user: authUser("alice"), hostId: HOST_A });
    check(
      "a late host list cannot replace the list for a newer bookmark or cause an extra read",
      isDeepStrictEqual(order, { reads: 2, joined: true, original: true, recent: true, cached: true, repeated: true }),
      order,
    );
    const walletBookmarks = await probe.mutate({ op: "server-wallet-bookmarks", user: authUser("alice") });
    check(
      "server wallet copy checks both main and host bookmarks and keeps primary reads for legacy main-only bookmarks on separate HOST_DB",
      isDeepStrictEqual(walletBookmarks, {
        emptyCovered: true,
        emptyNewerMain: true,
        emptyNewerHost: true,
        walletReads: 2,
        mainFirstEmpty: true,
        mainCachedEmpty: true,
        mainNewerRefreshed: true,
        legacyHostSession: "first-primary",
        legacyShowsWrites: true,
      }),
      walletBookmarks,
    );
    const first = await probe.list("alice");
    const firstQueries = await probe.queries("alice");
    check("the list answers", first.status === 200, { status: first.status });
    check("the response is the same as with the mode off", first.text === offBody, { on: first.text, off: offBody });
    check("the first list reads D1 once, in the account object", firstQueries.object > 0 && firstQueries.list === 0, {
      firstQueries,
    });
    const repeated: Queries[] = [];
    for (let index = 0; index < 5; index += 1) {
      const again = await probe.list("alice");
      repeated.push(await probe.queries("alice"));
      if (again.text !== first.text) check("a repeated list gives the same body", false, { index });
    }
    check(
      "repeated lists make 0 host-list D1 queries",
      repeated.every((entry) => entry.list === 0 && entry.object === 0),
      repeated,
    );
    const browserListed = await probe.browserList("alice");
    const browserQueries = await probe.queries("alice");
    check(
      "browser GET /api/browser/v2/remote/hosts reuses AccountLive HostListCopy with 0 host-list D1 queries",
      browserListed.status === 200 &&
        browserListed.text === first.text &&
        browserQueries.list === 0 &&
        browserQueries.object === 0,
      { status: browserListed.status, browserQueries },
    );
    const remixes = [
      await probe.browserRemix("bob", "remix-app", { receiptId: "remix-receipt-1" }),
      await probe.browserRemix("bob", "remix-app", { receiptId: "remix-receipt-1" }),
      await probe.browserRemix("bob", "remix-app", { receiptId: "remix-receipt-2" }),
      await probe.browserRemix("carol", "remix-app", { receiptId: "remix-receipt-3" }),
    ];
    check(
      "a remix from the web client counts one time for each person",
      isDeepStrictEqual(
        remixes,
        [1, 1, 1, 2].map((count) => ({ status: 200, body: { ok: true, remixes: count } })),
      ),
      remixes,
    );
    const refusedRemixes = [
      await probe.browserRemix("bob", "remix-app", {}),
      await probe.browserRemix("bob", "missing-app", { receiptId: "remix-receipt-4" }),
    ];
    check(
      "a remix from the web client without a receipt or an app is refused",
      isDeepStrictEqual(
        refusedRemixes.map(({ status }) => status),
        [400, 404],
      ),
      refusedRemixes,
    );
    report.on = {
      first: firstQueries,
      repeated: repeated.map(({ list, other, object }) => ({ list, other, object })),
      authQueriesPerList: repeated[0]?.other,
    };

    const firstKey = await hostKey();
    const registered = await probe.mutate({
      op: "register",
      user: authUser("alice"),
      hostId: HOST_B,
      name: HOST_B,
      ownerMembershipId: `${HOST_B}:alice`,
      devicePublicKey: firstKey.pem,
    });
    const added = await probe.list("alice");
    check("an added host shows in the next list", host(added, HOST_B)?.role === "owner", added.body.hosts);

    const nextKey = await hostKey();
    await probe.list("alice");
    await probe.mutate({
      op: "hand-over-key",
      user: authUser("alice"),
      hostId: HOST_B,
      machineToken: machineToken(registered),
      handover: await handover(probe, firstKey, nextKey),
    });
    const handed = await probe.list("alice");
    check(
      "a key handover shows in the next list",
      host(handed, HOST_B)?.keyHandovers.length === 1 && host(handed, HOST_B)?.devicePublicKey === nextKey.pem,
      host(handed, HOST_B),
    );

    await probe.list("bob");
    await probe.mutate({
      op: "create-owner-transfer",
      user: authUser("alice"),
      hostId: HOST_A,
      email: "bob@example.test",
    });
    const offered = await probe.list("bob");
    const transfer = offered.body.pendingIncomingTransfers.find((entry) => entry.hostId === HOST_A);
    check("a new owner transfer shows in the next list of the recipient", transfer !== undefined, offered.body);
    await probe.mutate({ op: "cancel-owner-transfer", user: authUser("alice"), hostId: HOST_A });
    const cancelled = await probe.list("bob");
    check(
      "a cancelled owner transfer leaves the next list of the recipient",
      cancelled.body.pendingIncomingTransfers.length === 0,
      cancelled.body.pendingIncomingTransfers,
    );
    await probe.mutate({
      op: "create-owner-transfer",
      user: authUser("alice"),
      hostId: HOST_A,
      email: "bob@example.test",
    });
    const offeredAgain = await probe.list("bob");
    const accepted = offeredAgain.body.pendingIncomingTransfers.find((entry) => entry.hostId === HOST_A);
    await probe.list("alice");
    const otherMemberBefore = await probe.list("carol");
    await probe.mutate({ op: "accept-owner-transfer", user: authUser("bob"), transferId: accepted?.transferId ?? "" });
    const newOwner = await probe.list("bob");
    const formerOwner = await probe.list("alice");
    check(
      "an accepted owner transfer shows in the next list of both users",
      host(newOwner, HOST_A)?.role === "owner" &&
        newOwner.body.pendingIncomingTransfers.length === 0 &&
        host(formerOwner, HOST_A)?.role !== "owner",
      { newOwner: host(newOwner, HOST_A), formerOwner: host(formerOwner, HOST_A) },
    );
    const otherMemberAfter = await probe.list("carol");
    check(
      "an accepted owner transfer shows the new auth epoch in the next list of another member",
      (host(otherMemberAfter, HOST_A)?.authEpoch ?? 0) > (host(otherMemberBefore, HOST_A)?.authEpoch ?? 0),
      { before: host(otherMemberBefore, HOST_A)?.authEpoch, after: host(otherMemberAfter, HOST_A)?.authEpoch },
    );

    const carolBefore = await probe.list("carol");
    await probe.mutate({
      op: "revoke-member",
      actorUserId: "bob",
      hostId: HOST_A,
      membershipId: `${HOST_A}:carol`,
    });
    const carolAfter = await probe.list("carol");
    check(
      "a removed member loses the host in the next list",
      host(carolBefore, HOST_A) !== undefined && host(carolAfter, HOST_A) === undefined,
      carolAfter.body.hosts,
    );

    const daveBefore = await probe.list("dave");
    const revokedAt = Date.now();
    await probe.mutate({ op: "revoke-member-silently", membershipId: `${HOST_A}:dave` });
    const daveKept = await probe.list("dave");
    let goneAfter: number | null = null;
    for (let offsetMs = 0; Date.now() - revokedAt + offsetMs <= REVOKE_LIMIT_MS; offsetMs += REVOKE_POLL_MS) {
      await probe.mutate({ op: "set-clock-offset", userId: "dave", offsetMs });
      if (host(await probe.list("dave"), HOST_A) === undefined) {
        goneAfter = Date.now() - revokedAt + offsetMs;
        break;
      }
    }
    check(
      "with no notice, the copy keeps the host until it is too old",
      host(daveBefore, HOST_A) !== undefined && host(daveKept, HOST_A) !== undefined,
    );
    check(
      `with no notice, the copy keeps the host for more than ${COPY_KEPT_MS / 1000} s`,
      goneAfter === null || goneAfter > COPY_KEPT_MS,
      { goneAfter },
    );
    check(
      `with no notice, a removed member loses the host in ${REVOKE_LIMIT_MS / 1000} s or less`,
      goneAfter !== null && goneAfter <= REVOKE_LIMIT_MS,
      { goneAfter },
    );
    report.silentRevokeGoneAfterMs = goneAfter;

    await probe.mutate({ op: "overload-object", userId: "alice", on: true });
    const objectReply = await probe.mutate({ op: "object-host-list", user: authUser("alice") });
    const overloaded = await probe.list("alice");
    await probe.mutate({ op: "overload-object", userId: "alice", on: false });
    const recovered = await probe.list("alice");
    check(
      "an overloaded D1 in the account object gives a reply marked overloaded",
      typeof objectReply === "object" &&
        objectReply !== null &&
        "overloaded" in objectReply &&
        objectReply.overloaded === true,
      objectReply,
    );
    check(
      "an overloaded D1 in the account object gives 500 with Retry-After",
      overloaded.status === 500 && overloaded.retryAfter !== null,
      { status: overloaded.status, retryAfter: overloaded.retryAfter },
    );
    check("the list answers again after the overload", recovered.status === 200, { status: recovered.status });
  } finally {
    await probe.worker.stop();
  }
}

try {
  await onMode(await offMode());
} catch (error) {
  check("run completed", false, error instanceof Error ? error.message : String(error));
}

await mkdir(OUT, { recursive: true });
const passed = steps.length > 0 && steps.every((step) => step.passed);
await writeFile(join(OUT, "report.json"), `${JSON.stringify({ passed, report, steps }, null, 2)}\n`);
console.log(`${passed ? "PASS" : "FAIL"} host list copy (${steps.length} checks), report ${join(OUT, "report.json")}`);
process.exitCode = passed ? 0 : 1;
