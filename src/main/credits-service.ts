import { type CreditMediaCatalog, parseCreditMediaCatalog } from "@openbot/contracts/credit-media";
import {
  type CreditActivity,
  type CreditCheckoutRequest,
  type CreditRedeemRequest,
  type CreditRedeemResult,
  type CreditsState,
  type CreditTransferRequest,
  parseCreditActivity,
  parseCreditCheckoutUrl,
  parseCreditRedeemResult,
  parseCreditsState,
} from "@openbot/contracts/credits";
import { Effect, type Layer } from "effect";
import {
  type AccountRequestClient,
  type AccountServiceFailure,
  AccountServicePlatform,
  decodeWith,
  jsonPost,
} from "./account-service-platform";

export class CreditsDesktopService {
  readonly #platform: Layer.Layer<AccountServicePlatform>;

  constructor(auth: AccountRequestClient, openExternal: (url: string) => Promise<void>) {
    this.#platform = AccountServicePlatform.layer(auth, openExternal);
  }

  getState(): Effect.Effect<CreditsState, AccountServiceFailure> {
    return readCreditsState().pipe(Effect.provide(this.#platform));
  }

  getActivity(): Effect.Effect<CreditActivity, AccountServiceFailure> {
    return readCreditActivity().pipe(Effect.provide(this.#platform));
  }

  getCatalog(): Effect.Effect<CreditMediaCatalog, AccountServiceFailure> {
    return readCreditCatalog().pipe(Effect.provide(this.#platform));
  }

  openCheckout(request: CreditCheckoutRequest): Effect.Effect<void, AccountServiceFailure> {
    return openCreditCheckout(request).pipe(Effect.provide(this.#platform));
  }

  transfer(request: CreditTransferRequest): Effect.Effect<CreditsState, AccountServiceFailure> {
    return transferCredits(request).pipe(Effect.provide(this.#platform));
  }

  redeem(request: CreditRedeemRequest): Effect.Effect<CreditRedeemResult, AccountServiceFailure> {
    return redeemCreditCode(request).pipe(Effect.provide(this.#platform));
  }
}

const readCreditsState = Effect.fn("CreditsDesktop.getState")(function* () {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/credits/", { method: "GET" }, decodeCreditsState);
});

const readCreditActivity = Effect.fn("CreditsDesktop.getActivity")(function* () {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/credits/activity", { method: "GET" }, decodeCreditActivity);
});

const readCreditCatalog = Effect.fn("CreditsDesktop.getCatalog")(function* () {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/media/models", { method: "GET" }, decodeCreditCatalog);
});

const openCreditCheckout = Effect.fn("CreditsDesktop.openCheckout")(function* (request: CreditCheckoutRequest) {
  const platform = yield* AccountServicePlatform;
  const url = yield* platform.request("/v1/me/credits/checkout", jsonPost(request), decodeCheckoutUrl);
  yield* platform.openPage(url);
});

const transferCredits = Effect.fn("CreditsDesktop.transfer")(function* (request: CreditTransferRequest) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/credits/transfer", jsonPost(request), decodeCreditsState);
});

const redeemCreditCode = Effect.fn("CreditsDesktop.redeem")(function* (request: CreditRedeemRequest) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/credits/redeem", jsonPost(request), decodeCreditRedeemResult);
});

const decodeCreditsState = decodeWith(parseCreditsState, "error.billing.invalidResponse");
const decodeCreditRedeemResult = decodeWith(parseCreditRedeemResult, "error.billing.invalidResponse");
const decodeCreditActivity = decodeWith(parseCreditActivity, "error.billing.invalidResponse");
const decodeCreditCatalog = decodeWith(parseCreditMediaCatalog, "error.billing.invalidResponse");
const decodeCheckoutUrl = decodeWith(parseCreditCheckoutUrl, "error.billing.notStripePage");
