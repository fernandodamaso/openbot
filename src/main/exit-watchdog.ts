import { spawn } from "node:child_process";
import { join } from "node:path";
import { windowsPowerShellPath } from "./windows-powershell-path";

const EXIT_LIMIT_SECONDS = 10;
const FILE_REQUESTS = new Set(["FSReqCallback", "FSReqPromise"]);

const WATCHDOG_SCRIPT = [
  'start=$(ps -o lstart= -p "$0") || exit 0',
  "left=$1",
  'while [ "$left" -gt 0 ]; do',
  "sleep 1",
  'case "$(ps -o stat= -p "$0" 2>/dev/null)" in "" | Z*) exit 0 ;; esac',
  '[ "$(ps -o lstart= -p "$0" 2>/dev/null)" = "$start" ] || exit 0',
  "left=$((left - 1))",
  "done",
  'kill -9 "$0"',
  'mkdir -p "$(dirname "$2")"',
  'printf \'%s WARN [main] OpenBot did not exit within %s s with %s open file requests and was stopped.\\n\' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$3" >> "$2"',
].join("\n");

const WINDOWS_WATCHDOG_ENV = {
  pid: "OPENBOT_EXIT_WATCHDOG_PID",
  exitedAt: "OPENBOT_EXIT_WATCHDOG_EXITED_AT",
  limit: "OPENBOT_EXIT_WATCHDOG_LIMIT",
  log: "OPENBOT_EXIT_WATCHDOG_LOG",
  fileRequests: "OPENBOT_EXIT_WATCHDOG_FILE_REQUESTS",
} as const;

const WINDOWS_WATCHDOG_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  `try { $process = Get-Process -Id $env:${WINDOWS_WATCHDOG_ENV.pid}; $null = $process.Handle } catch { exit 0 }`,
  `if ($process.StartTime.ToUniversalTime() -gt (Get-Date $env:${WINDOWS_WATCHDOG_ENV.exitedAt}).ToUniversalTime()) { exit 0 }`,
  `Wait-Process -InputObject $process -Timeout $env:${WINDOWS_WATCHDOG_ENV.limit} -ErrorAction SilentlyContinue`,
  "if ($process.HasExited) { exit 0 }",
  `$log = $env:${WINDOWS_WATCHDOG_ENV.log}`,
  `$line = '{0}Z WARN [main] OpenBot did not exit within {1} s with {2} open file requests and was stopped.' -f (Get-Date).ToUniversalTime().ToString('s'), $env:${WINDOWS_WATCHDOG_ENV.limit}, $env:${WINDOWS_WATCHDOG_ENV.fileRequests}`,
  "try { $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $log); Add-Content -LiteralPath $log -Value $line } catch {}",
  "Stop-Process -InputObject $process -Force",
].join("\n");

export function stopStuckExitAfterLimit(logsDirectory: string): void {
  process.once("exit", () => {
    const fileRequests = process.getActiveResourcesInfo().filter((name) => FILE_REQUESTS.has(name)).length;
    const mainLog = join(logsDirectory, "main", "main.log");
    try {
      if (process.platform === "win32") startWindowsWatchdog(mainLog, fileRequests);
      else
        spawn(
          "/bin/sh",
          ["-c", WATCHDOG_SCRIPT, String(process.pid), String(EXIT_LIMIT_SECONDS), mainLog, String(fileRequests)],
          { detached: true, stdio: "ignore" },
        ).unref();
    } catch {}
  });
}

function startWindowsWatchdog(mainLog: string, fileRequests: number): void {
  const powershell = windowsPowerShellPath();
  if (!powershell) return;
  spawn(powershell, ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_WATCHDOG_SCRIPT], {
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      [WINDOWS_WATCHDOG_ENV.pid]: String(process.pid),
      [WINDOWS_WATCHDOG_ENV.exitedAt]: new Date().toISOString(),
      [WINDOWS_WATCHDOG_ENV.limit]: String(EXIT_LIMIT_SECONDS),
      [WINDOWS_WATCHDOG_ENV.log]: mainLog,
      [WINDOWS_WATCHDOG_ENV.fileRequests]: String(fileRequests),
    },
  }).unref();
}
