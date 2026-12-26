import { APPS_D1 } from "../src/server/apps-d1-tables";
import { checkD1Split, type D1SplitCheckTarget, runD1SplitCheck } from "./d1-split-check";

export function checkAppsD1(target: D1SplitCheckTarget) {
  return checkD1Split({ name: "apps-d1-check", split: APPS_D1, binding: "APPS_DB" }, target);
}

if (import.meta.main) await runD1SplitCheck("apps-d1-check", checkAppsD1);
