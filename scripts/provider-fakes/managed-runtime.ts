import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ProviderRuntimeSnapshot } from "@openbot/contracts/ipc";
import lockValue from "../../native-runtime.lock.json";
import type { ProviderRuntimeManager } from "../../src/main/provider-runtime-manager";
import { parseAgentRuntimeLock } from "../agent-runtime-lock";

export const sha256 = (value: Buffer): string => createHash("sha256").update(value).digest("hex");

export function nextRuntimeStatus(
  manager: ProviderRuntimeManager,
  label: string,
  check: (snapshot: ProviderRuntimeSnapshot) => boolean,
  timeoutMs: number,
): Promise<ProviderRuntimeSnapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), timeoutMs);
    const listener = (snapshot: ProviderRuntimeSnapshot) => {
      if (!check(snapshot)) return;
      clearTimeout(timer);
      manager.off("status", listener);
      resolve(snapshot);
    };
    manager.on("status", listener);
  });
}

export function fakeCodexRelease(root: string, version: string, tools = { host: "host", rg: "rg" }) {
  const packageRoot = join(root, "package");
  mkdirSync(join(packageRoot, "bin"), { recursive: true });
  mkdirSync(join(packageRoot, "codex-path"), { recursive: true });
  const program = Buffer.from(`#!/bin/sh\necho "codex-cli ${version}"\n`);
  writeFileSync(join(packageRoot, "bin", "codex"), program, { mode: 0o755 });
  writeFileSync(join(packageRoot, "bin", "codex-code-mode-host"), tools.host);
  writeFileSync(join(packageRoot, "codex-path", "rg"), tools.rg);
  writeFileSync(join(packageRoot, "codex-package.json"), JSON.stringify({ version }));
  const archivePath = join(root, "codex.tar.gz");
  execFileSync("tar", ["-czf", archivePath, "-C", packageRoot, "bin", "codex-path", "codex-package.json"]);
  const archive = readFileSync(archivePath);
  const license = Buffer.from("Apache License 2.0 (test copy)\n");
  const pinned = parseAgentRuntimeLock(lockValue);
  const lock = {
    ...pinned,
    codex: {
      ...pinned.codex,
      version,
      tag: `rust-v${version}`,
      licenseSha256: sha256(license),
      artifacts: {
        ...pinned.codex.artifacts,
        "linux-x64": {
          ...pinned.codex.artifacts["linux-x64"],
          assetSha256: sha256(archive),
          downloadBytes: archive.length,
          installedBytes: 1_000_000,
        },
      },
    },
  };
  return { program, archive, license, pinned, lock };
}
