import { Effect } from "effect";
import { billingD1Mode } from "./billing-d1";
import { BILLING_D1 } from "./billing-d1-tables";
import { tickD1Split } from "./d1-split-copy";
import { positiveSetting } from "./d1-split-mode";
import { clearD1SplitTruthCache } from "./d1-split-route";
import type { WorkerBindings } from "./types";

export type BillingD1CopyBindings = Pick<WorkerBindings, "DB"> &
  Partial<Pick<WorkerBindings, "BILLING_DB" | "BILLING_D1_MODE" | "BILLING_D1_BACKFILL_ROWS" | "CF_VERSION_METADATA">>;

const DEFAULT_BACKFILL_ROWS = 400;

export const tickBillingD1 = Effect.fn("BillingD1.tick")(function* (bindings: BillingD1CopyBindings, now: number) {
  const mode = billingD1Mode(bindings);
  const clearShared = () =>
    clearD1SplitTruthCache(bindings.BILLING_DB, "billing", bindings.CF_VERSION_METADATA?.id, mode);
  return yield* tickD1Split(
    BILLING_D1,
    {
      main: bindings.DB,
      split: bindings.BILLING_DB,
      mode,
      backfillRows: positiveSetting(bindings.BILLING_D1_BACKFILL_ROWS, DEFAULT_BACKFILL_ROWS),
    },
    now,
  ).pipe(
    Effect.tap((result) => (result?.step === "cutover" || result?.step === "rollback" ? clearShared() : Effect.void)),
    Effect.tapError(() => clearShared()),
  );
});
