import type { SavedAccount } from "@openbot/contracts/ipc";
import { Badge, Button, Check, ChevronRight, DropdownMenu, LicensedStar, Plus, UserAvatar } from "@openbot/ui";
import { For, Show } from "solid-js";
import { useText } from "../../text";

export interface AccountsMenu {
  active: Omit<SavedAccount, "expired">;
  licensed?: boolean | undefined;
  onOpen?: (() => void) | undefined;
  onOpenLicensed: () => void;
  saved: readonly SavedAccount[];
  onSwitch: (accountId: string) => void;
  onAdd: () => void;
}

function AccountAvatar(props: { account: Omit<SavedAccount, "expired"> }) {
  return <UserAvatar user={props.account} class="account-avatar" decorative />;
}

function AccountRow(props: {
  account: Omit<SavedAccount, "expired">;
  expired?: boolean;
  licensed?: boolean | undefined;
}) {
  const { t } = useText();
  return (
    <>
      <AccountAvatar account={props.account} />
      <span class="account-row-email" dir="auto">
        {props.account.email}
      </span>
      <Show when={props.licensed}>
        <span class="account-licensed-space" />
      </Show>
      <Show when={props.expired}>
        <Badge class="account-row-status" variant="warning-light">
          {t("account.switch.signInAgain")}
        </Badge>
      </Show>
    </>
  );
}

function AccountLicensedItem(props: { accounts: AccountsMenu }) {
  const { t } = useText();
  return (
    <Show when={props.accounts.licensed}>
      <DropdownMenu.Item
        class="account-licensed"
        aria-label={t("billing.licensed.badge")}
        onSelectAfterClose={() => props.accounts.onOpenLicensed()}
      >
        <LicensedStar />
      </DropdownMenu.Item>
    </Show>
  );
}

export function AccountSelector(props: { accounts: AccountsMenu }) {
  const { t } = useText();
  return (
    <div class="account-licensed-row" role="none">
      <DropdownMenu.Sub>
        <DropdownMenu.SubTrigger
          class="account-selector"
          aria-label={[t("account.switch.label"), props.accounts.active.email].join(", ")}
        >
          <AccountRow account={props.accounts.active} licensed={props.accounts.licensed} />
          <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
        </DropdownMenu.SubTrigger>
        <DropdownMenu.Portal>
          <DropdownMenu.SubContent
            class="ui-action-menu agent-context-menu account-list"
            aria-label={t("account.switch.label")}
          >
            <div class="account-licensed-row" role="none">
              <DropdownMenu.Item aria-current="true">
                <AccountRow account={props.accounts.active} licensed={props.accounts.licensed} />
                <Check class="size-4" aria-hidden="true" />
              </DropdownMenu.Item>
              <AccountLicensedItem accounts={props.accounts} />
            </div>
            <For each={props.accounts.saved} keyed={(account) => account.id}>
              {(account) => (
                <DropdownMenu.Item onSelectAfterClose={() => props.accounts.onSwitch(account().id)}>
                  <AccountRow account={account()} expired={account().expired} />
                </DropdownMenu.Item>
              )}
            </For>
            <DropdownMenu.Item class="server-menu-add" onSelectAfterClose={() => props.accounts.onAdd()}>
              <span class="server-menu-add-circle" aria-hidden="true">
                <Plus />
              </span>
              <span>{t("account.switch.add")}</span>
            </DropdownMenu.Item>
          </DropdownMenu.SubContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Sub>
      <AccountLicensedItem accounts={props.accounts} />
    </div>
  );
}

export function SavedAccountButtons(props: {
  accounts: readonly SavedAccount[];
  disabled: boolean;
  onUse: (accountId: string) => void;
}) {
  const { t } = useText();
  return (
    <fieldset class="account-login-saved">
      <legend class="account-login-saved-title">{t("account.login.continueAs")}</legend>
      <For each={props.accounts} keyed={(account) => account.id}>
        {(account) => (
          <Button
            type="button"
            variant="outline"
            class="account-login-saved-account"
            disabled={props.disabled}
            data-cuelume-tap="navigate"
            onClick={() => props.onUse(account().id)}
          >
            <AccountRow account={account()} expired={account().expired} />
          </Button>
        )}
      </For>
    </fieldset>
  );
}
