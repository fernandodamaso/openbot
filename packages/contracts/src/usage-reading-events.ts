import { type AccountUsage, isAccountUsage } from "./ipc-agent-status";
import type { ConversationMessage } from "./ipc-conversation-messages";
import { isDynamicRecord } from "./runtime-values";

export const USAGE_READING_ITEM_TYPE = "usage-reading";

export interface UsageReading extends AccountUsage {
  accountsLeftOut?: true;
}

export function usageReadingText({ limits, accountsLeftOut }: UsageReading): string {
  return JSON.stringify({ limits, ...(accountsLeftOut ? { accountsLeftOut } : {}) });
}

export function usageReadingEvent(message: ConversationMessage): UsageReading | null {
  if (message.author !== "system" || message.source !== "system" || message.status !== "completed") return null;
  if (message.itemType !== USAGE_READING_ITEM_TYPE) return null;
  try {
    const usage = JSON.parse(message.text);
    const accountsLeftOut = isDynamicRecord(usage) && usage.accountsLeftOut === true;
    if (!isAccountUsage(usage)) return null;
    return { limits: usage.limits, ...(accountsLeftOut ? { accountsLeftOut } : {}) };
  } catch {
    return null;
  }
}
