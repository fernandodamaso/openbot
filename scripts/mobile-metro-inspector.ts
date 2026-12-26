import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import WebSocket from "ws";

interface InspectorOptions {
  timeoutMs: number;
  awaitPromise?: boolean;
}

export class Inspector {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: DynamicRecord) => void; reject: (error: Error) => void }
  >();

  private constructor(
    private readonly socket: WebSocket,
    private readonly options: InspectorOptions,
  ) {
    socket.on("message", (data) => this.receive(String(data)));
    socket.on("close", () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error("The inspector socket closed."));
      this.pending.clear();
    });
  }

  static async connect(url: string, metro: string, options: InspectorOptions): Promise<Inspector> {
    const socket = new WebSocket(url, { headers: { origin: new URL(metro).origin }, perMessageDeflate: false });
    await new Promise<void>((done, fail) => {
      socket.once("open", () => done());
      socket.once("error", fail);
    });
    return new Inspector(socket, options);
  }

  private receive(text: string) {
    const reply = JSON.parse(text);
    if (!isDynamicRecord(reply) || !isNumber(reply.id)) return;
    const waiter = this.pending.get(reply.id);
    if (!waiter) return;
    this.pending.delete(reply.id);
    if (isDynamicRecord(reply.error)) {
      waiter.reject(new Error(isString(reply.error.message) ? reply.error.message : "Inspector error."));
      return;
    }
    waiter.resolve(isDynamicRecord(reply.result) ? reply.result : {});
  }

  async send(method: string, params: DynamicRecord = {}): Promise<DynamicRecord> {
    const { timeoutMs } = this.options;
    const id = this.nextId++;
    const reply = new Promise<DynamicRecord>((done, fail) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`No answer for ${params.expression ?? method} after ${timeoutMs} ms.`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          done(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          fail(error);
        },
      });
    });
    this.socket.send(JSON.stringify({ id, method, params }));
    return reply;
  }

  async evaluate(expression: string): Promise<unknown> {
    const { awaitPromise = false } = this.options;
    const result = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
    const exception = isDynamicRecord(result.exceptionDetails) ? result.exceptionDetails : null;
    if (exception) {
      const thrown = isDynamicRecord(exception.exception) ? exception.exception : null;
      throw new Error(isString(thrown?.description) ? thrown.description : "The expression threw.");
    }
    return isDynamicRecord(result.result) ? result.result.value : undefined;
  }

  async json(expression: string): Promise<DynamicRecord> {
    const slot = `__openbotPerfResult${this.nextId}`;
    await this.evaluate(
      `(globalThis.${slot} = null, Promise.resolve(${expression}).then((value) => { globalThis.${slot} = { value }; }, (error) => { globalThis.${slot} = { error: String(error) }; }), 0)`,
    );
    const deadline = Date.now() + this.options.timeoutMs;
    while (Date.now() < deadline) {
      const raw = await this.evaluate(`JSON.stringify(globalThis.${slot})`);
      const settled = isString(raw) ? JSON.parse(raw) : null;
      if (isDynamicRecord(settled)) {
        await this.evaluate(`delete globalThis.${slot}`);
        if (isString(settled.error)) throw new Error(settled.error);
        const parsed = isString(settled.value) ? JSON.parse(settled.value) : null;
        if (!isDynamicRecord(parsed)) throw new Error(`${expression} returned no JSON record.`);
        return parsed;
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`${expression} did not settle.`);
  }

  close() {
    this.socket.close();
  }
}
