import { CHAT_VISUAL_FRAME_SANDBOX } from "@openbot/contracts/chat-visual";
import { browserGamePage } from "@openbot/contracts/game-studio";
import { createStudioExploreCatalog } from "@openbot/team-client/studio-explore-catalog";
import type { MediaApprovalControls } from "@openbot/ui/features/conversation/MediaApprovalCard";
import { currentText } from "@openbot/ui/text";
import { onCleanup } from "solid-js";
import type { PromptSuggestion } from "../conversation/prompt-suggestions";
import { latestStudioWeb } from "../game-studio/latest-studio-web";
import type { StudioProjectPort, StudioSpeedPort } from "../game-studio/studio-project-port";
import { withoutPreviewUrls } from "./web-agent-threads";
import type { WebWorkspace } from "./web-client-context";

export function webStudioProjectPort(
  workspace: WebWorkspace,
  serverId: string,
  accountFetch: typeof fetch,
  media: MediaApprovalControls,
  suggestion: (id: string) => PromptSuggestion | undefined,
  limit: StudioProjectPort["limit"],
  speed: () => StudioSpeedPort | undefined,
): StudioProjectPort {
  const { runtime } = workspace;
  const exploreCatalog = createStudioExploreCatalog(accountFetch);
  const exportedPages = new Map<string, string>();
  onCleanup(() => {
    for (const url of exportedPages.values()) URL.revokeObjectURL(url);
    exportedPages.clear();
  });
  const onServer = async <T>(run: () => Promise<T>): Promise<T> => {
    if (workspace.state.host?.hostId !== serverId) throw new Error(currentText().t("webClient.error.hostChanged"));
    return run();
  };
  return {
    async history(input) {
      const result = await onServer(() => runtime.studioHistory(input));
      return result.kind === "web" ? { kind: "web", html: browserGamePage(result.html) } : result;
    },
    async exportWeb(agentId) {
      const result = await latestStudioWeb(agentId, (input) => onServer(() => runtime.studioHistory(input)));
      if (result.kind === "failed") return { kind: "failed", problem: "broken" };
      if (result.kind === "empty") return { kind: "empty" };
      const url = URL.createObjectURL(new Blob([result.html], { type: "text/html" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "index.html";
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      const previous = exportedPages.get(agentId);
      if (previous) URL.revokeObjectURL(previous);
      exportedPages.set(agentId, url);
      return { kind: "saved", name: "index.html" };
    },
    async openExport(agentId) {
      const url = exportedPages.get(agentId);
      if (!url) throw new Error(currentText().t("app.error.actionFailed"));
      const popup = window.open("about:blank", "_blank");
      if (!popup) throw new Error(currentText().t("app.error.actionFailed"));
      popup.opener = null;
      popup.document.body.style.margin = "0";
      const frame = popup.document.createElement("iframe");
      frame.setAttribute("sandbox", CHAT_VISUAL_FRAME_SANDBOX);
      frame.style.cssText = "border:0;width:100%;height:100vh";
      frame.src = url;
      popup.document.body.append(frame);
    },
    share: (input) => onServer(() => runtime.studioShare(input)),
    exploreList: (input) => exploreCatalog.list(input),
    exploreRecordRemix: (input) => exploreCatalog.recordRemix(input),
    exploreHost: (input) => onServer(() => runtime.studioExplore(input)),
    app: (input) => onServer(() => runtime.studioApp(input)),
    read: async (id, before) => withoutPreviewUrls(await onServer(() => runtime.conversation(id, before, true))),
    markRead: (id, through) => onServer(() => workspace.markAgentRead(id, through)),
    send: (id, text, fileIds, operation) => onServer(() => runtime.send(id, text, fileIds, null, operation)),
    stop: (id, turnId) => onServer(() => runtime.stop(id, turnId)),
    changeModel: (agentId, choice) => onServer(() => runtime.updateAgent({ agentId, ...choice })),
    get speed() {
      return speed();
    },
    rename: (agentId, name) => onServer(() => runtime.updateAgent({ agentId, name })),
    remove: (id) => onServer(() => workspace.deleteAgent(id)),
    subscribe: (listener, refresh) => {
      const stop = workspace.onHostEvent((event) =>
        listener(event.type === "conversation-page" ? { ...event, page: withoutPreviewUrls(event.page) } : event),
      );
      const stopResync = workspace.onHostResync(refresh);
      return () => {
        stop();
        stopResync();
      };
    },
    approval: (id, threadId) =>
      workspace.state.approvals.find((item) => item.agentId === id && item.threadId === threadId),
    prompt: (id, threadId) => workspace.state.prompts.find((item) => item.agentId === id && item.threadId === threadId),
    async approve(request, decision) {
      await onServer(() => workspace.approve({ requestId: request.requestId, decision }));
      return true;
    },
    async answer(prompt, answers) {
      await onServer(() => workspace.answer({ requestId: prompt.requestId, answers }));
      return true;
    },
    suggestion,
    limit,
    media,
    wholeApproval: workspace.wholeApproval,
  };
}
