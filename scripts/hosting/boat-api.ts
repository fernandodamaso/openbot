import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

const BOAT_API_URL = "https://boat.dev/api/v1";

export class BoatRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, label: string) {
    super(`${label} failed: ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

export type BoatRequester = (
  method: string,
  path: string,
  label: string,
  options?: { body?: unknown; headers?: Record<string, string> },
) => Promise<DynamicRecord>;

export function boatRequester(apiKey: string, timeoutMs: number): BoatRequester {
  return async (method, path, label, options = {}) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
      ...options.headers,
    };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(`${BOAT_API_URL}${path}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let payload: unknown = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    if (!response.ok) {
      const code = isDynamicRecord(payload) && isString(payload.code) ? payload.code : "http_error";
      throw new BoatRequestError(response.status, code, label);
    }
    return isDynamicRecord(payload) ? payload : {};
  };
}
