import { foreignProvider, isKnownAgentProvider } from "@openbot/contracts/agent-providers";
import { LOCAL_SERVER_ID, workspaceAccessEnforced } from "@openbot/contracts/ipc";
import { ProviderModelPicker } from "@openbot/ui/components/ProviderModelPicker";
import type { AgentProfile } from "@openbot/ui/data";
import { useText } from "@openbot/ui/text";
import { createChatRunner, mayChooseRunner } from "./chat-runner";
import { conversationRuntime } from "./conversation-runtime";
import { useConversationViewScope } from "./conversation-scope";
import type { ConversationThreadModel } from "./conversation-types";
import { createThreadModelPicker } from "./thread-model-picker";

export function SideThreadModelPicker(props: {
  agent: AgentProfile;
  threadModel: ConversationThreadModel;
  runnerTaskId: string | undefined;
}) {
  const { t } = useText();
  const { props: view, settingsProvider } = useConversationViewScope();
  const picker = createThreadModelPicker({
    t,
    threadModel: () => props.threadModel,
    agentModel: () => {
      const { provider, model, reasoningEffort, providerAccountId } = props.agent.pendingRuntime ?? props.agent;
      return {
        provider: isKnownAgentProvider(provider) ? provider : settingsProvider(),
        model,
        reasoningEffort,
        ...(providerAccountId ? { providerAccountId } : {}),
      };
    },
    modelOptions: () => view.modelOptions,
    agentStatus: () => view.agentStatus,
  });
  const chatRunner = createChatRunner(() => {
    const { runners } = conversationRuntime(view);
    const taskId = props.runnerTaskId;
    if (!runners || taskId === undefined || !mayChooseRunner(view.server)) return undefined;
    return {
      calls: runners,
      serverId: view.server?.id ?? LOCAL_SERVER_ID,
      agentId: props.agent.id,
      taskId,
    };
  });
  return (
    <div class="agent-thread-model">
      <ProviderModelPicker
        provider={picker.shownChoice().provider}
        foreignProvider={picker.ownModel() ? undefined : foreignProvider(props.agent.provider)}
        value={picker.shownChoice().model}
        reasoningEffort={picker.shownEffort()}
        ariaLabel={t("provider.picker.threadModel")}
        portalClass=""
        scope={picker.scope()}
        runner={chatRunner()}
        disabled={picker.readOnly()}
        modelOptions={view.modelOptions}
        agentStatus={view.agentStatus}
        runtimeStatuses={view.providerRuntimeStatuses}
        customProviders={view.customProviders}
        customAgents={view.customAgents}
        onDownloadProvider={view.onDownloadProvider}
        onCancelProviderDownload={view.onCancelProviderDownload}
        onConnectProvider={view.onConnectProvider}
        canConnectProvider={view.canConnectProvider}
        onManageProviders={view.onManageProviders}
        accountChoice
        providerAccountId={picker.shownAccountId()}
        workspaceOnly={workspaceAccessEnforced(props.agent)}
        accountUsage={view.accountUsage}
        onChange={picker.chooseModel}
        onReasoningEffortChange={picker.chooseEffort}
      />
    </div>
  );
}
