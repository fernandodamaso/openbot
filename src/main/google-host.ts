import { sourceText } from "@openbot/i18n/source";
import { Effect, Result, Semaphore } from "effect";
import { GoogleRenewalUnavailable } from "../backend/google-mcp-sign-in";
import { authOutage, type CentralAuthOperationError, hasAuthCode } from "./central-auth-effects";
import { TeamStoreError } from "./team-store";

interface GoogleHostTicket {
  ticket: string;
  signalUrl: string;
}

export interface GoogleHost {
  prepare: () => Effect.Effect<void, Error>;
  ticket: (signal: AbortSignal) => Promise<GoogleHostTicket>;
}

export interface GoogleHostOptions {
  hostId: () => string | null;
  credential: (hostId: string) => string | null;
  signedIn: () => boolean;
  localServerDeleted: boolean;
  register: () => Effect.Effect<void, { readonly cause: unknown }>;
  issueTicket: (hostId: string) => Effect.Effect<GoogleHostTicket, CentralAuthOperationError>;
  warn: (message: string, cause: unknown) => void;
}

function lastingRefusal(failure: { readonly cause: unknown }): Error | null {
  if (hasAuthCode(failure, "host_removed")) return new Error(sourceText("error.backend.googleSignInHostRemoved"));
  if (hasAuthCode(failure, "host_owner_mismatch"))
    return new Error(sourceText("error.backend.googleSignInOtherAccount"));
  return failure.cause instanceof TeamStoreError ? new Error(failure.cause.message) : null;
}

export function googleHost(options: GoogleHostOptions): GoogleHost {
  const lock = Semaphore.makeUnsafe(1);
  const registeredHost = () => {
    const hostId = options.hostId();
    const credential = hostId === null ? null : options.credential(hostId);
    return hostId === null || credential === null ? null : { hostId, credential };
  };
  const refusal = () =>
    new Error(
      sourceText(
        options.signedIn() || registeredHost()
          ? "error.backend.googleSignInUnavailable"
          : "error.backend.googleSignInNeedsAccount",
      ),
    );

  const outageOrRefusal = (failure: { readonly cause: unknown }) => {
    const outage = registeredHost() || options.signedIn() ? authOutage(failure) : null;
    return outage === null
      ? refusal()
      : new GoogleRenewalUnavailable(sourceText("error.backend.googleSignInUnavailable"), outage !== "rate_limited");
  };

  const setUp = Effect.fn("GoogleSignIn.setUpHost")(
    function* (refusedCredential: string | null) {
      const current = registeredHost();
      if (current && current.credential !== refusedCredential) return current;
      if (!options.signedIn()) return yield* Effect.fail(refusal());
      if (options.localServerDeleted)
        return yield* Effect.fail(new Error(sourceText("error.backend.googleSignInServerDeleted")));
      const registration = yield* Effect.result(options.register());
      if (Result.isFailure(registration)) {
        options.warn("This host could not be registered for the Google sign-in.", registration.failure.cause);
        const lasting = options.signedIn() ? lastingRefusal(registration.failure) : null;
        return yield* Effect.fail(lasting ?? outageOrRefusal(registration.failure));
      }
      const registered = registeredHost();
      if (!registered) return yield* Effect.fail(refusal());
      return registered;
    },
    (operation) => lock.withPermit(Effect.uninterruptible(operation)),
  );

  const issueTicket = Effect.fn("GoogleSignIn.issueTicket")(function* () {
    const host = yield* setUp(null);
    let issued = yield* Effect.result(options.issueTicket(host.hostId));
    if (Result.isFailure(issued) && hasAuthCode(issued.failure, "host_unauthorized")) {
      const replaced = yield* setUp(host.credential);
      issued = yield* Effect.result(options.issueTicket(replaced.hostId));
    }
    if (Result.isSuccess(issued)) return issued.success;
    options.warn("The host ticket for the Google sign-in is not available.", issued.failure.cause);
    return yield* Effect.fail(outageOrRefusal(issued.failure));
  });

  return {
    prepare: () => Effect.asVoid(issueTicket()),
    ticket: (signal) => Effect.runPromise(issueTicket(), { signal }),
  };
}
