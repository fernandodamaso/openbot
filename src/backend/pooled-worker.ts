import { Worker } from "node:worker_threads";
import { Effect, Exit, Schema, Semaphore } from "effect";

class PooledWorkerUnavailable extends Schema.TaggedError<PooledWorkerUnavailable>()("PooledWorkerUnavailable", {
  cause: Schema.Defect(),
}) {}

const WORKER_IDLE_MS = 5_000;

export function pooledWorker(source: string, limit: number) {
  const permits = Semaphore.makeUnsafe(limit);
  const idleWorkers = new Map<Worker, NodeJS.Timeout>();

  function takeWorker(): Worker {
    const idle = idleWorkers.keys().next().value;
    if (idle) {
      clearTimeout(idleWorkers.get(idle));
      idleWorkers.delete(idle);
      idle.ref();
      return idle;
    }
    const worker = new Worker(source, { eval: true });
    worker.once("exit", () => {
      clearTimeout(idleWorkers.get(worker));
      idleWorkers.delete(worker);
    });
    return worker;
  }

  function releaseWorker(worker: Worker): void {
    worker.unref();
    const timer = setTimeout(() => {
      idleWorkers.delete(worker);
      void worker.terminate();
    }, WORKER_IDLE_MS);
    timer.unref();
    idleWorkers.set(worker, timer);
  }

  return <Request, Reply>(request: Request, readReply: (reply: unknown) => Reply | null) =>
    permits.withPermit(
      Effect.acquireUseRelease(
        Effect.try({ try: takeWorker, catch: (cause) => new PooledWorkerUnavailable({ cause }) }),
        (worker) =>
          Effect.callback<Reply, PooledWorkerUnavailable>((resume) => {
            const fail = (cause: unknown) => resume(Effect.fail(new PooledWorkerUnavailable({ cause })));
            worker.once("error", fail);
            worker.once("exit", fail);
            worker.once("message", (message: unknown) => {
              worker.off("error", fail);
              worker.off("exit", fail);
              const reply = readReply(message);
              if (reply === null) fail(message);
              else resume(Effect.succeed(reply));
            });
            try {
              worker.postMessage(request);
            } catch (cause) {
              fail(cause);
            }
          }),
        (worker, exit) =>
          Exit.isSuccess(exit)
            ? Effect.sync(() => releaseWorker(worker))
            : Effect.promise(async () => {
                await worker.terminate();
              }),
      ),
    );
}
