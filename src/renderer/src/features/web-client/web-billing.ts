import {
  parseBillingPaymentDue,
  parseBillingPlanChangePreview,
  parseBillingSessionUrl,
  parseBillingState,
} from "@openbot/contracts/billing";
import { parseBillingDetails } from "@openbot/contracts/billing-details";
import { type CreditMediaCatalog, parseCreditMediaCatalog } from "@openbot/contracts/credit-media";
import {
  parseCreditActivity,
  parseCreditCheckoutUrl,
  parseCreditRedeemResult,
  parseCreditsState,
} from "@openbot/contracts/credits";
import type { BillingDesktopApi, LicenseDesktopApi } from "@openbot/contracts/ipc";
import {
  PRICING_ORDER_PARAMS,
  type PricingOrder,
  parseLicenseCheckoutUrl,
  parseLicenseReminderClaim,
  parseLicenseState,
  parsePricingOrder,
  pricingOrderSearch,
} from "@openbot/contracts/license";
import { readPromotionCode } from "@openbot/contracts/promotion-code";
import { parseReferralState } from "@openbot/contracts/referral";
import { sourceText } from "@openbot/i18n/source";
import type { BillingDetailsCalls } from "@openbot/ui/features/billing/BillingDetailsFields";
import type { BillingCalls } from "@openbot/ui/features/billing/billing-store";
import type { CreditsCalls } from "@openbot/ui/features/credits/credits-store";
import type { ReferralCalls } from "@openbot/ui/features/referral/referral-store";
import { errorMessage } from "./web-request-error";

const REQUEST_TIMEOUT_MS = 15_000;
const DETAILS_SAVE_TIMEOUT_MS = 30_000;
const NOT_STRIPE_PAGE = { invalid: "error.billing.notStripePage" } as const;

interface BrowserRequestOptions {
  method?: "POST" | "PUT";
  timeoutMs?: number;
  invalid?: "error.billing.invalidResponse" | "error.billing.notStripePage";
}

export function createWebBillingCalls(
  accountFetch: typeof fetch,
): BillingCalls & BillingDetailsCalls & Pick<BillingDesktopApi, "getPaymentDue"> {
  const request = browserRequest(accountFetch);

  async function details(body?: string) {
    return request("v1/me/billing/details", parseBillingDetails, body, {
      method: "PUT",
      timeoutMs: body === undefined ? REQUEST_TIMEOUT_MS : DETAILS_SAVE_TIMEOUT_MS,
    });
  }

  async function openStripe(path: string, body: string): Promise<void> {
    const url = await request(path, parseBillingSessionUrl, body, NOT_STRIPE_PAGE);
    window.location.assign(url);
  }

  return {
    async getState() {
      return request("v1/me/billing", parseBillingState);
    },
    async getPaymentDue() {
      return request("v1/me/billing/payment-due", parseBillingPaymentDue);
    },
    openPortal: (portal) => openStripe("v1/me/billing/portal", JSON.stringify(portal)),
    async buyStorage(storage) {
      return request("v1/me/billing/storage", parseBillingState, JSON.stringify(storage));
    },
    async previewPlanChange(change) {
      return request("v1/me/billing/plan/preview", parseBillingPlanChangePreview, JSON.stringify(change));
    },
    async changePlan(change) {
      return request("v1/me/billing/plan", parseBillingState, JSON.stringify(change));
    },
    async requestPlanMove(move) {
      return request("v1/me/billing/plan/move", parseBillingState, JSON.stringify(move));
    },
    getDetails: () => details(),
    setDetails: (value) => details(JSON.stringify(value)),
  };
}

export function createWebLicenseCalls(accountFetch: typeof fetch): LicenseDesktopApi {
  const request = browserRequest(accountFetch);

  async function state(path: string, body?: string) {
    return request(path, parseLicenseState, body);
  }

  return {
    getState: () => state("v1/me/license"),
    async claimReminder(accountId) {
      return request("v1/me/license/reminder", parseLicenseReminderClaim, JSON.stringify({ accountId }));
    },
    async openCheckout(checkout) {
      const body = JSON.stringify({ ...checkout, ...savedPromotionCode() });
      const url = await request("v1/me/license/checkout", parseLicenseCheckoutUrl, body, NOT_STRIPE_PAGE);
      window.location.assign(url);
    },
    setUsers: (users) => state("v1/me/license/users", JSON.stringify(users)),
    changeSeat: (seat) => state("v1/me/license/seats", JSON.stringify(seat)),
    renameOrganization: (organization) => state("v1/me/license/organization", JSON.stringify(organization)),
    changePlan: (plan) => state("v1/me/license/plan", JSON.stringify(plan)),
    setRenewal: (renewal) => state("v1/me/license/renewal", JSON.stringify(renewal)),
  };
}

export function createWebCreditsCalls(accountFetch: typeof fetch): CreditsCalls {
  const request = browserRequest(accountFetch);

  async function state(path: string, body?: string) {
    return request(path, parseCreditsState, body);
  }

  return {
    getState: () => state("v1/me/credits"),
    async getActivity() {
      return request("v1/me/credits/activity", parseCreditActivity);
    },
    async openCheckout(checkout) {
      const url = await request(
        "v1/me/credits/checkout",
        parseCreditCheckoutUrl,
        JSON.stringify(checkout),
        NOT_STRIPE_PAGE,
      );
      window.location.assign(url);
    },
    transfer: (transfer) => state("v1/me/credits/transfer", JSON.stringify(transfer)),
    async redeem(redeem) {
      return request("v1/me/credits/redeem", parseCreditRedeemResult, JSON.stringify(redeem));
    },
  };
}

export async function readCreditCatalog(accountFetch: typeof fetch): Promise<CreditMediaCatalog> {
  const response = await accountFetch("/v1/media/models", {
    credentials: "omit",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const catalog = response.ok ? parseCreditMediaCatalog(await response.json().catch(() => null)) : null;
  if (!catalog) throw new Error(sourceText("error.billing.invalidResponse"));
  return catalog;
}

export function createWebReferralCalls(accountFetch: typeof fetch): ReferralCalls {
  const request = browserRequest(accountFetch);
  return {
    async getState(page) {
      const query = new URLSearchParams({ filter: page.filter, page: String(page.page) });
      return request(`v1/me/referrals?${query.toString()}`, parseReferralState);
    },
  };
}

export function savedPromotionCode(): { promotionCode?: string } {
  const code = readPromotionCode(() => window.localStorage, Date.now());
  return code ? { promotionCode: code } : {};
}

function browserRequest(accountFetch: typeof fetch) {
  return async <T>(
    path: string,
    decode: (value: unknown) => T | null,
    body?: string,
    {
      method = "POST",
      timeoutMs = REQUEST_TIMEOUT_MS,
      invalid = "error.billing.invalidResponse",
    }: BrowserRequestOptions = {},
  ): Promise<T> => {
    const post = body !== undefined;
    const response = await accountFetch(`/api/browser/${path}`, {
      method: post ? method : "GET",
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
      headers: post ? { "Content-Type": "application/json", "X-OpenBot-Browser": "1" } : {},
      ...(post ? { body } : {}),
    }).catch(() => {
      throw new Error(errorMessage(null));
    });
    const value = await response.json().catch(() => null);
    if (!response.ok) throw new Error(errorMessage(value));
    const decoded = decode(value);
    if (decoded === null) throw new Error(sourceText(invalid));
    return decoded;
  };
}

const WEB_APP_START_PARAM = "start";
export interface WebAppStart {
  kind: "server" | "license";
  order: PricingOrder | null;
}

export function createWebAppStartPath(start: WebAppStart): string {
  const params = new URLSearchParams({ [WEB_APP_START_PARAM]: start.kind });
  if (start.order)
    for (const [name, value] of Object.entries(pricingOrderSearch(start.order))) params.set(name, String(value));
  return `/app?${params}`;
}

export function takeWebAppStart(url: URL): WebAppStart | null {
  const start = url.searchParams.get(WEB_APP_START_PARAM);
  if (start === null) return null;
  const order = parsePricingOrder(url.searchParams);
  url.searchParams.delete(WEB_APP_START_PARAM);
  for (const param of PRICING_ORDER_PARAMS) url.searchParams.delete(param);
  return start === "server" || start === "license" ? { kind: start, order } : null;
}
