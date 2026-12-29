import {
  type BillingPaymentDue,
  type BillingPlanChangePreview,
  type BillingPlanChangeRequest,
  type BillingPlanMoveRequest,
  type BillingPortalRequest,
  type BillingState,
  type BillingStorageRequest,
  parseBillingPaymentDue,
  parseBillingPlanChangePreview,
  parseBillingSessionUrl,
  parseBillingState,
} from "@openbot/contracts/billing";
import {
  type BillingDetails,
  type BillingDetailsRequest,
  parseBillingDetails,
} from "@openbot/contracts/billing-details";
import { Effect, type Layer } from "effect";
import {
  type AccountRequestClient,
  type AccountServiceFailure,
  AccountServicePlatform,
  decodeWith,
  jsonPost,
} from "./account-service-platform";

export class BillingDesktopService {
  readonly #platform: Layer.Layer<AccountServicePlatform>;

  constructor(auth: AccountRequestClient, openExternal: (url: string) => Promise<void>) {
    this.#platform = AccountServicePlatform.layer(auth, openExternal);
  }

  getState(): Effect.Effect<BillingState, AccountServiceFailure> {
    return readBillingState().pipe(Effect.provide(this.#platform));
  }

  getPaymentDue(): Effect.Effect<BillingPaymentDue, AccountServiceFailure> {
    return readBillingPaymentDue().pipe(Effect.provide(this.#platform));
  }

  openPortal(request: BillingPortalRequest): Effect.Effect<void, AccountServiceFailure> {
    return openBillingPortal(request).pipe(Effect.provide(this.#platform));
  }

  buyStorage(request: BillingStorageRequest): Effect.Effect<BillingState, AccountServiceFailure> {
    return buyBillingStorage(request).pipe(Effect.provide(this.#platform));
  }

  previewPlanChange(request: BillingPlanChangeRequest): Effect.Effect<BillingPlanChangePreview, AccountServiceFailure> {
    return previewBillingPlanChange(request).pipe(Effect.provide(this.#platform));
  }

  changePlan(request: BillingPlanChangeRequest): Effect.Effect<BillingState, AccountServiceFailure> {
    return changeBillingPlan(request).pipe(Effect.provide(this.#platform));
  }

  requestPlanMove(request: BillingPlanMoveRequest): Effect.Effect<BillingState, AccountServiceFailure> {
    return requestBillingPlanMove(request).pipe(Effect.provide(this.#platform));
  }

  getDetails(): Effect.Effect<BillingDetails, AccountServiceFailure> {
    return readBillingDetails().pipe(Effect.provide(this.#platform));
  }

  setDetails(request: BillingDetailsRequest): Effect.Effect<BillingDetails, AccountServiceFailure> {
    return saveBillingDetails(request).pipe(Effect.provide(this.#platform));
  }
}

const readBillingState = Effect.fn("BillingDesktop.getState")(function* () {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/billing/", { method: "GET" }, decodeBillingState);
});

const readBillingPaymentDue = Effect.fn("BillingDesktop.getPaymentDue")(function* () {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/billing/payment-due", { method: "GET" }, decodeBillingPaymentDue);
});

const openBillingPortal = Effect.fn("BillingDesktop.openPortal")(function* (request: BillingPortalRequest) {
  const platform = yield* AccountServicePlatform;
  const url = yield* platform.request("/v1/me/billing/portal", jsonPost(request), decodeSessionUrl);
  yield* platform.openPage(url);
});

const buyBillingStorage = Effect.fn("BillingDesktop.buyStorage")(function* (request: BillingStorageRequest) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/billing/storage", jsonPost(request), decodeBillingState);
});

const previewBillingPlanChange = Effect.fn("BillingDesktop.previewPlanChange")(function* (
  request: BillingPlanChangeRequest,
) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/billing/plan/preview", jsonPost(request), decodePlanChangePreview);
});

const changeBillingPlan = Effect.fn("BillingDesktop.changePlan")(function* (request: BillingPlanChangeRequest) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/billing/plan/", jsonPost(request), decodeBillingState);
});

const requestBillingPlanMove = Effect.fn("BillingDesktop.requestPlanMove")(function* (request: BillingPlanMoveRequest) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/billing/plan/move", jsonPost(request), decodeBillingState);
});

const BILLING_DETAILS_SAVE_TIMEOUT_MS = 30_000;

const readBillingDetails = Effect.fn("BillingDesktop.getDetails")(function* () {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request("/v1/me/billing/details", { method: "GET" }, decodeBillingDetails);
});

const saveBillingDetails = Effect.fn("BillingDesktop.setDetails")(function* (request: BillingDetailsRequest) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request(
    "/v1/me/billing/details",
    { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) },
    decodeBillingDetails,
    BILLING_DETAILS_SAVE_TIMEOUT_MS,
  );
});

const decodeBillingDetails = decodeWith(parseBillingDetails, "error.billing.invalidResponse");
const decodeBillingState = decodeWith(parseBillingState, "error.billing.invalidResponse");
const decodeBillingPaymentDue = decodeWith(parseBillingPaymentDue, "error.billing.invalidResponse");
const decodePlanChangePreview = decodeWith(parseBillingPlanChangePreview, "error.billing.invalidResponse");
const decodeSessionUrl = decodeWith(parseBillingSessionUrl, "error.billing.notStripePage");
