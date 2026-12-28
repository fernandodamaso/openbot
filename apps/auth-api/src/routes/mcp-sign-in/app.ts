import { mobileMcpSignInReturnUrl } from "@openbot/contracts/mcp-sign-in-return";
import { createFileRoute } from "@tanstack/solid-router";
import { PRIVATE_PAGE_HEADERS } from "../../lib/private-page";

function appReturnResponse({ request }: { request: Request }): Response {
  const query = new URL(request.url).search.slice(1);
  return new Response(null, {
    status: 303,
    headers: {
      Location: mobileMcpSignInReturnUrl(query),
      ...PRIVATE_PAGE_HEADERS,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const Route = createFileRoute("/mcp-sign-in/app")({
  server: { handlers: { GET: appReturnResponse } },
});
