import type { ExpressionId } from "@norbert_bodziony/bloub";
import type { AgentTemplatePreview, AvatarColor, AvatarHue } from "@openbot/contracts/ipc";
import { base64ToBytes, bytesToBase64 } from "@openbot/team-client/base64";
import { type AvatarStyle, avatarSeedForFace, type SupportedAvatarSilhouetteId } from "@openbot/ui/bloub-avatar";
import { loadImage } from "../src/avatar-canvas";
import { renderAgentTemplateCard } from "../src/features/agent-templates/agent-template-card";

export interface AgentTemplateCardRequest {
  agentId: string;
  style: AvatarStyle;
  shape: SupportedAvatarSilhouetteId;
  expression: ExpressionId;
  hue: AvatarHue | null;
  color: AvatarColor | null;
  name: string;
  title: string;
  description: string;
}

declare global {
  interface Window {
    openBotAgentTemplateCard?: {
      render: (request: AgentTemplateCardRequest) => Promise<string>;
      countColor: (base64: string, color: string, tolerance: number) => Promise<number>;
    };
  }
}

async function renderCard(request: AgentTemplateCardRequest): Promise<string> {
  const preview: AgentTemplatePreview = {
    name: request.name,
    title: request.title,
    description: request.description,
    avatarSeed: avatarSeedForFace(
      request.agentId,
      { shape: request.shape, expression: request.expression },
      request.style,
    ),
    avatarHue: request.hue,
    avatarColor: request.color,
    skills: [],
    routines: [],
    agentId: request.agentId,
    avatarUrl: null,
    updatedAt: null,
    publication: null,
    skillsError: null,
  };
  return bytesToBase64(await renderAgentTemplateCard(preview));
}

async function countColor(base64: string, color: string, tolerance: number) {
  const image = await loadImage(new Blob([base64ToBytes(base64)], { type: "image/png" }));
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("A 2D canvas context is not available.");
  context.drawImage(image, 0, 0);
  const expected = [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16));
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let count = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (expected.every((channel, offset) => Math.abs((pixels[index + offset] ?? 0) - channel) <= tolerance)) count += 1;
  }
  return count;
}

window.openBotAgentTemplateCard = { render: renderCard, countColor };
