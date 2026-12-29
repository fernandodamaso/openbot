import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText, sourceTextValues } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";

const logger = createOpenBotLogger("process-limit-start");
const PROCESS_LIMIT_START = "error.provider.processLimitStart";

export class ProcessLimitStartError extends Error {
  constructor(
    readonly providerName: string,
    options?: ErrorOptions,
  ) {
    super(sourceText(PROCESS_LIMIT_START, { provider: providerName }), options);
    this.name = "ProcessLimitStartError";
  }
}

function isRefusedSpawn(cause: unknown): cause is Error {
  return (
    cause instanceof Error &&
    isDynamicRecord(cause) &&
    cause.code === "EAGAIN" &&
    typeof cause.syscall === "string" &&
    cause.syscall.startsWith("spawn")
  );
}

export function processLimitStart(providerName: string, startError: unknown): ProcessLimitStartError | null {
  if (!isRefusedSpawn(startError)) return null;
  logger.warn("The system refused to start a process for a provider.", {
    provider: providerName,
    cause: startError.message,
  });
  return new ProcessLimitStartError(providerName, { cause: startError });
}

export function processLimitStartOf(message: string): ProcessLimitStartError | null {
  const provider = sourceTextValues(message, PROCESS_LIMIT_START)?.provider;
  return provider === undefined ? null : new ProcessLimitStartError(provider);
}
