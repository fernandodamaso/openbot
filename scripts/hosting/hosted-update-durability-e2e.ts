import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";

const NAME = "hosted-update-durability-e2e";
const ROOT = resolve(import.meta.dirname, "../..");
const OUT = join(ROOT, ".openbot-build", NAME);
const HOSTED_UPDATE = join(ROOT, "scripts", "hosting", "openbot-hosted-update");
const OLD_VERSION = "9.9.8";
const NEW_VERSION = "9.9.9";
const MEBIBYTE = 1024 * 1024;
const REACHABLE_PACKAGE = "openbot-e2e-reachable";
const UNREACHABLE_PACKAGE = "openbot-e2e-unreachable";
const logger = createOpenBotLogger(NAME);

const HARNESS = `
source "$1"
INSTALL=$2
EVENTS=$3
SNAPSHOTS=$4
RESTORE=$5/restore
recover() { :; }
systemctl() { echo 0; }
install_hosting() { echo install_hosting >>"$EVENTS"; }
sync() {
  local snapshot
  [ -n "$SNAPSHOTS" ] || return 0
  snapshot="$SNAPSHOTS/$(find "$SNAPSHOTS" -mindepth 1 -maxdepth 1 | wc -l)"
  cp -a "$INSTALL" "$snapshot"
  echo "sync $* -> \${snapshot##*/}" >>"$EVENTS"
}
case $6 in
  apply) apply ;;
  boot) boot ;;
  stage) stage_release "$7" ;;
esac
`;

const PACKAGES_HARNESS = `
source "$1"
EVENTS=$2
installed_package() { return 1; }
dpkg() { :; }
apt-cache() { echo "  Candidate: 1"; }
apt-get() {
  case "$*" in
    *--simulate*) ;;
    *" install "*${UNREACHABLE_PACKAGE}*) return 100 ;;
    *" install "*) echo "\${*: -1}" >>"$EVENTS" ;;
  esac
}
"$3" "$4"
echo continued >>"$EVENTS"
`;

const MEMORY_RULES_HARNESS = `
source "$1"
UNIT_DIRECTORY=$2
EVENTS=$3
systemctl() { echo "systemctl $*" >>"$EVENTS"; }
guard_memory_outside_openbot
`;

const TMPFS_HARNESS = `
source "$1"
INSTALL=$2
UNIT_DIRECTORY=$3
RESTORE=$4/restore
TMP_MOUNT_UNIT=$4/usr-tmp.mount
TMP_MOUNT_FROM_FSTAB=$4/gen-tmp.mount
FSTAB_FILE=$4/fstab
MEMINFO_FILE=$5
EVENTS=$6
findmnt() {
  local target=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --target) target=$2; shift 2 ;;
      *) shift ;;
    esac
  done
  case "$target" in
    /dev/shm) [ -n "$E2E_DEV_SHM" ] && echo "$E2E_DEV_SHM" || return 1 ;;
    /tmp) [ -n "$E2E_TMP" ] && echo "$E2E_TMP" || return 1 ;;
    *) return 1 ;;
  esac
}
mount() { echo "mount $*" >>"$EVENTS"; }
systemctl() {
  echo "systemctl $*" >>"$EVENTS"
  case "$*" in
    "mask --quiet tmp.mount") ln -s /dev/null "$UNIT_DIRECTORY/tmp.mount" ;;
  esac
}
"$7"
`;

interface CrashRecovery {
  snapshot: string;
  markers: string[];
  recovered: boolean;
}

function writeRelease(directory: string, version: string): void {
  mkdirSync(join(directory, "resources"), { recursive: true });
  writeFileSync(join(directory, "openbot.desktop"), `[Desktop Entry]\nX-AppImage-Version=${version}\n`);
  writeFileSync(join(directory, "openbot"), Buffer.alloc(MEBIBYTE, version));
  writeFileSync(join(directory, "resources", "app.asar"), Buffer.alloc(MEBIBYTE, `asar-${version}`));
}

function runStep(
  step: "apply" | "boot" | "stage",
  install: string,
  work: string,
  snapshots: string,
  source = "",
): string[] {
  const events = join(work, `${step}-events`);
  writeFileSync(events, "");
  const result = spawnSync(
    "bash",
    ["-c", HARNESS, NAME, HOSTED_UPDATE, install, events, snapshots, work, step, source],
    {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "" },
    },
  );
  assert.equal(result.status, 0, `The ${step} step failed: ${result.stderr}`);
  return readFileSync(events, "utf8").split("\n").filter(Boolean);
}

function filesIn(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: "utf8" }).sort();
}

function sameTree(expected: string, actual: string): boolean {
  if (!existsSync(actual)) return false;
  const files = filesIn(expected);
  if (JSON.stringify(files) !== JSON.stringify(filesIn(actual))) return false;
  return files.every((file) => {
    const path = join(expected, file);
    if (statSync(path).isDirectory()) return statSync(join(actual, file)).isDirectory();
    return readFileSync(path).equals(readFileSync(join(actual, file)));
  });
}

function markersIn(install: string): string[] {
  return [".applying", "staged", "staged.ready"].filter((name) => existsSync(join(install, name)));
}

function recoverFromEachSnapshot(snapshots: string, expected: string, work: string): CrashRecovery[] {
  return readdirSync(snapshots)
    .sort((left, right) => Number(left) - Number(right))
    .map((snapshot) => {
      const install = join(snapshots, snapshot);
      const markers = markersIn(install);
      runStep("boot", install, work, "");
      return { snapshot, markers, recovered: sameTree(expected, join(install, "app")) };
    });
}

function applyScenario(directory: string) {
  const work = join(directory, "apply");
  const install = join(work, "install");
  const expected = join(work, "expected");
  const snapshots = join(work, "snapshots");
  mkdirSync(snapshots, { recursive: true });
  writeRelease(join(install, "app"), OLD_VERSION);
  writeRelease(join(install, "staged"), NEW_VERSION);
  writeFileSync(join(install, "staged.ready"), `${NEW_VERSION}\n`);
  writeRelease(expected, NEW_VERSION);

  const events = runStep("apply", install, work, snapshots);
  assert.deepEqual(
    events.map((event) => event.replace(/ -> \d+$/u, "").replaceAll(install, "$INSTALL")),
    ["sync -f $INSTALL", "sync -f $INSTALL/app", "install_hosting", "sync -f $INSTALL /etc", "sync -f $INSTALL"],
    "The update must write the marker, the new release and the hosting files to disk before it removes its markers, and the removal of the markers before it removes the staged release.",
  );
  assert.deepEqual(markersIn(install), [], "The update left a marker or the staged release.");
  assert.ok(sameTree(expected, join(install, "app")), "The new release is not complete.");

  const recoveries = recoverFromEachSnapshot(snapshots, expected, work);
  for (const recovery of recoveries) {
    assert.ok(
      recovery.recovered,
      `A stop after the write to disk ${recovery.snapshot} (markers: ${recovery.markers.join(", ") || "none"}) did not give the complete new release at the next start.`,
    );
  }
  assert.deepEqual(
    recoveries.at(-1)?.markers,
    ["staged"],
    "The removal of the markers was not on disk before the staged release was removed.",
  );
  return { events, recoveries };
}

function stageScenario(directory: string) {
  const work = join(directory, "stage");
  const install = join(work, "install");
  const source = join(work, "source");
  const snapshots = join(work, "snapshots");
  mkdirSync(install, { recursive: true });
  mkdirSync(snapshots, { recursive: true });
  writeRelease(source, NEW_VERSION);

  const events = runStep("stage", install, work, snapshots, source);
  assert.equal(events.length, 2, "Staging must write the staged release, then staged.ready, to disk.");
  const durable = join(snapshots, "0");
  assert.ok(
    sameTree(source, join(durable, "staged")),
    "The staged release was not complete when it was written to disk.",
  );
  assert.ok(!existsSync(join(durable, "staged.ready")), "staged.ready existed before the staged release was on disk.");
  assert.equal(
    readFileSync(join(snapshots, "1", "staged.ready"), "utf8").trim(),
    NEW_VERSION,
    "staged.ready was not on disk when staging ended.",
  );
  return { events };
}

function installPackages(work: string, step: "install_packages" | "install_optional_packages") {
  const events = join(work, `${step}-events`);
  const list = join(work, "packages.txt");
  writeFileSync(events, "");
  writeFileSync(list, `${UNREACHABLE_PACKAGE}\n${REACHABLE_PACKAGE}\n`);
  const { status } = spawnSync("bash", ["-c", PACKAGES_HARNESS, NAME, HOSTED_UPDATE, events, step, list], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "" },
  });
  return { status, events: readFileSync(events, "utf8").split("\n").filter(Boolean) };
}

function packagesScenario(directory: string) {
  const work = join(directory, "packages");
  mkdirSync(work, { recursive: true });
  const optional = installPackages(work, "install_optional_packages");
  assert.deepEqual(
    optional,
    { status: 0, events: [REACHABLE_PACKAGE, "continued"] },
    "A failed download of an optional package stopped the update.",
  );
  const required = installPackages(work, "install_packages");
  assert.deepEqual(
    required,
    { status: 100, events: [] },
    "A failed download of a required package did not stop the update.",
  );
  return { optional, required };
}

function memoryRulesScenario(directory: string) {
  const work = join(directory, "memory-rules");
  const units = join(work, "units");
  const events = join(work, "events");
  mkdirSync(units, { recursive: true });
  writeFileSync(events, "");

  const run = () => {
    const result = spawnSync("bash", ["-c", MEMORY_RULES_HARNESS, NAME, HOSTED_UPDATE, units, events], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "" },
    });
    assert.equal(result.status, 0, `guard_memory_outside_openbot failed: ${result.stderr}`);
  };

  run();
  const expectedRules = {
    "cron.service.d/50-openbot.conf": "[Service]\nMemoryMax=50%\nMemorySwapMax=25%\nOOMPolicy=continue\n",
    "-.slice.d/50-openbot.conf": "[Slice]\nManagedOOMSwap=kill\n",
    "system.slice.d/50-openbot.conf": "[Slice]\nMemoryMin=128M\n",
    "systemd-oomd.service.d/50-openbot.conf": "[Service]\nMemoryMin=64M\n",
    "ssh.service.d/50-openbot.conf": "[Service]\nMemoryMin=64M\n",
  };
  for (const [relativePath, expectedContent] of Object.entries(expectedRules)) {
    assert.equal(
      readFileSync(join(units, relativePath), "utf8"),
      expectedContent,
      `Unexpected content in ${relativePath}.`,
    );
  }
  const firstEvents = readFileSync(events, "utf8").split("\n").filter(Boolean);
  assert.deepEqual(firstEvents, ["systemctl daemon-reload"]);

  writeFileSync(events, "");
  run();
  const secondEvents = readFileSync(events, "utf8").split("\n").filter(Boolean);
  assert.deepEqual(secondEvents, [], "The second memory rules run must not reload systemd.");
  return { rules: Object.keys(expectedRules), firstEvents, secondEvents };
}

function runTmpfsStep(
  work: string,
  step: "limit_dev_shm" | "keep_tmp_on_disk",
  options: {
    memTotalKib: number;
    devShm?: string;
    tmp?: string;
    selfHosted?: boolean;
    devShmUnit?: boolean;
    fstab?: string;
  },
): { events: string[]; stdout: string } {
  const install = join(work, "install");
  const units = join(work, "units");
  const meminfo = join(work, "meminfo");
  const events = join(work, "events");
  mkdirSync(join(install, "hosted"), { recursive: true });
  mkdirSync(units, { recursive: true });
  writeFileSync(join(work, "usr-tmp.mount"), "[Mount]\nWhat=tmpfs\n");
  writeFileSync(meminfo, `MemTotal:       ${options.memTotalKib} kB\n`);
  writeFileSync(events, "");
  if (options.selfHosted) writeFileSync(join(install, "hosted", "mode"), "self\n");
  else rmSync(join(install, "hosted", "mode"), { force: true });
  if (options.devShmUnit) writeFileSync(join(units, "dev-shm.mount"), "[Mount]\n");
  else rmSync(join(units, "dev-shm.mount"), { force: true });
  if (options.fstab !== undefined) writeFileSync(join(work, "fstab"), options.fstab);
  else rmSync(join(work, "fstab"), { force: true });

  const result = spawnSync(
    "bash",
    ["-c", TMPFS_HARNESS, NAME, HOSTED_UPDATE, install, units, work, meminfo, events, step],
    {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "",
        E2E_DEV_SHM: options.devShm ?? "",
        E2E_TMP: options.tmp ?? "",
      },
    },
  );
  assert.equal(result.status, 0, `${step} failed: ${result.stderr}`);
  return {
    events: readFileSync(events, "utf8").split("\n").filter(Boolean),
    stdout: result.stdout.trim(),
  };
}

function tmpfsLimitsScenario(directory: string) {
  const work = join(directory, "tmpfs-limits");
  mkdirSync(work, { recursive: true });
  const gib = 1024 * 1024 * 1024;

  const shm16 = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${8 * gib} ${2 * MEBIBYTE}`,
  });
  assert.deepEqual(shm16.events, [`mount -o remount,size=${2 * gib} /dev/shm`]);

  const shm4 = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 4 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${2 * gib} ${2 * MEBIBYTE}`,
  });
  assert.deepEqual(shm4.events, [`mount -o remount,size=${gib} /dev/shm`]);

  const shmAlreadySmall = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${2 * gib} ${2 * MEBIBYTE}`,
  });
  assert.deepEqual(shmAlreadySmall.events, []);

  const shmFull = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${8 * gib} ${2 * gib - 16 * MEBIBYTE}`,
  });
  assert.deepEqual(shmFull.events, [`mount -o remount,size=${2 * gib + 48 * MEBIBYTE} /dev/shm`]);

  const shmNearFull = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${8 * gib} ${8 * gib - 16 * MEBIBYTE}`,
  });
  assert.deepEqual(shmNearFull.events, []);

  const shmCustomUnit = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${8 * gib} ${2 * MEBIBYTE}`,
    devShmUnit: true,
  });
  assert.deepEqual(shmCustomUnit.events, []);

  const shmFstab = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${8 * gib} ${2 * MEBIBYTE}`,
    fstab: "# comment\ntmpfs\t/dev/shm\ttmpfs\tdefaults,size=4G\t0\t0\n",
  });
  assert.deepEqual(shmFstab.events, []);

  const shmFstabCommented = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${8 * gib} ${2 * MEBIBYTE}`,
    fstab: "# tmpfs /dev/shm tmpfs defaults,size=4G 0 0\n/dev/sda2 / ext4 defaults 0 1\n",
  });
  assert.deepEqual(shmFstabCommented.events, [`mount -o remount,size=${2 * gib} /dev/shm`]);

  const shmSelfHosted = runTmpfsStep(work, "limit_dev_shm", {
    memTotalKib: 16 * 1024 * 1024,
    devShm: `/dev/shm tmpfs ${8 * gib} ${2 * MEBIBYTE}`,
    selfHosted: true,
  });
  assert.deepEqual(shmSelfHosted.events, []);

  const tmpFirst = runTmpfsStep(work, "keep_tmp_on_disk", {
    memTotalKib: 16 * 1024 * 1024,
    tmp: `/tmp tmpfs ${8 * gib} ${16 * MEBIBYTE}`,
  });
  assert.equal(tmpFirst.stdout, "The next boot puts /tmp on the disk.");
  assert.deepEqual(tmpFirst.events, ["systemctl mask --quiet tmp.mount", `mount -o remount,size=${gib} /tmp`]);

  const tmpSecond = runTmpfsStep(work, "keep_tmp_on_disk", {
    memTotalKib: 16 * 1024 * 1024,
    tmp: `/tmp tmpfs ${gib} ${16 * MEBIBYTE}`,
  });
  assert.equal(tmpSecond.stdout, "");
  assert.deepEqual(tmpSecond.events, []);

  const tmpOnDisk = runTmpfsStep(work, "keep_tmp_on_disk", {
    memTotalKib: 16 * 1024 * 1024,
    tmp: `/ ext4 ${200 * gib} ${80 * gib}`,
  });
  assert.equal(tmpOnDisk.stdout, "");
  assert.deepEqual(tmpOnDisk.events, []);

  return { shm16: shm16.events, shm4: shm4.events, tmpFirst: tmpFirst.events, tmpSecond: tmpSecond.events };
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const directory = mkdtempSync(join(tmpdir(), `${NAME}-`));
try {
  const apply = applyScenario(directory);
  const stage = stageScenario(directory);
  const packages = packagesScenario(directory);
  const memoryRules = memoryRulesScenario(directory);
  const tmpfsLimits = tmpfsLimitsScenario(directory);
  const report = { ok: true, checkedAt: new Date().toISOString(), apply, stage, packages, memoryRules, tmpfsLimits };
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  logger.info(`Passed. Report: ${join(OUT, "report.json")}`);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
