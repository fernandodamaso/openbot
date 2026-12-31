import type { EmailErrorCode } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Result, type Scope } from "effect";
import type { EmailArrivalDelivery, EmailArrivalMail, EmailError } from "./email-operations";
import type { EmailArrival } from "./email-watcher";

const logger = createOpenBotLogger("email");
const RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
const TEMPORARY_ERRORS: ReadonlySet<EmailErrorCode> = new Set(["network", "timeout", "server", "busy"]);

export interface ArrivalReads extends EmailArrivalDelivery {
  read(arrival: EmailArrival, again: boolean): Effect.Effect<EmailArrivalMail | null, EmailError>;
  background: Scope.Scope;
  retryDelaysMs?: readonly number[];
}

export function receiveArrivals(arrivals: readonly EmailArrival[], reads: ArrivalReads): Effect.Effect<void> {
  const delays = reads.retryDelaysMs ?? RETRY_DELAYS_MS;
  const receive = (arrival: EmailArrival, retries: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (!reads.wanted(arrival)) return;
      const result = yield* Effect.result(reads.read(arrival, retries > 0));
      if (Result.isSuccess(result) && result.success) {
        if (retries > 0) logger.info("OpenBot read a new email for the workflows after more tries.", { retries });
        return yield* reads.deliver(arrival, result.success);
      }
      const code = Result.isFailure(result) ? result.failure.code : null;
      const delay = code === null || TEMPORARY_ERRORS.has(code) ? delays[retries] : undefined;
      const reason = code ?? "not-found";
      if (delay === undefined) {
        logger.warn("OpenBot could not read a new email for the workflows.", { reason, retries });
        return;
      }
      if (retries === 0) logger.warn("OpenBot could not read a new email yet, and tries again.", { reason });
      yield* Effect.forkIn(Effect.andThen(Effect.sleep(delay), receive(arrival, retries + 1)), reads.background);
    });
  return Effect.forEach(arrivals, (arrival) => receive(arrival, 0), { discard: true });
}
