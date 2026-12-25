import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";

const SETUP_REFUSAL_CODE = "browser_wrong_target_refused";
const TAB_STRIP_REFUSAL = /\bnew tab\b|\btab strip\b|\bnative tab topology\b/iu;

const TURN_ON_BY_HAND =
  'The driver could not use the tabs or the address field of this browser window to set up the connection. Do not try again yet, and do not pick another window. What to do now depends on what the person did before this try. If they did not turn on remote debugging yet: ask the person at this browser to open chrome://inspect/#remote-debugging in it (edge://inspect/#remote-debugging in Edge, brave://inspect/#remote-debugging in Brave), select "Allow remote debugging for this browser instance", and tell you when it is on. Never select it yourself. Then call browser_prepare one more time with the same arguments. When the browser asks to allow the connection, the person must allow it. Tell them that they can clear the same checkbox when you finish.';
const STOP_WHEN_ALREADY_ON =
  ' If they told you before this try that it is on: stop, and do not call browser_prepare a third time on your own. Do not ask them to turn it on again. Tell them that no connection to this browser was found and that you do not know why. Ask them to check two things in the same browser window. First, on the same page, the checkbox is selected and an address shows after "Server running at:", not "starting…"; they need not send you the address. Second, the window is the normal edition of the browser: for Chrome, this is Google Chrome, not Chrome Beta, Dev or Canary. Try again only after they tell you that they corrected one of these.';
const TAB_LEFT_OPEN =
  " A new tab from this try can still be open in that window. Tell the person that they can close it.";

const UNANSWERED_PROMPT_REASON = "browser_consent_unanswered";
const CLOSED_PROMPT_CLAIM = "closed its pending connection and the prompt, and changed nothing else";
const OPEN_PROMPT_FACT = "closed its pending connection, but the prompt can still be open";

const FIND_OPEN_PROMPT =
  'Do not try again yet: each try can add one more prompt. The browser shows "Allow remote debugging?" on the window that was active last. This can be a different window from yours, also on another display. Call list_windows with the same pid and look for windows with the title of the prompt, in the language of the browser. Tell the person on which display and browser window the prompts are. If you see none, ask them to look at all windows of this browser. Ask them to select Cancel on each open prompt, because an old prompt connects nothing. Never answer a prompt yourself. Then ask them to click the browser window that you use, and to tell you when they are ready. Only then call browser_prepare one more time with the same arguments. If the browser asks again, the person must select Allow within 2 minutes.';

export function withBrowserSetupHint(result: unknown): DynamicRecord | null {
  if (!isDynamicRecord(result) || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || !isDynamicRecord(structured.refusal)) return null;
  const { next_call: _nextCall, hint: driverHint, refusal, ...kept } = structured;
  const hint = nextStep(refusal);
  if (hint === null) return null;
  const { message } = refusal;
  const corrected = typeof message === "string" ? { ...refusal, message: withoutClosedClaim(message) } : refusal;
  return {
    ...result,
    content: contentWithHint(result.content, driverHint, hint),
    structuredContent: { ...kept, refusal: corrected, hint },
  };
}

function nextStep(refusal: DynamicRecord): string | null {
  const step = isSetupRefusal(refusal)
    ? TURN_ON_BY_HAND + STOP_WHEN_ALREADY_ON
    : leftPromptOpen(refusal.detail)
      ? FIND_OPEN_PROMPT
      : null;
  return step !== null && leftTabOpen(refusal) ? step + TAB_LEFT_OPEN : step;
}

function leftPromptOpen(detail: unknown): boolean {
  if (!isDynamicRecord(detail)) return false;
  if (detail.reason !== UNANSWERED_PROMPT_REASON) return leftPromptOpen(detail.cause);
  const prompt = detail.abandoned_consent_prompt;
  return !isDynamicRecord(prompt) || prompt.closed !== true;
}

function withoutClosedClaim(text: string): string {
  return text.replace(CLOSED_PROMPT_CLAIM, OPEN_PROMPT_FACT);
}

function isSetupRefusal(refusal: DynamicRecord): boolean {
  if (refusal.code !== SETUP_REFUSAL_CODE) return false;
  if (setupSideEffects(refusal) !== null) return true;
  return typeof refusal.message === "string" && TAB_STRIP_REFUSAL.test(refusal.message);
}

function setupSideEffects(refusal: DynamicRecord): DynamicRecord | null {
  const effects = isDynamicRecord(refusal.detail) ? refusal.detail.setup_side_effects : null;
  return isDynamicRecord(effects) ? effects : null;
}

function leftTabOpen(refusal: DynamicRecord): boolean {
  const effects = setupSideEffects(refusal);
  if (effects === null || effects.closed_setup_page === true) return false;
  return effects.opened_setup_page === true || effects.opened_setup_page === "unknown";
}

function contentWithHint(content: readonly unknown[], driverHint: unknown, hint: string): unknown[] {
  let placed = false;
  const items = content.map((item) => {
    if (placed || !isDynamicRecord(item) || item.type !== "text" || typeof item.text !== "string") return item;
    placed = true;
    const reason = typeof driverHint === "string" ? item.text.replace(`\nNext: ${driverHint}`, "") : item.text;
    return { ...item, text: `${withoutClosedClaim(reason)}\nNext: ${hint}` };
  });
  return placed ? items : [...items, { type: "text", text: `Next: ${hint}` }];
}
