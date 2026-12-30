import { BILLING_D1, billingD1QueryTables } from "./billing-d1-tables";
import { type D1SplitMode, d1SplitMain, d1SplitMode } from "./d1-split-mode";
import { d1SplitReadsDatabase } from "./d1-split-reads";
import { routedD1Split } from "./d1-split-route";
import type { WorkerBindings } from "./types";

export type BillingD1ModeBindings = Partial<
  Pick<
    WorkerBindings,
    "BILLING_DB" | "BILLING_D1_MODE" | "BILLING_D1_COMPARE_SAMPLE" | "BILLING_D1_REPLICA_READS" | "CF_VERSION_METADATA"
  >
>;

export function billingD1Mode(bindings: BillingD1ModeBindings): D1SplitMode {
  return d1SplitMode(bindings.BILLING_DB, bindings.BILLING_D1_MODE);
}

export function billingD1(bindings: Pick<WorkerBindings, "DB"> & BillingD1ModeBindings): D1Database {
  if (!bindings.BILLING_DB) return bindings.DB;
  const mode = billingD1Mode(bindings);
  const main = d1SplitMain(
    "billing",
    billingD1QueryTables,
    mode,
    bindings.DB,
    bindings.BILLING_DB,
    bindings.BILLING_D1_COMPARE_SAMPLE,
  );
  return routedD1Split("billing", main, bindings.BILLING_DB, mode, bindings.CF_VERSION_METADATA?.id);
}

export function billingD1Reads(bindings: Pick<WorkerBindings, "DB"> & BillingD1ModeBindings): D1Database | null {
  if (billingD1Mode(bindings) !== "read" || !bindings.BILLING_DB) return null;
  return d1SplitReadsDatabase(
    BILLING_D1,
    bindings.BILLING_DB,
    billingD1(bindings),
    bindings.BILLING_D1_REPLICA_READS?.trim() === "on",
  );
}
