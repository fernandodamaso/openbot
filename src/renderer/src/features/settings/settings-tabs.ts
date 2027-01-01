import type { AppInfo, ServerSummary } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import {
  AudioLines,
  Bell,
  CircleArrowDown,
  CreditCard,
  Gift,
  Keyboard,
  Mic,
  MousePointer2,
  Palette,
  PanelRight,
  PanelTop,
  Power,
  Server,
  Settings,
  Smartphone,
  Sparkles,
  UserRound,
  Volume2,
} from "@openbot/ui";
import { SHORTCUT_COMMANDS, SHORTCUT_TITLES } from "@openbot/ui/features/settings/keyboard-shortcuts";
import { modeShortcut, screenShortcut, selectionShortcut } from "../../global-shortcut-preference";
import { isWisperAvailable } from "../wisper/WisperHost";

export type SettingsTab =
  | "general"
  | "appearance"
  | "app-behavior"
  | "proactivity"
  | "notifications"
  | "voice"
  | "keyboard"
  | "dynamic-island"
  | "agent-dock"
  | "read-aloud"
  | "computer-use"
  | "glide"
  | "wisper"
  | "profile"
  | "billing"
  | "referral"
  | "mobile-connect"
  | "updates"
  | "hosted-servers";

type SettingsRow = {
  titleKey: AppTextKey;
  descriptionKey?: AppTextKey;
  searchKeys?: readonly AppTextKey[];
  macOS?: boolean;
  windows?: boolean;
  linux?: false;
};

export function settingsRowShown(
  row: SettingsRow,
  platform: AppInfo["platform"] | undefined,
  meetEnabled?: boolean,
): boolean {
  if (row.titleKey === "chat.meet.modelSection" && !meetEnabled) return false;
  if (row.titleKey === SHORTCUT_TITLES.askScreen && !screenShortcut.available()) return false;
  if (row.titleKey === SHORTCUT_TITLES.screenMode && !modeShortcut.available()) return false;
  if (row.linux === false && platform === "linux") return false;
  if (row.windows !== undefined && row.windows !== (platform === "win32")) return false;
  return row.macOS === undefined || row.macOS === (platform === "darwin");
}

type SettingsNavItem = {
  value: SettingsTab;
  titleKey: AppTextKey;
  descriptionKey: AppTextKey;
  icon: typeof Settings;
  group?: AppTextKey;
  rows: ReadonlyArray<SettingsRow>;
};

export const navItems: ReadonlyArray<SettingsNavItem> = [
  {
    value: "general",
    titleKey: "settings.tab.general.title",
    descriptionKey: "settings.tab.general.description",
    icon: Settings,
    rows: [
      { titleKey: "settings.sendShortcut.title", descriptionKey: "settings.sendShortcut.description" },
      { titleKey: "sidebar.order.title", descriptionKey: "settings.chatOrder.description" },
      { titleKey: "settings.showAgentSteps.title", descriptionKey: "settings.showAgentSteps.description" },
      { titleKey: "settings.showAcpNotes.title", descriptionKey: "settings.showAcpNotes.description" },
      {
        titleKey: "settings.compactMessageActions.title",
        descriptionKey: "settings.compactMessageActions.description",
      },
      { titleKey: "settings.externalLinks.title", descriptionKey: "settings.externalLinks.description" },
      { titleKey: "settings.linkSource.title", descriptionKey: "settings.linkSource.description" },
      { titleKey: "settings.analytics.title", descriptionKey: "settings.analytics.description" },
    ],
  },
  {
    value: "appearance",
    titleKey: "settings.appearance.title",
    descriptionKey: "settings.tab.appearance.description",
    icon: Palette,
    rows: [
      { titleKey: "settings.appearance.theme.title", descriptionKey: "settings.appearance.theme.description" },
      {
        titleKey: "settings.appearance.transparentWindow.title",
        descriptionKey: "settings.appearance.transparentWindow.description",
        macOS: true,
      },
      { titleKey: "settings.logoColor.title", descriptionKey: "settings.logoColor.description" },
      { titleKey: "settings.chatColor.title", descriptionKey: "settings.chatColor.description" },
      { titleKey: "settings.bubbleStyle.title", descriptionKey: "settings.bubbleStyle.description" },
      { titleKey: "settings.chatBackground.title", descriptionKey: "settings.chatBackground.description" },
      { titleKey: "settings.chatBackdrop.title", descriptionKey: "settings.chatBackdrop.description" },
      { titleKey: "settings.language.title", descriptionKey: "settings.language.description" },
      { titleKey: "settings.interfaceSize.title", descriptionKey: "settings.interfaceSize.description" },
      { titleKey: "settings.interfaceFont.title", descriptionKey: "settings.interfaceFont.description" },
      { titleKey: "settings.codeFont.title", descriptionKey: "settings.codeFont.description" },
      { titleKey: "settings.textWeight.title", descriptionKey: "settings.textWeight.description" },
      { titleKey: "settings.letterSpacing.title", descriptionKey: "settings.letterSpacing.description" },
      { titleKey: "settings.chatTextSize.title", descriptionKey: "settings.chatTextSize.description" },
      { titleKey: "settings.chatLineSpacing.title", descriptionKey: "settings.chatLineSpacing.description" },
      { titleKey: "settings.chatWidth.title", descriptionKey: "settings.chatWidth.description" },
      { titleKey: "settings.backgroundBlur.title", descriptionKey: "settings.backgroundBlur.description" },
      { titleKey: "settings.movingFaces.title", descriptionKey: "settings.movingFaces.description" },
      { titleKey: "settings.iconAnimations.title", descriptionKey: "settings.iconAnimations.description" },
      { titleKey: "settings.startupAnimation.title", descriptionKey: "settings.startupAnimation.description" },
    ],
  },
  {
    value: "proactivity",
    titleKey: "followUps.title",
    descriptionKey: "followUps.intro",
    icon: Sparkles,
    rows: [
      { titleKey: "followUps.topicSettings", searchKeys: ["followUps.topics"] },
      { titleKey: "followUps.commitment", descriptionKey: "followUps.commitmentDetail" },
      { titleKey: "followUps.waiting", descriptionKey: "followUps.waitingDetail" },
      { titleKey: "followUps.goal", descriptionKey: "followUps.goalDetail" },
      { titleKey: "followUps.idea", descriptionKey: "followUps.ideaDetail" },
      {
        titleKey: "server.rail.label",
        searchKeys: ["followUps.personal", "followUps.allServers", "followUps.include"],
      },
      {
        titleKey: "followUps.primary",
        searchKeys: [
          "followUps.contact",
          "followUps.reachOut",
          "followUps.alertFrequency",
          "followUps.frequency",
          "followUps.budgetButton",
          "followUps.usageLimits",
          "followUps.dailyBudget",
          "followUps.sharedBudget",
          "followUps.keepAvailable",
          "followUps.reserve",
        ],
      },
      { titleKey: "followUps.list", searchKeys: ["followUps.reminders"] },
      {
        titleKey: "followUps.alerts",
        searchKeys: ["followUps.alertsTab", "followUps.contactFrom", "followUps.contactTo", "followUps.attention"],
      },
      {
        titleKey: "followUps.sources",
        searchKeys: ["followUps.email", "followUps.calendar", "followUps.github", "followUps.data", "followUps.forget"],
      },
    ],
  },
  {
    value: "notifications",
    titleKey: "settings.tab.notifications.title",
    descriptionKey: "settings.tab.notifications.description",
    icon: Bell,
    rows: [
      {
        titleKey: "settings.notificationRules.notifyAbout",
        descriptionKey: "settings.notificationRules.notifyAboutDetail",
        searchKeys: ["settings.desktopNotifications.title", "settings.notificationRules.exceptions"],
      },
      {
        titleKey: "settings.notificationRules.phoneTitle",
        descriptionKey: "settings.notificationRules.phoneSend",
      },
      { titleKey: "settings.notificationPreview.title", descriptionKey: "settings.notificationPreview.description" },
      { titleKey: "settings.testNotification.title", descriptionKey: "settings.testNotification.description" },
      { titleKey: "settings.taskSound.title", descriptionKey: "settings.taskSound.description" },
      { titleKey: "settings.soundFeedback.title", descriptionKey: "settings.soundFeedback.description" },
    ],
  },
  {
    value: "voice",
    titleKey: "settings.tab.voice.title",
    descriptionKey: "settings.tab.voice.description",
    icon: Mic,
    rows: [
      { titleKey: "settings.voice.recognition.title" },
      { titleKey: "settings.voice.replyVoice.title" },
      { titleKey: "settings.voice.dictation.section" },
      { titleKey: "chat.meet.modelSection", descriptionKey: "chat.meet.model" },
      { titleKey: "settings.voice.languages.title", descriptionKey: "settings.voice.languages.description" },
      { titleKey: "settings.voice.language.section", descriptionKey: "settings.voice.language.description" },
      { titleKey: "settings.voice.autoUpdate.title", descriptionKey: "settings.voice.autoUpdate.description" },
      { titleKey: "settings.voice.smartTurn.title", descriptionKey: "settings.voice.smartTurn.description" },
      { titleKey: "settings.voice.pause.title", descriptionKey: "settings.voice.pause.description" },
      {
        titleKey: "settings.voice.speech.readReplies.title",
        descriptionKey: "settings.voice.speech.readReplies.description",
      },
      { titleKey: "settings.voice.speech.voice.title" },
      { titleKey: "settings.voice.speech.speed.title" },
      {
        titleKey: "settings.voice.speech.autoUpdate.title",
        descriptionKey: "settings.voice.speech.autoUpdate.description",
      },
      { titleKey: "settings.voice.talkKey.title", descriptionKey: "settings.voice.talkKey.description" },
      {
        titleKey: "settings.voice.speech.codexLive.title",
        descriptionKey: "settings.voice.speech.codexLive.description",
        searchKeys: ["settings.voice.live.signIn"],
      },
      { titleKey: "settings.voice.layered.title", descriptionKey: "settings.voice.layered.description" },
      { titleKey: "settings.voice.geminiLive.title", descriptionKey: "settings.voice.geminiLive.description" },
    ],
  },
  {
    value: "keyboard",
    titleKey: "settings.tab.keyboard.title",
    descriptionKey: "settings.tab.keyboard.description",
    icon: Keyboard,
    rows: [
      { titleKey: SHORTCUT_TITLES.askScreen, descriptionKey: "agent.screenAsk.shortcut" },
      ...SHORTCUT_COMMANDS.map((command) => ({ titleKey: SHORTCUT_TITLES[command] })),
    ],
  },
  {
    value: "profile",
    titleKey: "settings.tab.profile.title",
    descriptionKey: "settings.tab.profile.description",
    icon: UserRound,
    group: "settings.sections.group.account",
    rows: [
      { titleKey: "settings.profile.email.title", descriptionKey: "settings.profile.email.description" },
      { titleKey: "settings.profile.sessions.title", descriptionKey: "settings.profile.sessions.description" },
    ],
  },
  {
    value: "billing",
    titleKey: "settings.tab.billing.title",
    descriptionKey: "settings.tab.billing.description",
    icon: CreditCard,
    group: "settings.sections.group.account",
    rows: [],
  },
  {
    value: "referral",
    titleKey: "settings.tab.referral.title",
    descriptionKey: "settings.tab.referral.description",
    icon: Gift,
    group: "settings.sections.group.account",
    rows: [],
  },
  {
    value: "mobile-connect",
    titleKey: "settings.tab.mobileConnect.title",
    descriptionKey: "settings.tab.mobileConnect.description",
    icon: Smartphone,
    group: "settings.sections.group.account",
    rows: [
      {
        titleKey: "settings.mobileConnect.phones.title",
        descriptionKey: "settings.mobileConnect.phones.description",
      },
      { titleKey: "settings.mobileConnect.phones.add", descriptionKey: "settings.mobileConnect.add.question" },
      { titleKey: "settings.mobileConnect.link.title", descriptionKey: "settings.mobileConnect.link.cardHint" },
      {
        titleKey: "settings.mobileConnect.route.title",
        descriptionKey: "settings.mobileConnect.route.description",
      },
    ],
  },
  {
    value: "app-behavior",
    titleKey: "settings.appBehavior.title",
    descriptionKey: "settings.tab.appBehavior.description",
    icon: Power,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.launchAtLogin.title", descriptionKey: "settings.launchAtLogin.description" },
      { titleKey: "settings.restoreWorkspace.title", descriptionKey: "settings.restoreWorkspace.description" },
      { titleKey: "settings.keepRemoteSessions.title", descriptionKey: "settings.keepRemoteSessions.description" },
      { titleKey: "settings.quitGuard.title", descriptionKey: "settings.quitGuard.description", macOS: true },
      { titleKey: "settings.keepRunning.title", descriptionKey: "settings.keepRunning.description", macOS: false },
      { titleKey: "settings.menuBar.title", descriptionKey: "settings.menuBar.description", macOS: true },
      { titleKey: "settings.showInDock.title", descriptionKey: "settings.showInDock.description", macOS: true },
      { titleKey: "settings.keepAwake.title", descriptionKey: "settings.keepAwake.description", linux: false },
      {
        titleKey: "settings.keepAwakeOnBattery.title",
        descriptionKey: "settings.keepAwakeOnBattery.description",
        linux: false,
      },
      { titleKey: "settings.useGpu.title", descriptionKey: "settings.useGpu.description", windows: true },
    ],
  },
  {
    value: "dynamic-island",
    titleKey: "settings.tab.dynamicIsland.title",
    descriptionKey: "settings.tab.dynamicIsland.description",
    icon: PanelTop,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.notch.show.title", descriptionKey: "settings.notch.show.description", macOS: true },
      {
        titleKey: "settings.notch.show.titleTopOfScreen",
        descriptionKey: "settings.notch.show.description",
        macOS: false,
      },
      { titleKey: "settings.notch.idle.title", descriptionKey: "settings.notch.idle.descriptionNotch", macOS: true },
      { titleKey: "settings.notch.idle.title", descriptionKey: "settings.notch.idle.description", macOS: false },
      { titleKey: "settings.notch.displays.title", descriptionKey: "settings.notch.displays.description" },
      { titleKey: "settings.notch.haptics.title", descriptionKey: "settings.notch.haptics.description", macOS: true },
      { titleKey: "settings.notch.position.title", descriptionKey: "settings.notch.position.description" },
      { titleKey: "settings.notch.servers.title", descriptionKey: "settings.notch.servers.description" },
      { titleKey: "settings.notch.size.title", descriptionKey: "settings.notch.size.description" },
    ],
  },
  {
    value: "agent-dock",
    titleKey: "settings.tab.agentDock.title",
    descriptionKey: "settings.tab.agentDock.description",
    icon: PanelRight,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.agentDock.show.title", descriptionKey: "settings.agentDock.show.description" },
      { titleKey: "settings.agentDock.placement.title", descriptionKey: "settings.agentDock.placement.description" },
      { titleKey: "settings.agentDock.display.title", descriptionKey: "settings.agentDock.display.description" },
      { titleKey: "settings.agentDock.size.title", descriptionKey: "settings.agentDock.size.description" },
      { titleKey: "settings.agentDock.agents.title" },
    ],
  },
  {
    value: "read-aloud",
    titleKey: "settings.tab.readAloud.title",
    descriptionKey: "settings.tab.readAloud.description",
    icon: Volume2,
    group: "settings.sections.group.thisComputer",
    rows: [
      {
        titleKey: SHORTCUT_TITLES.readSelection,
        descriptionKey: "settings.shortcuts.readSelection.description",
        searchKeys: ["settings.voice.speech.speed.title", "settings.voice.speech.voice.title"],
      },
      { titleKey: "settings.readAloud.voice.title", searchKeys: ["settings.readAloud.keepLoaded.title"] },
    ],
  },
  {
    value: "computer-use",
    titleKey: "settings.tab.computerUse.title",
    descriptionKey: "settings.tab.computerUse.description",
    icon: MousePointer2,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "computerUse.permissions.title", descriptionKey: "computerUse.permissions.description" },
      {
        titleKey: "computerUse.browserProfileAccess.title",
        descriptionKey: "computerUse.browserProfileAccess.description",
      },
    ],
  },
  {
    value: "glide",
    titleKey: "agent.screenAsk.live.title",
    descriptionKey: "settings.tab.glide.description",
    icon: AudioLines,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: SHORTCUT_TITLES.screenMode, descriptionKey: "agent.screenAsk.live.shortcut" },
      { titleKey: "settings.glide.talkKey.title", descriptionKey: "settings.glide.talkKey.description" },
      {
        titleKey: "settings.glide.permissions.title",
        descriptionKey: "settings.glide.permissions.description",
        macOS: true,
      },
      {
        titleKey: "settings.glide.start.input.title",
        descriptionKey: "settings.glide.start.input.description",
      },
      { titleKey: "settings.glide.start.screen.title", descriptionKey: "settings.glide.start.screen.description" },
      { titleKey: "settings.glide.voice.title", descriptionKey: "settings.glide.voice.description" },
      { titleKey: "settings.glide.replySize.title", descriptionKey: "settings.glide.replySize.description" },
      { titleKey: "settings.glide.replyColor.title", descriptionKey: "settings.glide.replyColor.description" },
      { titleKey: "settings.glide.model.title", descriptionKey: "settings.glide.model.description" },
      { titleKey: "settings.glide.speed.title", descriptionKey: "settings.glide.speed.description" },
      { titleKey: "settings.glide.speakReplies.title", descriptionKey: "settings.glide.speakReplies.description" },
    ],
  },
  {
    value: "wisper",
    titleKey: "settings.tab.wisper.title",
    descriptionKey: "settings.tab.wisper.description",
    icon: Mic,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.wisper.enable.title", descriptionKey: "settings.wisper.enable.description" },
      { titleKey: "settings.wisper.talkKey.title", descriptionKey: "settings.wisper.talkKey.description" },
      { titleKey: "settings.wisper.mode.title", descriptionKey: "settings.wisper.mode.description" },
      { titleKey: "settings.wisper.inputDevice.title", descriptionKey: "settings.wisper.inputDevice.description" },
      { titleKey: "settings.wisper.keepMicWarm.title", descriptionKey: "settings.wisper.keepMicWarm.description" },
      {
        titleKey: "settings.wisper.permissions.title",
        descriptionKey: "settings.wisper.permissions.description",
        macOS: true,
      },
      { titleKey: "settings.wisper.model.title", descriptionKey: "settings.wisper.model.description" },
      { titleKey: "settings.voice.languages.title", descriptionKey: "settings.voice.languages.description" },
      { titleKey: "settings.voice.language.section", descriptionKey: "settings.voice.language.description" },
      { titleKey: "settings.voice.autoUpdate.title", descriptionKey: "settings.voice.autoUpdate.description" },
      { titleKey: "settings.wisper.overlayStyle.title", descriptionKey: "settings.wisper.overlayStyle.description" },
      { titleKey: "settings.wisper.idleBehavior.title", descriptionKey: "settings.wisper.idleBehavior.description" },
      { titleKey: "settings.wisper.doneHold.title", descriptionKey: "settings.wisper.doneHold.description" },
      { titleKey: "settings.wisper.pressEnter.title", descriptionKey: "settings.wisper.pressEnter.description" },
      {
        titleKey: "settings.wisper.keepInClipboard.title",
        descriptionKey: "settings.wisper.keepInClipboard.description",
      },
    ],
  },
  {
    value: "updates",
    titleKey: "settings.tab.updates.title",
    descriptionKey: "settings.tab.updates.description",
    icon: CircleArrowDown,
    group: "settings.sections.group.thisComputer",
    rows: [
      { titleKey: "settings.updates.idleRestart.title" },
      { titleKey: "settings.updates.autoDownload.title", descriptionKey: "settings.updates.autoDownload.description" },
      { titleKey: "settings.updates.autoInstall.title", descriptionKey: "settings.updates.autoInstall.description" },
      { titleKey: "settings.updates.earlyAccess.title", descriptionKey: "settings.updates.earlyAccess.description" },
      { titleKey: "settings.updates.allowRemote.title", descriptionKey: "settings.updates.allowRemote.description" },
      { titleKey: "settings.updates.managed.title", descriptionKey: "settings.updates.managed.description" },
    ],
  },
  {
    value: "hosted-servers",
    titleKey: "settings.tab.hostedServers.title",
    descriptionKey: "settings.tab.hostedServers.description",
    icon: Server,
    rows: [],
  },
];

export function navItem(tab: SettingsTab): SettingsNavItem {
  const found = navItems.find((item) => item.value === tab);
  if (!found) throw new Error(`Unknown settings tab: ${tab}`);
  return found;
}

export function settingsTabShown(
  tab: SettingsTab,
  window: { platform: AppInfo["platform"] | undefined; chatWindow: boolean; proactivity?: boolean },
): boolean {
  if (tab === "hosted-servers") return false;
  if (tab === "proactivity") return window.proactivity === true;
  if (tab === "dynamic-island") return dynamicIslandSettingsShown(window.platform, window.chatWindow);
  if (tab === "agent-dock") return window.platform !== undefined && !window.chatWindow;
  if (tab === "glide") return !window.chatWindow && modeShortcut.available();
  if (tab === "wisper") return window.platform !== undefined && !window.chatWindow && isWisperAvailable();
  if (tab === "read-aloud") return selectionShortcut.available();
  return true;
}

export function mobileConnectServer(servers: readonly ServerSummary[] | undefined): ServerSummary | undefined {
  return servers?.find((server) => server.mobileConnectAvailable) ?? servers?.find((server) => server.kind === "local");
}

export function networkRouteSettingShown(servers: readonly ServerSummary[] | undefined): boolean {
  return !servers || mobileConnectServer(servers)?.kind === "local";
}

export function dynamicIslandSettingsShown(platform: AppInfo["platform"] | undefined, chatWindow: boolean): boolean {
  return platform !== undefined && !chatWindow;
}
