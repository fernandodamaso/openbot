import { type ChatLink, parseChatLinkUrl } from "@openbot/contracts/chat-links";
import {
  activeDashboardView,
  DASHBOARD_CARDS_VIEW,
  dashboardTabView,
} from "@openbot/contracts/dashboard-page-document";
import { agentAccessRank, type DashboardCard, LOCAL_SERVER_ID, type ServerSummary } from "@openbot/contracts/ipc";
import { AGENT_ACCESS_CAPABILITY } from "@openbot/contracts/team-protocol/agent-access-v1";
import { DASHBOARD_REFRESH_CAPABILITY } from "@openbot/contracts/team-protocol/dashboard-v1";
import { classifyFailure } from "@openbot/telemetry";
import type { ComposerAgent } from "@openbot/ui/data";
import type { AgentPickerAgent } from "@openbot/ui/features/agents/AgentPicker";
import {
  type DashboardCardTabsControl,
  type DashboardModelPicker,
  DashboardView,
} from "@openbot/ui/features/dashboard/DashboardView";
import "./dashboard-page.css";
import "@openbot/ui/features/dashboard/dashboard.css";
import { currentText } from "@openbot/ui/text";
import { createEffect, Show, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { appPort } from "../../app-port";
import { createShortcut } from "../../keyboard-shortcut-preference";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { useAgents } from "../agents/agents-context";
import { openChatLink } from "../chat-links/chat-link-requests";
import { useConversationController } from "../conversation/conversation-controller-context";
import { type AgentLevelsSource, createAgentLevels, desktopAgentLevels } from "../conversation/message-delete-access";
import { useRemoteChatContent } from "../servers/remote-chat-content";
import { serverRoleCanAdminister, serverSupportsCapability } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import { serverHasDashboard, serverHasDashboardPages } from "./dashboard-access";
import { createDashboardHtmlPageSource } from "./dashboard-html-page";
import { dashboardModelPicker } from "./dashboard-model-picker";
import { createDashboardPagesStore } from "./dashboard-pages-store";
import { type DashboardPort, dashboardPort } from "./dashboard-port";
import { dashboardUpdatePrompt } from "./dashboard-prompt";
import { createDashboardSharedFile, DashboardSharedFileViewer } from "./dashboard-shared-file";
import { createDashboardStore } from "./dashboard-store";
import { createDashboardTabs } from "./dashboard-tabs-store";

export function DashboardScreen(props: {
  serverId: string;
  port?: (() => DashboardPort) | undefined;
  server: ServerSummary | undefined;
  levels: Pick<AgentLevelsSource, "readLevels" | "onLevelsChanged">;
  agents: readonly AgentPickerAgent[];
  agentName: (agentId: string) => string | undefined;
  chatLinkAgent: (link: ChatLink) => ComposerAgent | undefined;
  onAskUpdate: (card: DashboardCard) => void;
  onOpenLink: (url: string) => void;
  onOpenWindow?: (() => void) | undefined;
  pagesEnabled?: boolean | undefined;
  onOpenAgentChat?: ((agentId: string) => void) | undefined;
  modelPicker?: ((agentId: string) => DashboardModelPicker | undefined) | undefined;
}) {
  const levelsServerId = () => {
    const server = props.server;
    return server?.kind === "remote" &&
      !serverRoleCanAdminister(server) &&
      serverSupportsCapability(server, AGENT_ACCESS_CAPABILITY)
      ? server.id
      : null;
  };
  const level = createAgentLevels({ levelsServerId, ...props.levels });
  const access = (agentId: string) => (levelsServerId() === null ? "manage" : (level(agentId) ?? "none"));
  const canChat = (agentId: string) => agentAccessRank(access(agentId)) >= agentAccessRank("chat");
  const canRefresh = () => {
    const server = props.server;
    if (!server || (server.kind === "remote" && server.state !== "online")) return false;
    return serverSupportsCapability(server, DASHBOARD_REFRESH_CAPABILITY);
  };
  const store = createDashboardStore(() => props.serverId, props.port);
  const remoteChatContent = useRemoteChatContent();
  const pages = createDashboardPagesStore(
    () => props.serverId,
    () => props.pagesEnabled === true,
    props.port,
  );
  const pageSource = createDashboardHtmlPageSource(
    () => pages.page()?.html,
    untrack(() => (props.port ?? dashboardPort)().htmlPages),
  );
  const pagesLoaded = () => props.pagesEnabled !== true || pages.listed();
  const hasCards = () => !store.ready() || store.cards().length > 0;
  const activeView = () =>
    activeDashboardView({
      pages: pages.pages(),
      tabs: store.tabs(),
      hasCards: hasCards(),
      selected: pages.selected(),
      mainPageId: pages.mainPageId(),
    });
  const activePage = () => activeView().pageId;
  const tabControl: DashboardCardTabsControl = {
    get tabs() {
      return store.tabs();
    },
    onAdd: (name, cardId) => {
      const tabId = crypto.randomUUID();
      store.change({ type: "add-tab", tabId, name });
      if (cardId !== undefined) store.change({ type: "place", cardId, tabId });
      return tabId;
    },
    onRename: (tabId, name) => store.change({ type: "rename-tab", tabId, name }),
    onMove: (tabId, beforeTabId) => store.change({ type: "move-tab", tabId, beforeTabId }),
    onRemove: (tabId) => {
      if (pages.selected() === dashboardTabView(tabId)) pages.select(DASHBOARD_CARDS_VIEW);
      store.change({ type: "remove-tab", tabId });
    },
    onPlace: (cardId, tabId) => {
      const from = store.cards().find((card) => card.id === cardId)?.tabId ?? null;
      if (from === tabId) return;
      const { t } = currentText();
      const tab = store.tabs().find((entry) => entry.id === tabId)?.name ?? t("dashboard.cardTabs.overview");
      store.change({ type: "place", cardId, tabId });
      actionToast.success(t("dashboard.cardTabs.moved", { tab }), {
        action: { label: t("common.open"), onClick: () => pages.select(dashboardTabView(tabId)) },
      });
    },
  };
  const cardTabs = () => (store.hasTabs() ? tabControl : undefined);
  let openSearch: (() => void) | undefined;
  const tabs = createDashboardTabs({
    serverId: () => props.serverId,
    activeView: () => activePage() ?? dashboardTabView(activeView().tabId),
    knownViews: () => {
      if (!pages.listed() || !store.ready()) return [];
      const cardTabs = store.tabs().map((tab) => dashboardTabView(tab.id));
      const views = [...pages.pages().map((page) => page.id), ...cardTabs];
      return hasCards() || cardTabs.length > 0 || views.length === 0 ? [...views, DASHBOARD_CARDS_VIEW] : views;
    },
    select: pages.select,
  });
  const openLink = (url: string) => {
    const chatLink = parseChatLinkUrl(url);
    if (chatLink && openChatLink(chatLink)) return;
    props.onOpenLink(url);
  };
  const sendCardMessage = async (agentId: string, message: string): Promise<boolean> => {
    const text = currentText();
    try {
      await (props.port ?? dashboardPort)().sendMessage(props.serverId, agentId, message);
    } catch (error) {
      actionToast.error(text.t("dashboard.card.message.failed"), {
        description: text.errorMessage(error, text.t("dashboard.error.tryAgain")),
        report: { operation: "other", source: "action", cause_code: classifyFailure(error) },
      });
      return false;
    }
    const openChat = props.onOpenAgentChat;
    actionToast.success(
      text.t("dashboard.card.message.sent", {
        agent: props.agentName(agentId) ?? text.t("dashboard.doc.agentFallback"),
      }),
      openChat
        ? { action: { label: text.t("dashboard.doc.openChatShort"), onClick: () => openChat(agentId) } }
        : undefined,
    );
    return true;
  };
  createEffect(activePage, (pageId) => {
    pages.load(pageId);
  });
  const sharedFiles = untrack(() => (props.port ?? dashboardPort)().sharedFiles);
  const sharedFile = createDashboardSharedFile(
    () => props.serverId,
    () => sharedFiles,
  );
  createShortcut("searchChat", () => openSearch?.(), { enabled: () => sharedFile.shown() === null });
  const viewedFile = () => {
    const file = sharedFile.shown();
    return sharedFiles && file ? { files: sharedFiles, file } : null;
  };
  return (
    <div class="dashboard-window-page">
      <div class="dashboard-window-content" inert={sharedFile.shown() !== null}>
        <DashboardView
          cards={store.cards()}
          loaded={store.ready()}
          pagesEnabled={props.pagesEnabled}
          canChange={canChat}
          pagesLoaded={pagesLoaded()}
          onRetryPages={pages.failed() ? pages.retry : undefined}
          agentName={props.agentName}
          onMove={(cardId, beforeCardId) => store.change({ type: "move", cardId, beforeCardId })}
          onResize={(cardId, cols, rows) => store.change({ type: "resize", cardId, cols, rows })}
          onRemove={(cardId) => store.change({ type: "remove", cardId })}
          onRefresh={canRefresh() ? store.refresh : undefined}
          onAskUpdate={props.onAskUpdate}
          agents={props.agents.filter((agent) => canChat(agent.id))}
          onSendCardMessage={sendCardMessage}
          onOpenLink={openLink}
          chatLinkAgent={props.chatLinkAgent}
          onOpenSharedFile={sharedFile.opener()}
          onOpenWindow={props.onOpenWindow}
          pages={pages.pages()}
          selectedPageId={pages.selected()}
          mainPageId={pages.mainPageId()}
          page={pages.page()}
          pageSource={pageSource()}
          onSelectPage={pages.select}
          onSendPageRequest={(page, text) => pages.send(page.agentId, text)}
          onRemovePage={pages.remove}
          onMakeMainPage={pages.setMain}
          onSetPageIcon={pages.setIcon}
          canPublishPages={pages.canPublish()}
          publishingPageId={pages.publishing()}
          onPublishPage={pages.publish}
          onUnpublishPage={pages.unpublish}
          onCopyPageLink={pages.copyLink}
          remoteContent={remoteChatContent.enabled(props.serverId)}
          onOpenAgentChat={props.onOpenAgentChat}
          modelPicker={(agentId) => (access(agentId) === "manage" ? props.modelPicker?.(agentId) : undefined)}
          tabs={tabs}
          cardTabs={cardTabs()}
          registerSearch={(open) => {
            openSearch = open;
          }}
        />
      </div>
      <Show when={viewedFile()} keyed>
        {(viewed) => (
          <DashboardSharedFileViewer
            file={viewed.file}
            serverId={props.serverId}
            files={viewed.files}
            remoteContent={remoteChatContent.enabled(props.serverId)}
            onOpenLink={openLink}
            onOpenSharedFile={sharedFile.open}
            onClose={sharedFile.close}
          />
        )}
      </Show>
    </div>
  );
}

function DesktopDashboard(props: { serverId: string; pagesEnabled: boolean }) {
  const platform = usePlatform();
  const { agentList, modelOptions, agentStatus, updateAgent } = useAgents();
  const { activeServerId, hostStatus, servers } = useServers();
  const { selectAgent } = useNavigation();
  const controller = useConversationController();
  const agentName = (agentId: string) => agentList().find((agent) => agent.id === agentId)?.name;
  const chatLinkAgent = (link: ChatLink) => {
    const onThisServer =
      link.serverId === props.serverId ||
      (props.serverId === LOCAL_SERVER_ID && link.serverId === hostStatus().serverId);
    return onThisServer ? agentList().find((agent) => agent.id === link.agentId) : undefined;
  };
  const opensWindow = () => platform.appInfo() !== null && !platform.secondaryWindow;
  const openWindowAction = () => {
    if (!opensWindow()) return undefined;
    const serverId = props.serverId;
    return () => void appPort().openDashboardWindow({ serverId });
  };
  const sendUpdateRequest = async (card: DashboardCard) => {
    const serverId = props.serverId;
    try {
      await window.openbot.agent.sendMessage(
        { agentId: card.agentId, text: dashboardUpdatePrompt(card), clientMessageId: crypto.randomUUID() },
        serverId,
      );
    } catch (error) {
      const text = currentText();
      actionToast.error(text.t("dashboard.error.askUpdate"), {
        description: text.errorMessage(error, text.t("dashboard.error.tryAgain")),
        report: { operation: "other", source: "action", cause_code: classifyFailure(error) },
      });
      return;
    }
    void appPort().openChatWindow({ serverId, agentId: card.agentId });
  };
  const askUpdate = (card: DashboardCard) => {
    if (platform.dashboardWindow) {
      void sendUpdateRequest(card);
      return;
    }
    if (!selectAgent(card.agentId)) return;
    controller.appendPluginPrompt({ serverId: props.serverId, agentId: card.agentId }, dashboardUpdatePrompt(card));
  };
  const modelPicker = (agentId: string) =>
    activeServerId() === props.serverId
      ? dashboardModelPicker({
          agent: agentList().find((agent) => agent.id === agentId),
          modelOptions: modelOptions(),
          agentStatus: agentStatus(),
          save: updateAgent,
        })
      : undefined;
  const openAgentChat = (agentId: string) => {
    if (platform.dashboardWindow) {
      void appPort().openChatWindow({ serverId: props.serverId, agentId });
      return;
    }
    selectAgent(agentId);
  };
  return (
    <DashboardScreen
      serverId={props.serverId}
      server={servers().find((server) => server.id === props.serverId)}
      levels={desktopAgentLevels}
      agents={agentList()}
      agentName={agentName}
      chatLinkAgent={chatLinkAgent}
      onAskUpdate={askUpdate}
      onOpenLink={(url) => void appPort().openUrl(url)}
      onOpenWindow={openWindowAction()}
      pagesEnabled={props.pagesEnabled}
      onOpenAgentChat={openAgentChat}
      modelPicker={modelPicker}
    />
  );
}

export function DashboardPage(props: { serverId: string }) {
  const { servers } = useServers();
  const server = () => servers().find((entry) => entry.id === props.serverId);
  const shownServerId = () => {
    const shown = server();
    return serverHasDashboard(shown) ? shown.id : null;
  };
  const pagesEnabled = () => serverHasDashboardPages(server());
  return (
    <Show when={shownServerId()} keyed>
      {(serverId) => <DesktopDashboard serverId={serverId} pagesEnabled={pagesEnabled()} />}
    </Show>
  );
}
