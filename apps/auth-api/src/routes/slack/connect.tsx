import { createFileRoute } from "@tanstack/solid-router";
import { MessagingConnectPage } from "../../components/transactional/MessagingConnectPage";
import { messagingConnectText } from "../../components/transactional/page-text";
import { loadPageText } from "../../lib/page-text";
import { PRIVATE_PAGE_HEADERS, PRIVATE_PAGE_META } from "../../lib/private-page";

export const Route = createFileRoute("/slack/connect")({
  loader: ({ context }) => loadPageText(context.locale, (t) => messagingConnectText(t, "slack")),
  head: ({ loaderData }) => ({
    meta: [...(loaderData ? [{ title: loaderData.text.title }] : []), ...PRIVATE_PAGE_META],
  }),
  headers: () => PRIVATE_PAGE_HEADERS,
  component: SlackConnect,
});

function SlackConnect() {
  const page = Route.useLoaderData();
  return <MessagingConnectPage provider="slack" lang={page().lang} text={page().text} />;
}
