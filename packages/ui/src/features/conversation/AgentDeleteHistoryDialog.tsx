import { useText } from "../../text";
import { AgentConfirmDialog, type ConfirmedAgent } from "./AgentConfirmDialog";

export function AgentDeleteHistoryDialog(props: {
  agent: ConfirmedAgent;
  open: boolean;
  onClose: () => void;
  remove: () => Promise<void>;
}) {
  const { t } = useText();
  return (
    <AgentConfirmDialog
      agent={props.agent}
      open={props.open}
      title={t("agentSettings.deleteHistory.confirmTitle", { name: props.agent.name })}
      description={t("agentSettings.deleteHistory.confirmDescription")}
      confirmLabel={t("agentSettings.deleteHistory.confirm")}
      failedMessage={t("agentSettings.deleteHistory.failed")}
      action={() => props.remove()}
      onClose={() => props.onClose()}
    />
  );
}
