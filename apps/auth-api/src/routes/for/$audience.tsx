import { createFileRoute, notFound } from "@tanstack/solid-router";
import { AudiencePage } from "../../components/audience/AudiencePage";
import type { AudiencePageContent } from "../../lib/audience-pages";
import { AUDIENCE_SLUGS } from "../../lib/audience-paths";

async function loadAudiencePage(audience: string): Promise<AudiencePageContent> {
  const slug = AUDIENCE_SLUGS.find((candidate) => candidate === audience);
  if (!slug) throw notFound();
  const { AUDIENCE_PAGES } = await import("../../lib/audience-pages");
  return AUDIENCE_PAGES[slug];
}

export const Route = createFileRoute("/for/$audience")({
  loader: ({ params }) => loadAudiencePage(params.audience),
  head: async ({ loaderData, match }) => {
    if (!loaderData) return {};
    const { audiencePageHead } = await import("../../lib/audience-pages");
    return audiencePageHead(loaderData, match.context.siteUrl);
  },
  headers: () => ({ "X-Robots-Tag": "noindex, follow" }),
  component: AudienceRoute,
});

function AudienceRoute() {
  const page = Route.useLoaderData();
  return <AudiencePage page={page()} />;
}
