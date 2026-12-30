import type { BillingInterval } from "@openbot/contracts/billing";
import type { CancelFeedback } from "@openbot/contracts/cancel-feedback";
import type {
  LicenseCheckoutRequest,
  LicensePlanRequest,
  LicenseRenewalRequest,
  LicenseSeatRequest,
  LicenseState,
  LicenseUsersRequest,
  OrganizationRequest,
} from "@openbot/contracts/license";
import { classifyFailure } from "@openbot/telemetry";
import { createEffect, createStore, untrack } from "solid-js";
import { currentText } from "../../text";
import { toast } from "../../toast";
import { createStripeReturnLoad } from "./billing-store";

export interface LicenseCalls {
  getState: () => Promise<LicenseState>;
  openCheckout: (request: LicenseCheckoutRequest) => Promise<void>;
  setUsers: (request: LicenseUsersRequest) => Promise<LicenseState>;
  changeSeat: (request: LicenseSeatRequest) => Promise<LicenseState>;
  renameOrganization: (request: OrganizationRequest) => Promise<LicenseState>;
  changePlan: (request: LicensePlanRequest) => Promise<LicenseState>;
  setRenewal: (request: LicenseRenewalRequest) => Promise<LicenseState>;
}

export type LicenseAction = "checkout" | "users" | "seat" | "organization" | "plan" | "renewal";

const SEAT_EVENT = {
  assign: "seat_assigned",
  remove: "seat_removed",
  make_admin: "seat_role_changed",
  make_member: "seat_role_changed",
} as const satisfies Record<LicenseSeatRequest["action"], LicenseStoreEvent["action"]>;

export interface LicenseStoreEvent {
  action:
    | "buy_opened"
    | "checkout_opened"
    | "users_change_requested"
    | "seat_assigned"
    | "seat_removed"
    | "seat_role_changed"
    | "organization_renamed"
    | "plan_change_requested"
    | "cancel_requested"
    | "cancel_kept"
    | "renewal_resumed"
    | "over_limit_shown";
  result?: "succeeded" | "failed";
  direction?: "up" | "down";
  interval?: BillingInterval;
  default_interval?: BillingInterval;
}

interface LicenseStoreState {
  loading: boolean;
  error: string | null;
  actionError: string | null;
  pending: LicenseAction | null;
  license: LicenseState | null;
}

export function createLicenseStore(
  calls: () => LicenseCalls | undefined,
  isActive: () => boolean,
  track?: (event: LicenseStoreEvent) => void,
  accountId?: () => string | null | undefined,
) {
  const [state, setState] = createStore<LicenseStoreState>({
    loading: false,
    error: null,
    actionError: null,
    pending: null,
    license: null,
  });
  let revision = 0;
  let accountEpoch = 0;
  const load = createStripeReturnLoad({
    available: () => calls() !== undefined,
    isActive,
    setLoading: (loading) =>
      setState((draft) => {
        draft.loading = loading;
        if (loading) draft.error = null;
      }),
    loadOnce: async () => {
      const current = ++revision;
      try {
        const api = calls();
        if (!api) return;
        const license = await api.getState();
        if (current !== revision) return;
        setState((draft) => {
          draft.license = license;
        });
      } catch (error) {
        if (current !== revision) return;
        setState((draft) => {
          const text = currentText();
          draft.error = text.errorMessage(error, text.t("billing.license.loadFailed"));
        });
      }
    },
  });

  if (accountId) {
    let previousAccount = untrack(accountId);
    createEffect(accountId, (currentAccount) => {
      if (currentAccount === previousAccount) return;
      previousAccount = currentAccount;
      accountEpoch += 1;
      revision += 1;
      setState((draft) => {
        draft.loading = false;
        draft.error = null;
        draft.actionError = null;
        draft.pending = null;
        draft.license = null;
      });
      if (untrack(isActive) && currentAccount) void load();
    });
  }

  async function run(
    action: LicenseAction,
    event: Omit<LicenseStoreEvent, "result">,
    call: (api: LicenseCalls) => Promise<LicenseState | undefined>,
  ) {
    const api = calls();
    if (!api || state.pending) return false;
    const epoch = accountEpoch;
    setState((draft) => {
      draft.pending = action;
      draft.actionError = null;
    });
    try {
      const license = await call(api);
      if (epoch !== accountEpoch) return false;
      revision += 1;
      if (license) {
        setState((draft) => {
          draft.license = license;
        });
      } else {
        void load();
      }
      track?.({ ...event, result: "succeeded" });
      return true;
    } catch (error) {
      if (epoch !== accountEpoch) return false;
      track?.({ ...event, result: "failed" });
      const text = currentText();
      const message = text.errorMessage(error, text.t("billing.license.actionFailed"));
      if (action === "checkout")
        toast.error(message, {
          description: text.t("billing.license.contactSales"),
          error,
          report: { operation: "other", source: "action", cause_code: classifyFailure(error) },
        });
      else
        setState((draft) => {
          draft.actionError = message;
        });
      return false;
    } finally {
      if (epoch === accountEpoch) {
        setState((draft) => {
          draft.pending = null;
        });
      }
    }
  }

  return {
    state,
    load,
    openCheckout: (request: LicenseCheckoutRequest, defaultInterval?: BillingInterval) =>
      run(
        "checkout",
        {
          action: "checkout_opened",
          ...(request.interval ? { interval: request.interval } : {}),
          ...(defaultInterval ? { default_interval: defaultInterval } : {}),
        },
        async (api) => {
          await api.openCheckout(request);
          return undefined;
        },
      ),
    setUsers: (users: number) => {
      const current = state.license?.license?.users;
      const event: Omit<LicenseStoreEvent, "result"> = { action: "users_change_requested" };
      if (current !== undefined && users !== current) event.direction = users > current ? "up" : "down";
      return run("users", event, (api) => api.setUsers({ users }));
    },
    changeSeat: (request: LicenseSeatRequest) =>
      run("seat", { action: SEAT_EVENT[request.action] }, (api) => api.changeSeat(request)),
    renameOrganization: (request: OrganizationRequest) =>
      run("organization", { action: "organization_renamed" }, (api) => api.renameOrganization(request)),
    changePlan: (request: LicensePlanRequest) =>
      run("plan", { action: "plan_change_requested", direction: "up" }, (api) => api.changePlan(request)),
    setRenewal: (cancel: boolean, feedback: CancelFeedback | null = null) =>
      run("renewal", { action: cancel ? "cancel_requested" : "renewal_resumed" }, (api) =>
        api.setRenewal({ cancel, ...(feedback ? { feedback } : {}) }),
      ),
    track: (action: "buy_opened" | "cancel_kept" | "over_limit_shown") => {
      const defaultInterval = action === "buy_opened" ? state.license?.defaultInterval : undefined;
      track?.({ action, ...(defaultInterval ? { default_interval: defaultInterval } : {}) });
    },
    clearActionError: () =>
      setState((draft) => {
        draft.actionError = null;
      }),
  };
}

export type LicenseStore = ReturnType<typeof createLicenseStore>;
