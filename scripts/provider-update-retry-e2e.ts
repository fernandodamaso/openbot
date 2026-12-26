import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { appendFile, chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { noteManagedStartFailure } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { ProviderRuntimeFailure } from "../src/main/provider-runtime-effects";
import { ProviderRuntimeManager, type ProviderRuntimeManagerOptions } from "../src/main/provider-runtime-manager";
import { fakeCodexRelease, nextRuntimeStatus } from "./provider-fakes/managed-runtime";

const OUT = resolve(import.meta.dirname, "../.openbot-build/provider-update-retry-e2e");
const WAIT_MS = 30_000;
const VERSION = "999.0.0";
const root = await mkdtemp(join(tmpdir(), "openbot-provider-update-retry-"));

interface FailedTry {
  phase: string;
  version: string | null;
  archiveRequests: number;
  installKept: boolean;
  archiveKept: boolean;
}

interface Retry {
  phase: string;
  version: string | null;
  archiveRequests: number;
  archiveKept: boolean;
  starts: number;
}

interface BlockedTries {
  keepsWorkingCopy: boolean[];
  messages: (string | null)[];
  blockedCopyKept: boolean;
}

interface Report {
  passed: boolean;
  withOlderCopy?: { failedTry: FailedTry; retry: Retry };
  damagedOlderCopy?: { failedTry: FailedTry; retry: Retry };
  onlyCopy?: { failedTry: FailedTry; retry: Retry };
  cancelledWait?: { phase: string; version: string | null; installKept: boolean };
  blockedByWindows?: Record<
    "older" | "olderStoppedOnce" | "damaged" | "none" | "installedCli" | "failingInstalledCli",
    BlockedTries
  >;
  movedPin?: { fallback: string | null; afterDownloadFailure: string | null; afterChange: string | null };
  error?: string;
}

const report: Report = { passed: false };

const { archive, license, lock } = fakeCodexRelease(root, VERSION, { host: "", rg: "" });

let archiveRequests = 0;
const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.endsWith("/LICENSE")) return new Response(license);
  if (url.endsWith(".tar.gz")) {
    archiveRequests += 1;
    return new Response(archive, { headers: { "content-length": String(archive.length) } });
  }
  return new Response("not found", { status: 404 });
};

async function writeStore(name: string, olderCopy: "usable" | "damaged" | null) {
  const store = join(root, name, "store");
  const downloads = join(root, name, "downloads");
  mkdirSync(store, { recursive: true });
  mkdirSync(downloads, { recursive: true });
  if (olderCopy) {
    const olderVersion = "0.1.0";
    const olderBin = join(store, "codex", "linux-x64", olderVersion, "bin");
    mkdirSync(olderBin, { recursive: true });
    writeFileSync(join(olderBin, "codex"), `#!/bin/sh\necho "codex-cli ${olderVersion}"\n`);
    await chmod(join(olderBin, "codex"), 0o755);
    if (olderCopy === "damaged")
      writeFileSync(join(store, "codex", "linux-x64", `.${olderVersion}.verified.json`), "{}");
  }
  return { store, downloads };
}

async function runBlockedByWindows(
  name: string,
  olderCopy: "usable" | "damaged" | null,
  installedCli: "works" | "fails" | null = null,
  stoppedOnce = false,
) {
  const { store, downloads } = await writeStore(name, olderCopy);
  const tries: BlockedTries = { keepsWorkingCopy: [], messages: [], blockedCopyKept: false };
  const manager = new ProviderRuntimeManager({
    root: store,
    downloadRoot: downloads,
    platform: "linux",
    architecture: "x64",
    lock,
    fetchImpl,
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    providerFails: () => installedCli === "fails",
    updateRuntime: (_runtime, install, _signal, _onWait, keepsWorkingCopy) =>
      install().pipe(
        Effect.flatMap(() => {
          tries.keepsWorkingCopy.push(keepsWorkingCopy);
          return Effect.fail(
            new ProviderRuntimeFailure({ cause: new Error(sourceText("error.provider.windowsBlocked")) }),
          );
        }),
      ),
  });
  try {
    await runCauseEffect(manager.initialize());
    if (installedCli) manager.setSystemVersion("codex", "0.2.0");
    const older = manager.executablePath("codex");
    if (stoppedOnce && older) noteManagedStartFailure(older);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(runCauseEffect(manager.downloadAndWait("codex")));
      tries.messages.push(manager.getStatus().providers.codex.message);
    }
    tries.blockedCopyKept = existsSync(join(store, "codex", "linux-x64", VERSION));
    return tries;
  } finally {
    await runCauseEffect(manager.stop()).catch(() => undefined);
  }
}

async function runScenario(name: string, olderCopy: "usable" | "damaged" | null) {
  const { store, downloads } = await writeStore(name, olderCopy);
  archiveRequests = 0;
  let starts = 0;
  const manager = new ProviderRuntimeManager({
    root: store,
    downloadRoot: downloads,
    platform: "linux",
    architecture: "x64",
    lock,
    fetchImpl,
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    updateRuntime: (_runtime, install) =>
      install().pipe(
        Effect.flatMap(() => {
          starts += 1;
          return starts === 1
            ? Effect.fail(new ProviderRuntimeFailure({ cause: new Error("ChatGPT did not answer in time.") }))
            : Effect.void;
        }),
      ),
  });

  const codexPhase = (phase: string) =>
    nextRuntimeStatus(manager, `Codex to be ${phase}`, (snapshot) => snapshot.providers.codex.phase === phase, WAIT_MS);
  const archiveKept = () =>
    readdirSync(downloads).some((entry) => entry.startsWith("codex-") && entry.includes(".partial"));
  const installRoot = join(store, "codex", "linux-x64", VERSION);

  try {
    const failed = codexPhase("download-error");
    await runCauseEffect(manager.download("codex"));
    const failure = await failed;
    const failedTry: FailedTry = {
      phase: failure.providers.codex.phase,
      version: failure.providers.codex.version,
      archiveRequests,
      installKept: existsSync(join(installRoot, "bin", "codex")),
      archiveKept: archiveKept(),
    };

    writeFileSync(join(downloads, "codex-linux-x64-0.1.0.partial"), "old");
    writeFileSync(join(downloads, "codex-linux-x64-0.1.0.partial.json"), "{}");
    const ready = codexPhase("ready");
    await runCauseEffect(manager.download("codex"));
    const done = await ready;
    const retry: Retry = {
      phase: done.providers.codex.phase,
      version: done.providers.codex.version,
      archiveRequests,
      archiveKept: archiveKept(),
      starts,
    };
    return { failedTry, retry };
  } finally {
    await runCauseEffect(manager.stop()).catch(() => undefined);
  }
}

async function runCancelledWait() {
  const { store, downloads } = await writeStore("cancelled-wait", null);
  const manager = new ProviderRuntimeManager({
    root: store,
    downloadRoot: downloads,
    platform: "linux",
    architecture: "x64",
    lock,
    fetchImpl,
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
    updateRuntime: (_runtime, _install, signal, onWait) =>
      Effect.callback<void, ProviderRuntimeFailure>((resume) => {
        onWait();
        signal.addEventListener("abort", () =>
          resume(Effect.fail(new ProviderRuntimeFailure({ cause: signal.reason }))),
        );
      }),
  });
  const waiting = nextRuntimeStatus(
    manager,
    "the update wait",
    (snapshot) => snapshot.providers.codex.progress === 100,
    WAIT_MS,
  );
  try {
    await runCauseEffect(manager.download("codex"));
    await waiting;
    const cancelled = await runCauseEffect(manager.cancel("codex"));
    return {
      phase: cancelled.providers.codex.phase,
      version: cancelled.providers.codex.version,
      installKept: existsSync(join(store, "codex", "linux-x64", VERSION)),
    };
  } finally {
    await runCauseEffect(manager.stop()).catch(() => undefined);
  }
}

async function runMovedPin() {
  const options: ProviderRuntimeManagerOptions = {
    root: join(root, "moved-pin", "store"),
    downloadRoot: join(root, "moved-pin", "downloads"),
    platform: "linux",
    architecture: "x64",
    availableDiskBytes: async () => Number.MAX_SAFE_INTEGER,
  };
  const previous = new ProviderRuntimeManager({ ...options, lock, fetchImpl });
  let executable: string | null;
  try {
    await runCauseEffect(previous.initialize());
    await runCauseEffect(previous.downloadAndWait("codex"));
    executable = previous.executablePath("codex");
  } finally {
    await runCauseEffect(previous.stop());
  }
  assert.ok(executable);

  const nextVersion = "999.1.0";
  const nextLock = { ...lock, codex: { ...lock.codex, version: nextVersion, tag: `rust-v${nextVersion}` } };
  const openNext = () =>
    new ProviderRuntimeManager({
      ...options,
      lock: nextLock,
      fetchImpl: async () => new Response(null, { status: 404 }),
    });
  const next = openNext();
  let fallback: string | null;
  let afterDownloadFailure: string | null;
  try {
    await runCauseEffect(next.initialize());
    fallback = next.getStatus().providers.codex.version;
    assert.equal(fallback, VERSION);
    assert.equal(next.executablePath("codex"), executable);
    await assert.rejects(runCauseEffect(next.downloadAndWait("codex")));
    afterDownloadFailure = next.getStatus().providers.codex.version;
    assert.equal(afterDownloadFailure, VERSION);
    assert.equal(next.executablePath("codex"), executable);
  } finally {
    await runCauseEffect(next.stop());
  }

  await appendFile(executable, "\n");
  const reopened = openNext();
  try {
    await runCauseEffect(reopened.initialize());
    const afterChange = reopened.getStatus().providers.codex.version;
    assert.equal(afterChange, null);
    assert.notEqual(reopened.executablePath("codex"), executable);
    assert.ok(existsSync(executable));
    return { fallback, afterDownloadFailure, afterChange };
  } finally {
    await runCauseEffect(reopened.stop());
  }
}

try {
  const withOlderCopy = await runScenario("with-older-copy", "usable");
  report.withOlderCopy = withOlderCopy;
  const onlyCopy = await runScenario("only-copy", null);
  report.onlyCopy = onlyCopy;
  const damagedOlderCopy = await runScenario("damaged-older-copy", "damaged");
  report.damagedOlderCopy = damagedOlderCopy;
  assert.equal(damagedOlderCopy.failedTry.version, null);
  assert.ok(damagedOlderCopy.failedTry.installKept);
  assert.equal(damagedOlderCopy.retry.version, VERSION);
  assert.equal(damagedOlderCopy.retry.archiveRequests, 1);
  const cancelledWait = await runCancelledWait();
  report.cancelledWait = cancelledWait;
  report.movedPin = await runMovedPin();
  report.blockedByWindows = {
    older: await runBlockedByWindows("blocked-older-copy", "usable"),
    olderStoppedOnce: await runBlockedByWindows("blocked-older-copy-stopped-once", "usable", null, true),
    damaged: await runBlockedByWindows("blocked-damaged-copy", "damaged"),
    none: await runBlockedByWindows("blocked-first-install", null),
    installedCli: await runBlockedByWindows("blocked-installed-cli", null, "works"),
    failingInstalledCli: await runBlockedByWindows("blocked-failing-installed-cli", null, "fails"),
  };
  const blocked = sourceText("error.provider.windowsBlocked");
  const blockedUpdate = sourceText("error.provider.windowsBlockedUpdate", { provider: "ChatGPT" });
  const kept: BlockedTries = {
    keepsWorkingCopy: [true, true],
    messages: [blockedUpdate, blockedUpdate],
    blockedCopyKept: false,
  };
  const notKept: BlockedTries = {
    keepsWorkingCopy: [false, false],
    messages: [blocked, blocked],
    blockedCopyKept: true,
  };
  assert.deepEqual(report.blockedByWindows, {
    older: kept,
    olderStoppedOnce: kept,
    damaged: notKept,
    none: notKept,
    installedCli: kept,
    failingInstalledCli: { ...kept, messages: [blocked, blocked] },
  });

  report.passed =
    withOlderCopy.failedTry.version === "0.1.0" &&
    withOlderCopy.failedTry.archiveRequests === 1 &&
    !withOlderCopy.failedTry.installKept &&
    withOlderCopy.failedTry.archiveKept &&
    withOlderCopy.retry.version === VERSION &&
    withOlderCopy.retry.archiveRequests === 1 &&
    !withOlderCopy.retry.archiveKept &&
    withOlderCopy.retry.starts === 2 &&
    onlyCopy.failedTry.phase === "download-error" &&
    onlyCopy.failedTry.version === null &&
    onlyCopy.failedTry.archiveRequests === 1 &&
    onlyCopy.failedTry.installKept &&
    !onlyCopy.failedTry.archiveKept &&
    onlyCopy.retry.version === VERSION &&
    onlyCopy.retry.archiveRequests === 1 &&
    onlyCopy.retry.starts === 2 &&
    cancelledWait.phase !== "ready" &&
    cancelledWait.version === null &&
    !cancelledWait.installKept;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.passed) process.exitCode = 1;
}
