import { join } from "node:path";
import { teeLogLines } from "@openbot/logging";
import { Effect } from "effect";
import {
  enqueueRemoteDiagnosticLog,
  flushAllRemoteDiagnosticLogs,
  flushRemoteDiagnosticLog,
} from "./remote-diagnostics";

const PROVIDER_LOG_PREFIXES = [
  "provider-runtime",
  "provider-runtimes",
  "provider-models",
  "provider-key-check",
  "provider-turn",
  "acp-client",
  "agent-error",
  "live-voice",
] as const;

function startDiagnosticTee(directory: string, name: string, prefixes: readonly string[]): () => void {
  const stop = teeLogLines(prefixes, (line) => {
    enqueueRemoteDiagnosticLog(directory, name, `${line}\n`);
  });
  return () => {
    stop();
    Effect.runFork(flushRemoteDiagnosticLog(directory, name));
  };
}

export function startProviderLog(logsDirectory: string): () => void {
  return startDiagnosticTee(join(logsDirectory, "providers"), "providers", PROVIDER_LOG_PREFIXES);
}

export function startAccountLog(logsDirectory: string): () => void {
  return startDiagnosticTee(join(logsDirectory, "account"), "account", ["central-auth"]);
}

export function startAgentLog(logsDirectory: string): () => void {
  return startDiagnosticTee(join(logsDirectory, "agents"), "agents", ["agent-removal"]);
}

const MAIN_LOG_PREFIXES = [
  "main",
  "main-window",
  "start-recovery",
  "update",
  "channel-routing",
  "signal-ingress",
  "drain-scheduler",
  "linux-gpu",
  "agent-folders",
] as const;

export function startMainLog(logsDirectory: string): void {
  const directory = join(logsDirectory, "main");
  teeLogLines(MAIN_LOG_PREFIXES, (line) => {
    enqueueRemoteDiagnosticLog(directory, "main", `${line}\n`);
  });
}

export const flushMainLog = Effect.fn("MainLog.flush")(function* () {
  yield* flushAllRemoteDiagnosticLogs();
});
