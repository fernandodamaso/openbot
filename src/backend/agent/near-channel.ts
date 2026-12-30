import { sourceText } from "@openbot/i18n/source";
import { isNearId, isNearUuid } from "./near-id";

const CHANNEL_PREFIX = "channel-";

function bareChannelId(id: string): string {
  const trimmed = id.trim();
  return trimmed.startsWith(CHANNEL_PREFIX) ? trimmed.slice(CHANNEL_PREFIX.length) : trimmed;
}

export function nearChannelMessage(id: string, candidates: readonly { id: string; name: string }[]): string | null {
  const sent = bareChannelId(id);
  const [near, ...others] = candidates.filter((channel) => {
    const known = bareChannelId(channel.id);
    return isNearUuid(known, known) && (isNearId(sent, known) || isNearUuid(sent, known));
  });
  if (!near || others.length > 0) return null;
  return sourceText("error.backend.channelIdNear", { id, name: JSON.stringify(near.name), nearId: near.id });
}
