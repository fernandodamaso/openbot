import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ClaudeAgentClient } from "../src/backend/claude-client";
import { runInLoginShell } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { prepareLoginShell, stopClients, writeProviderReport } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/claude-session-login-path-e2e");
const report: { passed: boolean; sessionPath?: string; error?: string } = { passed: false };

const root = await mkdtemp(join(tmpdir(), "openbot-claude-login-path-e2e-"));
let client: ClaudeAgentClient | null = null;

try {
  const home = join(root, "home");
  const tools = join(home, "tools");
  await mkdir(tools, { recursive: true });
  const initFile = join(home, "tools.sh");
  await writeFile(initFile, `PATH=${JSON.stringify(tools)}:"$PATH"\nexport PATH\n`);
  await prepareLoginShell(home, `. ${JSON.stringify(initFile)}\n`);

  const shellPath = await runCauseEffect(runInLoginShell('printf %s "$PATH"'));
  assert.ok(shellPath.includes(tools), "Precondition: the login shell puts the tool folder on PATH.");

  const recorded = join(root, "session-path.txt");
  const executable = join(root, "claude");
  await writeFile(
    executable,
    `#!/bin/sh\nprintf %s "$PATH" > "${recorded}.tmp"\nmv "${recorded}.tmp" "${recorded}"\nexec cat > /dev/null\n`,
  );
  await chmod(executable, 0o755);
  const workspace = join(root, "workspace");
  await mkdir(workspace);

  client = new ClaudeAgentClient({ executable, version: "2.1.302", source: "system" });
  client.start();
  await runCauseEffect(client.request("thread/start", { cwd: workspace, persistSession: false }, (value) => value));

  const sessionPath = await new Promise<string>((done, fail) => {
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      fail(new Error("The Claude process did not start."));
    }, 10_000);
    const poll = () =>
      readFile(recorded, "utf8").then(
        (text) => {
          clearTimeout(deadline);
          done(text);
        },
        () => {
          if (!expired) setTimeout(poll, 50);
        },
      );
    poll();
  });
  report.sessionPath = sessionPath;
  assert.ok(sessionPath.split(":").includes(tools), "The Claude session starts with the login-shell folder.");
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
} finally {
  if (client) await stopClients([client]);
  await rm(root, { recursive: true, force: true });
}

process.stdout.write(await writeProviderReport(OUT, report));
process.exit(report.passed ? 0 : 1);
