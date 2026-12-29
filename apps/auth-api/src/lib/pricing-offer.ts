import { isEuVatCountry } from "@openbot/contracts/billing-details";
import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";
import { browserSessionToken } from "../server/browser-session-cookie";
import { requestCountry } from "../server/request-country";
import { requestSourceIp } from "../server/source-ip";
import { LIST_PRICE_PLANS, type PricingOffer, type PricingVisitor } from "./pricing-page";

export const readPricingOffer = createServerFn({ method: "GET" }).handler(async (): Promise<PricingOffer> => {
  const request = getRequest();
  const country = requestCountry(request);
  const inEu = country !== undefined && isEuVatCountry(country.toUpperCase());
  try {
    const { siteData } = await import("../server/site-data");
    return await siteData.pricing(inEu, pricingVisitor(request));
  } catch {
    console.warn("pricing: the account service did not return prices");
    return { plans: LIST_PRICE_PLANS, inEu };
  }
});

function pricingVisitor(request: Request): PricingVisitor {
  return {
    sessionToken: browserSessionToken(request),
    visitorKey: `${requestSourceIp(request)} ${request.headers.get("User-Agent") ?? ""}`,
  };
}
