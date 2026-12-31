import { accountBookmarkHeaders, rememberAccountBookmark } from "@openbot/team-client/account-bookmark";
import { Context, Effect, Layer, Schema } from "effect";
import { causeHelpers } from "../backend/effect-boundary";
import { TRANSIENT_NETWORK_CODES } from "./transient-network-codes";

export class CentralAuthOperationError extends Schema.TaggedError<CentralAuthOperationError>()(
  "CentralAuthOperationError",
  {
    cause: Schema.Defect(),
  },
) {}

export function hasAuthCode(failure: { readonly cause: unknown }, code: string): boolean {
  const { cause } = failure;
  return cause instanceof Error && "code" in cause && cause.code === code;
}

type AuthOutage = "no_answer" | "rate_limited" | null;

export function authOutage(failure: { readonly cause: unknown }): AuthOutage {
  for (
    let current = failure.cause, depth = 0;
    current instanceof Error && depth < 6;
    current = current.cause, depth++
  ) {
    if ("status" in current && typeof current.status === "number") {
      if (current.status === 429) return "rate_limited";
      return current.status >= 500 ? "no_answer" : null;
    }
    if (current.name === "TimeoutError") return "no_answer";
    const code = "code" in current ? current.code : undefined;
    if (typeof code === "string" && (TRANSIENT_NETWORK_CODES.has(code) || code === "ERR_NETWORK_IO_SUSPENDED"))
      return "no_answer";
  }
  return null;
}

export const { io: authCall, sync: authDecode } = causeHelpers(CentralAuthOperationError);

export class CentralAuthTransport extends Context.Service<
  CentralAuthTransport,
  {
    fetch(input: string | URL | Request, init?: RequestInit): Effect.Effect<Response, CentralAuthOperationError>;
  }
>()("openbot/main/CentralAuthTransport") {
  static layer(fetcher: (input: string | URL | Request, init?: RequestInit) => Promise<Response>) {
    return Layer.succeed(
      CentralAuthTransport,
      CentralAuthTransport.of({
        fetch: (input, init) =>
          Effect.tryPromise({
            try: (signal) =>
              fetcher(input, {
                ...init,
                ...accountBookmarkInit(input, init),
                signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
              }).then((response) => {
                if (!(input instanceof Request)) rememberAccountBookmark(input, response);
                return response;
              }),
            catch: (cause) => new CentralAuthOperationError({ cause }),
          }),
      }),
    );
  }
}

function accountBookmarkInit(
  input: string | URL | Request,
  init: RequestInit | undefined,
): Pick<RequestInit, "headers"> {
  if (input instanceof Request) return {};
  const bookmark = Object.entries(accountBookmarkHeaders(input));
  if (bookmark.length === 0) return {};
  const headers = new Headers(init?.headers);
  for (const [name, value] of bookmark) headers.set(name, value);
  return { headers };
}
