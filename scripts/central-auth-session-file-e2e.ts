import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { SavedAccountsState } from "@openbot/contracts/ipc";
import { teeLogLines } from "@openbot/logging";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { CentralAuthManager } from "../src/main/central-auth-manager";
import { SavedAccounts } from "../src/main/saved-accounts";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "central-auth-session-file-e2e");
const SESSION_TOKEN = "s".repeat(48);
const NEW_SESSION_TOKEN = "n".repeat(48);
const HOST_ID = "00000000-0000-4000-8000-000000000001";

let meHold: { seen: () => void; release: Promise<void> } | null = null;
let meRevoked = false;
let secondRevoked = false;
let secondUnavailable = false;
const endedSessions: string[] = [];

function holdMe() {
  let seen = () => {};
  let open = () => {};
  const asked = new Promise<void>((done) => {
    seen = done;
  });
  const release = new Promise<void>((done) => {
    open = done;
  });
  meHold = { seen, release };
  return {
    asked,
    open: () => {
      meHold = null;
      open();
    },
  };
}

const server = createServer((request, response) => {
  const answer = (status: number, body: unknown) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
  if (request.url === "/health/live") return answer(200, { status: "ok" });
  if (request.url === "/v1/auth/email/verify") {
    return answer(200, {
      sessionToken: NEW_SESSION_TOKEN,
      user: { id: "user-2", email: "b@example.com", name: null, avatarUrl: null },
    });
  }
  if (request.url === "/v1/auth/logout") {
    endedSessions.push(request.headers.authorization === `Bearer ${SESSION_TOKEN}` ? "user-1" : "user-2");
    return answer(200, { ok: true });
  }
  if (request.headers.authorization === `Bearer ${NEW_SESSION_TOKEN}` && request.url === "/v1/me") {
    if (secondUnavailable) return answer(503, { error: "unavailable" });
    return secondRevoked
      ? answer(401, { error: "unauthorized" })
      : answer(200, { id: "user-2", email: "b@example.com", name: null, avatarUrl: null });
  }
  if (request.headers.authorization !== `Bearer ${SESSION_TOKEN}`) return answer(401, { error: "unauthorized" });
  if (request.url === "/v1/me") {
    const me = () =>
      meRevoked
        ? answer(401, { error: "unauthorized" })
        : answer(200, { id: "user-1", email: "a@example.com", name: null, avatarUrl: null });
    if (!meHold) return me();
    meHold.seen();
    void meHold.release.then(me);
    return;
  }
  if (request.url === "/v2/remote/hosts/register") {
    return answer(200, {
      hostId: HOST_ID,
      name: "Host",
      membershipId: "m-1",
      authEpoch: 2,
      machineToken: "m".repeat(40),
    });
  }
  answer(404, { error: "not_found" });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const address = server.address();
assert.ok(address && typeof address === "object");
const root = await mkdtemp(join(tmpdir(), "openbot-central-auth-file-"));
const storagePath = join(root, "session.bin");
const stored = Buffer.from(JSON.stringify({ version: 2, sessionToken: SESSION_TOKEN })).toString("base64");
const logLines: string[] = [];
const stopLog = teeLogLines(["central-auth", "saved-accounts"], (line) => logLines.push(line));

function manager(
  options: {
    decrypt?: () => string;
    encrypt?: () => Buffer;
    confirmSessionAtStart?: boolean;
    keyringChanged?: (encrypted: Buffer) => boolean;
    keepsSessionInMemory?: boolean;
  } = {},
) {
  return new CentralAuthManager({
    apiUrl: `http://127.0.0.1:${address && typeof address === "object" ? address.port : 0}`,
    storagePath,
    encrypt: options.encrypt ?? ((value) => Buffer.from(value)),
    decrypt: options.decrypt ?? ((value) => value.toString()),
    ...(options.keyringChanged ? { keyringChanged: options.keyringChanged } : {}),
    ...(options.confirmSessionAtStart === undefined ? {} : { confirmSessionAtStart: options.confirmSessionAtStart }),
    ...(options.keepsSessionInMemory === undefined ? {} : { keepsSessionInMemory: options.keepsSessionInMemory }),
  });
}

const savedAccountsPath = join(root, "accounts.bin");

function savedAccountsOf(centralAuth: CentralAuthManager, canPersist = true) {
  return new SavedAccounts({
    centralAuth,
    createSignIn: () => manager({ keepsSessionInMemory: true }),
    storagePath: savedAccountsPath,
    canPersist: () => canPersist,
    encrypt: (value) => Buffer.from(value),
    decrypt: (value) => value.toString(),
  });
}

async function startAccounts(canPersist = true) {
  const centralAuth = manager();
  const accounts = savedAccountsOf(centralAuth, canPersist);
  await runCauseEffect(centralAuth.initialize());
  const activeEmail = () => {
    const state = centralAuth.getState();
    return state.status === "signed_in" ? state.user.email : state.status;
  };
  return {
    centralAuth,
    accounts,
    activeEmail,
    stop: async () => {
      await runCauseEffect(accounts.dispose());
      await runCauseEffect(centralAuth.dispose());
    },
  };
}

function nextAccounts(accounts: SavedAccounts, matches: (state: SavedAccountsState) => boolean) {
  return new Promise<SavedAccountsState>((done) => {
    const check = (state: SavedAccountsState) => {
      if (!matches(state)) return;
      accounts.off("changed", check);
      done(state);
    };
    accounts.on("changed", check);
  });
}

function holdsSession(contents: string, sessionToken: string): boolean {
  return JSON.parse(Buffer.from(contents, "base64").toString()).sessionToken === sessionToken;
}

function encodeSavedAccounts(accounts: unknown[]): string {
  return Buffer.from(JSON.stringify({ version: 1, accounts })).toString("base64");
}

async function accountFiles() {
  const saved: { accounts: unknown[] } = JSON.parse(
    Buffer.from(await readFile(savedAccountsPath, "utf8"), "base64").toString(),
  );
  return { active: await readFile(storagePath, "utf8"), saved: saved.accounts };
}

const results: Record<string, string> = {};
let passed = false;
let error: string | undefined;
try {
  await writeFile(storagePath, stored);

  const locked = manager({
    decrypt: () => {
      throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
    },
  });
  results.decryptFailure = (await runCauseEffect(locked.initialize())).status;
  await runCauseEffect(locked.dispose());
  assert.equal(results.decryptFailure, "signed_out");
  assert.equal(await readFile(storagePath, "utf8"), stored, "a failed decrypt must keep the session file");

  const unlocked = manager();
  results.nextStart = (await runCauseEffect(unlocked.initialize())).status;
  assert.equal(results.nextStart, "signed_in");
  await runCauseEffect(unlocked.dispose());
  const storedWithProfile = await readFile(storagePath, "utf8");
  const profileFile = JSON.parse(Buffer.from(storedWithProfile, "base64").toString());
  assert.equal(profileFile.sessionToken, SESSION_TOKEN);
  assert.equal(profileFile.user.email, "a@example.com", "the start must store the profile");

  let canRead = false;
  const recovering = manager({
    decrypt: () => {
      if (!canRead) throw new Error("Cannot open the saved session.");
      return Buffer.from(storedWithProfile, "base64").toString();
    },
    keyringChanged: (encrypted) => encrypted.toString("base64") === storedWithProfile,
  });
  assert.deepEqual(await runCauseEffect(recovering.initialize()), { status: "signed_out", reason: "keyring_changed" });
  assert.equal(recovering.hasUnreadableKeyringSession(), true);
  assert.equal(await readFile(storagePath, "utf8"), storedWithProfile);
  canRead = true;
  results.keyringRetry = (await runCauseEffect(recovering.retry())).status;
  assert.equal(results.keyringRetry, "signed_in");
  assert.equal(recovering.hasUnreadableKeyringSession(), false);
  await runCauseEffect(recovering.dispose());

  let failWrites = false;
  const failing = manager({
    encrypt: () => {
      if (failWrites) throw new Error("Error while encrypting the text provided to safeStorage.encryptString.");
      return Buffer.from(JSON.stringify({ version: 2, sessionToken: SESSION_TOKEN }));
    },
  });
  results.beforeWriteFailure = (await runCauseEffect(failing.initialize())).status;
  failWrites = true;
  let credentialChanges = 0;
  failing.on("hostCredentialChanged", () => {
    credentialChanges += 1;
  });
  const registered = await runCauseEffect(
    failing.registerRemoteHost({ hostId: HOST_ID, name: "Host", ownerMembershipId: "m-1" }),
  );
  assert.equal(credentialChanges, 1);
  failing.useHostCredential(HOST_ID, "m".repeat(40));
  assert.equal(credentialChanges, 1);
  failing.useHostCredential(HOST_ID, "r".repeat(40));
  assert.equal(credentialChanges, 2);
  failing.useHostCredential(HOST_ID, null);
  failing.useHostCredential(HOST_ID, null);
  assert.equal(credentialChanges, 3);
  assert.equal(failing.hostSiteCredential(HOST_ID), null);
  results.credentialChanges = String(credentialChanges);
  await runCauseEffect(failing.dispose());
  assert.equal(registered.authEpoch, 2);
  assert.equal(await readFile(storagePath, "utf8"), storedWithProfile, "a failed write must keep the session file");

  const restarted = manager();
  results.afterWriteFailure = (await runCauseEffect(restarted.initialize())).status;
  await runCauseEffect(restarted.dispose());
  assert.equal(results.afterWriteFailure, "signed_in");

  const slowService = holdMe();
  const offline = manager();
  const offlineState = await runCauseEffect(offline.initialize());
  results.startWithoutService = offlineState.status;
  assert.equal(offlineState.status, "signed_in", "the stored profile must sign the start in");
  assert.equal(offlineState.status === "signed_in" ? offlineState.user.email : null, "a@example.com");
  await slowService.asked;
  slowService.open();
  await runCauseEffect(offline.dispose());
  assert.equal(offline.getState().status, "signed_in");

  const hostedService = holdMe();
  const hosted = manager({ confirmSessionAtStart: true });
  const hostedStart = runCauseEffect(hosted.initialize());
  await hostedService.asked;
  results.hostedBeforeAnswer = hosted.getState().status;
  assert.equal(results.hostedBeforeAnswer, "loading");
  hostedService.open();
  results.hostedAfterAnswer = (await hostedStart).status;
  await runCauseEffect(hosted.dispose());
  assert.equal(results.hostedAfterAnswer, "signed_in");

  meRevoked = true;
  const revoked = manager();
  const signedOut = new Promise<void>((done) => {
    revoked.on("changed", (state) => {
      if (state.status === "signed_out") done();
    });
  });
  results.revokedStart = (await runCauseEffect(revoked.initialize())).status;
  assert.equal(results.revokedStart, "signed_in");
  await signedOut;
  await runCauseEffect(revoked.dispose());
  await assert.rejects(readFile(storagePath), { code: "ENOENT" }, "a refused session must not stay on disk");
  meRevoked = false;
  await writeFile(storagePath, storedWithProfile);

  const switching = manager({
    encrypt: () => {
      throw new Error("Error while encrypting the text provided to safeStorage.encryptString.");
    },
  });
  results.beforeSignIn = (await runCauseEffect(switching.initialize())).status;
  results.signIn = (await runCauseEffect(switching.verifyEmailCode("challenge-1", "123456"))).status;
  await runCauseEffect(switching.dispose());
  assert.equal(results.signIn, "signed_in");
  await assert.rejects(readFile(storagePath), { code: "ENOENT" }, "the previous session must not stay on disk");
  const afterSignIn = manager();
  results.afterFailedSignInWrite = (await runCauseEffect(afterSignIn.initialize())).status;
  await runCauseEffect(afterSignIn.dispose());
  assert.equal(results.afterFailedSignInWrite, "signed_out");

  await writeFile(storagePath, storedWithProfile);
  endedSessions.length = 0;
  const first = await startAccounts();
  assert.equal(first.activeEmail(), "a@example.com");
  await runCauseEffect(first.accounts.startAdding());
  assert.equal((await runCauseEffect(first.accounts.getState())).adding?.status, "signed_out");
  await runCauseEffect(first.accounts.cancelAdding());
  assert.equal((await runCauseEffect(first.accounts.getState())).adding, null);
  assert.equal(first.activeEmail(), "a@example.com", "a cancelled sign-in must keep the active account");

  await runCauseEffect(first.accounts.startAdding());
  const added = nextAccounts(first.accounts, (state) => state.adding === null && state.accounts.length === 1);
  await runCauseEffect(first.accounts.signInTarget().verifyEmailCode("challenge-2", "123456"));
  results.savedAfterAdd = (await added).accounts.map((account) => account.email).join();
  results.activeAfterAdd = first.activeEmail();
  assert.equal(results.savedAfterAdd, "a@example.com");
  assert.equal(results.activeAfterAdd, "b@example.com");
  await first.stop();
  assert.ok(holdsSession(await readFile(storagePath, "utf8"), NEW_SESSION_TOKEN));
  assert.deepEqual(endedSessions, [], "a second account must not end the first session");

  const second = await startAccounts();
  assert.equal(second.activeEmail(), "b@example.com", "the last active account must open after a restart");
  const switchStates: SavedAccountsState[] = [];
  const recordSwitch = (state: SavedAccountsState) => switchStates.push(state);
  second.accounts.on("changed", recordSwitch);
  await runCauseEffect(second.accounts.switchAccount("user-1"));
  second.accounts.off("changed", recordSwitch);
  assert.ok(switchStates.length > 0);
  for (const { accounts, complete } of switchStates)
    assert.ok(!complete || accounts.length === 1, "a list that lacks an account must not be complete");
  results.activeAfterSwitch = second.activeEmail();
  results.savedAfterSwitch = (await runCauseEffect(second.accounts.getState())).accounts
    .map((account) => account.email)
    .join();
  assert.equal(results.activeAfterSwitch, "a@example.com");
  assert.equal(results.savedAfterSwitch, "b@example.com");

  const firstActive = await accountFiles();
  await runCauseEffect(second.accounts.switchAccount("user-2"));
  const secondActive = await accountFiles();
  const bothSaved = encodeSavedAccounts([...firstActive.saved, ...secondActive.saved]);
  for (const [active, email, other] of [
    [firstActive.active, "a@example.com", "b@example.com"],
    [secondActive.active, "b@example.com", "a@example.com"],
  ] as const) {
    await writeFile(storagePath, active);
    await writeFile(savedAccountsPath, bothSaved);
    const interrupted = await startAccounts();
    const duplicateDropped = (await runCauseEffect(interrupted.accounts.getState())).accounts;
    assert.equal(interrupted.activeEmail(), email, "an interrupted switch must open the stored active account");
    assert.deepEqual(
      duplicateDropped.map((account) => account.email),
      [other],
      "an interrupted switch must keep the other account and show each account once",
    );
    await runCauseEffect(interrupted.accounts.switchAccount(other === "a@example.com" ? "user-1" : "user-2"));
    assert.equal(interrupted.activeEmail(), other, "both sessions must stay usable after an interrupted switch");
    await interrupted.stop();
  }
  assert.deepEqual(endedSessions, [], "an interrupted switch must not end a session");
  results.interruptedSwitch = "both accounts kept";
  await writeFile(storagePath, firstActive.active);
  await writeFile(savedAccountsPath, encodeSavedAccounts(firstActive.saved));
  await runCauseEffect(second.accounts.switchAccount("user-1"));

  secondUnavailable = true;
  await runCauseEffect(second.accounts.switchAccount("user-2"));
  results.activeWithoutService = second.activeEmail();
  assert.equal(results.activeWithoutService, "b@example.com", "a service failure must not refuse a saved account");
  const unavailable = await runCauseEffect(second.accounts.getState());
  assert.equal(unavailable.adding, null);
  assert.deepEqual(
    unavailable.accounts.map((account) => [account.email, account.expired]),
    [["a@example.com", false]],
  );
  secondUnavailable = false;
  assert.equal(await runCauseEffect(second.accounts.confirmAccount("user-1")), true);
  assert.equal(second.activeEmail(), "b@example.com", "a confirmation must not change the active account");
  await runCauseEffect(second.accounts.switchAccount("user-1"));
  assert.equal(second.activeEmail(), "a@example.com");

  secondRevoked = true;
  await runCauseEffect(second.accounts.switchAccount("user-2"));
  const expired = await runCauseEffect(second.accounts.getState());
  results.expiredAccount = String(expired.accounts[0]?.expired);
  assert.equal(results.expiredAccount, "true");
  assert.ok(expired.adding, "an expired account must open the sign-in");
  assert.equal(second.activeEmail(), "a@example.com", "an expired account must not replace the active account");
  await runCauseEffect(second.accounts.cancelAdding());
  secondRevoked = false;

  await runCauseEffect(second.accounts.signOut());
  results.savedAfterSignOut = (await runCauseEffect(second.accounts.getState())).accounts
    .map((account) => account.email)
    .join();
  assert.equal(second.activeEmail(), "signed_out");
  assert.equal(results.savedAfterSignOut, "b@example.com", "sign-out must keep the other account");
  assert.deepEqual(endedSessions, ["user-1"], "sign-out must end only the active session");
  await second.stop();

  await writeFile(storagePath, storedWithProfile);
  const third = await startAccounts();
  await runCauseEffect(third.accounts.startAdding());
  const addedAgain = nextAccounts(third.accounts, (state) => state.adding === null && !state.accounts[0]?.expired);
  await runCauseEffect(third.accounts.signInTarget().verifyEmailCode("challenge-3", "123456"));
  assert.equal((await addedAgain).accounts.map((account) => account.email).join(), "a@example.com");
  assert.equal(third.activeEmail(), "b@example.com", "a new sign-in must open an expired account again");

  await runCauseEffect(third.accounts.startAdding());
  const closed = nextAccounts(third.accounts, (state) => state.adding === null);
  await runCauseEffect(third.accounts.signOut());
  results.savedAfterSignOutInAdd = (await closed).accounts.map((account) => account.email).join();
  assert.equal(third.activeEmail(), "signed_out", "sign-out must close the open sign-in");
  assert.equal(results.savedAfterSignOutInAdd, "a@example.com");
  await runCauseEffect(third.accounts.switchAccount("user-1"));
  assert.equal(third.activeEmail(), "a@example.com", "a saved account must open from the sign-in screen");
  assert.deepEqual((await runCauseEffect(third.accounts.getState())).accounts, []);

  await runCauseEffect(third.accounts.startAdding());
  const bothOpen = nextAccounts(third.accounts, (state) => state.adding === null && state.accounts.length === 1);
  await runCauseEffect(third.accounts.signInTarget().verifyEmailCode("challenge-4", "123456"));
  await bothOpen;
  endedSessions.length = 0;
  const [, lateSignOut] = await Promise.all([
    runCauseEffect(third.accounts.switchAccount("user-1")),
    runCauseEffect(third.accounts.signOut()),
  ]);
  assert.equal(lateSignOut.status, "signed_in", "a sign-out must not end the account that a switch opened first");
  assert.equal(third.activeEmail(), "a@example.com");
  assert.deepEqual(endedSessions, []);
  await Promise.all([runCauseEffect(third.accounts.signOut()), runCauseEffect(third.accounts.switchAccount("user-2"))]);
  results.activeAfterSwitchInSignOut = third.activeEmail();
  assert.equal(results.activeAfterSwitchInSignOut, "b@example.com", "a switch during a sign-out must keep its account");
  assert.deepEqual((await runCauseEffect(third.accounts.getState())).accounts, []);
  assert.deepEqual(endedSessions, ["user-1"], "a switch during a sign-out must not change the ended session");
  await third.stop();

  const noFile = await startAccounts(false);
  assert.equal((await runCauseEffect(noFile.accounts.getState())).complete, true, "no file means no saved account");
  await noFile.stop();

  await writeFile(savedAccountsPath, encodeSavedAccounts(firstActive.saved));
  const lockedStorage = await startAccounts(false);
  const lockedState = await runCauseEffect(lockedStorage.accounts.getState());
  assert.deepEqual([lockedState.accounts, lockedState.complete], [[], false], "an unread list must not be complete");
  await lockedStorage.stop();

  await writeFile(savedAccountsPath, "not a saved file");
  const damaged = await startAccounts();
  const damagedState = await runCauseEffect(damaged.accounts.getState());
  assert.deepEqual([damagedState.accounts, damagedState.complete], [[], false], "a damaged list must not be complete");
  results.unreadList = "not complete";
  await damaged.stop();
  assert.equal(await readFile(savedAccountsPath, "utf8"), "not a saved file", "a failed read must keep the file");

  assert.ok(
    logLines.some((line) => line.includes('"decrypt"')),
    "the decrypt failure must be logged",
  );
  assert.ok(
    logLines.some((line) => line.includes('"encrypt"')),
    "the write failure must be logged",
  );
  assert.ok(
    !logLines.some((line) => line.includes(SESSION_TOKEN) || line.includes(NEW_SESSION_TOKEN)),
    "the log must not hold a session token",
  );
  passed = true;
} catch (cause) {
  error = cause instanceof Error ? cause.message : String(cause);
} finally {
  stopLog();
  server.close();
  await rm(root, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify({ passed, results, logLines, error }, null, 2)}\n`);
  process.stdout.write(
    `${passed ? "PASS" : "FAIL"}${error ? `: ${error}` : ""}: report in ${join(OUT, "report.json")}\n`,
  );
  if (!passed) process.exitCode = 1;
}
