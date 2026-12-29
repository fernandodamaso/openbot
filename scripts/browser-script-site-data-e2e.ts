import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { browserLauncher, sourceRevision } from "./browser-fixture";

const buildRoot = await mkdtemp(join(tmpdir(), "openbot-script-site-data-"));
const reportPath = resolve(import.meta.dirname, "../.openbot-build/browser-script-site-data-e2e/report.json");
const runId = randomUUID();
try {
  await mkdir(dirname(reportPath), { recursive: true });
  await rm(reportPath, { force: true });
  const runner = browserLauncher({
    timeoutMs: 60_000,
    failure: (code, signal) => `Script site data fixture failed (${code ?? signal}). See ${reportPath}.`,
  });
  const entry = await runner.entry("browser-script-site-data", buildRoot);
  const sourceSha = await sourceRevision();
  for (const stage of ["scripts", "after-restart"]) {
    await runner.launch(entry, [
      `--fixture-root=${join(buildRoot, "fixture")}`,
      `--report-path=${reportPath}`,
      `--source-sha=${sourceSha}`,
      `--run-id=${runId}`,
      `--stage=${stage}`,
    ]);
  }
  const report = z
    .object({
      status: z.literal("passed"),
      runId: z.literal(runId),
      sourceSha: z.literal(sourceSha),
      cases: z.array(z.string()).length(14),
    })
    .parse(JSON.parse(await readFile(reportPath, "utf8")));
  process.stdout.write(
    `${JSON.stringify({ status: report.status, cases: report.cases.length, report: reportPath })}\n`,
  );
} finally {
  await rm(buildRoot, { recursive: true, force: true });
}
