import { type BillingCurrency, type BillingInterval, isOpenBillingStatus } from "@openbot/contracts/billing";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  LICENSE_INCLUDED_USERS,
  LICENSE_MAX_USERS,
  LICENSE_TRIAL_DATE_FORMAT,
  LICENSE_YEAR_DISCOUNT_PERCENT,
  type License,
  type LicenseCheckoutRequest,
  type LicenseCoverage,
  type LicensePlan,
  type LicenseState,
  type LicenseTier,
  type LicenseUser,
  licenseIncludedUsers,
  licenseListMonthly,
  licenseOrderFor,
  licenseOrderMonthly,
  licensePeriodAmount,
  licensePlanOf,
  licensePlanPrice,
  normalizeOrganizationName,
  ORGANIZATION_NAME_MAX_LENGTH,
  type PricingOrder,
} from "@openbot/contracts/license";
import { normalizeEmailAddress } from "@openbot/contracts/validation";
import type { AppTextKey } from "@openbot/i18n";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Badge,
  BriefcaseBusiness,
  Button,
  buttonVariants,
  Check,
  ConfirmDialog,
  CreditCard,
  Dialog,
  DropdownMenu,
  Ellipsis,
  Field,
  IconButton,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  LicensedStar,
  OctagonX,
  Pencil,
  RotateCcw,
  SettingsSection,
  ShieldCheck,
  SliderField,
  SlidersHorizontal,
  Spinner,
  Text,
  TriangleAlert,
  UserAvatar,
  UsersRound,
  X,
  Zap,
} from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Match, onSettled, Show, Switch, untrack } from "solid-js";
import { LoadErrorAlert } from "../../components/LoadErrorAlert";
import { useText } from "../../text";
import { toast } from "../../toast";
import { HostedBillingSwitch } from "../servers/HostedServerPricing";
import { type BillingDetailsCalls, BillingDetailsFields, createBillingDetailsForm } from "./BillingDetailsFields";
import { licenseCreditsText, paymentFailed, STATUS_BADGE } from "./billing-labels";
import { CancelFeedbackDialog } from "./CancelFeedbackDialog";
import { licenseCurrency } from "./license-currency";
import type { LicenseStore } from "./license-store";
import { formatMinorMoney } from "./money";

const EMAIL_PLACEHOLDER = "person@company.com";

export interface LicenseSectionProps {
  store: LicenseStore;
  onManagePayment?: (() => void) | undefined;
  onContactUs?: (() => void) | undefined;
  startBuying?: boolean | undefined;
  startOrder?: PricingOrder | undefined;
  billingDetails?: BillingDetailsCalls | undefined;
}

export function licenseMinimumUsers(state: LicenseState): number {
  return Math.min(LICENSE_MAX_USERS, Math.max(LICENSE_INCLUDED_USERS, state.used));
}

function isOneUser(license: License): boolean {
  return licensePlanOf(license).tier !== "team";
}

const TIER_TITLE = {
  starter: "billing.license.tier.starter.title",
  team: "billing.license.tier.team.title",
} as const satisfies Record<LicenseTier, AppTextKey>;

export function LicenseSection(props: LicenseSectionProps): JSX.Element {
  const { t } = useText();
  const [changing, setChanging] = createSignal(false);
  const [planning, setPlanning] = createSignal(false);
  const [renaming, setRenaming] = createSignal(false);
  const [listing, setListing] = createSignal<PeopleTarget | null>(null);
  const [removing, setRemoving] = createSignal<LicenseUser | null>(null);
  const [peopleNotice, setPeopleNotice] = createSignal<string | null>(null);
  const [cancelling, setCancelling] = createSignal(false);
  const state = () => props.store.state.license;
  const open = () => {
    const license = state()?.license;
    return license && isOpenBillingStatus(license.status) ? license : null;
  };
  const people = (): LicensePeople | null => {
    const target = listing();
    const current = state();
    if (!target || !current) return null;
    if (target.ownerEmail === null) {
      const license = open();
      return (
        license && {
          users: current.users,
          licenses: license.users,
          organization: current.organization,
          ownLicense: license,
        }
      );
    }
    const coverage = current.coveredBy.find((item) => item.ownerEmail === target.ownerEmail);
    return coverage?.managed
      ? {
          users: coverage.managed.users,
          licenses: coverage.managed.licenses,
          organization: coverage.organization,
          ownerEmail: coverage.ownerEmail,
        }
      : null;
  };
  const showPeople = (ownerEmail: string | null) => {
    props.store.clearActionError();
    setPeopleNotice(null);
    setRemoving(null);
    setListing({ ownerEmail });
  };
  const openUsersChange = (license: License) => {
    props.store.clearActionError();
    if (isOneUser(license)) setPlanning(true);
    else setChanging(true);
  };
  const dialogShowsError = () => cancelling() || renaming() || changing() || planning() || people() !== null;

  return (
    <Show
      when={state()?.available ? state() : null}
      fallback={
        <Show when={state() ? null : props.store.state.error}>
          {(message) => <LicenseLoadError message={message()} store={props.store} />}
        </Show>
      }
    >
      {(current) => (
        <>
          <SettingsSection
            data-settings-row="billing.license.title"
            title={t("billing.license.title")}
            description={t("billing.license.description")}
          >
            <div class="billing-license">
              <Show when={dialogShowsError() ? null : props.store.state.actionError}>
                {(message) => (
                  <Alert tone="danger" role="alert">
                    <AlertIcon>
                      <TriangleAlert aria-hidden="true" />
                    </AlertIcon>
                    <AlertContent>
                      <AlertDescription>{message()}</AlertDescription>
                    </AlertContent>
                  </Alert>
                )}
              </Show>
              <Show when={open()}>
                {(license) => (
                  <LicenseAlerts
                    license={license()}
                    used={current().users.length}
                    store={props.store}
                    onChangeUsers={() => openUsersChange(license())}
                    onManagePayment={props.onManagePayment}
                  />
                )}
              </Show>
              <Show
                when={open()}
                fallback={
                  <LicenseOffer
                    state={current()}
                    store={props.store}
                    startBuying={props.startBuying ?? false}
                    startOrder={props.startOrder}
                    billingDetails={props.billingDetails}
                    onContactUs={props.onContactUs}
                    onShowPeople={showPeople}
                  />
                }
              >
                {(license) => (
                  <ActiveLicenseRow
                    license={license()}
                    organization={current().organization}
                    used={current().users.length}
                    pending={props.store.state.pending}
                    onShowUsers={() => showPeople(null)}
                    onRename={() => {
                      props.store.clearActionError();
                      setRenaming(true);
                    }}
                    onChangeUsers={() => {
                      props.store.clearActionError();
                      setChanging(true);
                    }}
                    onChangePlan={() => {
                      props.store.clearActionError();
                      setPlanning(true);
                    }}
                    onManagePayment={props.onManagePayment}
                    onCancel={() => {
                      props.store.clearActionError();
                      setCancelling(true);
                    }}
                    onRenew={() => void props.store.setRenewal(false)}
                  />
                )}
              </Show>
              <Show when={open() && current().coveredBy.length > 0}>
                <ItemGroup class="billing-license-row">
                  <LicenseCoverageItems coveredBy={current().coveredBy} onShowPeople={showPeople} />
                </ItemGroup>
              </Show>
            </div>
          </SettingsSection>
          <hr class="billing-license-divider" />
          <Show when={changing() ? open() : null}>
            {(license) => (
              <ChangeUsersDialog
                license={license()}
                minimum={licenseMinimumUsers(current())}
                used={current().used}
                store={props.store}
                onContactUs={props.onContactUs}
                onClose={() => setChanging(false)}
              />
            )}
          </Show>
          <Show when={planning() ? open() : null}>
            {(license) => (
              <ChangePlanDialog
                license={license()}
                minimum={licenseMinimumUsers(current())}
                store={props.store}
                onClose={() => setPlanning(false)}
              />
            )}
          </Show>
          <Show when={renaming() ? current().organization : null}>
            {(name) => (
              <RenameOrganizationDialog name={name()} store={props.store} onClose={() => setRenaming(false)} />
            )}
          </Show>
          <Show when={removing() ? null : people()}>
            {(shown) => (
              <LicensePeopleDialog
                notice={peopleNotice()}
                onNotice={setPeopleNotice}
                people={shown()}
                store={props.store}
                onAddSeats={(license) => {
                  setListing(null);
                  openUsersChange(license);
                }}
                onRemove={(user) => {
                  props.store.clearActionError();
                  setRemoving(user);
                }}
                onClose={() => setListing(null)}
              />
            )}
          </Show>
          <Show when={people() ? removing() : null}>
            {(user) => (
              <RemoveLicenseDialog
                user={user()}
                organization={people()?.organization}
                ownerEmail={people()?.ownerEmail}
                store={props.store}
                onRemoved={(email) => setPeopleNotice(t("billing.license.remove.done", { email }))}
                onClose={() => setRemoving(null)}
              />
            )}
          </Show>
          <Show when={cancelling() ? open() : null}>
            {(license) => (
              <CancelFeedbackDialog
                title={t("billing.license.cancel.title")}
                description={<CancelDescription license={license()} />}
                confirmLabel={t("billing.license.action.cancel")}
                keepLabel={t("billing.license.cancel.keep")}
                pending={props.store.state.pending === "renewal"}
                error={props.store.state.actionError}
                onKeep={() => {
                  setCancelling(false);
                  props.store.clearActionError();
                  props.store.track("cancel_kept");
                }}
                onConfirm={async (feedback) => {
                  if (!(await props.store.setRenewal(true, feedback))) return;
                  setCancelling(false);
                  toast.success(t(feedback ? "billing.cancelReason.thanks" : "billing.cancelReason.cancelled"));
                }}
              />
            )}
          </Show>
        </>
      )}
    </Show>
  );
}

interface PeopleTarget {
  ownerEmail: string | null;
}

interface LicensePeople {
  users: LicenseUser[];
  licenses: number;
  organization?: string | undefined;
  ownerEmail?: string | undefined;
  ownLicense?: License | undefined;
}

function LicenseLoadError(props: { message: string; store: LicenseStore }): JSX.Element {
  const { t } = useText();
  return (
    <>
      <SettingsSection
        data-settings-row="billing.license.title"
        title={t("billing.license.title")}
        description={t("billing.license.description")}
      >
        <div class="billing-license">
          <LoadErrorAlert message={props.message} onRetry={() => void props.store.load()} />
        </div>
      </SettingsSection>
      <hr class="billing-license-divider" />
    </>
  );
}

function CancelDescription(props: { license: License }): JSX.Element {
  const { t, format } = useText();
  return (
    <Show when={props.license.currentPeriodEnd} fallback={t("billing.license.cancel.descriptionNow")}>
      {(end) => t("billing.license.cancel.description", { date: format.date(end(), { dateStyle: "long" }) })}
    </Show>
  );
}

function LicenseAlerts(props: {
  license: License;
  used: number;
  store: LicenseStore;
  onChangeUsers: () => void;
  onManagePayment: (() => void) | undefined;
}): JSX.Element {
  const { t } = useText();
  createEffect(
    () => props.used > props.license.users,
    (overLimit) => {
      if (overLimit) props.store.track("over_limit_shown");
    },
  );
  return (
    <>
      <Show when={paymentFailed(props.license)}>
        <Alert tone="warning">
          <AlertIcon>
            <TriangleAlert aria-hidden="true" />
          </AlertIcon>
          <AlertContent>
            <AlertDescription>{t("billing.license.paymentFailed")}</AlertDescription>
          </AlertContent>
          <Show when={props.onManagePayment}>
            {(manage) => (
              <AlertActions>
                <Button type="button" size="sm" onClick={() => manage()()}>
                  {t("billing.action.updatePayment")}
                </Button>
              </AlertActions>
            )}
          </Show>
        </Alert>
      </Show>
      <Show when={props.used > props.license.users}>
        <Alert tone="warning">
          <AlertIcon>
            <TriangleAlert aria-hidden="true" />
          </AlertIcon>
          <AlertContent>
            <AlertDescription>
              {isOneUser(props.license)
                ? t("billing.license.overLimitOneUser", { used: props.used })
                : t("billing.license.overLimit", { used: props.used, users: props.license.users })}
            </AlertDescription>
          </AlertContent>
          <AlertActions>
            <Button
              type="button"
              size="sm"
              disabled={props.store.state.pending !== null}
              onClick={() => props.onChangeUsers()}
            >
              {isOneUser(props.license)
                ? t("billing.license.action.changeToTeam")
                : t("billing.license.action.changeUsers")}
            </Button>
          </AlertActions>
        </Alert>
      </Show>
    </>
  );
}

function LicenseCreditsLine(props: { users: number }): JSX.Element {
  const { t, format } = useText();
  return (
    <div>
      <dt>{licenseCreditsText({ t, format }, props.users)}</dt>
      <dd>{t("billing.license.credits.included")}</dd>
    </div>
  );
}

function LicenseIcon(props: { offer?: boolean }): JSX.Element {
  return (
    <ItemMedia>
      <span class="billing-license-icon">
        <Show when={props.offer} fallback={<ShieldCheck aria-hidden="true" />}>
          <BriefcaseBusiness aria-hidden="true" />
        </Show>
      </span>
    </ItemMedia>
  );
}

function ActiveLicenseRow(props: {
  license: License;
  organization: string | undefined;
  used: number;
  pending: string | null;
  onShowUsers: () => void;
  onRename: () => void;
  onChangeUsers: () => void;
  onChangePlan: () => void;
  onManagePayment: (() => void) | undefined;
  onCancel: () => void;
  onRenew: () => void;
}): JSX.Element {
  const { t, format } = useText();
  const badge = () => STATUS_BADGE[props.license.status];
  const plan = () => licensePlanOf(props.license);
  const price = () => {
    if (plan().interval === "month") {
      return t("billing.server.price.month", {
        amount: formatMinorMoney(format, props.license.amount, props.license.currency),
      });
    }
    const amount = licensePeriodAmount(plan(), props.license.users, props.license.currency);
    return t("billing.server.price.year", { amount: formatMinorMoney(format, amount, props.license.currency) });
  };
  const periodEnd = () => {
    const end = props.license.currentPeriodEnd;
    if (end === null) return null;
    if (props.license.status === "trialing" && !props.license.cancelAtPeriodEnd)
      return t("billing.license.trial.until", { date: format.date(end, LICENSE_TRIAL_DATE_FORMAT) });
    const date = format.date(end, { dateStyle: "long" });
    return props.license.cancelAtPeriodEnd ? t("billing.server.ends", { date }) : t("billing.server.renews", { date });
  };
  return (
    <ItemGroup class="billing-license-row">
      <Item>
        <LicenseIcon />
        <ItemContent>
          <div class="billing-server-title">
            <ItemTitle>{t(TIER_TITLE[plan().tier])}</ItemTitle>
            <Show when={badge()}>{(item) => <Badge variant={item().variant}>{t(item().text)}</Badge>}</Show>
          </div>
          <Show when={props.organization}>
            {(name) => <ItemDescription>{t("billing.organization.line", { name: name() })}</ItemDescription>}
          </Show>
          <ItemDescription>
            {t("billing.license.work.used", {
              used: format.number(props.used),
              users: format.number(props.license.users),
            })}
          </ItemDescription>
          <Show when={props.license.status === "active"}>
            <ItemDescription>{licenseCreditsText({ t, format }, props.license.users)}</ItemDescription>
          </Show>
          <Show when={periodEnd()}>{(line) => <ItemDescription>{line()}</ItemDescription>}</Show>
        </ItemContent>
        <ItemActions>
          <Text as="span" variant="label" class="billing-server-price">
            {price()}
          </Text>
          <Show when={props.pending}>
            <Spinner size="sm" label={t("billing.license.saving")} />
          </Show>
          <Show when={props.used < props.license.users}>
            <Button type="button" size="sm" disabled={props.pending !== null} onClick={() => props.onShowUsers()}>
              {t("billing.license.action.users")}
            </Button>
          </Show>
          <DropdownMenu.Root placement="bottom-end" gutter={4}>
            <DropdownMenu.Trigger
              class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
              aria-label={t("billing.license.action.menu")}
              disabled={props.pending !== null}
            >
              <Ellipsis aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="billing-license-menu">
                <DropdownMenu.Item onSelect={() => props.onShowUsers()}>
                  <UsersRound aria-hidden="true" />
                  {t("billing.license.action.users")}
                </DropdownMenu.Item>
                <Show when={props.organization}>
                  <DropdownMenu.Item onSelect={() => props.onRename()}>
                    <Pencil aria-hidden="true" />
                    {t("billing.organization.rename")}
                  </DropdownMenu.Item>
                </Show>
                <Show when={plan().tier === "team"}>
                  <DropdownMenu.Item onSelect={() => props.onChangeUsers()}>
                    <SlidersHorizontal aria-hidden="true" />
                    {t("billing.license.action.changeUsers")}
                  </DropdownMenu.Item>
                </Show>
                <Show when={plan().tier !== "team" || plan().interval === "month"}>
                  <DropdownMenu.Item onSelect={() => props.onChangePlan()}>
                    <Zap aria-hidden="true" />
                    {plan().tier === "team"
                      ? t("billing.license.action.changeToYear")
                      : t("billing.license.action.changeToTeam")}
                  </DropdownMenu.Item>
                </Show>
                <Show when={props.onManagePayment}>
                  {(manage) => (
                    <DropdownMenu.Item onSelect={() => manage()()}>
                      <CreditCard aria-hidden="true" />
                      {t("billing.action.updatePayment")}
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show
                  when={!props.license.cancelAtPeriodEnd}
                  fallback={
                    <DropdownMenu.Item onSelect={() => props.onRenew()}>
                      <RotateCcw aria-hidden="true" />
                      {t("billing.license.action.renew")}
                    </DropdownMenu.Item>
                  }
                >
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item class="ui-action-menu-danger" onSelect={() => props.onCancel()}>
                    <OctagonX aria-hidden="true" />
                    {t("billing.license.action.cancel")}
                  </DropdownMenu.Item>
                </Show>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </ItemActions>
      </Item>
    </ItemGroup>
  );
}

function LicenseCoverageItems(props: {
  coveredBy: LicenseCoverage[];
  onShowPeople: (ownerEmail: string) => void;
}): JSX.Element {
  const { t, format } = useText();
  return (
    <For each={props.coveredBy}>
      {(coverage) => (
        <Item>
          <LicenseIcon />
          <ItemContent>
            <div class="billing-server-title">
              <ItemTitle>
                {coverage.organization
                  ? t("billing.organization.licenseFrom", { name: coverage.organization })
                  : t("billing.license.covered.title")}
              </ItemTitle>
              <Badge variant="outline">
                {coverage.organization
                  ? t(coverage.role === "admin" ? "server.role.admin" : "server.role.member")
                  : t("billing.license.current")}
              </Badge>
            </div>
            <ItemDescription>
              {coverage.organization
                ? t(
                    coverage.managed
                      ? "billing.organization.adminDescription"
                      : "billing.organization.memberDescription",
                  )
                : t("billing.license.covered.description", {
                    owners: format.list([coverage.ownerName ?? coverage.ownerEmail]),
                  })}
            </ItemDescription>
          </ItemContent>
          <Show when={coverage.managed}>
            <ItemActions>
              <Button type="button" size="sm" variant="outline" onClick={() => props.onShowPeople(coverage.ownerEmail)}>
                {t("billing.license.action.users")}
              </Button>
            </ItemActions>
          </Show>
        </Item>
      )}
    </For>
  );
}

function LicenseOffer(props: {
  state: LicenseState;
  store: LicenseStore;
  startBuying: boolean;
  startOrder: PricingOrder | undefined;
  billingDetails: BillingDetailsCalls | undefined;
  onContactUs: (() => void) | undefined;
  onShowPeople: (ownerEmail: string) => void;
}): JSX.Element {
  const { t, format } = useText();
  const [buying, setBuying] = createSignal(untrack(() => props.startBuying));
  const endedLicense = () => {
    const license = props.state.license;
    return license?.currentPeriodEnd ? { license, end: license.currentPeriodEnd } : null;
  };
  const covered = () => props.state.coveredBy.length > 0;
  if (untrack(() => props.startBuying)) props.store.track("buy_opened");
  return (
    <ItemGroup class="billing-license-row">
      <LicenseCoverageItems coveredBy={props.state.coveredBy} onShowPeople={props.onShowPeople} />
      <Show when={!covered()}>
        <Item>
          <LicenseIcon />
          <Show
            when={endedLicense()}
            fallback={
              <ItemContent>
                <div class="billing-server-title">
                  <ItemTitle>{t("billing.license.personal.title")}</ItemTitle>
                  <Badge variant="outline">{t("billing.license.current")}</Badge>
                </div>
                <ItemDescription>{t("billing.license.personal.description")}</ItemDescription>
              </ItemContent>
            }
          >
            {(ended) => (
              <ItemContent>
                <div class="billing-server-title">
                  <ItemTitle>{t(TIER_TITLE[licensePlanOf(ended().license).tier])}</ItemTitle>
                  <Badge variant="secondary">{t("billing.license.status.ended")}</Badge>
                </div>
                <ItemDescription>
                  {t("billing.license.ended", { date: format.date(ended().end, { dateStyle: "long" }) })}
                </ItemDescription>
              </ItemContent>
            )}
          </Show>
        </Item>
      </Show>
      <Item>
        <LicenseIcon offer />
        <ItemContent>
          <div class="billing-server-title">
            <ItemTitle>{t("billing.license.offer.title")}</ItemTitle>
            <Show when={props.state.trialEnd}>
              {(end) => (
                <Badge variant="secondary">
                  {t("billing.license.trial.until", { date: format.date(end(), LICENSE_TRIAL_DATE_FORMAT) })}
                </Badge>
              )}
            </Show>
          </div>
          <ItemDescription>
            {t("billing.license.offer.description", { count: format.number(LICENSE_INCLUDED_USERS) })}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          <Button
            type="button"
            size="sm"
            variant={covered() ? "outline" : "default"}
            aria-haspopup="dialog"
            onClick={() => {
              setBuying(true);
              props.store.track("buy_opened");
            }}
          >
            {t("billing.license.buy")}
          </Button>
        </ItemActions>
      </Item>
      <Show when={buying()}>
        <BuyLicenseDialog
          state={props.state}
          store={props.store}
          order={props.startOrder}
          billingDetails={props.billingDetails}
          onContactUs={props.onContactUs}
          onClose={() => setBuying(false)}
        />
      </Show>
    </ItemGroup>
  );
}

export function BuyLicenseDialog(props: {
  state: LicenseState;
  store: LicenseStore;
  order?: PricingOrder | undefined;
  billingDetails: BillingDetailsCalls | undefined;
  onContactUs: (() => void) | undefined;
  onCheckoutClick?: (interval: BillingInterval) => void;
  onClose: (reason: "dismissed" | "checkout") => void;
}): JSX.Element {
  const { t, format } = useText();
  const start = untrack(() => props.order);
  const minimum = untrack(() => Math.min(SLIDER_MAX, licenseOrderFor(Math.max(1, props.state.used)).users));
  const [people, setPeople] = createSignal(Math.max(minimum, start?.license?.users ?? minimum));
  const [chosenInterval, setChosenInterval] = createSignal<BillingInterval | undefined>(start?.interval);
  const interval = (): BillingInterval => chosenInterval() ?? props.state.defaultInterval ?? "year";
  const currency = untrack(() => licenseCurrency(props.state, start?.currency));
  const contact = () => people() > LICENSE_MAX_USERS;
  const order = () => licenseOrderFor(people());
  const plan = (): LicensePlan => ({ tier: order().tier, interval: interval(), bundle: props.state.bundle ?? false });
  const list = () => licenseListMonthly(order().tier, order().users, currency);
  const monthly = () => licenseOrderMonthly(plan(), order().users, currency);
  const dueToday = () => licensePeriodAmount(plan(), order().users, currency);
  const money = (amount: number) => formatMinorMoney(format, amount, currency);
  const trialEnd = () => props.state.trialEnd;
  const details = createBillingDetailsForm(() => props.billingDetails);
  async function confirm(): Promise<void> {
    if (contact()) {
      props.onContactUs?.();
      return;
    }
    if (!(await details.save())) return;
    const request: LicenseCheckoutRequest = {
      users: order().users,
      currency,
      tier: order().tier,
      interval: interval(),
    };
    if (await props.store.openCheckout(request, props.state.defaultInterval)) props.onClose("checkout");
  }
  onSettled(() => {
    const license = start?.license;
    if (!license || start.currency !== currency || license.users < minimum) return;
    if (untrack(() => props.state.coveredBy.length) !== 0) return;
    let active = true;
    void details.loaded.then((country) => {
      if (active && country) void confirm();
    });
    return () => {
      active = false;
    };
  });
  const confirmLabel = () => {
    if (contact()) return t("billing.license.contact.action");
    return trialEnd() ? t("billing.license.trial.confirm") : t("billing.license.buy.confirm");
  };
  return (
    <ConfirmDialog
      open
      tone="default"
      icon={<ShieldCheck />}
      title={t("billing.license.buy")}
      description={t("billing.license.buy.description")}
      confirmLabel={confirmLabel()}
      pendingLabel={t("billing.opening")}
      pending={props.store.state.pending === "checkout" || details.saving()}
      error={details.error() ?? props.store.state.actionError ?? undefined}
      onCancel={() => {
        props.store.clearActionError();
        props.onClose("dismissed");
      }}
      onConfirm={() => {
        if (!contact()) props.onCheckoutClick?.(interval());
        return confirm();
      }}
    >
      <div class="billing-license-change">
        <HostedBillingSwitch
          billing={interval() === "year" ? "yearly" : "monthly"}
          discountPercent={LICENSE_YEAR_DISCOUNT_PERCENT}
          disabled={props.store.state.pending !== null}
          onChange={(billing) => setChosenInterval(billing === "yearly" ? "year" : "month")}
        />
        <SliderField
          label={t("billing.license.users.label")}
          value={people()}
          minValue={minimum}
          maxValue={SLIDER_MAX}
          disabled={props.store.state.pending !== null}
          formatValue={(value) =>
            value > LICENSE_MAX_USERS
              ? t("billing.license.change.more", { count: LICENSE_MAX_USERS })
              : format.number(value)
          }
          onChange={setPeople}
        />
        <div class="billing-license-quote">
          <Show
            when={!contact()}
            fallback={
              <p class="billing-license-total">
                <span class="billing-license-total-amount">{t("billing.license.change.custom")}</span>
              </p>
            }
          >
            <dl class="billing-license-lines">
              <div>
                <dt>
                  <Show when={order().tier === "team"} fallback={t("billing.license.tier.starter.title")}>
                    {t("billing.license.tier.team.title")}
                  </Show>
                </dt>
                <dd>
                  <Show when={list() !== monthly()}>
                    <s>{money(list())}</s>
                  </Show>
                </dd>
              </div>
              <Show when={!trialEnd()}>
                <LicenseCreditsLine users={order().users} />
              </Show>
              <Show when={trialEnd()}>
                {(end) => (
                  <div>
                    <dt>{t("billing.license.trial.until", { date: format.date(end(), LICENSE_TRIAL_DATE_FORMAT) })}</dt>
                    <dd>{money(0)}</dd>
                  </div>
                )}
              </Show>
            </dl>
            <p class="billing-license-total">
              <span class="billing-license-total-amount">{money(monthly())}</span>
              <Text as="span" variant="caption" tone="muted">
                {interval() === "year" ? t("billing.order.unit.monthBilledYearly") : t("billing.order.unit.month")}
              </Text>
            </p>
            <Show when={!trialEnd()}>
              <dl class="billing-license-lines">
                <div>
                  <dt>{t("billing.license.dueToday")}</dt>
                  <dd>{money(dueToday())}</dd>
                </div>
              </dl>
            </Show>
          </Show>
        </div>
        <Show when={props.billingDetails && !contact()}>
          <BillingDetailsFields
            value={details.draft()}
            disabled={props.store.state.pending !== null || details.saving()}
            onChange={details.edit}
          />
        </Show>
      </div>
    </ConfirmDialog>
  );
}

function Quote(props: {
  plan: LicensePlan;
  users: number;
  currency: BillingCurrency;
  withCredits: boolean;
}): JSX.Element {
  const { t, format } = useText();
  const included = () => licenseIncludedUsers(props.plan.tier);
  const extra = () => props.users - included();
  const price = () => licensePlanPrice(props.plan, props.currency);
  const money = (amount: number) => formatMinorMoney(format, amount, props.currency);
  return (
    <div class="billing-license-quote">
      <dl class="billing-license-lines">
        <div>
          <dt>{t("billing.license.line.base", { count: included() })}</dt>
          <dd>{money(price().base)}</dd>
        </div>
        <Show when={extra() > 0}>
          <div>
            <dt>
              {t("billing.license.line.extra", { extra: format.number(extra()), price: money(price().extraUser) })}
            </dt>
            <dd>{money(extra() * price().extraUser)}</dd>
          </div>
        </Show>
        <Show when={props.withCredits}>
          <LicenseCreditsLine users={props.users} />
        </Show>
      </dl>
      <p class="billing-license-total">
        <span class="billing-license-total-amount">
          {money(licensePeriodAmount(props.plan, props.users, props.currency))}
        </span>
        <Text as="span" variant="caption" tone="muted">
          {props.plan.interval === "year"
            ? t("billing.license.total.year", { currency: props.currency.toUpperCase() })
            : t("billing.license.total.month", { currency: props.currency.toUpperCase() })}
        </Text>
      </p>
    </div>
  );
}

const SLIDER_MAX = LICENSE_MAX_USERS + 1;

function ChangeUsersDialog(props: {
  license: License;
  minimum: number;
  used: number;
  store: LicenseStore;
  onContactUs: (() => void) | undefined;
  onClose: () => void;
}): JSX.Element {
  const { t, format } = useText();
  const [users, setUsers] = createSignal(untrack(() => Math.max(props.license.users, props.minimum)));
  const contact = () => users() > LICENSE_MAX_USERS;
  const money = (amount: number) => formatMinorMoney(format, amount, props.license.currency);
  return (
    <ConfirmDialog
      open
      tone="default"
      icon={<UsersRound />}
      title={t("billing.license.change.title")}
      description={t("billing.license.change.description", {
        users: format.number(props.license.users),
        amount: money(props.license.amount),
      })}
      confirmLabel={contact() ? t("billing.license.contact.action") : t("common.save")}
      pendingLabel={t("billing.license.saving")}
      pending={props.store.state.pending === "users"}
      error={props.store.state.actionError ?? undefined}
      onCancel={() => {
        props.store.clearActionError();
        props.onClose();
      }}
      onConfirm={async () => {
        if (contact()) {
          props.onContactUs?.();
          return;
        }
        if (users() === props.license.users || (await props.store.setUsers(users()))) props.onClose();
      }}
    >
      <div class="billing-license-change">
        <SliderField
          label={t("billing.license.users.label")}
          value={users()}
          minValue={props.minimum}
          maxValue={SLIDER_MAX}
          disabled={props.store.state.pending !== null}
          formatValue={(value) =>
            value > LICENSE_MAX_USERS
              ? t("billing.license.change.more", { count: LICENSE_MAX_USERS })
              : format.number(value)
          }
          onChange={setUsers}
        />
        <Show when={props.used > LICENSE_INCLUDED_USERS}>
          <Text variant="caption" tone="muted">
            {t("billing.license.change.minimum", { used: format.number(props.used) })}
          </Text>
        </Show>
        <Show
          when={!contact()}
          fallback={
            <div class="billing-license-quote">
              <p class="billing-license-total">
                <span class="billing-license-total-amount">{t("billing.license.change.custom")}</span>
              </p>
              <Text variant="caption" tone="muted">
                {t("billing.license.change.customDescription", { count: LICENSE_MAX_USERS })}
              </Text>
            </div>
          }
        >
          <Quote
            plan={licensePlanOf(props.license)}
            users={users()}
            currency={props.license.currency}
            withCredits={props.license.status === "active"}
          />
          <Show when={users() !== props.license.users}>
            <Text variant="caption" tone="muted">
              <Switch>
                <Match when={users() < props.license.users}>{t("billing.license.change.decrease")}</Match>
                <Match when={licensePlanOf(props.license).interval === "year"}>
                  {t("billing.license.change.increaseYear")}
                </Match>
                <Match when>{t("billing.license.change.increase")}</Match>
              </Switch>
            </Text>
          </Show>
        </Show>
      </div>
    </ConfirmDialog>
  );
}

function ChangePlanDialog(props: {
  license: License;
  minimum: number;
  store: LicenseStore;
  onClose: () => void;
}): JSX.Element {
  const { t, format } = useText();
  const toTeam = () => isOneUser(props.license);
  const [interval, setInterval] = createSignal<BillingInterval>(
    untrack(() => (toTeam() ? licensePlanOf(props.license).interval : "year")),
  );
  const [users, setUsers] = createSignal(untrack(() => Math.max(props.license.users, props.minimum)));
  const plan = (): LicensePlan => ({ tier: "team", interval: interval(), bundle: licensePlanOf(props.license).bundle });
  return (
    <ConfirmDialog
      open
      tone="default"
      icon={<Zap />}
      title={toTeam() ? t("billing.license.action.changeToTeam") : t("billing.license.action.changeToYear")}
      description={
        toTeam()
          ? t("billing.license.plan.teamDescription", { min: LICENSE_INCLUDED_USERS, max: LICENSE_MAX_USERS })
          : t("billing.license.plan.yearDescription", { percent: LICENSE_YEAR_DISCOUNT_PERCENT })
      }
      confirmLabel={t("billing.license.plan.confirm")}
      pendingLabel={t("billing.license.saving")}
      pending={props.store.state.pending === "plan"}
      error={props.store.state.actionError ?? undefined}
      onCancel={() => {
        props.store.clearActionError();
        props.onClose();
      }}
      onConfirm={async () => {
        if (await props.store.changePlan({ interval: interval(), users: users() })) props.onClose();
      }}
    >
      <div class="billing-license-change">
        <Show when={toTeam() && licensePlanOf(props.license).interval === "month"}>
          <HostedBillingSwitch
            billing={interval() === "year" ? "yearly" : "monthly"}
            discountPercent={LICENSE_YEAR_DISCOUNT_PERCENT}
            disabled={props.store.state.pending !== null}
            onChange={(billing) => setInterval(billing === "yearly" ? "year" : "month")}
          />
        </Show>
        <SliderField
          label={t("billing.license.users.label")}
          value={users()}
          minValue={props.minimum}
          maxValue={LICENSE_MAX_USERS}
          disabled={props.store.state.pending !== null}
          formatValue={(value) => format.number(value)}
          onChange={setUsers}
        />
        <Quote
          plan={plan()}
          users={users()}
          currency={props.license.currency}
          withCredits={props.license.status === "active"}
        />
        <Text variant="caption" tone="muted">
          {t("billing.license.plan.charge")}
        </Text>
      </div>
    </ConfirmDialog>
  );
}

function RenameOrganizationDialog(props: { name: string; store: LicenseStore; onClose: () => void }): JSX.Element {
  const { t } = useText();
  const [name, setName] = createSignal(untrack(() => props.name));
  const next = () => normalizeOrganizationName(name());
  const save = async () => {
    const saved = next();
    if (!saved || saved === props.name || props.store.state.pending !== null) return;
    if (await props.store.renameOrganization({ name: saved })) props.onClose();
  };
  return (
    <ConfirmDialog
      open
      tone="default"
      icon={<BriefcaseBusiness />}
      title={t("billing.organization.rename")}
      description={t("billing.organization.renameDescription")}
      confirmLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      pendingLabel={t("billing.license.saving")}
      pending={props.store.state.pending === "organization"}
      confirmDisabled={next() === null || next() === props.name}
      error={props.store.state.actionError ?? undefined}
      initialFocus="field"
      onCancel={() => {
        props.store.clearActionError();
        props.onClose();
      }}
      onConfirm={save}
    >
      <Field label={t("billing.organization.name")}>
        <Input
          value={name()}
          maxlength={ORGANIZATION_NAME_MAX_LENGTH}
          autocomplete="organization"
          onValueChange={setName}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            void save();
          }}
        />
      </Field>
    </ConfirmDialog>
  );
}

function RemoveLicenseDialog(props: {
  user: LicenseUser;
  organization: string | undefined;
  ownerEmail: string | undefined;
  store: LicenseStore;
  onRemoved: (email: string) => void;
  onClose: () => void;
}): JSX.Element {
  const { t } = useText();
  const description = () => {
    if (props.user.owner) return t("billing.license.remove.descriptionSelf");
    return props.organization
      ? t("billing.organization.removeDescription", { name: props.organization })
      : t("billing.license.remove.description");
  };
  return (
    <ConfirmDialog
      open
      icon={<UsersRound />}
      title={
        props.user.owner
          ? t("billing.license.remove.titleSelf")
          : t("billing.license.remove.title", { email: props.user.email })
      }
      description={description()}
      confirmLabel={t("billing.license.remove.confirm")}
      confirmIcon={false}
      cancelLabel={t("common.cancel")}
      pendingLabel={t("billing.license.saving")}
      pending={props.store.state.pending === "seat"}
      error={props.store.state.actionError ?? undefined}
      initialFocus="cancel"
      onCancel={() => {
        props.store.clearActionError();
        props.onClose();
      }}
      onConfirm={async () => {
        const { email } = props.user;
        if (!(await props.store.changeSeat({ action: "remove", email, ...ownerOf(props) }))) return;
        props.onRemoved(email);
        props.onClose();
      }}
    >
      <Text variant="caption" tone="muted">
        {t("billing.license.remove.next")}
      </Text>
    </ConfirmDialog>
  );
}

function ownerOf(target: { ownerEmail?: string | undefined }): { ownerEmail?: string } {
  return target.ownerEmail === undefined ? {} : { ownerEmail: target.ownerEmail };
}

function LicensePeopleDialog(props: {
  people: LicensePeople;
  store: LicenseStore;
  notice: string | null;
  onNotice: (notice: string | null) => void;
  onAddSeats: (license: License) => void;
  onRemove: (user: LicenseUser) => void;
  onClose: () => void;
}): JSX.Element {
  const { t, format } = useText();
  const [email, setEmail] = createSignal("");
  const [emailError, setEmailError] = createSignal<string>();
  const pending = () => props.store.state.pending !== null;
  const unassigned = () => Math.max(0, props.people.licenses - props.people.users.length);
  const managed = () => props.people.ownerEmail !== undefined;
  const setsRoles = () => !managed() && props.people.organization !== undefined;
  const canRemove = (user: LicenseUser) => !managed() || !(user.owner || user.role === "admin");
  const roleText = (user: LicenseUser) => {
    if (user.owner) return t(managed() ? "server.role.owner" : "billing.license.users.owner");
    return user.role === "admin" && props.people.organization !== undefined ? t("server.role.admin") : null;
  };
  let emailInput: HTMLInputElement | undefined;
  let content: HTMLElement | undefined;
  const close = () => {
    props.store.clearActionError();
    props.onClose();
  };
  async function assign(): Promise<void> {
    if (pending() || unassigned() === 0) return;
    const assigned = normalizeEmailAddress(email());
    if (!assigned) {
      props.store.clearActionError();
      setEmailError(t("account.login.emailInvalid"));
      return;
    }
    props.onNotice(null);
    if (!(await props.store.changeSeat({ action: "assign", email: assigned, ...ownerOf(props.people) }))) return;
    setEmail("");
    props.onNotice(t("billing.license.users.assigned", { email: assigned }));
  }
  return (
    <Dialog.Root open onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Dialog.Overlay class="ui-confirm-dialog-overlay">
          <Dialog.Content
            as="section"
            ref={(element: HTMLElement) => {
              content = element;
            }}
            tabindex={-1}
            class="billing-license-people"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (emailInput?.readOnly ? content : emailInput)?.focus({ preventScroll: true });
            }}
          >
            <header class="billing-license-people-header">
              <div class="billing-license-people-heading">
                <Dialog.Title as="h2" class="billing-license-people-title">
                  {props.people.organization ?? t("billing.license.users.title")}
                </Dialog.Title>
                <Dialog.Description class="billing-license-people-count">
                  {t("billing.license.work.used", {
                    used: format.number(props.people.users.length),
                    users: format.number(props.people.licenses),
                  })}
                </Dialog.Description>
              </div>
              <IconButton label={t("common.close")} variant="ghost" onClick={close}>
                <X />
              </IconButton>
            </header>
            <form
              class="billing-license-people-form"
              novalidate
              onSubmit={(event) => {
                event.preventDefault();
                void assign();
              }}
            >
              <Field label={<span class="sr-only">{t("billing.license.users.email")}</span>} error={emailError()}>
                <div class="billing-license-assign">
                  <Input
                    ref={(element) => {
                      emailInput = element;
                    }}
                    type="email"
                    maxlength={INPUT_LIMITS.email}
                    autocomplete="off"
                    placeholder={EMAIL_PLACEHOLDER}
                    value={email()}
                    readonly={unassigned() === 0}
                    onValueChange={(value) => {
                      setEmail(value);
                      setEmailError(undefined);
                      props.store.clearActionError();
                      if (value) props.onNotice(null);
                    }}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    loading={pending()}
                    disabled={pending() || unassigned() === 0 || email().trim() === ""}
                  >
                    {t("billing.license.users.assign")}
                  </Button>
                </div>
              </Field>
              <Show when={!emailError()}>
                <p class="billing-license-people-hint" role="status" data-done={props.notice ? "" : undefined}>
                  <Show when={props.notice}>
                    <Check aria-hidden="true" />
                  </Show>
                  {props.notice ?? t("billing.license.users.description")}
                </p>
              </Show>
            </form>
            <Show when={props.store.state.actionError}>
              {(message) => (
                <Alert tone="danger" role="alert">
                  <AlertIcon>
                    <TriangleAlert aria-hidden="true" />
                  </AlertIcon>
                  <AlertContent>
                    <AlertDescription>{message()}</AlertDescription>
                  </AlertContent>
                </Alert>
              )}
            </Show>
            <Show when={props.people.users.length > 0}>
              <ul class="billing-license-people-list">
                <For each={props.people.users}>
                  {(user) => (
                    <li class="billing-license-person">
                      <span class="billing-license-person-media" aria-hidden="true">
                        <UserAvatar
                          user={{ name: user.name, email: user.email, avatarUrl: null }}
                          class="billing-license-person-avatar"
                        />
                        <LicensedStar class="billing-license-person-star" />
                      </span>
                      <span class="billing-license-person-text">
                        <span class="billing-license-person-name">
                          <bdi>{user.name ?? user.email}</bdi>
                          <Show when={roleText(user)}>{(role) => <Badge variant="secondary">{role()}</Badge>}</Show>
                        </span>
                        <Show when={user.name}>
                          <span class="billing-license-person-email">{user.email}</span>
                        </Show>
                      </span>
                      <Show
                        when={setsRoles() && !user.owner}
                        fallback={
                          <Show when={canRemove(user)}>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              class="billing-license-person-remove"
                              aria-label={t("billing.license.users.remove", { email: user.email })}
                              disabled={pending()}
                              onClick={() => props.onRemove(user)}
                            >
                              {t("common.remove")}
                            </Button>
                          </Show>
                        }
                      >
                        <LicensePersonMenu
                          user={user}
                          disabled={pending()}
                          onChangeRole={(action) => {
                            props.onNotice(null);
                            void props.store.changeSeat({ action, email: user.email });
                          }}
                          onRemove={() => props.onRemove(user)}
                        />
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <footer class="billing-license-people-footer">
              <Show when={unassigned() > 0}>
                <span class="billing-license-person-media" data-unassigned="" aria-hidden="true">
                  <LicensedStar />
                </span>
              </Show>
              <span class="billing-license-people-unassigned">
                {unassigned() > 0
                  ? t("billing.license.users.unassigned", { count: unassigned() })
                  : t("billing.license.users.full")}
              </span>
              <Show when={props.people.ownLicense}>
                {(license) => (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending()}
                    onClick={() => props.onAddSeats(license())}
                  >
                    {isOneUser(license())
                      ? t("billing.license.action.changeToTeam")
                      : t("billing.license.action.changeUsers")}
                  </Button>
                )}
              </Show>
            </footer>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function LicensePersonMenu(props: {
  user: LicenseUser;
  disabled: boolean;
  onChangeRole: (action: "make_admin" | "make_member") => void;
  onRemove: () => void;
}): JSX.Element {
  const { t } = useText();
  const admin = () => props.user.role === "admin";
  return (
    <DropdownMenu.Root placement="bottom-end" gutter={4}>
      <DropdownMenu.Trigger
        class={buttonVariants({ variant: "ghost", size: "icon-sm" })}
        aria-label={t("billing.organization.personActions", { email: props.user.email })}
        disabled={props.disabled}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content class="billing-license-menu billing-license-person-menu">
          <DropdownMenu.Item onSelect={() => props.onChangeRole(admin() ? "make_member" : "make_admin")}>
            <ShieldCheck aria-hidden="true" />
            {t(admin() ? "server.members.makeMember" : "server.members.makeAdmin")}
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item class="ui-action-menu-danger" onSelect={() => props.onRemove()}>
            <X aria-hidden="true" />
            {t("billing.license.remove.confirm")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
