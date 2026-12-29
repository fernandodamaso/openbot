import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

type RequestId = string | number;

export interface IdleLimit {
  ids: readonly RequestId[];
  batch: boolean;
  idleMs: number;
  unanswered: (open: ReadonlySet<RequestId>) => DynamicRecord[];
}

export class NoAnswerInTime extends Error {}

const TIMEOUT_CODES = ["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"];

export function isNoAnswerInTime(error: unknown): boolean {
  for (let current = error, depth = 0; current instanceof Error && depth < 4; current = current.cause, depth += 1) {
    if (current instanceof NoAnswerInTime) return true;
    if ("code" in current && isString(current.code) && TIMEOUT_CODES.includes(current.code)) return true;
  }
  return false;
}

export function unansweredResponse(limit: IdleLimit): Response {
  return new Response(unansweredBody(limit), { status: 200, headers: { "content-type": "application/json" } });
}

export function withIdleLimit(answer: Response, limit: IdleLimit): Response {
  if (!answer.body || limit.ids.length === 0) return answer;
  const reader = answer.body.getReader();
  const isEventStream = answer.headers.get("content-type")?.toLowerCase().includes("text/event-stream") === true;
  const events = isEventStream ? new EventProgress(limit.ids) : null;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let waited = 0;
  let progressAt = 0;
  let started = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        const waitsSince = Date.now();
        const read = events?.settled
          ? await reader.read()
          : await readWithin(reader, Math.max(0, limit.idleMs - (waited - progressAt)));
        if (read === null) {
          reader.cancel().catch(() => undefined);
          if (!events && started) {
            controller.error(new NoAnswerInTime("The MCP server stopped in the middle of its answer."));
            return;
          }
          controller.enqueue(encoder.encode(events ? unansweredEvents(limit, events.open) : unansweredBody(limit)));
          controller.close();
          return;
        }
        if (read.done) {
          controller.close();
          return;
        }
        started = true;
        waited += Date.now() - waitsSince;
        if (!events) progressAt = waited;
        else if (!events.settled) progressAt = events.read(decoder.decode(read.value, { stream: true }), waited);
        controller.enqueue(read.value);
      },
      cancel: (reason) => reader.cancel(reason),
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: answer.status, headers: answer.headers });
}

async function readWithin(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([reader.read(), limit]);
  } catch (error) {
    if (isNoAnswerInTime(error)) return null;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function unansweredBody({ batch, ids, unanswered }: IdleLimit): string {
  const answers = unanswered(new Set(ids));
  return JSON.stringify(batch ? answers : answers[0]);
}

function unansweredEvents({ unanswered }: IdleLimit, open: ReadonlySet<RequestId>): string {
  const events = unanswered(open).map((answer) => `event: message\ndata: ${JSON.stringify(answer)}\n\n`);
  return `\n\n${events.join("")}`;
}

class EventProgress {
  readonly #open: Set<RequestId>;
  #line: string[] = [];
  #comment: boolean | null = null;
  #data: string[] = [];
  #waitsForClient = false;
  #progressAt = 0;
  #progressBeforeEvent = 0;

  constructor(ids: readonly RequestId[]) {
    this.#open = new Set(ids);
  }

  get settled(): boolean {
    return this.#open.size === 0 || this.#waitsForClient;
  }

  get open(): ReadonlySet<RequestId> {
    return this.#open;
  }

  read(text: string, now: number): number {
    let start = 0;
    while (start <= text.length) {
      const end = text.indexOf("\n", start);
      const piece = text.slice(start, end === -1 ? text.length : end);
      if (piece.length > 0 && piece !== "\r") {
        this.#comment ??= piece.startsWith(":");
        if (!this.#comment) {
          this.#line.push(piece);
          this.#progressAt = now;
        }
      }
      if (end === -1) break;
      const ended = this.#endLine();
      if (ended === "ping") this.#progressAt = this.#progressBeforeEvent;
      if (ended !== null) this.#progressBeforeEvent = this.#progressAt;
      start = end + 1;
    }
    return this.#progressAt;
  }

  #endLine(): "event" | "ping" | null {
    const line = this.#line.join("").replace(/\r$/u, "");
    const comment = this.#comment;
    this.#line = [];
    this.#comment = null;
    if (comment) return null;
    if (line === "") return this.#endEvent() ? "ping" : "event";
    if (line.startsWith("data:")) this.#data.push(line.slice("data:".length).replace(/^ /u, ""));
    return null;
  }

  #endEvent(): boolean {
    if (this.#data.length === 0) return false;
    const text = this.#data.join("\n");
    this.#data = [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return false;
    }
    if (isDynamicRecord(parsed) && parsed.method === "ping") return true;
    for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!isDynamicRecord(item) || !("id" in item)) continue;
      const { id } = item;
      if (isString(item.method)) this.#waitsForClient = true;
      else if ((isString(id) || typeof id === "number") && ("result" in item || "error" in item)) this.#open.delete(id);
    }
    return false;
  }
}
