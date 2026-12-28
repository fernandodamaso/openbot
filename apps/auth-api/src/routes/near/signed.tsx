import { createFileRoute } from "@tanstack/solid-router";
import { NearSignedPage } from "../../components/transactional/NearSignedPage";
import { nearSignedText } from "../../components/transactional/page-text";
import { loadPageText } from "../../lib/page-text";
import { PRIVATE_PAGE_HEADERS, PRIVATE_PAGE_META } from "../../lib/private-page";

export const Route = createFileRoute("/near/signed")({
  loader: ({ context }) => loadPageText(context.locale, nearSignedText),
  head: ({ loaderData }) => ({
    meta: [...(loaderData ? [{ title: loaderData.text.pageTitle }] : []), ...PRIVATE_PAGE_META],
  }),
  headers: () => ({
    ...PRIVATE_PAGE_HEADERS,
    "X-Frame-Options": "DENY",
  }),
  component: NearSigned,
});

function NearSigned() {
  const page = Route.useLoaderData();
  return <NearSignedPage lang={page().lang} text={page().text} />;
}
