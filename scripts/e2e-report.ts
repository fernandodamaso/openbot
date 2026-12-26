import assert from "node:assert/strict";
import { join } from "node:path";

export interface E2eStep {
  name: string;
  passed: boolean;
  detail?: unknown;
  error?: string;
}

export interface E2eCheck {
  name: string;
  passed: boolean;
  detail?: unknown;
}

export interface EvidenceStep {
  name: string;
  evidence: unknown;
}

export interface ResultStep {
  step: string;
  result: unknown;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function withinDeadline<T>(run: () => Promise<T>, deadlineMs: number): Promise<T> {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error(`No result within ${deadlineMs} ms.`)), deadlineMs);
      }),
    ]);
  } finally {
    clearTimeout(deadline);
  }
}

export function makeStep(steps: E2eStep[], options: { deadlineMs?: number; log?: boolean } = {}) {
  return async function step<T>(
    name: string,
    run: () => Promise<T>,
    summarize: (value: T) => unknown = (value) => value,
  ): Promise<T> {
    if (options.log !== false) process.stdout.write(`- ${name}\n`);
    const entry: E2eStep = { name, passed: false };
    steps.push(entry);
    try {
      const value = options.deadlineMs === undefined ? await run() : await withinDeadline(run, options.deadlineMs);
      entry.detail = summarize(value);
      entry.passed = true;
      return value;
    } catch (error) {
      entry.error = messageOf(error);
      throw error;
    }
  };
}

export function makeResultStep(steps: ResultStep[]) {
  return async (name: string, run: () => unknown): Promise<void> => {
    try {
      steps.push({ step: name, result: (await run()) ?? "ok" });
    } catch (error) {
      const message = messageOf(error);
      steps.push({ step: name, result: { failed: message } });
      throw new Error(`${name}: ${message}`);
    }
  };
}

export function makeEvidenceStep(steps: EvidenceStep[], failures: string[]) {
  return async (name: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      steps.push({ name, evidence: await run() });
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    }
  };
}

export function makeRecord(checks: E2eCheck[]) {
  return (name: string, passed: boolean, detail?: unknown): void => {
    checks.push({ name, passed, ...(detail === undefined ? {} : { detail }) });
  };
}

export function makeCheck(checks: string[]) {
  return (name: string, ok: boolean, detail?: unknown): void => {
    assert.ok(ok, `${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
    checks.push(name);
  };
}

export function makePass(checks: E2eCheck[]) {
  return (name: string, condition: boolean, detail?: string): void => {
    checks.push({ name, passed: condition });
    assert.ok(condition, detail ? `${name}: ${detail}` : name);
  };
}

export function makeRunCheck(checks: E2eCheck[]) {
  return async (name: string, run: () => Promise<unknown>): Promise<void> => {
    const detail = await run();
    checks.push({ name, passed: true, detail });
  };
}

export function finishChecks(directory: string, checks: E2eCheck[], passed: boolean): void {
  for (const item of checks) process.stdout.write(`${item.passed ? "ok  " : "FAIL"} ${item.name}\n`);
  process.stdout.write(`Report: ${join(directory, "report.json")}\n`);
  if (!passed) process.exit(1);
}
