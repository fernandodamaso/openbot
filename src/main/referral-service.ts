import { parseReferralState, type ReferralPageRequest, type ReferralState } from "@openbot/contracts/referral";
import { Effect, type Layer } from "effect";
import {
  type AccountRequestClient,
  type AccountServiceFailure,
  AccountServicePlatform,
  decodeWith,
} from "./account-service-platform";

export class ReferralDesktopService {
  readonly #platform: Layer.Layer<AccountServicePlatform>;

  constructor(auth: AccountRequestClient, openExternal: (url: string) => Promise<void>) {
    this.#platform = AccountServicePlatform.layer(auth, openExternal);
  }

  getState(request: ReferralPageRequest): Effect.Effect<ReferralState, AccountServiceFailure> {
    return readReferralState(request).pipe(Effect.provide(this.#platform));
  }
}

const readReferralState = Effect.fn("ReferralDesktop.getState")(function* (request: ReferralPageRequest) {
  const platform = yield* AccountServicePlatform;
  return yield* platform.request(referralPath(request), { method: "GET" }, decodeReferralState);
});

function referralPath(request: ReferralPageRequest): string {
  const query = new URLSearchParams({ filter: request.filter, page: String(request.page) });
  return `/v1/me/referrals?${query.toString()}`;
}

const decodeReferralState = decodeWith(parseReferralState, "error.billing.invalidResponse");
