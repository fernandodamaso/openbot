import { describe, expect, it } from "vitest";
import { BrowserDiagnostics } from "./browser-diagnostics";

describe("BrowserDiagnostics", () => {
  it("redacts the secrets a page can put in its own console output and action details", () => {
    const diagnostics = new BrowserDiagnostics();
    diagnostics.add({
      kind: "console",
      level: "error",
      message: "refresh failed: Authorization: Bearer sk-live-01234567890abcdef",
    });
    diagnostics.add({ kind: "network", level: "error", message: 'POST /session {"password":"hunter2"}' });
    diagnostics.action({
      action: "click",
      target: 'ref e12 "sign in as ada@example.com"',
      outcome: "error",
      detail: "Error: request rejected (api_key=sk-live-01234567890abcdef)",
    });

    const snapshot = diagnostics.snapshot();
    expect(snapshot.diagnostics[0]?.message).toBe("refresh failed: Authorization: [redacted]");
    expect(snapshot.diagnostics[1]?.message).toBe('POST /session {"password":"[redacted]"}');
    expect(snapshot.actions[0]?.target).toBe('ref e12 "sign in as [redacted-email]"');
    expect(snapshot.actions[0]?.detail).toBe("Error: request rejected (api_key=[redacted])");
  });
});
