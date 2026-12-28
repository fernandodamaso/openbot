import { createFileRoute } from "@tanstack/solid-router";
import { pricingPageText } from "../../../components/pricing/pricing-page-text";
import { PRICING_PAGE } from "../../../lib/pricing-page";
import { loadSitePage } from "../../../lib/site-locale";
import { localizedPageHead } from "../../../lib/site-page-head";

export const Route = createFileRoute("/_pricing/ja/pricing")({
  loader: async () => {
    const page = await loadSitePage("ja", pricingPageText);
    return { ...page, textCatalog: page.locale };
  },
  head: ({ match, loaderData }) => localizedPageHead(match.context.siteUrl, "ja", PRICING_PAGE, loaderData),
});
