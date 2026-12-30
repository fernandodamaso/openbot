import { playableMediaKind } from "@openbot/contracts/attachment-files";
import type { ConversationPageAnchor, DirectConversationPageAnchor } from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { isUuidV4 } from "@openbot/contracts/validation";

export function pageQuery(anchor: ConversationPageAnchor | DirectConversationPageAnchor, limit: number): string {
  const query = new URLSearchParams({ limit: String(limit) });
  if (anchor.type === "before") query.set("before", anchor.cursor);
  if (anchor.type === "around") query.set("around", anchor.messageId);
  return `?${query.toString()}`;
}

export function isLocalDevelopmentApi(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

const REMOTE_PREVIEW_URL_FREE_EVENTS: ReadonlySet<string> = new Set([
  "conversation-delta",
  "agent-task-conversation-delta",
  "turn-progress",
  "turn-started",
  "turn-completed",
  "quiet-turn-completed",
  "user-answer-turn-completed",
  "routine-thread-turn-completed",
  "running-turn-steps",
  "agent-task-step",
  "status",
  "usage-changed",
  "agent-input-resolved",
  "browser-takeover-resolved",
  "spoken-reply",
  "prompt-suggestion",
  "conversation-invalidated",
  "queue-invalidated",
  "waits-invalidated",
  "channels-changed",
  "channel-memories-changed",
  "channel-routines-changed",
  "memories-changed",
  "routines-changed",
  "skills-changed",
  "routine-flows-changed",
  "workflows-changed",
  "agent-colors-changed",
  "agent-voices-changed",
  "chat-colors-changed",
  "hidden-agents-changed",
  "sidebar-layout-changed",
  "sidebar-folders-changed",
  "sidebar-pins-changed",
  "agent-thread-reads-changed",
  "agent-access-changed",
  "agent-notification-levels-changed",
  "notification-rules-changed",
  "browser-control-changed",
  "browser-user-control-changed",
  "browser-page-state-changed",
  "browser-permissions-changed",
  "browser-http-sign-in-changed",
  "browser-app-links-changed",
  "browser-element-notes-changed",
  "team-typing",
  "team-direct-typing",
  "screen-assistant-ink",
  "screen-assistant-reply",
  "crm-changed",
  "email-changed",
  "email-templates-changed",
  "email-sync-changed",
  "vault-changed",
  "near-wallet-changed",
  "browser-profiles-changed",
  "host-turn-limits-changed",
  "provider-accounts-changed",
  "library-folders-changed",
  "mcp-servers-changed",
  "dashboard-changed",
  "dashboard-pages-changed",
  "custom-widgets-changed",
  "workflow-folders-changed",
  "usage-credits-changed",
  "openbot-credits-changed",
  "agent-session-settings-changed",
  "message-pins-changed",
]);

function rewriteRemotePreviewUrls<T>(value: T, serverId: string): T {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const item = value[i];
      if (typeof item === "object" && item !== null) rewriteRemotePreviewUrls(item, serverId);
    }
    return value;
  }
  if (!isDynamicRecord(value)) return value;
  const record = value;
  if ("previewUrl" in record && isString(record.id)) {
    const mediaSize =
      isString(record.mimeType) && playableMediaKind(record.mimeType) && isNumber(record.size)
        ? record.size
        : undefined;
    Reflect.set(record, "previewUrl", remoteAttachmentPreviewUrl(serverId, record.id, mediaSize));
  }
  if (isString(record.avatarUrl) && record.avatarUrl.startsWith("openbot-avatar:") && isString(record.id)) {
    Reflect.set(record, "avatarUrl", remoteAgentAvatarUrl(serverId, record.id, record.avatarUrl));
  }
  if (isString(record.imageUrl) && record.imageUrl.startsWith("openbot-avatar:") && isString(record.id)) {
    Reflect.set(record, "imageUrl", remoteChannelPictureUrl(serverId, record.id, record.imageUrl));
  }
  for (const key in record) {
    if (!Object.hasOwn(record, key)) continue;
    const item = record[key];
    if (typeof item === "object" && item !== null) rewriteRemotePreviewUrls(item, serverId);
  }
  return value;
}

export function addRemotePreviewUrls<T>(value: T, serverId: string): T {
  if (isDynamicRecord(value) && isString(value.type) && REMOTE_PREVIEW_URL_FREE_EVENTS.has(value.type)) return value;
  return rewriteRemotePreviewUrls(value, serverId);
}

export function remoteAttachmentPreviewUrl(serverId: string, attachmentId: string, size?: number): string {
  const url = `openbot-remote-attachment://${encodeURIComponent(serverId)}/${encodeURIComponent(attachmentId)}`;
  return size === undefined ? url : `${url}?size=${size}`;
}

export function remoteAttachmentPreviewSize(url: URL): number | undefined {
  const size = Number(url.searchParams.get("size"));
  return Number.isSafeInteger(size) && size > 0 ? size : undefined;
}

function remoteAgentAvatarUrl(serverId: string, agentId: string, sourceUrl: string): string {
  const source = new URL(sourceUrl);
  const target = new URL(`openbot-remote-avatar://${encodeURIComponent(serverId)}/${encodeURIComponent(agentId)}`);
  target.search = source.search;
  return target.toString();
}

function remoteChannelPictureUrl(serverId: string, channelId: string, sourceUrl: string): string | null {
  const version = channelPictureVersion(sourceUrl, channelId);
  if (!version) return null;
  const target = new URL(
    `openbot-remote-avatar://${encodeURIComponent(serverId)}/channel/${encodeURIComponent(channelId)}`,
  );
  target.searchParams.set("v", version);
  return target.toString();
}

function channelPictureVersion(value: string, channelId: string): string | null {
  if (value.length > 2048) return null;
  try {
    const url = new URL(value);
    const segments = url.pathname.split("/").filter(Boolean);
    const version = url.searchParams.get("v") ?? "";
    if (
      url.protocol !== "openbot-avatar:" ||
      url.hostname !== "channel" ||
      segments.length !== 1 ||
      decodeURIComponent(segments[0] ?? "") !== channelId ||
      !isUuidV4(version)
    )
      return null;
    return version;
  } catch {
    return null;
  }
}

export function parseRemoteAvatarUrl(
  value: string,
): { kind: "agent" | "channel"; serverId: string; id: string; version: string } | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "openbot-remote-avatar:") return null;
    const serverId = decodeURIComponent(url.hostname);
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const version = url.searchParams.get("v") ?? "";
    if (!serverId || !version) return null;
    if (segments.length === 1 && segments[0]) return { kind: "agent", serverId, id: segments[0], version };
    if (segments.length === 2 && segments[0] === "channel" && segments[1])
      return { kind: "channel", serverId, id: segments[1], version };
    return null;
  } catch {
    return null;
  }
}

export function remoteServerLogoUrl(serverId: string, version: string): string {
  const target = new URL(`openbot-remote-server-logo://${encodeURIComponent(serverId)}/logo`);
  target.searchParams.set("v", version);
  return target.toString();
}
