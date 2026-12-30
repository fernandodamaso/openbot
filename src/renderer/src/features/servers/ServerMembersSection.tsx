import { isOpenBillingStatus } from "@openbot/contracts/billing";
import { DEFAULT_TEAM_MEMBER_LIMIT, INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type { InviteSummary, TeamInviteSummary, TeamPresenceMember, TeamRole } from "@openbot/contracts/ipc";
import {
  LICENSE_INCLUDED_USERS,
  LICENSE_MAX_USERS,
  type License,
  type LicenseState,
  licenseMonthlyAmount,
  licensePlanOf,
} from "@openbot/contracts/license";
import { normalizeEmailAddress } from "@openbot/contracts/validation";
import type { AppTextKey } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Badge,
  Button,
  buttonVariants,
  Card,
  Check,
  ConfirmDialog,
  CopyButton,
  DropdownMenu,
  Ellipsis,
  Field,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsSection,
  SlidingTabs,
  SwitchField,
  Text,
  Trash2,
  UserRound,
} from "@openbot/ui";
import { LicensedMark } from "@openbot/ui/features/account/LicensedMark";
import { formatMinorMoney } from "@openbot/ui/features/billing/money";
import { MemberRoleMenu } from "@openbot/ui/features/servers/ServerRoles";
import { teamMemberName } from "@openbot/ui/features/team/TeamPersonAvatar";
import { useText } from "@openbot/ui/text";
import { prefersReducedMotion } from "@openbot/ui/utils";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createStore, For, onCleanup, Show, untrack } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { ServerInvitesEmpty } from "./ServerInvitesEmpty";
import type { ServerRolesSection } from "./ServerRolesSection";
import { serverRoleCanAdminister } from "./server-capabilities";
import { createServerPlanUpgrade } from "./server-plan-upgrade";
import type { ServerSettingsSectionHost } from "./server-settings-section";

type InviteMode = "link" | "email" | "perma";
type InviteRole = Exclude<TeamRole, "owner">;

const ROLE_OPTIONS: InviteRole[] = ["member", "admin"];
const ROLE_LABELS = {
  owner: "server.role.owner",
  admin: "server.role.admin",
  member: "server.role.member",
} as const satisfies Record<TeamRole, AppTextKey>;
const EMAIL_PLACEHOLDER = "person@company.com";
const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1_000;

interface InvitePanel {
  email: string;
  emailError: string | null;
  link: string;
  mode: InviteMode;
  result: InviteSummary | null;
  showQr: boolean;
  role: InviteRole;
}

interface MembersPanel {
  removeId: string | null;
  roleChange: { memberId: string; role: InviteRole } | null;
  revokeInviteId: string | null;
  search: string;
}

interface MembersPanels {
  invite: InvitePanel;
  members: MembersPanel;
  offerRemoteDesktopSetup: boolean;
}

interface ServerMembersSection {
  Panel: () => JSX.Element;
  ConfirmDialogs: () => JSX.Element;
  resetForServer(): void;
}

interface LicensedStep {
  email: string | null;
  license: License;
  assigned: number;
  assigns: boolean;
  neededPlaces: number;
  error: string | null;
}

const LICENSES_FULL_ERRORS = [
  sourceText("error.remote.organizationLicensesFull"),
  sourceText("error.remote.memberLimitReached"),
];

function isLicensesFull(error: unknown): boolean {
  return error instanceof Error && LICENSES_FULL_ERRORS.some((text) => error.message.includes(text));
}

interface CreatedInvite {
  invite: InviteSummary | null;
  offer: LicensedStep | null;
}

export function createServerMembersSection(
  host: ServerSettingsSectionHost,
  options: { onSetUpDesktop: () => void; saveIdentityDraft: () => Promise<boolean> },
  roles: Pick<ServerRolesSection, "roles" | "setMemberRole">,
  shown: () => boolean,
): ServerMembersSection {
  const { t, format } = useText();
  const { props, local, configured, published, actionsAvailable, busy, run } = host;
  const [panels, setPanels] = createStore<MembersPanels>({
    invite: {
      email: "",
      emailError: null,
      link: "",
      mode: "email",
      result: null,
      showQr: false,
      role: "member",
    },
    members: { removeId: null, roleChange: null, revokeInviteId: null, search: "" },
    offerRemoteDesktopSetup: false,
  });
  const [now, setNow] = createSignal(Date.now());
  const [licensedStep, setLicensedStep] = createSignal<LicensedStep | null>(null);
  let inviteLinkInput: HTMLInputElement | undefined;
  let inviteEmailInput: HTMLInputElement | undefined;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let inviteLinkSwapTimer: ReturnType<typeof setTimeout> | undefined;

  const thisComputer = () => props.server.thisComputer === true;
  const permanentSupported = () => local() || props.server.apiUrl === null || thisComputer();
  const publishLabel = () =>
    local() || thisComputer() ? t("server.settings.publish") : t("server.settings.published");
  const canManage = () => configured() && serverRoleCanAdminister(props.server);
  const activeInvites = createMemo(() =>
    props.invites.filter(
      (item) => (item.permanent || item.usedAt === null) && (item.permanent || Date.parse(item.expiresAt) > now()),
    ),
  );
  const sampleInvites = createMemo((): TeamInviteSummary[] => {
    const expiresAt = new Date(now() + INVITE_LIFETIME_MS).toISOString();
    const sample = { expiresAt, usedAt: null, email: null, permanent: false, useCount: 0 } as const;
    return [
      { ...sample, id: "sample-email", role: "member", email: EMAIL_PLACEHOLDER },
      { ...sample, id: "sample-link", role: "member" },
      ...(permanentSupported()
        ? [{ ...sample, id: "sample-permanent", role: "member" as const, permanent: true }]
        : []),
      { ...sample, id: "sample-admin", role: "admin" },
    ];
  });
  const inviteUsed = () =>
    Boolean(
      panels.invite.result &&
        !panels.invite.result.permanent &&
        props.invites.some((invite) => invite.id === panels.invite.result?.id && invite.usedAt),
    );
  const inviteExpired = () =>
    Boolean(
      panels.invite.result && !panels.invite.result.permanent && Date.parse(panels.invite.result.expiresAt) <= now(),
    );
  const activeMembers = createMemo(() => props.members.filter((member) => !member.disabled));
  const isOwner = () => local() || props.server.role === "owner";
  const organization = () => props.server.organization ?? null;
  const licensesDecide = () => organization() !== null && props.server.hosted !== true;
  const memberLimit = () =>
    permanentSupported() &&
    (props.server.kind === "remote" || props.server.memberLimit !== undefined || organization() !== null)
      ? (props.server.memberLimit ?? DEFAULT_TEAM_MEMBER_LIMIT)
      : null;
  const countedMembers = createMemo(() =>
    licensesDecide() ? activeMembers().filter((member) => !member.guest) : activeMembers(),
  );
  const unlicensedMembers = createMemo(() =>
    organization() !== null && canManage() ? activeMembers().filter((member) => !member.licensed) : [],
  );
  const membersFull = () => {
    const limit = memberLimit();
    return limit !== null && countedMembers().length >= limit;
  };
  const licenseRaisesLimit = () => props.server.licenseRaisesMemberLimit === true && props.license !== undefined;
  const licenseWouldRaiseLimit = () =>
    isOwner() &&
    props.server.hosted !== true &&
    props.license !== undefined &&
    memberLimit() === DEFAULT_TEAM_MEMBER_LIMIT;
  const inviteBlocked = () =>
    membersFull() && (organization() === null || props.server.hosted === true) && !licenseRaisesLimit();
  const ownerNeedsPlan = createMemo(
    () =>
      shown() &&
      props.server.role === "owner" &&
      props.server.planRaisesMemberLimit === true &&
      canManage() &&
      inviteBlocked(),
  );
  const planUpgrade = createServerPlanUpgrade({
    calls: () => props.planUpgrade,
    server: () => props.server,
    memberLimit,
    shown,
    blocked: ownerNeedsPlan,
  });
  const fullText = () => {
    const count = memberLimit() ?? DEFAULT_TEAM_MEMBER_LIMIT;
    if (props.server.planRaisesMemberLimit !== true)
      return t(licenseWouldRaiseLimit() ? "server.invite.fullLicense" : "server.invite.full", { count });
    return props.server.role === "owner"
      ? t("server.invite.planFull", { count })
      : t("server.invite.planFullAskOwner", { count });
  };
  createEffect(
    () => inviteBlocked() && canManage(),
    (full) => {
      if (full) desktopAnalytics.track("limit_reached", { kind: "members", action: "shown" });
    },
  );
  const trackInvite = (action: "invite_link_copied" | "invite_qr_shown") =>
    desktopAnalytics.track("team_action", {
      action,
      result: "succeeded",
      server_kind: props.server.kind,
      role: panels.invite.role,
    });
  const membersCount = () => {
    if (licensesDecide() && !canManage()) return t("server.members.count", { count: activeMembers().length });
    const count = countedMembers().length;
    const limit = memberLimit();
    return limit === null ? t("server.members.count", { count }) : t("server.members.limitCount", { count, limit });
  };
  const inactiveLegacyMembers = createMemo(() =>
    props.server.kind === "remote" && /^https?:\/\//u.test(props.server.apiUrl ?? "")
      ? props.members.filter((member) => member.disabled && member.role !== "owner")
      : [],
  );
  const filteredMembers = createMemo(() => {
    const query = panels.members.search.trim().toLowerCase();
    if (!query) return activeMembers();
    return activeMembers().filter((member) =>
      [teamMemberName(member), member.email, member.username].some((value) => value?.toLowerCase().includes(query)),
    );
  });
  const removeMember = createMemo(() => props.members.find((member) => member.id === panels.members.removeId) ?? null);
  const roleChange = createMemo(() => {
    const change = panels.members.roleChange;
    const member = change && props.members.find((item) => item.id === change.memberId);
    return member && change ? { member, role: change.role } : null;
  });
  const revokeInvite = createMemo(
    () => activeInvites().find((invite) => invite.id === panels.members.revokeInviteId) ?? null,
  );
  const canInvite = createMemo(
    () =>
      canManage() &&
      published() &&
      !inviteBlocked() &&
      busy() === null &&
      (panels.invite.mode !== "email" || normalizeEmailAddress(panels.invite.email) !== null),
  );

  createEffect(
    () => ({ invites: props.invites, currentTime: now() }),
    ({ invites, currentTime }) => {
      const nextExpiry = untrack(
        () =>
          invites
            .filter((item) => !item.permanent && item.usedAt === null)
            .map((item) => Date.parse(item.expiresAt))
            .filter((value) => value > currentTime)
            .sort((left, right) => left - right)[0],
      );
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = nextExpiry
        ? setTimeout(() => setNow(Date.now()), Math.min(nextExpiry - currentTime + 1, 2_147_483_647))
        : undefined;
    },
  );

  onCleanup(() => {
    if (expiryTimer) clearTimeout(expiryTimer);
    if (inviteLinkSwapTimer) clearTimeout(inviteLinkSwapTimer);
  });

  function resetInviteLink(): void {
    if (inviteLinkSwapTimer) clearTimeout(inviteLinkSwapTimer);
    inviteLinkSwapTimer = undefined;
    inviteLinkInput?.classList.remove("is-exit", "is-enter-start");
    setPanels((state) => {
      state.invite.link = "";
    });
  }

  function swapInviteLink(next: string): void {
    const element = inviteLinkInput;
    if (!element || prefersReducedMotion()) {
      setPanels((state) => {
        state.invite.link = next;
      });
      return;
    }
    if (inviteLinkSwapTimer) clearTimeout(inviteLinkSwapTimer);
    const duration =
      Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-swap-dur")) || 150;
    element.classList.add("is-exit");
    inviteLinkSwapTimer = setTimeout(() => {
      inviteLinkSwapTimer = undefined;
      setPanels((state) => {
        state.invite.link = next;
      });
      element.classList.remove("is-exit");
      element.classList.add("is-enter-start");
      void element.offsetHeight;
      element.classList.remove("is-enter-start");
    }, duration);
  }

  async function licensedOffer(email: string | null): Promise<LicensedStep | null> {
    const calls = props.license;
    const neededPlaces = membersFull() ? countedMembers().length + 1 : 0;
    if (!calls || !isOwner() || props.server.hosted) return null;
    if (organization() === null && (!licenseRaisesLimit() || neededPlaces === 0)) return null;
    const state = await calls.getState().catch(() => null);
    const license = state?.license;
    if (!license || !isOpenBillingStatus(license.status)) return null;
    const assigned = state.users.length;
    const assigns = email !== null && !state.users.some((user) => normalizeEmailAddress(user.email) === email);
    if (license.users >= Math.max(neededPlaces, assigns ? assigned + 1 : 0)) return null;
    return { email, license, assigned, assigns, neededPlaces, error: null };
  }

  function showLicensedOffer(offer: LicensedStep): void {
    setLicensedStep(offer);
    desktopAnalytics.track("limit_reached", { kind: "license_users", action: "shown", role: panels.invite.role });
  }

  async function createInvite(licensedChecked = false): Promise<void> {
    const serverId = props.server.id;
    const email = panels.invite.mode === "email" ? normalizeEmailAddress(panels.invite.email) : null;
    if (panels.invite.mode === "email" && !email) {
      setPanels((state) => {
        state.invite.emailError = t("server.invite.invalidEmail");
      });
      return;
    }
    if (!licensedChecked && organization() === null) {
      const check: { offer: LicensedStep | null } = { offer: null };
      await run("invite", async () => {
        check.offer = await licensedOffer(email);
      });
      if (props.server.id !== serverId) return;
      if (check.offer) {
        showLicensedOffer(check.offer);
        return;
      }
    }
    const outcome: CreatedInvite = { invite: null, offer: null };
    const role = panels.invite.role;
    const permanent = panels.invite.mode === "perma";
    const saved = await run("invite", async () => {
      try {
        outcome.invite = await props.onCreateInvite({
          role,
          ...(email ? { email } : {}),
          ...(permanent ? { permanent } : {}),
        });
      } catch (error) {
        const offerable = email !== null && organization() !== null && !licensedChecked && isLicensesFull(error);
        outcome.offer = offerable ? await licensedOffer(email) : null;
        if (!outcome.offer) throw error;
      }
    });
    if (props.server.id !== serverId) return;
    if (outcome.offer) showLicensedOffer(outcome.offer);
    const created = outcome.invite;
    if (!saved || !created) return;
    setPanels((state) => {
      state.invite.result = created;
      state.invite.emailError = null;
      if (email) state.invite.email = "";
    });
    if (!created.email) swapInviteLink(created.inviteUrl);
  }

  async function setPublished(value: boolean): Promise<void> {
    const serverId = props.server.id;
    if (value && local() && !props.hostStatus?.serverName && !(await options.saveIdentityDraft())) return;
    if (props.server.id !== serverId) return;
    const succeeded = await run("publish", () => props.onSetPublished(value));
    if (!succeeded || props.server.id !== serverId) return;
    setPanels((state) => {
      state.offerRemoteDesktopSetup = value && local() && props.platform === "darwin";
    });
  }

  function dismissRemoteDesktopSetup(): void {
    setPanels((state) => {
      state.offerRemoteDesktopSetup = false;
    });
  }

  function accessDescription() {
    if (thisComputer()) return t("server.settings.thisComputerPublication");
    if (!local()) return published() ? t("server.settings.remoteOnline") : t("server.settings.remoteOffline");
    if (published()) return t("server.settings.reachable");
    if (props.hostStatus?.message === sourceText("status.host.removed")) return t("status.host.removed");
    return configured() ? t("server.settings.notReachable") : t("server.settings.notPublished");
  }

  function resetForServer(): void {
    setPanels((state) => {
      state.offerRemoteDesktopSetup = false;
      state.invite.result = null;
      state.invite.showQr = false;
      state.invite.emailError = null;
      state.members.search = "";
      state.members.roleChange = null;
      state.members.revokeInviteId = null;
    });
    setLicensedStep(null);
    resetInviteLink();
  }

  function startEmailInvite(): void {
    if (panels.invite.mode !== "email") inviteTabsProps.onChange("email");
    requestAnimationFrame(() => {
      inviteEmailInput?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      inviteEmailInput?.focus({ preventScroll: true });
    });
  }

  const inviteTabsProps = {
    get value() {
      return panels.invite.mode;
    },
    onChange(value: string) {
      if (value !== "link" && value !== "email" && value !== "perma") return;
      setPanels((state) => {
        state.invite.mode = value;
        state.invite.result = null;
        state.invite.showQr = false;
        state.invite.emailError = null;
      });
      resetInviteLink();
    },
  };

  function Panel() {
    return (
      <>
        {accessSection()}
        <Show when={canManage()}>{inviteComposer()}</Show>
        <Show when={configured()}>
          <SettingsSection
            class="server-settings-members-section"
            description={
              unlicensedMembers().length > 0
                ? t(isOwner() ? "server.organization.unlicensed" : "server.organization.unlicensedAdmin")
                : undefined
            }
            title={
              <span class="server-settings-members-title">
                {t("server.members.title")}
                <Badge variant={membersFull() ? "warning-light" : "secondary"}>{membersCount()}</Badge>
              </span>
            }
            actions={
              <label class="server-settings-search">
                <Search aria-hidden="true" />
                <span class="sr-only">{t("server.members.search")}</span>
                <Input
                  size="sm"
                  type="search"
                  placeholder={t("server.members.search")}
                  value={panels.members.search}
                  onValueChange={(value) =>
                    setPanels((state) => {
                      state.members.search = value;
                    })
                  }
                />
              </label>
            }
          >
            <ItemGroup class="settings-modal-card server-settings-members-list">
              <Show
                when={filteredMembers().length > 0}
                fallback={
                  <Item class="server-settings-empty-row">
                    <ItemContent>
                      <ItemDescription>{t("server.members.noMatch")}</ItemDescription>
                    </ItemContent>
                  </Item>
                }
              >
                <For each={filteredMembers()}>{(member) => memberRow(member)}</For>
              </Show>
            </ItemGroup>
          </SettingsSection>
        </Show>
        <Show when={canManage() && inactiveLegacyMembers().length > 0}>
          <SettingsSection
            title={t("server.members.inactiveTitle")}
            description={t("server.members.inactiveDescription")}
          >
            <ItemGroup class="settings-modal-card server-settings-members-list">
              <For each={inactiveLegacyMembers()}>{(member) => memberRow(member)}</For>
            </ItemGroup>
          </SettingsSection>
        </Show>
        <Show when={canManage()}>{pendingInvites()}</Show>
      </>
    );
  }

  function accessSection() {
    return (
      <>
        <SettingsSection title={t("server.settings.access")}>
          <ItemGroup class="settings-modal-card">
            <SwitchField
              class="server-settings-publish-setting"
              size="default"
              checked={published()}
              disabled={!local() || Boolean(busy())}
              onChange={(value) => void setPublished(value)}
              label={publishLabel()}
              description={accessDescription()}
            />
            <Show when={organization()}>
              {(name) => (
                <Item>
                  <ItemContent>
                    <ItemTitle>{t("server.organization.owner", { name: name() })}</ItemTitle>
                    <ItemDescription>{t("server.organization.access")}</ItemDescription>
                  </ItemContent>
                </Item>
              )}
            </Show>
          </ItemGroup>
        </SettingsSection>
        <Show when={panels.offerRemoteDesktopSetup}>
          <ItemGroup class="settings-modal-card">
            <Item>
              <ItemContent>
                <ItemTitle>{t("server.settings.setUpDesktopTitle")}</ItemTitle>
                <ItemDescription>{t("server.settings.setUpDesktopDescription")}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button size="sm" variant="ghost" onClick={dismissRemoteDesktopSetup}>
                  {t("server.settings.later")}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    dismissRemoteDesktopSetup();
                    options.onSetUpDesktop();
                  }}
                >
                  {t("server.settings.setUp")}
                </Button>
              </ItemActions>
            </Item>
          </ItemGroup>
        </Show>
      </>
    );
  }

  function inviteHint(): AppTextKey | null {
    if (organization() !== null)
      return panels.invite.mode === "email" ? "server.organization.emailHint" : "server.organization.linkHint";
    return panels.invite.mode === "perma" ? "server.invite.permaHint" : null;
  }

  function licenseSource(member: TeamPresenceMember): string | undefined {
    const name = organization();
    if (name === null || !canManage()) return undefined;
    return member.guest ? t("server.organization.guestLicense") : t("billing.organization.licenseFrom", { name });
  }

  function licenseBadge(member: TeamPresenceMember): AppTextKey | null {
    if (organization() === null || member.disabled) return null;
    if (member.guest) return "server.organization.guest";
    return canManage() && !member.licensed ? "server.organization.noLicense" : null;
  }

  function inviteComposer() {
    return (
      <SlidingTabs.Root {...inviteTabsProps}>
        <SettingsSection
          class="server-settings-invite-section"
          title={t("server.invite.title")}
          description={t(
            organization() === null ? "server.invite.description" : "server.organization.inviteDescription",
          )}
          actions={
            <SlidingTabs.List aria-label={t("server.invite.method")}>
              <SlidingTabs.Trigger value="email">{t("server.invite.email")}</SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="link">{t("server.invite.link")}</SlidingTabs.Trigger>
              <Show when={permanentSupported()}>
                <SlidingTabs.Trigger value="perma">{t("server.invite.permaLink")}</SlidingTabs.Trigger>
              </Show>
            </SlidingTabs.List>
          }
        >
          <Card class="server-settings-invite-card">
            <div class="server-settings-invite-composer">
              <SlidingTabs.ContentSlot>
                <SlidingTabs.Content value="email" class="server-settings-invite-mode-panel">
                  <Field
                    class="server-settings-invite-email-field"
                    label={t("server.invite.emailAddress")}
                    error={panels.invite.emailError}
                  >
                    <Input
                      ref={(element) => (inviteEmailInput = element)}
                      size="md"
                      type="email"
                      autocomplete="email"
                      maxlength={INPUT_LIMITS.email}
                      disabled={!published()}
                      placeholder={EMAIL_PLACEHOLDER}
                      value={panels.invite.email}
                      onValueChange={(value) =>
                        setPanels((state) => {
                          state.invite.email = value;
                          state.invite.emailError = null;
                        })
                      }
                      onBlur={() =>
                        panels.invite.email &&
                        !normalizeEmailAddress(panels.invite.email) &&
                        setPanels((state) => {
                          state.invite.emailError = t("server.invite.invalidEmail");
                        })
                      }
                    />
                  </Field>
                </SlidingTabs.Content>
                <SlidingTabs.Content value="link" class="server-settings-invite-mode-panel">
                  <Input
                    ref={(element) => (inviteLinkInput = element)}
                    class="server-settings-invite-link-input t-text-swap"
                    size="md"
                    readonly
                    aria-label={t("server.invite.linkLabel")}
                    placeholder={t("server.invite.linkPlaceholder")}
                    value={panels.invite.link}
                    title={panels.invite.link || undefined}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </SlidingTabs.Content>
                <SlidingTabs.Content value="perma" class="server-settings-invite-mode-panel">
                  <Input
                    class="server-settings-invite-link-input"
                    size="md"
                    readonly
                    aria-label={t("server.invite.permanentLink")}
                    placeholder={t("server.invite.linkPlaceholder")}
                    value={panels.invite.link}
                    title={panels.invite.link || undefined}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </SlidingTabs.Content>
              </SlidingTabs.ContentSlot>
              <Select<InviteRole>
                options={ROLE_OPTIONS}
                value={panels.invite.role}
                disabled={!published()}
                placement="bottom-end"
                onChange={(value) =>
                  value &&
                  setPanels((state) => {
                    state.invite.role = value;
                  })
                }
                itemComponent={(item) => <SelectItem item={item.item}>{t(ROLE_LABELS[item.item.rawValue])}</SelectItem>}
              >
                <SelectTrigger class="server-settings-role-select" size="sm" aria-label={t("server.invite.role")}>
                  <SelectValue<InviteRole>>{(state) => t(ROLE_LABELS[state.selectedOption()])}</SelectValue>
                </SelectTrigger>
                <SelectContent mount={host.menuMount()} />
              </Select>
              <Show
                when={
                  panels.invite.mode !== "email" && panels.invite.result && !panels.invite.result.email
                    ? panels.invite.result
                    : null
                }
                fallback={
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    loading={busy() === "invite"}
                    disabled={!canInvite()}
                    onClick={() => void createInvite()}
                  >
                    {panels.invite.mode === "email" ? t("server.invite.send") : t("server.invite.createLink")}
                  </Button>
                }
              >
                {(result) => (
                  <div class="server-settings-invite-share">
                    <Button
                      size="sm"
                      variant="ghost"
                      class="server-settings-invite-new-link"
                      aria-label={t("server.invite.createNewLinkLabel")}
                      title={t("server.invite.createNewLink")}
                      loading={busy() === "invite"}
                      disabled={!canInvite()}
                      onClick={() => void createInvite()}
                    >
                      <RefreshCw />
                      {t("server.invite.newLink")}
                    </Button>
                    <Show when={!inviteUsed() && !inviteExpired()}>
                      <CopyButton
                        class="server-settings-invite-copy"
                        value={result().inviteUrl}
                        label={t("server.invite.copyLink")}
                        copiedLabel={t("common.copied")}
                        size="sm"
                        variant="default"
                        onCopy={() => trackInvite("invite_link_copied")}
                        onCopyError={host.showCopyError}
                      />
                      <Button
                        size="icon-sm"
                        variant="default"
                        aria-label={t("server.invite.showQr")}
                        aria-expanded={panels.invite.showQr ? "true" : "false"}
                        onClick={() => {
                          if (!panels.invite.showQr) trackInvite("invite_qr_shown");
                          setPanels((state) => {
                            state.invite.showQr = !state.invite.showQr;
                          });
                        }}
                      >
                        <ScanLine />
                      </Button>
                    </Show>
                  </div>
                )}
              </Show>
            </div>
            <Show when={inviteBlocked() ? null : inviteHint()}>
              {(hint) => (
                <Text variant="caption" tone="muted" class="server-settings-invite-hint">
                  {t(hint())}
                </Text>
              )}
            </Show>
            <Show when={inviteBlocked()}>
              <div class="server-settings-invite-full">
                <Text variant="caption" tone="muted">
                  {fullText()}
                </Text>
                <Show when={planUpgrade.available()}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      desktopAnalytics.track("limit_reached", { kind: "members", action: "manage_clicked" });
                      planUpgrade.open();
                    }}
                  >
                    {t("billing.action.changePlan")}
                  </Button>
                </Show>
              </div>
            </Show>
            <Show
              when={
                panels.invite.showQr &&
                !inviteUsed() &&
                !inviteExpired() &&
                panels.invite.mode !== "email" &&
                panels.invite.result
              }
            >
              {(result) => (
                <div class="server-settings-invite-qr">
                  <QrCode value={result().inviteUrl} label={t("server.invite.qrLabel")} />
                  <Text variant="caption" tone="muted">
                    {t("server.invite.qrDescription")}
                  </Text>
                </div>
              )}
            </Show>
            <Show when={panels.invite.result && !panels.invite.result.permanent ? panels.invite.result : null}>
              {(result) => (
                <Alert class="server-settings-invite-result" tone="success" role="status">
                  <AlertIcon>
                    <Check />
                  </AlertIcon>
                  <AlertContent>
                    <AlertTitle>
                      {inviteUsed()
                        ? t("server.invite.accepted")
                        : inviteExpired()
                          ? t("server.invite.expired")
                          : result().email
                            ? t("server.invite.sent")
                            : t("server.invite.linkReady")}
                    </AlertTitle>
                    <AlertDescription>
                      {inviteUsed()
                        ? t("server.invite.acceptedDescription")
                        : inviteExpired()
                          ? t("server.invite.expiredDescription")
                          : result().email || t("server.invite.linkReadyDescription")}
                    </AlertDescription>
                  </AlertContent>
                </Alert>
              )}
            </Show>
          </Card>
        </SettingsSection>
      </SlidingTabs.Root>
    );
  }

  function memberRow(member: TeamPresenceMember) {
    return (
      <Item class="server-settings-member-row" data-disabled={member.disabled ? "" : undefined}>
        <ItemContent>
          <ItemTitle>
            <span class="ui-text-truncate">{teamMemberName(member)}</span>
            <Show when={member.licensed}>
              <LicensedMark source={licenseSource(member)} />
            </Show>
            <Show when={licenseBadge(member)}>{(badge) => <Badge variant="outline">{t(badge())}</Badge>}</Show>
          </ItemTitle>
          <ItemDescription class="server-settings-member-meta">{member.email ?? member.username}</ItemDescription>
        </ItemContent>
        <ItemActions class="server-settings-member-actions">
          <Show when={member.role !== "owner"} fallback={<Badge variant="primary-light">{t(ROLE_LABELS.owner)}</Badge>}>
            <Show
              when={
                canManage() && actionsAvailable() && !member.disabled && member.role !== "owner" ? member.role : null
              }
              fallback={
                <Text variant="label-sm" tone="secondary">
                  {t(ROLE_LABELS[member.role])}
                </Text>
              }
            >
              {(serverRole) => (
                <MemberRoleMenu
                  memberId={member.id}
                  memberName={teamMemberName(member)}
                  serverRole={serverRole()}
                  roles={roles.roles()}
                  disabled={Boolean(busy())}
                  mount={host.menuMount()}
                  onServerRole={(role, trigger) => {
                    trigger.focus({ preventScroll: true });
                    setPanels((state) => {
                      state.members.roleChange = { memberId: member.id, role };
                    });
                  }}
                  onToggleRole={(roleId, on) => roles.setMemberRole(roleId, member.id, on)}
                />
              )}
            </Show>
            <Show when={canManage() && actionsAvailable()}>
              <MemberActionsMenu
                member={member}
                mount={host.menuMount()}
                onRemove={(trigger) => {
                  trigger.focus({ preventScroll: true });
                  setPanels((state) => {
                    state.members.removeId = member.id;
                  });
                }}
              />
            </Show>
          </Show>
        </ItemActions>
      </Item>
    );
  }

  function inviteRow(invite: TeamInviteSummary, action: JSX.Element) {
    return (
      <Item class="server-settings-invite-row">
        <ItemContent>
          <ItemTitle>
            {invite.email ?? (invite.permanent ? t("server.invite.permanentLink") : t("server.invite.privateLink"))}
          </ItemTitle>
          <ItemDescription>
            {t(ROLE_LABELS[invite.role])} ·{" "}
            {invite.permanent
              ? t("server.invite.neverExpires", { count: invite.useCount })
              : t("server.invite.expires", {
                  date: format.date(new Date(invite.expiresAt), {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                })}
          </ItemDescription>
        </ItemContent>
        <ItemActions>{action}</ItemActions>
      </Item>
    );
  }

  function pendingInvites() {
    return (
      <SettingsSection
        title={t("server.invite.pendingTitle")}
        actions={
          <Text variant="caption" tone="muted">
            {t("server.invite.pendingCount", { total: activeInvites().length })}
          </Text>
        }
      >
        <ItemGroup class="settings-modal-card server-settings-invites-list">
          <Show
            when={activeInvites().length > 0}
            fallback={
              <ServerInvitesEmpty
                samples={sampleInvites()}
                row={(invite) =>
                  inviteRow(
                    invite,
                    <span class={buttonVariants({ size: "sm", variant: "destructive-ghost" })}>
                      {t("server.invite.revoke")}
                    </span>,
                  )
                }
                disabled={!published() || inviteBlocked()}
                onInvite={startEmailInvite}
              />
            }
          >
            <For each={activeInvites()}>
              {(invite) =>
                inviteRow(
                  invite,
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive-ghost"
                    disabled={!actionsAvailable() || Boolean(busy())}
                    onClick={() =>
                      setPanels((state) => {
                        state.members.revokeInviteId = invite.id;
                      })
                    }
                  >
                    {t("server.invite.revoke")}
                  </Button>,
                )
              }
            </For>
          </Show>
        </ItemGroup>
      </SettingsSection>
    );
  }

  function ConfirmDialogs() {
    return (
      <>
        <RemoveDialog />
        <RoleDialog />
        <RevokeInviteDialog />
        <LicensedInviteDialog />
        <planUpgrade.Dialog />
      </>
    );
  }

  function RoleDialog() {
    return (
      <Show when={roleChange()}>
        {(change) => (
          <ConfirmDialog
            open
            tone="default"
            initialFocus="cancel"
            pending={busy() === `member:${change().member.id}`}
            title={t(change().role === "admin" ? "server.members.makeAdminTitle" : "server.members.makeMemberTitle", {
              name: teamMemberName(change().member),
            })}
            description={t("server.members.roleChangeDescription", { name: teamMemberName(change().member) })}
            confirmLabel={t(change().role === "admin" ? "server.members.makeAdmin" : "server.members.makeMember")}
            onCancel={() =>
              setPanels((state) => {
                state.members.roleChange = null;
              })
            }
            onConfirm={async () => {
              const { member, role } = change();
              await run(`member:${member.id}`, async () => {
                await props.onUpdateMember({ memberId: member.id, role });
                setPanels((state) => {
                  state.members.roleChange = null;
                });
              });
            }}
          />
        )}
      </Show>
    );
  }

  function RevokeInviteDialog() {
    return (
      <Show when={revokeInvite()}>
        {(invite) => (
          <ConfirmDialog
            open
            initialFocus="cancel"
            pending={busy() === `invite:${invite().id}`}
            title={t("server.invite.revokeTitle")}
            description={t("server.invite.revokeDescription")}
            confirmLabel={t("server.invite.revoke")}
            onCancel={() =>
              setPanels((state) => {
                state.members.revokeInviteId = null;
              })
            }
            onConfirm={async () => {
              const id = invite().id;
              await run(`invite:${id}`, async () => {
                await props.onRevokeInvite(id);
                setPanels((state) => {
                  state.members.revokeInviteId = null;
                });
              });
            }}
          />
        )}
      </Show>
    );
  }

  function RemoveDialog() {
    return (
      <Show when={removeMember()}>
        {(member) => (
          <ConfirmDialog
            open
            initialFocus="cancel"
            pending={busy() === `remove:${member().id}`}
            title={t("server.members.removeTitle", { name: teamMemberName(member()) })}
            description={t("server.members.removeDescription")}
            confirmLabel={t("server.members.remove")}
            pendingLabel={t("common.removing")}
            onCancel={() =>
              setPanels((state) => {
                state.members.removeId = null;
              })
            }
            onConfirm={async () => {
              await run(`remove:${member().id}`, async () => {
                await props.onRemoveMember(member().id);
                setPanels((state) => {
                  state.members.removeId = null;
                });
              });
            }}
          />
        )}
      </Show>
    );
  }

  function LicensedInviteDialog() {
    const { errorMessage } = useText();
    return (
      <Show when={licensedStep()}>
        {(step) => {
          const plan = () => licensePlanOf(step().license);
          const toTeam = () => plan().tier !== "team";
          const licenses = () => {
            const needed = Math.max(step().neededPlaces, step().assigns ? step().assigned + 1 : 0);
            return toTeam() ? Math.max(LICENSE_INCLUDED_USERS, needed) : needed;
          };
          const tooMany = () => licenses() > LICENSE_MAX_USERS;
          const description = () => {
            const { license } = step();
            if (tooMany()) return t("billing.license.invite.max", { count: LICENSE_MAX_USERS });
            const amount =
              licenseMonthlyAmount(toTeam() ? { ...plan(), tier: "team" } : plan(), licenses(), license.currency) -
              license.amount;
            const price = formatMinorMoney(format, amount, license.currency);
            if (toTeam()) return t("billing.license.invite.oneUser", { users: format.number(licenses()), price });
            return t(membersFull() ? "billing.license.invite.raise" : "billing.license.invite.raiseLicense", {
              count: licenses() - license.users,
              price,
            });
          };
          const confirmLabel = () => {
            if (tooMany()) return t("billing.license.contact.action");
            return toTeam() ? t("billing.license.invite.confirmTeam") : t("billing.license.invite.confirm");
          };
          const error = () => step().error ?? undefined;
          return (
            <ConfirmDialog
              open
              class="server-license-user-dialog"
              tone="default"
              icon={<UserRound />}
              pending={busy() === "invite"}
              title={t("billing.license.invite.fullTitle")}
              description={description()}
              confirmLabel={confirmLabel()}
              error={error()}
              onCancel={() => {
                setLicensedStep(null);
                desktopAnalytics.track("limit_reached", { kind: "license_users", action: "dismissed" });
              }}
              onConfirm={async () => {
                const calls = props.license;
                if (!calls) return;
                if (tooMany()) {
                  setLicensedStep(null);
                  desktopAnalytics.track("limit_reached", { kind: "license_users", action: "contact_clicked" });
                  desktopAnalytics.track("sales_contact_clicked", { entry_point: "members" });
                  props.onContactUs?.();
                  return;
                }
                desktopAnalytics.track("limit_reached", { kind: "license_users", action: "confirmed" });
                setLicensedStep((current) => (current ? { ...current, error: null } : null));
                const serverId = props.server.id;
                const failure: { error: unknown } = { error: null };
                const change = async (
                  action: "plan_change_requested" | "users_change_requested",
                  request: () => Promise<LicenseState>,
                ) => {
                  try {
                    const state = await request();
                    desktopAnalytics.track("license_action", { action, result: "succeeded", direction: "up" });
                    return state;
                  } catch (error) {
                    desktopAnalytics.track("license_action", {
                      action,
                      result: "failed",
                      failure_code: "update_failed",
                      direction: "up",
                    });
                    throw error;
                  }
                };
                await run("invite", async () => {
                  try {
                    const users = licenses();
                    const interval = plan().interval;
                    await (toTeam()
                      ? change("plan_change_requested", () => calls.changePlan({ interval, users }))
                      : change("users_change_requested", () => calls.setUsers({ users })));
                  } catch (error) {
                    failure.error = error;
                  }
                });
                if (props.server.id !== serverId) return;
                if (failure.error) {
                  const open = licensedStep();
                  if (open)
                    setLicensedStep({
                      ...open,
                      error: errorMessage(failure.error, t("billing.license.actionFailed")),
                    });
                  return;
                }
                setLicensedStep(null);
                await createInvite(true);
              }}
            >
              <Show when={!tooMany() && step().assigns}>
                <Text variant="caption" tone="muted">
                  {t("billing.license.invite.gets", { email: step().email ?? "" })}
                </Text>
              </Show>
            </ConfirmDialog>
          );
        }}
      </Show>
    );
  }

  return { Panel, ConfirmDialogs, resetForServer };
}

function MemberActionsMenu(props: {
  member: TeamPresenceMember;
  mount: HTMLElement | undefined;
  onRemove: (trigger: HTMLElement) => void;
}) {
  const { t } = useText();
  const name = () => teamMemberName(props.member);
  let triggerElement: HTMLElement | undefined;
  return (
    <DropdownMenu.Root placement="bottom-end" gutter={4} modal={false}>
      <DropdownMenu.Trigger
        ref={(element) => (triggerElement = element)}
        class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} ui-icon-button server-settings-member-menu-trigger`}
        aria-label={t("server.members.actionsFor", { name: name() })}
      >
        <Ellipsis aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal mount={props.mount ?? document.body}>
        <DropdownMenu.Content class="server-settings-member-menu">
          <DropdownMenu.Item
            class="ui-action-menu-danger"
            onSelect={() => triggerElement && props.onRemove(triggerElement)}
          >
            <Trash2 aria-hidden="true" />
            {t("server.members.remove")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
