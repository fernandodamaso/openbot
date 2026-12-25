import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { uptime } from "node:os";
import { win32 } from "node:path";
import { promisify } from "node:util";
import { windowsPowerShellFolder } from "./windows-powershell-path";

const run = promisify(execFile);

const COMMAND_TIMEOUT_MS = 5_000;

const LINUX_TICK_MS = 10;

export async function processStartTime(pid: number): Promise<number | null> {
  try {
    const startedAt = await readStartTime(pid);
    return Number.isFinite(startedAt) ? startedAt : null;
  } catch {
    return null;
  }
}

function readStartTime(pid: number): Promise<number> {
  if (process.platform === "linux") return linuxStartTime(pid);
  if (process.platform === "win32") return windowsStartTime(pid);
  return psStartTime(pid);
}

async function linuxStartTime(pid: number): Promise<number> {
  const [other, own] = await Promise.all([linuxStartSinceBoot(pid), linuxStartSinceBoot(process.pid)]);
  const bootedAt = Math.min(performance.timeOrigin - own, Date.now() - uptime() * 1_000);
  return bootedAt + other;
}

async function linuxStartSinceBoot(pid: number): Promise<number> {
  const stat = await readFile(`/proc/${pid}/stat`, "utf8");
  const fieldsAfterName = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return Number(fieldsAfterName[19] ?? Number.NaN) * LINUX_TICK_MS;
}

async function windowsStartTime(pid: number): Promise<number> {
  const command = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate.ToUniversalTime().ToString('o')`;
  const { stdout } = await run(
    win32.join(windowsPowerShellFolder(process.env), "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", command],
    { timeout: COMMAND_TIMEOUT_MS, windowsHide: true },
  );
  return Date.parse(stdout.trim());
}

async function psStartTime(pid: number): Promise<number> {
  const { stdout } = await run("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
    env: { LC_ALL: "C", TZ: "UTC" },
    timeout: COMMAND_TIMEOUT_MS,
  });
  return Date.parse(`${stdout.trim()} UTC`);
}
