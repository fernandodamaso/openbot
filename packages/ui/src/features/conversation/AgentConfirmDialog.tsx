import { ConfirmDialog, type ConfirmDialogProps, ErrorReference } from "@openbot/ui";
import { AgentAvatar } from "@openbot/ui/features/agents/AgentAvatar";
import { errorReference, type UserErrorDetails } from "@openbot/user-errors";
import { createSignal } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";

export type ConfirmedAgent = Pick<AgentProfile, "name" | "avatarSeed" | "avatarHue" | "avatarUrl">;

export function AgentConfirmDialog(
  props: Pick<
    ConfirmDialogProps,
    "open" | "tone" | "title" | "description" | "confirmLabel" | "pendingLabel" | "restoreFocusTarget"
  > & {
    agent: ConfirmedAgent;
    failedMessage: string;
    action: () => Promise<void>;
    onClose: () => void;
  },
) {
  const { errorMessage } = useText();
  const [failure, setFailure] = createSignal<UserErrorDetails | null>(null);
  async function confirm(): Promise<void> {
    setFailure(null);
    try {
      await props.action();
      props.onClose();
    } catch (error) {
      setFailure({ message: errorMessage(error, props.failedMessage), reference: errorReference(error) });
    }
  }
  return (
    <ConfirmDialog
      open={props.open}
      tone={props.tone ?? "destructive"}
      initialFocus="cancel"
      media={<AgentAvatar agent={props.agent} style={{ width: "44px", height: "44px" }} />}
      title={props.title}
      description={props.description}
      confirmLabel={props.confirmLabel}
      pendingLabel={props.pendingLabel}
      error={
        failure() ? (
          <>
            {failure()?.message}
            <ErrorReference reference={failure()?.reference} />
          </>
        ) : undefined
      }
      restoreFocusTarget={props.restoreFocusTarget}
      onCancel={() => {
        setFailure(null);
        props.onClose();
      }}
      onConfirm={confirm}
    />
  );
}
