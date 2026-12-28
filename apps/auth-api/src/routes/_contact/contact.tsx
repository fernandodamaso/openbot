import { createFileRoute } from "@tanstack/solid-router";
import { contactPageText } from "../../components/contact/contact-page-text";
import { CONTACT_PAGE } from "../../lib/contact";
import { loadSitePage, siteLocale } from "../../lib/site-locale";
import { localizedPageHead } from "../../lib/site-page-head";

export const Route = createFileRoute("/_contact/contact")({
  loader: ({ context }) => loadSitePage(siteLocale(context.locale), contactPageText),
  head: ({ match, loaderData }) => localizedPageHead(match.context.siteUrl, "en", CONTACT_PAGE, loaderData),
});
