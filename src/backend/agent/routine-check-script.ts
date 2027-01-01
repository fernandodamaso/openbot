import { type ExecFileException, execFile } from "node:child_process";
import { chmod, realpath, stat } from "node:fs/promises";
import { extname, join, win32 } from "node:path";
import { type AgentSummary, isRoutineCheckScriptName, workspaceAccessEnforced } from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, redactSecrets } from "@openbot/logging";
import { Effect } from "effect";
import { cliSpawnTarget } from "../cli";
import { isPathInside } from "../path-containment";
import {
  canConfineProcesses,
  confineSpawnTarget,
  customAgentStatePaths,
  type SpawnTarget,
} from "../process-confinement";
import { windowsPowerShellFolder, windowsPowerShellPathEnv } from "../windows-powershell-path";
import { workspaceExcludedFolders, workspaceWritableRoots } from "./workspace-sandbox";

export const ROUTINE_CHECK_SCRIPT_FOLDER = "scripts";
export const ROUTINE_CHECK_SCRIPT_PROMPT_CHARS = 8_000;
const ROUTINE_CHECK_SCRIPT_FAILURE_CHARS = 2_000;
const ROUTINE_CHECK_SCRIPT_TIMEOUT_MS = 60_000;
const OUTPUT_LIMIT_BYTES = 64 * 1024;
const TRUNCATION_SNAP_WINDOW = 200;
const FAILURE_REASON_LIMIT = 200;
const OWNER_RUN_PERMISSION = 0o100;
const PASSED_ENVIRONMENT = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "SHELL",
  "TZ",
  "SystemRoot",
  "windir",
  "SystemDrive",
  "USERPROFILE",
  "USERNAME",
  "USERDOMAIN",
  "HOMEDRIVE",
  "HOMEPATH",
  "LOCALAPPDATA",
  "APPDATA",
  "ProgramData",
  "ALLUSERSPROFILE",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "TEMP",
  "TMP",
  "PATHEXT",
  "ComSpec",
];

const logger = createOpenBotLogger("routine-check-script");

type RoutineCheckScriptAgent = Pick<
  AgentSummary,
  "id" | "access" | "additionalFolders" | "excludedFolders" | "workspacePath"
>;

export interface RoutineCheckScriptRun {
  agent: RoutineCheckScriptAgent;
  sharedRoot: string;
  checkScript: string;
  routineId: string;
  scheduledFor: string;
  redact?: (text: string) => string;
}

export type RoutineCheckScriptResult =
  | { kind: "skip" }
  | { kind: "wake"; scriptName: string; output?: string; truncated?: boolean }
  | { kind: "failed"; scriptName: string; reason: string; output?: string; truncated?: boolean };

export type StoredRoutineCheckScriptResult = Exclude<RoutineCheckScriptResult, { kind: "skip" }>;

export function isStoredRoutineCheckScriptResult(value: unknown): value is StoredRoutineCheckScriptResult {
  if (!isDynamicRecord(value) || !isString(value.scriptName)) return false;
  if (value.output !== undefined && !isString(value.output)) return false;
  if (value.truncated !== undefined && !isBoolean(value.truncated)) return false;
  if (value.kind === "wake") return true;
  return value.kind === "failed" && isString(value.reason);
}

export function shouldStoreRoutineCheckScriptResult(
  result: RoutineCheckScriptResult,
): result is StoredRoutineCheckScriptResult {
  return result.kind === "failed" || (result.kind === "wake" && result.output !== undefined);
}

interface LineSlice {
  start: number;
  end: number;
  text: string;
}

function lastNonEmptyLineSlice(text: string): LineSlice | null {
  let end = text.length;
  while (end > 0) {
    const prevNewline = text.lastIndexOf("\n", end - 1);
    const start = prevNewline === -1 ? 0 : prevNewline + 1;
    const line = text.slice(start, end).trim();
    if (line.length > 0) return { start, end, text: line };
    if (prevNewline === -1) return null;
    end = prevNewline;
  }
  return null;
}

type WakeControl = "skip" | "bare-wake" | null;

function wakeControlFromValue(value: unknown): WakeControl {
  if (!isDynamicRecord(value)) return null;
  if (value.wakeAgent === false) return "skip";
  if (value.wakeAgent === true && Object.keys(value).length === 1) return "bare-wake";
  return null;
}

function parseWakeControl(line: string): WakeControl {
  if (line.length < 2 || line.charCodeAt(0) !== 123 || line.charCodeAt(line.length - 1) !== 125) return null;
  try {
    return wakeControlFromValue(JSON.parse(line));
  } catch {
    return null;
  }
}

function snapHeadEnd(text: string, max: number): number {
  const limit = Math.min(text.length, max);
  const floor = Math.max(0, limit - TRUNCATION_SNAP_WINDOW);
  const breakAt = text.lastIndexOf("\n", limit);
  return breakAt > floor ? breakAt : limit;
}

function snapTailStart(text: string, max: number): number {
  const min = Math.max(0, text.length - max);
  const ceiling = Math.min(text.length, min + TRUNCATION_SNAP_WINDOW);
  const breakAt = text.indexOf("\n", min);
  return breakAt !== -1 && breakAt < ceiling ? breakAt + 1 : min;
}

export function boundCheckScriptOutput(
  raw: string,
  limit: number,
  redact: (text: string) => string = redactSecrets,
): { output: string; truncated: boolean } | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const safe = redact(trimmed).trim();
  if (safe.length === 0) return null;
  if (safe.length <= limit) return { output: safe, truncated: false };
  const headMax = Math.floor(limit * 0.6);
  const tailMax = limit - headMax;
  const headEnd = snapHeadEnd(safe, headMax);
  const tailStart = snapTailStart(safe, tailMax);
  const omitted = Math.max(0, tailStart - headEnd);
  return {
    output: `${safe.slice(0, headEnd)}\n[... ${omitted} chars omitted ...]\n${safe.slice(tailStart)}`,
    truncated: true,
  };
}

export function parseCheckScriptStdout(
  scriptName: string,
  stdout: string,
  redact: (text: string) => string = redactSecrets,
  limit = ROUTINE_CHECK_SCRIPT_PROMPT_CHARS,
): RoutineCheckScriptResult {
  const last = lastNonEmptyLineSlice(stdout);
  if (last === null) return { kind: "wake", scriptName };
  const control = parseWakeControl(last.text);
  if (control === "skip") return { kind: "skip" };
  const body = control === "bare-wake" ? stdout.slice(0, last.start) : stdout;
  const bounded = boundCheckScriptOutput(body, limit, redact);
  if (!bounded) return { kind: "wake", scriptName };
  return {
    kind: "wake",
    scriptName,
    output: bounded.output,
    ...(bounded.truncated ? { truncated: true } : {}),
  };
}

interface ExecFailure {
  error: ExecFileException | Error;
  stdout: string;
  stderr: string;
}

export function describeCheckScriptFailure(
  error: ExecFailure["error"],
  redact: (text: string) => string = redactSecrets,
): string {
  const code = "code" in error ? error.code : undefined;
  const killed = "killed" in error ? error.killed : false;
  const signal = "signal" in error ? error.signal : null;
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return `output exceeded ${OUTPUT_LIMIT_BYTES / 1024} KB`;
  if ((killed && signal === "SIGTERM") || code === "ETIMEDOUT")
    return `timed out after ${ROUTINE_CHECK_SCRIPT_TIMEOUT_MS / 1000}s`;
  if (code === "EACCES") return "permission denied (make the script executable)";
  if (code === "ENOENT") return "command or interpreter not found";
  if (typeof code === "number") return `exited with code ${code}`;
  if (typeof signal === "string" && signal.length > 0) return `stopped by signal ${signal}`;
  const summary = redact(error.message).replace(/\s+/gu, " ").trim();
  return summary.length > FAILURE_REASON_LIMIT ? `${summary.slice(0, FAILURE_REASON_LIMIT - 3)}...` : summary;
}

const resolveScript = Effect.fn("routineCheckScript.resolve")(function* (workspacePath: string, checkScript: string) {
  if (!isRoutineCheckScriptName(checkScript)) return null;
  const folder = join(workspacePath, ROUTINE_CHECK_SCRIPT_FOLDER);
  const [realFolder, realScript] = yield* Effect.tryPromise(() =>
    Promise.all([realpath(folder), realpath(join(folder, checkScript))]),
  ).pipe(Effect.orElseSucceed(() => [null, null] as const));
  if (realFolder === null || realScript === null || !isPathInside(realFolder, realScript)) return null;
  return realScript;
});

const restoreRunPermission = Effect.fn("routineCheckScript.restoreRunPermission")(function* (
  run: RoutineCheckScriptRun,
  script: string,
) {
  if (process.platform === "win32") return;
  const entry = yield* Effect.tryPromise(() => stat(script));
  if (!entry.isFile() || (entry.mode & OWNER_RUN_PERMISSION) !== 0) return;
  yield* Effect.tryPromise(() => chmod(script, entry.mode | OWNER_RUN_PERMISSION));
  logger.info("The routine check script had no run permission. OpenBot added it.", {
    agentId: run.agent.id,
    routineId: run.routineId,
  });
});

export function routineCheckScriptLaunch(
  script: string,
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): SpawnTarget {
  if (platform !== "win32" || extname(script).toLowerCase() !== ".ps1") return cliSpawnTarget(script, [], platform);
  return {
    command: win32.join(windowsPowerShellFolder(environment), "powershell.exe"),
    args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
    windowsVerbatimArguments: false,
  };
}

function spawnTarget(run: RoutineCheckScriptRun, script: string): SpawnTarget | null {
  const target = routineCheckScriptLaunch(script);
  if (!workspaceAccessEnforced(run.agent)) return target;
  if (!canConfineProcesses()) return null;
  try {
    return confineSpawnTarget(
      target,
      {
        writableRoots: workspaceWritableRoots(run.agent, run.sharedRoot),
        excludedFolders: workspaceExcludedFolders(run.agent),
      },
      customAgentStatePaths(),
    );
  } catch {
    return null;
  }
}

function scriptEnvironment(run: RoutineCheckScriptRun): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const name of PASSED_ENVIRONMENT) {
    const value = process.env[name];
    if (value !== undefined) environment[name] = value;
  }
  return {
    ...environment,
    ...windowsPowerShellPathEnv(environment),
    OPENBOT_AGENT_ID: run.agent.id,
    OPENBOT_ROUTINE_ID: run.routineId,
    OPENBOT_ROUTINE_SCHEDULED_FOR: run.scheduledFor,
  };
}

function runTarget(target: SpawnTarget, cwd: string, env: NodeJS.ProcessEnv) {
  return Effect.callback<string, ExecFailure>((resume, signal) => {
    try {
      execFile(
        target.command,
        target.args,
        {
          cwd,
          env,
          signal,
          timeout: ROUTINE_CHECK_SCRIPT_TIMEOUT_MS,
          maxBuffer: OUTPUT_LIMIT_BYTES,
          windowsHide: true,
          windowsVerbatimArguments: target.windowsVerbatimArguments,
          encoding: "utf8",
        },
        (error, stdout, stderr) => {
          resume(
            error
              ? Effect.fail({
                  error,
                  stdout: typeof stdout === "string" ? stdout : "",
                  stderr: typeof stderr === "string" ? stderr : "",
                })
              : Effect.succeed(stdout),
          );
        },
      );
    } catch (error) {
      resume(
        Effect.fail({
          error: error instanceof Error ? error : new Error(String(error)),
          stdout: "",
          stderr: "",
        }),
      );
    }
  });
}

export const runRoutineCheckScript = Effect.fn("routineCheckScript.run")(function* (run: RoutineCheckScriptRun) {
  const redact = run.redact ?? redactSecrets;
  const script = yield* resolveScript(run.agent.workspacePath, run.checkScript);
  if (script === null) {
    logger.warn("The routine check script was not found in the scripts folder. The agent wakes.", {
      agentId: run.agent.id,
      routineId: run.routineId,
    });
    const failed: RoutineCheckScriptResult = {
      kind: "failed",
      scriptName: run.checkScript,
      reason: `not found in ${ROUTINE_CHECK_SCRIPT_FOLDER}/`,
    };
    return failed;
  }
  const target = spawnTarget(run, script);
  if (target === null) {
    logger.warn("The routine check script cannot run with the agent's workspace access. The agent wakes.", {
      agentId: run.agent.id,
      routineId: run.routineId,
    });
    const failed: RoutineCheckScriptResult = {
      kind: "failed",
      scriptName: run.checkScript,
      reason: "cannot run with the agent's workspace access on this platform",
    };
    return failed;
  }
  yield* restoreRunPermission(run, script).pipe(Effect.ignore);
  return yield* runTarget(target, run.agent.workspacePath, scriptEnvironment(run)).pipe(
    Effect.map((stdout) => parseCheckScriptStdout(run.checkScript, stdout, redact)),
    Effect.catch((failure) =>
      Effect.sync((): RoutineCheckScriptResult => {
        const reason = describeCheckScriptFailure(failure.error, redact);
        logger.warn("The routine check script failed. The agent wakes.", {
          agentId: run.agent.id,
          routineId: run.routineId,
          reason,
        });
        const rawDetail = failure.stderr.trim().length > 0 ? failure.stderr : failure.stdout;
        const bounded = boundCheckScriptOutput(rawDetail, ROUTINE_CHECK_SCRIPT_FAILURE_CHARS, redact);
        return {
          kind: "failed",
          scriptName: run.checkScript,
          reason,
          ...(bounded ? { output: bounded.output, ...(bounded.truncated ? { truncated: true } : {}) } : {}),
        };
      }),
    ),
  );
});
