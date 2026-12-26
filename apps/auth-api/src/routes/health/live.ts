import { createFileRoute } from "@tanstack/solid-router";
import { json } from "../../server/request-auth";

export const Route = createFileRoute("/health/live")({
  server: {
    handlers: {
      GET: () => json({ service: "openbot-auth-api", status: "ok" }),
    },
  },
});
