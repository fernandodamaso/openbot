import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { isString } from "@openbot/contracts/runtime-values";
import { Effect, Schema, Stream } from "effect";
import { pooledWorker } from "./pooled-worker";

class FileHashFailure extends Schema.TaggedError<FileHashFailure>()("FileHashFailure", {
  cause: Schema.Defect(),
}) {}

const WORKER_MIN_BYTES = 4 * 1024 * 1024;

const HASH_WORKER_SOURCE = `
const { createHash } = require("node:crypto");
const { createReadStream } = require("node:fs");
const { parentPort } = require("node:worker_threads");
parentPort.on("message", async (path) => {
  try {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path, { highWaterMark: 256 * 1024 })) hash.update(chunk);
    parentPort.postMessage(hash.digest("hex"));
  } catch {
    parentPort.postMessage(null);
  }
});
`;

const hashInline = Effect.fn("FileHash.inline")(function* (path: string) {
  const hash = createHash("sha256");
  yield* Effect.acquireUseRelease(
    Effect.sync(() => createReadStream(path)),
    (stream) =>
      Stream.fromAsyncIterable(stream, (cause) => new FileHashFailure({ cause })).pipe(
        Stream.runForEach((chunk) =>
          Effect.sync(() => {
            hash.update(chunk);
          }),
        ),
      ),
    (stream) =>
      Effect.sync(() => {
        stream.destroy();
      }),
  );
  return hash.digest("hex");
});

const hashWorker = pooledWorker(HASH_WORKER_SOURCE, 2);
const hashInWorker = (path: string) => hashWorker(path, (digest) => (isString(digest) ? digest : null));

export const sha256File = Effect.fn("FileHash.sha256")(function* (path: string, knownSize?: number) {
  const size =
    knownSize ??
    (yield* Effect.tryPromise(() => stat(path)).pipe(
      Effect.map((info) => info.size),
      Effect.catch(() => Effect.succeed(0)),
    ));
  if (size < WORKER_MIN_BYTES) return yield* hashInline(path);
  return yield* hashInWorker(path).pipe(Effect.catch(() => hashInline(path)));
});
