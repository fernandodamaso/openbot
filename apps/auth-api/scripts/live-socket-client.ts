import WebSocket from "ws";

const MESSAGE_LIMIT_MS = 10_000;
const CLOSE_TIMEOUT_MS = 30_000;

export interface LiveClose {
  readonly code: number;
  readonly reason: string;
  readonly at: number;
}

export interface LiveClient<Message> {
  readonly socket: WebSocket;
  readonly closed: Promise<LiveClose>;
  closedAt(): number | null;
  next(): Promise<Message>;
}

export function jsonOrText<Message>(text: string): Message | string {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function liveClient<Message>(
  url: string,
  headers: Record<string, string>,
  read: (text: string) => Message,
  closeTimeout = CLOSE_TIMEOUT_MS,
): Promise<LiveClient<Message>> {
  return new Promise((resolveOpen, rejectOpen) => {
    const options = { headers, closeTimeout };
    const socket = new WebSocket(url, options);
    const queue: Message[] = [];
    const waiters: ((message: Message) => void)[] = [];
    let closedAt: number | null = null;
    socket.on("message", (data) => {
      const message = read(data.toString());
      const waiter = waiters.shift();
      if (waiter) waiter(message);
      else queue.push(message);
    });
    const closed = new Promise<LiveClose>((resolveClose) => {
      socket.on("close", (code, reason) => {
        closedAt = Date.now();
        resolveClose({ code, reason: reason.toString(), at: closedAt });
      });
    });
    socket.on("unexpected-response", (_request, response) => rejectOpen(new Error(`status ${response.statusCode}`)));
    socket.on("error", rejectOpen);
    socket.on("open", () =>
      resolveOpen({
        socket,
        closed,
        closedAt: () => closedAt,
        next: () => {
          const queued = queue.shift();
          if (queued !== undefined) return Promise.resolve(queued);
          return new Promise((resolveMessage, rejectMessage) => {
            const timer = setTimeout(() => rejectMessage(new Error("No message.")), MESSAGE_LIMIT_MS);
            waiters.push((message) => {
              clearTimeout(timer);
              resolveMessage(message);
            });
          });
        },
      }),
    );
  });
}

export function upgradeReply(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; retryAfter?: string }> {
  return new Promise((resolveStatus) => {
    const socket = new WebSocket(url, { headers });
    socket.on("unexpected-response", (_request, response) => {
      const retryAfter = response.headers["retry-after"];
      resolveStatus({ status: response.statusCode ?? 0, ...(retryAfter === undefined ? {} : { retryAfter }) });
      socket.terminate();
    });
    socket.on("open", () => {
      resolveStatus({ status: 101 });
      socket.close();
    });
    socket.on("error", () => resolveStatus({ status: 0 }));
  });
}

export async function upgradeStatus(url: string, headers: Record<string, string>): Promise<number> {
  return (await upgradeReply(url, headers)).status;
}
