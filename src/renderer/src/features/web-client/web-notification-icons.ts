import type { ClientAgentSummary } from "@openbot/contracts/ipc";
import { base64ToBytes } from "@openbot/team-client/base64";
import { blobDataUrl } from "@openbot/ui/blob-data-url";
import { isHostAgentPicture } from "./web-agent-pictures";
import type { WebWorkspaceRuntime } from "./web-runtime";

const NOTIFICATION_WAIT_MS = 1_500;
const SAVED_ICON_LIMIT = 100;
const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/;

export type WebNotificationIcons = ReturnType<typeof createWebNotificationIcons>;

export function createWebNotificationIcons({
  hostAgentPicture: readPicture,
  hostAgentColors: readColors,
}: Pick<WebWorkspaceRuntime, "hostAgentPicture" | "hostAgentColors">) {
  const saved = new Map<string, string>();
  const drawing = new Map<string, Promise<string | null>>();

  async function photoOf(hostId: string, agent: ClientAgentSummary): Promise<Blob | null> {
    const source = agent.avatarUrl;
    if (!source) return null;
    const url = isHostAgentPicture(source) ? await readPicture?.(hostId, agent.id, source) : source;
    const [, type, base64] = DATA_URL.exec(url ?? "") ?? [];
    return type && base64 ? new Blob([base64ToBytes(base64)], { type }) : null;
  }

  async function draw(key: string, hostId: string, agent: ClientAgentSummary): Promise<string | null> {
    const photo = await photoOf(hostId, agent).catch(() => null);
    const { drawAgentPicture } = await import("../agents/agent-picture");
    const { avatarSeed, avatarHue, avatarColor = null } = agent;
    const picture = await drawAgentPicture({ avatarSeed, avatarHue, avatarColor }, photo);
    if (!picture) return null;
    const icon = await blobDataUrl(picture);
    if (photo || !agent.avatarUrl) save(key, icon);
    return icon;
  }

  function save(key: string, icon: string): void {
    saved.set(key, icon);
    for (const oldest of saved.keys()) {
      if (saved.size <= SAVED_ICON_LIMIT) break;
      saved.delete(oldest);
    }
  }

  function start(key: string, hostId: string, agent: ClientAgentSummary): Promise<string | null> {
    const icon = draw(key, hostId, agent)
      .catch(() => null)
      .finally(() => drawing.delete(key));
    drawing.set(key, icon);
    return icon;
  }

  async function withColor(hostId: string, agent: ClientAgentSummary): Promise<ClientAgentSummary> {
    if (agent.avatarUrl || !readColors) return agent;
    const colors = await readColors(hostId).catch(() => null);
    const avatarColor = colors?.agents.find((entry) => entry.agentId === agent.id)?.color;
    return avatarColor ? { ...agent, avatarColor } : agent;
  }

  async function read(hostId: string, listed: ClientAgentSummary): Promise<string | null> {
    const agent = await withColor(hostId, listed);
    const key = JSON.stringify([
      hostId,
      agent.id,
      agent.avatarUrl ?? [agent.avatarSeed, agent.avatarHue, agent.avatarColor ?? null],
    ]);
    return saved.get(key) ?? drawing.get(key) ?? start(key, hostId, agent);
  }

  return async (
    hostId: string,
    agents: readonly ClientAgentSummary[],
    agentId: string | null,
  ): Promise<string | null> => {
    const agent = agents.find((candidate) => candidate.id === agentId);
    if (!agent) return null;
    const wait = Promise.withResolvers<null>();
    const timer = setTimeout(() => wait.resolve(null), NOTIFICATION_WAIT_MS);
    return Promise.race([read(hostId, agent), wait.promise]).finally(() => clearTimeout(timer));
  };
}
