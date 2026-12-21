import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, watch, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Effect, Exit, Result } from "effect";
import { restartActivityGeneration as generation } from "../src/backend/restart-activity";
import type { TeamWebRtcBridge } from "../src/main/team-webrtc-bridge";
import { TeamWebRtcFileTransfer } from "../src/main/team-webrtc-file-transfer";

type PeerEvents = TeamWebRtcBridge extends EventEmitter<infer T> ? T : never;
type Termination = "stop" | "failure" | "stop-open" | "stop-web";

async function spool(directory: string, action: Termination) {
  const frames: string[] = [];
  const unexpected = (operation: string) => {
    frames.push(operation);
    return Effect.die(new Error("An incomplete upload must stay local."));
  };
  const transport = Object.assign(new EventEmitter<PeerEvents>(), {
    send: () => unexpected("send"),
    disconnectPeer: () => unexpected("disconnect"),
  });
  const service = new TeamWebRtcFileTransfer(transport, directory);
  const input = new PassThrough();
  const generationBefore = generation();
  const bytes = Buffer.from(`Pending attachment for ${action}\n`);
  assert(!service.hasActiveTransfers());
  const transfer = Effect.runPromiseExit(
    service.sendStream("receiver", {
      name: "notes.txt",
      mimeType: "text/plain",
      body: action === "stop-web" ? PassThrough.toWeb(input).readable : input,
    }),
  );
  try {
    const watcher = watch(directory, { signal: AbortSignal.timeout(10000) });
    let bytesOnDisk = 0;
    for await (const change of writeAndObserve(watcher, input, bytes)) {
      if (!change.filename?.endsWith(".outgoing")) continue;
      const body = await readFile(join(directory, change.filename));
      if (body.length < bytes.length) continue;
      assert.deepEqual(body, bytes);
      bytesOnDisk = body.length;
      break;
    }
    assert.equal(bytesOnDisk, bytes.length);
    assert(!input.readableEnded);
    const activeWhileWriting = service.hasActiveTransfers();
    const generationDuring = generation();
    assert(activeWhileWriting && generationDuring > generationBefore);
    assert.deepEqual(frames, []);
    const brokenStream = new Error("Source closed during upload");
    const closed = action === "failure" ? undefined : Effect.runPromise(service.stop());
    if (action === "failure" || action === "stop") input.destroy(brokenStream);
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      input.destroy(new Error("Timed out waiting for cancellation"));
    }, 5000);
    try {
      await closed;
      if (closed) assert(input.destroyed && !expired);
    } finally {
      clearTimeout(deadline);
    }
    const failure = Exit.findError(await transfer);
    assert(Result.isSuccess(failure));
    const error = failure.success.cause;
    if (closed) {
      assert(error instanceof Error);
      assert.equal(error.name, "AbortError");
    } else assert.equal(error, brokenStream);
    const inactiveAfterCleanup = !service.hasActiveTransfers();
    const temporaryFileRemoved = (await readdir(directory)).length === 0;
    assert(inactiveAfterCleanup && temporaryFileRemoved);
    assert.equal(frames.length, 0);
    return {
      action,
      bytesOnDisk,
      activeWhileWriting,
      generationBefore,
      generationDuring,
      inactiveAfterCleanup,
      temporaryFileRemoved,
      peerFrames: frames.length,
    };
  } finally {
    input.destroy();
    await Effect.runPromise(service.stop());
    await transfer;
  }
}

async function* writeAndObserve<T>(events: AsyncIterable<T>, stream: PassThrough, payload: Buffer) {
  const cursor = events[Symbol.asyncIterator]();
  try {
    const opened = cursor.next();
    stream.write(payload);
    let next = await opened;
    while (!next.done) {
      yield next.value;
      next = await cursor.next();
    }
  } finally {
    await cursor.return?.();
  }
}

const scenarios = [];
let error: string | undefined;
try {
  for (const action of ["failure", "stop", "stop-open", "stop-web"] as const) {
    const working = await mkdtemp(join(tmpdir(), `openbot-outgoing-${action}-`));
    try {
      scenarios.push(await spool(working, action));
    } finally {
      await rm(working, { force: true, recursive: true });
    }
  }
} catch (cause) {
  error = cause instanceof Error ? cause.message : "The restart check failed.";
  process.exitCode = 1;
}
const report = { status: error ? "failed" : "passed", scenarios, error };
const directory = join(import.meta.dirname, "..", ".openbot-build");
await mkdir(directory, { recursive: true });
await writeFile(join(directory, "stream-restart-e2e.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report)}\n`);
