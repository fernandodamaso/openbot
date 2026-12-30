import type { LicenseDesktopApi } from "@openbot/contracts/ipc";
import {
  LICENSE_INCLUDED_USERS,
  type LicensePlan,
  type LicenseState,
  type LicenseUser,
  licenseMonthlyAmount,
  licensePlanOf,
} from "@openbot/contracts/license";
import { sourceText } from "@openbot/i18n/source";

const DAY = 24 * 60 * 60_000;

export function previewLicenseUsers(): LicenseUser[] {
  return [
    { name: "Ana Kowalska", email: "ana@example.com", servers: [], owner: true },
    { name: null, email: "jan@example.com", servers: [], owner: false },
    { name: null, email: "maria.silva@example.com", servers: [], owner: false },
    { name: null, email: "kenji@example.com", servers: [], owner: false },
  ];
}

export function createMockLicense(initial: Partial<LicenseState> = {}): LicenseDesktopApi {
  const hasLicense = initial.license !== undefined && initial.license !== null;
  const defaultUsers = hasLicense ? previewLicenseUsers() : [];
  const owner = previewLicenseUsers()[0];
  const reminderAccounts = new Set<string>();
  const state: LicenseState = {
    available: true,
    currency: "eur",
    license: null,
    used: Math.max(1, (initial.users ?? defaultUsers).length),
    users: defaultUsers,
    coveredBy: [],
    licensed: hasLicense,
    ...(hasLicense && initial.license?.tier === "team" ? { organization: "Ana Kowalska" } : {}),
    ...initial,
  };
  const refreshLicensed = () => {
    const ownerSeated = owner ? state.users.some((user) => user.email === owner.email) : false;
    state.licensed = (state.license !== null && ownerSeated) || state.coveredBy.length > 0;
  };
  return {
    getState: async () => structuredClone(state),
    claimReminder: async (accountId) => {
      if (reminderAccounts.has(accountId)) return false;
      reminderAccounts.add(accountId);
      return true;
    },
    openCheckout: async (request) => {
      if (request.users < state.used) throw new Error(sourceText("error.billing.licenseUsersInUse"));
      const plan: LicensePlan = {
        tier: request.tier ?? "team",
        interval: request.interval ?? "month",
        bundle: state.bundle ?? false,
      };
      state.license = {
        subscriptionId: "sub_preview_license",
        users: request.users,
        currency: request.currency,
        amount: licenseMonthlyAmount(plan, request.users, request.currency),
        ...plan,
        status: state.trialEnd === undefined ? "active" : "trialing",
        currentPeriodEnd: state.trialEnd ?? Date.now() + (plan.interval === "year" ? 365 : 30) * DAY,
        cancelAtPeriodEnd: false,
      };
      if (state.users.length === 0 && owner) {
        state.users = [{ ...owner }];
        state.used = 1;
      }
      if (plan.tier === "team") state.organization ??= owner?.name ?? "Ana Kowalska";
      else delete state.organization;
      refreshLicensed();
    },
    setUsers: async (request) => {
      const license = state.license;
      if (!license) throw new Error(sourceText("error.billing.noLicense"));
      if (licensePlanOf(license).tier !== "team") throw new Error(sourceText("error.billing.licenseOneUser"));
      if (request.users < Math.max(LICENSE_INCLUDED_USERS, state.used)) {
        throw new Error(sourceText("error.billing.licenseUsersInUse"));
      }
      license.users = request.users;
      license.amount = licenseMonthlyAmount(licensePlanOf(license), request.users, license.currency);
      return structuredClone(state);
    },
    changeSeat: async (request) => {
      if (request.ownerEmail) {
        const managed = state.coveredBy.find((entry) => entry.ownerEmail === request.ownerEmail)?.managed;
        if (!managed) throw new Error(sourceText("error.billing.organizationManagersOnly"));
        if (request.action === "make_admin" || request.action === "make_member") {
          throw new Error(sourceText("error.billing.organizationOwnerOnly"));
        }
        const existing = managed.users.find((user) => user.email === request.email);
        if (request.action === "remove") {
          if (existing?.owner || existing?.role === "admin") {
            throw new Error(sourceText("error.billing.organizationOwnerOnly"));
          }
          managed.users = managed.users.filter((user) => user.email !== request.email);
        } else if (!existing) {
          if (managed.users.length >= managed.licenses) {
            throw new Error(sourceText("error.remote.organizationLicensesFull"));
          }
          managed.users = [...managed.users, { name: null, email: request.email, servers: [], owner: false }];
        }
        return structuredClone(state);
      }
      const license = state.license;
      if (!license) throw new Error(sourceText("error.billing.noLicense"));
      if (request.action === "make_admin" || request.action === "make_member") {
        const role = request.action === "make_admin" ? "admin" : "member";
        state.users = state.users.map((user) => (user.email === request.email ? { ...user, role } : user));
        return structuredClone(state);
      }
      const existing = state.users.find((user) => user.email === request.email);
      if (request.action === "assign") {
        if (!existing) {
          if (state.users.length >= license.users) throw new Error(sourceText("error.billing.licenseSeatsFull"));
          const isOwnerEmail = owner?.email === request.email;
          state.users = [
            ...state.users,
            isOwnerEmail && owner ? { ...owner } : { name: null, email: request.email, servers: [], owner: false },
          ];
        }
      } else {
        state.users = state.users.filter((user) => user.email !== request.email);
      }
      state.used = Math.max(1, state.users.length);
      refreshLicensed();
      return structuredClone(state);
    },
    renameOrganization: async (request) => {
      if (!state.license || licensePlanOf(state.license).tier !== "team") {
        throw new Error(sourceText("error.billing.noLicense"));
      }
      state.organization = request.name;
      return structuredClone(state);
    },
    changePlan: async (request) => {
      const license = state.license;
      if (!license) throw new Error(sourceText("error.billing.noLicense"));
      const from = licensePlanOf(license);
      if (from.tier === "team" && !(from.interval === "month" && request.interval === "year")) {
        throw new Error(sourceText("error.billing.licensePlanChange"));
      }
      if (request.users < Math.max(LICENSE_INCLUDED_USERS, state.used)) {
        throw new Error(sourceText("error.billing.licenseUsersInUse"));
      }
      const plan: LicensePlan = { tier: "team", interval: request.interval, bundle: from.bundle };
      Object.assign(license, {
        ...plan,
        users: request.users,
        amount: licenseMonthlyAmount(plan, request.users, license.currency),
        currentPeriodEnd: request.interval === from.interval ? license.currentPeriodEnd : Date.now() + 365 * DAY,
      });
      state.organization ??= owner?.name ?? "Ana Kowalska";
      return structuredClone(state);
    },
    setRenewal: async (request) => {
      if (!state.license) throw new Error(sourceText("error.billing.noLicense"));
      state.license.cancelAtPeriodEnd = request.cancel;
      return structuredClone(state);
    },
  };
}
