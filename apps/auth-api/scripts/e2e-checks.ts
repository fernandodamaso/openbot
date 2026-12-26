import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface Check {
  readonly name: string;
  readonly passed: boolean;
  readonly detail?: unknown;
}

export function createChecks(prefix = "") {
  const checks: Check[] = [];
  const check = (name: string, passed: boolean, detail?: unknown): void => {
    checks.push({ name: `${prefix}${name}`, passed, ...(detail === undefined ? {} : { detail }) });
    console.log(`${passed ? "PASS" : "FAIL"} ${prefix}${name}`);
  };
  return { checks, check };
}

export async function reportChecks(
  out: string,
  checks: readonly Check[],
  { completed = true, failure, fields = {} }: { completed?: boolean; failure?: unknown; fields?: object } = {},
): Promise<boolean> {
  const failed = checks.filter((entry) => !entry.passed);
  const threw = failure !== undefined && failure !== null;
  const passed = completed && !threw && checks.length > 0 && failed.length === 0;
  const report = {
    passed,
    ...(threw ? { failure: failure instanceof Error ? failure.stack : String(failure) } : {}),
    ...fields,
    checks,
  };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  if (failed.length > 0) console.error(JSON.stringify(failed, null, 2));
  if (threw) console.error(String(failure));
  console.log(`Report: ${join(out, "report.json")}`);
  return passed;
}
