import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import {
  AuthOperationError,
  type AuthService,
  AuthServiceError,
  emailDeliveryFailure,
  isEmailDeliveryFailure,
} from "./auth-service";
import { AMBIGUOUS_DELIVERY_ERRORS } from "./smtp-email-delivery";
import type { AuthUser, ComputerLinkEmailDelivery } from "./types";

export interface ComputerLinkEmailServices {
  auth: Pick<AuthService, "admitComputerLinkEmail" | "releaseComputerLinkEmail">;
  delivery: () => ComputerLinkEmailDelivery | null;
}

export const sendComputerLinkEmail = Effect.fn("ComputerLinkEmail.send")(function* (
  services: ComputerLinkEmailServices,
  user: Pick<AuthUser, "id" | "email">,
  sourceIp: string,
) {
  const failed = () => new AuthOperationError({ message: "Account operation failed." });
  const delivery = services.delivery();
  if (!delivery) {
    return yield* new AuthServiceError(
      503,
      "email_delivery_not_configured",
      sourceText("error.auth.computerLinkUnavailable"),
    );
  }
  yield* services.auth
    .admitComputerLinkEmail(user, sourceIp)
    .pipe(Effect.mapError((error) => (error instanceof AuthServiceError ? error : failed())));
  yield* delivery.send(user.email).pipe(
    Effect.tapError((error) =>
      isEmailDeliveryFailure(error) && AMBIGUOUS_DELIVERY_ERRORS.has(error.message)
        ? Effect.void
        : services.auth.releaseComputerLinkEmail(user.email).pipe(Effect.ignore),
    ),
    Effect.mapError((error) =>
      isEmailDeliveryFailure(error)
        ? emailDeliveryFailure(error.message, sourceText("error.auth.computerLinkFailed"))
        : failed(),
    ),
  );
});
