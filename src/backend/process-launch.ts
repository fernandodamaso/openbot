import type { ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type { Effect } from "effect";

export interface ProcessLaunchOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly windowsVerbatimArguments?: boolean | undefined;
}

type ExitListener = (code: number | null, signal: NodeJS.Signals | null) => void;
type ErrorListener = (error: Error) => void;
type SpawnListener = () => void;

export interface RunningProcess {
  readonly pid?: number | undefined;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: "exit", listener: ExitListener): this;
  off(event: "exit", listener: ExitListener): this;
}

export interface StreamedProcess extends RunningProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  on(event: "exit" | "close", listener: ExitListener): this;
  on(event: "error", listener: ErrorListener): this;
  on(event: "spawn", listener: SpawnListener): this;
  once(event: "exit" | "close", listener: ExitListener): this;
  once(event: "error", listener: ErrorListener): this;
  once(event: "spawn", listener: SpawnListener): this;
  off(event: "exit" | "close", listener: ExitListener): this;
  off(event: "error", listener: ErrorListener): this;
  off(event: "spawn", listener: SpawnListener): this;
  removeListener(event: "exit" | "close", listener: ExitListener): this;
  sessionWaits?(query: SessionWaitQuery): Effect.Effect<readonly string[], unknown>;
}

export interface SessionWaitQuery {
  readonly path: string;
  readonly threadId: string;
  readonly turnId: string;
  readonly reason: "stop" | "stall" | "steer";
  readonly terminals: readonly unknown[];
  readonly candidates: ReadonlyMap<string, string>;
}

export interface LaunchedProcess extends StreamedProcess {
  readonly killed: boolean;
  releaseOutput?(): void;
}

export interface ProcessLaunch {
  (options: ProcessLaunchOptions): LaunchedProcess;
  readonly remote?: true;
  readonly platform?: NodeJS.Platform;
  readonly runnerId?: string;
  outputDelayed?(): boolean;
  continuesPrompt?(messageId: string): boolean;
}

export const PROCESS_OUTPUT_DRAIN_MS = 250;

export function releaseProcessOutput(child: Pick<ChildProcess, "stdout" | "stderr">): void {
  child.stdout?.destroy();
  child.stderr?.destroy();
}

export function limitProcessOutputDrain(child: ChildProcess): void {
  child.once("exit", () => {
    const timer = setTimeout(() => releaseProcessOutput(child), PROCESS_OUTPUT_DRAIN_MS);
    child.once("close", () => clearTimeout(timer));
  });
}

export function stopUnspawned(child: RunningProcess): boolean {
  if (child.pid !== undefined) return false;
  child.kill("SIGKILL");
  return true;
}
