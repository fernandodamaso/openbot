import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2Frame,
} from "@openbot/contracts/team-protocol/v2";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Result } from "effect";
import { createRemoteFileReceiver, type RefusedLargeFile } from "../packages/team-client/src/file-download";
import { MOBILE_ATTACHMENT_BYTES } from "../packages/team-client/src/file-upload";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import type { TeamWebRtcBridge } from "../src/main/team-webrtc-bridge";
import { TeamWebRtcFileTransfer } from "../src/main/team-webrtc-file-transfer";

type BridgeEvents = TeamWebRtcBridge extends EventEmitter<infer Events> ? Events : never;

const FILE_BYTES = MOBILE_ATTACHMENT_BYTES + 512 * 1024;
const MIME_TYPE = "application/pdf";
const PHONE = "phone";
const STALE_REQUEST = "request-stale";
const RETRY_REQUEST = "request-retry";
const OLD_HOST_REQUEST = "request-old-host";
const RESUMED_REQUEST = "request-resumed";
const STOPPED_REQUEST = "request-stopped";
const UNSIZED_REQUEST = "request-unsized";
const CONFIRMED_REQUEST = "request-confirmed";
const UNSIZED_OLD_HOST_REQUEST = "request-unsized-old-host";
const TOO_LARGE_TEXT = sourceText("error.remote.attachmentTooLarge");
const REPEATED_RESUMED_CHUNK = 5;
const FAILED_RESUMED_CHUNK = 10;
const HOST_RESUME_MILLISECONDS = 30_000;
const LEFT_AFTER_CHUNKS = 40;
const LEFT_CASE_DEADLINE_MS = 15_000;
const CHUNKS_SENT_BEFORE_CANCEL_ARRIVES = 3;

interface LeftDownloadReport {
  leftResult: string;
  leftChunksSent: number;
  retryResult: string;
  retryBytesEqual: boolean;
}

interface StaleDownloadReport {
  status: "failed" | "passed";
  fileBytes: number;
  staleOpensSent: number;
  staleResult: string | null;
  retryResult: string | null;
  retryBytesEqual: boolean;
  progressBeforeRetry: number;
  oldHostResult: string | null;
  oldHostBytesEqual: boolean;
  resumedOpensSent: number;
  resumedResult: string | null;
  resumedBytesEqual: boolean;
  stoppedResult: string | null;
  unsizedResult: string | null;
  unsizedOldHostResult: string | null;
  refusedFiles: { requestId: string; file: RefusedLargeFile }[];
  confirmedResult: string | null;
  confirmedBytesEqual: boolean;
  left: Record<string, LeftDownloadReport>;
  answeredFirstBytesEqual: boolean;
  otherRequestEndedBytesEqual: boolean;
  phoneErrors: string[];
  error?: string;
}

const report: StaleDownloadReport = {
  status: "failed",
  fileBytes: FILE_BYTES,
  staleOpensSent: 0,
  staleResult: null,
  retryResult: null,
  retryBytesEqual: false,
  progressBeforeRetry: 0,
  oldHostResult: null,
  oldHostBytesEqual: false,
  resumedOpensSent: 0,
  resumedResult: null,
  resumedBytesEqual: false,
  stoppedResult: null,
  unsizedResult: null,
  unsizedOldHostResult: null,
  refusedFiles: [],
  confirmedResult: null,
  confirmedBytesEqual: false,
  left: {},
  answeredFirstBytesEqual: false,
  otherRequestEndedBytesEqual: false,
  phoneErrors: [],
};

class HostBridge extends EventEmitter<BridgeEvents> {
  deliver: (data: string | ArrayBuffer) => void = () => {};
  settled: (() => Promise<void>) | null = null;
  chunkFate: () => "deliver" | "refuse" | "repeat" = () => "deliver";
  readonly send: TeamWebRtcBridge["send"] = (_peerId, _channel, data) => {
    const fate = typeof data === "string" ? "deliver" : this.chunkFate();
    if (fate === "refuse")
      return Effect.fail(new RemoteWorkflowError({ cause: new Error("The channel did not take the frame.") }));
    const { settled } = this;
    const delivered = Effect.sync(() => {
      this.deliver(data);
      if (fate === "repeat") this.deliver(data);
    });
    return settled ? delivered.pipe(Effect.andThen(Effect.promise(settled))) : delivered;
  };
  readonly disconnectPeer: TeamWebRtcBridge["disconnectPeer"] = () => Effect.void;
}

const directory = await mkdtemp(join(tmpdir(), "openbot-webrtc-stale-download-"));
const bridge = new HostBridge();
const host = new TeamWebRtcFileTransfer(bridge, join(directory, "host"), HOST_RESUME_MILLISECONDS);
const pendingRequests = new Set<string>();
const phone = createRemoteFileReceiver(
  (data) => Effect.sync(() => queueMicrotask(() => bridge.emit("data", PHONE, "files", data))),
  (requestId) => pendingRequests.has(requestId),
  undefined,
  undefined,
  undefined,
  (requestId, file) => report.refusedFiles.push({ requestId, file }),
);

let phoneAway = false;
let phoneQueue: Promise<void> = Promise.resolve();
const staleOpenWaiters: (() => void)[] = [];
bridge.deliver = (data) => {
  if (typeof data === "string") {
    const frame = decodeTeamProtocolV2FileControlFrame(data);
    if (frame.type === "file-open" && frame.name === "stale.pdf") {
      report.staleOpensSent += 1;
      for (const wake of staleOpenWaiters.splice(0)) wake();
    }
    if (frame.type === "file-open" && frame.name === "resumed.pdf") report.resumedOpensSent += 1;
  }
  if (phoneAway) return;
  phoneQueue = phoneQueue.then(() =>
    Effect.runPromise(phone.receive(data, true)).then(
      () => undefined,
      (error: unknown) => {
        report.phoneErrors.push(error instanceof Error ? error.message : String(error));
      },
    ),
  );
};
const nextStaleOpen = () => new Promise<void>((resolve) => staleOpenWaiters.push(resolve));

const bytes = new Uint8Array(randomBytes(FILE_BYTES));
const written: string[] = [];
const target = {
  ref: "file:///retry.pdf",
  write: (base64: string, append: boolean) =>
    Effect.sync(() => {
      if (!append) written.length = 0;
      written.push(base64);
    }),
};
const savedBytesEqual = (file: { base64: string } | { file: { size: number } }) =>
  "file" in file && file.file.size === FILE_BYTES && Buffer.from(written.join(""), "base64").equals(Buffer.from(bytes));
const sendFile = (name: string, requestId: string | undefined) =>
  Effect.runPromise(
    Effect.result(
      host.sendStream(PHONE, { name, mimeType: MIME_TYPE, body: [bytes], expectedSize: FILE_BYTES, requestId }),
    ),
  );

async function withinDeadline<T>(work: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), LEFT_CASE_DEADLINE_MS);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

async function leaveAndDownloadAgain(name: string, sendsRequestIds: boolean): Promise<LeftDownloadReport> {
  const start = (requestId: string) => {
    pendingRequests.add(requestId);
    const release = phone.allow(FILE_BYTES, MIME_TYPE, target, requestId);
    const end = () => {
      pendingRequests.delete(requestId);
      release();
    };
    return { end, sent: sendFile(`${requestId}.pdf`, sendsRequestIds ? requestId : undefined) };
  };
  written.length = 0;
  const chunks = new Map<string, number>();
  let leave = () => {};
  const left = new Promise<void>((resolve) => {
    leave = resolve;
  });
  let leftTransferId: string | null = null;
  const deliver = bridge.deliver;
  bridge.settled = () => phoneQueue;
  bridge.deliver = (data) => {
    deliver(data);
    if (typeof data === "string") return;
    const { transferId } = decodeTeamProtocolV2FileChunk(data);
    leftTransferId ??= transferId;
    const count = (chunks.get(transferId) ?? 0) + 1;
    chunks.set(transferId, count);
    if (transferId === leftTransferId && count === LEFT_AFTER_CHUNKS) leave();
  };
  try {
    const first = start(`${name}-left`);
    await left;
    first.end();
    const second = start(`${name}-retry`);
    const retry = await withinDeadline(second.sent, `${name}: the download after the return did not finish.`);
    const retryBytesEqual =
      Result.isSuccess(retry) && savedBytesEqual(await Effect.runPromise(phone.take(retry.success.transferId)));
    second.end();
    return {
      leftResult: describe(await first.sent),
      leftChunksSent: chunks.get(leftTransferId ?? "") ?? 0,
      retryResult: describe(retry),
      retryBytesEqual,
    };
  } finally {
    bridge.deliver = deliver;
    bridge.settled = null;
  }
}

async function downloadAnsweredBeforeItsLastFrame(): Promise<boolean> {
  const requestId = "request-answered-first";
  const deliver = bridge.deliver;
  let deliverLastFrame = () => {};
  written.length = 0;
  pendingRequests.add(requestId);
  const release = phone.allow(FILE_BYTES, MIME_TYPE, target, requestId);
  bridge.deliver = (data) => {
    if (typeof data === "string" && decodeTeamProtocolV2FileControlFrame(data).type === "file-complete")
      deliverLastFrame = () => deliver(data);
    else deliver(data);
  };
  try {
    const sent = await sendFile("answered-first.pdf", requestId);
    if (Result.isFailure(sent)) return false;
    pendingRequests.delete(requestId);
    const taken = Effect.runPromise(phone.take(sent.success.transferId));
    deliverLastFrame();
    return savedBytesEqual(await withinDeadline(taken, "The answered download did not finish."));
  } finally {
    release();
    bridge.deliver = deliver;
  }
}

async function downloadWhileAnotherRequestEnds(): Promise<boolean> {
  const endOther = phone.allow(FILE_BYTES, MIME_TYPE, undefined, "request-other");
  const release = phone.allow(FILE_BYTES, MIME_TYPE, undefined, "request-live");
  const deliver = bridge.deliver;
  let chunks = 0;
  bridge.settled = () => phoneQueue;
  bridge.deliver = (data) => {
    deliver(data);
    if (typeof data === "string") return;
    chunks += 1;
    if (chunks === LEFT_AFTER_CHUNKS) endOther();
  };
  try {
    const sent = await withinDeadline(
      sendFile("other-request-ended.pdf", undefined),
      "The download did not finish after another request ended.",
    );
    if (Result.isFailure(sent)) return false;
    const file = await Effect.runPromise(phone.take(sent.success.transferId));
    return "base64" in file && Buffer.from(file.base64, "base64").equals(Buffer.from(bytes));
  } finally {
    release();
    bridge.deliver = deliver;
    bridge.settled = null;
  }
}

const describe = (result: Result.Result<unknown, { cause: unknown }>) =>
  Result.isSuccess(result)
    ? "delivered"
    : result.failure.cause instanceof Error
      ? result.failure.cause.message
      : String(result.failure.cause);

try {
  const fixtures = new URL("../packages/contracts/src/team-protocol/fixtures/v2/", import.meta.url);
  const fixture = JSON.parse(await readFile(new URL("file-open-request-id.json", fixtures), "utf8"));
  const released = JSON.parse(await readFile(new URL("file-open.json", fixtures), "utf8"));
  assert.deepEqual(decodeTeamProtocolV2FileControlFrame(fixture), released);
  assert.deepEqual(decodeTeamProtocolV2FileControlFrame({ ...fixture, requestId: false }), released);
  const correlated = decodeTeamProtocolV2FileControlFrame(fixture, true);
  assert.deepEqual(correlated, fixture);
  assert.deepEqual(JSON.parse(encodeTeamProtocolV2Frame(correlated)), released);
  assert.deepEqual(JSON.parse(encodeTeamProtocolV2Frame(correlated, true)), fixture);
  assert.throws(() => decodeTeamProtocolV2FileControlFrame({ ...fixture, requestId: false }, true));
  host.setPeerAuthenticated(PHONE, true);
  phoneAway = true;
  pendingRequests.add(STALE_REQUEST);
  const releaseStale = phone.allow(FILE_BYTES, MIME_TYPE, undefined, STALE_REQUEST);
  const firstStaleOpen = nextStaleOpen();
  const stale = Effect.runPromise(
    Effect.result(
      host.sendStream(PHONE, {
        name: "stale.pdf",
        mimeType: MIME_TYPE,
        body: [bytes],
        expectedSize: FILE_BYTES,
        requestId: STALE_REQUEST,
      }),
    ),
  );
  await firstStaleOpen;

  host.setPeerAuthenticated(PHONE, false);
  pendingRequests.delete(STALE_REQUEST);
  releaseStale();
  phone.clear();

  phoneAway = false;
  pendingRequests.add(RETRY_REQUEST);
  const releaseRetry = phone.allow(FILE_BYTES, MIME_TYPE, target, RETRY_REQUEST);
  let retryStarted = false;
  const stopWatch = phone.watch(
    FILE_BYTES,
    () => {
      if (!retryStarted) report.progressBeforeRetry += 1;
    },
    RETRY_REQUEST,
  );
  const resentStaleOpen = nextStaleOpen();
  host.setPeerAuthenticated(PHONE, true);
  await resentStaleOpen;
  await phoneQueue;

  retryStarted = true;
  const retry = await Effect.runPromise(
    Effect.result(
      host.sendStream(PHONE, {
        name: "retry.pdf",
        mimeType: MIME_TYPE,
        body: [bytes],
        expectedSize: FILE_BYTES,
        requestId: RETRY_REQUEST,
      }),
    ),
  );
  report.retryResult = describe(retry);
  if (Result.isSuccess(retry)) {
    const file = await Effect.runPromise(phone.take(retry.success.transferId));
    report.retryBytesEqual = savedBytesEqual(file);
  }
  pendingRequests.delete(RETRY_REQUEST);
  releaseRetry();
  stopWatch();
  report.staleResult = describe(await stale);

  written.length = 0;
  pendingRequests.add(OLD_HOST_REQUEST);
  const releaseOldHost = phone.allow(FILE_BYTES, MIME_TYPE, target, OLD_HOST_REQUEST);
  const oldHost = await Effect.runPromise(
    Effect.result(host.sendStream(PHONE, { name: "old-host.pdf", mimeType: MIME_TYPE, body: [bytes] })),
  );
  report.oldHostResult = describe(oldHost);
  if (Result.isSuccess(oldHost))
    report.oldHostBytesEqual = savedBytesEqual(await Effect.runPromise(phone.take(oldHost.success.transferId)));
  pendingRequests.delete(OLD_HOST_REQUEST);
  releaseOldHost();

  written.length = 0;
  pendingRequests.add(RESUMED_REQUEST);
  const releaseResumed = phone.allow(FILE_BYTES, MIME_TYPE, target, RESUMED_REQUEST);
  let resumedChunks = 0;
  bridge.chunkFate = () => {
    resumedChunks += 1;
    if (resumedChunks === REPEATED_RESUMED_CHUNK) return "repeat";
    return resumedChunks === FAILED_RESUMED_CHUNK ? "refuse" : "deliver";
  };
  const resumed = await Effect.runPromise(
    Effect.result(
      host.sendStream(PHONE, {
        name: "resumed.pdf",
        mimeType: MIME_TYPE,
        body: [bytes],
        expectedSize: FILE_BYTES,
        requestId: RESUMED_REQUEST,
      }),
    ),
  );
  bridge.chunkFate = () => "deliver";
  report.resumedResult = describe(resumed);
  if (Result.isSuccess(resumed))
    report.resumedBytesEqual = savedBytesEqual(await Effect.runPromise(phone.take(resumed.success.transferId)));
  pendingRequests.delete(RESUMED_REQUEST);
  releaseResumed();

  written.length = 0;
  pendingRequests.add(STOPPED_REQUEST);
  const releaseStopped = phone.allow(FILE_BYTES, MIME_TYPE, target, STOPPED_REQUEST);
  let stoppedChunks = 0;
  bridge.chunkFate = () => {
    stoppedChunks += 1;
    if (stoppedChunks !== FAILED_RESUMED_CHUNK) return "deliver";
    pendingRequests.delete(STOPPED_REQUEST);
    return "refuse";
  };
  const stopped = await Effect.runPromise(
    Effect.result(
      host.sendStream(PHONE, {
        name: "stopped.pdf",
        mimeType: MIME_TYPE,
        body: [bytes],
        expectedSize: FILE_BYTES,
        requestId: STOPPED_REQUEST,
      }),
    ),
  );
  bridge.chunkFate = () => "deliver";
  report.stoppedResult = describe(stopped);
  releaseStopped();

  const sendVideo = (requestId: string | undefined) =>
    Effect.runPromise(
      Effect.result(
        host.sendStream(PHONE, {
          name: "video.mp4",
          mimeType: "application/octet-stream",
          body: [bytes],
          expectedSize: FILE_BYTES,
          requestId,
        }),
      ),
    );
  pendingRequests.add(UNSIZED_REQUEST);
  report.unsizedResult = describe(await sendVideo(UNSIZED_REQUEST));
  pendingRequests.delete(UNSIZED_REQUEST);

  written.length = 0;
  pendingRequests.add(CONFIRMED_REQUEST);
  const releaseConfirmed = phone.allow(FILE_BYTES, undefined, target, CONFIRMED_REQUEST);
  const confirmed = await sendVideo(CONFIRMED_REQUEST);
  report.confirmedResult = describe(confirmed);
  if (Result.isSuccess(confirmed))
    report.confirmedBytesEqual = savedBytesEqual(await Effect.runPromise(phone.take(confirmed.success.transferId)));
  pendingRequests.delete(CONFIRMED_REQUEST);
  releaseConfirmed();

  pendingRequests.add(UNSIZED_OLD_HOST_REQUEST);
  report.unsizedOldHostResult = describe(await sendVideo(undefined));
  pendingRequests.delete(UNSIZED_OLD_HOST_REQUEST);

  report.left.requestIds = await leaveAndDownloadAgain("request-ids", true);
  report.left.noRequestIds = await leaveAndDownloadAgain("no-request-ids", false);
  report.answeredFirstBytesEqual = await downloadAnsweredBeforeItsLastFrame();
  report.otherRequestEndedBytesEqual = await downloadWhileAnotherRequestEnds();

  assert.ok(report.staleOpensSent >= 2, "The host must send the stale file-open again after the reconnect.");
  assert.equal(report.retryResult, "delivered", "The retried download must not lose its place to the stale one.");
  assert.ok(report.retryBytesEqual, "The phone must save the same bytes for the retried download.");
  assert.equal(
    report.staleResult,
    "The attachment download is no longer active.",
    "The phone must refuse the transfer of a download it stopped.",
  );
  assert.equal(report.progressBeforeRetry, 0, "The stale transfer must not show progress on the retried download.");
  assert.equal(report.oldHostResult, "delivered", "A host that sends no request ID must still deliver.");
  assert.ok(report.oldHostBytesEqual, "The phone must save the same bytes from a host that sends no request ID.");
  assert.ok(report.resumedOpensSent >= 2, "The host must send the file-open again after a failed chunk.");
  assert.equal(report.resumedResult, "delivered", "The phone must resume a transfer that it still has.");
  assert.ok(report.resumedBytesEqual, "The phone must save the same bytes after the resume.");
  assert.equal(
    report.stoppedResult,
    "The attachment download is no longer active.",
    "The phone must not resume a download that it stopped.",
  );
  assert.equal(report.unsizedResult, TOO_LARGE_TEXT, "The host must get the size limit text, which clients translate.");
  assert.deepEqual(
    report.refusedFiles,
    [{ requestId: UNSIZED_REQUEST, file: { name: "video.mp4", size: FILE_BYTES } }],
    "The phone must learn the name and size of the refused file.",
  );
  assert.equal(report.confirmedResult, "delivered", "The phone must get the file after it asks with the exact size.");
  assert.ok(report.confirmedBytesEqual, "The phone must save the same bytes in parts.");
  assert.equal(
    report.unsizedOldHostResult,
    TOO_LARGE_TEXT,
    "A host that sends no request ID must still get the size limit text.",
  );
  for (const [hostKind, result] of Object.entries(report.left)) {
    assert.equal(result.retryResult, "delivered", `${hostKind}: the download after the return must finish.`);
    assert.ok(result.retryBytesEqual, `${hostKind}: the left download must not write to the new file.`);
    assert.equal(
      result.leftResult,
      "The attachment download is no longer active.",
      `${hostKind}: the phone must stop the download that it left.`,
    );
    assert.ok(
      result.leftChunksSent <= LEFT_AFTER_CHUNKS + CHUNKS_SENT_BEFORE_CANCEL_ARRIVES,
      `${hostKind}: the host must stop at the cancel, but it sent ${result.leftChunksSent} chunks.`,
    );
  }
  assert.ok(report.answeredFirstBytesEqual, "A download must finish when the answer arrives before its last frame.");
  assert.ok(
    report.otherRequestEndedBytesEqual,
    "An old host's download must finish when another request ends during it.",
  );
  assert.deepEqual(report.phoneErrors, [], "The phone must not fail a frame.");
  report.status = "passed";
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${report.error}\n`);
  process.exitCode = 1;
} finally {
  phone.clear();
  await Effect.runPromise(host.stop());
  await rm(directory, { recursive: true, force: true });
  const artifactDirectory = new URL("../.openbot-build/", import.meta.url);
  await mkdir(artifactDirectory, { recursive: true });
  await writeFile(new URL("webrtc-stale-download-e2e.json", artifactDirectory), `${JSON.stringify(report, null, 2)}\n`);
}
process.stdout.write(`${JSON.stringify(report)}\n`);
