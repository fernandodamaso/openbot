import type { AgentTemplateDetail } from "@openbot/contracts/ipc";
import { agentTemplatePath } from "./agent-template-path";
import { type PageSocialImage, pageSocialImageMeta } from "./site-metadata";
import { MARKETPLACE_AGENT_SOCIAL_IMAGE } from "./social-cards";

const FALLBACK_DESCRIPTION = "An OpenBot agent that you can add to your own team.";

function agentTemplateImage(template: AgentTemplateDetail, card: { width: number; height: number }): PageSocialImage {
  if (!template.cardUrl) return MARKETPLACE_AGENT_SOCIAL_IMAGE;
  const { width, height } = card;
  return { path: template.cardUrl, alt: `${template.name}, an OpenBot agent`, type: "image/png", width, height };
}

export async function agentTemplateHead(template: AgentTemplateDetail, siteUrl: string) {
  const { AGENT_TEMPLATE_CARD } = await import("@openbot/contracts/ipc");
  const url = new URL(agentTemplatePath(template.id), siteUrl).toString();
  const title = `${template.name} — OpenBot agent`;
  const description = template.title || FALLBACK_DESCRIPTION;
  const image = pageSocialImageMeta(agentTemplateImage(template, AGENT_TEMPLATE_CARD), siteUrl);
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "OpenBot" },
      { property: "og:url", content: url },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      ...image.openGraph,
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      ...image.twitter,
    ],
    links: [{ rel: "canonical", href: url }],
  };
}
