import type { ConversationMessage } from "./ipc-conversation-messages";

export const SETTING_LINK_ITEM_TYPE_PREFIX = "setting-link:";

export const SETTING_LINK_SCOPES = {
  "general.send-shortcut": "app",
  "general.sort-chats": "app",
  "general.agent-steps": "app",
  "general.acp-notes": "app",
  "general.compact-message-actions": "app",
  "general.external-links": "app",
  "general.analytics": "app",
  "appearance.theme": "app",
  "appearance.language": "app",
  "appearance.interface-size": "app",
  "appearance.interface-font": "app",
  "appearance.code-font": "app",
  "appearance.chat-color": "app",
  "appearance.bubble-style": "app",
  "appearance.chat-background": "app",
  "appearance.chat-backdrop": "app",
  "appearance.logo-color": "app",
  "proactivity.enabled": "app",
  "notifications.rules": "app",
  "notifications.desktop": "app",
  "notifications.preview": "app",
  "notifications.task-sound": "app",
  "notifications.action-sounds": "app",
  "keyboard.ask-screen": "app",
  "keyboard.shortcuts": "app",
  "voice.models": "app",
  "voice.dictation": "app",
  "voice.meet-model": "app",
  "voice.dictation-language": "app",
  "voice.preferred-languages": "app",
  "voice.smart-turn": "app",
  "voice.read-replies": "app",
  "voice.speech-voice": "app",
  "voice.speech-speed": "app",
  "voice.turn-pause": "app",
  "voice.talk-key": "app",
  "voice.codex-live": "app",
  "voice.gemini-live": "app",
  "voice.server": "app",
  "profile.account": "app",
  "profile.sessions": "app",
  "profile.delete-account": "app",
  "credits.explainer": "app",
  "billing.plans": "app",
  "billing.license": "app",
  "billing.credits": "app",
  "referral.invite": "app",
  "phones.devices": "app",
  "phones.permanent-link": "app",
  "phones.network-route": "app",
  "app.launch-at-login": "app",
  "app.restore-workspace": "app",
  "app.fast-server-connection": "app",
  "app.quit-guard": "app",
  "app.menu-bar": "app",
  "app.show-in-dock": "app",
  "app.keep-running": "app",
  "app.keep-awake": "app",
  "app.keep-awake-on-battery": "app",
  "app.use-gpu": "app",
  "island.show": "app",
  "dock.show": "app",
  "dock.placement": "app",
  "dock.agents": "app",
  "read-aloud.shortcut": "app",
  "read-aloud.voice": "app",
  "computer-use.permissions": "app",
  "computer-use.browser-profiles": "app",
  "glide.shortcut": "app",
  "glide.model": "app",
  "wisper.enable": "app",
  "wisper.talk-key": "app",
  "updates.auto-download": "app",
  "updates.track": "app",
  "updates.auto-install": "app",
  "updates.allow-remote": "app",
  "agent.profile": "agent",
  "agent.model": "agent",
  "agent.backup-models": "agent",
  "agent.chat-color": "agent",
  "agent.voice": "agent",
  "agent.instructions": "agent",
  "agent.memories": "agent",
  "agent.skills": "agent",
  "agent.routines": "agent",
  "agent.check-in": "agent",
  "agent.notification-level": "agent",
  "agent.access": "agent",
  "agent.computer-use": "agent",
  "agent.local-scripts": "agent",
  "agent.folders": "agent",
  "agent.busy-message": "agent",
  "agent.browser-profile": "agent",
  "agent.browser-computer": "agent",
  "agent.new-chat": "agent",
  "agent.delete-history": "agent",
  "agent.starts-new-chats": "agent",
  "agent.plan-card": "agent",
  "agent.auto-continue": "agent",
  "agent.email-send": "agent",
  "agent.compaction-size": "agent",
  "agent.builtin-memory": "agent",
  "agent.delete": "agent",
} as const satisfies Record<string, "app" | "agent">;

export type SettingLinkId = keyof typeof SETTING_LINK_SCOPES;

export const SETTING_LINK_IDS: readonly SettingLinkId[] = Object.keys(SETTING_LINK_SCOPES).filter(isSettingLinkId);

export function isSettingLinkId(value: string): value is SettingLinkId {
  return Object.hasOwn(SETTING_LINK_SCOPES, value);
}

export function settingLinkItemType(id: SettingLinkId): string {
  return `${SETTING_LINK_ITEM_TYPE_PREFIX}${id}`;
}

export function settingLinkEvent(message: ConversationMessage): { settingId: SettingLinkId } | null {
  if (message.author !== "system" || message.source !== "system" || message.status !== "completed") return null;
  if (!message.itemType?.startsWith(SETTING_LINK_ITEM_TYPE_PREFIX)) return null;
  const settingId = message.itemType.slice(SETTING_LINK_ITEM_TYPE_PREFIX.length);
  return isSettingLinkId(settingId) ? { settingId } : null;
}
