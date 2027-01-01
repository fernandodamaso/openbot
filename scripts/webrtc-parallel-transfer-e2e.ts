import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeTeamProtocolV2FileChunk,
  decodeTeamProtocolV2FileControlFrame,
  encodeTeamProtocolV2FileChunk,
  encodeTeamProtocolV2Frame,
} from "@openbot/contracts/team-protocol/v2";
import { createRemoteFileReceiver } from "@openbot/team-client/file-download";
import { createRemoteFileSender } from "@openbot/team-client/file-upload";
import { Effect } from "effect";
import { RemoteWorkflowError } from "../src/main/remote-service-effects";
import type { TeamWebRtcChannel } from "../src/main/team-webrtc-bridge";
import { TeamFileChangedError, TeamWebRtcFileTransfer } from "../src/main/team-webrtc-file-transfer";

async function testOutOfOrderAndOverlap() {
  const payload = randomBytes(180 * 1024);
  const sha256 = createHash("sha256").update(payload).digest("hex");
  const transferId = randomUUID();
  const receiver = createRemoteFileReceiver(
    () => Effect.void,
    () => true,
    () => null,
    () => undefined,
    () => false,
    () => undefined,
    () => true,
  );
  const release = receiver.allow(payload.byteLength, undefined, undefined, "req-1", true);
  try {
    await Effect.runPromise(
      receiver.receive(
        encodeTeamProtocolV2Frame(
          {
            version: 2,
            type: "file-open",
            transferId,
            name: "sample.bin",
            mimeType: "application/octet-stream",
            size: payload.byteLength,
            sha256,
            requestId: "req-1",
          },
          true,
        ),
        true,
      ),
    );
    const makeChunk = (offset: number, length: number) => {
      const encoded = encodeTeamProtocolV2FileChunk({
        transferId,
        offset,
        bytes: payload.subarray(offset, offset + length),
      });
      return encoded.buffer instanceof ArrayBuffer ? encoded.buffer : new Uint8Array(encoded).buffer;
    };
    await Effect.runPromise(receiver.receive(makeChunk(110 * 1024, 60 * 1024), true));
    await Effect.runPromise(receiver.receive(makeChunk(170 * 1024, 10 * 1024), true));
    await Effect.runPromise(receiver.receive(makeChunk(50 * 1024, 60 * 1024), true));
    await Effect.runPromise(
      receiver.receive(encodeTeamProtocolV2Frame({ version: 2, type: "file-complete", transferId }), true),
    );
    await Effect.runPromise(receiver.receive(makeChunk(0, 60 * 1024), true));
    const received = await Effect.runPromise(receiver.take(transferId));
    assert.ok("bytes" in received && received.bytes);
    assert.equal(Buffer.compare(Buffer.from(received.bytes), payload), 0);
  } finally {
    release();
    receiver.clear();
  }
}

async function testObservableSenderWindowAndChangedFile(dir: string) {
  const size = 20 * 1024 * 1024;
  const payload = randomBytes(size);
  const sha256 = createHash("sha256").update(payload).digest("hex");
  const filePath = join(dir, "window.bin");
  await writeFile(filePath, payload);
  const info = await stat(filePath);

  const dataListeners = new Set<(peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer) => void>();
  const disconnectedListeners = new Set<(peerId: string) => void>();
  let lastAcked = 0;
  let maxAheadBytes = 0;
  let chunksSeen = 0;
  let heldChunk: ArrayBuffer | null = null;
  let released = false;
  let receiverError: Error | null = null;

  const receiver = createRemoteFileReceiver(
    (frame) =>
      Effect.sync(() => {
        const parsed = decodeTeamProtocolV2FileControlFrame(frame);
        if (parsed.type === "file-ack") lastAcked = parsed.receivedThrough;
        for (const fn of dataListeners) fn("peer-1", "files", frame);
      }),
    () => true,
    () => null,
    () => undefined,
    () => false,
    () => undefined,
    () => true,
  );
  const releaseAllow = receiver.allow(size, undefined, undefined, undefined, true);
  let chain = Promise.resolve();
  const deliver = (data: string | ArrayBuffer) => {
    chain = chain.then(async () => {
      if (receiverError) return;
      try {
        await Effect.runPromise(receiver.receive(data));
      } catch (error) {
        receiverError = error instanceof Error ? error : new Error(String(error));
      }
    });
    return chain;
  };
  const maybeReleaseHeld = (ahead: number) => {
    if (!released && heldChunk && ahead >= 11 * 1024 * 1024) {
      released = true;
      const chunk = heldChunk;
      heldChunk = null;
      void deliver(chunk);
    }
  };
  const send: ConstructorParameters<typeof TeamWebRtcFileTransfer>[0]["send"] = (_peerId, _channel, data) =>
    Effect.tryPromise({
      try: async () => {
        if (typeof data !== "string") {
          chunksSeen += 1;
          const { offset } = decodeTeamProtocolV2FileChunk(data);
          const ahead = offset - lastAcked;
          maxAheadBytes = Math.max(maxAheadBytes, ahead);
          if (chunksSeen === 4 && !released) {
            heldChunk = data;
            return;
          }
          maybeReleaseHeld(ahead);
        }
        await deliver(data);
        if (receiverError) throw receiverError;
      },
      catch: (cause) => new RemoteWorkflowError({ cause }),
    });
  const bridge: ConstructorParameters<typeof TeamWebRtcFileTransfer>[0] = {
    send,
    sendBatch: (peerId, channel, items) =>
      Effect.gen(function* () {
        for (const item of items) {
          yield* send(peerId, channel, item);
          yield* Effect.sleep(0);
        }
      }),
    disconnectPeer: () => Effect.void,
    hasParallelLanes: () => true,
    on(event: "data" | "disconnected", listener: never) {
      if (event === "data") dataListeners.add(listener);
      else disconnectedListeners.add(listener);
    },
    off(event: "data" | "disconnected", listener: never) {
      if (event === "data") dataListeners.delete(listener);
      else disconnectedListeners.delete(listener);
    },
  };

  const transfer = new TeamWebRtcFileTransfer(bridge, join(dir, "recv-window"), 15_000);
  transfer.setPeerAuthenticated("peer-1", true);
  try {
    let changedRejected = false;
    try {
      await Effect.runPromise(
        transfer.sendLocalFile("peer-1", {
          path: filePath,
          start: 0,
          size,
          mtimeMs: info.mtimeMs - 1000,
          fullFile: true,
          sha256,
          name: "window.bin",
          mimeType: "application/octet-stream",
        }),
      );
    } catch (error) {
      changedRejected =
        (error instanceof Error && String(error.message).includes("changed")) ||
        (typeof error === "object" &&
          error !== null &&
          "cause" in error &&
          error.cause instanceof TeamFileChangedError);
    }
    assert.equal(changedRejected, true);

    const sent = await Effect.runPromise(
      transfer.sendLocalFile("peer-1", {
        path: filePath,
        start: 0,
        size,
        mtimeMs: info.mtimeMs,
        fullFile: true,
        sha256,
        name: "window.bin",
        mimeType: "application/octet-stream",
      }),
    );
    await chain;
    const got = await Effect.runPromise(receiver.take(sent.transferId));
    assert.equal(receiverError, null);
    assert.equal(released, true);
    assert.ok(maxAheadBytes < 14 * 1024 * 1024, `maxAheadBytes=${maxAheadBytes}`);
    assert.ok("bytes" in got && got.bytes && got.bytes.byteLength === size);
  } finally {
    releaseAllow();
    receiver.clear();
    await Effect.runPromise(transfer.stop());
  }

  let uploadAcked = 0;
  let uploadMaxAhead = 0;
  let uploadChunks = 0;
  let uploadHeld: ArrayBuffer | null = null;
  let uploadReleased = false;
  let uploadError: Error | null = null;
  const uploadReceiver = createRemoteFileReceiver(
    (frame) =>
      Effect.sync(() => {
        const parsed = decodeTeamProtocolV2FileControlFrame(frame);
        if (parsed.type === "file-ack") uploadAcked = parsed.receivedThrough;
        sender.receive(frame);
      }),
    () => true,
    () => null,
    () => undefined,
    () => false,
    () => undefined,
    () => true,
  );
  const releaseUpload = uploadReceiver.allow(size, undefined, undefined, undefined, true);
  let uploadChain = Promise.resolve();
  const deliverUpload = (data: string | ArrayBuffer) => {
    uploadChain = uploadChain.then(async () => {
      if (uploadError) return;
      try {
        await Effect.runPromise(uploadReceiver.receive(data));
      } catch (error) {
        uploadError = error instanceof Error ? error : new Error(String(error));
      }
    });
    return uploadChain;
  };
  const sender = createRemoteFileSender(
    (data) =>
      Effect.tryPromise({
        try: async () => {
          if (typeof data !== "string") {
            uploadChunks += 1;
            const { offset } = decodeTeamProtocolV2FileChunk(data);
            const ahead = offset - uploadAcked;
            uploadMaxAhead = Math.max(uploadMaxAhead, ahead);
            if (uploadChunks === 4 && !uploadReleased) {
              uploadHeld = data;
              return;
            }
            if (!uploadReleased && uploadHeld && ahead >= 11 * 1024 * 1024) {
              uploadReleased = true;
              const held = uploadHeld;
              uploadHeld = null;
              void deliverUpload(held);
            }
          }
          await deliverUpload(data);
          if (uploadError) throw uploadError;
        },
        catch: (cause) => cause,
      }),
    () => randomUUID(),
    undefined,
    () => true,
  );
  try {
    const id = await Effect.runPromise(
      sender.upload({
        name: "window.bin",
        mimeType: "application/octet-stream",
        base64: "",
        bytes: new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength),
        maxBytes: size,
      }),
    );
    await uploadChain;
    const got = await Effect.runPromise(uploadReceiver.take(id));
    assert.equal(uploadError, null);
    assert.equal(uploadReleased, true);
    assert.ok(uploadMaxAhead < 14 * 1024 * 1024, `uploadMaxAhead=${uploadMaxAhead}`);
    assert.ok("bytes" in got && got.bytes && got.bytes.byteLength === size);
  } finally {
    releaseUpload();
    uploadReceiver.clear();
  }
}

async function testPermanentDroppedChunkRecovery(dir: string) {
  const size = 3 * 1024 * 1024;
  const payload = randomBytes(size);
  const sha256 = createHash("sha256").update(payload).digest("hex");
  const filePath = join(dir, "drop.bin");
  await writeFile(filePath, payload);
  const info = await stat(filePath);

  const dataListeners = new Set<(peerId: string, channel: TeamWebRtcChannel, data: string | ArrayBuffer) => void>();
  const disconnectedListeners = new Set<(peerId: string) => void>();
  let droppedOnce = false;
  let opensSeen = 0;
  let receiverError: Error | null = null;

  const receiver = createRemoteFileReceiver(
    (frame) =>
      Effect.sync(() => {
        for (const fn of dataListeners) fn("peer-1", "files", frame);
      }),
    () => true,
    () => null,
    () => undefined,
    () => false,
    () => undefined,
    () => true,
  );
  const releaseAllow = receiver.allow(size, undefined, undefined, "req-drop", true);
  let chain = Promise.resolve();
  const deliver = (data: string | ArrayBuffer) => {
    chain = chain.then(async () => {
      if (receiverError) return;
      try {
        await Effect.runPromise(receiver.receive(data, true));
      } catch (error) {
        receiverError = error instanceof Error ? error : new Error(String(error));
      }
    });
    return chain;
  };
  const send: ConstructorParameters<typeof TeamWebRtcFileTransfer>[0]["send"] = (_peerId, _channel, data) =>
    Effect.tryPromise({
      try: async () => {
        if (typeof data === "string") {
          const frame = decodeTeamProtocolV2FileControlFrame(data, true);
          if (frame.type === "file-open") opensSeen += 1;
        } else {
          const chunk = decodeTeamProtocolV2FileChunk(data);
          if (!droppedOnce && chunk.offset === 120 * 1024) {
            droppedOnce = true;
            return;
          }
        }
        await deliver(data);
        if (receiverError) throw receiverError;
      },
      catch: (cause) => new RemoteWorkflowError({ cause }),
    });
  const bridge: ConstructorParameters<typeof TeamWebRtcFileTransfer>[0] = {
    send,
    sendBatch: (peerId, channel, items) =>
      Effect.gen(function* () {
        for (const item of items) {
          yield* send(peerId, channel, item);
        }
      }),
    disconnectPeer: () => Effect.void,
    hasParallelLanes: () => true,
    on(event: "data" | "disconnected", listener: never) {
      if (event === "data") dataListeners.add(listener);
      else disconnectedListeners.add(listener);
    },
    off(event: "data" | "disconnected", listener: never) {
      if (event === "data") dataListeners.delete(listener);
      else disconnectedListeners.delete(listener);
    },
  };
  const transfer = new TeamWebRtcFileTransfer(bridge, join(dir, "recv-drop"), 20_000);
  transfer.setPeerAuthenticated("peer-1", true);
  try {
    const sent = await Effect.runPromise(
      transfer.sendLocalFile("peer-1", {
        path: filePath,
        start: 0,
        size,
        mtimeMs: info.mtimeMs,
        fullFile: true,
        sha256,
        name: "drop.bin",
        mimeType: "application/octet-stream",
        requestId: "req-drop",
      }),
    );
    await chain;
    const got = await Effect.runPromise(receiver.take(sent.transferId));
    assert.equal(receiverError, null);
    assert.equal(droppedOnce, true);
    assert.ok(opensSeen >= 2, `opensSeen=${opensSeen}`);
    assert.ok("bytes" in got && got.bytes && Buffer.compare(Buffer.from(got.bytes), payload) === 0);
  } finally {
    releaseAllow();
    receiver.clear();
    await Effect.runPromise(transfer.stop());
  }
}

async function testMixedLanesDoNotFreeze() {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "webrtc-mixed-lanes-child.ts")], {
    stdout: "pipe",
    stderr: "inherit",
    timeout: 20_000,
    killSignal: "SIGKILL",
  });
  const [output, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  assert.equal(exitCode, 0, "The sender did not finish on lanes with different delays.");
  assert.deepEqual(JSON.parse(output), {
    lanesForOldHost: 1,
    lanesForNewHost: 4,
    mixed: { announcesMixedLanes: true, openLanes: 4, accepted: 256, expected: 256 },
  });
}

const dir = await mkdtemp(join(tmpdir(), "openbot-webrtc-parallel-e2e-"));
try {
  await testOutOfOrderAndOverlap();
  await testObservableSenderWindowAndChangedFile(dir);
  await testPermanentDroppedChunkRecovery(dir);
  await testMixedLanesDoNotFreeze();
  process.stdout.write(
    `${JSON.stringify({
      status: "passed",
      checks: [
        "outOfOrderAndOverlap",
        "observableSenderWindowAndChangedFile",
        "permanentDroppedChunkRecovery",
        "mixedLanesDoNotFreeze",
      ],
    })}\n`,
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
