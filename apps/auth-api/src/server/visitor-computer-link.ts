import { FIRST_TOUCH_CAMPAIGN_FIELDS, FIRST_TOUCH_CAMPAIGN_VALUE } from "@openbot/contracts/first-touch";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Schema } from "effect";
import { AUDIENCE_SLUGS } from "../lib/audience-paths";
import {
  AuthOperationError,
  AuthServiceError,
  emailDeliveryFailure,
  ensureMailDomain,
  isEmailDeliveryFailure,
  normalizeEmail,
} from "./auth-service";
import { sha256 } from "./crypto";
import type { D1AuthRepository } from "./d1-auth-repository";
import type { AudienceLinkEmailInput } from "./email-templates";
import type { MailDomainCheck } from "./mail-domain";
import type { MailGuard } from "./mail-guard";
import { AMBIGUOUS_DELIVERY_ERRORS } from "./smtp-email-delivery";
import { SOURCE_IP_RETRY_AFTER_SECONDS, type SourceIpAllowance } from "./source-ip-rate-limit";
import type { AudienceLinkEmailDelivery } from "./types";

export interface VisitorComputerLinkServices {
  repository: Pick<D1AuthRepository, "incrementRateLimit">;
  mailGuard: Pick<MailGuard, "admitComputerLink" | "releaseComputerLink">;
  receivesMail: MailDomainCheck;
  now: () => number;
  allowSourceIp: SourceIpAllowance;
  delivery: () => AudienceLinkEmailDelivery | null;
}

const LinkRequest = Schema.Struct({
  email: Schema.String,
  audience: Schema.Literals(AUDIENCE_SLUGS),
  utm: Schema.optional(Schema.Unknown),
});

const RATE_WINDOW_MS = 15 * 60_000;
const SOURCE_IP_LIMIT = 10;
const TOTAL_LIMIT = 60;

export const sendVisitorComputerLink = Effect.fn("VisitorComputerLink.send")(function* (
  services: VisitorComputerLinkServices,
  input: DynamicRecord,
  sourceIp: string,
) {
  if (!(yield* services.allowSourceIp(`visitor-link:ip:${sourceIp}`))) {
    return yield* linkRateLimited(SOURCE_IP_RETRY_AFTER_SECONDS);
  }
  const invalid = () => new AuthServiceError(400, "invalid_computer_link", "The request is invalid.");
  const body = yield* Schema.decodeUnknownEffect(LinkRequest)(input).pipe(Effect.mapError(invalid));
  const email = yield* Effect.try({
    try: () => normalizeEmail(body.email),
    catch: (error) => (error instanceof AuthServiceError ? error : invalid()),
  });

  const now = services.now();
  const windowStart = Math.floor(now / RATE_WINDOW_MS) * RATE_WINDOW_MS;
  const countRequest = Effect.fnUntraced(function* (key: string, limit: number) {
    const result = yield* services.repository.incrementRateLimit(yield* sha256(key), windowStart, limit);
    if (!result.allowed) {
      return yield* linkRateLimited(Math.max(1, Math.ceil((windowStart + RATE_WINDOW_MS - now) / 1_000)));
    }
  });
  yield* countRequest(`visitor-link:ip:${sourceIp}`, SOURCE_IP_LIMIT);
  yield* ensureMailDomain(services, email);

  const delivery = services.delivery();
  if (!delivery) {
    return yield* new AuthServiceError(
      503,
      "email_delivery_not_configured",
      sourceText("error.auth.computerLinkUnavailable"),
    );
  }
  const admission = yield* services.mailGuard.admitComputerLink(email, now);
  if (admission.kind === "daily_limit") return yield* linkRateLimited(admission.retryAfterSeconds);
  yield* countRequest("visitor-link:all", TOTAL_LIMIT).pipe(
    Effect.tapError(() => services.mailGuard.releaseComputerLink(email, now)),
  );
  if (admission.kind === "suppressed") return;
  yield* delivery.send({ email, audience: body.audience, campaign: linkCampaign(body.utm) }).pipe(
    Effect.tapError((error) =>
      isEmailDeliveryFailure(error) && AMBIGUOUS_DELIVERY_ERRORS.has(error.message)
        ? Effect.void
        : services.mailGuard.releaseComputerLink(email, now),
    ),
    Effect.mapError((error) =>
      isEmailDeliveryFailure(error)
        ? emailDeliveryFailure(error.message, sourceText("error.auth.computerLinkFailed"))
        : new AuthOperationError({ message: "Account operation failed." }),
    ),
  );
});

function linkCampaign(value: unknown): AudienceLinkEmailInput["campaign"] {
  const campaign: AudienceLinkEmailInput["campaign"] = {};
  if (!isDynamicRecord(value)) return campaign;
  for (const field of FIRST_TOUCH_CAMPAIGN_FIELDS) {
    const entry = value[field];
    if (isString(entry) && FIRST_TOUCH_CAMPAIGN_VALUE.test(entry)) campaign[field] = entry;
  }
  return campaign;
}

function linkRateLimited(retryAfterSeconds: number): AuthServiceError {
  return new AuthServiceError(429, "rate_limited", sourceText("error.auth.computerLinkLimit"), retryAfterSeconds);
}
