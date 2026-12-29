import type { BrowserTakeoverRequest } from "@openbot/contracts/ipc";
import { Button, Globe2 } from "@openbot/ui";
import { UiBlockCard } from "@openbot/ui/features/conversation/ui-blocks/UiBlockCard";
import { useText } from "@openbot/ui/text";
import { Show } from "solid-js";

export function BrowserStepCard(props: { request: BrowserTakeoverRequest; agentName: string; onOpenChat: () => void }) {
  const { t } = useText();
  const needsDesktop = () => props.request.reason === "sign-in-blocked";
  return (
    <UiBlockCard
      status="pending"
      icon={<Globe2 aria-hidden="true" />}
      title={t("extension.browserStep.title", { name: props.agentName })}
      subtitle={t(needsDesktop() ? "extension.browserStep.desktopBody" : "extension.browserStep.body")}
      actions={
        <Show when={!needsDesktop()}>
          <Button type="button" size="sm" onClick={() => props.onOpenChat()}>
            {t("island.action.openChat")}
          </Button>
        </Show>
      }
    />
  );
}
