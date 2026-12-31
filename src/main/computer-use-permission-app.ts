import { execFile } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { MacPermissionId } from "@openbot/contracts/ipc";

const execFileAsync = promisify(execFile);
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9.-]+$/u;
const TCC_SERVICES: Record<MacPermissionId, string> = {
  accessibility: "Accessibility",
  "screen-recording": "ScreenCapture",
};

export function isMacOs27OrLater(platform: NodeJS.Platform, systemVersion: string): boolean {
  return platform === "darwin" && Number.parseInt(systemVersion, 10) >= 27;
}

export function applicationBundlePath(executablePath: string, platform: NodeJS.Platform): string | null {
  if (platform !== "darwin") return null;
  let directory = dirname(executablePath);
  while (directory !== dirname(directory)) {
    if (directory.endsWith(".app")) return directory;
    directory = dirname(directory);
  }
  return null;
}

export function applicationBundleName(bundlePath: string): string {
  return basename(bundlePath).replace(/\.app$/u, "");
}

export function applicationIconName(bundlePath: string, resourceNames: readonly string[]): string | null {
  const icons = resourceNames.filter((name) => name.endsWith(".icns"));
  const preferred = `${applicationBundleName(bundlePath).toLowerCase()}.icns`;
  return icons.find((name) => name.toLowerCase() === preferred) ?? icons[0] ?? null;
}

async function readApplicationBundleId(bundlePath: string): Promise<string | null> {
  const plist = join(bundlePath, "Contents", "Info.plist");
  try {
    const { stdout } = await execFileAsync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", plist], {
      timeout: 5_000,
    });
    const id = stdout.trim();
    return BUNDLE_ID_PATTERN.test(id) ? id : null;
  } catch {
    return null;
  }
}

export async function resetMacPermission(permission: MacPermissionId, bundlePath: string): Promise<void> {
  const bundleId = await readApplicationBundleId(bundlePath);
  if (!bundleId) throw new Error("Application bundle identifier was not found.");
  await execFileAsync("/usr/bin/tccutil", ["reset", TCC_SERVICES[permission], bundleId], {
    timeout: 10_000,
  });
}
