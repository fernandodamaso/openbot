import type { useConversationViewScope } from "./conversation-scope";

export function chatPromptFits(view: ReturnType<typeof useConversationViewScope>): boolean {
  return (
    !view.composerHasContent() &&
    !view.currentDraft().replyToMessageId &&
    !view.editingDeliveryId() &&
    !view.submitting() &&
    !view.pendingSendWaits() &&
    !view.attachmentBusy() &&
    view.voicePhase() === "idle" &&
    !view.voiceConversationOpen()
  );
}
