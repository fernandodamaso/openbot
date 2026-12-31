import type { Stats } from "node:fs";
import { open, stat } from "node:fs/promises";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import { basename } from "node:path";
import { pipeline } from "node:stream/promises";
import { playableMediaKind } from "@openbot/contracts/attachment-files";
import { ATTACHMENT_LIMITS, INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { canAdministerServer } from "@openbot/contracts/ipc";
import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES, WORKSPACE_FILE_EXACT_PATH_QUERY } from "@openbot/contracts/team-api-routes";
import { asksForAttachmentPoster } from "@openbot/contracts/team-protocol/attachment-preview-v1";
import { readAttachmentRange } from "@openbot/contracts/team-protocol/attachment-ranges-v1";
import {
  FILE_INFO_ROUTE,
  FILE_VERSION_QUERY,
  type HostFileTarget,
} from "@openbot/contracts/team-protocol/file-ranges-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect, Semaphore } from "effect";
import { fileNameOutsideAsarArchives } from "../../backend/attachment-files";
import { runCauseEffect } from "../../backend/effect-boundary";
import { remoteCall } from "../remote-service-effects";
import type { TeamApiAgents, TeamApiAttachmentPreviews, TeamApiMailbox } from "./dependencies";
import { HttpError } from "./http-error";
import {
  isValidLocalFileHandoffRequest,
  LOCAL_FILE_HANDOFF_ID_HEADER,
  LOCAL_FILE_HANDOFF_MIN_BYTES,
  registerLocalFileHandoff,
} from "./local-file-handoff";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { pathIdentifier, readBinary, readJson, stringField } from "./request-helpers";
import { rethrowWorkspacePathError } from "./route-workspace-directory";

const ATTACHMENT_UPLOAD_SLOTS = 2;

const attachmentUploads = Semaphore.makeUnsafe(ATTACHMENT_UPLOAD_SLOTS);

export interface FileRouteDependencies {
  agents: Pick<
    TeamApiAgents,
    | "prepareImportedAttachments"
    | "discardDraftAttachment"
    | "resolveSharedFile"
    | "resolveWorkspaceFile"
    | "resolveLocalWorkspaceFile"
  >;
  mailbox: TeamApiMailbox;
  attachmentPreviews?: TeamApiAttachmentPreviews | undefined;
  hiddenAgentIds: ReadonlySet<string>;
}

export async function routeFiles(
  context: TeamApiRequestContext,
  { agents, mailbox, attachmentPreviews, hiddenAgentIds }: FileRouteDependencies,
): Promise<RouteOutcome> {
  const { method, url, request, response, json, empty } = context;

  if (method === "POST" && url.pathname === TEAM_API_ROUTES.attachments) {
    const name = url.searchParams.get("name")?.trim();
    const mimeType = url.searchParams.get("mime") ?? "application/octet-stream";
    if (!name || basename(name) !== name || name.length > INPUT_LIMITS.attachmentName) {
      throw new HttpError(400, sourceText("error.team.attachmentNameRequired"));
    }
    if (mimeType.length > INPUT_LIMITS.mimeType) {
      throw new HttpError(400, "The attachment MIME type is too long.");
    }
    const [attachment] = await runCauseEffect(
      attachmentUploads.withPermits(1)(
        Effect.gen(function* () {
          const bytes = yield* remoteCall(() => readBinary(request, ATTACHMENT_LIMITS.fileBytes));
          return yield* agents.prepareImportedAttachments([], [{ name, mimeType, bytes }], { preserveOnRestart: true });
        }),
      ),
    );
    if (!attachment) throw new Error("The attachment was not prepared.");
    return json(201, attachment);
  }
  const attachmentMatch = url.pathname.match(/^\/v1\/attachments\/([^/]+)$/);
  if (attachmentMatch) {
    const attachmentId = pathIdentifier(attachmentMatch[1], "attachmentId");
    if (method === "DELETE") {
      await runCauseEffect(agents.discardDraftAttachment(attachmentId));
      return empty(204);
    }
    if (method === "GET") {
      const range = readAttachmentRange(url.searchParams);
      if (range === "invalid") throw new HttpError(400, "The attachment range is invalid.");
      const attachment = await runCauseEffect(mailbox.resolveAttachment(attachmentId));
      if (!attachment) throw new HttpError(404, sourceText("error.team.attachmentNotFound"));
      return sendFile(
        response,
        attachment.path,
        null,
        (size) => ({
          "Content-Type": attachment.mimeType || "application/octet-stream",
          "Content-Length": String(size),
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileNameOutsideAsarArchives(attachment.name)).replaceAll("'", "%27")}`,
        }),
        range,
        null,
        request,
        range === null ? attachment.sha256 : undefined,
      );
    }
  }
  const previewMatch = url.pathname.match(/^\/v1\/attachments\/([^/]+)\/preview$/);
  if (previewMatch && method === "GET" && attachmentPreviews) {
    const attachmentId = pathIdentifier(previewMatch[1], "attachmentId");
    const attachment = await runCauseEffect(mailbox.resolveAttachment(attachmentId));
    if (!attachment) throw new HttpError(404, sourceText("error.team.attachmentNotFound"));
    const source = { path: attachment.path, mimeType: attachment.mimeType };
    const poster = asksForAttachmentPoster(url.searchParams);
    if (poster && playableMediaKind(attachment.mimeType) !== "video")
      throw new HttpError(415, "The attachment is not a video.");
    if (!poster && !attachment.mimeType.startsWith("image/"))
      throw new HttpError(415, "The attachment is not an image.");
    const preview = await runCauseEffect(
      poster
        ? (attachmentPreviews.poster?.(attachmentId, source) ?? Effect.succeed(null))
        : attachmentPreviews.file(attachmentId, source),
    );
    if (!preview) throw new HttpError(415, "The attachment has no preview.");
    return sendFile(
      response,
      preview.path,
      null,
      (size) => ({
        "Content-Type": preview.mimeType,
        "Content-Length": String(size),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(preview.path))}`,
        "X-Content-Type-Options": "nosniff",
      }),
      null,
      null,
      request,
    );
  }
  if (method === "POST" && url.pathname === FILE_INFO_ROUTE) {
    const file = hostFileFromBody(await readJson(request));
    if (file.kind === "workspace" && hiddenAgentIds.has(file.agentId))
      throw new HttpError(404, sourceText("error.team.agentNotFound"));
    const { path, name, size } = await resolveHostFile(context, agents, file);
    if (size > ATTACHMENT_LIMITS.fileBytes) throw new HttpError(413, tooLargeText(file));
    const metadata = await stat(path);
    return json(200, { name, size: metadata.size, version: fileVersion(metadata) });
  }
  if (method === "GET" && url.pathname === TEAM_API_ROUTES.sharedFiles) {
    const sharedPath = url.searchParams.get("path");
    if (!sharedPath || sharedPath.length > INPUT_LIMITS.path) {
      throw new HttpError(400, "A valid shared file path is required.");
    }
    return sendHostFile(context, agents, { kind: "shared", path: sharedPath });
  }
  if (method === "GET" && url.pathname === TEAM_API_ROUTES.workspaceFiles) {
    const agentId = url.searchParams.get("botId");
    const workspacePath = url.searchParams.get("path");
    if (!agentId || agentId.length > INPUT_LIMITS.identifier) {
      throw new HttpError(400, "A valid agent id is required.");
    }
    if (!workspacePath || workspacePath.length > INPUT_LIMITS.path) {
      throw new HttpError(400, "A valid workspace file path is required.");
    }
    const exactPath = url.searchParams.get(WORKSPACE_FILE_EXACT_PATH_QUERY) === "1";
    return sendHostFile(context, agents, { kind: "workspace", agentId, path: workspacePath, exactPath });
  }

  return "unmatched";
}

function hostFileFromBody(body: DynamicRecord): HostFileTarget {
  const path = stringField(body, "path", false, INPUT_LIMITS.path);
  if (body.kind === "shared") return { kind: "shared", path };
  if (body.kind !== "workspace") throw new HttpError(400, "A valid file kind is required.");
  return { kind: "workspace", agentId: stringField(body, "agentId"), path, exactPath: body.exactPath === true };
}

function tooLargeText(file: HostFileTarget): string {
  return sourceText(file.kind === "shared" ? "error.team.sharedFileTooLarge" : "error.team.workspaceFileTooLarge");
}

function fileVersion(metadata: Pick<Stats, "size" | "mtimeMs">): string {
  return `${metadata.size}-${metadata.mtimeMs}`;
}

function resolveHostFile(
  { member }: TeamApiRequestContext,
  agents: FileRouteDependencies["agents"],
  file: HostFileTarget,
): Promise<{ path: string; name: string; size: number }> {
  const administers = canAdministerServer(member.role);
  if (file.kind === "shared")
    return runCauseEffect(agents.resolveSharedFile(file.path, { followLinks: administers })).catch(
      rethrowWorkspacePathError,
    );
  return runCauseEffect(
    administers
      ? agents.resolveLocalWorkspaceFile(file.agentId, file.path, { exactPath: file.exactPath })
      : agents.resolveWorkspaceFile(file.agentId, file.path),
  ).catch(rethrowWorkspacePathError);
}

async function sendHostFile(
  context: TeamApiRequestContext,
  agents: FileRouteDependencies["agents"],
  target: HostFileTarget,
): Promise<"handled"> {
  const { searchParams } = context.url;
  const range = readAttachmentRange(searchParams);
  const version = searchParams.get(FILE_VERSION_QUERY);
  if (range === "invalid" || (range && !version)) throw new HttpError(400, "The file range is invalid.");
  const file = await resolveHostFile(context, agents, target);
  const tooLarge = tooLargeText(target);
  if (file.size > ATTACHMENT_LIMITS.fileBytes) throw new HttpError(413, tooLarge);
  return sendFile(
    context.response,
    file.path,
    tooLarge,
    (size) => ({
      "Content-Type": "application/octet-stream",
      "Content-Length": String(size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
    }),
    range,
    range ? version : null,
  );
}

export async function sendFile(
  response: ServerResponse,
  path: string,
  tooLarge: string | null,
  headers: (size: number) => OutgoingHttpHeaders,
  range: { start: number; length: number } | null = null,
  version: string | null = null,
  request?: IncomingMessage,
  knownSha256?: string,
): Promise<"handled"> {
  const file = await open(path, "r");
  const start = range?.start ?? 0;
  let size: number;
  let mtimeMs: number;
  let head: OutgoingHttpHeaders;
  try {
    const metadata = await file.stat();
    if (!metadata.isFile()) throw new Error("The requested path is not a file.");
    if (tooLarge !== null && metadata.size > ATTACHMENT_LIMITS.fileBytes) throw new HttpError(413, tooLarge);
    if (version !== null && fileVersion(metadata) !== version)
      throw new HttpError(409, "The file changed after its information was read.");
    size = range ? Math.max(0, Math.min(range.length, metadata.size - start)) : metadata.size;
    mtimeMs = metadata.mtimeMs;
    head = headers(size);
  } catch (error) {
    await file.close();
    throw error;
  }
  if (size >= LOCAL_FILE_HANDOFF_MIN_BYTES && request && isValidLocalFileHandoffRequest(request)) {
    await file.close();
    const handoffId = registerLocalFileHandoff({
      path,
      start,
      size,
      mtimeMs,
      fullFile: range === null,
      sha256: range === null ? knownSha256 : undefined,
    });
    response.writeHead(200, {
      ...head,
      "Content-Length": "0",
      [LOCAL_FILE_HANDOFF_ID_HEADER]: handoffId,
    });
    response.end();
    return "handled";
  }
  response.writeHead(200, head);
  if (size === 0) {
    await file.close();
    response.end();
    return "handled";
  }
  const stream = file.createReadStream({ start, end: start + size - 1 });
  try {
    await pipeline(stream, response, { end: false });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ERR_STREAM_PREMATURE_CLOSE") return "handled";
    throw error;
  }
  if (stream.bytesRead !== size) response.destroy();
  else response.end();
  return "handled";
}
