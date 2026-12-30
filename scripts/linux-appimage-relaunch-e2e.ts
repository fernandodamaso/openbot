import assert from "node:assert/strict";
import { type ChildProcess, type StdioOptions, spawn } from "node:child_process";
import { existsSync, readlinkSync, realpathSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";
import { Schema } from "effect";
import { AppImageUpdater } from "electron-updater";
import { appImageLauncherPath } from "../src/main/linux-appimage-launcher";
import { resolveOwnAppImageMount, startOutsideOwnMount } from "../src/main/linux-appimage-relaunch";
import {
  handleAppImageFilenameUpdated,
  preservedAppImageLaunchArgs,
  startingOutsideOwnMount,
} from "../src/main/update-service";

const logger = createOpenBotLogger("linux-appimage-relaunch-e2e");
const REPO_ROOT = resolve(import.meta.dirname, "..");

const ChildProbeResultSchema = Schema.Struct({
  startedAtMs: Schema.Number,
  parentExitedBeforeStart: Schema.Boolean,
  parentExitTimestampMs: Schema.NullOr(Schema.Number),
  parentAliveAtChildStart: Schema.Boolean,
  cwd: Schema.String,
  args: Schema.Array(Schema.String),
  env: Schema.Struct({
    PATH: Schema.optionalKey(Schema.String),
    LD_LIBRARY_PATH: Schema.optionalKey(Schema.String),
    XDG_DATA_DIRS: Schema.optionalKey(Schema.String),
    APPDIR: Schema.optionalKey(Schema.String),
    KEEP_VAR: Schema.optionalKey(Schema.String),
    APPIMAGE_SILENT_INSTALL: Schema.optionalKey(Schema.String),
  }),
});

type ChildProbeResult = typeof ChildProbeResultSchema.Type;
const decodeChildProbeResult = Schema.decodeUnknownSync(Schema.fromJsonString(ChildProbeResultSchema));

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
  return new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectExit(new Error(`Process ${child.pid ?? "unknown"} did not exit within ${timeoutMs} ms.`));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      rejectExit(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
  });
}

async function waitForProbeResult(path: string, timeoutMs: number): Promise<ChildProbeResult> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(path)) {
      try {
        const text = await readFile(path, "utf8");
        if (text.trim().length > 0) return decodeChildProbeResult(text);
      } catch {}
    }
    await Bun.sleep(25);
  }
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${path}.`);
}

async function writeChildProbeScript(scriptPath: string, resultPath: string, parentExitPath: string): Promise<void> {
  const script = [
    `#!${process.execPath}`,
    'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
    "const startedAtMs = Date.now();",
    `const parentExitPath = ${JSON.stringify(parentExitPath)};`,
    "const parentExitedBeforeStart = existsSync(parentExitPath);",
    'const parentExitRecord = parentExitedBeforeStart ? JSON.parse(readFileSync(parentExitPath, "utf8")) : null;',
    "let parentAliveAtChildStart = false;",
    "if (parentExitRecord?.pid) {",
    "  try {",
    "    process.kill(parentExitRecord.pid, 0);",
    "    parentAliveAtChildStart = true;",
    "  } catch {",
    "    parentAliveAtChildStart = false;",
    "  }",
    "}",
    "const payload = {",
    "  startedAtMs,",
    "  parentExitedBeforeStart,",
    "  parentExitTimestampMs: parentExitRecord?.exitedAtMs ?? null,",
    "  parentAliveAtChildStart,",
    "  cwd: process.cwd(),",
    "  args: process.argv.slice(2),",
    "  env: {",
    "    PATH: process.env.PATH,",
    "    LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,",
    "    XDG_DATA_DIRS: process.env.XDG_DATA_DIRS,",
    "    APPDIR: process.env.APPDIR,",
    "    KEEP_VAR: process.env.KEEP_VAR,",
    "    APPIMAGE_SILENT_INSTALL: process.env.APPIMAGE_SILENT_INSTALL,",
    "  },",
    "};",
    `writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify(payload, null, 2));`,
  ].join("\n");
  await writeFile(scriptPath, `${script}\n`, "utf8");
  await chmod(scriptPath, 0o755);
}

async function writeFakeParentScript(options: {
  readonly scriptPath: string;
  readonly updatedAppPath: string;
  readonly mountDir: string;
  readonly spawnCwd: string;
  readonly parentExitPath: string;
  readonly stayAliveMs: number;
  readonly rawArgv: readonly string[];
  readonly waitSeconds?: number;
  readonly extraPathPrefix?: string;
}): Promise<void> {
  const relaunchModule = join(REPO_ROOT, "src/main/linux-appimage-relaunch.ts");
  const updateServiceModule = join(REPO_ROOT, "src/main/update-service.ts");
  const script = [
    'import { spawn } from "node:child_process";',
    'import { writeFileSync } from "node:fs";',
    `import { startOutsideOwnMount } from ${JSON.stringify(relaunchModule)};`,
    `import { preservedAppImageLaunchArgs } from ${JSON.stringify(updateServiceModule)};`,
    `const mountDir = ${JSON.stringify(options.mountDir)};`,
    `const spawnCwd = ${JSON.stringify(options.spawnCwd)};`,
    `const updatedAppPath = ${JSON.stringify(options.updatedAppPath)};`,
    `const parentExitPath = ${JSON.stringify(options.parentExitPath)};`,
    `const stayAliveMs = ${JSON.stringify(options.stayAliveMs)};`,
    `const rawArgv = ${JSON.stringify(options.rawArgv)};`,
    `const waitSeconds = ${JSON.stringify(options.waitSeconds ?? null)};`,
    `const extraPathPrefix = ${JSON.stringify(options.extraPathPrefix ?? null)};`,
    "const launchArgs = preservedAppImageLaunchArgs(rawArgv);",
    "const env = {",
    "  ...process.env,",
    "  APPDIR: mountDir,",
    '  PATH: [...(extraPathPrefix ? [extraPathPrefix] : []), mountDir + "/usr/bin", process.env.PATH ?? "/usr/bin:/bin"].join(":"),',
    '  LD_LIBRARY_PATH: [...(extraPathPrefix ? [extraPathPrefix] : []), mountDir + "/usr/lib", "/usr/local/lib"].join(":"),',
    '  XDG_DATA_DIRS: [mountDir + "/usr/share", "/usr/share"].join(":"),',
    '  KEEP_VAR: "ok",',
    '  APPIMAGE_SILENT_INSTALL: "true",',
    "};",
    "const start = startOutsideOwnMount(updatedAppPath, launchArgs, env, {",
    "  mount: mountDir,",
    "  cwd: spawnCwd,",
    "  ...(waitSeconds === null ? {} : { waitSeconds }),",
    "});",
    'const helper = spawn(start.command, start.args, { detached: true, stdio: "ignore", env: start.env, cwd: spawnCwd });',
    "helper.unref();",
    "setTimeout(() => {",
    "  writeFileSync(parentExitPath, JSON.stringify({ pid: process.pid, exitedAtMs: Date.now() }));",
    "  process.exit(0);",
    "}, stayAliveMs);",
  ].join("\n");
  await writeFile(options.scriptPath, `${script}\n`, "utf8");
}

const root = await mkdtemp(join(tmpdir(), "openbot-linux-appimage-relaunch-e2e-"));
const activeChildren: ChildProcess[] = [];

try {
  const mountDir = join(root, ".mount_OpenBo");
  const siblingMountDir = join(root, ".mount_OpenBo2");
  const mountSubdir = join(mountDir, "usr", "bin");
  const outsideDir = join(root, "outside");
  await mkdir(mountSubdir, { recursive: true });
  await mkdir(join(siblingMountDir, "usr", "bin"), { recursive: true });
  await mkdir(outsideDir, { recursive: true });

  {
    const built = startOutsideOwnMount(
      "/opt/OpenBot-2.0.0.AppImage",
      ["--ozone-platform=x11"],
      { APPDIR: mountDir, PATH: `${mountDir}/usr/bin:${siblingMountDir}/usr/bin:/usr/bin` },
      { mount: mountDir, parentPid: 4242, cwd: mountSubdir },
    );
    assert.equal(built.command, "bash", "helper invokes bash so multi-digit descriptors close reliably");
    assert.equal(built.args[0], "-p");
    assert.equal(built.args[1], "-c");
    const script = built.args[2] ?? "";
    assert.equal(built.args[3], "bash");
    assert.equal(built.args[4], "4242");
    assert.equal(built.args[5], "/opt/OpenBot-2.0.0.AppImage");
    assert.equal(built.args[6], "--ozone-platform=x11");
    assert.ok(script.includes('exec -- "$@"'), "script guards exec with --");
    assert.ok(!script.includes("SECONDS"), "script uses deterministic tenths counter");
    assert.ok(script.includes('""|*[!0-9]*|[012]'), "script skips empty fd names");
    assert.ok(script.includes("cd / || :"), "script escapes mount cwd");
    assert.equal(built.env?.APPDIR, undefined);
    assert.equal(
      built.env?.PATH,
      `${siblingMountDir}/usr/bin:/usr/bin`,
      "sibling mount prefix is not stripped from env",
    );

    const siblingCwdBuilt = startOutsideOwnMount(
      "/opt/OpenBot-2.0.0.AppImage",
      [],
      { PATH: `${siblingMountDir}/usr/bin:/usr/bin` },
      { mount: mountDir, parentPid: 4242, cwd: siblingMountDir },
    );
    assert.ok(!(siblingCwdBuilt.args[2] ?? "").includes("cd / || :"), "sibling mount prefix cwd is not escaped");
    logger.info("ok - bash helper uses exec --, skips empty fds, and spares sibling mount prefixes");
  }
  for (const invalidWait of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const built = startOutsideOwnMount(
      "/opt/OpenBot.AppImage",
      [],
      { PATH: "/usr/bin" },
      { mount: mountDir, parentPid: 4242, cwd: outsideDir, waitSeconds: invalidWait },
    );
    const script = built.args[2] ?? "";
    assert.ok(
      script.includes('while [ "$tenths" -lt 1200 ]; do'),
      `non-finite waitSeconds (${String(invalidWait)}) normalizes to default 1200 tenths`,
    );
    assert.ok(!script.includes("NaN") && !script.includes("Infinity"), "no NaN or Infinity emitted in shell script");
  }
  logger.info("ok - non-finite waitSeconds normalize to the default 120 s bounded wait");

  {
    const extractedDir = join(root, "appimage_extracted_abc123");
    const extractedLink = join(root, "appimage_extracted_link");
    const extractedBin = join(extractedDir, "openbot");
    await mkdir(join(extractedDir, "usr", "lib"), { recursive: true });
    await writeFile(extractedBin, "binary");
    await symlink(extractedDir, extractedLink);
    const resolvedMount = resolveOwnAppImageMount({
      platform: "linux",
      execPath: extractedBin,
      environment: {
        APPIMAGE: "/home/user/OpenBot-1.0.0.AppImage",
        APPIMAGE_EXTRACT_AND_RUN: "1",
        APPDIR: `${extractedLink}/`,
      },
      isOwnMount: () => false,
    });
    assert.equal(resolvedMount, extractedDir, "extract-and-run APPDIR matching dirname(execPath) resolves as mount");
    const start = startOutsideOwnMount(
      "/home/user/OpenBot-2.0.0.AppImage",
      [],
      {
        APPDIR: extractedDir,
        PATH: `${extractedDir}/usr/bin:/usr/bin`,
        LD_LIBRARY_PATH: `${extractedDir}/usr/lib:/usr/local/lib`,
        XDG_DATA_DIRS: `${extractedDir}/usr/share:/usr/share`,
      },
      { mount: resolvedMount, parentPid: 5151, cwd: join(extractedDir, "usr", "lib") },
    );
    assert.equal(start.command, "bash");
    assert.ok((start.args[2] ?? "").includes("cd / || :"), "extract-and-run escapes cwd inside APPDIR");
    assert.equal(start.env?.APPDIR, undefined, "extract-and-run strips APPDIR");
    assert.equal(start.env?.PATH, "/usr/bin", "extract-and-run strips stale PATH entry");
    assert.equal(start.env?.LD_LIBRARY_PATH, "/usr/local/lib", "extract-and-run strips stale LD_LIBRARY_PATH");
    assert.equal(start.env?.XDG_DATA_DIRS, "/usr/share", "extract-and-run strips stale XDG_DATA_DIRS");

    const unrelated = resolveOwnAppImageMount({
      platform: "linux",
      execPath: "/usr/bin/openbot",
      environment: { APPIMAGE: "/home/user/OpenBot.AppImage", APPDIR: extractedDir },
      isOwnMount: () => false,
    });
    assert.equal(unrelated, null, "non-matching APPDIR does not treat unrelated execPath directory as mount");
    logger.info("ok - extract-and-run APPDIR resolves mount, strips stale env, and escapes cwd");
  }

  {
    const updatedScript = join(root, "fake-updated-app.ts");
    const resultPath = join(root, "child-result.json");
    const parentExitPath = join(root, "parent-exit.json");
    const fakeParentPath = join(root, "fake-parent.ts");
    const mixedArgv = [
      "--ozone-platform=x11",
      "--no-sandbox",
      "--disable-gpu-sandbox",
      "--type=gpu-process",
      "--inspect=9229",
      "--inspect-brk",
      "--remote-debugging-port=9222",
      "--gpu-recent-crash-count=3",
      "--enable-unsafe-swiftshader",
      "--appimage-extract-and-run",
      "--version",
      "openbot://invite/token-123",
      "/tmp/positional-file.txt",
      "--disable-gpu",
      "--user-data-dir",
      "/tmp/custom-openbot-profile",
      "--ozone-platform-hint",
      "--force-device-scale-factor=1.5",
      "--password-store=gnome-libsecret",
      "--",
      "--disable-vulkan",
    ];
    await writeChildProbeScript(updatedScript, resultPath, parentExitPath);
    await writeFakeParentScript({
      scriptPath: fakeParentPath,
      updatedAppPath: updatedScript,
      mountDir,
      spawnCwd: mountSubdir,
      parentExitPath,
      stayAliveMs: 450,
      rawArgv: mixedArgv,
      extraPathPrefix: `${siblingMountDir}/usr/bin`,
    });

    const spawnedAtMs = Date.now();
    const fakeParent = spawn(process.execPath, [fakeParentPath], { cwd: mountSubdir, stdio: "inherit" });
    activeChildren.push(fakeParent);
    const parentExitCode = await waitForExit(fakeParent, 5_000);
    assert.equal(parentExitCode, 0, "fake parent exits cleanly");

    const result = await waitForProbeResult(resultPath, 5_000);
    assert.equal(result.parentExitedBeforeStart, true, "child starts only after parent writes exit marker");
    assert.equal(result.parentAliveAtChildStart, false, "parent PID is dead before child runs");
    assert.ok(result.parentExitTimestampMs !== null, "parent exit timestamp recorded");
    assert.ok(
      result.startedAtMs >= result.parentExitTimestampMs,
      `child started (${result.startedAtMs}) after parent exit (${result.parentExitTimestampMs})`,
    );
    assert.ok(result.startedAtMs - spawnedAtMs >= 400, "child waited at least the parent lifetime");
    assert.equal(result.cwd, "/", "child escaped cwd inside old AppImage mount");
    assert.deepEqual(
      result.args,
      [
        "--ozone-platform=x11",
        "--disable-gpu",
        "--user-data-dir",
        "/tmp/custom-openbot-profile",
        "--force-device-scale-factor=1.5",
        "--password-store=gnome-libsecret",
      ],
      "safe user/launcher flags preserved while deep links, positionals, sandbox-weakening, and internal flags are filtered",
    );
    assert.equal(result.env.APPDIR, undefined, "APPDIR stripped");
    assert.equal(
      result.env.LD_LIBRARY_PATH,
      `${siblingMountDir}/usr/bin:/usr/local/lib`,
      "mount LD_LIBRARY_PATH stripped while sibling prefix and user entry stay",
    );
    assert.equal(result.env.XDG_DATA_DIRS, "/usr/share", "mount XDG_DATA_DIRS stripped and system entry kept");
    assert.ok(
      result.env.PATH !== undefined &&
        !result.env.PATH.split(":").some((entry) => entry === mountDir || entry.startsWith(`${mountDir}/`)) &&
        result.env.PATH.split(":").includes(`${siblingMountDir}/usr/bin`),
      "mount entry stripped from PATH while sibling mount prefix stays",
    );
    assert.equal(result.env.KEEP_VAR, "ok", "unrelated env vars preserved");
    assert.equal(result.env.APPIMAGE_SILENT_INSTALL, "true", "installer env var preserved");
    logger.info(
      "ok - bash startOutsideOwnMount waits for parent exit, escapes mount cwd, strips mount env, preserves safe flags",
    );
  }

  {
    const updatedScript = join(root, "fake-updated-outside-cwd.ts");
    const resultPath = join(root, "child-outside-cwd.json");
    const parentExitPath = join(root, "parent-outside-exit.json");
    const fakeParentPath = join(root, "fake-parent-outside.ts");
    await writeChildProbeScript(updatedScript, resultPath, parentExitPath);
    await writeFakeParentScript({
      scriptPath: fakeParentPath,
      updatedAppPath: updatedScript,
      mountDir,
      spawnCwd: siblingMountDir,
      parentExitPath,
      stayAliveMs: 50,
      rawArgv: ["--ozone-platform=wayland"],
    });
    const fakeParent = spawn(process.execPath, [fakeParentPath], { cwd: siblingMountDir, stdio: "inherit" });
    activeChildren.push(fakeParent);
    assert.equal(await waitForExit(fakeParent, 5_000), 0);
    const result = await waitForProbeResult(resultPath, 5_000);
    assert.equal(realpathSync(result.cwd), realpathSync(siblingMountDir), "cwd in sibling mount prefix is preserved");
    assert.deepEqual(result.args, ["--ozone-platform=wayland"]);
    logger.info("ok - startOutsideOwnMount preserves cwd when outside mount or in sibling mount prefix");
  }

  {
    const updatedScript = join(root, "fake-updated-bounded.ts");
    const resultPath = join(root, "child-bounded.json");
    const parentExitPath = join(root, "parent-bounded-exit.json");
    const fakeParentPath = join(root, "fake-parent-bounded.ts");
    await writeChildProbeScript(updatedScript, resultPath, parentExitPath);
    await writeFakeParentScript({
      scriptPath: fakeParentPath,
      updatedAppPath: updatedScript,
      mountDir,
      spawnCwd: outsideDir,
      parentExitPath,
      stayAliveMs: 10_000,
      rawArgv: ["--disable-gpu"],
      waitSeconds: 1,
    });
    const startedAtMs = Date.now();
    const fakeParent = spawn(process.execPath, [fakeParentPath], { cwd: outsideDir, stdio: "inherit" });
    activeChildren.push(fakeParent);
    try {
      const result = await waitForProbeResult(resultPath, 4_000);
      const elapsedMs = result.startedAtMs - startedAtMs;
      assert.ok(elapsedMs >= 900, `bounded wait waited at least ~1s (${elapsedMs} ms)`);
      assert.ok(elapsedMs < 4_000, `bounded wait launched before stalled parent exited (${elapsedMs} ms)`);
      assert.equal(
        result.parentExitedBeforeStart,
        false,
        "child started after wait ceiling while parent was still hung",
      );
    } finally {
      fakeParent.kill("SIGKILL");
      await waitForExit(fakeParent, 2_000).catch(() => undefined);
    }
    logger.info("ok - startOutsideOwnMount enforces bounded wait ceiling if parent hangs");
  }
  assert.deepEqual(
    preservedAppImageLaunchArgs([
      "--ozone-platform-hint=auto",
      "--proxy-server=http://127.0.0.1:8080",
      "--force-device-scale-factor",
      "2",
      "--disable-gpu",
      "--disable-gpu-sandbox",
      "--no-sandbox",
      "--inspect-brk=9229",
      "--type=utility",
      "openbot://open/chat",
      "/home/user/report.pdf",
      "--user-data-dir=",
      "--user-data-dir",
      "--disable-vulkan",
      "--",
      "--ozone-platform=x11",
    ]),
    [
      "--ozone-platform-hint=auto",
      "--proxy-server=http://127.0.0.1:8080",
      "--force-device-scale-factor",
      "2",
      "--disable-gpu",
      "--disable-vulkan",
    ],
  );
  logger.info(
    "ok - preservedAppImageLaunchArgs filters internal, sandbox-weakening, positional, malformed, and post-terminator args",
  );

  {
    const passthrough = startOutsideOwnMount(
      "/opt/OpenBot.AppImage",
      ["--ozone-platform=x11"],
      { FOO: "bar" },
      { mount: null },
    );
    assert.deepEqual(passthrough, {
      command: "/opt/OpenBot.AppImage",
      args: ["--ozone-platform=x11"],
      env: { FOO: "bar" },
    });
    logger.info("ok - startOutsideOwnMount passes through unchanged when not in mount");
  }

  {
    const recordedSpawns: Array<{
      command: string;
      args: string[];
      env: NodeJS.ProcessEnv | undefined;
      stdio: StdioOptions;
    }> = [];
    const loggedMessages: string[] = [];
    const Wrapped = startingOutsideOwnMount(AppImageUpdater, {
      getLaunchArgv: () => [
        "--ozone-platform=x11",
        "openbot://room/1",
        "--user-data-dir=/tmp/u",
        "--proxy-server=http://alice:super-secret@proxy.internal:8080",
        "--proxy-pac-url=https://bob:top-secret@proxy.internal/pac.js",
        "--no-sandbox",
        "--disable-gpu-sandbox",
        "--type=renderer",
        "--user-data-dir=",
        "--user-data-dir",
        "openbot://bad-value",
        "--disable-gpu",
      ],
      spawnProcess: async (command, args, env, stdio) => {
        recordedSpawns.push({ command, args, env, stdio });
        return true;
      },
    });
    class ProbeUpdater extends Wrapped {
      invokeSpawnLog(cmd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<boolean> {
        return this.spawnLog(cmd, args, env);
      }
    }
    const instance = new ProbeUpdater(null, {
      version: "1.0.0",
      name: "OpenBot",
      isPackaged: true,
      appUpdateConfigPath: join(root, "app-update.yml"),
      userDataPath: root,
      baseCachePath: root,
      quit: () => undefined,
      relaunch: () => undefined,
      onQuit: () => undefined,
      whenReady: () => Promise.resolve(),
    });
    instance.logger = {
      info: (message) => loggedMessages.push(String(message)),
      warn: (message) => loggedMessages.push(String(message)),
      error: (message) => loggedMessages.push(String(message)),
      debug: (message) => loggedMessages.push(String(message)),
    };
    await instance.invokeSpawnLog("/opt/OpenBot-2.0.0.AppImage", [], { APPIMAGE_SILENT_INSTALL: "true" });
    await instance.invokeSpawnLog("/opt/OpenBot-2.0.0.AppImage", ["--explicit"], { APPIMAGE_SILENT_INSTALL: "true" });
    assert.equal(recordedSpawns.length, 2);
    const first = recordedSpawns[0];
    const second = recordedSpawns[1];
    assert.ok(first && second);
    const firstArgs = first.command === "bash" ? first.args.slice(6) : first.args;
    const secondArgs = second.command === "bash" ? second.args.slice(6) : second.args;
    assert.deepEqual(firstArgs, [
      "--ozone-platform=x11",
      "--user-data-dir=/tmp/u",
      "--proxy-server=http://alice:super-secret@proxy.internal:8080",
      "--proxy-pac-url=https://bob:top-secret@proxy.internal/pac.js",
      "--disable-gpu",
    ]);
    assert.deepEqual(secondArgs, ["--explicit"]);
    const allLogs = loggedMessages.join("\n");
    assert.ok(allLogs.includes("/opt/OpenBot-2.0.0.AppImage"), "log records target command");
    for (const secret of ["alice", "super-secret", "bob", "top-secret", "proxy.internal", "--disable-gpu-sandbox"]) {
      assert.ok(!allLogs.includes(secret), `log does not leak "${secret}"`);
    }
    logger.info(
      "ok - startingOutsideOwnMount preserves safe flags, drops --disable-gpu-sandbox, and never logs raw args or proxy credentials",
    );
  }

  {
    const xdgDataHome = join(root, "xdg-data");
    const launcher = appImageLauncherPath(xdgDataHome);
    const oldAppImage = join(root, "OpenBot-1.0.0.AppImage");
    const newAppImage = join(root, "OpenBot-1.1.0.AppImage");
    await mkdir(dirname(launcher), { recursive: true });
    await writeFile(oldAppImage, "old");
    await writeFile(newAppImage, "new");
    await symlink(oldAppImage, launcher);
    const env: NodeJS.ProcessEnv = { XDG_DATA_HOME: xdgDataHome, APPIMAGE: oldAppImage };
    handleAppImageFilenameUpdated(newAppImage, env);
    assert.equal(readlinkSync(launcher), newAppImage, "launcher symlink retargeted using old APPIMAGE");
    assert.equal(env.APPIMAGE, newAppImage, "APPIMAGE env updated to new AppImage path");
    handleAppImageFilenameUpdated("", env);
    handleAppImageFilenameUpdated("   ", env);
    handleAppImageFilenameUpdated("relative/OpenBot.AppImage", env);
    handleAppImageFilenameUpdated("/bad\0/OpenBot.AppImage", env);
    assert.equal(env.APPIMAGE, newAppImage, "invalid paths do not corrupt APPIMAGE env");
    logger.info("ok - handleAppImageFilenameUpdated retargets launcher symlink and updates APPIMAGE safely");
  }
} finally {
  for (const child of activeChildren) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }
  await rm(root, { recursive: true, force: true });
}
