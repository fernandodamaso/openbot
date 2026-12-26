import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Schema } from "effect";
import { createChecks, reportChecks } from "./e2e-checks";

const MODES = ["unset", "on"] as const;
type GateMode = (typeof MODES)[number];

const decodePart = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      checks: Schema.Array(
        Schema.Struct({ name: Schema.String, passed: Schema.Boolean, detail: Schema.optional(Schema.Unknown) }),
      ),
      results: Schema.Record(Schema.String, Schema.String),
    }),
  ),
);

export async function runGateModes({
  script,
  out,
  modeVariable,
  writeBaseline,
}: {
  script: string;
  out: string;
  modeVariable: string;
  writeBaseline: boolean;
}): Promise<GateMode> {
  const childMode = MODES.find((mode) => mode === process.env[modeVariable]);
  if (childMode) return childMode;
  await mkdir(out, { recursive: true });
  const { checks, check } = createChecks();
  const results: Record<GateMode, Record<string, string>> = { unset: {}, on: {} };
  for (const mode of MODES) {
    const child = Bun.spawn([process.execPath, script, ...process.argv.slice(2)], {
      env: { ...process.env, [modeVariable]: mode },
      stdout: "inherit",
      stderr: "inherit",
    });
    const exitCode = await child.exited;
    if (writeBaseline) process.exit(exitCode);
    const part = decodePart(
      await readFile(join(out, `${mode}.json`), "utf8").catch(() => JSON.stringify({ checks: [], results: {} })),
    );
    checks.push(...part.checks);
    check(`${mode}: the scenario process ends with code 0`, exitCode === 0);
    results[mode] = part.results;
  }
  check("the gate off run keeps results", Object.keys(results.unset).length > 0);
  for (const [name, unset] of Object.entries(results.unset)) {
    const on = results.on[name];
    check(`the gate on gives the same ${name} result as the gate off`, unset === on, { unset, on });
  }
  process.exit((await reportChecks(out, checks, { fields: { results } })) ? 0 : 1);
}
