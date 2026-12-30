import type { MobilePlatformLogoVariant } from "@openbot/brand";
import { ANDROID_PLAY_STORE_URL } from "@openbot/ui/features/mobile-app/android-play-store";
import { IOS_APP_STORE_URL } from "@openbot/ui/features/mobile-app/ios-app-store";
import type { PlatformNavigator } from "./download-platforms";

export type MobilePlatform = MobilePlatformLogoVariant;

export interface MobileAppDetails {
  href: string;
  label: string;
}

export const MOBILE_APPS: Record<MobilePlatform, MobileAppDetails> = {
  ios: {
    label: "iPhone",
    href: IOS_APP_STORE_URL,
  },
  android: {
    label: "Android",
    href: ANDROID_PLAY_STORE_URL,
  },
};

export const MOBILE_APP_ORDER: readonly MobilePlatform[] = ["ios", "android"];

export function detectMobilePlatform(source: PlatformNavigator): MobilePlatform | undefined {
  const platform =
    `${source.userAgentData?.platform ?? ""} ${source.platform ?? ""} ${source.userAgent ?? ""}`.toLowerCase();

  if (/iphone|ipad|ipod/.test(platform)) return "ios";
  if (/android/.test(platform)) return "android";
  return undefined;
}

export function isMobileDevice(source: Navigator): boolean {
  const tabletAsMac = /mac/iu.test(source.platform) && source.maxTouchPoints > 1;
  return tabletAsMac || detectMobilePlatform(source) !== undefined;
}
