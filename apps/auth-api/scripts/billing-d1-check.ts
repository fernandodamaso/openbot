import { BILLING_D1 } from "../src/server/billing-d1-tables";
import { checkD1Split, type D1SplitCheckTarget, runD1SplitCheck } from "./d1-split-check";

export function checkBillingD1(target: D1SplitCheckTarget) {
  return checkD1Split({ name: "billing-d1-check", split: BILLING_D1, binding: "BILLING_DB" }, target);
}

if (import.meta.main) await runD1SplitCheck("billing-d1-check", checkBillingD1);
