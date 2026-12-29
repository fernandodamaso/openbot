import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { HostTruthMembershipAnswer } from "../src/server/host-truth-object";
import { createChecks, reportChecks } from "./e2e-checks.ts";
import type { D1Call } from "./host-state-object-worker";
import type { ProbeObjectState, ProbeOptions, ProbeRequest } from "./membership-truth-worker";
import { probeCaller, startProbeWorker } from "./probe-stack.ts";
import { quote, ticketKeys } from "./test-keys.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const APP = join(ROOT, "apps", "auth-api");
const OUT = join(ROOT, ".openbot-build", "membership-truth");
const ENTRY = join(APP, "scripts", "membership-truth-worker.ts");
const FAR_FUTURE = 4_102_444_800_000;
const ANSWER_MAX_AGE_MS = 60_000;
const ROLE_CHECK_SQL = /FROM remote_memberships WHERE host_id = \? AND user_id = \? AND status = 'active' LIMIT 1/;

interface ProbeResult {
  ok: boolean;
  code?: string;
  status?: number;
  retryAfter?: string | null;
  token?: string;
  object?: ProbeObjectState;
  counts?: Record<string, number>;
  copied?: HostTruthMembershipAnswer;
  d1: D1Call[];
  background: D1Call[];
  members?: { membershipId: string; role: string; status: string; createdAt: number }[];
  rowsWritten?: number;
  listed?: number | null;
}

const { checks, check } = createChecks();

const USERS = ["owner", "a", "b", "c", "d", "e"] as const;
const MEMBERS = ["owner", "a", "b", "c", "d"] as const;
const HOSTS = ["h-off", "h-compare", "h-read", "h-change", "h-invite", "h-down", "h-delete"] as const;
const LIST_HOSTS = [
  "h-list",
  "h-list-diff",
  "h-list-new",
  "h-list-old-copy",
  "h-list-old-code",
  "h-list-down",
] as const;
const LIST_ROLES = { owner: "owner", a: "member", b: "admin", c: "admin", d: "member" } as const;
const LIST_DATES = { owner: 60, a: 50, b: 40, c: 30, d: 20 } as const;
const LIST_ORDER = ["owner", "c", "b", "d", "a"] as const;
const DATE_COLUMN_ROWS = 1;
const MEMBER_LIST_SQL = /FROM remote_memberships m\s+WHERE m\.host_id = \?/;
const PRIMARY_LIST_SQL = /created_at, updated_at FROM remote_memberships WHERE host_id = \?/;
const membershipId = (hostId: string, userId: string) => `${hostId}:${userId}`;

function seedSql(): string {
  const rows = USERS.map(
    (userId) =>
      `INSERT INTO users(id, identity_key, email, name, created_at, updated_at) VALUES (${quote(userId)}, ${quote(`email:${userId}@example.test`)}, ${quote(`${userId}@example.test`)}, ${quote(userId)}, 1, 1);`,
  );
  for (const hostId of [...HOSTS, ...LIST_HOSTS]) {
    const listed = LIST_HOSTS.some((name) => name === hostId);
    rows.push(
      `INSERT INTO remote_hosts(host_id, owner_user_id, name, machine_token_hash, device_public_key, auth_epoch, created_at, updated_at) VALUES (${quote(hostId)}, 'owner', ${quote(hostId)}, ${quote(`hash-${hostId}`)}, ${quote(`key-${hostId}`)}, 1, 1, 1);`,
    );
    for (const userId of MEMBERS) {
      const role = listed ? LIST_ROLES[userId] : userId === "owner" ? "owner" : "member";
      const createdAt = listed ? LIST_DATES[userId] : 1;
      rows.push(
        `INSERT INTO remote_memberships(membership_id, host_id, user_id, role, status, created_at, updated_at) VALUES (${quote(membershipId(hostId, userId))}, ${quote(hostId)}, ${quote(userId)}, ${quote(role)}, 'active', ${createdAt}, 1);`,
      );
    }
  }
  rows.push(
    `INSERT INTO licenses(stripe_subscription_id, user_id, stripe_customer_id, users, currency, status, current_period_end, cancel_at_period_end, updated_at) VALUES ('sub-license', 'owner', 'cus-owner', 50, 'eur', 'active', ${FAR_FUTURE}, 0, 1);`,
  );
  return rows.join("\n");
}

const roleChecks = (result: ProbeResult) => result.d1.filter((call) => ROLE_CHECK_SQL.test(call.sql)).length;

const summary = (result: ProbeResult) => ({
  ok: result.ok,
  code: result.code,
  status: result.status,
  retryAfter: result.retryAfter,
  roleChecksD1: roleChecks(result),
  copied: result.copied,
  d1: result.d1.map((call) => `${call.session}: ${call.sql.slice(0, 140)}`),
});

const denied = (result: ProbeResult) => !result.ok && result.status === 403;
const unavailable = (result: ProbeResult) => !result.ok && result.status === 503 && result.retryAfter === "5";

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const worker = await startProbeWorker({
  work: join(OUT, "probe"),
  name: "membership-truth",
  main: ENTRY,
  seeds: { "openbot-auth": seedSql() },
  config: {
    durable_objects: {
      bindings: [
        { name: "HOST_STATE", class_name: "MembershipHostState" },
        { name: "DOWN_HOST_STATE", class_name: "DownMembershipHostState" },
        { name: "OLD_HOST_STATE", class_name: "OldMembershipHostState" },
      ],
    },
    migrations: [
      {
        tag: "membership-truth-v1",
        new_sqlite_classes: ["MembershipHostState", "DownMembershipHostState", "OldMembershipHostState"],
      },
    ],
    vars: await ticketKeys(),
  },
});
const probe = probeCaller<{ options: ProbeOptions; request: ProbeRequest }, ProbeResult>(worker);
const call = (options: ProbeOptions, request: ProbeRequest) => probe({ options, request });
const OFF: ProbeOptions = { mode: "off", object: "object" };
const COMPARE: ProbeOptions = { mode: "compare", object: "object" };
const READ: ProbeOptions = { mode: "read", object: "object" };
const DOWN: ProbeOptions = { mode: "read", object: "down" };
const ROWS_COMPARE: ProbeOptions = { ...READ, cuts: "member-rows-compare" };
const ROWS: ProbeOptions = { ...READ, cuts: "member-rows" };

const listMembers = (options: ProbeOptions, userId: string, hostId: string) =>
  call(options, { op: "list-members", userId, hostId });
const listInvites = (options: ProbeOptions, userId: string, hostId: string) =>
  call(options, { op: "list-invites", userId, hostId });
const assertOwner = (options: ProbeOptions, userId: string, hostId: string) =>
  call(options, { op: "assert-owner", userId, hostId });
const change = (
  options: ProbeOptions,
  hostId: string,
  userId: string,
  edit: { role?: "admin" | "member"; revoke?: boolean },
) =>
  call(options, {
    op: "change",
    actor: "owner",
    hostId,
    membershipId: membershipId(hostId, userId),
    ...edit,
    copiedFor: { hostId, userId },
  });
const copiedRole = (result: ProbeResult) =>
  result.copied?.state === "valid" ? (result.copied.membership?.role ?? "none") : (result.copied?.state ?? "unknown");

const listReads = (result: ProbeResult) => result.d1.filter((call) => MEMBER_LIST_SQL.test(call.sql)).length;
const primaryChecks = (result: ProbeResult) =>
  result.background.filter((call) => PRIMARY_LIST_SQL.test(call.sql)).length;
const sameMembers = (left: ProbeResult, right: ProbeResult) =>
  left.ok && right.ok && JSON.stringify(left.members) === JSON.stringify(right.members);
const listSummary = (result: ProbeResult) => ({ ...summary(result), members: result.members });

async function rowCounts(): Promise<Record<string, number>> {
  const counts = (await call(OFF, { op: "flush-counts" })).counts ?? {};
  return Object.fromEntries(
    Object.entries(counts).flatMap(([kind, count]) =>
      kind.startsWith("membership.rows.") ? [[kind.slice("membership.rows.".length), count]] : [],
    ),
  );
}

async function objectState(hostId: string): Promise<ProbeObjectState> {
  const result = await call(OFF, { op: "object", hostId });
  if (!result.object) throw new Error(`No object state for ${hostId}.`);
  return result.object;
}

try {
  const offBefore = await objectState("h-off");
  const offOwner = await assertOwner(OFF, "owner", "h-off");
  const offMembers = await listMembers(OFF, "a", "h-off");
  const offStranger = await listMembers(OFF, "e", "h-off");
  const offAfter = await objectState("h-off");
  check(
    "off: each role check reads D1 one time as before and does not ask the object",
    offOwner.ok &&
      offMembers.ok &&
      denied(offStranger) &&
      roleChecks(offOwner) === 1 &&
      offOwner.d1.length === 1 &&
      roleChecks(offMembers) === 1 &&
      offAfter.membershipReads === offBefore.membershipReads,
    {
      owner: summary(offOwner),
      members: summary(offMembers),
      stranger: summary(offStranger),
      objectReads: offAfter.membershipReads - offBefore.membershipReads,
    },
  );

  const offRemoved = await change(OFF, "h-off", "b", { revoke: true });
  const offRemovedRead = await listMembers(OFF, "b", "h-off");
  check("off: a removed member loses access at once", offRemoved.ok && denied(offRemovedRead), {
    remove: summary(offRemoved),
    read: summary(offRemovedRead),
  });

  const compareUnsynced = await assertOwner(COMPARE, "owner", "h-compare");
  const compareSync = await change(COMPARE, "h-compare", "d", { role: "admin" });
  const compareBefore = await objectState("h-compare");
  const compareSame = await listMembers(COMPARE, "a", "h-compare");
  const compareOwner = await assertOwner(COMPARE, "owner", "h-compare");
  await call(OFF, { op: "set-role-d1", membershipId: membershipId("h-compare", "a"), role: "admin" });
  const compareDiff = await listInvites(COMPARE, "a", "h-compare");
  const revokedAt = Date.now();
  await call(OFF, { op: "revoke-d1", membershipId: membershipId("h-compare", "b"), revokedAt });
  const compareExtraNew = await listMembers(COMPARE, "b", "h-compare");
  await call(OFF, { op: "revoke-d1", membershipId: membershipId("h-compare", "c"), revokedAt: revokedAt - 120_000 });
  const compareExtra = await listMembers(COMPARE, "c", "h-compare");
  await call(OFF, { op: "add-d1", hostId: "h-compare", userId: "e", updatedAt: Date.now() });
  const compareMissingNew = await listMembers(COMPARE, "e", "h-compare");
  await call(OFF, { op: "add-d1", hostId: "h-compare", userId: "e", updatedAt: Date.now() - 120_000 });
  const compareMissing = await listMembers(COMPARE, "e", "h-compare");
  const compareAfter = await objectState("h-compare");
  const counts = (await call(OFF, { op: "flush-counts" })).counts ?? {};
  check(
    "compare: the answer and the D1 role checks stay as in off, the object is asked, the counter sink gets the differences, a recent removal counts as extra.new, and a recent add counts as missing.new",
    compareUnsynced.ok &&
      compareSync.ok &&
      compareSame.ok &&
      compareOwner.ok &&
      compareDiff.ok &&
      roleChecks(compareSame) === 1 &&
      roleChecks(compareOwner) === 1 &&
      compareOwner.d1.length === 1 &&
      roleChecks(compareDiff) === 1 &&
      denied(compareExtraNew) &&
      denied(compareExtra) &&
      compareMissingNew.ok &&
      compareMissing.ok &&
      compareAfter.membershipReads - compareBefore.membershipReads === 7 &&
      compareAfter.rowsWritten === compareBefore.rowsWritten &&
      (counts["membership.compare.unsynced"] ?? 0) >= 1 &&
      (counts["membership.compare.same"] ?? 0) >= 2 &&
      (counts["membership.compare.diff.role"] ?? 0) >= 1 &&
      (counts["membership.compare.extra.new"] ?? 0) >= 1 &&
      (counts["membership.compare.extra"] ?? 0) >= 1 &&
      (counts["membership.compare.missing.new"] ?? 0) >= 1 &&
      (counts["membership.compare.missing"] ?? 0) >= 1,
    {
      sameMembers: summary(compareSame),
      sameOwner: summary(compareOwner),
      differentRole: summary(compareDiff),
      removedNow: summary(compareExtraNew),
      removedBefore: summary(compareExtra),
      addedNow: summary(compareMissingNew),
      addedBefore: summary(compareMissing),
      objectReads: compareAfter.membershipReads - compareBefore.membershipReads,
      objectRowsWritten: compareAfter.rowsWritten - compareBefore.rowsWritten,
      counts,
    },
  );

  const readFirst = await assertOwner(READ, "owner", "h-read");
  const readBefore = await objectState("h-read");
  const readOwner = await assertOwner(READ, "owner", "h-read");
  const readMembers = await listMembers(READ, "a", "h-read");
  const readNotOwner = await assertOwner(READ, "a", "h-read");
  const readStranger = await listMembers(READ, "e", "h-read");
  const readAfter = await objectState("h-read");
  check(
    "read: a role check reads no D1 row, the object answers, and a read writes no object row",
    readFirst.ok &&
      readOwner.ok &&
      readMembers.ok &&
      denied(readNotOwner) &&
      denied(readStranger) &&
      readOwner.d1.length === 0 &&
      roleChecks(readMembers) === 0 &&
      roleChecks(readNotOwner) === 0 &&
      roleChecks(readStranger) === 0 &&
      readAfter.membershipReads - readBefore.membershipReads === 4 &&
      readAfter.rowsWritten === readBefore.rowsWritten,
    {
      firstRepair: summary(readFirst),
      owner: summary(readOwner),
      members: summary(readMembers),
      notOwner: summary(readNotOwner),
      stranger: summary(readStranger),
      objectReads: readAfter.membershipReads - readBefore.membershipReads,
      objectRowsWritten: readAfter.rowsWritten - readBefore.rowsWritten,
    },
  );

  const changeBefore = await listInvites(READ, "c", "h-change");
  const promoted = await change(READ, "h-change", "c", { role: "admin" });
  const changeAdmin = await listInvites(READ, "c", "h-change");
  const demoted = await change(READ, "h-change", "c", { role: "member" });
  const changeDemoted = await listInvites(READ, "c", "h-change");
  const removedBefore = await listMembers(READ, "b", "h-change");
  const removed = await change(READ, "h-change", "b", { revoke: true });
  const removedAfter = await listMembers(READ, "b", "h-change");
  check(
    "read: a role change and a removal update the object copy in the same request, so the next check uses the new role at once",
    denied(changeBefore) &&
      copiedRole(promoted) === "admin" &&
      copiedRole(demoted) === "member" &&
      copiedRole(removed) === "none" &&
      promoted.ok &&
      changeAdmin.ok &&
      demoted.ok &&
      denied(changeDemoted) &&
      removedBefore.ok &&
      removed.ok &&
      denied(removedAfter) &&
      roleChecks(changeAdmin) === 0 &&
      roleChecks(removedAfter) === 0,
    {
      memberInvites: summary(changeBefore),
      promote: summary(promoted),
      adminInvites: summary(changeAdmin),
      demote: summary(demoted),
      demotedInvites: summary(changeDemoted),
      remove: summary(removed),
      removedMembers: summary(removedAfter),
    },
  );

  const inviteBefore = await listMembers(READ, "e", "h-invite");
  const invite = await call(READ, { op: "invite", userId: "owner", hostId: "h-invite" });
  const accepted = await call(READ, {
    op: "accept",
    userId: "e",
    token: invite.token ?? "",
    copiedFor: { hostId: "h-invite", userId: "e" },
  });
  const inviteAfter = await listMembers(READ, "e", "h-invite");
  check(
    "read: an accepted invite updates the object copy in the same request, so the new member has access at once",
    denied(inviteBefore) &&
      invite.ok &&
      accepted.ok &&
      copiedRole(accepted) === "member" &&
      inviteAfter.ok &&
      roleChecks(inviteAfter) === 0,
    {
      before: summary(inviteBefore),
      invite: summary(invite),
      accept: summary(accepted),
      after: summary(inviteAfter),
    },
  );

  const downWarm = await listMembers(READ, "a", "h-down");
  const downWarmOwner = await assertOwner(READ, "owner", "h-down");
  const downCached = await listMembers(DOWN, "a", "h-down");
  const downWrite = await assertOwner(DOWN, "owner", "h-down");
  const downUncached = await listMembers(DOWN, "d", "h-down");
  const downExpired = await listMembers({ ...DOWN, clockOffsetMs: ANSWER_MAX_AGE_MS + 1_000 }, "a", "h-down");
  check(
    "read: when the object does not answer, a read route uses a cached answer 60 s old or less, and else, and on a write route, gives a retryable 503 without a D1 role check",
    downWarm.ok &&
      downWarmOwner.ok &&
      downCached.ok &&
      unavailable(downWrite) &&
      unavailable(downUncached) &&
      unavailable(downExpired) &&
      roleChecks(downCached) === 0 &&
      roleChecks(downWrite) === 0 &&
      roleChecks(downUncached) === 0 &&
      roleChecks(downExpired) === 0,
    {
      cached: summary(downCached),
      writeRoute: summary(downWrite),
      notCached: summary(downUncached),
      expired: summary(downExpired),
    },
  );

  const unknownRead = await listMembers(READ, "a", "h-unknown");
  const unknownWrite = await assertOwner(READ, "owner", "h-unknown");
  check(
    "read: a host ID that D1 does not have gives 403 as before, not a retryable 503",
    denied(unknownRead) && denied(unknownWrite) && roleChecks(unknownRead) === 0 && roleChecks(unknownWrite) === 0,
    { read: summary(unknownRead), write: summary(unknownWrite) },
  );

  const deleteBefore = await listMembers(READ, "a", "h-delete");
  const deleted = await call(READ, {
    op: "delete-host",
    userId: "owner",
    hostId: "h-delete",
    copiedFor: { hostId: "h-delete", userId: "a" },
  });
  const deletedMember = await listMembers(READ, "a", "h-delete");
  const deletedOwner = await assertOwner(READ, "owner", "h-delete");
  check(
    "read: a host delete updates the object copy in the same request, so all members lose access at once",
    deleteBefore.ok &&
      deleted.ok &&
      (copiedRole(deleted) === "deleted" || copiedRole(deleted) === "none") &&
      denied(deletedMember) &&
      denied(deletedOwner) &&
      roleChecks(deletedMember) === 0 &&
      roleChecks(deletedOwner) === 0,
    {
      delete: summary(deleted),
      member: summary(deletedMember),
      owner: summary(deletedOwner),
    },
  );

  const listOff = await listMembers(OFF, "a", "h-list");
  await listMembers(READ, "a", "h-list");
  const listRead = await listMembers(READ, "a", "h-list");
  const listBefore = await objectState("h-list");
  const listCompared = await listMembers(ROWS_COMPARE, "a", "h-list");
  const listAfter = await objectState("h-list");
  const comparedCounts = await rowCounts();
  check(
    "list compare: D1 gives the same answer with the same queries, the object is asked one time, no object row is written, and the rows are the same",
    listOff.members?.map((member) => member.membershipId).join() ===
      LIST_ORDER.map((userId) => membershipId("h-list", userId)).join() &&
      sameMembers(listOff, listRead) &&
      sameMembers(listOff, listCompared) &&
      listReads(listCompared) === 1 &&
      listCompared.d1.length === listRead.d1.length &&
      primaryChecks(listCompared) === 0 &&
      listAfter.membershipReads - listBefore.membershipReads === 1 &&
      listAfter.rowsWritten === listBefore.rowsWritten &&
      comparedCounts.same === 1,
    { off: listSummary(listOff), compared: listSummary(listCompared), counts: comparedCounts },
  );

  await listMembers(READ, "owner", "h-list-diff");
  await listMembers(READ, "owner", "h-list-new");
  await call(OFF, { op: "set-role-d1", membershipId: membershipId("h-list-diff", "a"), role: "admin" });
  const listDifferent = await listMembers(ROWS_COMPARE, "owner", "h-list-diff");
  await call(OFF, { op: "add-d1", hostId: "h-list-new", userId: "e", updatedAt: Date.now() });
  const listNew = await listMembers(ROWS_COMPARE, "owner", "h-list-new");
  await call(OFF, { op: "compare-rows", hostId: "h-list", userId: "owner", primary: "rows" });
  await call(OFF, { op: "compare-rows", hostId: "h-list", userId: "owner", primary: "failed" });
  const differentCounts = await rowCounts();
  check(
    "list compare: a difference makes one primary read, and the counter gets a confirmed difference, a new row, a late replica and an unconfirmed check",
    primaryChecks(listDifferent) === 1 &&
      primaryChecks(listNew) === 1 &&
      listDifferent.members?.length === MEMBERS.length &&
      listNew.members?.length === MEMBERS.length + 1 &&
      differentCounts["diff.role"] === 1 &&
      differentCounts.new === 1 &&
      differentCounts.lag === 1 &&
      differentCounts.unconfirmed === 1 &&
      differentCounts.same === 1,
    { different: listSummary(listDifferent), added: listSummary(listNew), counts: differentCounts },
  );

  const servedBefore = await objectState("h-list");
  const served = await listMembers(ROWS, "a", "h-list");
  const servedStranger = await listMembers(ROWS, "e", "h-list");
  const servedAfter = await objectState("h-list");
  check(
    "list from the object: the answer and the order are the same as from D1, with no D1 member read, one object call for each list and no object row written",
    sameMembers(listOff, served) &&
      denied(servedStranger) &&
      listReads(served) === 0 &&
      roleChecks(served) === 0 &&
      served.d1.length === 1 &&
      served.background.length === 0 &&
      servedAfter.membershipReads - servedBefore.membershipReads === 2 &&
      servedAfter.rowsWritten === servedBefore.rowsWritten,
    { served: listSummary(served), stranger: listSummary(servedStranger) },
  );

  const steps: { step: string; same: boolean; served: object }[] = [];
  const servedStep = async (step: string, result: ProbeResult) => {
    const fromObject = await listMembers(ROWS, "owner", "h-list");
    const fromD1 = await listMembers(OFF, "owner", "h-list");
    steps.push({
      step,
      same: result.ok && sameMembers(fromObject, fromD1) && listReads(fromObject) === 0,
      served: listSummary(fromObject),
    });
  };
  const joinList = async () => {
    const invited = await call(ROWS, { op: "invite", userId: "owner", hostId: "h-list" });
    return call(ROWS, { op: "accept", userId: "e", token: invited.token ?? "" });
  };
  await servedStep("role change", await change(ROWS, "h-list", "a", { role: "admin" }));
  await servedStep("join", await joinList());
  await servedStep("removal", await change(ROWS, "h-list", "b", { revoke: true }));
  const joined = (await listMembers(OFF, "owner", "h-list")).members?.at(-1)?.membershipId ?? "";
  await servedStep(
    "removal of the new member",
    await call(ROWS, { op: "change", actor: "owner", hostId: "h-list", membershipId: joined, revoke: true }),
  );
  await servedStep("second join", await joinList());
  check(
    "list from the object: a role change, a join, a removal and a second join show in the next list, the same as in D1",
    steps.length === 5 && steps.every((step) => step.same),
    { steps },
  );

  const oldCopy = await call(OFF, { op: "sync", hostId: "h-list-old-copy", dates: false, oldTable: true });
  const oldCopyList = await listMembers(ROWS, "owner", "h-list-old-copy");
  const oldCopyD1 = await listMembers(OFF, "owner", "h-list-old-copy");
  const datesFilled = await call(OFF, { op: "sync", hostId: "h-list-old-copy", dates: true });
  const datesAgain = await call(OFF, { op: "sync", hostId: "h-list-old-copy", dates: true });
  const datesMissing = await call(OFF, { op: "sync", hostId: "h-list-old-copy", dates: false });
  const filledList = await listMembers(ROWS, "owner", "h-list-old-copy");
  check(
    "list from the object: a copy with no dates gives the D1 list, the next sync adds the column (1 row) and writes each member one time, later syncs write 0 rows, and a sync with no dates removes no date",
    sameMembers(oldCopyList, oldCopyD1) &&
      listReads(oldCopyList) === 1 &&
      sameMembers(filledList, oldCopyD1) &&
      listReads(filledList) === 0 &&
      datesFilled.rowsWritten === MEMBERS.length + DATE_COLUMN_ROWS &&
      datesAgain.rowsWritten === 0 &&
      datesMissing.rowsWritten === 0,
    {
      oldCopyRows: oldCopy.rowsWritten,
      filledRows: datesFilled.rowsWritten,
      againRows: datesAgain.rowsWritten,
      missingRows: datesMissing.rowsWritten,
      before: listSummary(oldCopyList),
      after: listSummary(filledList),
    },
  );

  const OLD_CODE: ProbeOptions = { ...ROWS, object: "old" };
  const oldCode = await listMembers(OLD_CODE, "a", "h-list-old-code");
  const oldCodeD1 = await listMembers(OFF, "a", "h-list-old-code");
  const oldCodeStranger = await listMembers(OLD_CODE, "e", "h-list-old-code");
  check(
    "list from the object: with object code that has no member rows call, the role check still works and D1 gives the list",
    sameMembers(oldCode, oldCodeD1) && listReads(oldCode) === 1 && roleChecks(oldCode) === 0 && denied(oldCodeStranger),
    { list: listSummary(oldCode), stranger: listSummary(oldCodeStranger) },
  );

  await listMembers(ROWS, "a", "h-list-down");
  const listDown = await listMembers({ ...DOWN, cuts: "member-rows" }, "a", "h-list-down");
  const listDownD1 = await listMembers(OFF, "a", "h-list-down");
  const listDownUncached = await listMembers({ ...DOWN, cuts: "member-rows" }, "d", "h-list-down");
  check(
    "list from the object: when the object does not answer, a cached role gives the D1 list, and no cached role gives the retryable 503",
    sameMembers(listDown, listDownD1) && listReads(listDown) === 1 && unavailable(listDownUncached),
    { cached: listSummary(listDown), notCached: listSummary(listDownUncached) },
  );

  const mostMembers = await call(OFF, { op: "listed", hostId: "h-list-most", members: 1_000 });
  const tooManyMembers = await call(OFF, { op: "listed", hostId: "h-list-many", members: 1_001 });
  check(
    "list from the object: 1,000 members come from the object, and more members come from D1",
    mostMembers.listed === 1_000 && tooManyMembers.listed === null,
    { most: mostMembers.listed, more: tooManyMembers.listed },
  );
} finally {
  await worker.stop();
}

if (!(await reportChecks(OUT, checks))) process.exitCode = 1;
