import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect, Result } from "effect";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { antigravityRuntime, installFakeAgy, killLogged } from "./provider-fakes/antigravity-runtime";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-update-only-copy-e2e");
const NEWER = "1.5.4";

interface Report {
  passed: boolean;
  failedUpdate?: { failed: boolean; state: string | undefined };
  laterStart?: { state: string | undefined; version: string | null | undefined };
  error?: string;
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
