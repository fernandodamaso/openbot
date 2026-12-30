import { IconButton, X } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { type Accessor, createUniqueId, onSettled, Show } from "solid-js";
import { observeOnScreen } from "../../on-screen";
import { createPointerInSidebar } from "./pointer-in-sidebar";

type SidebarPromoActionsLayout = "single" | "pair" | "split";

interface SidebarPromoCardFrameProps {
  class?: string | undefined;
  title: string;
  body?: string | undefined;
  dismissLabel: string;
  onDismiss: () => void;
  onSeen?: (() => void) | undefined;
  actionsLayout?: SidebarPromoActionsLayout | undefined;
  stage: (pointerInSidebar: Accessor<boolean>) => JSX.Element;
  actions: JSX.Element;
}

export function SidebarPromoCardFrame(props: SidebarPromoCardFrameProps) {
  let section: HTMLElement | undefined;
  const titleId = createUniqueId();
  const pointerInSidebar = createPointerInSidebar(() => section);
  const pointerAttribute = () => (pointerInSidebar() ? "" : undefined);
  const actionsLayout = () => props.actionsLayout ?? "single";

  onSettled(() =>
    section && props.onSeen
      ? observeOnScreen(section, (onScreen) => {
          if (onScreen) props.onSeen?.();
        })
      : undefined,
  );

  return (
    <section
      ref={section}
      class={["sidebar-mobile-app sidebar-mobile-app-crew", props.class]}
      data-pointer-in-sidebar={pointerAttribute()}
      aria-labelledby={titleId}
    >
      <IconButton
        class="sidebar-mobile-app-dismiss"
        size="icon-xs"
        variant="ghost"
        label={props.dismissLabel}
        data-cuelume-tap="close"
        onClick={() => props.onDismiss()}
      >
        <X aria-hidden="true" />
      </IconButton>
      {props.stage(pointerInSidebar)}
      <strong id={titleId} class="sidebar-mobile-app-crew-title">
        {props.title}
      </strong>
      <Show when={props.body}>{(text) => <p class="sidebar-promo-body">{text()}</p>}</Show>
      <div class="sidebar-mobile-app-platforms" data-layout={actionsLayout()}>
        {props.actions}
      </div>
    </section>
  );
}
