import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";

const SETUP_REFUSAL_CODE = "browser_wrong_target_refused";
const TAB_STRIP_REFUSAL = /\bnew tab\b|\btab strip\b|\bnative tab topology\b/iu;

const TURN_ON_BY_HAND =
  'The driver could not use the tabs or the address field of this browser window to set up the connection. Do not try again yet, and do not pick another window. Ask the person at this browser to open chrome://inspect/#remote-debugging in it (edge://inspect/#remote-debugging in Edge, brave://inspect/#remote-debugging in Brave), select "Allow remote debugging for this browser instance", and tell you when it is on. Never select it yourself. Then call browser_prepare one more time with the same arguments. When the browser asks to allow the connection, the person must allow it. Tell them that they can clear the same checkbox when you finish.';
const TAB_LEFT_OPEN =
  " A new tab from this try can still be open in that window. Tell the person that they can close it.";

export function withBrowserSetupHint(result: unknown): DynamicRecord | null {
  if (!isDynamicRecord(result) || !Array.isArray(result.content)) return null;
  const structured = result.structuredContent;
  if (!isDynamicRecord(structured) || !isSetupRefusal(structured.refusal)) return null;
  const { next_call: _nextCall, hint: driverHint, ...kept } = structured;
  const hint = leftTabOpen(structured.refusal) ? TURN_ON_BY_HAND + TAB_LEFT_OPEN : TURN_ON_BY_HAND;
  return {
    ...result,
    content: contentWithHint(result.content, driverHint, hint),
    structuredContent: { ...kept, hint },
  };
}

function isSetupRefusal(refusal: unknown): refusal is DynamicRecord {
  if (!isDynamicRecord(refusal) || refusal.code !== SETUP_REFUSAL_CODE) return false;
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
    return { ...item, text: `${reason}\nNext: ${hint}` };
  });
  return placed ? items : [...items, { type: "text", text: `Next: ${hint}` }];
}
