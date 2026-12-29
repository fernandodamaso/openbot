import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { INLINE_FILE_BODY_MAX_BYTES } from "@openbot/contracts/team-protocol/inline-file-bodies-v1";

export const LOCAL_FILE_HANDOFF_HEADER = "x-openbot-local-file-handoff";
export const LOCAL_FILE_HANDOFF_ID_HEADER = "x-openbot-local-file-handoff-id";
export const LOCAL_FILE_HANDOFF_MIN_BYTES = INLINE_FILE_BODY_MAX_BYTES + 1;

const HANDOFF_TTL_MS = 30_000;
const HANDOFF_MAX_ENTRIES = 256;
const processToken = randomBytes(32).toString("base64url");
const processTokenBuffer = Buffer.from(processToken, "utf8");

export interface LocalFileHandoff {
  readonly path: string;
  readonly start: number;
  readonly size: number;
  readonly mtimeMs: number;
  readonly fullFile: boolean;
  readonly sha256?: string | undefined;
}

const pendingHandoffs = new Map<string, { value: LocalFileHandoff; expiresAt: number }>();

function pruneExpired(now: number): void {
  for (const [key, entry] of pendingHandoffs) {
    if (entry.expiresAt <= now) pendingHandoffs.delete(key);
  }
}

function isLoopbackAddress(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export function localFileHandoffToken(): string {
  return processToken;
}

export function isValidLocalFileHandoffRequest(
  request: Pick<IncomingMessage, "headers"> & { socket?: { remoteAddress?: string | undefined } | null },
): boolean {
  if (!isLoopbackAddress(request.socket?.remoteAddress)) return false;
  const header = request.headers[LOCAL_FILE_HANDOFF_HEADER];
  if (typeof header !== "string") return false;
  const provided = Buffer.from(header, "utf8");
  if (provided.byteLength !== processTokenBuffer.byteLength) return false;
  return timingSafeEqual(provided, processTokenBuffer);
}

export function registerLocalFileHandoff(value: LocalFileHandoff): string {
  const now = Date.now();
  pruneExpired(now);
  while (pendingHandoffs.size >= HANDOFF_MAX_ENTRIES) {
    const oldest = pendingHandoffs.keys().next().value;
    if (oldest === undefined) break;
    pendingHandoffs.delete(oldest);
  }
  const id = randomUUID();
  pendingHandoffs.set(id, { value, expiresAt: now + HANDOFF_TTL_MS });
  return id;
}

export function takeLocalFileHandoff(id: string): LocalFileHandoff | null {
  const entry = pendingHandoffs.get(id);
  if (!entry) return null;
  pendingHandoffs.delete(id);
  return entry.expiresAt >= Date.now() ? entry.value : null;
}
