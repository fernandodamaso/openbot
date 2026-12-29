import { Clock, Effect } from "effect";
import { NETWORK_FAILURE_TEXT } from "../acp-sign-in";
import { type AddressLookup, systemAddressLookup } from "../network-address";
import { usesProxy } from "../provider-drivers";

const PROBE_HOSTS = ["openbot.run", "github.com"] as const;
const PROBE_TIMEOUT = "5 seconds";
const DIRECT_CONNECTION = "DIRECT";
const WAIT_STEPS_MS = [5_000, 15_000, 30_000, 60_000] as const;
const WAIT_LIMIT_MS = 10 * 60_000;

export interface ConnectionCheck {
  readonly offline: (providerVariables: Readonly<Record<string, string>>) => Effect.Effect<boolean>;
  readonly waitUntilOnline: () => Effect.Effect<void>;
}

export function isOfflineDiagnostic(message: string): boolean {
  return (
    NETWORK_FAILURE_TEXT.test(message) ||
    /\b(?:ENETDOWN|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED)\b|\bnetwork is unreachable\b|\btemporary failure in name resolution\b|\bfailed to lookup address\b/iu.test(
      message,
    )
  );
}

export function connectionCheck(
  lookup: AddressLookup = systemAddressLookup,
  systemProxy: (url: string) => Effect.Effect<string> = () => Effect.succeed(DIRECT_CONNECTION),
): ConnectionCheck {
  const resolves = (host: string) =>
    lookup(host).pipe(
      Effect.map((addresses) => addresses.length > 0),
      Effect.timeoutOrElse({ duration: PROBE_TIMEOUT, orElse: () => Effect.succeed(false) }),
      Effect.orElseSucceed(() => false),
    );
  const lookupsFail = Effect.fn("ConnectionCheck.lookupsFail")(function* () {
    const answers = yield* Effect.forEach(PROBE_HOSTS, resolves, { concurrency: "unbounded" });
    return !answers.includes(true);
  });
  const offline = Effect.fn("ConnectionCheck.offline")(function* (providerVariables: Readonly<Record<string, string>>) {
    if (usesProxy({ ...process.env, ...providerVariables }) || !(yield* lookupsFail())) return false;
    const proxy = yield* systemProxy(`https://${PROBE_HOSTS[0]}/`).pipe(
      Effect.timeoutOrElse({ duration: PROBE_TIMEOUT, orElse: () => Effect.succeed(DIRECT_CONNECTION) }),
    );
    return proxy.trim() === DIRECT_CONNECTION;
  });
  const waitUntilOnline = Effect.fn("ConnectionCheck.waitUntilOnline")(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    for (
      let step = 0;
      (yield* Clock.currentTimeMillis) - startedAt < WAIT_LIMIT_MS && (yield* lookupsFail());
      step += 1
    )
      yield* Effect.sleep(WAIT_STEPS_MS[Math.min(step, WAIT_STEPS_MS.length - 1)] ?? WAIT_LIMIT_MS);
  });
  return { offline, waitUntilOnline };
}
