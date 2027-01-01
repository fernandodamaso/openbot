import type { SettingLinkId } from "@openbot/contracts/ipc";
import {
  Bell,
  Brain,
  CalendarClock,
  FileText,
  Folder,
  Globe2,
  Mail,
  Monitor,
  MousePointer2,
  Palette,
  Puzzle,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  toast,
  UserRound,
  Volume2,
} from "@openbot/ui";
import type { AgentMessage, AgentProfile } from "@openbot/ui/data";
import { agentTint } from "@openbot/ui/features/agents/agent-tint";
import {
  AGENT_SETTING_LINK_ROWS,
  AGENT_SETTINGS_PAGE_TITLE,
  type AgentSettingLinkId,
  isAgentSettingLinkId,
} from "@openbot/ui/features/conversation/agent-setting-links";
import { SettingLinkCard } from "@openbot/ui/features/conversation/SettingLinkCard";
import { CreditIcon } from "@openbot/ui/features/credits/CreditIcon";
import { CreditsExplainerDialog } from "@openbot/ui/features/credits/CreditsExplainerDialog";
import { useText } from "@openbot/ui/text";
import { Dynamic } from "@solidjs/web";
import { createMemo, createSignal, Show } from "solid-js";
import { usePlatform } from "../../platform";
import { useCreditModels } from "../credits/credits-context";
import { openCreditPrices } from "../servers/credit-prices";
import { serverRoleCanAdminister } from "../servers/server-capabilities";
import { appSettingLinkTarget } from "../settings/setting-link-targets";
import { navItem } from "../settings/settings-tabs";
import { conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import type { ConversationProps } from "./conversation-types";

const ADMIN_ONLY_REMOTE_AGENT_SETTINGS: ReadonlySet<AgentSettingLinkId> = new Set([
  "agent.instructions",
  "agent.access",
  "agent.computer-use",
  "agent.local-scripts",
  "agent.folders",
  "agent.busy-message",
  "agent.browser-profile",
  "agent.browser-computer",
  "agent.starts-new-chats",
  "agent.plan-card",
  "agent.auto-continue",
  "agent.email-send",
  "agent.compaction-size",
  "agent.builtin-memory",
  "agent.backup-models",
  "agent.delete",
]);

const AGENT_SETTING_ICONS: Record<AgentSettingLinkId, typeof Settings> = {
  "agent.profile": UserRound,
  "agent.model": Sparkles,
  "agent.backup-models": Sparkles,
  "agent.chat-color": Palette,
  "agent.voice": Volume2,
  "agent.instructions": FileText,
  "agent.memories": Brain,
  "agent.skills": Puzzle,
  "agent.routines": CalendarClock,
  "agent.check-in": CalendarClock,
  "agent.notification-level": Bell,
  "agent.access": ShieldCheck,
  "agent.computer-use": MousePointer2,
  "agent.local-scripts": ShieldCheck,
  "agent.folders": Folder,
  "agent.busy-message": SlidersHorizontal,
  "agent.browser-profile": Globe2,
  "agent.browser-computer": Monitor,
  "agent.new-chat": SlidersHorizontal,
  "agent.delete-history": Trash2,
  "agent.starts-new-chats": SlidersHorizontal,
  "agent.plan-card": SlidersHorizontal,
  "agent.auto-continue": SlidersHorizontal,
  "agent.email-send": Mail,
  "agent.compaction-size": SlidersHorizontal,
  "agent.builtin-memory": Brain,
  "agent.delete": Trash2,
};

export interface SettingLinkChatCardProps {
  settingId: SettingLinkId;
  agent: AgentProfile | null;
  onOpenAgentSetting: (agentId: string, settingId: AgentSettingLinkId) => void;
  appSettingOpener?: ConversationProps["appSettingOpener"];
}

function CreditsExplainerChatCard() {
  const { t } = useText();
  const { props } = useConversationViewScope();
  const [open, setOpen] = createSignal(false);
  const creditModels = useCreditModels();
  return (
    <>
      <SettingLinkCard
        title={t("billing.credits.explainer.title")}
        path={[t("billing.credits.explainer.place"), t("app.rail.credits")]}
        icon={<CreditIcon />}
        onOpen={() => setOpen(true)}
      />
      <CreditsExplainerDialog
        open={open()}
        onOpenChange={setOpen}
        models={creditModels()}
        onOpenPrices={() => openCreditPrices(conversationRuntime(props).openUrl)}
      />
    </>
  );
}

export function SettingLinkChatCard(props: SettingLinkChatCardProps) {
  return (
    <Show when={props.settingId !== "credits.explainer"} fallback={<CreditsExplainerChatCard />}>
      <SettingRowChatCard {...props} />
    </Show>
  );
}

function SettingRowChatCard(props: SettingLinkChatCardProps) {
  const { t } = useText();
  const platform = usePlatform();
  const view = useConversationViewScope();
  const card = createMemo(() => {
    const settingId = props.settingId;
    if (isAgentSettingLinkId(settingId)) {
      const row = AGENT_SETTING_LINK_ROWS[settingId];
      const agent = props.agent;
      const path = [agent?.name ?? "", t("agentSettings.title")].filter(Boolean);
      if (row.page) path.push(t(AGENT_SETTINGS_PAGE_TITLE[row.page]));
      const server = view.props.server;
      if (!agent) {
        return {
          title: t(row.title),
          path,
          icon: AGENT_SETTING_ICONS[settingId],
          open: undefined,
          note: t("chat.settingLink.agentChatOnly"),
        };
      }
      if (settingId === "agent.delete-history" && !view.props.onDeleteAgentHistory) {
        return {
          title: t(row.title),
          path,
          icon: AGENT_SETTING_ICONS[settingId],
          open: undefined,
          note: t("chat.settingLink.adminOnly"),
        };
      }
      if (settingId === "agent.delete" && !view.props.onDeleteAgent) {
        return {
          title: t(row.title),
          path,
          icon: AGENT_SETTING_ICONS[settingId],
          open: undefined,
          note: platform.chatWindow ? t("agent.dock.openInMain") : t("chat.settingLink.adminOnly"),
        };
      }
      const adminOnly =
        server?.kind === "remote" &&
        !serverRoleCanAdminister(server) &&
        ADMIN_ONLY_REMOTE_AGENT_SETTINGS.has(settingId);
      return {
        title: t(row.title),
        path,
        icon: AGENT_SETTING_ICONS[settingId],
        open: adminOnly
          ? () => toast.info(t("chat.settingLink.adminOnly"))
          : () => props.onOpenAgentSetting(agent.id, settingId),
        note: undefined,
      };
    }
    if (settingId === "credits.explainer")
      return { title: "", path: [], icon: Settings, open: undefined, note: undefined };
    const target = appSettingLinkTarget(settingId, platform.appInfo()?.platform);
    const tab = navItem(target.tab);
    const open = props.appSettingOpener?.(settingId, props.agent ? { color: agentTint(props.agent) } : undefined);
    if (settingId === "proactivity.enabled") {
      const state = view.props.server?.state;
      const tooOld = !open && (state === "online" || state === "incompatible");
      return {
        title: t(target.row),
        path: [t("app.rail.settings")],
        icon: tab.icon,
        open,
        note: tooOld ? t("followUps.updateServer") : undefined,
      };
    }
    if (view.props.runtime && open) {
      const webTabTitle =
        target.tab === "profile" || target.tab === "billing" || target.tab === "referral" || target.tab === "keyboard"
          ? t(tab.titleKey)
          : t("webClient.settings.preferences.title");
      return {
        title: t(target.row),
        path: [t("app.rail.settings"), webTabTitle],
        icon: tab.icon,
        open,
        note: undefined,
      };
    }
    return {
      title: t(target.row),
      path: [t("app.rail.settings"), t(tab.titleKey)],
      icon: tab.icon,
      open,
      note: open || !view.props.runtime ? undefined : t("chat.settingLink.desktopOnly"),
    };
  });
  return (
    <SettingLinkCard
      title={card().title}
      path={card().path}
      icon={<Dynamic component={card().icon} aria-hidden="true" />}
      onOpen={card().open}
      note={card().note}
    />
  );
}

export function useThreadSettingLinkCard() {
  const { props, channel, openAgentSettingRow } = useConversationViewScope();
  return (message: AgentMessage) => {
    const marker = message.actionMarker;
    if (marker?.kind !== "setting-link") return undefined;
    return (
      <SettingLinkChatCard
        settingId={marker.settingId}
        agent={channel ? null : (props.agent ?? null)}
        onOpenAgentSetting={openAgentSettingRow}
        appSettingOpener={props.appSettingOpener}
      />
    );
  };
}
