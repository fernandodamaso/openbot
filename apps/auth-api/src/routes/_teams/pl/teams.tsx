import { createFileRoute } from "@tanstack/solid-router";
import { teamsPageText } from "../../../components/teams/teams-page-text";
import { loadSitePage } from "../../../lib/site-locale";
import { localizedPageHead } from "../../../lib/site-page-head";
import { TEAMS_PAGE } from "../../../lib/teams-page";

export const Route = createFileRoute("/_teams/pl/teams")({
  loader: () => loadSitePage("pl", teamsPageText),
  head: ({ match, loaderData }) => localizedPageHead(match.context.siteUrl, "pl", TEAMS_PAGE, loaderData),
});
