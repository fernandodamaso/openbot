import { BILLING_INTERVALS, type BillingInterval } from "@openbot/contracts/billing";
import { isOneOf } from "@openbot/contracts/runtime-values";

const CHECKOUT_INTERVAL_EXPERIMENT = "checkout-interval-2026-12";

export type CheckoutIntervalMode = BillingInterval | "split";

export function parseCheckoutIntervalMode(value: string | undefined): CheckoutIntervalMode {
  const mode = value?.trim();
  return isOneOf(BILLING_INTERVALS, mode) ? mode : "split";
}

export function defaultCheckoutInterval(mode: CheckoutIntervalMode, subject: string): BillingInterval {
  if (mode !== "split") return mode;
  return stableHash(`${CHECKOUT_INTERVAL_EXPERIMENT}:${subject}`) >>> 31 === 0 ? "month" : "year";
}

function stableHash(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return hash ^ (hash >>> 16);
}
