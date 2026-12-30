import { For } from "solid-js";
import { Button } from "../../button";
import { DropdownMenu } from "../../complex";
import { Play } from "../../icons";
import { PlushMascot } from "../../plush-loader";
import { useText } from "../../text";
import { SidebarPromoCardFrame } from "../sidebar/SidebarPromoCardFrame";

const BARS = [0, 1, 2, 3];
const SPARKS = [0, 1, 2];

export interface WrappedEntryProps {
  year: number;
  onOpen: () => void;
}

export function WrappedPromoCard(props: WrappedEntryProps & { onDismiss: () => void; onSeen?: () => void }) {
  const { t } = useText();
  return (
    <SidebarPromoCardFrame
      class="wrapped-promo"
      title={t("wrapped.title")}
      dismissLabel={t("wrapped.entry.dismiss")}
      actionsLayout="single"
      onDismiss={props.onDismiss}
      onSeen={props.onSeen}
      stage={() => (
        <div class="wrapped-promo-stage" aria-hidden="true">
          <span class="wrapped-promo-card" data-index="0">
            <For each={BARS}>{(bar) => <i style={{ "--bar": String(bar) }} />}</For>
          </span>
          <span class="wrapped-promo-card" data-index="1" />
          <span class="wrapped-promo-card wrapped-promo-front">
            <span class="wrapped-promo-progress" />
            <span class="wrapped-promo-year">{props.year}</span>
          </span>
          <span class="wrapped-promo-plush">
            <PlushMascot face="happy" />
          </span>
          <For each={SPARKS}>{(spark) => <i class="wrapped-promo-spark" style={{ "--spark": String(spark) }} />}</For>
        </div>
      )}
      actions={
        <Button type="button" size="sm" onClick={() => props.onOpen()}>
          <Play class="sidebar-mobile-app-platform-logo" aria-hidden="true" />
          <span class="sidebar-mobile-app-button-label">{t("wrapped.entry.play")}</span>
        </Button>
      }
    />
  );
}

export function WrappedMenuCard(props: WrappedEntryProps) {
  const { t } = useText();
  return (
    <div class="server-menu-credits-card wrapped-menu-card">
      <div class="server-menu-credits-buy wrapped-menu-row">
        <span class="wrapped-menu-tile" aria-hidden="true">
          {String(props.year).slice(-2)}
        </span>
        <span class="server-menu-credits-buy-label" aria-hidden="true">
          {t("wrapped.entry.menu")}
        </span>
        <DropdownMenu.Item
          class="server-menu-credits-get wrapped-menu-play"
          aria-label={t("wrapped.entry.menuLabel")}
          onSelect={() => props.onOpen()}
        >
          <Play aria-hidden="true" />
          {t("wrapped.entry.menuPlay")}
        </DropdownMenu.Item>
      </div>
    </div>
  );
}
