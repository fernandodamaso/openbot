import { useText } from "../../text";
import { AgentConfirmDialog, type ConfirmedAgent } from "./AgentConfirmDialog";

export function AgentDeleteDialog(props: {
  agent: ConfirmedAgent;
  providerHistoryDeleted?: boolean | undefined;
  onClose: () => void;
  remove: () => Promise<void>;
}) {
  const { t } = useText();
  return (
    <AgentConfirmDialog
      agent={props.agent}
      open
      title={t("sidebar.delete.title", { name: props.agent.name })}
      description={t(
        props.providerHistoryDeleted
          ? "sidebar.delete.agentDescriptionWithProviderHistory"
          : "sidebar.delete.agentDescription",
      )}
      confirmLabel={t("common.delete")}
      pendingLabel={t("sidebar.delete.pending")}
      failedMessage={t("sidebar.delete.failed")}
      action={() => props.remove()}
      onClose={() => props.onClose()}
    />
  );
}
