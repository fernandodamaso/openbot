import { onCleanup, onSettled } from "solid-js";
import { ConversationView } from "./ConversationView";
import { useConversationController } from "./conversation-controller-context";
import type { ConversationProps } from "./conversation-types";

export { createConversationController } from "./conversation-controller";

export function Conversation(props: ConversationProps) {
  const controller = useConversationController();
  const { resources } = controller;

  onSettled(controller.trackShownConversation);
  onCleanup(() => {
    controller.stopComposerTyping();
    controller.setComposerFocusRequest(0);
    const phase = controller.voicePhase();
    if (phase === "preparing" || phase === "requesting") {
      controller.setVoicePhase("idle");
      controller.setVoiceModelProgress(null);
    }
    if (resources.voiceRecordingTimer) clearTimeout(resources.voiceRecordingTimer);
    if (resources.voiceElapsedTimer) clearInterval(resources.voiceElapsedTimer);
    for (const track of resources.voiceStream?.getTracks() ?? []) track.stop();
    resources.voiceMeterStop?.();
  });

  return <ConversationView {...props} />;
}
