import type { PlatformLogoVariant } from "@openbot/brand";
import { OPENBOT_DOWNLOAD_LINKS } from "./landing-links";

export type DownloadPlatform = PlatformLogoVariant;

export interface DownloadPlatformDetails {
  description: string;
  href: string;
  label: string;
}

export interface PlatformNavigator {
  platform?: string;
  userAgent?: string;
  userAgentData?: {
    platform?: string;
  };
}

export const DOWNLOAD_PLATFORMS: Record<DownloadPlatform, DownloadPlatformDetails> = {
  macos: {
    label: "macOS",
    description: "macOS 13+ · Apple silicon",
    href: OPENBOT_DOWNLOAD_LINKS.macos,
  },
  windows: {
    label: "Windows",
    description: "Windows 10+ · x64",
    href: OPENBOT_DOWNLOAD_LINKS.windows,
  },
  linux: {
    label: "Linux",
    description: "x64 · AppImage",
    href: OPENBOT_DOWNLOAD_LINKS.linux,
  },
};

export const DOWNLOAD_PLATFORM_ORDER: readonly DownloadPlatform[] = ["macos", "windows", "linux"];

export function detectDownloadPlatform(source: PlatformNavigator): DownloadPlatform | undefined {
  const platform =
    `${source.userAgentData?.platform ?? ""} ${source.platform ?? ""} ${source.userAgent ?? ""}`.toLowerCase();

  if (/windows|win32|win64/.test(platform)) return "windows";
  if (/macintosh|macintel|mac os|iphone|ipad|ipod|mac/.test(platform)) return "macos";
  if (/linux|x11|ubuntu|debian|fedora|android|cros/.test(platform)) return "linux";
  return undefined;
}
