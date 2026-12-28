import { createFileRoute } from "@tanstack/solid-router";
import { contactPageText } from "../../../components/contact/contact-page-text";
import { CONTACT_PAGE } from "../../../lib/contact";
import { loadSitePage } from "../../../lib/site-locale";
import { localizedPageHead } from "../../../lib/site-page-head";

export const Route = createFileRoute("/_contact/pl/contact")({
  loader: () => loadSitePage("pl", contactPageText),
  head: ({ match, loaderData }) => localizedPageHead(match.context.siteUrl, "pl", CONTACT_PAGE, loaderData),
});
