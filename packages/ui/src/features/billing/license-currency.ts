import type { BillingCurrency } from "@openbot/contracts/billing";
import type { LicenseState } from "@openbot/contracts/license";
import { guessHostedCurrency, HOSTED_BILLING_CURRENCY } from "../servers/HostedServerPricing";

export function licenseCurrency(state: LicenseState, ordered?: BillingCurrency): BillingCurrency {
  return state.currency ?? ordered ?? HOSTED_BILLING_CURRENCY[guessHostedCurrency()];
}
