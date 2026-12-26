import { net, session } from "electron";
import { isDefaultSessionConfigured } from "./session-configuration";

export function electronFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const fetcher =
    !isDefaultSessionConfigured() && typeof session?.fromPartition === "function"
      ? session.fromPartition("openbot-http")
      : net;
  return fetcher.fetch(input instanceof URL ? input.href : input, init);
}

export async function sessionFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  try {
    return await electronFetch(input, {
      ...init,
      credentials: "omit",
      cache: "no-store",
    });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = /^net::(ERR_[A-Z0-9_]+)$/u.exec(error.message)?.[1];
    if (code === undefined) throw error;
    throw new TypeError("fetch failed", { cause: Object.assign(error, { code }) });
  }
}
