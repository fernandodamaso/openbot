import { redactSecrets } from "@openbot/logging";
import { describe, expect, it } from "vitest";
import { boundCheckScriptOutput, parseCheckScriptStdout } from "./routine-check-script";

describe("routine check script secret redaction", () => {
  it("preserves emails, large JSON, and 20+ JSONL rows while redacting secrets and PEM blocks across boundaries", () => {
    const email = "alice@example.com";
    const jsonl = Array.from({ length: 24 }, (_, i) => JSON.stringify({ id: i, author: email })).join("\n");
    const jsonlResult = parseCheckScriptStdout("mail.sh", jsonl);
    expect(jsonlResult.kind).toBe("wake");
    if (jsonlResult.kind === "wake") {
      expect(jsonlResult.output).toContain(email);
      expect(jsonlResult.output).toContain('"id":23');
      expect(jsonlResult.output).not.toContain("[redacted-email]");
      expect(jsonlResult.output).not.toContain("[redacted-unscanned]");
    }

    const largeJson = JSON.stringify({
      summary: "ok",
      items: Array.from({ length: 120 }, (_, i) => ({ index: i, note: `entry-${i}-${"x".repeat(60)}` })),
    });
    const largeBounded = boundCheckScriptOutput(largeJson, 4_000, redactSecrets);
    expect(largeBounded?.truncated).toBe(true);
    expect(largeBounded?.output).toContain('"summary":"ok"');
    expect(largeBounded?.output).not.toContain("[redacted-unscanned]");

    const pemBody = Array.from(
      { length: 28 },
      (_, i) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj${String(i).padStart(2, "0")}==`,
    ).join("\n");
    const pemKey = `-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----`;
    const withPem = `${"a".repeat(300)}\n${pemKey}\n${"z".repeat(300)}`;
    const pemBounded = boundCheckScriptOutput(withPem, 400, redactSecrets);
    expect(pemBounded).not.toBeNull();
    expect(pemBounded?.output).not.toContain("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj");
    expect(pemBounded?.output).not.toContain("BEGIN PRIVATE KEY");
  });
});
