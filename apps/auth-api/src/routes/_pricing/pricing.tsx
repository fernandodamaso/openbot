import { createFileRoute } from "@tanstack/solid-router";
import { pricingPageText } from "../../components/pricing/pricing-page-text";
import { loadPageText } from "../../lib/page-text";
import { PRICING_PAGE } from "../../lib/pricing-page";
import { loadSiteChrome, siteLocale } from "../../lib/site-locale";
import { localizedPageHead } from "../../lib/site-page-head";

export const Route = createFileRoute("/_pricing/pricing")({
  loader: async ({ context }) => {
    const [page, site] = await Promise.all([
      loadPageText(context.locale, pricingPageText),
      loadSiteChrome(siteLocale(context.locale)),
    ]);
    return { ...page, site, textCatalog: page.locale };
  },
  head: ({ match, loaderData }) => localizedPageHead(match.context.siteUrl, "en", PRICING_PAGE, loaderData),
});
