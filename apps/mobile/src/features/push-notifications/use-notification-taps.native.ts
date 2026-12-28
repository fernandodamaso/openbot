import { expoGoOnAndroid } from "@/shared/lib/expo-go";

function load(): typeof import("./notification-taps.native") {
  if (expoGoOnAndroid())
    return {
      dismissChatNotifications: () => undefined,
      installNotificationHandler: () => undefined,
      shownReplyNotifications: async () => [],
      useNotificationTaps: () => undefined,
    };
  return require("./notification-taps.native");
}

export const { dismissChatNotifications, installNotificationHandler, shownReplyNotifications, useNotificationTaps } =
  load();
