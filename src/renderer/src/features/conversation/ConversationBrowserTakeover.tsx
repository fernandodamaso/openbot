import { LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { CardAgent } from "@openbot/ui/features/conversation/CardAgent";
import { BrowserTakeoverCard, BrowserTakeoverInTaskCard } from "@openbot/ui/features/conversation/ConversationPrompts";
import { useText } from "@openbot/ui/text";
import { createMemo, For, Loading, Show } from "solid-js";
import { usePlatform } from "../../platform";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { answerBrowserSecret } from "./browser-secret-answer";
import { browserSecretVault } from "./browser-secret-vault";
import { conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import { openBrowserTabInMainWindow } from "./open-browser-tab-in-main-window";

export function ConversationBrowserTakeover() {
  const {
    props,
    channel,
    browserTakeoverPreview,
    browserTakeoverResolution,
    browserTakeoverTab,
    openBrowserTakeoverTab,
    canOpenBrowserTakeoverTab,
    reloadBrowserTab,
    localSignIn,
    respondToBrowserTakeover,
  } = useConversationViewScope();
  const { t } = useText();
  const runtime = conversationRuntime(props);
  const platform = usePlatform();
  const signInStaysOffServer = () =>
    localSignIn.blockedTakeover() !== undefined || localSignIn.needsDesktopForTakeover();
  const openPage = () => {
    const chatWindow = platform.chatWindow;
    const request = props.browserTakeover;
    if (chatWindow && request) {
      return () =>
        openBrowserTabInMainWindow({
          serverId: chatWindow.serverId,
          agentId: request.agentId,
          tabId: request.tabId,
        });
    }
    return canOpenBrowserTakeoverTab() && !signInStaysOffServer() ? () => openBrowserTakeoverTab() : undefined;
  };
  const completeHere = () =>
    !localSignIn.needsDesktopForTakeover() &&
    !(
      platform.chatWindow &&
      props.browserTakeover?.reason === "sign-in-blocked" &&
      props.server?.kind === "remote" &&
      serverSupportsCapability(props.server, "browser-sign-in")
    );
  const agentName = () =>
    (channel ? channel.interactionAgentName() : props.agent?.name) ?? t("chat.message.agentFallback");
  const takeoverAgent = createMemo(() => {
    const agentId = props.browserTakeover?.agentId ?? browserTakeoverResolution()?.agentId;
    return props.agents.find((agent) => agent.id === agentId);
  });
  const taskTakeovers = () => (props.browserTakeover ? [] : (props.threads?.takeoverTasks ?? []));
  return (
    <CardAgent agent={takeoverAgent()}>
      <For each={taskTakeovers()} keyed={(task) => task.id}>
        {(task) => <BrowserTakeoverInTaskCard task={task().title} onOpen={() => task().onOpen()} />}
      </For>
      <Show when={props.browserTakeover}>
        <Loading>
          <BrowserTakeoverCard
            request={props.browserTakeover}
            agentName={agentName()}
            tab={browserTakeoverTab()}
            preview={browserTakeoverPreview().preview}
            previewStatus={browserTakeoverPreview().status}
            onOpen={openPage()}
            onReload={() => {
              const request = props.browserTakeover;
              if (request) void reloadBrowserTab(request.tabId);
            }}
            onComplete={completeHere() ? () => respondToBrowserTakeover("complete") : undefined}
            onCancel={() => respondToBrowserTakeover("cancel")}
            onSignInLocally={localSignIn.canStartForTakeover() ? localSignIn.startForTakeover : undefined}
            signInBlocked={localSignIn.blockedTakeover()}
            signInOnDesktop={localSignIn.needsDesktopForTakeover()}
            browserSecret={{
              loadPreview: runtime.browser.capturePreview,
              vault: browserSecretVault(props.server),
              onRespond: (input) =>
                answerBrowserSecret(
                  props.server?.id ?? LOCAL_SERVER_ID,
                  props.browserTakeover,
                  input,
                  runtime.agent.respondToBrowserSecret,
                ),
            }}
          />
        </Loading>
      </Show>
      <Show when={!props.browserTakeover && browserTakeoverResolution()}>
        {(resolution) => (
          <BrowserTakeoverCard
            agentName={agentName()}
            tab={resolution().tab}
            preview={resolution().preview}
            previewStatus={resolution().previewStatus}
            decision={resolution().decision}
            signInBlocked={resolution().signInBlocked}
            onComplete={async () => false}
            onCancel={async () => false}
          />
        )}
      </Show>
    </CardAgent>
  );
}
