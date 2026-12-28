import { createFileRoute } from "@tanstack/solid-router";
import { teamsPageText } from "../../components/teams/teams-page-text";
import { loadSitePage, siteLocale } from "../../lib/site-locale";
import { localizedPageHead } from "../../lib/site-page-head";
import { TEAMS_PAGE } from "../../lib/teams-page";

export const Route = createFileRoute("/_teams/teams")({
  loader: ({ context }) => loadSitePage(siteLocale(context.locale), teamsPageText),
  head: ({ match, loaderData }) => localizedPageHead(match.context.siteUrl, "en", TEAMS_PAGE, loaderData),
});
