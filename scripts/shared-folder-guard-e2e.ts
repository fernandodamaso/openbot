import assert from "node:assert/strict";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  confinedReadsAllowed,
  confinedWritesAllowed,
  providerWorkspace,
  workspaceExcludedFolders,
  workspaceWritableRoots,
} from "../src/backend/agent/workspace-sandbox";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { SharedFolderGuard } from "../src/backend/shared-folder-guard";
import { waitFor } from "./wait-for";

const base = realpathSync(mkdtempSync(join(tmpdir(), "openbot-shared-folder-")));
const linux = process.platform === "linux";
const OTHER_APP_NAME = linux ? "Shared" : "shared";
const DEPLOYMENT = ".openbot-deployment";
const MOVED = join("Shared-data", "OpenBot", "Shared");

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const isLink = (path: string) => entry(path)?.isSymbolicLink() === true;

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function computer(name: string, otherApp = true) {
  const root = join(base, name, "OpenBot");
  const shared = join(root, "Shared");
  const previous = join(root, ".openbot-previous");
  const aside = join(previous, "shared");
  const taken = join(root, OTHER_APP_NAME);
  let guard: SharedFolderGuard | null = null;
  put(join(shared, "report.md"), "user file");
  put(join(shared, "Data", "agent-data.db"), "tables");
  put(join(shared, "Transfers", "t1", "old.png"), "old picture");
  if (linux) symlinkSync(root, root.replace(/OpenBot$/, "OPENBOT"));
  const installOtherApp = () => {
    put(join(root, DEPLOYMENT), "{}");
    if (linux) linkSync(join(root, DEPLOYMENT), join(root, DEPLOYMENT.toUpperCase()));
  };
  if (otherApp) installOtherApp();
  return {
    installOtherApp,
    root,
    shared,
    previous,
    aside,
    open() {
      guard = new SharedFolderGuard(shared);
      guard.start();
      mkdirSync(join(shared, "Transfers"), { recursive: true });
    },
    close() {
      guard?.stop();
      guard = null;
    },
    setAside() {
      mkdirSync(previous);
      renameSync(taken, aside);
    },
    succeed() {
      rmSync(previous, { recursive: true, force: true });
    },
    undo() {
      if (entry(aside)) {
        if (entry(taken)) rmSync(taken, { recursive: true });
        renameSync(aside, taken);
      }
      rmSync(previous, { recursive: true, force: true });
    },
    linkIsBack: () => waitFor("the link to come back", () => isLink(shared) && !entry(aside), 5_000, 5),
    assertKept() {
      assert.equal(read(join(shared, "report.md")), "user file");
      assert.equal(read(join(shared, "Data", "agent-data.db")), "tables");
      assert.equal(read(join(shared, "Transfers", "t1", "old.png")), "old picture");
    },
  };
}

const cases: [string, () => Promise<void> | void][] = [];

for (const end of ["succeed", "undo"] as const) {
  cases.push(
    [
      `OpenBot open, update: ${end}`,
      async () => {
        const pc = computer(`open-${end}`);
        pc.open();
        pc.setAside();
        await pc.linkIsBack();
        pc[end]();
        pc.close();
        pc.assertKept();
      },
    ],
    [
      `the other app is installed while OpenBot runs, update: ${end}`,
      async () => {
        const pc = computer(`installed-${end}`, false);
        pc.open();
        assert.ok(entry(pc.shared)?.isDirectory());
        pc.installOtherApp();
        await pc.linkIsBack();
        pc.setAside();
        await pc.linkIsBack();
        pc[end]();
        pc.close();
        pc.assertKept();
      },
    ],
    [
      `OpenBot closed, update: ${end}`,
      () => {
        const pc = computer(`closed-${end}`);
        pc.open();
        pc.close();
        pc.setAside();
        pc[end]();
        pc.open();
        pc.close();
        pc.assertKept();
      },
    ],
    [
      `OpenBot starts in the middle, update: ${end}`,
      () => {
        const pc = computer(`middle-${end}`);
        pc.open();
        pc.close();
        pc.setAside();
        pc.open();
        pc[end]();
        pc.close();
        pc.assertKept();
      },
    ],
    [
      `first start with the guard in the middle, update: ${end}`,
      () => {
        const pc = computer(`first-middle-${end}`);
        pc.setAside();
        pc.open();
        pc[end]();
        pc.close();
        pc.assertKept();
      },
    ],
  );
}

cases.push(
  [
    "a new Shared folder joins the first one and overwrites nothing",
    () => {
      const pc = computer("second");
      pc.open();
      pc.close();
      pc.setAside();
      put(join(pc.shared, "report.md"), "newer");
      put(join(pc.shared, "Transfers", "t2", "new.png"), "new picture");
      put(join(pc.shared, "Data", "agent-data.db"), "new tables");
      put(join(pc.shared, "Data", "agent-data.db-wal"), "new log");
      pc.open();
      pc.succeed();
      pc.close();
      pc.assertKept();
      assert.equal(read(join(pc.shared, "Transfers", "t2", "new.png")), "new picture");
      const [stamp] = readdirSync(join(pc.shared, "Recovered files"));
      assert.ok(stamp);
      const recovered = join(pc.shared, "Recovered files", stamp);
      assert.equal(read(join(recovered, "report.md")), "newer");
      assert.equal(read(join(recovered, "Data", "agent-data.db")), "new tables");
      assert.equal(read(join(recovered, "Data", "agent-data.db-wal")), "new log");
      assert.equal(entry(join(pc.shared, "Data", "agent-data.db-wal")), undefined);
      assert.deepEqual(readdirSync(join(pc.root, "Shared-data")), ["OpenBot"]);
    },
  ],
  [
    "the first start keeps the old folder when a new Shared is there and the update is not complete",
    () => {
      const pc = computer("first-both");
      pc.setAside();
      put(join(pc.shared, "Transfers", "t2", "new.png"), "new picture");
      put(join(pc.shared, "Data", "agent-data.db"), "new tables");
      pc.open();
      pc.succeed();
      pc.close();
      pc.assertKept();
      assert.equal(read(join(pc.shared, "Transfers", "t2", "new.png")), "new picture");
    },
  ],
  [
    "the first start on a new computer also protects the files",
    async () => {
      const pc = computer("new", false);
      rmSync(pc.root, { recursive: true });
      pc.open();
      put(join(pc.shared, "report.md"), "user file");
      pc.installOtherApp();
      await pc.linkIsBack();
      pc.setAside();
      await pc.linkIsBack();
      pc.succeed();
      pc.close();
      assert.equal(read(join(pc.shared, "report.md")), "user file");
    },
  ],
  [
    "a move while OpenBot runs changes the folders that a limited agent process gets",
    async () => {
      const pc = computer("process", false);
      const agent = { id: "a1", access: "workspace" as const, workspacePath: join(pc.root, "Agents", "a1") };
      pc.open();
      assert.deepEqual(workspaceWritableRoots(agent, pc.shared), [agent.workspacePath, pc.shared]);
      pc.installOtherApp();
      await pc.linkIsBack();
      pc.close();
      assert.deepEqual(workspaceWritableRoots(agent, pc.shared), [
        agent.workspacePath,
        pc.shared,
        join(pc.root, MOVED),
      ]);
      const forClaude = await runCauseEffect(providerWorkspace(agent, "claude", pc.shared, []));
      assert.equal(forClaude.sharedRoot, pc.shared);
      assert.deepEqual(forClaude.addedFolders, []);
    },
  ],
  [
    "a relative link from Shared to a folder beside it still works",
    () => {
      const pc = computer("relative");
      put(join(pc.root, "Agents", "a1", "out.txt"), "agent file");
      if (process.platform !== "win32") symlinkSync("../Agents/a1/out.txt", join(pc.shared, "out.txt"));
      const beside = join(pc.root, MOVED, "..", "Agents", "a1", "out.txt");
      pc.open();
      pc.close();
      assert.equal(read(beside), "agent file");
      if (process.platform !== "win32") assert.equal(read(join(pc.shared, "out.txt")), "agent file");
      rmSync(join(pc.root, "Shared-data"), { recursive: true });
      assert.equal(read(join(pc.root, "Agents", "a1", "out.txt")), "agent file");
    },
  ],
  [
    "an interrupted merge does not put a new database log beside the first database",
    () => {
      const pc = computer("merge-stopped");
      pc.open();
      pc.close();
      put(join(pc.root, "Shared-data", "found-1", "Data", "agent-data.db-wal"), "new log");
      const recovered = join(pc.shared, "Recovered files", "1", "Data");
      put(join(recovered, "agent-data.db"), "new tables");
      pc.open();
      pc.close();
      pc.assertKept();
      assert.equal(entry(join(pc.shared, "Data", "agent-data.db-wal")), undefined);
      assert.equal(read(join(recovered, "agent-data.db-wal")), "new log");
    },
  ],
  [
    "a stop between the move and the link, and a deleted target, do not stop the start",
    () => {
      const pc = computer("stopped");
      mkdirSync(dirname(join(pc.root, MOVED)), { recursive: true });
      renameSync(pc.shared, join(pc.root, MOVED));
      pc.open();
      pc.close();
      pc.assertKept();
      rmSync(join(pc.root, "Shared-data"), { recursive: true });
      pc.open();
      pc.close();
      assert.ok(existsSync(join(pc.shared, "Transfers")));
    },
  ],
  [
    "nothing changes without the other app, or when Shared is a link of the user",
    () => {
      const alone = computer("alone", false);
      alone.open();
      alone.close();
      assert.ok(entry(alone.shared)?.isDirectory());
      assert.equal(entry(join(alone.root, "Shared-data")), undefined);
      const own = computer("own-link");
      const drive = join(base, "drive");
      renameSync(own.shared, drive);
      symlinkSync(drive, own.shared, "junction");
      own.open();
      own.close();
      own.assertKept();
      assert.equal(entry(join(own.root, "Shared-data")), undefined);
    },
  ],
  [
    "an agent with Workspace only has the same limits under both names",
    () => {
      const pc = computer("limits");
      mkdirSync(join(pc.shared, "private"));
      const agent = {
        id: "a1",
        access: "workspace" as const,
        workspacePath: join(pc.root, "Agents", "a1"),
        excludedFolders: [join(pc.shared, "private")],
      };
      const moved = join(pc.root, MOVED);
      const allowed = (path: string) => [
        confinedWritesAllowed(agent, pc.shared, [path]),
        confinedReadsAllowed(agent, pc.shared, [path]),
      ];
      assert.deepEqual(allowed(join(moved, "report.md")), [false, false]);
      pc.open();
      pc.close();
      for (const folder of [pc.shared, moved]) {
        assert.deepEqual(allowed(join(folder, "report.md")), [true, true]);
        assert.deepEqual(allowed(join(folder, "private", "x.md")), [false, false]);
        assert.ok(workspaceExcludedFolders(agent).includes(join(folder, "private")));
      }
      assert.deepEqual(allowed(join(pc.root, "Shared-data", "x.md")), [false, false]);
      assert.deepEqual(allowed(join(moved, "..", "x.md")), [false, false]);
    },
  ],
);

let failed = 0;
try {
  for (const [name, run] of cases) {
    try {
      await run();
      process.stdout.write(`PASS ${name}\n`);
    } catch (error) {
      failed += 1;
      process.stdout.write(`FAIL ${name} ${error instanceof Error ? error.stack : String(error)}\n`);
    }
  }
} finally {
  rmSync(base, { recursive: true, force: true });
}
process.stdout.write(`${cases.length - failed} of ${cases.length} passed on ${process.platform}\n`);
if (failed) process.exitCode = 1;
