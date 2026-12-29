import type { AgentTemplateDetail } from "@openbot/contracts/ipc";
import { createFileRoute, notFound } from "@tanstack/solid-router";
import { AgentTemplateNotSharedPage } from "../../components/agents/AgentTemplateNotSharedPage";
import { AgentTemplatePage } from "../../components/agents/AgentTemplatePage";
import { agentTemplateHead } from "../../lib/agent-template-head";
import { readAgentTemplate } from "../../lib/agent-templates";
import { openBotNotFoundSocialMeta } from "../../lib/site-metadata";

async function loadAgentTemplate(templateId: string): Promise<AgentTemplateDetail> {
  const template = await readAgentTemplate({ data: templateId });
  if (!template) throw notFound();
  return template;
}

function notSharedHead(siteUrl: string) {
  return {
    meta: [
      { title: "Agent no longer shared — OpenBot" },
      { name: "robots", content: "noindex, nofollow" },
      ...openBotNotFoundSocialMeta(siteUrl),
    ],
  };
}

export const Route = createFileRoute("/agents/$templateId")({
  loader: ({ params }) => loadAgentTemplate(params.templateId),
  head: ({ loaderData, match }) => {
    if (loaderData) return agentTemplateHead(loaderData, match.context.siteUrl);
    return match.status === "notFound" ? notSharedHead(match.context.siteUrl) : {};
  },
  headers: () => ({ "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "private, no-store" }),
  component: AgentTemplateRoute,
  notFoundComponent: AgentTemplateNotSharedPage,
});

function AgentTemplateRoute() {
  const template = Route.useLoaderData();
  return <AgentTemplatePage template={template()} />;
}
