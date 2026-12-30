import {
  type LicenseCheckoutRequest,
  type LicensePlanRequest,
  type LicenseRenewalRequest,
  type LicenseSeatRequest,
  type LicenseState,
  type LicenseUsersRequest,
  type OrganizationRequest,
  parseLicenseCheckoutUrl,
  parseLicenseReminderClaim,
  parseLicenseState,
} from "@openbot/contracts/license";
import { Effect, type Layer } from "effect";
import {
  type AccountRequestClient,
  type AccountServiceFailure,
  AccountServicePlatform,
  decodeWith,
  jsonPost,
} from "./account-service-platform";

export class LicenseDesktopService {
  readonly #platform: Layer.Layer<AccountServicePlatform>;

  constructor(auth: AccountRequestClient, openExternal: (url: string) => Promise<void>) {
    this.#platform = AccountServicePlatform.layer(auth, openExternal);
  }

  getState(): Effect.Effect<LicenseState, AccountServiceFailure> {
    return readLicenseState().pipe(Effect.provide(this.#platform));
  }

  claimReminder(accountId: string): Effect.Effect<boolean, AccountServiceFailure> {
    return claimLicenseReminder(accountId).pipe(Effect.provide(this.#platform));
  }

  openCheckout(request: LicenseCheckoutRequest): Effect.Effect<void, AccountServiceFailure> {
    return openLicenseCheckout(request).pipe(Effect.provide(this.#platform));
  }

  setUsers(request: LicenseUsersRequest): Effect.Effect<LicenseState, AccountServiceFailure> {
    return postLicense("/v1/me/license/users", request).pipe(Effect.provide(this.#platform));
  }

  changeSeat(request: LicenseSeatRequest): Effect.Effect<LicenseState, AccountServiceFailure> {
    return postLicense("/v1/me/license/seats", request).pipe(Effect.provide(this.#platform));
  }

  renameOrganization(request: OrganizationRequest): Effect.Effect<LicenseState, AccountServiceFailure> {
    return postLicense("/v1/me/license/organization", request).pipe(Effect.provide(this.#platform));
  }

  changePlan(request: LicensePlanRequest): Effect.Effect<LicenseState, AccountServiceFailure> {
    return postLicense("/v1/me/license/plan", request).pipe(Effect.provide(this.#platform));
  }

  setRenewal(request: LicenseRenewalRequest): Effect.Effect<LicenseState, AccountServiceFailure> {
    return postLicense("/v1/me/license/renewal", request).pipe(Effect.provide(this.#platform));
  }
}

const readLicenseState = Effect.fn("LicenseDesktop.getState")(function* () {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/license/", { method: "GET" }, decodeLicenseState);
});

const claimLicenseReminder = Effect.fn("LicenseDesktop.claimReminder")(function* (accountId: string) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request(
    "/v1/me/license/reminder",
    jsonPost({ accountId }),
    decodeWith(parseLicenseReminderClaim, "error.billing.invalidResponse"),
  );
});

const openLicenseCheckout = Effect.fn("LicenseDesktop.openCheckout")(function* (request: LicenseCheckoutRequest) {
  const platform = yield* AccountServicePlatform;
  const url = yield* platform.request("/v1/me/license/checkout", jsonPost(request), decodeCheckoutUrl);
  yield* platform.openPage(url);
});

const postLicense = Effect.fn("LicenseDesktop.post")(function* (
  path: string,
  request: LicenseUsersRequest | LicenseSeatRequest | LicensePlanRequest | LicenseRenewalRequest | OrganizationRequest,
) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request(path, jsonPost(request), decodeLicenseState);
});

const decodeLicenseState = decodeWith(parseLicenseState, "error.billing.invalidResponse");
const decodeCheckoutUrl = decodeWith(parseLicenseCheckoutUrl, "error.billing.notStripePage");
