import type { FollowUpPreferences } from "@openbot/contracts/follow-up-preferences";
import {
  type AccountUsage,
  type AccountUsageLimit,
  type AvatarColor,
  type AvatarImageInput,
  type CentralAuthState,
  keepUsageCredits,
  type SavedAccountsState,
  withReadCredits,
} from "@openbot/contracts/ipc";
import { currentText } from "@openbot/ui/text";
import { createMemo, createSignal, createStore, flush, onCleanup, onSettled } from "solid-js";
import { type DesktopAnalyticsProperties, desktopAnalytics } from "../../analytics";
import { createSimpleContext } from "../../simple-context";
import { deleteSavedSendsOf, keepSavedSendsOf } from "../conversation/stores/pending-send-storage";
import { keepFirstRunOf } from "../first-morning/first-morning-store";
import { forgetUnsavedAppData } from "../game-studio/studio-app-data";
import { clearServerLastOnline } from "../servers/server-last-online";
import { requestKeepAwakeOffer } from "../settings/keep-awake-offer";
import { accountPort } from "./account-port";

type MobileConnectAction = DesktopAnalyticsProperties<"mobile_connect_action">["action"];

const AUTH_SUCCESS_HOLD_MS = 600;

function authFailureCode(value: string | undefined): string {
  switch (value) {
    case "auth_api_error":
    case "code_recently_sent":
    case "email_delivery_failed":
    case "email_delivery_not_configured":
    case "email_delivery_rate_limited":
    case "email_undeliverable":
    case "email_sign_in_failed":
    case "email_sign_in_start_failed":
    case "invalid_email":
    case "invalid_sign_in_code":
    case "rate_limited":
    case "sign_in_code_expired":
    case "too_many_code_attempts":
    case "unauthorized":
      return value;
    default:
      return "unknown";
  }
}

const Auth = createSimpleContext({
  name: "Auth",
  init: () => {
    const [centralAuth, setCentralAuth] = createSignal<CentralAuthState>({ status: "loading" });
    const [savedAccountsState, setSavedAccountsState] = createSignal<SavedAccountsState>({
      accounts: [],
      complete: false,
      adding: null,
    });
    const [authSuccessVisible, setAuthSuccessVisible] = createSignal(false);
    const [accountUsageState, setAccountUsageState] = createStore<{
      targetKey: string | null;
      data: AccountUsage | null;
    }>({ targetKey: null, data: null });
    let accountUsageRequestGeneration = 0;
    let accountUsageTarget: string | null = null;
    let accountUsageEventIds = new Set<string>();
    let authSuccessTimer: ReturnType<typeof setTimeout> | undefined;
    let lastAccountId: string | undefined;
    let knownMobileDevices: { serverId: string; ids: ReadonlySet<string> } | null = null;

    onCleanup(() => {
      if (authSuccessTimer !== undefined) clearTimeout(authSuccessTimer);
    });

    function applyCentralAuthState(state: CentralAuthState): void {
      lastAccountId = signedInAccount()?.id ?? lastAccountId;
      if (state.status === "signed_in" && lastAccountId && lastAccountId !== state.user.id) forgetUnsavedAppData();
      desktopAnalytics.setUser(state.status === "signed_in" ? state.user : null);
      if (state.status !== "signed_in") knownMobileDevices = null;
      const completedCodeChallenge = centralAuth().status === "code_sent" && state.status === "signed_in";
      if (state.status !== "signed_in") {
        if (authSuccessTimer !== undefined) clearTimeout(authSuccessTimer);
        authSuccessTimer = undefined;
        setAuthSuccessVisible(false);
      } else if (completedCodeChallenge) {
        if (authSuccessTimer !== undefined) clearTimeout(authSuccessTimer);
        setAuthSuccessVisible(true);
        authSuccessTimer = setTimeout(() => {
          authSuccessTimer = undefined;
          setAuthSuccessVisible(false);
        }, AUTH_SUCCESS_HOLD_MS);
      }
      setCentralAuth(state);
    }

    onSettled(() => {
      const unsubscribe = accountPort().auth.onEvent((state) => {
        flush(() => applyCentralAuthState(state));
      });
      void accountPort()
        .auth.getState()
        .then(setCentralAuth)
        .catch(() =>
          setCentralAuth({
            status: "error",
            issue: {
              code: "auth_unavailable",
              message: currentText().t("account.login.loadFailed"),
            },
          }),
        );
      return unsubscribe;
    });

    onSettled(() => {
      let changed = false;
      const unsubscribe = accountPort().auth.onAccountsChanged((state) => {
        changed = true;
        flush(() => {
          setSavedAccountsState(state);
        });
      });
      void accountPort()
        .auth.getAccounts()
        .then((state) => {
          if (!changed) setSavedAccountsState(state);
        })
        .catch(() => undefined);
      return unsubscribe;
    });

    const [addingEmail, setAddingEmail] = createSignal("");
    const savedAccounts = () => savedAccountsState().accounts;
    const addingAccount = () => savedAccountsState().adding;

    function confirmAccount(accountId: string): Promise<boolean> {
      setAddingEmail(savedAccounts().find((account) => account.id === accountId)?.email ?? "");
      return accountPort().auth.confirmAccount(accountId);
    }

    function switchAccount(accountId: string): Promise<void> {
      setAddingEmail(savedAccounts().find((account) => account.id === accountId)?.email ?? "");
      return accountPort().auth.switchAccount(accountId);
    }

    function startAddingAccount(): Promise<void> {
      setAddingEmail("");
      return accountPort().auth.startAddingAccount();
    }

    function signInStateApplier(): (state: CentralAuthState) => void {
      return addingAccount() ? () => undefined : applyCentralAuthState;
    }

    async function requestEmailCode(email: string): Promise<void> {
      const analytics = desktopAnalytics.anonymousScope();
      const applySignInState = signInStateApplier();
      try {
        const state = await accountPort().auth.requestEmailCode(email);
        analytics.track("account_sign_in_started", {
          result: state.status === "code_sent" || state.status === "company_sign_in" ? state.status : "failed",
          ...(state.status === "error" ? { failure_code: authFailureCode(state.issue.code) } : {}),
        });
        applySignInState(state);
      } catch (error) {
        analytics.track("account_sign_in_started", {
          result: "failed",
          failure_code: "request_failed",
        });
        throw error;
      }
    }

    async function openCompanySignIn(): Promise<void> {
      const applySignInState = signInStateApplier();
      applySignInState(await accountPort().auth.openCompanySignIn());
    }

    function openHumanCheck(): Promise<boolean> {
      return accountPort().auth.openHumanCheck();
    }

    async function retryCentralAccount(): Promise<void> {
      const applySignInState = signInStateApplier();
      applySignInState({ status: "loading" });
      applySignInState(await accountPort().auth.retry());
    }

    async function verifyEmailCode(challengeId: string, code: string, referralCode?: string): Promise<void> {
      const anonymousAnalytics = desktopAnalytics.anonymousScope();
      const applySignInState = signInStateApplier();
      try {
        const state = await accountPort().auth.verifyEmailCode({
          challengeId,
          code,
          ...(referralCode ? { referralCode } : {}),
        });
        applySignInState(state);
        desktopAnalytics.track("account_sign_in_completed", {
          result: state.status === "signed_in" ? "succeeded" : "failed",
          ...("issue" in state ? { failure_code: authFailureCode(state.issue?.code) } : {}),
        });
      } catch (error) {
        anonymousAnalytics.track("account_sign_in_completed", {
          result: "failed",
          failure_code: "verification_failed",
        });
        throw error;
      }
    }

    async function logoutCentralAccount(): Promise<void> {
      const analytics = desktopAnalytics.scope();
      const signedOutId = signedInAccount()?.id;
      try {
        const state = await accountPort().auth.logout();
        analytics.track("account_sign_out", { result: "succeeded" });
        forgetUnsavedAppData();
        clearServerLastOnline();
        applyCentralAuthState(state);
        if (state.status !== "signed_in") await forgetSignedOutAccount(signedOutId);
      } catch (error) {
        analytics.track("account_sign_out", {
          result: "failed",
          failure_code: "sign_out_failed",
        });
        throw error;
      }
    }

    async function forgetSignedOutAccount(accountId: string | undefined): Promise<void> {
      const { accounts, complete } = await accountPort()
        .auth.getAccounts()
        .catch(() => savedAccountsState());
      if (!complete) {
        if (accountId) deleteSavedSendsOf(accountId);
        keepFirstRunOf((ownerId) => ownerId !== accountId);
        return;
      }
      const kept = [...accounts, signedInAccount()].flatMap((account) =>
        account && account.id !== accountId ? [account.id] : [],
      );
      keepSavedSendsOf(kept);
      keepFirstRunOf((ownerId) => kept.includes(ownerId));
    }

    async function updateAccountAvatar(image: AvatarImageInput | null): Promise<void> {
      applyCentralAuthState(await accountPort().auth.updateAvatar(image));
    }

    async function updateAccountName(name: string): Promise<void> {
      applyCentralAuthState(await accountPort().auth.updateName(name));
    }

    async function setFollowUpPreferences(preferences: FollowUpPreferences) {
      const next = await accountPort().auth.updateFollowUpPreferences(preferences);
      if (next.status !== "signed_in" || !next.user.followUpPreferences || next.user.id !== signedInAccount()?.id)
        throw new Error(currentText().t("error.agent.followUpsChange"));
      applyCentralAuthState(next);
      return next.user.followUpPreferences;
    }

    async function setChatColor(color: AvatarColor | null): Promise<void> {
      applyCentralAuthState(await accountPort().auth.updateChatColor(color));
    }

    const accountUsage = () => accountUsageState.data;
    const accountUsageTargetKey = () => accountUsageState.targetKey;

    function selectAccountUsageTarget(targetKey: string | null): void {
      if (accountUsageTarget === targetKey) return;
      accountUsageTarget = targetKey;
      accountUsageRequestGeneration += 1;
      setAccountUsageState((state) => {
        state.targetKey = targetKey;
      });
    }

    function invalidateAccountUsage(): void {
      accountUsageRequestGeneration += 1;
      setAccountUsageState((state) => {
        state.data = null;
      });
    }

    function applyAccountUsage(usage: AccountUsage): void {
      if (usage.limits.length === 0) {
        accountUsageRequestGeneration += 1;
        setAccountUsageState((state) => {
          state.data = usage;
        });
        return;
      }
      for (const limit of usage.limits) accountUsageEventIds.add(usageLimitKey(limit));
      setAccountUsageState((state) => {
        const byId = new Map((state.data?.limits ?? []).map((limit) => [usageLimitKey(limit), limit]));
        for (const limit of usage.limits) {
          const key = usageLimitKey(limit);
          byId.set(key, keepUsageCredits(byId.get(key), limit));
        }
        state.data = { limits: [...byId.values()] };
      });
    }

    async function refreshAccountUsage(targetKey: string): Promise<AccountUsage> {
      selectAccountUsageTarget(targetKey);
      const generation = ++accountUsageRequestGeneration;
      accountUsageEventIds = new Set();
      const usage = await accountPort().agent.getUsage();
      if (generation === accountUsageRequestGeneration && accountUsageTarget === targetKey) {
        setAccountUsageState((state) => {
          const byId = new Map(usage.limits.map((limit) => [usageLimitKey(limit), limit]));
          for (const limit of state.data?.limits ?? []) {
            const key = usageLimitKey(limit);
            if (accountUsageEventIds.has(key)) byId.set(key, withReadCredits(byId.get(key), limit));
          }
          state.data = { limits: [...byId.values()] };
        });
      }
      return usage;
    }

    function trackMobileConnect<Result>(action: MobileConnectAction, call: () => Promise<Result>): Promise<Result> {
      return call().then(
        (result) => {
          desktopAnalytics.track("mobile_connect_action", { action, result: "succeeded" });
          return result;
        },
        (error: unknown) => {
          desktopAnalytics.track("mobile_connect_action", { action, result: "failed" });
          throw error;
        },
      );
    }

    function createMobileConnect() {
      return trackMobileConnect("code_shown", () => accountPort().auth.createMobileConnect());
    }

    async function listMobileConnectedDevices(serverId: string, onThisComputer: boolean) {
      const devices = await accountPort().auth.listMobileConnectedDevices(serverId);
      const ids = new Set(devices.map((device) => device.sessionId));
      const known = knownMobileDevices;
      if (known?.serverId === serverId) {
        for (const id of ids) {
          if (known.ids.has(id)) continue;
          desktopAnalytics.track("mobile_connect_action", { action: "connected", result: "succeeded" });
          if (onThisComputer) requestKeepAwakeOffer();
        }
      }
      knownMobileDevices = { serverId, ids };
      return devices;
    }

    function revokeMobileConnectedDevice(sessionId: string) {
      return trackMobileConnect("revoked", () => accountPort().auth.revokeMobileConnectedDevice(sessionId));
    }

    const signedInAccount = createMemo(() => {
      const state = centralAuth();
      return state.status === "signed_in" ? state.user : null;
    });
    const visibleSignedInAccount = createMemo(() => (authSuccessVisible() ? null : signedInAccount()));

    return {
      centralAuth,
      savedAccounts,
      addingAccount,
      addingEmail,
      confirmAccount,
      switchAccount,
      startAddingAccount,
      cancelAddingAccount: () => accountPort().auth.cancelAddingAccount(),
      signedInAccount,
      visibleSignedInAccount,
      accountUsage,
      accountUsageTargetKey,
      selectAccountUsageTarget,
      invalidateAccountUsage,
      applyAccountUsage,
      refreshAccountUsage,
      requestEmailCode,
      openCompanySignIn,
      openHumanCheck,
      retryCentralAccount,
      verifyEmailCode,
      logoutCentralAccount,
      updateAccountName,
      updateAccountAvatar,
      setChatColor,
      setFollowUpPreferences,
      createMobileConnect,
      cancelMobileConnect: () => trackMobileConnect("cancelled", () => accountPort().auth.cancelMobileConnect()),
      getMobileConnectLink: () => accountPort().auth.getMobileConnectLink(),
      createMobileConnectLink: () =>
        trackMobileConnect("link_created", () => accountPort().auth.createMobileConnectLink()),
      revokeMobileConnectLink: () =>
        trackMobileConnect("link_revoked", () => accountPort().auth.revokeMobileConnectLink()),
      listMobileConnectedDevices,
      revokeMobileConnectedDevice,
      listAccountSessions: () => accountPort().auth.listAccountSessions(),
      revokeAccountSession: (sessionId: string) => accountPort().auth.revokeAccountSession(sessionId),
      getAccountDeletion: () => accountPort().auth.getAccountDeletion(),
      scheduleAccountDeletion: () => accountPort().auth.scheduleAccountDeletion(),
      cancelAccountDeletion: () => accountPort().auth.cancelAccountDeletion(),
    };
  },
});

export const AuthProvider = Auth.provider;
export const useAuth = Auth.use;

function usageLimitKey(limit: AccountUsageLimit): string {
  return `${limit.id}\n${limit.accountId ?? ""}`;
}
