import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createOpenBotLogger } from "@openbot/logging";
import { type Check, type CommandResult, remoteShell } from "./remote-shell";

const NAME = "memory-guard-e2e";
const logger = createOpenBotLogger(NAME);
const HOSTING = import.meta.dirname;
const REPORT_DIRECTORY = join(process.cwd(), ".openbot-build", NAME);
const REMOTE = `/tmp/openbot-${NAME}`;
const LEAK_DIRECTORY = `/usr/local/lib/openbot-${NAME}`;
const LEAK_PROGRAM = `${LEAK_DIRECTORY}/leak.py`;
const GROWN_MB = 1024;
const UNIT = `openbot-${NAME}.service`;
const OUTSIDE_UNIT = `openbot-${NAME}-outside.service`;
const OUTSIDE_PROGRAM = `${LEAK_DIRECTORY}/outside.py`;
const IDLE_PROGRAM = `${LEAK_DIRECTORY}/idle.py`;
const CRON_TABLE = `/etc/cron.d/openbot-${NAME}`;
const CRON_JOB = `${LEAK_DIRECTORY}/cron-job.sh`;
const CRON_NEIGHBOR = `${LEAK_DIRECTORY}/neighbor.py`;
const CRON_CGROUP = "/sys/fs/cgroup/system.slice/cron.service";
const GUARD_CONFIG = "/etc/systemd/oomd.conf.d/50-openbot.conf";
const SSH_OPTIONS = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=8",
  "-o",
  "ServerAliveInterval=15",
  "-o",
  "ControlMaster=auto",
  "-o",
  `ControlPath=/tmp/openbot-${NAME}-${process.pid}`,
  "-o",
  "ControlPersist=120",
];
const COMMAND_DEADLINE_MS = 600_000;
const LEAK_DEADLINE_MS = 900_000;
const OUTSIDE_LEAK_DEADLINE_MS = 240_000;
const OPENBOT_START_MS = 4_000;
const RESTART_DEADLINE_MS = 60_000;
const POLL_MS = 2_000;
const RESPONSIVE_MS = 10_000;
const GUARDED_SETTINGS = /^(MemoryMax|OOMScoreAdjust|OOMPolicy|ManagedOOM[A-Za-z]*)=/u;

const LEAK = `import os, subprocess, sys, time
child = """
import os, time
open("/proc/self/oom_score_adj", "w").write("500")
block = bytearray((os.urandom(1536) + bytes(2560)) * (120 * 256))
while True:
    bytes(block[::4096])
    time.sleep(1)
"""
agents = []
held = []
last_touch = 0.0
while True:
    agents = [agent for agent in agents if agent.poll() is None]
    while len(agents) < 8:
        agents.append(subprocess.Popen([sys.executable, "-c", child]))
    held.append(bytearray((os.urandom(1536) + bytes(2560)) * (16 * 256)))
    if time.time() - last_touch > 5:
        for block in held:
            bytes(block[::4096])
        last_touch = time.time()
    time.sleep(0.5)
`;

const IDLE = `import os, time
block = bytearray((os.urandom(1536) + bytes(2560)) * (600 * 256))
while True:
    time.sleep(5)
`;

const NEIGHBOR = `import time
time.sleep(600)
`;

const OUTSIDE_LEAK = `import os, time
held = []
last_touch = 0.0
while True:
    held.append(bytearray((os.urandom(1536) + bytes(2560)) * (48 * 256)))
    if time.time() - last_touch > 3:
        for block in held:
            bytes(block[::4096])
        last_touch = time.time()
    time.sleep(0.2)
`;

const CRON_SCRIPT = `#!/bin/sh
exec 9>/run/openbot-${NAME}.lock
flock -n 9 || exit 0
[ ! -e ${LEAK_DIRECTORY}/cron-done ] || exit 0
touch ${LEAK_DIRECTORY}/cron-done
/usr/bin/python3 ${CRON_NEIGHBOR} 9>&- &
exec /usr/bin/python3 ${OUTSIDE_PROGRAM}
`;

interface Options {
  host: string;
  fresh: boolean;
}

type Expect = (name: string, actual: string | undefined, expected: string) => void;

const options = parseOptions(process.argv.slice(2));
const { ssh, sshOk, upload } = remoteShell({
  host: options.host,
  sshOptions: SSH_OPTIONS,
  folder: REMOTE,
  deadlineMs: COMMAND_DEADLINE_MS,
});

async function main(): Promise<void> {
  const checks: Check[] = [];
  const expect: Expect = (name, actual, expected) => {
    checks.push({ name, expected, actual: actual ?? "", pass: actual === expected });
  };
  const guardConfig = await readFile(join(HOSTING, "openbot-oomd.conf"), "utf8");
  const serviceUnit = await readFile(join(HOSTING, "openbot.service"), "utf8");
  const guardedSettings = serviceUnit.split("\n").filter((line) => GUARDED_SETTINGS.test(line));
  let leaks: Leaks | undefined;
  let error: string | undefined;
  try {
    leaks = await runSteps(expect, guardConfig, guardedSettings);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    await ssh(`rm -rf ${REMOTE}`).catch(() => undefined);
  }
  const failed = checks.filter((check) => !check.pass);
  await mkdir(REPORT_DIRECTORY, { recursive: true });
  const reportPath = join(REPORT_DIRECTORY, "report.json");
  const report = {
    host: options.host,
    fresh: options.fresh,
    at: new Date().toISOString(),
    guardedSettings,
    ...leaks,
    error,
    failed: failed.length,
    checks,
  };
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  for (const check of failed) logger.error("A check failed.", { ...check });
  if (error) logger.error("The test stopped.", { error });
  logger.info("Wrote the memory guard report.", { reportPath, checks: checks.length, failed: failed.length });
  if (failed.length > 0 || error) process.exitCode = 1;
}

async function runSteps(
  expect: Expect,
  guardConfig: string,
  guardedSettings: readonly string[],
): Promise<Leaks | undefined> {
  const installed = await ssh("test -e /opt/OpenBot && echo yes || echo no");
  if (installed.stdout.trim() !== "no") {
    throw new Error("The host has OpenBot installed. Run this test only on a test machine.");
  }
  await upload("openbot-hosted-update", await readFile(join(HOSTING, "openbot-hosted-update"), "utf8"));
  await upload("openbot-oomd.conf", guardConfig);
  await upload("leak.py", LEAK);
  await upload("idle.py", IDLE);
  await upload("neighbor.py", NEIGHBOR);
  await upload("outside.py", OUTSIDE_LEAK);
  await upload("cron-job.sh", CRON_SCRIPT);

  if (options.fresh) {
    await sshOk(`apt-get -o DPkg::Lock::Timeout=600 purge -y systemd-oomd >/dev/null && rm -f ${GUARD_CONFIG}`);
    expect("fresh: systemd-oomd is not installed", await packageState(), "missing");
  }

  const first = await installGuard();
  expect("install: exit code", String(first.code), "0");
  expect("install: systemd-oomd is installed", await packageState(), "installed");
  expect("install: the guard configuration is the release file", await remoteFile(GUARD_CONFIG), guardConfig);
  expect("install: systemd-oomd is active", await active("systemd-oomd.service"), "active");
  expect("install: systemd-oomd has its bus name", await busName(), "acquired");
  if (first.code !== 0) {
    await ssh(`rm -rf ${REMOTE}`);
    return undefined;
  }

  const limits = await cronLimits();
  expect("install: cron can use half of the memory", limits.memory, "0.50");
  expect("install: the swap limit of cron is a quarter of the memory", limits.swap, "0.25");
  expect("install: cron continues after a kill", await property("cron.service", "OOMPolicy"), "continue");
  expect("install: the swap rule is on the whole machine", await property("-.slice", "ManagedOOMSwap"), "kill");
  expect(
    "install: system.slice protects system services",
    await property("system.slice", "MemoryMin"),
    String(128 * 1024 * 1024),
  );
  expect(
    "install: systemd-oomd has its memory minimum",
    await property("systemd-oomd.service", "MemoryMin"),
    String(64 * 1024 * 1024),
  );
  expect("install: ssh has its memory minimum", await property("ssh.service", "MemoryMin"), String(64 * 1024 * 1024));

  const started = await oomdStart();
  const second = await installGuard();
  expect("second install: exit code", String(second.code), "0");
  expect("second install: systemd-oomd is not restarted", await oomdStart(), started);

  const cronLeak = await runOutsideLeak("cron", guardedSettings);
  expect("cron leak: the leak is stopped", String(cronLeak.leakStopped), "true");
  expect("cron leak: OpenBot is not stopped", cronLeak.openBot, "active, 0 restarts");
  expect("cron leak: the other cron processes continue", String(cronLeak.neighborRuns), "true");
  const serviceLeak = await runOutsideLeak("service", guardedSettings);
  expect("service leak: the leak is stopped", String(serviceLeak.leakStopped), "true");
  expect("service leak: OpenBot is not stopped", serviceLeak.openBot, "active, 0 restarts");

  const leak = await runLeak(guardedSettings);
  expect("leak: the unit grows past 1 GB", String(leak.peakMb > GROWN_MB), "true");
  expect("leak: systemd-oomd stops the unit", String(leak.oomdKills > 0), "true");
  expect("leak: the unit starts again", String(leak.restarts > 0), "true");
  expect("leak: the kernel OOM killer does not act", String(leak.kernelKills), "0");
  expect("leak: SSH stays responsive", String(leak.slowestSshMs < RESPONSIVE_MS), "true");
  return { cronLeak, serviceLeak, leak };
}

async function installGuard(): Promise<CommandResult> {
  const result = await ssh(
    `set -euo pipefail; source ${REMOTE}/openbot-hosted-update; set +e; install_memory_guard ${REMOTE}`,
  );
  if (result.code !== 0) logger.error("The guard install failed.", { stderr: result.stderr.slice(-2000) });
  return result;
}

interface Leaks {
  cronLeak: OutsideLeakResult;
  serviceLeak: OutsideLeakResult;
  leak: LeakResult;
}

interface OutsideLeakResult {
  seconds: number;
  leakStopped: boolean;
  openBot: string;
  neighborRuns: boolean;
  kills: string[];
}

async function runOutsideLeak(
  place: "cron" | "service",
  guardedSettings: readonly string[],
): Promise<OutsideLeakResult> {
  const openBotUnit = [
    "[Service]",
    `ExecStart=/usr/bin/python3 ${IDLE_PROGRAM}`,
    "Restart=always",
    "RestartSec=10",
    ...guardedSettings,
    "",
  ].join("\n");
  await upload(UNIT, openBotUnit);
  await upload(OUTSIDE_UNIT, `[Service]\nExecStart=/usr/bin/python3 ${OUTSIDE_PROGRAM}\n`);
  await sshOk(
    [
      "set -e",
      `install -d -m 0755 ${LEAK_DIRECTORY}`,
      `install -m 0755 ${REMOTE}/idle.py ${REMOTE}/neighbor.py ${REMOTE}/outside.py ${REMOTE}/cron-job.sh ${LEAK_DIRECTORY}/`,
      `install -m 0644 ${REMOTE}/${UNIT} ${REMOTE}/${OUTSIDE_UNIT} /etc/systemd/system/`,
      `systemctl daemon-reload; systemctl reset-failed; systemctl start ${UNIT}`,
    ].join("\n"),
  );
  await delay(OPENBOT_START_MS);
  const since = (await sshOk("date +%s")).trim();
  const start = Date.now();
  let leakStarted = false;
  let leakStopped = false;
  try {
    await sshOk(
      place === "cron"
        ? `printf '* * * * * root ${CRON_JOB}\\n' >${CRON_TABLE}; chmod 0644 ${CRON_TABLE}`
        : `systemctl start ${OUTSIDE_UNIT}`,
    );
    while (Date.now() - start < OUTSIDE_LEAK_DEADLINE_MS && !leakStopped) {
      await delay(POLL_MS);
      const runs = await processRuns(OUTSIDE_PROGRAM);
      leakStarted ||= runs;
      leakStopped = leakStarted && !runs;
    }
    const state = await active(UNIT);
    const restarts = await property(UNIT, "NRestarts");
    const kills = await sshOk(`journalctl --since @${since} -o cat | grep -E "^Killed|ut of memory: Killed" || true`);
    return {
      seconds: Math.round((Date.now() - start) / 1000),
      leakStopped,
      openBot: `${state}, ${restarts} restarts`,
      neighborRuns: await processRuns(CRON_NEIGHBOR),
      kills: kills.trim().split("\n"),
    };
  } finally {
    await ssh(
      [
        `rm -f ${CRON_TABLE}`,
        `systemctl stop ${UNIT} ${OUTSIDE_UNIT}`,
        `pkill -9 -f ^/usr/bin/python3.${OUTSIDE_PROGRAM}`,
        `pkill -9 -f ^/usr/bin/python3.${CRON_NEIGHBOR}`,
        `rm -f /etc/systemd/system/${UNIT} /etc/systemd/system/${OUTSIDE_UNIT} /run/openbot-${NAME}.lock`,
        `rm -rf ${LEAK_DIRECTORY}`,
        "systemctl daemon-reload",
      ].join("; "),
    );
  }
}

async function processRuns(program: string): Promise<boolean> {
  return (await ssh(`pgrep -f ^/usr/bin/python3.${program}`)).code === 0;
}

async function property(unit: string, name: string): Promise<string> {
  return (await sshOk(`systemctl show -p ${name} --value -- ${unit}`)).trim();
}

async function cronLimits(): Promise<{ memory: string; swap: string }> {
  const [memory = 0, swap = 0, total = 1] = (
    await sshOk(
      `cat ${CRON_CGROUP}/memory.max ${CRON_CGROUP}/memory.swap.max; awk '/^MemTotal:/ { print $2 * 1024 }' /proc/meminfo`,
    )
  )
    .trim()
    .split("\n")
    .map(Number);
  return { memory: (memory / total).toFixed(2), swap: (swap / total).toFixed(2) };
}

interface LeakResult {
  seconds: number;
  oomdKills: number;
  kernelKills: number;
  restarts: number;
  slowestSshMs: number;
  peakMb: number;
}

async function runLeak(guardedSettings: readonly string[]): Promise<LeakResult> {
  const unit = [
    "[Service]",
    "Type=simple",
    "DynamicUser=yes",
    `ExecStart=/usr/bin/python3 -u ${LEAK_PROGRAM}`,
    "Restart=always",
    "RestartSec=10",
    ...guardedSettings,
    "",
  ].join("\n");
  const since = (await sshOk("date +%s")).trim();
  await upload(UNIT, unit);
  await sshOk(
    `install -D -m 0644 ${REMOTE}/leak.py ${LEAK_PROGRAM} && install -m 0644 ${REMOTE}/${UNIT} /etc/systemd/system/${UNIT} && systemctl daemon-reload`,
  );
  const start = Date.now();
  let slowestSshMs = 0;
  let oomdKills = 0;
  let restarts = 0;
  let peakMb = 0;
  try {
    await sshOk(`systemctl start ${UNIT}`);
    while (Date.now() - start < LEAK_DEADLINE_MS) {
      await delay(POLL_MS);
      const asked = Date.now();
      const sample = await ssh(
        `systemctl show ${UNIT} -p MemoryCurrent --value; journalctl -u systemd-oomd.service --since @${since} -o cat | grep -c "Killed .*${UNIT}" || true`,
      );
      slowestSshMs = Math.max(slowestSshMs, Date.now() - asked);
      const [memory = "", kills = ""] = sample.stdout.trim().split("\n");
      peakMb = Math.max(peakMb, Math.round((Number(memory) || 0) / 1_048_576));
      oomdKills = Number(kills) || 0;
      if (oomdKills > 0) break;
    }
    if (oomdKills > 0) restarts = await waitForRestart();
  } finally {
    await ssh(
      `systemctl stop ${UNIT}; rm -f /etc/systemd/system/${UNIT}; rm -rf ${LEAK_DIRECTORY}; systemctl daemon-reload`,
    );
  }
  const kernelKills = await sshOk(`journalctl -k --since @${since} -o cat | grep -c "Out of memory: Killed" || true`);
  await ssh(`rm -rf ${REMOTE}`);
  return {
    seconds: Math.round((Date.now() - start) / 1000),
    oomdKills,
    kernelKills: Number(kernelKills.trim()) || 0,
    restarts,
    slowestSshMs,
    peakMb,
  };
}

async function waitForRestart(): Promise<number> {
  const start = Date.now();
  while (Date.now() - start < RESTART_DEADLINE_MS) {
    const restarts = Number((await sshOk(`systemctl show ${UNIT} -p NRestarts --value`)).trim()) || 0;
    if (restarts > 0) return restarts;
    await delay(POLL_MS);
  }
  return 0;
}

async function packageState(): Promise<"installed" | "missing"> {
  const state = await ssh(
    "dpkg -s systemd-oomd 2>/dev/null | grep -qx 'Status: install ok installed' && echo installed",
  );
  return state.stdout.trim() === "installed" ? "installed" : "missing";
}

async function remoteFile(path: string): Promise<string> {
  return (await ssh(`cat ${path}`)).stdout;
}

async function active(unit: string): Promise<string> {
  return (await ssh(`systemctl is-active ${unit}`)).stdout.trim();
}

async function busName(): Promise<"acquired" | "missing"> {
  const result = await ssh("busctl --timeout=5 status org.freedesktop.oom1 >/dev/null");
  return result.code === 0 ? "acquired" : "missing";
}

async function oomdStart(): Promise<string> {
  return (await sshOk("systemctl show systemd-oomd.service -p ActiveEnterTimestampMonotonic --value")).trim();
}

function parseOptions(args: readonly string[]): Options {
  const host = args.find((arg) => !arg.startsWith("--"));
  if (!host || !/^root@[A-Za-z0-9.:-]+$/u.test(host)) {
    throw new Error("usage: bun scripts/hosting/memory-guard-e2e.ts root@<test machine> [--fresh]");
  }
  return { host, fresh: args.includes("--fresh") };
}

await main();
