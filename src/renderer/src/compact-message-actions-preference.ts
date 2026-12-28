import { createShortcutPreference } from "./send-shortcut-preference";

const preference = createShortcutPreference<boolean>(
  "openbot:compact-message-actions",
  (stored) => stored !== "false",
  String,
  import.meta.hot,
);

export const readCompactMessageActions = preference.read;
export const setCompactMessageActions = preference.save;
export const useCompactMessageActions = () => preference.mode;
