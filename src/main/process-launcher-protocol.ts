export const PROCESS_LAUNCHER_START_DEADLINE_MS = 10_000;
export const PROCESS_LAUNCHER_CHECK_MS = 10_000;
export const PROCESS_LAUNCHER_SILENT_CHECKS = 6;

export type ProcessLauncherRequest =
  | { readonly kind: "ping"; readonly id: number }
  | {
      readonly kind: "spawn";
      readonly id: number;
      readonly command: string;
      readonly args: readonly string[];
      readonly cwd: string | undefined;
      readonly env: Readonly<Record<string, string>>;
      readonly windowsVerbatimArguments: boolean;
    }
  | { readonly kind: "stdin"; readonly id: number; readonly data: Uint8Array }
  | { readonly kind: "stdin-end"; readonly id: number }
  | { readonly kind: "release-output"; readonly id: number }
  | { readonly kind: "kill"; readonly id: number; readonly signal: NodeJS.Signals };

export type ProcessLauncherEvent =
  | { readonly kind: "ready" }
  | { readonly kind: "pong"; readonly id: number }
  | { readonly kind: "spawned"; readonly id: number; readonly pid: number }
  | { readonly kind: "stdout"; readonly id: number; readonly data: Uint8Array }
  | { readonly kind: "stderr"; readonly id: number; readonly data: Uint8Array }
  | {
      readonly kind: "error";
      readonly id: number;
      readonly message: string;
      readonly code: string | null;
      readonly spawnFailed: boolean;
    }
  | {
      readonly kind: "exit" | "close";
      readonly id: number;
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
    };

const REQUEST_KINDS: ReadonlySet<unknown> = new Set(["ping", "spawn", "stdin", "stdin-end", "release-output", "kill"]);

export function isProcessLauncherRequest(value: unknown): value is ProcessLauncherRequest {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    REQUEST_KINDS.has(value.kind) &&
    "id" in value &&
    typeof value.id === "number"
  );
}
