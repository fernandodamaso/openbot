import { requireOptionalNativeModule } from "expo";
import type { DictationActivityLoader } from "./dictation-activity.types";

export const dictationActivity: DictationActivityLoader = () => {
  if (!requireOptionalNativeModule("ExpoWidgets")) return null;
  const widgets: typeof import("./dictation-activity-widgets.ios") = require("./dictation-activity-widgets.ios");
  return widgets.dictationActivity();
};
