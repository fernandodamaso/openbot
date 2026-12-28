import { useText } from "../../text";
import { AgentConfirmDialog, type ConfirmedAgent } from "./AgentConfirmDialog";

export function AgentNewChatDialog(props: {
  agent: ConfirmedAgent;
  open: boolean;
  onClose: () => void;
  start: () => Promise<void>;
  restoreFocusTarget?: HTMLElement | null | undefined;
}) {
  const { t } = useText();
  return (
    <AgentConfirmDialog
      agent={props.agent}
      open={props.open}
      tone="default"
      title={t("agentSettings.newChat.confirmTitle", { name: props.agent.name })}
      description={t("agentSettings.newChat.confirmDescription")}
      confirmLabel={t("agentSettings.newChat.confirm")}
      failedMessage={t("agentSettings.newChat.failed")}
      restoreFocusTarget={props.restoreFocusTarget}
      action={() => props.start()}
      onClose={() => props.onClose()}
    />
  );
}
