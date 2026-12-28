import { sourceText } from "@openbot/i18n/source";
import { Context, Effect, Layer, Schema } from "effect";
import type { CentralAuthOperationError } from "./central-auth-effects";

export interface AccountRequestClient {
  requestAuthorized<T>(
    path: string,
    init: RequestInit,
    decoder: (value: unknown) => T,
    timeoutMs?: number,
  ): Effect.Effect<T, CentralAuthOperationError>;
}

export function jsonPost(body: object): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function decodeWith<T>(
  parse: (value: unknown) => T | null,
  key:
    | "error.billing.detailsInvalid"
    | "error.billing.invalidRequest"
    | "error.billing.invalidResponse"
    | "error.billing.notStripePage"
    | "error.auth.invalidHostedServer"
    | "error.auth.invalidServerClaim"
    | "error.workflow.mediaFailed",
): (value: unknown) => T {
  return (value) => {
    const parsed = parse(value);
    if (parsed === null) throw new Error(sourceText(key));
    return parsed;
  };
}

class AccountRequestFailure extends Schema.TaggedError<AccountRequestFailure>()("AccountRequestFailure", {
  cause: Schema.Defect(),
}) {}

class AccountServiceTimeoutError extends Error {
  readonly reference = "auth/timeout";
}

function isRequestTimeout(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === "TimeoutError";
}

function toAccountRequestFailure<A, R>(
  request: Effect.Effect<A, { readonly cause: unknown }, R>,
): Effect.Effect<A, AccountRequestFailure, R> {
  return Effect.mapError(
    request,
    ({ cause }) =>
      new AccountRequestFailure({
        cause: isRequestTimeout(cause)
          ? new AccountServiceTimeoutError(sourceText("error.auth.serviceTimeout"), { cause })
          : cause,
      }),
  );
}

class AccountPageFailure extends Schema.TaggedError<AccountPageFailure>()("AccountPageFailure", {
  cause: Schema.Defect(),
}) {}
export type AccountServiceFailure = AccountRequestFailure | AccountPageFailure;

export class AccountServicePlatform extends Context.Service<
  AccountServicePlatform,
  {
    request<T>(
      path: string,
      init: RequestInit,
      decode: (value: unknown) => T,
      timeoutMs?: number,
    ): Effect.Effect<T, AccountRequestFailure>;
    openPage(url: string): Effect.Effect<void, AccountPageFailure>;
  }
>()("openbot/main/AccountServicePlatform") {
  static layer(auth: AccountRequestClient, openExternal: (url: string) => Promise<void>) {
    return Layer.succeed(
      AccountServicePlatform,
      AccountServicePlatform.of({
        request: <T>(path: string, init: RequestInit, decode: (value: unknown) => T, timeoutMs?: number) =>
          auth.requestAuthorized(path, init, decode, timeoutMs).pipe(toAccountRequestFailure),
        openPage: (url) =>
          Effect.tryPromise({ try: () => openExternal(url), catch: (cause) => new AccountPageFailure({ cause }) }),
      }),
    );
  }
}
