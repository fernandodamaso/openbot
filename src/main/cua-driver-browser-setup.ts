import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";

const DEBUGGING_OFF_REASON = "remote_debugging_off";
const UNANSWERED_PROMPT_REASON = "browser_consent_unanswered";
const AMBIGUOUS_WINDOW_CODE = "browser_binding_ambiguous";

const turnOnByHand = (page: string) =>
  `Remote debugging is off in this browser, and nothing was changed. Do not try again yet, and do not pick another window. What to do now depends on what the person did before this try. If they did not turn it on yet: ask the person at this browser to open ${page} in it, select "Allow remote debugging for this browser instance", and tell you when it is on. Never select it yourself. Then call browser_prepare one more time with the same arguments. When the browser asks to allow the connection, the person must allow it. Tell them that they can clear the same checkbox when you finish.`;
const STOP_WHEN_ALREADY_ON =
  ' If they told you before this try that it is on: stop, and do not call browser_prepare a third time on your own. Do not ask them to turn it on again. Tell them that no connection to this browser was found and that you do not know why. Ask them to check two things in the same browser window. First, on the same page, the checkbox is selected and an address shows after "Server running at:", not "starting…"; they need not send you the address. Second, the window is the normal edition of the browser: for Chrome, this is Google Chrome, not Chrome Beta, Dev or Canary. Try again only after they tell you that they corrected one of these.';

const FIND_OPEN_PROMPT =
  'Do not try again yet: each try can add one more prompt. The browser shows "Allow remote debugging?" on the window that was active last. This can be a different window from yours, also on another display. Call list_windows with the same pid and look for windows with the title of the prompt, in the language of the browser. Tell the person on which display and browser window the prompts are. If you see none, ask them to look at all windows of this browser. Ask them to select Cancel on each open prompt, because an old prompt connects nothing. Never answer a prompt yourself. Then ask them to click the browser window that you use, and to tell you when they are ready. Only then call browser_prepare one more time with the same arguments. If the browser asks again, the person must select Allow within 2 minutes.';

const PROFILE_ACCESS_OFF_REASON = "launch_grant_required";
const GIVE_GRANT_ADVICE = / Run `cua-driver grant existing-profile`[^\n]*/u;

const TURN_ON_PROFILE_ACCESS =
  'OpenBot runs the driver on this computer, and its access to signed-in browser profiles is off. Do not try again yet. Never start, stop or configure cua-driver yourself, never run cua-driver grant, and do not ask the person to do it. Ask the person to open the main OpenBot window on the computer that runs this browser, turn on "Use signed-in browser profiles" in Settings > Computer Use, and tell you when it is on. Never turn it on yourself. The change restarts Computer Use, so then call list_windows again before you call browser_prepare one more time. When the browser asks to allow the connection, the person must allow it. If the person does not want to give this access, you can still read the page with get_window_state.';

const MOVE_TO_MAIN_DISPLAY =
  'More than one window of this browser shows the same title, and the driver could not use the position to tell them apart. This can happen on a second display. Do these steps one time. First call list_windows with the same pid, and get_desktop_state with metadata_only "display". The main display starts at x 0, y 0 and has the size that this answer gives. If this window is on another display, do not ask first: move it with set_window_frame to a place fully on the main display, and keep its width and height if they fit. Move no other window, and do not ask the person to close or rename a window or tab. set_window_frame refuses a maximized window: click the restore button in its title bar by its element_token from get_window_state, then move it. If you cannot restore it, ask the person to do it. Then call get_browser_state again with the same pid, window_id and session. If it connects, tell the person in one sentence that you moved this window to the main display and why, and offer to move it back when you finish. If the window was on the main display already, or if it still does not connect, do not try again and move nothing more: work in this window with get_window_state, click with an element_token, and type_text. If the task needs more than that, tell the person.';

export function withBrowserSetupHint(result: unknown, onWindows = false): DynamicRecord | null {
  if (!isDynamicRecord(result) || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || !isDynamicRecord(structured.refusal)) return null;
  const { next_call: _nextCall, hint: driverHint, refusal, ...kept } = structured;
  const hint = nextStep(refusal, onWindows);
  if (hint === null) return null;
  const { message } = refusal;
  const corrected = typeof message === "string" ? { ...refusal, message: withoutGrantAdvice(message) } : refusal;
  return {
    ...result,
    content: contentWithHint(result.content, driverHint, hint),
    structuredContent: { ...kept, refusal: corrected, hint },
  };
}

function nextStep({ code, detail }: DynamicRecord, onWindows: boolean): string | null {
  if (code === AMBIGUOUS_WINDOW_CODE) return onWindows ? MOVE_TO_MAIN_DISPLAY : null;
  if (!isDynamicRecord(detail)) return null;
  if (detail.reason === PROFILE_ACCESS_OFF_REASON) return TURN_ON_PROFILE_ACCESS;
  if (detail.reason === UNANSWERED_PROMPT_REASON) return FIND_OPEN_PROMPT;
  if (detail.reason !== DEBUGGING_OFF_REASON || typeof detail.settings_page !== "string") return null;
  return turnOnByHand(detail.settings_page) + STOP_WHEN_ALREADY_ON;
}

function withoutGrantAdvice(text: string): string {
  return text.replace(GIVE_GRANT_ADVICE, "");
}

function contentWithHint(content: readonly unknown[], driverHint: unknown, hint: string): unknown[] {
  let placed = false;
  const items = content.map((item) => {
    if (placed || !isDynamicRecord(item) || item.type !== "text" || typeof item.text !== "string") return item;
    placed = true;
    const reason = typeof driverHint === "string" ? item.text.replace(`\nNext: ${driverHint}`, "") : item.text;
    return { ...item, text: `${withoutGrantAdvice(reason)}\nNext: ${hint}` };
  });
  return placed ? items : [...items, { type: "text", text: `Next: ${hint}` }];
}
