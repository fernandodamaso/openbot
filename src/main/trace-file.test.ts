import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replaceSecretValueGroup } from "@openbot/logging";
import { Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { TraceFile } from "./trace-file";

describe("TraceFile", () => {
  let directory = "";
  afterEach(async () => {
    replaceSecretValueGroup("trace-file-test", []);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("writes only redacted span fields and summarizes them past a cut-off line", async () => {
    directory = await mkdtemp(join(tmpdir(), "openbot-trace-"));
    const trace = new TraceFile({ directory });
    trace.record({ kind: "ipc", name: "agent:send", durationMs: 12.4, outcome: "ok" });
    trace.record({ kind: "ipc", name: "agent:send", durationMs: 30, outcome: "error" });
    trace.observeAgentEvent({
      type: "turn-completed",
      agentId: "a",
      threadId: "t",
      turnId: "orphan",
      status: "completed",
    });
    trace.observeAgentEvent({ type: "turn-started", agentId: "a", threadId: "t", turnId: "turn-1", origin: "user" });
    trace.observeAgentEvent({
      type: "turn-completed",
      agentId: "a",
      threadId: "t",
      turnId: "turn-1",
      status: "failed /Users/alice/private.txt token=sk-live-abcdefgh1234",
    });
    trace.record({ kind: "stall", name: "main_loop", durationMs: 700, outcome: "blocked" });
    await Effect.runPromise(trace.flush());

    const path = join(directory, "trace.ndjson");
    const text = await readFile(path, "utf8");
    expect(text).not.toContain("sk-live-abcdefgh1234");
    expect(text).not.toContain("/Users/alice");
    const lines = text
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(Object.keys(line).sort()).toEqual(["at", "durationMs", "kind", "name", "outcome"]);

    await writeFile(path, `${text}{"kind":"ipc","name":"agent:se`);
    const summary = await Effect.runPromise(trace.summarize());
    expect(summary.map(({ kind, name, count, outcomes, maxMs }) => ({ kind, name, count, outcomes, maxMs }))).toEqual([
      { kind: "ipc", name: "agent:send", count: 2, outcomes: { ok: 1, error: 1 }, maxMs: 30 },
      { kind: "stall", name: "main_loop", count: 1, outcomes: { blocked: 1 }, maxMs: 700 },
      { kind: "turn", name: "user", count: 1, outcomes: { other: 1 }, maxMs: lines[2].durationMs },
    ]);
  });

  it("invalidates cached channel, kind, and error redactions when registered secrets change", async () => {
    directory = await mkdtemp(join(tmpdir(), "openbot-trace-secrets-"));
    const trace = new TraceFile({ directory });

    trace.record({ kind: "ipc", name: "app:get-info", durationMs: 1, outcome: "error" });
    trace.record({ kind: "stall", name: "agent:list", durationMs: 2, outcome: "ok" });

    replaceSecretValueGroup("trace-file-test", [
      { values: ["app:get-info", "list", "stall", "error"], allowShort: true },
    ]);
    trace.record({ kind: "ipc", name: "app:get-info", durationMs: 3, outcome: "error" });
    trace.record({ kind: "stall", name: "agent:list", durationMs: 4, outcome: "ok" });

    replaceSecretValueGroup("trace-file-test", []);
    trace.record({ kind: "ipc", name: "app:get-info", durationMs: 5, outcome: "error" });
    trace.record({ kind: "stall", name: "agent:list", durationMs: 6, outcome: "ok" });

    await Effect.runPromise(trace.flush());
    const lines = (await readFile(join(directory, "trace.ndjson"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(lines.map(({ kind, name, outcome }) => ({ kind, name, outcome }))).toEqual([
      { kind: "ipc", name: "app:get-info", outcome: "error" },
      { kind: "stall", name: "agent:list", outcome: "ok" },
      { kind: "ipc", name: "[redacted]", outcome: "[redacted]" },
      { kind: "[redacted]", name: "agent:[redacted]", outcome: "ok" },
      { kind: "ipc", name: "app:get-info", outcome: "error" },
      { kind: "stall", name: "agent:list", outcome: "ok" },
    ]);
  });

  it("matches toLogValue when registered secrets match ISO timestamps or span keys", async () => {
    directory = await mkdtemp(join(tmpdir(), "openbot-trace-keys-at-"));
    const trace = new TraceFile({ directory });
    const today = new Date().toISOString().slice(0, 10);

    replaceSecretValueGroup("trace-file-test", [{ values: [today], allowShort: true }]);
    trace.record({ kind: "ipc", name: "app:get-info", durationMs: 7, outcome: "ok" });

    replaceSecretValueGroup("trace-file-test", [{ values: ["durationMs"], allowShort: true }]);
    trace.record({ kind: "ipc", name: "app:get-info", durationMs: 8, outcome: "ok" });

    replaceSecretValueGroup("trace-file-test", []);
    trace.record({ kind: "ipc", name: "app:get-info", durationMs: 9, outcome: "ok" });

    await Effect.runPromise(trace.flush());
    const lines = (await readFile(join(directory, "trace.ndjson"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(lines).toHaveLength(3);
    expect(lines[0].at).not.toContain(today);
    expect(lines[0].at).toContain("[redacted]");
    expect(lines[1]["[redacted]"]).toBe(8);
    expect(lines[1].durationMs).toBeUndefined();
    expect(lines[2].at).toContain(today);
    expect(lines[2].durationMs).toBe(9);
  });
});
