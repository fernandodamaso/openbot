import { INPUT_LIMITS } from "../input-limits";
import { isBoundedString } from "../ipc-bounded-values";
import { isDynamicRecord, isNumber } from "../runtime-values";
import { TEAM_API_ROUTES, WORKSPACE_FILE_EXACT_PATH_QUERY } from "../team-api-routes";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  count,
  fields,
  identifier,
  type OptionalRouteCodec,
  oneOf,
  string,
  variant,
} from "./admin-wire";
import type { AttachmentByteRange } from "./attachment-ranges-v1";

export const FILE_RANGES_CAPABILITY = "file-ranges-v1";
export const FILE_INFO_ROUTE = "/v1/file-info";
export const FILE_VERSION_QUERY = "version";

const FILE_VERSION_LENGTH = 64;

export type HostFileTarget =
  | { kind: "workspace"; agentId: string; path: string; exactPath: boolean }
  | { kind: "shared"; path: string };

export interface HostFileInfo {
  name: string;
  size: number;
  version: string;
}

const path = string(INPUT_LIMITS.path);
const target: AdminDecoder = variant({
  workspace: fields({ kind: oneOf("workspace"), agentId: identifier, path, exactPath: boolean }),
  shared: fields({ kind: oneOf("shared"), path }),
});

export const FILE_RANGES_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [
    FILE_INFO_ROUTE,
    adminRoute(target, fields({ name: string(1_024), size: count, version: string(FILE_VERSION_LENGTH) })),
  ],
]);

export function hostFilePath(file: HostFileTarget): string {
  if (file.kind === "shared") return `${TEAM_API_ROUTES.sharedFiles}?${new URLSearchParams({ path: file.path })}`;
  const query = new URLSearchParams({ botId: file.agentId, path: file.path });
  if (file.exactPath) query.set(WORKSPACE_FILE_EXACT_PATH_QUERY, "1");
  return `${TEAM_API_ROUTES.workspaceFiles}?${query}`;
}

export function hostFileRangePath(file: HostFileTarget, version: string, range: AttachmentByteRange): string {
  const query = new URLSearchParams({
    offset: String(range.start),
    length: String(range.length),
    [FILE_VERSION_QUERY]: version,
  });
  return `${hostFilePath(file)}&${query}`;
}

export function decodeHostFileInfo(value: unknown): HostFileInfo {
  if (
    !isDynamicRecord(value) ||
    !isBoundedString(value.name, 1_024) ||
    !isNumber(value.size) ||
    !Number.isSafeInteger(value.size) ||
    value.size < 0 ||
    !isBoundedString(value.version, FILE_VERSION_LENGTH)
  )
    throw new Error("Invalid host file information.");
  return { name: value.name, size: value.size, version: value.version };
}
