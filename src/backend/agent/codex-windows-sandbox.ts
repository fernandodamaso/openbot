import { type AgentSummary, workspaceAccessEnforced } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import type { AgentClient } from "../agent-client";
import { providerCheckTimeoutMs } from "../disk-restore";
import { decodeRecordResponse, getRecord, getString } from "../protocol";

const logger = createOpenBotLogger("codex-windows-sandbox");

const SANDBOX_CHECK_TIMEOUT_MS = 5_000;

export type CodexWindowsSandboxConfig = { "windows.sandbox"?: "unelevated" };

export const codexWindowsSandboxConfig = Effect.fn("Agent.codexWindowsSandboxConfig")(function* (
  agent: Pick<AgentSummary, "access" | "workspacePath">,
  client: AgentClient,
): Effect.fn.Return<CodexWindowsSandboxConfig> {
  if (process.platform !== "win32" || !workspaceAccessEnforced(agent)) return {};
  return yield* unelevatedWhenNoSandboxIsReady(agent.workspacePath, client).pipe(
    Effect.catch((failure) =>
      Effect.sync(() => {
        logger.warn("Codex did not say if its Windows sandbox is ready. OpenBot does not change it.", {
          message: failure.cause instanceof Error ? failure.cause.message : String(failure.cause),
        });
        return {};
      }),
    ),
  );
});

const unelevatedWhenNoSandboxIsReady = Effect.fn("Agent.unelevatedWhenNoSandboxIsReady")(function* (
  cwd: string,
  client: AgentClient,
) {
  const timeoutMs = providerCheckTimeoutMs(SANDBOX_CHECK_TIMEOUT_MS);
  const readiness = getString(
    yield* client.request("windowsSandbox/readiness", undefined, decodeRecordResponse, timeoutMs),
    "status",
  );
  if (readiness !== "notConfigured" && readiness !== "updateRequired") return {};
  const read = yield* client.request("config/read", { includeLayers: false, cwd }, decodeRecordResponse, timeoutMs);
  const mode = getString(getRecord(getRecord(read, "config"), "windows"), "sandbox");
  const unfinishedSetup = readiness === "updateRequired" && mode === "elevated";
  if (mode !== null && !unfinishedSetup) return {};
  logger.info("Codex has no ready Windows sandbox. OpenBot uses the one that needs no administrator.", { readiness });
  return { "windows.sandbox": "unelevated" } satisfies CodexWindowsSandboxConfig;
});
