export type RefusedInput = "none" | "possible" | "sent";

export class DriverRefusal extends Error {
  constructor(
    message: string,
    readonly input: RefusedInput,
    readonly advice: string,
  ) {
    super(message);
  }
}

const INPUT_TOOLS: ReadonlySet<string> = new Set([
  "click",
  "drag",
  "invoke_menu",
  "launch_app",
  "press_key",
  "scroll",
  "set_window_frame",
  "type_text",
]);

const SENT = /\bthe click was sent\b|\bafter the click\b/iu;
const POSSIBLE =
  /\bmay have (?:worked|taken effect|reached)\b|\bdelivered \d+ of\b|\binput interrupted\b|\bclicks were sent\b|\bfocus left\b|\bmay still\b/iu;
const NOT_SENT =
  /^(?:background_uipi_blocked|background_unavailable|display_asleep|element_disabled|element_not_visible|foreground_unavailable|menu_path_unavailable|screen_locked|stale_element_token|target_occluded|user_busy|window_minimized|window_pid_mismatch):|\bno (?:\w+ )?input was sent\b|\bnothing was (?:sent|done|changed)\b|\brefus(?:es|ed|ing)\b|\bstale\b/iu;

const ADVICE: readonly (readonly [RegExp, string])[] = [
  [
    /\buipi|\bintegrity level\b|\bas administrator\b/iu,
    "That app runs with administrator rights, so Glide cannot control it. Tell the user this in one short sentence, and say what they can do there themselves.",
  ],
  [/\bscreen_locked\b|\bscreen is locked\b|\bdisplay_asleep\b/iu, "The screen is locked or off."],
  [
    /\bAXEnabled=false\b|\belement_disabled\b|\bis disabled\b/iu,
    "That control is disabled now. Do first what it needs, such as a selection or a filled field, or use another control.",
  ],
  [/\bminimized\b/iu, "That window is minimized. Focus its app in one step, then continue in the next step."],
  [
    /\btarget_occluded\b|\bcovered\b|\bcovers\b/iu,
    "Another window covers that place. Focus the app of the right window first, or use a place that you can see.",
  ],
  [
    /\bmenu_path_unavailable\b/iu,
    "The app has no such menu item now. Use the exact names of its menus, or another control.",
  ],
  [/\bopened a menu\b/iu, "The app opened a menu. Choose the item in this step."],
  [
    /\bforeground_unavailable\b|\bnot foreground\b|\bdid not (?:become|report itself) (?:the )?active\b|\bbackground_unavailable\b/iu,
    "The window was not in front for that input. Focus its app in one step, then continue in the next step.",
  ],
  [/\bstale\b/iu, "The control changed before the input. Use its place in this picture."],
];

const LAUNCH_ADVICE =
  "The app did not open, or it still opens. If you cannot see it in this picture, use its exact name one time, or another way to open it.";

function refusedInput(tool: string, message: string): RefusedInput {
  if (!INPUT_TOOLS.has(tool)) return "none";
  if (SENT.test(message)) return "sent";
  if (POSSIBLE.test(message)) return "possible";
  return NOT_SENT.test(message) ? "none" : "possible";
}

export function driverRefusal(tool: string, reason: string, message: string): DriverRefusal {
  const input = refusedInput(tool, reason);
  if (input === "sent") return new DriverRefusal(message, input, "");
  const known = ADVICE.find(([pattern]) => pattern.test(reason))?.[1];
  return new DriverRefusal(message, input, known ?? (tool === "launch_app" ? LAUNCH_ADVICE : ""));
}
