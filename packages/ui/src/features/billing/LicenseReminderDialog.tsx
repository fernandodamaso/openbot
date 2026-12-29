import { DEFAULT_TEAM_MEMBER_LIMIT } from "@openbot/contracts/input-limits";
import {
  LICENSE_INCLUDED_USERS,
  LICENSE_MAX_USERS,
  type LicenseState,
  licenseMonthlyCredits,
  licenseOrderFor,
  licenseOrderMonthly,
} from "@openbot/contracts/license";
import { ArrowRight, Button, Dialog, Heart, UsersRound } from "@openbot/ui";
import { createUniqueId, Show } from "solid-js";
import { useText } from "../../text";
import { CreditIcon } from "../credits/CreditIcon";
import { licenseCurrency } from "./license-currency";
import { formatMinorMoney } from "./money";
import "./license-reminder.css";

function LicenseHands() {
  const pixels = createUniqueId();
  return (
    <div class="license-reminder-art" aria-hidden="true">
      <div class="license-arm">
        <span class="license-hand" />
      </div>
      <div class="license-arm license-arm-right">
        <span class="license-hand" />
      </div>
      <svg aria-hidden="true" class="license-heart" viewBox="0 0 44 40">
        <defs>
          <pattern id={pixels} width="4" height="4" patternUnits="userSpaceOnUse">
            <rect width="3.4" height="3.4" x="0.3" y="0.3" rx="0.7" fill="currentColor" />
          </pattern>
        </defs>
        <path
          fill={`url(#${pixels})`}
          d="M4 0H16V4H20V8H24V4H28V0H40V4H44V20H40V24H36V28H32V32H28V36H24V40H20V36H16V32H12V28H8V24H4V20H0V4H4Z"
        />
      </svg>
      <span class="license-spark" />
      <span class="license-spark" />
      <span class="license-spark" />
    </div>
  );
}

type DismissMethod = "not_now" | "escape" | "outside" | "other";

export function LicenseReminderDialog(props: {
  state: LicenseState;
  onDismiss: (method: DismissMethod) => void;
  onBuy: () => void;
}) {
  let dismissMethod: DismissMethod = "other";
  const { t, format } = useText();
  let dialog: HTMLElement | undefined;
  const startingPrice = () => {
    const { tier, users } = licenseOrderFor(Math.max(1, props.state.used));
    if (users > LICENSE_MAX_USERS) return null;
    const currency = licenseCurrency(props.state);
    const interval = props.state.defaultInterval ?? "year";
    const monthly = licenseOrderMonthly({ tier, interval, bundle: props.state.bundle ?? false }, users, currency);
    const price = formatMinorMoney(format, monthly, currency);
    return interval === "year"
      ? t("billing.license.reminder.priceYearly", { price })
      : t("billing.license.reminder.price", { price });
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && props.onDismiss(dismissMethod)}>
      <Dialog.Portal>
        <Dialog.Overlay class="license-reminder-overlay">
          <Dialog.Content
            as="section"
            class="license-reminder"
            ref={(element) => (dialog = element)}
            onEscapeKeyDown={() => {
              dismissMethod = "escape";
            }}
            onPointerDownOutside={() => {
              dismissMethod = "outside";
            }}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              dialog?.focus({ preventScroll: true });
            }}
          >
            <LicenseHands />
            <Dialog.Title as="h2">{t("billing.license.reminder.title")}</Dialog.Title>
            <Dialog.Description as="p">{t("billing.license.reminder.description")}</Dialog.Description>
            <Show when={startingPrice()}>{(price) => <p class="license-reminder-price">{price()}</p>}</Show>
            <ul>
              <li>
                <UsersRound aria-hidden="true" />
                <div>
                  <strong>
                    {t("billing.license.reminder.serverTitle", { limit: format.number(DEFAULT_TEAM_MEMBER_LIMIT) })}
                  </strong>
                  {t("billing.license.reminder.server")}
                </div>
              </li>
              <li>
                <CreditIcon />
                <div>
                  <strong>{t("billing.license.reminder.creditsTitle")}</strong>
                  {t("billing.license.reminder.credits", {
                    starter: format.number(licenseMonthlyCredits("starter", 1)),
                    team: format.number(licenseMonthlyCredits("team", LICENSE_INCLUDED_USERS)),
                    people: format.number(LICENSE_INCLUDED_USERS),
                  })}
                </div>
              </li>
              <li>
                <Heart aria-hidden="true" />
                <div>
                  <strong>{t("billing.license.reminder.supportTitle")}</strong>
                  {t("billing.license.reminder.support")}
                </div>
              </li>
            </ul>
            <footer>
              <Button variant="ghost" onClick={() => props.onDismiss("not_now")}>
                {t("server.upsell.notNow")}
              </Button>
              <Button aria-haspopup="dialog" onClick={props.onBuy}>
                {t("billing.license.buy")}
                <ArrowRight aria-hidden="true" />
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
