import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { jsonWithoutBinaryText } from "../backend/mcp-result-text";
import { withBrowserSetupHint } from "./cua-driver-browser-setup";
import type { LinuxDesktopShell } from "./linux-desktop-entry";

const CLICK_TOOL = "click";
const RUN_STEPS_TOOL = "run_steps";
const SET_VALUE_TOOL = "set_value";
const UNCONFIRMED_CODE = "effect_unconfirmed";
const UNCONFIRMED_PRESS = /(?:^|: )AX action failed: AXUIElementPerformAction\(AXPress\) returned (-25204|-25205)$/u;
const FAILED_ACTION_LINE = "ERROR (action): ";

const STRUCTURED_TEXT_LABEL = "structuredContent as JSON, copied by OpenBot for clients that show only text:";

const MAX_STRUCTURED_TEXT_CHARS = 65_536;

const ELEMENT_ADDRESS_NOTE =
  "To act on an element, send element_token as snapshot_id:row, with this snapshot_id and the row number that the tree in the result text shows.";

const MENU_STOPPED_REPORT = "input interrupted: target opened a menu";

const MENU_STOPPED_LEAD =
  "The app opened a menu, and then the driver refused the next input in this call. The calls before that took effect, so do not run this step list again. Call get_window_state for the same window now. If it does not show the menu, call get_desktop_state to see if the menu is still open. If it is open, choose the item in a separate call with the same pid and window_id, not in run_steps. If it is closed, or the click has no effect, call invoke_menu with the full path to the item. For each later menu, open it and choose its item in separate calls too.";

const FRONT_TIME_REPORT = "input interrupted: borrowed focus expired";

const FRONT_TIME_LEAD =
  "The calls before the failed one took effect, so do not run this whole step list again. Call get_window_state for the same window and see if the failed call did something. Then call bring_to_front with the same pid and window_id, and send all actions that are missing in one call. Without bring_to_front, one call can keep a window in front only for 2 seconds in total, and for 250 ms without input. The driver stopped for this reason. Only if you may not bring the window to the front, or that is refused, send each missing action in its own call.";

const FOCUS_LEFT_REPORT = "foreground_unavailable: focus left the guarded window";

const FOCUS_LEFT_LEAD =
  "The driver refused this input, because it could not confirm that the window is active and has the keyboard focus. In run_steps, the steps before it did run, so do not run the whole step list again. Call get_window_state for the same window and see what is still missing. Call bring_to_front with the same pid and window_id, then send only the first missing action again, one time. Only if the same refusal comes back, stop input that names this window: this desktop cannot confirm the active window. Then use desktop input for it, with each action in its own call and not in run_steps. Call get_desktop_state. If the control is visible there and no other window covers it, call click with scope desktop and its x,y from that picture, and no pid, window_id or element_token. To type, click the field in the same way first, check in a new picture that this field has the focus, then call type_text with scope desktop and no pid or window_id. Look at the result after each action. If something covers the control, or desktop input is refused too, tell the user what stops you.";

const LAUNCH_TOOL = "launch_app";
const UNFINISHED_LAUNCH =
  /Launch of "[^\n]*" timed out after \d+s — the target likely has no registered handler|the standard-user launch helper did not finish within \d+s/u;
const UNREPORTED_LAUNCH = /the standard-user launch helper exited with code 0x[\da-f]+ without a result/u;

const STOPPED_WAITING =
  "The driver only stopped waiting for Windows, so its message does not prove that the launch failed or was aborted, and the cause that it gives is a guess.";
const LOST_LAUNCH_REPORT =
  "The part of the driver that opens the app ended without a report, so its message does not prove that the launch failed. The driver also does not know that it opened the app, so kill_app can refuse to close it: then close the app in its own window, or ask the user to close it.";

const unknownLaunchLead = (reason: string) =>
  `The result of this launch is unknown: the app can be open already, or it can still open. Do not launch it again before you call list_windows with no app and no pid. ${reason} If the list shows a window that this launch opened, continue with that window. A window that was there before the launch does not prove that it worked. If there is no new window, call get_desktop_state: a Windows prompt can wait for an answer. Leave that prompt to the user, tell them that it waits for them, and do not launch the app again while it is open. If there is no prompt, call list_windows one more time. If the app is still missing, launch it one more time at most, then tell the user.`;

const ACTIVATED_WINDOW_CODE = "bring_to_front_exact_window_verified";

const COVERED_WINDOW_LEAD =
  "The window is active, but another window still covers part or all of it (observed.occluding_window). Do not say that it is in front or that the user can see it. Call get_desktop_state now to see what shows. A click with delivery_mode foreground or scope desktop goes to the other window at a covered point, so do not send one there. An element action, or a background click with this pid and window_id, can still reach this window. When it must be visible, move it to a free place with set_window_frame, or ask the user to move the other window.";

const DISABLED_CODE = "element_disabled";
const DISABLED_CONTROL_TOOLS: ReadonlySet<string> = new Set([CLICK_TOOL, RUN_STEPS_TOOL, SET_VALUE_TOOL]);
const DISABLED_CONTROL = /refusing (AXPress|set_value): the target reports AXEnabled=false/u;
const BACKGROUND_ONLY_DISABLED = 'retry with delivery_mode:"foreground"';

const DISABLED_CONTROL_FACTS =
  "The driver sent nothing to this control. The app reports it as disabled, but some apps, such as Logic Pro, report that also for controls that work. Look at the control in the window picture. If it is dimmed, or if a missing selection or field explains the report, follow the driver message below.";

const DISABLED_PRESS_LEAD = `${DISABLED_CONTROL_FACTS} If it looks usable, do not press it by element again. Do these steps once: call bring_to_front with its pid and window_id, call get_window_state for a new picture, then call click with the x,y of the control in that picture, the same pid and window_id, delivery_mode foreground and no element_token. Then call get_desktop_state, not get_window_state: a menu that the click opened is a separate window, so the window picture looks unchanged. Do not click again before that. If the window is not on the main display, or the click does not work, do not click again: ask the user in one plain sentence to operate the control.`;

const DISABLED_VALUE_LEAD = `${DISABLED_CONTROL_FACTS} If it looks usable, do not send set_value to it again. If it is a button or a picker, call click with its element_token: that answer says how to continue. For another control, ask the user in one plain sentence to set it.`;

const MESSAGE_HINT = "Do what the message says before the driver message.";

const UNSENT_CLICK_TOOLS: ReadonlySet<string> = new Set([CLICK_TOOL, RUN_STEPS_TOOL]);
const UNSENT_CLICK =
  /AT-SPI element click failed: X11 error X11Error \{ error_kind: Window, error_code: 3, sequence: 1,[^\n]*request_name: Some\("GetWindowAttributes"\) \}/u;
const NO_POINTER_FALLBACK = "foreground_unavailable: this Wayland element has no pointer fallback";
const NO_BACKGROUND_INPUT = "the requested target has no focus-free input backend";

const UNSENT_CLICK_LEAD =
  "The driver sent no pointer click to this element: the element has no action that this click can use, or its window is closed. In run_steps, the steps before this click did run. Do not click this element again by its element_token, role or name, in any delivery mode. Call get_window_state for a new picture first. A GNOME menu button shows as two elements with the same name: a button with no actions, and in it a toggle button with the action click. If you wanted to press such a button and the window shows that toggle button, click the toggle button once, then read the window before another click. If there is no such toggle button, for example for a row of a list, call click once with the x,y of the control in that picture, the same pid and window_id, delivery_mode foreground and no element_token, then read the window. If that click is refused or changes nothing, do not click again: ask the user in one plain sentence to click the control.";

const UNSENT_CLICK_STEP_LEAD =
  "The driver sent no pointer click in this step. Do what the message of this answer says.";

const INCOMPLETE_TYPING_CODE = "type_text_incomplete";
const NO_TYPING_PROGRESS =
  /type_text incomplete: delivered 0 of (\d+) character\(s\)([^;\n]*); retry only the remaining suffix/u;
const RESEND_HINT =
  "Only the first 0 characters landed. Read the field to confirm, then type only the missing rest; do not resend it all.";
const LIST_WINDOWS_TOOL = "list_windows";
const HIDDEN_WINDOW_TYPING_RULE =
  "Do not type or set this text again while its window is not on the screen. The text can be there already, and an empty read of a hidden window proves nothing. If the window cannot be made visible, tell the user to look at it.";
const UNCONFIRMED_TYPING_HINT =
  "Call list_windows to see if the window is on the screen, before you type anything again. Do what the message says.";
const UNCONFIRMED_TYPING_FACTS =
  "but the field did not show the text in time. The text can still arrive late, and it can then be there twice. A window that is hidden or on another Space can read as empty until it is visible, so an empty read of a hidden window proves nothing. Do not type the text again now.";
const VISIBLE_WINDOW_STEPS =
  "If its is_on_screen is true, do not bring it to the front: call get_window_state without since. If it is false, call bring_to_front with the same pid and window_id, then get_window_state without since. The field of a visible window can be slow: if the text is not there, call get_window_state one more time, after the result of the first call. Type only what two new reads of the visible window, both made after this answer, show as missing. A read from before you typed does not count. Do not type again if the window is not in the list, if it does not become visible, or if you may not bring it to the front: tell the user that the text can be there already, and that the window must be visible to check it.";

const NO_WINDOW_FOR_PID = /No windows found for pid \d+\. Provide window_id\./u;
const UNLISTED_APP_LEAD =
  "A running app that is missing from the full window list cannot be reached with another Computer Use tool, also not with a screenshot or bring_to_front. It stays missing until the user closes it fully and opens it again, and only the user can do that. An empty answer does not prove that the app is closed or has no window. On this desktop, an app that was open before Computer Use started can be missing from the list. Chrome does this, and other browsers and apps built on Chromium can do it too. It does not help to make the window visible, to open a new window, to change a setting in the app or to try again. First call list_windows once with no app and no pid, because the app can have another name there. If the app is not in that list but it runs, ask the user in plain words to save their work, close the app fully, and open it again while OpenBot stays open. In Chrome, that is the menu with the three dots, then Exit: it is not sufficient to close the window. Do not close, stop or restart the app yourself, and do not open a second copy. When the user says that it is open again, look for the window by app name, because the pid is new. If the app was opened again and is still missing, do not ask for another restart: tell the user that you cannot find its window and do not know why.";

const PASSWORD_HELPER_REFUSAL =
  /security or consent prompt \((?:(?:org\.kde\.)?polkit-kde-authentication-agent-1|ksecretd|kwalletd[56])\), so nothing was sent/u;
const PASSWORD_HELPER_LEAD =
  "The driver sent nothing for this action. In run_steps, the steps before it did run. A KDE password helper stopped the action, not the window that you addressed. KDE has more than one: polkit-kde-authentication-agent-1 asks for permissions, and ksecretd and kwalletd ask for the password of the wallet. They run in the background, and the driver can count one as an open prompt also when no prompt is open. The driver names only the first helper that it finds, and the open prompt can belong to another one. The driver then refuses clicks and typing in every app. Call list_windows now, after this refusal and before you answer, and read the entry of every password helper, not only of the one that the driver names. Do this after each refusal, also if you did it before in this chat: a prompt can open or close at any time, so an earlier list or size does not count. If the width and height of any of them are above 0, a password or permission prompt is open: leave it to the user, tell them that it waits for them, and wait. If they are 0 for all of them, the driver found no prompt window, and its refusal is most likely a mistake. That is not proof, so do not say that a prompt is open, and do not promise that none is. Tell the user in plain words that a KDE password helper in the background blocks your clicks and typing on this computer, and that you see no open password prompt. Ask them to look at the screen: if a prompt is there, it is for them to answer. If not, ask them to do this one step by hand. Do not send this input again or in another way unless the user says that they answered a prompt, and do not stop a helper or change a setting of the driver. When the user asks you to try again or asks about this later, call list_windows again before you answer, also when you send no input.";

const REPEATED_TEXT_MIN_CHARS = 256;

export function rewriteCallAnswer(
  parsed: DynamicRecord,
  tool?: string,
  atPoint = false,
  waylandShell: LinuxDesktopShell | null = null,
  onWindows = false,
): string | null {
  if (parsed.ok === false) return refusalWithMessage(parsed);
  if (parsed.ok !== true) return null;
  const changed =
    withUnconfirmedPress(parsed.result, tool) ??
    withBrowserSetupHint(parsed.result, onWindows) ??
    withDisabledControlLead(parsed.result, tool) ??
    withUnsentClickLead(parsed.result, tool, atPoint) ??
    withUnconfirmedTyping(parsed.result) ??
    withStoppedInputLead(parsed.result, tool, MENU_STOPPED_REPORT, MENU_STOPPED_LEAD) ??
    withStoppedInputLead(parsed.result, tool, FRONT_TIME_REPORT, FRONT_TIME_LEAD) ??
    withStoppedInputLead(parsed.result, tool, FOCUS_LEFT_REPORT, FOCUS_LEFT_LEAD) ??
    withRefusedInputLead(parsed.result, FOCUS_LEFT_REPORT, FOCUS_LEFT_LEAD) ??
    withUnfinishedLaunchLead(parsed.result, tool) ??
    withCoveredWindowLead(parsed.result) ??
    (waylandShell === "gnome" ? withUnlistedAppLead(parsed.result, tool) : null) ??
    (waylandShell === "kde" ? withPasswordHelperLead(parsed.result) : null);
  const copied = withStructuredText(changed ?? parsed.result) ?? changed;
  const result = withErrorReason(copied ?? parsed.result) ?? copied;
  return result ? JSON.stringify({ ...parsed, result }) : null;
}

function withUnconfirmedPress(result: unknown, tool: string | undefined): DynamicRecord | null {
  if (!isDynamicRecord(result) || result.isError !== true || !Array.isArray(result.content)) return null;
  if (tool === CLICK_TOOL) return unconfirmedClick(result, result.content);
  if (tool === RUN_STEPS_TOOL) return unconfirmedStep(result, result.content);
  return null;
}

function unconfirmedClick(result: DynamicRecord, content: readonly unknown[]): DynamicRecord | null {
  const structured = result.structuredContent ?? {};
  if (!isDynamicRecord(structured) || Object.hasOwn(structured, "code")) return null;
  const [driverText] = textItems(content);
  const press = driverText === undefined ? null : unconfirmedPress(driverText);
  if (!press) return null;
  return {
    ...result,
    content: content.map((item) =>
      isDynamicRecord(item) && item.text === driverText ? { ...item, text: press.message } : item,
    ),
    structuredContent: { ...structured, code: UNCONFIRMED_CODE, ax_error: press.axError, message: press.message },
  };
}

function unconfirmedStep(result: DynamicRecord, content: readonly unknown[]): DynamicRecord | null {
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || Object.hasOwn(structured, "code") || !Array.isArray(structured.steps))
    return null;
  const { failed_step: index } = structured;
  if (typeof index !== "number") return null;
  return unconfirmedStepAt({ ...result, structuredContent: structured }, content, structured.steps, index);
}

function unconfirmedStepAt(
  result: DynamicRecord & { structuredContent: DynamicRecord },
  content: readonly unknown[],
  steps: readonly unknown[],
  index: number,
): DynamicRecord | null {
  const step = steps[index];
  if (!isDynamicRecord(step) || step.phase !== "action" || Object.hasOwn(step, "code")) return null;
  const driverText = typeof step.message === "string" ? step.message : null;
  const press = driverText === null ? null : unconfirmedPress(driverText);
  if (!press) return null;
  const failedLine = `${FAILED_ACTION_LINE}${driverText}`;
  return {
    ...result,
    content: content.map((item) =>
      isDynamicRecord(item) && typeof item.text === "string" && item.text.includes(failedLine)
        ? { ...item, text: item.text.replace(failedLine, () => `${FAILED_ACTION_LINE}${press.message}`) }
        : item,
    ),
    structuredContent: {
      ...result.structuredContent,
      code: UNCONFIRMED_CODE,
      steps: steps.map((item, at) =>
        at === index ? { ...step, code: UNCONFIRMED_CODE, ax_error: press.axError, message: press.message } : item,
      ),
    },
  };
}

function unconfirmedPress(driverText: string): { axError: number; message: string } | null {
  const detail = driverText.trim();
  const axError = UNCONFIRMED_PRESS.exec(detail)?.[1];
  if (axError === undefined) return null;
  return { axError: Number(axError), message: sourceText("error.computerUse.pressUnconfirmed", { detail }) };
}

export function parseAnswerLine(line: string): DynamicRecord | null {
  let unsafeInteger = false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line, (_key, value: unknown) => {
      if (typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)) unsafeInteger = true;
      return value;
    });
  } catch {
    return null;
  }
  return !unsafeInteger && isDynamicRecord(parsed) ? parsed : null;
}

function withStoppedInputLead(
  result: unknown,
  tool: string | undefined,
  report: string,
  lead: string,
): DynamicRecord | null {
  if (!isDynamicRecord(result) || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || !stoppedWith(report, structured, tool)) return null;
  if (result.isError === true) return withDriverText(result, (text) => afterLead(lead, text));
  return withSuccessLead({ ...result, structuredContent: structured }, result.content, lead);
}

function stoppedWith(report: string, { steps }: DynamicRecord, tool: string | undefined): boolean {
  if (tool !== RUN_STEPS_TOOL || !Array.isArray(steps)) return false;
  return steps.some(
    (step) =>
      isDynamicRecord(step) && step.ok === false && typeof step.message === "string" && step.message.includes(report),
  );
}

function withRefusedInputLead(result: unknown, report: string, lead: string): DynamicRecord | null {
  if (!isDynamicRecord(result) || !isDynamicRecord(result.structuredContent)) return null;
  const { refusal } = result.structuredContent;
  if (!isDynamicRecord(refusal) || typeof refusal.message !== "string" || !refusal.message.includes(report))
    return null;
  return withDriverText(result, (text) => afterLead(lead, text));
}

export function isUnfinishedLaunch(driverText: string): boolean {
  return unfinishedLaunchLead(driverText) !== null;
}

function unfinishedLaunchLead(driverText: string): string | null {
  if (UNFINISHED_LAUNCH.test(driverText)) return unknownLaunchLead(STOPPED_WAITING);
  return UNREPORTED_LAUNCH.test(driverText) ? unknownLaunchLead(LOST_LAUNCH_REPORT) : null;
}

function withUnfinishedLaunchLead(result: unknown, tool: string | undefined): DynamicRecord | null {
  if (tool !== LAUNCH_TOOL) return null;
  const led = withDriverText(result, (text) => {
    const lead = unfinishedLaunchLead(text);
    return lead === null ? null : afterLead(lead, text);
  });
  if (!led) return null;
  const structured = isDynamicRecord(led.structuredContent) ? led.structuredContent : {};
  return {
    ...led,
    structuredContent: { ...structured, code: UNCONFIRMED_CODE, effect: "unverifiable", retryable: false },
  };
}

function withDisabledControlLead(result: unknown, tool: string | undefined): DynamicRecord | null {
  if (tool === undefined || !DISABLED_CONTROL_TOOLS.has(tool) || !isDynamicRecord(result)) return null;
  const structured = result.structuredContent;
  const led = withDriverText(result, (text) => {
    const lead = disabledControlLead(text);
    return lead === null ? null : afterLead(lead, withDriverAdvice(text, structured));
  });
  if (!led || !isDynamicRecord(structured)) return led;
  const steps = Array.isArray(structured.steps) ? { steps: structured.steps.map(withDisabledHint) } : {};
  return { ...led, structuredContent: { ...withDisabledHint(structured), ...steps } };
}

function disabledControlLead(driverText: string): string | null {
  const action = DISABLED_CONTROL.exec(driverText)?.[1];
  if (action === undefined || driverText.includes(BACKGROUND_ONLY_DISABLED)) return null;
  return action === SET_VALUE_TOOL ? DISABLED_VALUE_LEAD : DISABLED_PRESS_LEAD;
}

function withDriverAdvice(driverText: string, structured: unknown): string {
  const steps = isDynamicRecord(structured) && Array.isArray(structured.steps) ? structured.steps : [];
  const refused = steps.find((step) => isDynamicRecord(step) && step.code === DISABLED_CODE);
  const advice = isDynamicRecord(refused) ? refused.hint : undefined;
  if (typeof advice !== "string" || driverText.includes(advice)) return driverText;
  return `${driverText}\nNext: ${advice}`;
}

function withDisabledHint<T>(value: T): T | DynamicRecord {
  if (!isDynamicRecord(value) || value.code !== DISABLED_CODE) return value;
  const { next_call: _driverCall, ...rest } = value;
  return { ...rest, hint: MESSAGE_HINT };
}

function withUnsentClickLead(result: unknown, tool: string | undefined, atPoint: boolean): DynamicRecord | null {
  if (tool === undefined || !UNSENT_CLICK_TOOLS.has(tool) || !isDynamicRecord(result)) return null;
  const { structuredContent: structured } = result;
  const steps = isDynamicRecord(structured) && Array.isArray(structured.steps) ? structured.steps : [];
  const onElement = tool === CLICK_TOOL ? !atPoint : steps.some(isRefusedElementStep);
  const led = withDriverText(result, (text) =>
    isUnsentClick(text, onElement) ? afterLead(UNSENT_CLICK_LEAD, text) : null,
  );
  if (!led || !isDynamicRecord(structured)) return led;
  const reported = steps.length > 0 ? { steps: steps.map(withUnsentClickStep) } : {};
  return { ...led, structuredContent: { ...withoutRetryAdvice(structured), ...reported } };
}

function isUnsentClick(driverText: string, onElement: boolean): boolean {
  if (UNSENT_CLICK.test(driverText) || driverText.includes(NO_POINTER_FALLBACK)) return true;
  return onElement && driverText.includes(NO_BACKGROUND_INPUT);
}

function isRefusedElementStep(step: unknown): boolean {
  if (!isDynamicRecord(step) || step.tool !== CLICK_TOOL || step.ok !== false) return false;
  return isDynamicRecord(step.target) && typeof step.target.element === "string";
}

function withUnsentClickStep<T>(step: T): T | DynamicRecord {
  if (!isDynamicRecord(step) || typeof step.message !== "string") return step;
  if (!isUnsentClick(step.message, isRefusedElementStep(step))) return step;
  return { ...withoutRetryAdvice(step), message: afterLead(UNSENT_CLICK_STEP_LEAD, step.message) };
}

function withoutRetryAdvice(value: DynamicRecord): DynamicRecord {
  if (typeof value.hint !== "string") return value;
  const { next_call: _driverCall, suggestion: _retry, escalation: _foreground, ...rest } = value;
  return { ...rest, hint: MESSAGE_HINT };
}

function withUnconfirmedTyping(result: unknown): DynamicRecord | null {
  if (!isDynamicRecord(result) || !isDynamicRecord(result.structuredContent)) return null;
  const { structuredContent: structured } = result;
  const steps = Array.isArray(structured.steps) ? structured.steps : [];
  const unconfirmed = [structured, ...steps].find(isUnconfirmedTyping);
  if (!unconfirmed) return null;
  const corrected = withDriverText(result, (text) => unconfirmedTypingText(text, typedWindow(unconfirmed)));
  if (!corrected) return null;
  const reported = steps.length > 0 ? { steps: steps.map(withUnconfirmedTypingReport) } : {};
  return { ...corrected, structuredContent: { ...withUnconfirmedTypingReport(structured), ...reported } };
}

function isUnconfirmedTyping(value: unknown): value is DynamicRecord {
  if (!isDynamicRecord(value) || value.code !== INCOMPLETE_TYPING_CODE) return false;
  return value.delivered_chars === 0 || (typeof value.message === "string" && NO_TYPING_PROGRESS.test(value.message));
}

function typedWindow({ next_call: driverCall }: DynamicRecord): DynamicRecord | null {
  return isDynamicRecord(driverCall) && isDynamicRecord(driverCall.arguments) ? driverCall.arguments : null;
}

function withUnconfirmedTypingReport<T>(value: T): T | DynamicRecord {
  if (!isUnconfirmedTyping(value)) return value;
  const { delivered_chars: _count, retry_from_character: _offset, next_call: _driverCall, message, ...rest } = value;
  const window = typedWindow(value);
  const said = typeof message === "string" ? { message: unconfirmedTypingText(message, window) ?? message } : {};
  return {
    ...rest,
    ...said,
    ...windowListCall(window),
    code: UNCONFIRMED_CODE,
    effect: "unverifiable",
    retryable: false,
    hint: UNCONFIRMED_TYPING_HINT,
  };
}

function windowListCall(window: DynamicRecord | null): DynamicRecord {
  if (typeof window?.pid !== "number") return {};
  const session = typeof window.session === "string" ? { session: window.session } : {};
  return { next_call: { tool: LIST_WINDOWS_TOOL, arguments: { pid: window.pid, ...session } } };
}

function unconfirmedTypingText(driverText: string, window: DynamicRecord | null): string | null {
  if (!NO_TYPING_PROGRESS.test(driverText)) return null;
  const target =
    typeof window?.window_id === "number" ? `window_id ${window.window_id}` : "the window that you typed in";
  const corrected = driverText
    .replace(
      NO_TYPING_PROGRESS,
      (_sentence, requested: string, route: string) =>
        `type_text sent the keys for ${requested} character(s)${route}, ${UNCONFIRMED_TYPING_FACTS} First call list_windows with the same pid and find ${target}. ${VISIBLE_WINDOW_STEPS}`,
    )
    .replace(RESEND_HINT, () => UNCONFIRMED_TYPING_HINT);
  return `${HIDDEN_WINDOW_TYPING_RULE}\n${corrected}`;
}

function afterLead(lead: string, driverText: string): string {
  return `${lead}\nDriver message: ${driverText}`;
}

function withDriverText(result: unknown, rewrite: (driverText: string) => string | null): DynamicRecord | null {
  if (!isDynamicRecord(result) || result.isError !== true || !Array.isArray(result.content)) return null;
  for (const [at, item] of result.content.entries()) {
    if (!isDynamicRecord(item) || item.type !== "text" || typeof item.text !== "string") continue;
    const text = rewrite(item.text);
    if (text !== null) return { ...result, content: result.content.with(at, { ...item, text }) };
  }
  return null;
}

function withCoveredWindowLead(result: unknown): DynamicRecord | null {
  if (!isDynamicRecord(result) || result.isError === true || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || structured.code !== ACTIVATED_WINDOW_CODE) return null;
  const effect = structured.exact_window_effect;
  if (!isDynamicRecord(effect) || effect.unobstructed !== false) return null;
  return withSuccessLead({ ...result, structuredContent: structured }, result.content, COVERED_WINDOW_LEAD);
}

function withUnlistedAppLead(result: unknown, tool: string | undefined): DynamicRecord | null {
  if (tool !== LIST_WINDOWS_TOOL)
    return withDriverText(result, (text) => (NO_WINDOW_FOR_PID.test(text) ? afterLead(UNLISTED_APP_LEAD, text) : null));
  if (!isDynamicRecord(result) || result.isError === true || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || !Array.isArray(structured.windows) || structured.windows.length > 0) return null;
  return withSuccessLead({ ...result, structuredContent: structured }, result.content, UNLISTED_APP_LEAD);
}

function withPasswordHelperLead(result: unknown): DynamicRecord | null {
  const led = withDriverText(result, (text) =>
    PASSWORD_HELPER_REFUSAL.test(text) ? afterLead(PASSWORD_HELPER_LEAD, text) : null,
  );
  if (!led || !isDynamicRecord(led.structuredContent)) return led;
  const { steps, ...structured } = led.structuredContent;
  const reported = Array.isArray(steps) ? { steps: steps.map(withPasswordHelperHint) } : {};
  return { ...led, structuredContent: { ...withPasswordHelperHint(structured), ...reported } };
}

function withPasswordHelperHint<T>(value: T): T | DynamicRecord {
  if (!isDynamicRecord(value) || typeof value.hint !== "string") return value;
  const said = isDynamicRecord(value.refusal) ? value.refusal.message : value.message;
  return typeof said === "string" && PASSWORD_HELPER_REFUSAL.test(said) ? { ...value, hint: MESSAGE_HINT } : value;
}

function withSuccessLead(
  result: DynamicRecord & { structuredContent: DynamicRecord },
  content: readonly unknown[],
  lead: string,
): DynamicRecord | null {
  const [driverText] = textItems(content);
  if (driverText === undefined) return null;
  return {
    ...result,
    content: content.map((item) =>
      isDynamicRecord(item) && item.text === driverText ? { ...item, text: afterLead(lead, driverText) } : item,
    ),
    structuredContent: { message: lead, ...result.structuredContent },
  };
}

function withErrorReason(result: unknown): DynamicRecord | null {
  if (!isDynamicRecord(result) || result.isError !== true || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent ?? {};
  if (!isDynamicRecord(structured) || Object.hasOwn(structured, "message")) return null;
  const message = textItems(result.content)
    .filter((text) => text.length > 0 && !text.startsWith(STRUCTURED_TEXT_LABEL))
    .join("\n");
  if (message.length === 0) return null;
  const marked = ["code", "refusal", "status"].some((key) => Object.hasOwn(structured, key));
  const code = marked ? {} : { code: "tool_invocation_failed" };
  return { ...result, structuredContent: { ...structured, ...code, message } };
}

function refusalWithMessage(answer: DynamicRecord): string | null {
  const { error, exit_code: exitCode } = answer;
  if (typeof error !== "string" || error.length === 0) return null;
  return JSON.stringify({
    ok: true,
    result: {
      content: [{ type: "text", text: error }],
      isError: true,
      structuredContent: {
        exit_code: typeof exitCode === "number" ? exitCode : 1,
        code: "tool_invocation_failed",
        message: error,
      },
    },
  });
}

function withStructuredText(result: unknown): DynamicRecord | null {
  if (!isDynamicRecord(result) || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured)) return null;
  const texts = textItems(result.content);
  if (texts.some((text) => text.startsWith(STRUCTURED_TEXT_LABEL))) return null;
  const copy = compactCopy(structured, texts);
  if (Object.keys(copy).length === 0) return null;
  return { ...result, content: [...result.content, { type: "text", text: structuredText(copy) }] };
}

function textItems(content: readonly unknown[]): string[] {
  return content.flatMap((item) =>
    isDynamicRecord(item) && item.type === "text" && typeof item.text === "string" ? [item.text] : [],
  );
}

function compactCopy(structured: DynamicRecord, texts: readonly string[]): DynamicRecord {
  const elements = structured.elements;
  const hasElements = Array.isArray(elements);
  const fields = Object.entries(structured)
    .filter(([key]) => !(hasElements && (key === "elements" || key === "_note")))
    .map(([key, value]) => [key, isRepeatedText(value, texts) ? "[the same text is in the result text above]" : value]);
  const address = hasElements && elements.length > 0 ? elementAddress(elements, structured.snapshot_id) : {};
  return { ...Object.fromEntries(fields), ...address };
}

function elementAddress(elements: readonly unknown[], snapshotId: unknown): DynamicRecord {
  if (typeof snapshotId === "string") return { element_address: ELEMENT_ADDRESS_NOTE };
  const tokens: Record<string, string> = {};
  for (const element of elements) {
    if (!isDynamicRecord(element)) continue;
    const { element_index: index, element_token: token } = element;
    if (typeof index === "number" && typeof token === "string") tokens[String(index)] = token;
  }
  return Object.keys(tokens).length > 0 ? { element_tokens: tokens } : {};
}

function isRepeatedText(value: unknown, texts: readonly string[]): boolean {
  return typeof value === "string" && value.length >= REPEATED_TEXT_MIN_CHARS && texts.some((t) => t.includes(value));
}

function structuredText(copy: DynamicRecord): string {
  const json = jsonWithoutBinaryText(copy);
  if (json.length <= MAX_STRUCTURED_TEXT_CHARS) return `${STRUCTURED_TEXT_LABEL}\n${json}`;
  const lastKept = json.charCodeAt(MAX_STRUCTURED_TEXT_CHARS - 1);
  const end = lastKept >= 0xd800 && lastKept <= 0xdbff ? MAX_STRUCTURED_TEXT_CHARS - 1 : MAX_STRUCTURED_TEXT_CHARS;
  return `${STRUCTURED_TEXT_LABEL}\n${json.slice(0, end)}\n[OpenBot cut this copy at ${MAX_STRUCTURED_TEXT_CHARS} of ${json.length} characters. Ask the tool for less: get_window_state takes query and max_elements.]`;
}
