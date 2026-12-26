import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const REINSTALL_IMAGE = "UBUNTU_26_04_64BIT";
export const VERSION_PATTERN = /^\d+\.\d+\.\d+$/u;

const releaseSchema = z.object({
  tag_name: z.string(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.string(), digest: z.string().nullish() })),
});

export interface Release {
  version: string;
  url: string;
  sha256: string;
}

export function leaseweb(key: string, path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<Response> {
  return fetch(`https://api.leaseweb.com/publicCloud/v1/vps${path}`, {
    ...init,
    headers: { "X-LSW-Auth": key, "content-type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export function hostKeys(address: string): string {
  try {
    const output = execFileSync("ssh-keyscan", ["-T", "10", address], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output
      .split("\n")
      .filter((line) => line !== "" && !line.startsWith("#"))
      .map((line) => line.split(" ").slice(1).join(" "))
      .sort()
      .join("\n");
  } catch {
    return "";
  }
}

export interface RootCommandOptions {
  sshOptions?: string[];
  input?: string | undefined;
  password?: string | undefined;
  capture?: boolean | undefined;
  quiet?: boolean | undefined;
  maxBuffer: number;
}

export function runAsRoot(address: string, command: string, options: RootCommandOptions): string {
  const args = ["-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=20", "-o", "ConnectionAttempts=3"];
  args.push("-o", "ServerAliveInterval=15", ...(options.sshOptions ?? []));
  const env = { ...process.env };
  const askpass = options.password === undefined ? undefined : mkdtempSync(join(tmpdir(), "openbot-askpass-"));
  if (askpass && options.password !== undefined) {
    writeFileSync(join(askpass, "password"), options.password, { mode: 0o600 });
    writeFileSync(join(askpass, "askpass"), `#!/bin/sh\nexec cat '${join(askpass, "password")}'\n`, { mode: 0o700 });
    Object.assign(env, { SSH_ASKPASS: join(askpass, "askpass"), SSH_ASKPASS_REQUIRE: "force", DISPLAY: "none" });
    args.push("-o", "PreferredAuthentications=password", "-o", "PubkeyAuthentication=no");
  } else {
    args.push("-o", "BatchMode=yes");
  }
  try {
    const output = execFileSync("ssh", [...args, `root@${address}`, command], {
      env,
      input: options.input,
      encoding: "utf8",
      maxBuffer: options.maxBuffer,
      stdio: [
        options.input === undefined ? "ignore" : "pipe",
        options.capture ? "pipe" : "inherit",
        options.quiet ? "ignore" : "inherit",
      ],
    });
    return output ?? "";
  } finally {
    if (askpass) rmSync(askpass, { recursive: true, force: true });
  }
}

export async function newestRelease(): Promise<Release> {
  let body: unknown;
  try {
    body = JSON.parse(
      execFileSync("gh", ["api", "repos/openbot-hub/openbot/releases/latest"], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  } catch {
    const response = await fetch("https://api.github.com/repos/openbot-hub/openbot/releases/latest", {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for the newest release. Sign in to gh.`);
    body = await response.json();
  }
  const release = releaseSchema.parse(body);
  const version = release.tag_name.replace(/^v/u, "");
  const asset = release.assets.find((item) => item.name === `OpenBot-${version}-x86_64.AppImage`);
  const sha256 = asset?.digest?.replace(/^sha256:/u, "") ?? "";
  if (!VERSION_PATTERN.test(version) || !asset || !/^[0-9a-f]{64}$/u.test(sha256)) {
    throw new Error(`Release ${release.tag_name} has no x86_64 AppImage with a SHA-256.`);
  }
  if (!asset.browser_download_url.startsWith("https://github.com/openbot-hub/openbot/releases/download/")) {
    throw new Error(`The AppImage of release ${version} is not on the releases of the repository.`);
  }
  return { version, url: asset.browser_download_url, sha256 };
}
