import { LICENSE_SEAT_MONTHLY_CREDITS, LICENSE_SITES_PER_USER } from "@openbot/contracts/license";
import { Button, Globe2, LicensedStar, Popover } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { createSignal, Show } from "solid-js";
import { useText } from "../../text";
import { CreditIcon } from "../credits/CreditIcon";

export function LicensedMark(props: {
  own?: boolean;
  source?: string | undefined;
  onOpenBilling?: (() => void) | undefined;
}): JSX.Element {
  const { t, format } = useText();
  const [open, setOpen] = createSignal(false);
  return (
    <Popover.Root open={open()} onOpenChange={setOpen} placement="bottom" gutter={8}>
      <Popover.Trigger class="licensed-mark" aria-label={t("billing.licensed.badge")}>
        <LicensedStar />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content class="ui-popover-menu-surface licensed-card" tabindex={-1}>
          <span class="licensed-card-emblem" aria-hidden="true">
            <LicensedStar class="licensed-card-star" />
          </span>
          <Popover.Title class="licensed-card-title">
            {t(props.own ? "billing.license.covered.title" : "billing.licensed.badge")}
          </Popover.Title>
          <Show when={props.source}>{(source) => <p class="licensed-card-source">{source()}</p>}</Show>
          <ul class="licensed-card-benefits">
            <li>
              <CreditIcon />
              {t("billing.license.credits.month", {
                count: LICENSE_SEAT_MONTHLY_CREDITS,
                amount: format.number(LICENSE_SEAT_MONTHLY_CREDITS),
              })}
            </li>
            <li>
              <Globe2 aria-hidden="true" />
              {t("settings.hostedServers.plan.sites", { count: LICENSE_SITES_PER_USER })}
            </li>
          </ul>
          <Show when={props.onOpenBilling}>
            {(openBilling) => (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  openBilling()();
                }}
              >
                {t("settings.profile.deletion.openBilling")}
              </Button>
            )}
          </Show>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
