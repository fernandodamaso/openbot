import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_COMPUTER } from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { decodeRunnerLooks, decodeSaveRunnerLook } from "@openbot/contracts/team-protocol/runner-choices-v1";
import { decodeRunnerListFilesAnswer, RUNNER_CODECS, RUNNER_ROUTES } from "@openbot/contracts/team-protocol/runner-v1";
import { Effect } from "effect";
import { bigFilesTurnNote } from "../src/backend/agent/runner-files-tool";
import { FolderSync } from "../src/backend/runners/folder-sync";
import { runnerVariables } from "../src/backend/runners/runner-environment";
import { RunnerFailure, RunnerRefused } from "../src/backend/runners/runner-failure";
import { RemoteFolder } from "../src/backend/runners/runner-link";
import { RunnerPaths, slashRoot } from "../src/backend/runners/runner-paths";
import { SyncFolder } from "../src/backend/runners/sync-folder";
import { copiesGitObject } from "../src/backend/runners/sync-plan";
import { noRepositories } from "../src/backend/runners/turn-files";
import {
  check,
  codexTurn,
  Lines,
  newLink,
  RUNNER_ID,
  type RunnerRole,
  report,
  run,
  runnerWorld,
  setLink,
  until,
  wait,
} from "./runner-e2e-world";
import { waitFor } from "./wait-for";

const SECRET = "sk-home-secret-value";
let enabled = true;
let role: RunnerRole = "owner";
const claudeDirectory = mkdtempSync(join(tmpdir(), "openbot-runner-claude-"));
const RUNNER_TOKEN = "runner-gateway-token";
writeFileSync(
  join(claudeDirectory, "settings.json"),
  JSON.stringify({
    env: { ANTHROPIC_BASE_URL: "https://gateway.example", ANTHROPIC_AUTH_TOKEN: RUNNER_TOKEN },
    theme: "dark",
  }),
);
const world = await runnerWorld("files", { enabled: () => enabled, role: () => role, claudeDirectory });

const gitIn = (directory: string, ...args: string[]) =>
  spawnSync("git", ["-C", directory, "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });

async function files(): Promise<void> {
  const { homeRoot, homeData, runnerRoot, host } = world;
  const link = newLink();
  const excluded = join(homeRoot, "Agents", "agent-ada", "private");
  const { store, service, computers } = await world.home(link, [excluded]);
  const workspace = join(homeRoot, "Agents", "agent-ada");
  const ada = { id: "agent-ada", workspacePath: workspace };
  const remoteRoot = join(runnerRoot, store.homeId);
  const remoteWorkspace = join(remoteRoot, "Agents", "agent-ada");
  const write = (base: string, path: string, text: string) => {
    mkdirSync(join(base, path, ".."), { recursive: true });
    writeFileSync(join(base, path), text);
  };
  const read = (base: string, path: string) =>
    statSync(join(base, path), { throwIfNoEntry: false })?.isFile() ? readFileSync(join(base, path), "utf8") : null;
  const ALL = () => ({ workspace: true, shared: true });
  const sync = (repositories = true) => run(service.syncAgent(ada, RUNNER_ID, repositories ? ALL : noRepositories));
  const recovered = (folder: string): string[] =>
    existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String) : [];

  write(workspace, "notes.md", "one");
  write(workspace, "deep/folder/plan.txt", "plan");
  write(workspace, "node_modules/pkg/index.js", "skip");
  write(workspace, "private/salary.txt", "secret");
  write(homeRoot, "Shared/brief.txt", "brief");
  write(homeRoot, "Shared/Data/agent-data.db", "sqlite");
  write(homeRoot, "Shared/Transfers/transfer-1/photo.txt", "photo");
  write(homeRoot, "Agents/agent-bob/bob.txt", "bob");
  symlinkSync("/etc", join(workspace, "etc-link"));

  await sync();
  check("the workspace and Shared reach the runner", read(remoteWorkspace, "deep/folder/plan.txt") === "plan");
  check("Shared files reach the runner", read(remoteRoot, "Shared/brief.txt") === "brief");
  check("the shared database stays at home", read(remoteRoot, "Shared/Data/agent-data.db") === null);
  check("excluded folders stay at home", read(remoteWorkspace, "private/salary.txt") === null);
  check(
    "node_modules and links stay at home",
    !existsSync(join(remoteWorkspace, "node_modules")) && !existsSync(join(remoteWorkspace, "etc-link")),
  );
  check("the workspace of another agent stays at home", !existsSync(join(remoteRoot, "Agents", "agent-bob")));

  write(remoteWorkspace, "report.docx", "from runner");
  write(remoteWorkspace, "notes.md", "two");
  await sync();
  check(
    "new and changed runner files come home",
    read(workspace, "report.docx") === "from runner" && read(workspace, "notes.md") === "two",
  );

  write(workspace, "notes.md", "home edit");
  write(remoteWorkspace, "notes.md", "runner edit");
  await sync();
  check(
    "a conflict keeps both versions on both sides",
    read(workspace, "notes.md") === "home edit" &&
      read(workspace, "notes (from Office PC).md") === "runner edit" &&
      read(remoteWorkspace, "notes.md") === "home edit",
    readdirSync(workspace),
  );

  rmSync(join(remoteWorkspace, "report.docx"));
  await sync();
  check(
    "a file deleted on the runner goes to recovery at home",
    read(workspace, "report.docx") === null &&
      recovered(join(homeData, "runner-recovery")).some((path) => path.endsWith("report.docx")),
  );

  rmSync(remoteWorkspace, { recursive: true });
  await sync();
  check(
    "a wiped runner folder deletes nothing at home",
    read(workspace, "deep/folder/plan.txt") === "plan" && read(remoteWorkspace, "deep/folder/plan.txt") === "plan",
  );

  write(workspace, "repo/.git/HEAD", "ref: main");
  write(workspace, "repo/.git/index", "a");
  await sync();
  write(remoteWorkspace, "repo/.git/index", "b");
  await sync(false);
  check("a repository waits for the end of the turn", read(workspace, "repo/.git/index") === "a");
  write(remoteWorkspace, "repo/.git/index.lock", "");
  const lockedAt = [await sync(), await sync()].map(([files]) => files?.incomplete);
  check("a locked repository is not copied", read(workspace, "repo/.git/index") === "a");
  check("a Git lock that stays is reported at the second copy", lockedAt.join() === "0,1", lockedAt);
  rmSync(join(remoteWorkspace, "repo/.git/index.lock"));
  await sync();
  check("a repository change comes home as a unit", read(workspace, "repo/.git/index") === "b");

  write(workspace, "swap/inside.txt", "inside");
  write(workspace, "turned", "file");
  await sync();
  rmSync(join(workspace, "swap"), { recursive: true });
  write(workspace, "swap", "now a file");
  rmSync(join(remoteWorkspace, "turned"));
  write(remoteWorkspace, "turned/inside.txt", "now a folder");
  await run(Effect.ignore(service.syncAgent(ada, RUNNER_ID, ALL)));
  check(
    "a folder that becomes a file, and a file that becomes a folder, arrive",
    read(remoteWorkspace, "swap") === "now a file" && read(workspace, "turned/inside.txt") === "now a folder",
  );

  for (const name of ["a", "b", "c", "d"]) write(remoteWorkspace, `repo/.git/objects/${name}`, `one ${name}`);
  write(remoteWorkspace, "repo/.git/HEAD", "ref: runner");
  const records = join(homeData, "runner-sync");
  const stopInTheMiddle = async (from: typeof service) => {
    const atCrash = new Map<string, Buffer>();
    let copies = 0;
    link.before = async (path) => {
      if (!path.endsWith("/files/read")) return;
      copies += 1;
      if (copies <= 2) return;
      for (const name of readdirSync(records)) atCrash.set(name, readFileSync(join(records, name)));
      throw new Error("The link is lost.");
    };
    await run(Effect.ignore(from.syncAgent(ada, RUNNER_ID, ALL)));
    link.before = null;
    for (const [name, record] of atCrash) writeFileSync(join(records, name), record);
  };
  await stopInTheMiddle(service);
  check("the copy of a repository stops in the middle", read(workspace, "repo/.git/HEAD") === "ref: main");
  write(remoteWorkspace, "repo/.git/objects/a", "two a");
  const { service: later } = await world.home(link, [excluded]);
  await run(later.syncAgent(ada, RUNNER_ID, ALL));
  check(
    "it continues in the same direction, so new commits of the runner stay",
    read(workspace, "repo/.git/HEAD") === "ref: runner" &&
      read(remoteWorkspace, "repo/.git/HEAD") === "ref: runner" &&
      read(workspace, "repo/.git/objects/a") === "two a",
    [
      read(workspace, "repo/.git/HEAD"),
      read(remoteWorkspace, "repo/.git/HEAD"),
      read(workspace, "repo/.git/objects/a"),
    ],
  );

  for (const name of ["a", "b", "c", "d"]) write(remoteWorkspace, `repo/.git/objects/${name}`, `new ${name}`);
  write(remoteWorkspace, "repo/.git/refs/heads/main", "runner-commit");
  await stopInTheMiddle(later);
  write(workspace, "repo/.git/objects/home-work", "home commit");
  write(workspace, "repo/.git/refs/heads/main", "home-commit");
  const { service: afterCommit } = await world.home(link, [excluded]);
  await run(afterCommit.syncAgent(ada, RUNNER_ID, ALL));
  check(
    "a commit at home during a stopped copy stays at home",
    read(workspace, "repo/.git/refs/heads/main") === "home-commit" &&
      read(workspace, "repo/.git/objects/home-work") === "home commit" &&
      read(remoteWorkspace, "repo/.git/refs/heads/main") === "home-commit",
    [read(workspace, "repo/.git/refs/heads/main"), read(remoteWorkspace, "repo/.git/refs/heads/main")],
  );

  for (const name of ["a", "b", "c", "d"]) write(remoteWorkspace, `repo/.git/objects/${name}`, `three ${name}`);
  await stopInTheMiddle(later);
  rmSync(remoteWorkspace, { recursive: true });
  const { service: afterWipe } = await world.home(link, [excluded]);
  await run(afterWipe.syncAgent(ada, RUNNER_ID, ALL));
  check(
    "a runner folder that is wiped after a stopped copy deletes no repository at home",
    read(workspace, "repo/.git/HEAD") === "ref: runner" && read(remoteWorkspace, "repo/.git/HEAD") === "ref: runner",
    [read(workspace, "repo/.git/HEAD"), read(remoteWorkspace, "repo/.git/HEAD")],
  );
  await sync();

  write(workspace, "aa-refused.txt", "refused");
  write(workspace, "bb-after.txt", "after");
  link.before = async (path, body) => {
    if (path.endsWith("/files/write") && JSON.stringify(body).includes("aa-refused.txt"))
      throw new RunnerRefused("The file name is not valid.");
  };
  const partly = await run(Effect.result(service.syncAgent(ada, RUNNER_ID, ALL)));
  link.before = null;
  check(
    "a file that cannot be written does not stop the other files",
    partly._tag === "Success" &&
      partly.success[0]?.unfinished === 1 &&
      read(remoteWorkspace, "bb-after.txt") === "after",
    partly,
  );
  await sync();
  check("the file arrives when it can be written", read(remoteWorkspace, "aa-refused.txt") === "refused");

  write(workspace, "tool.sh", "one");
  await sync();
  chmodSync(join(remoteWorkspace, "tool.sh"), 0o755);
  await sync();
  const isExecutable = (base: string) => (statSync(join(base, "tool.sh")).mode & 0o100) !== 0;
  check("a file that becomes executable on the runner is executable at home", isExecutable(workspace));
  write(workspace, "tool.sh", "two");
  await sync();
  check(
    "it stays executable after a change",
    read(remoteWorkspace, "tool.sh") === "two" && isExecutable(remoteWorkspace),
  );

  write(remoteWorkspace, "locked/draft.txt", "draft");
  chmodSync(join(remoteWorkspace, "locked"), 0o000);
  const laterPage = await run(
    computers.request(
      RUNNER_ID,
      RUNNER_ROUTES.listFiles,
      { homeId: store.homeId, folder: "Agents/agent-ada", after: "Agents/agent-ada/notes.md" },
      decodeRunnerListFilesAnswer,
    ),
  );
  chmodSync(join(remoteWorkspace, "locked"), 0o755);
  check(
    "a later page that lists the folder again names the files that it cannot read",
    laterPage.skipped.includes("Agents/agent-ada/locked"),
    laterPage.skipped,
  );

  write(workspace, "id_ed25519", "key");
  chmodSync(join(workspace, "id_ed25519"), 0o600);
  write(workspace, "open.txt", "open");
  chmodSync(join(workspace, "open.txt"), 0o664);
  await sync();
  const modeOf = (base: string, path: string) => (statSync(join(base, path)).mode & 0o777).toString(8);
  check("a private file stays private on the runner", modeOf(remoteWorkspace, "id_ed25519") === "600");
  write(remoteWorkspace, "id_ed25519", "new key");
  write(remoteWorkspace, "open.txt", "changed");
  await sync();
  check(
    "a change of the runner keeps the permissions at home",
    read(workspace, "id_ed25519") === "new key" &&
      modeOf(workspace, "id_ed25519") === "600" &&
      modeOf(workspace, "open.txt") === "664",
    [modeOf(workspace, "id_ed25519"), modeOf(workspace, "open.txt")],
  );

  const windowsRoot = join(world.root, "windows-home");
  const linuxRoot = join(world.root, "linux-runner");
  write(windowsRoot, "Agents/a/tool.sh", "one");
  write(linuxRoot, "Agents/a/tool.sh", "one");
  chmodSync(join(linuxRoot, "Agents/a/tool.sh"), 0o755);
  const windowsHome = Object.assign(new SyncFolder({ root: windowsRoot, recovery: join(world.root, "kept-1") }), {
    modes: false,
  });
  const linuxSide = new SyncFolder({ root: linuxRoot, recovery: join(world.root, "kept-2") });
  mkdirSync(join(linuxRoot, "Agents", "disk"), { recursive: true });
  const disk = await run(Effect.flip(linuxSide.read("Agents/disk", 0)));
  check("an error of the disk with no path concerns one file", disk.cause instanceof RunnerRefused, disk.cause);
  rmSync(join(linuxRoot, "Agents", "disk"), { recursive: true });
  const windowsSync = new FolderSync({ home: windowsHome, recordsDirectory: join(world.root, "windows-records") });
  const syncWindows = () =>
    run(
      windowsSync.sync({
        runner: { id: "linux", name: "Linux", side: linuxSide },
        folder: "Agents/a",
        repositories: () => true,
      }),
    );
  await syncWindows();
  write(windowsRoot, "Agents/a/tool.sh", "two");
  await syncWindows();
  check(
    "a change on a Windows home keeps a script of the runner executable",
    read(linuxRoot, "Agents/a/tool.sh") === "two" && isExecutable(join(linuxRoot, "Agents/a")),
  );

  write(workspace, "packed/.git/HEAD", "ref: main");
  write(workspace, "packed/.git/refs/heads/venv/fix", "commit");
  write(workspace, "packed/.git/objects/loose", "object");
  await sync();
  check(
    "a branch with the name of a skipped folder is copied",
    read(remoteWorkspace, "packed/.git/refs/heads/venv/fix") === "commit",
  );
  rmSync(join(remoteWorkspace, "packed/.git/objects/loose"));
  symlinkSync("/etc/hosts", join(remoteWorkspace, "packed/.git/objects/pack"));
  const packed = await run(service.syncAgent(ada, RUNNER_ID, ALL));
  check(
    "a repository with a file that cannot be copied stays as it is, and this is reported",
    read(workspace, "packed/.git/objects/loose") === "object" && packed[0]?.incomplete === 1,
    packed,
  );
  rmSync(join(remoteWorkspace, "packed"), { recursive: true });
  rmSync(join(workspace, "packed"), { recursive: true });
  await sync();

  const strange = new RemoteFolder(
    "home",
    {
      request: (_path: string, _body: unknown, decoder: (value: unknown) => never) =>
        Effect.sync(() =>
          decoder({
            files: ["Agents/agent-bob/new.txt", "Agents/agent-ada/new.txt"].map((path) => ({
              path,
              size: 1,
              hash: "a".repeat(64),
              executable: false,
            })),
            skipped: [],
            next: null,
          }),
        ),
    },
    true,
  );
  const listed = await run(strange.list("Agents/agent-ada"));
  check(
    "home takes only the files of the folder that it asked for",
    listed.files.map((file) => file.path).join() === "Agents/agent-ada/new.txt",
    listed.files,
  );

  write(remoteWorkspace, "notes.md", "newer on the runner");
  await run(service.fetchAgentFiles(ada, RUNNER_ID, "notes.md"));
  check(
    "another agent's request does not replace a newer file of the owner",
    read(remoteWorkspace, "notes.md") === "newer on the runner" &&
      read(workspace, "notes.md") === "newer on the runner",
  );

  const large = Buffer.alloc(3 * 1024 * 1024, "z").toString();
  write(workspace, "large.txt", large);
  await sync();
  check("a file of several pieces is the same", read(remoteWorkspace, "large.txt") === large);

  write(remoteWorkspace, "odd\\name.txt", "odd");
  write(remoteWorkspace, "beside-odd.txt", "beside");
  await run(Effect.ignore(service.syncAgent(ada, RUNNER_ID, ALL)));
  check("a file name with a backslash does not stop the copy", read(workspace, "beside-odd.txt") === "beside");

  const oldUpload = join(remoteWorkspace, ".0123456789abcdef.openbot-sync");
  const newUpload = join(remoteWorkspace, ".fedcba9876543210.openbot-sync");
  for (const path of [oldUpload, newUpload]) writeFileSync(path, "part");
  utimesSync(oldUpload, new Date(Date.now() - 2 * 60 * 60_000), new Date(Date.now() - 2 * 60 * 60_000));
  await sync();
  check("an old part of a broken copy is removed", !existsSync(oldUpload) && existsSync(newUpload));
  rmSync(newUpload, { force: true });
  rmSync(join(remoteWorkspace, "odd\\name.txt"));

  const launch = await run(service.launch(RUNNER_ID, "codex", ada));
  const settingsFile = join(homeData, "settings.json");
  writeFileSync(settingsFile, JSON.stringify({ allow: [`${workspace}/**`] }));
  const start = () => {
    const child = launch.launchProcess({
      command: launch.cli.executable,
      args: ["app-server", "--settings", settingsFile],
      cwd: workspace,
      env: {
        ...process.env,
        OPENAI_API_KEY: SECRET,
        HOME_ONLY_VALUE: SECRET,
        CLAUDE_CODE_OAUTH_TOKEN: SECRET,
        CLAUDE_CODE_ENABLE_TODO_TOOLS: "1",
      },
    });
    return { child, lines: new Lines(child) };
  };
  const long = launch.launchProcess({
    command: launch.cli.executable,
    args: ["app-server", "x".repeat(300_000)],
    cwd: workspace,
    env: {},
  });
  const refusal = await new Promise<string>((done) => long.once("error", (error) => done(error.message)));
  check("an argument that is too long has a clear problem", refusal.includes("too long"), refusal);
  const first = start();
  const hello = JSON.parse(await first.lines.until('"hello"'));
  check("the process runs in the runner workspace, shown with the home path", hello.cwd === workspace, hello.cwd);
  check("home secrets do not reach the runner", !JSON.stringify(hello).includes(SECRET));
  check(
    "the sent variables hold no token",
    !("CLAUDE_CODE_OAUTH_TOKEN" in hello.env) && hello.env.CLAUDE_CODE_ENABLE_TODO_TOOLS === "1",
  );
  check(
    "a settings file reaches the runner with runner paths",
    JSON.parse(hello.settings).allow[0] === `${workspace}/**`,
    hello.settings,
  );
  const launchFolders = () => readdirSync(join(remoteRoot, ".launch"));
  const foldersBefore = launchFolders().length;
  const badStart = await run(
    Effect.result(
      computers.request(
        RUNNER_ID,
        "/v1/runner/process/start",
        {
          homeId: store.homeId,
          homeRun: "other",
          processId: randomUUID(),
          provider: "claude",
          key: null,
          args: ["--settings", "{not json"],
          files: [],
          cwd: null,
          env: {},
        },
        (value) => value,
      ),
    ),
  );
  check(
    "a start that fails leaves no files on the runner",
    badStart._tag === "Failure" && launchFolders().length === foldersBefore,
    launchFolders(),
  );
  const received = JSON.parse(read(remoteWorkspace, "received.json") ?? "{}");
  check(
    "the runner process gets the paths of the runner",
    received.cwd === remoteWorkspace && received.settings?.allow[0] === `${remoteWorkspace}/**`,
    received,
  );
  check("Codex does not get the Claude sign-in", !JSON.stringify(received).includes(RUNNER_TOKEN));
  process.env.DISABLE_PROMPT_CACHING = "1";
  let sentVariables: unknown = null;
  link.before = async (path, body) => {
    if (path.endsWith("/process/start") && isDynamicRecord(body)) sentVariables = body.env;
  };
  const claudeLaunch = await run(service.launch(RUNNER_ID, "claude", ada));
  for (const [form, settings] of [
    ["a file", settingsFile],
    ["text", readFileSync(settingsFile, "utf8")],
  ] as const) {
    const claude = claudeLaunch.launchProcess({
      command: claudeLaunch.cli.executable,
      args: ["--session-id", randomUUID(), "--settings", settings],
      cwd: workspace,
      env: { DISABLE_PROMPT_CACHING: "1" },
    });
    const { env } = JSON.parse(await new Lines(claude).until('"hello"'));
    check(
      `a managed Claude gets the flags of OpenBot when home sends its settings as ${form}`,
      env.DISABLE_AUTOUPDATER === "1" && isDynamicRecord(sentVariables) && sentVariables.DISABLE_PROMPT_CACHING === "1",
      [env.DISABLE_AUTOUPDATER, sentVariables],
    );
    const got = JSON.parse(read(remoteWorkspace, "received.json") ?? "{}");
    check(
      `Claude uses the sign-in settings of the runner when home sends its settings as ${form}`,
      got.inline === false &&
        got.settings.env?.ANTHROPIC_AUTH_TOKEN === RUNNER_TOKEN &&
        got.settings.env.ANTHROPIC_BASE_URL === "https://gateway.example" &&
        got.settings.allow[0] === `${remoteWorkspace}/**` &&
        !("theme" in got.settings),
      got,
    );
    claude.kill("SIGKILL");
  }
  delete process.env.DISABLE_PROMPT_CACHING;
  link.before = null;
  rmSync(join(remoteWorkspace, "received.json"));
  check("a process with no turn does not hold updates of the runner", !host.busy);
  check("no local PID is shown for a remote process", first.child.pid === undefined);

  const turn = (...steps: DynamicRecord[]) => `${JSON.stringify(codexTurn("T1", "m", steps, 1))}\n`;
  write(workspace, "fresh.txt", "fresh");
  first.child.stdin.write(
    turn({ read: join(workspace, "fresh.txt") }, { write: { path: join(workspace, "answer.txt"), text: "42" } }),
  );
  const got = JSON.parse(await first.lines.until('"read"'));
  check(
    "a home file is on the runner before the turn",
    got.read === "fresh" && got.path === join(workspace, "fresh.txt"),
    got,
  );
  await first.lines.until("turn/completed");
  check("a result is at home when the turn completes", read(workspace, "answer.txt") === "42");

  first.child.stdin.write(turn({ read: join(homeRoot, "Shared/Transfers/transfer-1/photo.txt") }));
  check(
    "an attachment that the prompt names is on the runner",
    JSON.parse(await first.lines.until('"read"')).read === "photo",
  );
  await first.lines.until("turn/completed");

  write(homeRoot, "Shared/Transfers/transfer-2/late.txt", "late");
  let lostWrites = 0;
  link.before = async (path, body) => {
    if (lostWrites > 0 || !path.endsWith("/files/write") || !JSON.stringify(body).includes("late.txt")) return;
    lostWrites += 1;
    throw new Error("The link is lost.");
  };
  first.child.stdin.write(turn({ read: join(homeRoot, "Shared/Transfers/transfer-2/late.txt") }));
  const late = await until(() => read(remoteRoot, "Shared/Transfers/transfer-2/late.txt") === "late", 8_000);
  check("an attachment waits for a link that was lost", late && lostWrites === 1, lostWrites);
  link.before = null;
  await first.lines.until('"read"');
  await first.lines.until("turn/completed");
  write(homeRoot, "Shared/Transfers/transfer-3/refused.txt", "refused");
  link.before = async (path, body) => {
    if (path.endsWith("/files/write") && JSON.stringify(body).includes("refused.txt"))
      throw new RunnerRefused("The file name is not valid.");
  };
  first.child.stdin.write(turn({ say: join(homeRoot, "Shared/Transfers/transfer-3/refused.txt") }));
  await first.lines.until("turn/completed");
  const lostFile = service.syncOf("agent-ada", RUNNER_ID).problem;
  check(
    "an attachment that cannot reach the runner shows a problem",
    lostFile?.includes("refused.txt") === true,
    lostFile,
  );
  link.before = null;
  first.child.stdin.write(turn({ say: "next" }));
  await first.lines.until("turn/completed");
  check("the problem ends with the next message", service.syncOf("agent-ada", RUNNER_ID).problem === null);

  const loseOnce = (route: string, moment: "after" | "before") => {
    let lost = false;
    link[moment] = async (path: string) => {
      if (lost || !path.endsWith(route)) return;
      lost = true;
      throw new Error("The link is lost.");
    };
  };
  for (const [name, moment] of [
    ["asked", "before"],
    ["answered", "after"],
  ] as const) {
    write(workspace, "plan-now.txt", `plan ${name}`);
    loseOnce("/files/write", moment);
    first.child.stdin.write(turn({ read: join(workspace, "plan-now.txt") }));
    const seen = await first.lines.until('"read"');
    check(`an agent starts with the new file when the link is lost while it is ${name}`, seen.includes(`plan ${name}`));
    await first.lines.until("turn/completed");
    loseOnce("/files/read", moment);
    first.child.stdin.write(turn({ write: { path: join(workspace, "result.txt"), text: `result ${name}` } }));
    await first.lines.until("turn/completed");
    const result = read(workspace, "result.txt");
    check(
      `a result is home at the end of the turn when the link is lost while it is ${name}`,
      result === `result ${name}`,
    );
  }
  rmSync(join(workspace, "plan-now.txt"));
  loseOnce("/files/remove", "after");
  first.child.stdin.write(turn({ say: "removed" }));
  await first.lines.until("turn/completed");
  check(
    "a delete whose answer is lost is done once",
    read(remoteWorkspace, "plan-now.txt") === null && read(workspace, "plan-now.txt") === null,
  );
  link.before = null;
  link.after = null;

  write(homeRoot, "Shared/Transfers/generated/picture-1/one.txt", "one");
  write(homeRoot, "Shared/Transfers/generated/picture-2/two.txt", "two");
  first.child.stdin.write(turn({ read: join(homeRoot, "Shared/Transfers/generated/picture-1/one.txt") }));
  check("a generated file that a message names is on the runner", (await first.lines.until('"read"')).includes("one"));
  await first.lines.until("turn/completed");
  first.child.stdin.write(turn({ say: `See ${join(homeRoot, "Shared/Transfers/generated")}` }));
  await first.lines.until("turn/completed");
  check(
    "other generated files stay at home",
    read(remoteRoot, "Shared/Transfers/generated/picture-2/two.txt") === null &&
      read(remoteRoot, "Shared/Transfers/generated/picture-1/one.txt") === "one",
  );

  check(
    "the files of a running CLI are known",
    host.runningExecutables().join() === world.cli,
    host.runningExecutables(),
  );
  write(remoteWorkspace, "just-written.txt", "just written");
  const sameRunner = await run(
    Effect.result(service.fetchAgentFiles({ ...ada, runnerId: RUNNER_ID }, RUNNER_ID, "just-written.txt")),
  );
  check("a new file of an agent on the same runner is found", sameRunner._tag === "Success", sameRunner);

  const readOutput = host.read;
  let unexpected = 0;
  Object.assign(host, {
    read: (request: Parameters<typeof readOutput>[0]) => {
      unexpected += 1;
      return unexpected <= 2
        ? Effect.fail(new RunnerFailure({ cause: new Error("An unexpected error.") }))
        : readOutput(request);
    },
  });
  first.child.stdin.write(turn({ say: "ends the open request" }));
  await first.lines.until("turn/completed");
  await waitFor("the unexpected errors", () => unexpected > 2);
  first.child.stdin.write(turn({ say: "after the error" }));
  await first.lines.until("after the error");
  await first.lines.until("turn/completed");
  Object.assign(host, { read: readOutput });
  check("an unexpected error of the runner does not end the turn", unexpected > 2, unexpected);

  link.dropNext = 4;
  first.child.stdin.write(turn({ big: 5_000_000 }));
  const big = JSON.parse(await first.lines.until('"big"', 60_000));
  check("a lost link continues with no missing output", big.big.length === 5_000_000, big.big.length);
  await first.lines.until("turn/completed");

  const ended = new Promise<number | null>((done) => first.child.once("exit", done));
  first.child.stdin.write(turn({ crash: true }));
  check("the exit code comes home", (await ended) === 7);

  const second = start();
  await second.lines.until('"hello"');
  second.child.stdin.write(turn({ say: "works" }, { gate: join(homeRoot, "never") }));
  await second.lines.until("works");
  check("a running turn holds updates of the runner", host.busy);
  const killed = new Promise<void>((done) => second.child.once("close", () => done()));
  second.child.kill("SIGKILL");
  await killed;
  await waitFor("the runner process to end", () => !host.busy);
  check("a stop ends the runner process", true);

  let notices = 0;
  const stopNotices = service.onChanged(() => {
    notices += 1;
  });
  const third = start();
  await third.lines.until('"hello"');
  let listRefused = false;
  link.before = async (path) => {
    if (listRefused || !path.endsWith("/files/list")) return;
    listRefused = true;
    throw new RunnerRefused("The folder cannot be read.");
  };
  third.child.stdin.write(turn({ say: "no sync" }));
  await third.lines.until("no sync");
  check("a problem of the file copy is announced", notices > 0, service.syncOf(ada.id, RUNNER_ID));
  const announced = notices;
  await third.lines.until("turn/completed");
  check(
    "its end is announced too",
    notices > announced && service.syncOf(ada.id, RUNNER_ID).problem === null,
    service.syncOf(ada.id, RUNNER_ID),
  );
  stopNotices();
  third.child.kill("SIGKILL");

  write(workspace, "cc-refused.txt", "refused");
  link.before = async (path, body) => {
    if (path.endsWith("/files/write") && JSON.stringify(body).includes("cc-refused.txt"))
      throw new RunnerRefused("The file name is not valid.");
  };
  const fourth = start();
  await fourth.lines.until('"hello"');
  fourth.child.stdin.write(turn({ say: "partly" }));
  await fourth.lines.until("turn/completed");
  const unfinished = service.syncOf(ada.id, RUNNER_ID).problem;
  check("a file that does not arrive again and again is shown", unfinished?.includes("1") === true, unfinished);
  link.before = null;
  fourth.child.stdin.write(turn({ say: "all" }));
  await fourth.lines.until("turn/completed");
  check("the problem ends when it arrives", service.syncOf(ada.id, RUNNER_ID).problem === null);
  fourth.child.kill("SIGKILL");

  write(workspace, "linked/.git/HEAD", "ref: main");
  symlinkSync("/etc/hosts", join(workspace, "linked/.git/pack"));
  const fifth = start();
  await fifth.lines.until('"hello"');
  fifth.child.stdin.write(turn({ tool: join(workspace, "notes.md") }));
  const call = JSON.parse(await fifth.lines.until("item/tool/call"));
  const whileWorking = service.syncOf(ada.id, RUNNER_ID).problem;
  check(
    "a repository that cannot be copied is shown also after a copy without repositories",
    whileWorking?.includes("Git") === true,
    whileWorking,
  );
  rmSync(join(workspace, "linked"), { recursive: true });
  fifth.child.stdin.write(`${JSON.stringify({ id: call.id, result: {} })}\n`);
  await fifth.lines.until("turn/completed");
  check("the problem ends with the repository", service.syncOf(ada.id, RUNNER_ID).problem === null);

  const many = Array.from({ length: 30 }, (_, index) => `many/file-${String(index).padStart(2, "0")}.txt`);
  for (const path of many) write(workspace, path, "first");
  let written = 0;
  link.before = async (path) => {
    if (!path.endsWith("/files/write")) return;
    written += 1;
    if (written > 12) await new Promise(() => undefined);
  };
  fifth.child.stdin.write(turn({ say: "never sent" }));
  await waitFor("the copy to stop", () => written >= 16);
  const copying = service.syncOf(ada.id, RUNNER_ID).progress;
  const stopped = new Promise<void>((done) => fifth.child.once("close", () => done()));
  fifth.child.kill("SIGKILL");
  await stopped;
  const progressEnds = await until(() => service.syncOf(ada.id, RUNNER_ID).progress === null, 5_000);
  check("a copy that is stopped shows no progress", progressEnds && copying !== null, copying);
  link.before = null;
  const arrivedFile = many.find((path) => read(remoteWorkspace, path) === "first") ?? "";
  write(remoteWorkspace, arrivedFile, "newer");
  await sync();
  check(
    "a file that arrived before the stop is known",
    read(workspace, arrivedFile) === "newer" &&
      !readdirSync(join(workspace, "many")).some((name) => name.includes("from")),
    arrivedFile,
  );

  await sync();
  write(workspace, "repo/.git/index", "refreshed by git status");
  write(remoteWorkspace, "repo/.git/objects/runner-commit", "commit");
  write(remoteWorkspace, "repo/.git/HEAD", "ref: runner-commit");
  await sync();
  check(
    "a refreshed index at home does not discard a commit of the runner",
    read(workspace, "repo/.git/HEAD") === "ref: runner-commit" &&
      read(remoteWorkspace, "repo/.git/objects/runner-commit") === "commit",
    [read(workspace, "repo/.git/HEAD"), read(remoteWorkspace, "repo/.git/HEAD")],
  );

  rmSync(join(remoteWorkspace, "repo"), { recursive: true });
  write(workspace, "repo/.git/objects/home-commit", "commit");
  write(workspace, "repo/.git/HEAD", "ref: home");
  await sync();
  check(
    "a repository that the runner deleted keeps the new commits of home",
    read(workspace, "repo/.git/HEAD") === "ref: home" && read(workspace, "repo/.git/objects/home-commit") === "commit",
  );

  rmSync(remoteWorkspace, { recursive: true });
  let refilled = 0;
  link.before = async (path) => {
    if (!path.endsWith("/files/write")) return;
    refilled += 1;
    if (refilled > 6) throw new Error("The link is lost.");
  };
  await run(Effect.ignore(service.syncAgent(ada, RUNNER_ID, ALL)));
  link.before = null;
  await sync();
  check(
    "a stopped refill of a wiped runner folder deletes nothing at home",
    many.every((path) => read(workspace, path) !== null && read(remoteWorkspace, path) !== null),
    many.filter((path) => read(workspace, path) === null),
  );

  write(workspace, "pile.txt", "home one");
  await sync();
  write(workspace, "pile.txt", "home two");
  write(remoteWorkspace, "pile.txt", "runner two");
  link.before = async (path, body) => {
    if (path.endsWith("/files/write") && JSON.stringify(body).includes("pile.txt"))
      throw new RunnerRefused("The file is open.");
  };
  for (let round = 0; round < 3; round += 1) await sync();
  link.before = null;
  const piled = readdirSync(workspace).filter((name) => name.startsWith("pile (from"));
  check("a conflict that cannot end makes one copy", piled.length === 1, piled);
  await sync();
  check(
    "the conflict ends when the file can be replaced",
    read(remoteWorkspace, "pile.txt") === "home two" && read(workspace, piled[0] ?? "") === "runner two",
  );

  const git = (base: string, ...args: string[]) => gitIn(join(base, "real"), ...args);
  const subjects = (base: string) => git(base, "log", "--format=%s").stdout.trim().split("\n").join();
  mkdirSync(join(workspace, "real"));
  git(workspace, "init", "-q", "-b", "main");
  rmSync(join(workspace, "real/.git/hooks"), { recursive: true, force: true });
  for (const subject of ["one", "two"]) {
    write(workspace, `real/${subject}.txt`, subject);
    git(workspace, "add", ".");
    git(workspace, "commit", "-q", "-m", subject);
  }
  await sync();
  check("a Git repository works on the runner", subjects(remoteWorkspace) === "two,one", subjects(remoteWorkspace));
  write(remoteWorkspace, "real/three.txt", "three");
  git(remoteWorkspace, "add", ".");
  git(remoteWorkspace, "commit", "-q", "-m", "three");
  git(remoteWorkspace, "gc", "-q", "--prune=now");
  git(remoteWorkspace, "pack-refs", "--all", "--prune");
  link.before = async (path, body) => {
    if (path.endsWith("/files/read") && JSON.stringify(body).includes(".pack"))
      throw new RunnerRefused("The file cannot be read.");
  };
  await sync();
  link.before = null;
  check(
    "a repository keeps its state at home when a pack does not arrive",
    subjects(workspace) === "two,one" && git(workspace, "fsck", "--full").status === 0,
    [git(workspace, "count-objects", "-v").stdout, subjects(workspace)],
  );
  await sync();
  check(
    "a repository that Git packed works at home",
    subjects(workspace) === "three,two,one" && git(workspace, "fsck", "--full").status === 0,
    [git(workspace, "status").stderr, git(workspace, "fsck", "--full").stderr],
  );
  git(workspace, "gc", "-q", "--prune=now");
  rmSync(remoteWorkspace, { recursive: true });
  await sync();
  check("a first copy of a packed repository works", subjects(remoteWorkspace) === "three,two,one");
  rmSync(join(workspace, "real"), { recursive: true });
  await sync();
  check("a deleted repository leaves no folder", !existsSync(join(remoteWorkspace, "real")));

  const sharedFolder = join(homeRoot, "Shared");
  const movedShared = join(homeRoot, "Shared-data/OpenBot/Shared");
  write(sharedFolder, "team.txt", "before the move");
  await sync();
  mkdirSync(join(homeRoot, "Shared-data/OpenBot"), { recursive: true });
  renameSync(sharedFolder, movedShared);
  symlinkSync(movedShared, sharedFolder, "junction");
  write(remoteRoot, "Shared/team.txt", "from the runner");
  write(movedShared, "home.txt", "from home");
  await sync();
  check(
    "the Shared folder synchronizes when OpenBot moved it away from another app",
    read(movedShared, "team.txt") === "from the runner" && read(remoteRoot, "Shared/home.txt") === "from home",
    [read(movedShared, "team.txt"), read(remoteRoot, "Shared/home.txt")],
  );
  rmSync(sharedFolder);
  symlinkSync("/etc", sharedFolder);
  await run(Effect.ignore(service.syncAgent(ada, RUNNER_ID, ALL)));
  check(
    "a Shared folder that is a link to another place does not synchronize",
    !existsSync(join(remoteRoot, "Shared/hosts")) && read(remoteRoot, "Shared/team.txt") === "from the runner",
  );
  rmSync(sharedFolder);
  renameSync(movedShared, sharedFolder);
  rmSync(join(homeRoot, "Shared-data"), { recursive: true });
  await sync();

  const bob = { id: "agent-bob", workspacePath: join(homeRoot, "Agents", "agent-bob") };
  const fetched = await run(service.fetchAgentFiles(bob, RUNNER_ID, "bob.txt"));
  check(
    "a file of another agent goes to a folder that is not the workspace of that agent",
    fetched.copy &&
      read(remoteRoot, "Shared/Transfers/agent-files/agent-bob/bob.txt") === "bob" &&
      fetched.path === join(homeRoot, "Shared/Transfers/agent-files/agent-bob/bob.txt") &&
      !existsSync(join(remoteRoot, "Agents", "agent-bob")),
    fetched,
  );

  let letFirstSync = (): void => undefined;
  let firstWaits = false;
  link.before = async (path) => {
    if (firstWaits || !path.endsWith("/files/list")) return;
    firstWaits = true;
    await new Promise<void>((done) => {
      letFirstSync = done;
    });
  };
  const firstSync = sync();
  await waitFor("the first copy", () => firstWaits);
  let askedEarly = false;
  const secondSync = run(
    service.syncAgent(ada, RUNNER_ID, () => {
      askedEarly = true;
      return ALL();
    }),
  );
  await wait(200);
  const early = askedEarly;
  letFirstSync();
  await Promise.all([firstSync, secondSync]);
  link.before = null;
  check("a copy looks for other work only when its turn comes", !early && askedEarly);

  for (const name of ["aa-repo", "zz-repo"]) {
    write(workspace, `${name}/.git/HEAD`, "ref: main");
    write(workspace, `${name}/.git/config`, "first");
  }
  await sync();
  for (const name of ["1", "2", "3", "4"]) write(workspace, `aa-repo/.git/objects/${name}`, name);
  write(workspace, "aa-repo/.git/config", "home");
  let sentObjects = 0;
  link.before = async (path) => {
    if (!path.endsWith("/files/write")) return;
    sentObjects += 1;
    if (sentObjects > 2) throw new Error("The link is lost.");
  };
  await run(Effect.ignore(service.syncAgent(ada, RUNNER_ID, ALL)));
  write(remoteWorkspace, "aa-repo/.git/config", "runner");
  write(workspace, "zz-repo/.git/config", "later");
  link.before = async (path) => {
    if (path.endsWith("/files/remove")) throw new RunnerRefused("The file is open.");
  };
  const resumed = await run(Effect.result(service.syncAgent(ada, RUNNER_ID, ALL)));
  link.before = null;
  check(
    "a file that cannot be replaced in a resumed repository does not stop the next repository",
    resumed._tag === "Success" && read(remoteWorkspace, "zz-repo/.git/config") === "later",
    resumed,
  );
  await sync();
  check(
    "the resumed repository ends later",
    read(remoteWorkspace, "aa-repo/.git/config") === "home" && read(remoteWorkspace, "aa-repo/.git/objects/4") === "4",
  );

  write(workspace, "asked.txt", "asked");
  link.before = async (path, body) => {
    if (path.endsWith("/files/write") && JSON.stringify(body).includes("asked.txt"))
      throw new RunnerRefused("The file name is not valid.");
  };
  const notCopied = await run(Effect.result(service.fetchAgentFiles(ada, RUNNER_ID, "asked.txt")));
  const others = await run(Effect.result(service.fetchAgentFiles(ada, RUNNER_ID, "notes.md")));
  link.before = null;
  check(
    "a requested file that did not arrive gives an error, and another file does not",
    notCopied._tag === "Failure" && others._tag === "Success",
    [notCopied._tag, others._tag],
  );

  role = "admin";
  const refused = await run(Effect.result(service.syncAgent(ada, RUNNER_ID, noRepositories)));
  check("only the owner can use a runner", refused._tag === "Failure");
  role = "owner";
  enabled = false;
  const offList = await run(
    Effect.result(
      computers.request(
        RUNNER_ID,
        "/v1/runner/files/list",
        { homeId: store.homeId, folder: "Shared", after: null },
        (value) => value,
      ),
    ),
  );
  check("a runner that is off refuses", offList._tag === "Failure");
  const offStart = Date.now();
  const whileOff = start();
  const offError = await new Promise<string>((done) => whileOff.child.once("error", (error) => done(error.message)));
  check(
    "a start on a runner that is off fails at once",
    offError.includes("added computers") && Date.now() - offStart < 3_000,
    offError,
  );
  enabled = true;
  const folderRead = await run(
    Effect.result(
      computers.request(
        RUNNER_ID,
        "/v1/runner/files/read",
        { homeId: store.homeId, path: "Agents", offset: 0 },
        (value) => value,
      ),
    ),
  );
  check("a folder is not readable as a file", folderRead._tag === "Failure");
  let badPath = false;
  try {
    RUNNER_CODECS.get("/v1/runner/files/read")?.request({ homeId: store.homeId, path: "../../etc/passwd", offset: 0 });
  } catch {
    badPath = true;
  }
  check("a path outside the folder is refused", badPath);
  symlinkSync("/etc", join(remoteWorkspace, "link"));
  const linked = await run(
    Effect.result(
      computers.request(
        RUNNER_ID,
        "/v1/runner/files/read",
        { homeId: store.homeId, path: "Agents/agent-ada/link/hosts", offset: 0 },
        (value) => value,
      ),
    ),
  );
  check("a path through a link is refused", linked._tag === "Failure");
  setLink(link, false);
  const offline = await run(Effect.result(service.launch(RUNNER_ID, "codex", ada)));
  check(
    "an offline runner gives a clear error",
    offline._tag === "Failure" && String(offline.failure.cause).includes("Office PC is offline"),
  );

  const windows = new RunnerPaths(
    { root: "/Users/ada/OpenBot", platform: "darwin" },
    { root: "C:\\Users\\ada\\OpenBot\\Runner\\h1", platform: "win32" },
  );
  const sent = windows.lineToRunner(
    JSON.stringify({ cwd: "/Users/ada/OpenBot/Agents/a", other: "/Users/ada/OpenBot2/x" }),
  );
  check(
    "paths change to a Windows runner",
    JSON.parse(sent).cwd === "C:/Users/ada/OpenBot/Runner/h1/Agents/a" &&
      JSON.parse(sent).other === "/Users/ada/OpenBot2/x",
    sent,
  );
  const windowsHomeRoot = { root: "C:\\Users\\ada\\OpenBot", platform: "win32" } as const;
  const toWindows = new RunnerPaths(windowsHomeRoot, { root: "/srv/OpenBot/Runner/h1", platform: "linux" });
  const toolCall = toWindows.lineToHome(JSON.stringify({ sourcePath: "/srv/OpenBot/Runner/h1/Agents/a/site" }));
  check(
    "a tool call shows the Windows home folder with slashes",
    toolCall.includes(slashRoot(windowsHomeRoot)),
    toolCall,
  );
  const twice = windows.toHome(
    "[C:\\Users\\ada\\OpenBot\\Runner\\h1\\x.md](C:\\Users\\ada\\OpenBot\\Runner\\h1\\x.md)",
  );
  check(
    "two Windows paths side by side change one time each",
    twice === "[/Users/ada/OpenBot/x.md](/Users/ada/OpenBot/x.md)",
    twice,
  );
  const objectAt = (path: string) =>
    copiesGitObject({
      kind: "copy",
      to: "home",
      file: { path: `Agents/a/repo/.git/${path}`, size: 1, hash: "a", executable: false },
      over: null,
    });
  check(
    "a branch with the name of the object folder is not a Git object",
    ["objects/ab/cd", "modules/lib/objects/ab/cd", "lfs/objects/ab/cd"].every(objectAt) &&
      !["refs/heads/objects/x", "logs/refs/heads/objects/x", "modules/lib/refs/heads/objects/x"].some(objectAt),
  );
  const spaced = "C:\\Users\\ada\\OpenBot\\Runner\\h1\\Shared\\Q3 Reports\\May sales.xlsx";
  check(
    "a Windows path with spaces changes to its end",
    windows.toHome(spaced) === "/Users/ada/OpenBot/Shared/Q3 Reports/May sales.xlsx",
    windows.toHome(spaced),
  );
  check(
    "a quoted Windows path in a text changes to its closing quote",
    windows.toHome(`Open "${spaced}" or D:\\other\\file`) ===
      'Open "/Users/ada/OpenBot/Shared/Q3 Reports/May sales.xlsx" or D:\\other\\file',
    windows.toHome(`Open "${spaced}" or D:\\other\\file`),
  );
  const back = windows.lineToHome(JSON.stringify({ path: "C:\\Users\\ada\\OpenBot\\Runner\\h1\\Agents\\a\\b.txt" }));
  check("paths change back from a Windows runner", JSON.parse(back).path === "/Users/ada/OpenBot/Agents/a/b.txt", back);
  check(
    "the sent variables hold the settings of the CLI, with no secrets and folders",
    Object.keys(
      runnerVariables({
        ANTHROPIC_API_KEY: "x",
        CLAUDE_CONFIG_DIR: "/x",
        CLAUDE_CODE_OAUTH_TOKEN: "x",
        DISABLE_AUTOUPDATER: "1",
        MCP_CONNECTION_NONBLOCKING: "0",
      }),
    ).join() === "DISABLE_AUTOUPDATER,MCP_CONNECTION_NONBLOCKING",
  );
}

async function looks(): Promise<void> {
  const { store, service } = await world.home(newLink());
  const [home, runner] = service.looks();
  const picture = "data:image/webp;base64,UklGRg==";
  await run(store.setLook(decodeSaveRunnerLook({ id: HOME_COMPUTER, name: null, icon: picture })));
  await run(store.setLook(decodeSaveRunnerLook({ id: RUNNER_ID, name: "  Big\n  box ", icon: "gamepad" })));
  const { service: later, store: laterStore } = await world.home(newLink());
  const states = await run(later.states());
  check(
    "a computer keeps its new name and icon after a restart",
    later.name(RUNNER_ID) === "Big box" &&
      states.find(({ id }) => id === RUNNER_ID)?.name === "Big box" &&
      later.looks()[1]?.icon === "gamepad" &&
      later.looks()[0]?.icon === picture,
    later.looks(),
  );
  check(
    "the original names stay known",
    later.looks()[0]?.originalName === home?.originalName && later.looks()[1]?.originalName === runner?.originalName,
    later.looks(),
  );
  check("the owner's apps can read the names and icons", decodeRunnerLooks({ looks: later.looks() }).looks.length > 1);
  await run(laterStore.setLook({ id: RUNNER_ID, name: null, icon: null }));
  check("an empty name gives the original name", later.name(RUNNER_ID) === runner?.originalName, later.looks());
  const refused = [
    "rocket",
    "https://example.com/a.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    'data:image/png;base64,"onerror=',
    `data:image/png;base64,${"A".repeat(40_000)}`,
  ].filter((icon) => {
    try {
      decodeSaveRunnerLook({ id: RUNNER_ID, name: null, icon });
      return false;
    } catch {
      return true;
    }
  });
  check("only a known icon or a small picture is accepted", refused.length === 5, refused);
}

async function bigFiles(): Promise<void> {
  const { homeRoot, runnerRoot } = world;
  const link = newLink();
  const { store, service } = await world.home(link);
  const cleo = { id: "agent-cleo", workspacePath: join(homeRoot, "Agents", "agent-cleo"), runnerId: RUNNER_ID };
  const away = join(runnerRoot, store.homeId);
  const [here, there] = [cleo.workspacePath, join(away, "Agents", "agent-cleo")];
  const MB = 1024 * 1024;
  const big = (letter: string, size = 21) => letter.repeat(size * MB);
  const sync = () => run(service.syncAgent(cleo, RUNNER_ID, () => ({ workspace: true, shared: true })));
  const marker = (path: string) => `${path}.not-copied`;
  const text = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
  mkdirSync(join(here, "media"), { recursive: true });
  mkdirSync(join(here, "app", ".git"), { recursive: true });
  writeFileSync(join(here, "notes.md"), "notes");
  writeFileSync(join(here, "media", "film.mp4"), big("f"));
  writeFileSync(join(here, "app", ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(here, "app", "model.bin"), big("m"));
  writeFileSync(join(homeRoot, "Shared", "archive.zip"), big("z"));
  await sync();
  const film = join(there, "media", "film.mp4");
  check(
    "a big file is not copied, and a marker in its place says how to get it",
    !existsSync(film) && text(marker(film))?.includes('read_agent with {"path": "media/film.mp4"}') === true,
    text(marker(film)),
  );
  check(
    "a big file in the shared folder has a marker too",
    text(marker(join(away, "Shared", "archive.zip")))?.includes('"Shared/archive.zip"') === true,
  );
  check("a big file of a Git project is copied", existsSync(join(there, "app", "model.bin")));
  const waiting = await run(service.notCopied(cleo, RUNNER_ID));
  const listed = waiting.map(({ path }) => path);
  const told = bigFilesTurnNote(waiting);
  check(
    "the agent is told the name and size of each big file",
    listed.join() === "media/film.mp4,Shared/archive.zip" && listed.every((path) => told.includes(`"${path}" (21 MB)`)),
    listed,
  );
  await sync();
  check(
    "a marker never comes home",
    !existsSync(marker(join(here, "media", "film.mp4"))) && existsSync(join(here, "media", "film.mp4")),
  );
  rmSync(marker(film));
  await sync();
  check(
    "a deleted marker comes back, and the file stays",
    existsSync(marker(film)) && existsSync(join(here, "media", "film.mp4")),
  );
  const got = await run(service.fetchAgentFiles(cleo, RUNNER_ID, "media/film.mp4.not-copied"));
  check(
    "an agent gets its big file at its usual place",
    got.arriving === null &&
      got.path === join(here, "media", "film.mp4") &&
      text(film) === big("f") &&
      !existsSync(marker(film)),
    got,
  );
  writeFileSync(join(here, "clip.bin"), big("c"));
  await sync();
  await run(service.fetchAgentFiles(cleo, RUNNER_ID, "clip.bin"));
  rmSync(join(there, "clip.bin"));
  await sync();
  check(
    "a big file deleted on the runner leaves home and gets no marker",
    !existsSync(join(here, "clip.bin")) && !existsSync(marker(join(there, "clip.bin"))),
  );
  const shared = join(homeRoot, "Shared", "archive.zip");
  let copies = 0;
  link.before = async (path, body) => {
    if (
      path === RUNNER_ROUTES.writeFile &&
      isDynamicRecord(body) &&
      body.path === "Shared/archive.zip" &&
      body.offset === 0
    )
      copies += 1;
  };
  await Promise.all([1, 2].map(() => run(service.fetchAgentFiles(cleo, RUNNER_ID, shared))));
  link.before = null;
  check(
    "two requests for one shared file bring it one time",
    copies === 1 && text(join(away, "Shared", "archive.zip")) === big("z"),
    copies,
  );
  writeFileSync(film, big("n"));
  await sync();
  check("a change to a fetched file comes home", text(join(here, "media", "film.mp4")) === big("n"));
  writeFileSync(join(there, "huge.bin"), big("h", 101));
  const [workspace] = await sync();
  check(
    "a new file over 100 MB stays on the runner, and OpenBot knows it",
    workspace?.tooLarge.join() === "Agents/agent-cleo/huge.bin" && !existsSync(join(here, "huge.bin")),
    workspace,
  );
  rmSync(join(there, "huge.bin"));
  writeFileSync(join(here, "movie.mkv"), big("k", 101));
  await sync();
  const before = existsSync(marker(join(there, "movie.mkv")));
  await run(service.fetchAgentFiles(cleo, RUNNER_ID, "movie.mkv"));
  check(
    "a file over 100 MB has a marker and can be fetched",
    before && text(join(there, "movie.mkv")) === big("k", 101),
  );
  writeFileSync(join(here, "gone.bin"), big("g"));
  await sync();
  rmSync(join(here, "gone.bin"));
  await sync();
  check("a file deleted at home takes its marker with it", !existsSync(marker(join(there, "gone.bin"))));
}

async function twoRunners(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "openbot-two-runners-"));
  const place = (name: string) => {
    const files = join(root, name, "files");
    mkdirSync(join(files, "Shared"), { recursive: true });
    return { name, files, folder: new SyncFolder({ root: files, recovery: join(root, name, "recovery") }) };
  };
  const [home, first, second] = [place("home"), place("first"), place("second")];
  const engine = new FolderSync({ home: home.folder, recordsDirectory: join(root, "records") });
  const sync = ({ name, folder }: typeof first) =>
    run(engine.sync({ runner: { id: name, name, side: folder }, folder: "Shared", repositories: () => true }));
  const together = async (times: number) => {
    for (let time = 0; time < times; time += 1) await Promise.all([sync(first), sync(second)]);
  };
  const kept = () => {
    const found = spawnSync("grep", ["-rhoE", "^(first|second)-[0-9]+-[0-9]+", root], { encoding: "utf8" });
    return new Set(found.stdout.split("\n").filter(Boolean));
  };
  const lost: string[] = [];
  for (let round = 0; round < 12; round += 1) {
    const written: string[] = [];
    for (let file = 0; file < 8; file += 1)
      for (const runner of [first, second]) {
        const version = `${runner.name}-${round}-${file}`;
        writeFileSync(join(runner.files, "Shared", `${file}.txt`), `${version}\n${"x".repeat(file * 200_000)}`);
        written.push(version);
      }
    await together(3);
    const versions = kept();
    lost.push(...written.filter((version) => !versions.has(version)));
  }
  check("two runners that change the same files at the same time lose no version", lost.length === 0, lost);

  const git = (runner: typeof first, ...args: string[]) => {
    const done = gitIn(join(runner.files, "Shared", "repo"), ...args);
    return { ok: done.status === 0, text: done.stdout.trim() };
  };
  mkdirSync(join(home.files, "Shared", "repo"));
  git(home, "init", "-q");
  writeFileSync(join(home.files, "Shared", "repo", "start.txt"), "start");
  git(home, "add", ".");
  git(home, "commit", "-qm", "start");
  await together(2);
  const broken: string[] = [];
  for (let round = 0; round < 6; round += 1) {
    const commits: string[] = [];
    for (const runner of [first, second]) {
      writeFileSync(join(runner.files, "Shared", "repo", `${runner.name}-${round}.txt`), String(round));
      git(runner, "add", ".");
      git(runner, "commit", "-qm", `${runner.name} ${round}`);
      commits.push(git(runner, "rev-parse", "HEAD").text);
    }
    await together(3);
    if (git(home, "diff", "--cached", "--name-only").text !== "") broken.push(`${round}: the index is not of HEAD`);
    for (const each of [home, first, second])
      if (
        !git(each, "fsck", "--full").ok ||
        git(each, "rev-parse", "HEAD").text !== git(home, "rev-parse", "HEAD").text
      )
        broken.push(`${round}: ${each.name}`);
    for (const commit of commits) {
      const object = `*/objects/${commit.slice(0, 2)}/${commit.slice(2)}`;
      if (spawnSync("find", [root, "-path", object], { encoding: "utf8" }).stdout === "")
        broken.push(`${round}: ${commit}`);
    }
  }
  check("two runners that commit to one repository at the same time never mix it", broken.length === 0, broken);
  rmSync(root, { recursive: true, force: true });
}

await files().catch((error: unknown) => check("files finishes", false, String(error)));
await bigFiles().catch((error: unknown) => check("big files finishes", false, String(error)));
await twoRunners().catch((error: unknown) => check("two runners finishes", false, String(error)));
await looks().catch((error: unknown) => check("looks finishes", false, String(error)));
await world.close();
rmSync(claudeDirectory, { recursive: true });
report("files");
