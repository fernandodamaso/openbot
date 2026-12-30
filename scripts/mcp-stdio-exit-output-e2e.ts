import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { matchingSourceKeys, sourceText } from "@openbot/i18n/source";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { inspectMcpServer } from "../src/backend/mcp-probe";
import { mcpServerConfig } from "./mcp-e2e-support";

const SECRET = "wp-secret-7f3a9c1e5b";

const SERVER = `
const mode = process.env.MODE;
if (mode === "reason") {
  process.stderr.write("Loading config\\n");
  process.stderr.write("Error: WP_URL is not set (token " + process.env.WP_TOKEN + ")\\n");
  process.exit(1);
}
if (mode === "silent") process.exit(1);
if (mode === "windows-ssh") {
  if (!process.env.PROGRAMDATA && !process.env.ProgramData) process.exit(255);
  (await import("node:fs")).writeFileSync(process.env.WRITTEN, JSON.stringify(process.env));
}
if (mode === "killed") process.kill(process.pid, "SIGKILL");
if (mode === "stdout") {
  process.stdout.write("Loading config\\n");
  process.stdout.write("Error: WP_URL is not set (token " + process.env.WP_TOKEN + ")\\n");
  process.exit(2);
}
if (mode === "banner" || mode === "late" || mode === "hang-silent") process.stdout.write("Adapter started\\n");
if (mode === "unended") {
  process.stdout.write("Error: WP_URL is not set");
  process.exit(4);
}
if (mode === "split") {
  process.stderr.write("site " + process.env.WP_TOKEN + "\\n" + "y".repeat(990));
  process.exit(1);
}
if (mode === "ansi") {
  process.stderr.write("\\u001b[31mError: colored failure\\u001b[0m\\n");
  process.exit(1);
}
const hangs = mode.startsWith("hang");
if (mode === "hang") process.stderr.write('npm warn Unknown cli config "--y @infisical/mcp" (token ' + process.env.WP_TOKEN + ")\\n");
if (mode.startsWith("hang-download")) process.stderr.write("Resolving dependencies\\n");
if (mode === "hang-downloaded") process.stderr.write("Resolved, downloaded and extracted [175]\\nSaved lockfile\\n");
if (mode === "long") {
  process.stderr.write("first line that is cut away\\n" + "x".repeat(5000) + "\\nlast line: missing WP_URL\\n");
  process.exit(1);
}
if (!hangs && mode !== "late") process.stderr.write("log line\\n".repeat(25000));
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  if (hangs) return;
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\\n")) !== -1) {
    const message = JSON.parse(buffer.slice(0, newline));
    buffer = buffer.slice(newline + 1);
    if (message.id === undefined) continue;
    if (mode === "late" && message.method === "tools/list") process.exit(5);
    const result =
      message.method === "initialize"
        ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
        : message.method === "tools/list"
          ? { tools: [{ name: "publish", inputSchema: { type: "object" } }] }
          : {};
    setTimeout(() => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n"), 1000);
  }
});
`;

function stdioConfig(path: string, mode: string): McpServerConfig {
  return mcpServerConfig({
    id: `exit-${mode}`,
    name: `exit_${mode}`,
    transport: "stdio",
    command: process.execPath,
    args: [path],
    env: [
      { key: "MODE", value: mode },
      { key: "WP_TOKEN", value: SECRET },
    ],
  });
}

interface FakeDocker {
  helper?: string;
  imageStart?: string;
}

async function startedArguments(
  directory: string,
  server: string,
  command: string,
  args: string[],
  { helper = "0.19.0", imageStart }: FakeDocker = {},
): Promise<string[]> {
  const launcher = join(directory, command);
  const written = join(directory, `${command}-arguments`);
  await writeFile(
    launcher,
    `#!/bin/sh
if [ "$1" = version ]; then echo "${helper}"; exit 0; fi
if [ "$1 $2" = "image inspect" ]; then
  for image; do :; done
  [ "$image" = image ] || exit 1
  ${imageStart === undefined ? "exit 1" : `echo "${imageStart}"; exit 0`}
fi
printf '%s\\n' "$@" > "${written}"
exec "${process.execPath}" "${server}"
`,
  );
  await chmod(launcher, 0o755);
  const result = await runCauseEffect(
    inspectMcpServer({ ...stdioConfig(server, "banner"), command: launcher, args }, 30_000),
  );
  assert.deepEqual([result.toolCount, result.error], [1, null]);
  return (await readFile(written, "utf8")).trimEnd().split("\n");
}

const WINDOWS_SYSTEM_VARIABLES = {
  COMSPEC: "C:\\Windows\\system32\\cmd.exe",
  PATHEXT: ".COM;.EXE;.BAT;.CMD",
  PROGRAMDATA: "C:\\ProgramData",
  "PROGRAMFILES(X86)": "C:\\Program Files (x86)",
  PROGRAMW6432: "C:\\Program Files",
  WINDIR: "C:\\Windows",
};

const WINDOWS_PARENT_SECRET = "OPENBOT_E2E_PARENT_SECRET";

async function windowsServerEnvironment(
  directory: string,
  server: string,
  configured: McpServerConfig["env"] = [],
): Promise<Record<string, string>> {
  const written = join(directory, "windows-environment.json");
  const config = stdioConfig(server, "windows-ssh");
  const parent = { ...WINDOWS_SYSTEM_VARIABLES, [WINDOWS_PARENT_SECRET]: SECRET };
  const before = Object.keys(parent).map((name) => [name, process.env[name]] as const);
  const platform = process.platform;
  Object.assign(process.env, parent);
  Object.defineProperty(process, "platform", { value: "win32" });
  try {
    const result = await runCauseEffect(
      inspectMcpServer({ ...config, env: [...config.env, { key: "WRITTEN", value: written }, ...configured] }, 30_000),
    );
    assert.deepEqual([result.toolCount, result.error], [1, null]);
  } finally {
    Object.defineProperty(process, "platform", { value: platform });
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  return JSON.parse(await readFile(written, "utf8"));
}

const directory = await mkdtemp(join(tmpdir(), "openbot-mcp-exit-"));
try {
  const server = join(directory, "server.mjs");
  await writeFile(server, SERVER);
  const test = (mode: string, timeoutMs = 30_000) =>
    runCauseEffect(inspectMcpServer(stdioConfig(server, mode), timeoutMs));

  const reason = await test("reason");
  assert.equal(reason.toolCount, 0);
  assert.ok(reason.error, "a stopped server fails");
  assert.deepEqual(matchingSourceKeys(reason.error), ["error.backend.mcpServerExitedWithCode"]);
  assert.match(reason.error, /exit code 1 /u);
  assert.match(reason.error, /WP_URL is not set/u);
  assert.ok(!reason.error.includes(SECRET), "a configured value is masked");

  const silent = await test("silent");
  assert.equal(silent.error, sourceText("error.backend.mcpServerExitedSilentlyWithCode", { code: "1" }));

  const killed = await test("killed");
  assert.equal(killed.error, sourceText("error.backend.mcpServerExited"));

  const stdout = await test("stdout");
  assert.ok(stdout.error);
  assert.deepEqual(matchingSourceKeys(stdout.error), ["error.backend.mcpServerExitedWithCode"]);
  assert.match(stdout.error, /exit code 2 /u);
  assert.match(stdout.error, /Loading config\nError: WP_URL is not set/u);
  assert.ok(!stdout.error.includes(SECRET), "a configured value is masked in stdout text");

  const unended = await test("unended");
  assert.ok(unended.error);
  assert.match(unended.error, /exit code 4 before it answered\. It wrote: Error: WP_URL is not set$/u);

  const late = await test("late");
  assert.equal(late.error, sourceText("error.backend.mcpServerExitedSilentlyWithCode", { code: "5" }));

  const banner = await test("banner");
  assert.deepEqual([banner.toolCount, banner.error], [1, null]);

  const long = await test("long");
  assert.ok(long.error);
  assert.match(long.error, /…/u);
  assert.match(long.error, /last line: missing WP_URL/u);
  assert.ok(!long.error.includes("first line that is cut away"));
  assert.ok(long.error.length <= INPUT_LIMITS.mcpErrorText);

  const split = await test("split");
  assert.ok(split.error);
  assert.deepEqual(matchingSourceKeys(split.error), ["error.backend.mcpServerExitedWithCode"]);
  for (let start = 1; start < SECRET.length - 4; start++)
    assert.ok(!split.error.includes(SECRET.slice(start)), "no end of the secret value is shown");

  const color = await test("ansi");
  assert.ok(color.error);
  assert.match(color.error, /It wrote: Error: colored failure$/u);
  assert.ok(!color.error.includes("\u001b"));

  const hang = await test("hang", 3_000);
  assert.equal(hang.toolCount, 0);
  assert.ok(hang.error, "a server that never answers fails");
  assert.deepEqual(matchingSourceKeys(hang.error), ["error.backend.mcpServerNoAnswerWithOutput"]);
  assert.match(hang.error, /^The server did not answer in 3 seconds\. It wrote: npm warn Unknown cli config/u);
  assert.ok(!hang.error.includes(SECRET), "a configured value is masked");

  const hangSilent = await test("hang-silent", 3_000);
  assert.equal(hangSilent.error, sourceText("error.backend.mcpServerNoAnswer", { seconds: 3 }));

  const hangDownload = await test("hang-download", 3_000);
  assert.equal(hangDownload.error, sourceText("error.backend.mcpServerDownloadUnfinished", { seconds: 3 }));

  const hangDownloaded = await test("hang-downloaded", 3_000);
  assert.ok(hangDownloaded.error);
  assert.deepEqual(matchingSourceKeys(hangDownloaded.error), ["error.backend.mcpServerNoAnswerWithOutput"]);

  const startedAt = Date.now();
  const slow = await test("slow");
  const slowMs = Date.now() - startedAt;
  assert.deepEqual([slow.toolCount, slow.error], [1, null]);

  const containers: Record<string, string[]> = {};
  if (process.platform !== "win32") {
    const withInit = async (at: number, command: string, args: string[], docker?: FakeDocker) => {
      const received = await startedArguments(directory, server, command, args, docker);
      assert.deepEqual(received, at === 0 ? args : [...args.slice(0, at), "--init", ...args.slice(at)]);
      containers[`${[command, ...args].join(" ")} ${JSON.stringify(docker ?? {})}`] = received;
    };
    const flags = ["-i", "--rm", "-e", "KEY", "-v/data:/data", "-it", "--network", "none", "--name=db"];
    const script = { imageStart: "/app/docker-entrypoint.sh" };
    await withInit(1, "docker", ["run", "-i", "--rm", "image"], script);
    await withInit(1, "docker", ["run", ...flags, "image", "--entrypoint", "/init"], script);
    await withInit(2, "docker", ["container", "run", "-i", "image"], script);
    await withInit(0, "docker", ["run", "-i", "image"]);
    await withInit(1, "docker", ["run", "-i", "--entrypoint=python3", "image"]);
    await withInit(0, "docker", ["run", ...flags, "image"], { imageStart: "/init" });
    await withInit(0, "docker", ["run", "-i", "image"], { imageStart: "/usr/bin/tini" });
    await withInit(0, "docker", ["run", "-i", "--entrypoint", "/init", "image"], script);
    await withInit(1, "docker", ["run", "-i", "--entrypoint=python3", "image"], { imageStart: "/init" });
    await withInit(0, "docker", ["run", "-i", "image"], { ...script, helper: "N/A" });
    await withInit(0, "docker", ["run", "-i", "image"], { ...script, helper: "" });
    await withInit(0, "docker", ["run", "--init=false", "-i", "image"], script);
    await withInit(0, "docker", ["run", "-i", "--init", "image"], script);
    await withInit(0, "docker", ["mcp", "gateway", "run"], script);
    await withInit(0, "podman", ["run", "-i", "image"], script);
  }

  const windows = await windowsServerEnvironment(directory, server);
  for (const [name, value] of Object.entries(WINDOWS_SYSTEM_VARIABLES)) assert.equal(windows[name], value);
  assert.ok(!(WINDOWS_PARENT_SECRET in windows), "other variables of OpenBot stay out of the server");
  const windowsConfigured = await windowsServerEnvironment(directory, server, [
    { key: "ProgramData", value: "D:\\ProgramData" },
  ]);
  assert.equal(windowsConfigured.ProgramData, "D:\\ProgramData");
  assert.ok(!("PROGRAMDATA" in windowsConfigured), "a configured value replaces the one of the computer");

  const report = {
    windows: Object.keys(WINDOWS_SYSTEM_VARIABLES).filter((name) => name in windows),
    reason: reason.error,
    silent: silent.error,
    killed: killed.error,
    stdout: stdout.error,
    unended: unended.error,
    late: late.error,
    banner,
    long: long.error,
    split: split.error,
    color: color.error,
    hang: hang.error,
    hangSilent: hangSilent.error,
    hangDownload: hangDownload.error,
    hangDownloaded: hangDownloaded.error,
    slow: { ...slow, ms: slowMs },
    containers,
  };
  const out = resolve(".openbot-build/mcp-stdio-exit-output-e2e.json");
  await mkdir(resolve(".openbot-build"), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\nPASS - ${out}\n`);
} finally {
  await rm(directory, { recursive: true, force: true });
}
