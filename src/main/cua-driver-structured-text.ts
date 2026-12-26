import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { withBrowserSetupHint } from "./cua-driver-browser-setup";

const CLICK_TOOL = "click";
const RUN_STEPS_TOOL = "run_steps";
const SET_VALUE_TOOL = "set_value";
const UNCONFIRMED_CODE = "effect_unconfirmed";
const UNCONFIRMED_PRESS = /(?:^|: )AX action failed: AXUIElementPerformAction\(AXPress\) returned (-25204|-25205)$/u;
const FAILED_ACTION_LINE = "ERROR (action): ";

const STRUCTURED_TEXT_LABEL = "structuredContent as JSON, copied by OpenBot for clients that show only text:";

const MAX_STRUCTURED_TEXT_CHARS = 65_536;

const ELEMENT_ADDRESS_NOTE =
  "To act on an element, send this pid, window_id and snapshot_id with the element_index that the tree in the result text shows.";

const CLICK_SENT_REFUSAL = /foreground_unavailable: exact target HWND [^\n]* was not foreground after the click/u;

const CLICK_SENT_LEAD =
  "The click was sent. The driver could not confirm the result, because another window came to the front. That window is often the menu, dropdown or dialog that the click opened. It is a separate window, so get_window_state of the target does not show it and looks unchanged. Call get_desktop_state now and continue from what the screen shows. Do not send the click again before that. A typing call that ends this way sent only its click, and no text.";

const RUN_SCRIPT_TOOL = "run_script";
const MENU_STOPPED_REPORT = "input interrupted: target opened a menu";

const MENU_STOPPED_LEAD =
  "The app opened a menu, and then the driver refused the next input in this call. The calls before that took effect, so do not run this script or step list again. Call get_window_state for the same window now. If it does not show the menu, call get_desktop_state to see if the menu is still open. If it is open, choose the item in a separate call with the same pid and window_id, not in run_script or run_steps. If it is closed, or the click has no effect, call invoke_menu with the full path to the item. For each later menu, open it and choose its item in separate calls too.";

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

const REPEATED_TEXT_MIN_CHARS = 256;
const BINARY_TEXT_MIN_CHARS = 1_024;
const BASE64_TEXT = /^[A-Za-z0-9+/]+={0,2}$/u;

export function rewriteCallAnswer(
  parsed: DynamicRecord,
  tool?: string,
  atPoint = false,
  openAppsCanBeUnlisted = false,
): string | null {
  if (parsed.ok === false) return refusalWithMessage(parsed);
  if (parsed.ok !== true) return null;
  const changed =
    withUnconfirmedPress(parsed.result, tool) ??
    withBrowserSetupHint(parsed.result) ??
    withDisabledControlLead(parsed.result, tool) ??
    withUnsentClickLead(parsed.result, tool, atPoint) ??
    withUnconfirmedTyping(parsed.result) ??
    withClickSentLead(parsed.result) ??
    withMenuStoppedLead(parsed.result, tool) ??
    withCoveredWindowLead(parsed.result) ??
    (openAppsCanBeUnlisted ? withUnlistedAppLead(parsed.result, tool) : null);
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

function withClickSentLead(result: unknown): DynamicRecord | null {
  return withDriverText(result, (text) => (CLICK_SENT_REFUSAL.test(text) ? afterLead(CLICK_SENT_LEAD, text) : null));
}

function withMenuStoppedLead(result: unknown, tool: string | undefined): DynamicRecord | null {
  if (!isDynamicRecord(result) || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || !stoppedAtMenu(structured, tool)) return null;
  if (result.isError === true) return withDriverText(result, (text) => afterLead(MENU_STOPPED_LEAD, text));
  return withSuccessLead({ ...result, structuredContent: structured }, result.content, MENU_STOPPED_LEAD);
}

function stoppedAtMenu({ steps, calls }: DynamicRecord, tool: string | undefined): boolean {
  if (tool === RUN_STEPS_TOOL) return hasMenuStop(steps, "message");
  return tool === RUN_SCRIPT_TOOL && hasMenuStop(calls, "detail");
}

function hasMenuStop(reports: unknown, field: "message" | "detail"): boolean {
  if (!Array.isArray(reports)) return false;
  return reports.some((report) => {
    if (!isDynamicRecord(report) || report.ok !== false) return false;
    const said = report[field];
    return typeof said === "string" && said.includes(MENU_STOPPED_REPORT);
  });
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

function readableText(value: string): string {
  return isBinaryText(value) ? `[${value.length} characters of base64 data]` : value;
}

function isBinaryText(value: string): boolean {
  if (value.length < BINARY_TEXT_MIN_CHARS) return false;
  return (value.startsWith("data:") && value.includes(";base64,")) || BASE64_TEXT.test(value.replace(/\r?\n/gu, ""));
}

function structuredText(copy: DynamicRecord): string {
  const json = JSON.stringify(copy, (_key, value) => (typeof value === "string" ? readableText(value) : value));
  if (json.length <= MAX_STRUCTURED_TEXT_CHARS) return `${STRUCTURED_TEXT_LABEL}\n${json}`;
  const lastKept = json.charCodeAt(MAX_STRUCTURED_TEXT_CHARS - 1);
  const end = lastKept >= 0xd800 && lastKept <= 0xdbff ? MAX_STRUCTURED_TEXT_CHARS - 1 : MAX_STRUCTURED_TEXT_CHARS;
  return `${STRUCTURED_TEXT_LABEL}\n${json.slice(0, end)}\n[OpenBot cut this copy at ${MAX_STRUCTURED_TEXT_CHARS} of ${json.length} characters. Ask the tool for less: get_window_state takes query and max_elements.]`;
}
