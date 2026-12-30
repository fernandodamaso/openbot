import type { JSX } from "@solidjs/web";
import { createMemo, Show, untrack } from "solid-js";

export interface SidebarPromoCard {
  id: string;
  content: () => JSX.Element;
}

export function SidebarPromoDeck(props: { card: SidebarPromoCard | undefined }) {
  const activeId = createMemo(() => props.card?.id);
  const renderCard = () => untrack(() => props.card)?.content();
  return (
    <Show when={activeId()} keyed>
      <div class="sidebar-promo-deck">
        <div class="sidebar-promo-deck-card">{renderCard()}</div>
      </div>
    </Show>
  );
}
