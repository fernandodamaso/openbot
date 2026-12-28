import { createFileRoute } from "@tanstack/solid-router";
import { MessagingConnectPage } from "../../components/transactional/MessagingConnectPage";
import { messagingConnectText } from "../../components/transactional/page-text";
import { loadPageText } from "../../lib/page-text";
import { PRIVATE_PAGE_HEADERS, PRIVATE_PAGE_META } from "../../lib/private-page";

export const Route = createFileRoute("/discord/connect")({
  loader: ({ context }) => loadPageText(context.locale, (t) => messagingConnectText(t, "discord")),
  head: ({ loaderData }) => ({
    meta: [...(loaderData ? [{ title: loaderData.text.title }] : []), ...PRIVATE_PAGE_META],
  }),
  headers: () => PRIVATE_PAGE_HEADERS,
  component: DiscordConnect,
});

function DiscordConnect() {
  const page = Route.useLoaderData();
  return <MessagingConnectPage provider="discord" lang={page().lang} text={page().text} />;
}
