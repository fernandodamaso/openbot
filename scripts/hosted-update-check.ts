import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const UPDATE_SCRIPT = resolve(import.meta.dirname, "hosting/openbot-hosted-update");
export const HOUR_MS = 60 * 60_000;
export const START = "systemctl start --no-block openbot.service";

export interface HostedUpdateState {
  activeState: string;
  execMainStatus: string;
  stampAgeMs: number | null;
  stageFails: boolean;
  stagedVersion: string;
  watcherFailed?: boolean;
  requestAgesMs?: Record<string, number>;
  safeModeMarker?: boolean;
}

export interface HostedUpdateResult {
  calls: string[];
  exitCode: number | null;
  stampRefreshed: boolean;
  requestsLeft: string[];
}

const CHECK_SCRIPT = [
  'source "$1"',
  'STAGE_STAMP="$2"',
  'CALLS="$3"',
  'UNIT_DIRECTORY="$4"',
  'REQUESTS="$5"',
  'SAFE_MODE_MARKER="$6"',
  "systemctl() {",
  '  case "$*" in',
  '    "is-failed --quiet openbot-update-request.path") [ "$E2E_WATCHER_FAILED" = 1 ] ;;',
  '    *ActiveState*) echo "$E2E_ACTIVE_STATE" ;;',
  '    *ExecMainStatus*) echo "$E2E_EXEC_MAIN_STATUS" ;;',
  '    *) echo "systemctl $*" >>"$CALLS" ;;',
  "  esac",
  "}",
  'stage() { echo stage >>"$CALLS"; [ "$E2E_STAGE_FAILS" = 0 ]; }',
  'apply() { echo apply >>"$CALLS"; }',
  'staged_version() { echo "$E2E_STAGED_VERSION"; }',
  "check",
].join("\n");

function stampTime(path: string): number | null {
  return existsSync(path) ? statSync(path).mtimeMs : null;
}

function writeAged(path: string, ageMs: number): void {
  writeFileSync(path, "");
  const time = new Date(Date.now() - ageMs);
  utimesSync(path, time, time);
}

export function runHostedUpdateCheck(state: HostedUpdateState): HostedUpdateResult {
  const directory = mkdtempSync(join(tmpdir(), "hosted-update-check-"));
  try {
    const stamp = join(directory, "staged");
    const calls = join(directory, "calls");
    const units = join(directory, "units");
    const requests = join(directory, "requests");
    const marker = join(directory, "server-safe-mode");
    writeFileSync(calls, "");
    if (state.stampAgeMs !== null) writeAged(stamp, state.stampAgeMs);
    if (state.safeModeMarker) writeFileSync(marker, "");
    mkdirSync(units);
    mkdirSync(requests);
    writeFileSync(join(units, "openbot-update-request.path"), "");
    for (const [name, ageMs] of Object.entries(state.requestAgesMs ?? {})) writeAged(join(requests, name), ageMs);
    const before = stampTime(stamp);
    const result = Bun.spawnSync(
      ["bash", "-c", CHECK_SCRIPT, "hosted-update-check", UPDATE_SCRIPT, stamp, calls, units, requests, marker],
      {
        env: {
          PATH: process.env.PATH ?? "",
          E2E_ACTIVE_STATE: state.activeState,
          E2E_EXEC_MAIN_STATUS: state.execMainStatus,
          E2E_STAGE_FAILS: state.stageFails ? "1" : "0",
          E2E_STAGED_VERSION: state.stagedVersion,
          E2E_WATCHER_FAILED: state.watcherFailed ? "1" : "0",
        },
      },
    );
    const after = stampTime(stamp);
    return {
      calls: readFileSync(calls, "utf8").split("\n").filter(Boolean),
      exitCode: result.exitCode,
      stampRefreshed: after !== null && after !== before,
      requestsLeft: readdirSync(requests).sort(),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
