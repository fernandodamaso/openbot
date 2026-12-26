type Missing = null | undefined | false;

export async function waitFor<T>(
  label: string,
  read: () => T | Missing | Promise<T | Missing>,
  timeoutMs = 20_000,
  intervalMs = 25,
): Promise<T> {
  const start = performance.now();
  do {
    const value = await read();
    if (value) return value;
    await new Promise<void>((done) => setTimeout(done, intervalMs));
  } while (performance.now() - start <= timeoutMs);
  throw new Error(`Timed out waiting for ${label}.`);
}

interface QueueReader {
  listQueue(agentId: string): { deliveries: readonly { status: string }[] };
}

const OPEN_DELIVERIES = new Set(["queued", "starting", "running"]);

export const isIdle = (agents: QueueReader, agentId: string): boolean =>
  agents.listQueue(agentId).deliveries.every((delivery) => !OPEN_DELIVERIES.has(delivery.status));

export const waitForIdle = (agents: QueueReader, agentId: string, timeoutMs?: number): Promise<true> =>
  waitFor("the chat turn to end", () => isIdle(agents, agentId), timeoutMs);
