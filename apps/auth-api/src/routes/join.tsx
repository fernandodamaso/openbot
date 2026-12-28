import { createFileRoute } from "@tanstack/solid-router";
import { JoinPage } from "../components/landing/JoinPage";
import { joinPageText } from "../components/transactional/page-text";
import { loadPageText } from "../lib/page-text";
import { PRIVATE_PAGE_HEADERS, PRIVATE_PAGE_META } from "../lib/private-page";
import type { PageSocialImage } from "../lib/site-metadata";
import { englishPageHead } from "../lib/site-page-head";

const JOIN_SOCIAL_IMAGE: PageSocialImage = {
  path: "/social/join.jpg",
  alt: "Good ideas. Made together. OpenBot agents around a glass table",
};

export const Route = createFileRoute("/join")({
  loader: ({ context }) => loadPageText(context.locale, joinPageText),
  head: ({ match, loaderData }) => {
    const text = loaderData?.text;
    if (!text) return { meta: [...PRIVATE_PAGE_META] };
    const { title, description } = text;
    const page = englishPageHead(match.context.siteUrl, {
      path: "/join",
      title,
      description,
      image: JOIN_SOCIAL_IMAGE,
    });
    return { meta: [...page.meta, ...PRIVATE_PAGE_META] };
  },
  headers: () => PRIVATE_PAGE_HEADERS,
  component: Join,
});

function Join() {
  const page = Route.useLoaderData();
  return <JoinPage lang={page().lang} text={page().text} />;
}
