import { createFileRoute } from "@tanstack/solid-router";
import { teamsPageText } from "../../../components/teams/teams-page-text";
import { loadSitePage } from "../../../lib/site-locale";
import { localizedPageHead } from "../../../lib/site-page-head";
import { TEAMS_PAGE } from "../../../lib/teams-page";

export const Route = createFileRoute("/_teams/cs/teams")({
  loader: () => loadSitePage("cs", teamsPageText),
  head: ({ match, loaderData }) => localizedPageHead(match.context.siteUrl, "cs", TEAMS_PAGE, loaderData),
});
