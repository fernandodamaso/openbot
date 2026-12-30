import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentProviderId } from "@openbot/contracts/agent-providers";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Result } from "effect";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { antigravityRuntime, installFakeAgy, killLogged } from "./provider-fakes/antigravity-runtime";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-update-only-copy-e2e");
const NEWER = "1.5.4";
const PI_VERSION = "1.12.0";

interface Report {
  passed: boolean;
  failedUpdate?: { failed: boolean; state: string | undefined };
  laterStart?: { state: string | undefined; version: string | null | undefined };
  piOffForDeepSeek?: PiInstall;
  piOffForNothing?: PiInstall;
  error?: string;
}

interface PiInstall {
  failure: string | null;
  installs: number;
  pi: { off: boolean | undefined; state: string | undefined };
  deepseek: { state: string | undefined; version: string | null | undefined };
  running: string[];
}

const root = await mkdtemp(join(tmpdir(), "openbot-provider-update-only-copy-e2e-"));
const log = join(root, "agy.log");
const failFlag = join(root, "fail");
const report: Report = { passed: false };
process.env.FAKE_AGY_LOG = log;
process.env.FAKE_AGY_FAIL = failFlag;
process.env.GEMINI_HOME = join(root, "gemini");

const newerExecutable = await installFakeAgy(root, NEWER);

const store = new AgentStore(join(root, "profile"), join(root, "home"), new OpenBotDatabase(join(root, "profile")));
const providers = antigravityRuntime(store, root, {
  executable: join(root, "agy", "1.5.3", "bin", "antigravity"),
});
async function installPi(on: readonly AgentProviderId[]): Promise<PiInstall> {
  const executable = join(root, "pi", PI_VERSION, "bin", "pi");
  await mkdir(join(root, "pi", PI_VERSION, "bin"), { recursive: true });
  await writeFile(executable, `#!/bin/sh\necho "${PI_VERSION}"\n`, { mode: 0o755 });
  const runtime = antigravityRuntime(store, root, { executable: newerExecutable, on });
  let installs = 0;
  const update = await runCauseEffect(
    Effect.result(
      runtime.updateProviderCli(
        "pi",
        () =>
          Effect.sync(() => {
            installs += 1;
            return executable;
          }),
        new AbortController().signal,
        () => undefined,
      ),
    ),
  );
  const rowOf = (id: AgentProviderId) => runtime.status().providers?.find((candidate) => candidate.id === id);
  const result: PiInstall = {
    failure: Result.isFailure(update) ? String(update.failure.cause) : null,
    installs,
    pi: { off: rowOf("pi")?.off, state: rowOf("pi")?.state },
    deepseek: { state: rowOf("deepseek")?.state, version: rowOf("deepseek")?.version },
    running: runtime.runningClients().map((client) => client.provider),
  };
  for (const client of await runCauseEffect(runtime.dispose())) await runCauseEffect(client.stop());
  return result;
}

const row = () => providers.status().providers?.find((candidate) => candidate.id === "antigravity");

try {
  await writeFile(failFlag, "");
  const update = await runCauseEffect(
    Effect.result(
      providers.updateProviderCli(
        "antigravity",
        () => Effect.succeed(newerExecutable),
        new AbortController().signal,
        () => undefined,
      ),
    ),
  );
  report.failedUpdate = { failed: Result.isFailure(update), state: row()?.state };

  await rm(failFlag, { force: true });
  await runCauseEffect(Effect.result(providers.ensureProvider("antigravity")));
  report.laterStart = { state: row()?.state, version: row()?.version };

  report.piOffForDeepSeek = await installPi(["deepseek"]);
  assert.deepEqual(
    report.piOffForDeepSeek,
    {
      failure: null,
      installs: 1,
      pi: { off: true, state: "not-started" },
      deepseek: { state: "sign-in-required", version: PI_VERSION },
      running: [],
    },
    "Pi installs for DeepSeek and stays off",
  );
  report.piOffForNothing = await installPi(["antigravity"]);
  assert.equal(report.piOffForNothing.installs, 0, "Pi does not install when nothing that runs on it is on");
  assert.match(report.piOffForNothing.failure ?? "", new RegExp(sourceText("error.provider.off", { provider: "Pi" })));

  report.passed =
    report.failedUpdate.failed &&
    report.failedUpdate.state !== "not-installed" &&
    report.laterStart.state === "available" &&
    report.laterStart.version === NEWER;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  for (const client of await runCauseEffect(providers.dispose())) await runCauseEffect(client.stop());
  await killLogged(log);
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.passed) process.exitCode = 1;
