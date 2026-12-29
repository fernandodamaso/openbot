import { LIVE_GUEST_LEFT } from "@openbot/contracts/chat-visual";
import type { StudioAnswerFields, StudioAppPatch } from "@openbot/contracts/studio-apps";
import { onCleanup, Show } from "solid-js";
import { useText } from "../../text";
import { ChatVisual, type ChatVisualPick } from "../conversation/ChatVisual";

interface StagePage {
  src?: string;
  html?: string;
  saved?: Record<string, string> | undefined;
}

type SendText = (text: string) => void;

function createLiveLink() {
  let toHost: SendText | undefined;
  let toGuest: SendText | undefined;
  let hostReady = false;
  const early: string[] = [];
  const send = (text: string) => {
    if (hostReady) toHost?.(text);
    else early.push(text);
  };
  return {
    host: {
      connect: (next: SendText) => {
        toHost = next;
      },
      onText: (text: string) => {
        if (hostReady) return toGuest?.(text);
        hostReady = true;
        for (const waiting of early.splice(0)) toHost?.(waiting);
      },
    },
    guest: {
      connect: (next: SendText) => {
        toGuest = next;
      },
      onText: send,
    },
    guestLeft: () => {
      toGuest = undefined;
      send(LIVE_GUEST_LEFT);
    },
  };
}

export function GameStage(props: {
  name: string;
  page: StagePage;
  pair: boolean;
  picking?: boolean | undefined;
  fullscreenRef: (enter: () => void) => void;
  onSave?: ((patch: StudioAppPatch) => void) | undefined;
  onPageError?: ((text: string) => void) | undefined;
  onPick?: ((pick: ChatVisualPick) => void) | undefined;
  onAnswer?: ((form: string, fields: StudioAnswerFields) => void) | undefined;
  onPeople: () => void;
  onOpenLink: (url: string) => void;
  isAppShortcut: (event: KeyboardEvent) => boolean;
}) {
  const { t } = useText();
  const link = createLiveLink();
  const Guest = () => {
    onCleanup(link.guestLeft);
    return (
      <ChatVisual
        title={t("app.gameStudio.secondPerson")}
        fill
        standalone
        remoteContent
        html={props.page.html}
        src={props.page.src}
        seed={{ saved: {}, live: { role: "guest" } }}
        live={link.guest}
        onPageError={props.onPageError}
        onOpenLink={props.onOpenLink}
        isAppShortcut={props.isAppShortcut}
      />
    );
  };
  return (
    <div class="game-player-people" data-pair={props.pair ? "" : undefined}>
      <ChatVisual
        title={props.name}
        fill
        standalone
        fullscreenRef={props.fullscreenRef}
        focusOnLoad={() => document.activeElement === document.body}
        remoteContent
        html={props.page.html}
        src={props.page.src}
        seed={{ saved: props.page.saved ?? {}, live: { role: "host" } }}
        live={{ ...link.host, onAnswer: props.onAnswer, onPeople: props.onPeople }}
        onSave={props.onSave}
        onPageError={props.onPageError}
        picking={props.picking}
        onPick={props.onPick}
        onOpenLink={props.onOpenLink}
        isAppShortcut={props.isAppShortcut}
      />
      <Show when={props.pair}>
        <Guest />
      </Show>
    </div>
  );
}
