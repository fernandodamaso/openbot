import type { BillingCurrency, BillingServerPlan } from "@openbot/contracts/billing";
import type { HostedServerCatalogPlan } from "@openbot/contracts/hosted-servers";
import type { AppFormat } from "@openbot/i18n";
import type { TextValue } from "../../text";

export function formatMinorMoney(format: AppFormat, minor: number, currency: BillingCurrency): string {
  const whole = minor % 100 === 0;
  return format.number(minor / 100, {
    style: "currency",
    currency: currency.toUpperCase(),
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

export function formatBilledAmount(format: AppFormat, amount: number, currency: BillingCurrency): string {
  return format.number(amount / 100, {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: amount % 100 === 0 ? 0 : 2,
  });
}

export function formatPlanPrice(
  { t, format }: Pick<TextValue, "t" | "format">,
  { amount, currency, interval }: BillingServerPlan,
): string {
  if (amount === null) return t(interval === "month" ? "billing.interval.month" : "billing.interval.year");
  return t(interval === "month" ? "billing.server.price.month" : "billing.server.price.year", {
    amount: formatBilledAmount(format, amount, currency),
  });
}

export function yearlyDiscountPercent(plans: readonly HostedServerCatalogPlan[], currency: BillingCurrency): number {
  const discounts = plans.map((plan) => {
    const prices = plan.prices[currency];
    const twelveMonths = (prices?.month ?? 0) * 12;
    return prices && twelveMonths > 0 ? Math.floor(((twelveMonths - prices.year) * 100) / twelveMonths) : 0;
  });
  return discounts.length === 0 ? 0 : Math.max(0, Math.min(...discounts));
}
