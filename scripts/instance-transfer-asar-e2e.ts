import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { redactText } from "@openbot/logging";

const repository = resolve(import.meta.dirname, "..");
const directory = join(repository, ".openbot-build");
const artifact = join(directory, "instance-transfer-asar-e2e.json");
const electron = String(createRequire(import.meta.url)("electron"));

await mkdir(directory, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "openbot-transfer-asar-"));
try {
  const child = join(root, "child.mjs");
  const reportPath = join(root, "report.json");
  execFileSync(
    process.execPath,
    [
      "build",
      join(import.meta.dirname, "instance-transfer-asar-e2e-child.ts"),
      "--target=node",
      "--format=esm",
      "--external=electron",
      `--outfile=${child}`,
    ],
    { cwd: repository, stdio: "pipe" },
  );
  const packedApp = join(repository, "node_modules/electron/dist/resources/default_app.asar");
  const packedAppOnMac = join(
    repository,
    "node_modules/electron/dist/Electron.app/Contents/Resources/default_app.asar",
  );
  const result = spawnSync(
    electron,
    [child, join(root, "data"), process.platform === "darwin" ? packedAppOnMac : packedApp, reportPath],
    { encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 },
  );
  const report = await readFile(reportPath, "utf8").catch(() => null);
  if (!report) throw new Error(result.stderr || result.error?.message || "The child process failed.");
  await writeFile(artifact, report);
  if (result.status !== 0) process.exitCode = 1;
  process.stdout.write(`${report}Report: ${artifact}\n`);
} catch (cause) {
  const error = redactText(cause instanceof Error ? cause.message : String(cause)).replaceAll(root, "[private-root]");
  await writeFile(artifact, `${JSON.stringify({ passed: false, error }, null, 2)}\n`);
  process.stderr.write(`Transfer .asar E2E failed: ${error}\n`);
  process.exitCode = 1;
} finally {
  await rm(root, { force: true, recursive: true });
}
