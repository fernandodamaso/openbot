import { createShortcutPreference } from "./send-shortcut-preference";

const preference = createShortcutPreference<boolean>(
  "openbot:show-acp-notes",
  (stored) => stored === "true",
  String,
  import.meta.hot,
);

export const setShowAcpNotes = preference.save;
export const useShowAcpNotes = () => preference.mode;
