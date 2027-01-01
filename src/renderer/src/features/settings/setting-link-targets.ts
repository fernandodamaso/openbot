import type { AppInfo, SettingLinkId } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import type { AgentSettingLinkId } from "@openbot/ui/features/conversation/agent-setting-links";
import type { SpotlightOptions } from "@openbot/ui/spotlight";
import { navItem, type SettingsTab, settingsRowShown, settingsTabShown } from "./settings-tabs";

type CreditsSettingLinkId = "credits.explainer";

export type AppSettingLinkId = Exclude<SettingLinkId, AgentSettingLinkId | CreditsSettingLinkId>;

export type AppSettingOpener = (
  settingId: AppSettingLinkId,
  suggestedBy?: SpotlightOptions,
) => (() => void) | undefined;

export interface AppSettingLinkTarget {
  tab: SettingsTab;
  row: AppTextKey;
}

const TARGETS: Record<Exclude<AppSettingLinkId, "island.show">, AppSettingLinkTarget> = {
  "general.send-shortcut": { tab: "general", row: "settings.sendShortcut.title" },
  "general.sort-chats": { tab: "general", row: "sidebar.order.title" },
  "general.agent-steps": { tab: "general", row: "settings.showAgentSteps.title" },
  "general.acp-notes": { tab: "general", row: "settings.showAcpNotes.title" },
  "general.compact-message-actions": { tab: "general", row: "settings.compactMessageActions.title" },
  "general.external-links": { tab: "general", row: "settings.externalLinks.title" },
  "general.analytics": { tab: "general", row: "settings.analytics.title" },
  "appearance.theme": { tab: "appearance", row: "settings.appearance.theme.title" },
  "appearance.language": { tab: "appearance", row: "settings.language.title" },
  "appearance.interface-size": { tab: "appearance", row: "settings.interfaceSize.title" },
  "appearance.interface-font": { tab: "appearance", row: "settings.interfaceFont.title" },
  "appearance.code-font": { tab: "appearance", row: "settings.codeFont.title" },
  "appearance.chat-color": { tab: "appearance", row: "settings.chatColor.title" },
  "appearance.bubble-style": { tab: "appearance", row: "settings.bubbleStyle.title" },
  "appearance.chat-background": { tab: "appearance", row: "settings.chatBackground.title" },
  "appearance.chat-backdrop": { tab: "appearance", row: "settings.chatBackdrop.title" },
  "appearance.logo-color": { tab: "appearance", row: "settings.logoColor.title" },
  "proactivity.enabled": { tab: "proactivity", row: "followUps.title" },
  "notifications.rules": { tab: "notifications", row: "settings.notificationRules.notifyAbout" },
  "notifications.desktop": { tab: "notifications", row: "settings.notificationRules.notifyAbout" },
  "notifications.preview": { tab: "notifications", row: "settings.notificationPreview.title" },
  "notifications.task-sound": { tab: "notifications", row: "settings.taskSound.title" },
  "notifications.action-sounds": { tab: "notifications", row: "settings.soundFeedback.title" },
  "keyboard.ask-screen": { tab: "keyboard", row: "agent.screenAsk.title" },
  "keyboard.shortcuts": { tab: "keyboard", row: "settings.shortcuts.section" },
  "voice.models": { tab: "voice", row: "settings.voice.recognition.title" },
  "voice.dictation": { tab: "voice", row: "settings.voice.dictation.section" },
  "voice.meet-model": { tab: "voice", row: "chat.meet.modelSection" },
  "voice.dictation-language": { tab: "voice", row: "settings.voice.language.section" },
  "voice.preferred-languages": { tab: "voice", row: "settings.voice.languages.title" },
  "voice.smart-turn": { tab: "voice", row: "settings.voice.smartTurn.title" },
  "voice.read-replies": { tab: "voice", row: "settings.voice.speech.readReplies.title" },
  "voice.speech-voice": { tab: "voice", row: "settings.voice.speech.voice.title" },
  "voice.speech-speed": { tab: "voice", row: "settings.voice.speech.speed.title" },
  "voice.turn-pause": { tab: "voice", row: "settings.voice.pause.title" },
  "voice.talk-key": { tab: "voice", row: "settings.voice.talkKey.title" },
  "voice.codex-live": { tab: "voice", row: "settings.voice.speech.codexLive.title" },
  "voice.gemini-live": { tab: "voice", row: "settings.voice.geminiLive.title" },
  "voice.server": { tab: "voice", row: "settings.voice.server.section" },
  "profile.account": { tab: "profile", row: "settings.profile.email.title" },
  "profile.sessions": { tab: "profile", row: "settings.profile.sessions.title" },
  "profile.delete-account": { tab: "profile", row: "settings.profile.deletion.title" },
  "billing.plans": { tab: "billing", row: "billing.servers.title" },
  "billing.license": { tab: "billing", row: "billing.license.title" },
  "billing.credits": { tab: "billing", row: "billing.credits.title" },
  "referral.invite": { tab: "referral", row: "billing.referral.link.title" },
  "phones.devices": { tab: "mobile-connect", row: "settings.mobileConnect.phones.title" },
  "phones.permanent-link": { tab: "mobile-connect", row: "settings.mobileConnect.link.title" },
  "phones.network-route": { tab: "mobile-connect", row: "settings.mobileConnect.route.title" },
  "app.launch-at-login": { tab: "app-behavior", row: "settings.launchAtLogin.title" },
  "app.restore-workspace": { tab: "app-behavior", row: "settings.restoreWorkspace.title" },
  "app.fast-server-connection": { tab: "app-behavior", row: "settings.keepRemoteSessions.title" },
  "app.quit-guard": { tab: "app-behavior", row: "settings.quitGuard.title" },
  "app.menu-bar": { tab: "app-behavior", row: "settings.menuBar.title" },
  "app.show-in-dock": { tab: "app-behavior", row: "settings.showInDock.title" },
  "app.keep-running": { tab: "app-behavior", row: "settings.keepRunning.title" },
  "app.keep-awake": { tab: "app-behavior", row: "settings.keepAwake.title" },
  "app.keep-awake-on-battery": { tab: "app-behavior", row: "settings.keepAwakeOnBattery.title" },
  "app.use-gpu": { tab: "app-behavior", row: "settings.useGpu.title" },
  "dock.show": { tab: "agent-dock", row: "settings.agentDock.show.title" },
  "dock.placement": { tab: "agent-dock", row: "settings.agentDock.placement.title" },
  "dock.agents": { tab: "agent-dock", row: "settings.agentDock.agents.title" },
  "read-aloud.shortcut": { tab: "read-aloud", row: "settings.shortcuts.command.readSelection" },
  "read-aloud.voice": { tab: "read-aloud", row: "settings.readAloud.voice.title" },
  "computer-use.permissions": { tab: "computer-use", row: "computerUse.permissions.title" },
  "computer-use.browser-profiles": { tab: "computer-use", row: "computerUse.browserProfileAccess.title" },
  "glide.shortcut": { tab: "glide", row: "agent.screenAsk.live.title" },
  "glide.model": { tab: "glide", row: "settings.glide.model.title" },
  "wisper.enable": { tab: "wisper", row: "settings.wisper.enable.title" },
  "wisper.talk-key": { tab: "wisper", row: "settings.wisper.talkKey.title" },
  "updates.auto-download": { tab: "updates", row: "settings.updates.autoDownload.title" },
  "updates.track": { tab: "updates", row: "settings.updates.earlyAccess.title" },
  "updates.auto-install": { tab: "updates", row: "settings.updates.autoInstall.title" },
  "updates.allow-remote": { tab: "updates", row: "settings.updates.allowRemote.title" },
};

export function appSettingLinkTarget(
  settingId: AppSettingLinkId,
  platform: AppInfo["platform"] | undefined,
): AppSettingLinkTarget {
  if (settingId !== "island.show") return TARGETS[settingId];
  return {
    tab: "dynamic-island",
    row: platform === "darwin" ? "settings.notch.show.title" : "settings.notch.show.titleTopOfScreen",
  };
}

export function appSettingRowOpener(
  surface: () => {
    platform: AppInfo["platform"] | undefined;
    chatWindow: boolean;
    proactivity?: boolean;
    meetEnabled?: boolean | undefined;
    networkRoute?: boolean;
  },
  openRow: (tab: SettingsTab, row: AppTextKey, suggestedBy?: SpotlightOptions) => void,
): AppSettingOpener {
  return (settingId, suggestedBy) => {
    const current = surface();
    if (settingId === "computer-use.browser-profiles" && current.chatWindow) return undefined;
    if (settingId === "phones.network-route" && current.networkRoute === false) return undefined;
    const target = appSettingLinkTarget(settingId, current.platform);
    const row = navItem(target.tab).rows.find((candidate) => candidate.titleKey === target.row);
    const rowShown = row === undefined || settingsRowShown(row, current.platform, current.meetEnabled);
    return settingsTabShown(target.tab, current) && rowShown
      ? () => openRow(target.tab, target.row, suggestedBy)
      : undefined;
  };
}
