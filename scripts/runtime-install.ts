import { execFileSync } from "node:child_process";
import { cp, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";

const logger = createOpenBotLogger("runtime-install");

export const RUNTIME_TARGETS = ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64", "win32-x64"] as const;
export type RuntimeTarget = (typeof RUNTIME_TARGETS)[number];

export function bundledRuntimeTarget(platform: string, architecture: string, label: string): RuntimeTarget {
  const name = `${platform}-${architecture}`;
  const target = RUNTIME_TARGETS.find((candidate) => candidate === name);
  if (!target) throw new Error(`Unsupported bundled ${label} target: ${name}`);
  return target;
}

export function runtimePath(root: string, target: RuntimeTarget): string {
  if (target === "darwin-arm64") return join(root, "mac", "arm64");
  if (target === "darwin-x64") return join(root, "mac", "x64");
  if (target === "linux-x64") return join(root, "linux", "x64");
  if (target === "linux-arm64") return join(root, "linux", "arm64");
  return join(root, "win", "x64");
}

export function plainArchiveEntries(archive: string, label: string): string[] {
  const list = (flags: string) =>
    execFileSync("tar", [flags, archive], { encoding: "utf8" }).split(/\r?\n/u).filter(Boolean);
  const names = list("-tzf");
  if (list("-tvzf").some((line) => !["-", "d"].includes(line.trimStart().charAt(0)))) {
    throw new Error(`The ${label} runtime archive contains a link or a special file.`);
  }
  return names;
}

export async function isCurrentInstallation(verify: () => Promise<void>): Promise<boolean> {
  try {
    await verify();
    return true;
  } catch {
    return false;
  }
}

export async function download(fetchImpl: typeof fetch, url: string, label: string): Promise<Buffer> {
  const attempts = 3;
  for (let attempt = 1; ; attempt += 1) {
    let response: Response | undefined;
    let failure: unknown;
    try {
      response = await fetchImpl(url, {
        headers: { "User-Agent": "OpenBot-runtime-installer" },
        redirect: "follow",
      });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      failure = error;
    }
    if (response && !response.ok) {
      failure = new Error(`${label} download failed with HTTP ${response.status}.`);
      if (response.status !== 429 && response.status < 500) throw failure;
      await response.body?.cancel();
    }
    if (attempt === attempts) throw failure;
    logger.warn(`${label} download failed (attempt ${attempt} of ${attempts}): ${String(failure)}`);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 5_000));
  }
}

export function safeArchivePathParts(name: string, label: string): string[] {
  if (name.includes("\0") || name.includes("\\")) throw new Error(`Unsafe ${label} archive path: ${name}`);
  const normalized = name.replace(/\/+$/u, "");
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/u.test(normalized)) {
    throw new Error(`Unsafe ${label} archive path: ${name}`);
  }
  const parts = normalized.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error(`Unsafe ${label} archive path: ${name}`);
  }
  return parts;
}

export async function installValidatedTree(source: string, destination: string): Promise<void> {
  const temporaryTarget = join(dirname(destination), `.${destination.split(/[\\/]/u).at(-1)}.installing`);
  await mkdir(dirname(destination), { recursive: true });
  await rm(temporaryTarget, { recursive: true, force: true });
  await cp(source, temporaryTarget, { recursive: true });
  await rm(destination, { recursive: true, force: true });
  await rename(temporaryTarget, destination);
}
