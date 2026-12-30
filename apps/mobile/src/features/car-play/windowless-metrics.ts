import { type NativeModule, requireOptionalNativeModule } from "expo";
import type { Metrics } from "react-native-safe-area-context";
import { isAndroid } from "@/shared/lib/platform";

declare class HeadlessModule extends NativeModule {
  windowless?(): boolean;
}

const NO_WINDOW: Metrics = {
  frame: { x: 0, y: 0, width: 0, height: 0 },
  insets: { top: 0, right: 0, bottom: 0, left: 0 },
};

const native = isAndroid ? requireOptionalNativeModule<HeadlessModule>("OpenBotAndroidAuto") : null;

Object.assign(globalThis, {
  openBotWindowlessMetrics: () => (native?.windowless?.() ? NO_WINDOW : undefined),
});
