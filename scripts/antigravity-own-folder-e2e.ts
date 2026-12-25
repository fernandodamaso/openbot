import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, type Stats, statSync } from "node:fs";
import { appendFile, chmod, mkdir, mkdtemp, readdir, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";

const OUT = resolve(import.meta.dirname, "../.openbot-build/antigravity-own-folder-e2e");
const SCENARIO_FLAG = "--scenario=";
const SLOW_RUN = "--slow-run";
const OVERTAKEN_RUN = "--overtaken-run";
const SLOW_SESSIONS = 2_000;
const TOKEN = '{"id_token_email":"person@example.com"}';
const OTHER_TOKEN = '{"id_token_email":"other@example.com"}';

const SCENARIOS = ["copy", "linked", "fresh", "account", "abandoned", "slow", "other-process", "failed"] as const;

type Scenario = (typeof SCENARIOS)[number];

const scenarioName = process.argv.find((arg) => arg.startsWith(SCENARIO_FLAG))?.slice(SCENARIO_FLAG.length);
const scenario = SCENARIOS.find((name) => name === scenarioName);

if (process.argv.includes(SLOW_RUN) || process.argv.includes(OVERTAKEN_RUN)) await runSlowCopy();
else if (scenario) await runScenario(scenario);
else await runAll();

async function runAll(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "openbot-antigravity-own-folder-"));
  const report: { passed: boolean; scenarios: Scenario[] } = { passed: false, scenarios: [] };
  try {
    const unreadableFiles = process.platform !== "win32" && process.getuid?.() !== 0;
    const scenarios = SCENARIOS.filter((name) => name !== "failed" || unreadableFiles);
    for (const name of scenarios) {
      const home = join(root, name);
      await mkdir(home, { recursive: true });
      const { GEMINI_HOME: _ignored, ...env } = process.env;
      execFileSync(process.execPath, [import.meta.filename, `${SCENARIO_FLAG}${name}`], {
        env: { ...env, HOME: home, USERPROFILE: home },
        stdio: "inherit",
      });
      report.scenarios.push(name);
    }
    report.passed = true;
  } finally {
    await mkdir(OUT, { recursive: true });
    await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    await rm(root, { recursive: true, force: true });
  }
  process.stdout.write(`PASS ${join(OUT, "report.json")}\n`);
}

async function runScenario(name: Scenario): Promise<void> {
  assert.equal(homedir(), process.env.HOME, "The scenario runs in its own home folder.");
  assert.ok(homedir().startsWith(tmpdir()), "The scenario never touches the real home folder.");
  assert.equal(process.env.GEMINI_HOME, undefined, "The scenario uses the default Gemini account.");
  const { antigravityStatePaths } = await import("../src/backend/process-confinement");
  const { requireProviderDriver } = await import("../src/backend/provider-drivers");
  const driver = requireProviderDriver("antigravity");
  const signIn = driver.signIn;
  assert.ok("kind" in signIn && signIn.kind === "acp-authenticate", "Gemini signs in with an ACP authenticate call.");
  const signInArgv = (env: NodeJS.ProcessEnv) => (typeof signIn.argv === "function" ? signIn.argv(env) : signIn.argv);
  const appDataFlag = (argv: readonly string[]) =>
    argv.find((arg) => arg.startsWith("--app-data-dir="))?.slice("--app-data-dir=".length);
  const geminiHome = join(homedir(), ".gemini");
  const own = join(geminiHome, "openbot-acp");
  const fakeCli = join(homedir(), "antigravity");
  await writeFile(fakeCli, "#!/bin/sh\necho 1.5.24\n", { mode: 0o755 });
  const startArgv = async () => {
    await Effect.runPromise(driver.resolveCli({ bundledExecutable: fakeCli }));
    return signInArgv({ ...process.env });
  };

  if (name === "copy") {
    const shared = await sharedFolder(geminiHome);
    if (process.platform !== "win32") execFileSync("mkfifo", [join(shared, "conversations", "agent.pipe")]);
    const argvFolder = appDataFlag(await startArgv());
    assert.ok(driver.signOut && typeof driver.signOut !== "function", "Gemini has a sign-out command.");
    const result = {
      argvFolder,
      signOutFolder: appDataFlag(driver.signOut.argv),
      token: readFileSync(join(own, "antigravity-oauth-token"), "utf8"),
      settings: existsSync(join(own, "settings.json")),
      authState: existsSync(join(own, "cache", "acp-auth-state.json")),
      database: existsSync(join(own, "conversations", "session-1.db")),
      wal: existsSync(join(own, "conversations", "session-1.db-wal")),
      brain: existsSync(join(own, "brain", "session-1", "task.md")),
      log: existsSync(join(own, "log")),
      crashes: existsSync(join(own, "crashes")),
      pipe: existsSync(join(own, "conversations", "agent.pipe")),
      staging: (await readdir(geminiHome)).filter((entry) => entry.startsWith("openbot-acp.copying")),
      sharedKept: existsSync(join(shared, "antigravity-oauth-token")) && existsSync(join(shared, "log", "cli.log")),
      sandboxWritable: antigravityStatePaths(process.env).writable.includes(own),
      sandboxProtected: antigravityStatePaths(process.env).protected.includes(join(own, "settings.json")),
      tokenAfterOtherSignIn: "",
    };
    assert.equal(result.argvFolder, "openbot-acp", "The default account starts in OpenBot's own folder.");
    assert.equal(result.signOutFolder, "openbot-acp", "Sign-out runs in OpenBot's own folder.");
    assert.equal(result.token, TOKEN, "The Gemini sign-in is copied.");
    assert.ok(result.settings && result.authState, "The sign-in method is copied.");
    assert.ok(result.database && result.wal && result.brain, "The saved Gemini sessions are copied.");
    assert.ok(!result.log && !result.crashes, "Logs and crash reports are not copied.");
    assert.ok(!result.pipe, "A pipe or socket in the shared folder is not copied.");
    assert.deepEqual(result.staging, [], "No partial copy is left.");
    assert.ok(result.sharedKept, "The shared folder stays as it was.");
    assert.ok(result.sandboxWritable && result.sandboxProtected, "The sandbox uses OpenBot's own folder.");
    await writeFile(join(shared, "antigravity-oauth-token"), OTHER_TOKEN);
    await startArgv();
    result.tokenAfterOtherSignIn = readFileSync(join(own, "antigravity-oauth-token"), "utf8");
    assert.equal(
      result.tokenAfterOtherSignIn,
      TOKEN,
      "A later sign-in of another tool does not reach OpenBot's folder.",
    );
    await saveResult(name, result);
    return;
  }

  if (name === "linked") {
    const shared = await sharedFolder(geminiHome);
    const moved = join(homedir(), "other-drive");
    await rename(shared, moved);
    await symlink(moved, shared, "junction");
    const argvFolder = appDataFlag(await startArgv());
    await writeFile(join(shared, "antigravity-oauth-token"), OTHER_TOKEN);
    const result = {
      argvFolder,
      ownIsLink: lstatSync(own).isSymbolicLink(),
      tokenAfterOtherSignIn: readFileSync(join(own, "antigravity-oauth-token"), "utf8"),
      log: existsSync(join(own, "log")),
    };
    assert.equal(result.argvFolder, "openbot-acp", "A linked shared folder is copied.");
    assert.ok(!result.ownIsLink, "OpenBot's own folder is a folder, not a link to the shared one.");
    assert.equal(result.tokenAfterOtherSignIn, TOKEN, "A later sign-in in the linked folder does not reach OpenBot.");
    assert.ok(!result.log, "Logs of a linked folder are not copied.");
    await saveResult(name, result);
    return;
  }

  if (name === "abandoned") {
    await sharedFolder(geminiHome);
    const reusedPid = `openbot-acp.copying-${process.ppid}-1700000000000-1700000000000`;
    for (const partial of [
      "openbot-acp.copying-999999999",
      "openbot-acp.copying-999999998-1700000000000-1700000000000",
      reusedPid,
    ])
      await mkdir(join(geminiHome, partial, "conversations"), { recursive: true });
    const argvFolder = appDataFlag(await startArgv());
    const result = {
      argvFolder,
      token: readFileSync(join(own, "antigravity-oauth-token"), "utf8"),
      leftovers: (await readdir(geminiHome)).filter((entry) => entry.startsWith("openbot-acp.copying")),
    };
    assert.equal(
      result.argvFolder,
      "openbot-acp",
      "A copy that a stopped process left does not block the copy, also when a new process has its PID.",
    );
    assert.equal(result.token, TOKEN, "The Gemini sign-in is copied after an abandoned copy.");
    assert.deepEqual(result.leftovers, [], "The copy of a stopped process is removed.");
    await saveResult(name, result);
    return;
  }

  if (name === "slow") {
    const shared = await sharedFolder(geminiHome, SLOW_SESSIONS);
    const firstRunFolder = folderOfRun(SLOW_RUN);
    const [staging, ...otherCopies] = (await readdir(geminiHome)).filter((entry) => entry.startsWith("openbot-acp"));
    assert.ok(staging, "The slow copy stays for the next start.");
    assert.ok(staging.startsWith("openbot-acp.copying-"), "The slow run does not switch to a partial folder.");
    const staged = join(geminiHome, staging);
    const stagedSessions = await readdir(join(staged, "conversations"));
    const keptFile = statSync(join(staged, "conversations", "old-0.db"));
    const copyStartedAt = Number(staging.split("-").at(-1));
    const duringCopy = new Date(copyStartedAt + 5);
    if (process.platform !== "win32") await chmod(join(staged, "conversations"), 0o755);
    const stagedSignIn = existsSync(join(staged, "antigravity-oauth-token"));
    await writeFile(join(shared, "antigravity-oauth-token"), OTHER_TOKEN);
    await appendFile(join(shared, "conversations", "old-1.db"), " changed");
    await writeFile(join(shared, "conversations", "session-2.db"), "new session");
    await rm(join(shared, "conversations", "old-2.db"));
    await writeFile(join(shared, "conversations", "old-3.db"), "rewrite 3");
    await writeFile(join(shared, "conversations", "old-4.db"), "rewrite 4");
    for (const folder of [shared, staged])
      await utimes(join(folder, "conversations", "old-4.db"), duringCopy, duringCopy);
    const argvFolder = appDataFlag(await startArgv());
    const result = {
      firstRunFolder,
      otherCopies,
      stagedSessions: stagedSessions.length,
      stagedSignIn,
      argvFolder,
      token: readFileSync(join(own, "antigravity-oauth-token"), "utf8"),
      changedSession: readFileSync(join(own, "conversations", "old-1.db"), "utf8"),
      sameSizeSession: readFileSync(join(own, "conversations", "old-3.db"), "utf8"),
      sessionWrittenDuringCopy: readFileSync(join(own, "conversations", "old-4.db"), "utf8"),
      modes: [own, join(own, "conversations")].map((folder) => (statSync(folder).mode & 0o777).toString(8)),
      newSession: existsSync(join(own, "conversations", "session-2.db")),
      removedSession: existsSync(join(own, "conversations", "old-2.db")),
      sessions: (await readdir(join(own, "conversations"))).length,
      copiedOnce: isSameFile(statSync(join(own, "conversations", "old-0.db")), keptFile),
      leftovers: (await readdir(geminiHome)).filter((entry) => entry.startsWith("openbot-acp.copying")),
    };
    assert.equal(result.firstRunFolder, "antigravity-acp", "A slow copy does not hold the start.");
    assert.deepEqual(result.otherCopies, [], "The slow run makes one partial copy and does not switch later.");
    assert.ok(result.stagedSessions >= SLOW_SESSIONS, "The copy continues after the start stops its wait.");
    assert.ok(!result.stagedSignIn, "The copy that waits for the next start has no sign-in.");
    assert.equal(result.argvFolder, "openbot-acp", "The next start finishes the copy.");
    assert.equal(result.token, OTHER_TOKEN, "The next start copies the current sign-in.");
    assert.equal(result.changedSession, "session 1 changed", "The next start copies a changed session again.");
    assert.equal(result.sameSizeSession, "rewrite 3", "A session of the same size with a new time is copied again.");
    assert.equal(
      result.sessionWrittenDuringCopy,
      "rewrite 4",
      "A session that was written during the slow copy is copied again.",
    );
    if (process.platform !== "win32")
      assert.deepEqual(result.modes, ["700", "700"], "Only the user can open the folders of a continued copy.");
    assert.ok(result.newSession && !result.removedSession, "The next start follows new and removed sessions.");
    assert.equal(result.sessions, SLOW_SESSIONS + 2, "Every saved session is in OpenBot's own folder.");
    assert.ok(result.copiedOnce, "The next start does not copy an unchanged session again.");
    assert.deepEqual(result.leftovers, [], "No partial copy is left.");
    await saveResult(name, result);
    return;
  }

  if (name === "other-process") {
    const shared = await sharedFolder(geminiHome, SLOW_SESSIONS);
    const overtakenRunFolder = folderOfRun(OVERTAKEN_RUN);
    await rm(own, { recursive: true, force: true });
    const otherCopy = join(geminiHome, `openbot-acp.copying-${process.ppid}-${Date.now()}-1700000000000`);
    await mkdir(otherCopy);
    const sharedRunFolder = folderOfRun(SLOW_RUN);
    const argvFolder = appDataFlag(await startArgv());
    const result = {
      overtakenRunFolder,
      sharedRunFolder,
      argvFolder,
      own: existsSync(own),
      otherCopy: existsSync(otherCopy),
      sharedKept: existsSync(join(shared, "antigravity-oauth-token")),
    };
    assert.equal(
      result.overtakenRunFolder,
      "openbot-acp",
      "A run whose wait ends uses OpenBot's folder when another process already made it.",
    );
    assert.equal(
      result.argvFolder,
      "antigravity-acp",
      "A run does not switch while another OpenBot process still uses the shared folder.",
    );
    assert.ok(!result.own && result.otherCopy && result.sharedKept, "The copy of a running process stays.");
    await saveResult(name, result);
    return;
  }

  if (name === "fresh") {
    const result = { argvFolder: appDataFlag(await startArgv()), own: existsSync(own) };
    assert.equal(result.argvFolder, "openbot-acp", "A new install starts in OpenBot's own folder.");
    assert.ok(result.own, "A new install makes OpenBot's own folder.");
    await saveResult(name, result);
    return;
  }

  if (name === "account") {
    const accountHome = join(homedir(), "account");
    await mkdir(join(accountHome, "antigravity-acp"), { recursive: true });
    const env = { ...process.env, GEMINI_HOME: accountHome };
    const result = {
      argvFolder: appDataFlag(signInArgv(env)),
      own: existsSync(join(accountHome, "openbot-acp")),
      defaultOwn: existsSync(own),
      sandboxShared: antigravityStatePaths(env).writable.includes(join(accountHome, "antigravity-acp")),
    };
    assert.equal(result.argvFolder, "antigravity-acp", "An added account keeps its folder.");
    assert.ok(!result.own && !result.defaultOwn, "An added account copies nothing.");
    assert.ok(result.sandboxShared, "The sandbox of an added account is not changed.");
    await saveResult(name, result);
    return;
  }

  const shared = await sharedFolder(geminiHome);
  const unreadable = join(shared, "conversations", "locked.db");
  await writeFile(unreadable, "locked");
  await chmod(unreadable, 0o000);
  const result = {
    argvFolder: appDataFlag(await startArgv()),
    own: existsSync(own),
    partialSignIns: (await readdir(geminiHome, { recursive: true })).filter(
      (entry) => entry.startsWith("openbot-acp") && entry.includes("oauth-token"),
    ),
    sharedKept: readFileSync(join(shared, "antigravity-oauth-token"), "utf8") === TOKEN,
    sandboxAfterOtherCopy: "",
  };
  await mkdir(own, { recursive: true });
  result.sandboxAfterOtherCopy = antigravityStatePaths(process.env).writable.includes(shared)
    ? "antigravity-acp"
    : "openbot-acp";
  assert.equal(result.argvFolder, "antigravity-acp", "A failed copy keeps the shared folder.");
  assert.ok(!result.own, "A failed copy does not become OpenBot's folder.");
  assert.deepEqual(result.partialSignIns, [], "A failed copy leaves no sign-in behind.");
  assert.ok(result.sharedKept, "A failed copy does not change the shared folder.");
  assert.equal(
    result.sandboxAfterOtherCopy,
    "antigravity-acp",
    "The run keeps its folder when another process makes OpenBot's folder later.",
  );
  await saveResult(name, result);
}

async function runSlowCopy(): Promise<void> {
  assert.ok(homedir().startsWith(tmpdir()), "The slow run never touches the real home folder.");
  const { antigravityAppDataName, prepareOwnAntigravityAppData } = await import("../src/backend/antigravity-app-data");
  const start = Effect.runPromise(prepareOwnAntigravityAppData(process.env, 1));
  if (process.argv.includes(OVERTAKEN_RUN)) mkdirSync(join(homedir(), ".gemini", "openbot-acp"));
  await start;
  process.stdout.write(`folder=${antigravityAppDataName(process.env)}\n`);
}

function folderOfRun(flag: string): string | undefined {
  const output = execFileSync(process.execPath, [import.meta.filename, flag], { encoding: "utf8" });
  return /^folder=(.*)$/m.exec(output)?.[1];
}

function isSameFile(left: Stats, right: Stats): boolean {
  return left.ino === right.ino && left.ctimeMs === right.ctimeMs;
}

async function saveResult<Result>(name: Scenario, result: Result): Promise<void> {
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, `${name}.json`), `${JSON.stringify(result, null, 2)}\n`);
}

async function sharedFolder(geminiHome: string, oldSessions = 0): Promise<string> {
  const shared = join(geminiHome, "antigravity-acp");
  for (const folder of ["cache", "conversations", join("brain", "session-1"), "log", "crashes"])
    await mkdir(join(shared, folder), { recursive: true, mode: 0o700 });
  const hourAgo = new Date(Date.now() - 3_600_000);
  for (let index = 0; index < oldSessions; index += 1) {
    const session = join(shared, "conversations", `old-${index}.db`);
    await writeFile(session, `session ${index}`);
    await utimes(session, hourAgo, hourAgo);
  }
  await writeFile(join(shared, "antigravity-oauth-token"), TOKEN);
  await writeFile(join(shared, "settings.json"), '{"auth":{"type":"oauth-personal"}}');
  await writeFile(join(shared, "cache", "acp-auth-state.json"), '{"methodId":"oauth-personal"}');
  await writeFile(join(shared, "conversations", "session-1.db"), "database");
  await writeFile(join(shared, "conversations", "session-1.db-wal"), "wal");
  await writeFile(join(shared, "brain", "session-1", "task.md"), "plan");
  await writeFile(join(shared, "log", "cli.log"), "log");
  await writeFile(join(shared, "crashes", "crash.txt"), "crash");
  return shared;
}
