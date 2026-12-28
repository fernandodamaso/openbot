import type { BillingPlanId, BillingSubscriptionStatus } from "@openbot/contracts/billing";
import type { AppTextKey } from "@openbot/i18n";

export const PLAN_NAMES = {
  starter: "billing.plan.starter",
  standard: "billing.plan.standard",
  pro: "billing.plan.pro",
} as const satisfies Record<BillingPlanId, AppTextKey>;

export const STATUS_BADGE: Partial<
  Record<BillingSubscriptionStatus, { text: AppTextKey; variant: "info-light" | "destructive-light" | "warning-light" }>
> = {
  trialing: { text: "billing.status.trialing", variant: "info-light" },
  past_due: { text: "billing.status.paymentFailed", variant: "destructive-light" },
  unpaid: { text: "billing.status.paymentFailed", variant: "destructive-light" },
  paused: { text: "billing.status.paused", variant: "warning-light" },
};

export function paymentFailed({ status }: { status: BillingSubscriptionStatus }): boolean {
  return status === "past_due" || status === "unpaid";
}
