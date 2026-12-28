import { createShortcutPreference } from "./send-shortcut-preference";

const preference = createShortcutPreference<boolean>(
  "openbot:show-agent-steps",
  (stored) => stored === "true",
  String,
  import.meta.hot,
);

export const readShowAgentSteps = preference.read;
export const setShowAgentSteps = preference.save;
export const useShowAgentSteps = () => preference.mode;
