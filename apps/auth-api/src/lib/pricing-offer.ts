import { isEuVatCountry } from "@openbot/contracts/billing-details";
import { createServerFn } from "@tanstack/solid-start";
import { getRequest } from "@tanstack/solid-start/server";
import { requestCountry } from "../server/request-country";
import { LIST_PRICE_PLANS, type PricingOffer } from "./pricing-page";

export const readPricingOffer = createServerFn({ method: "GET" }).handler(async (): Promise<PricingOffer> => {
  const country = requestCountry(getRequest());
  const inEu = country !== undefined && isEuVatCountry(country.toUpperCase());
  try {
    const { siteData } = await import("../server/site-data");
    return await siteData.pricing(inEu);
  } catch {
    console.warn("pricing: the account service did not return prices");
    return { plans: LIST_PRICE_PLANS, inEu };
  }
});
