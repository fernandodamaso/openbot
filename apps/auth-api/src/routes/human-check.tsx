import { createFileRoute } from "@tanstack/solid-router";
import { HumanCheckPage } from "../components/transactional/HumanCheckPage";
import { humanCheckText } from "../components/transactional/page-text";
import { humanCheckHeaders } from "../lib/human-check-csp";
import { loadPageText } from "../lib/page-text";
import { PRIVATE_PAGE_META } from "../lib/private-page";

export const Route = createFileRoute("/human-check")({
  validateSearch: (value): { embed?: true } => (value.embed === true ? { embed: true } : {}),
  loader: ({ context }) => loadPageText(context.locale, humanCheckText),
  head: ({ loaderData }) => ({
    meta: [...(loaderData ? [{ title: loaderData.text.pageTitle }] : []), ...PRIVATE_PAGE_META],
  }),
  headers: ({ ssr }) => humanCheckHeaders(ssr?.nonce),
  component: HumanCheck,
});

function HumanCheck() {
  const page = Route.useLoaderData();
  const search = Route.useSearch();
  return <HumanCheckPage lang={page().lang} text={page().text} embed={search().embed === true} />;
}
