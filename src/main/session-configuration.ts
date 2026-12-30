import { readFile, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { playableMediaKind } from "@openbot/contracts/attachment-files";
import { isAvatarStateSlot } from "@openbot/contracts/avatar-images";
import { CHAT_VISUAL_PAGE_LIMIT, isChatVisualMimeType } from "@openbot/contracts/chat-visual";
import { LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { asksForAttachmentPoster } from "@openbot/contracts/team-protocol/attachment-preview-v1";
import type { AppTranslate } from "@openbot/i18n";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Cause, Effect, Exit, Result } from "effect";
import { app, type Session, session } from "electron";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import { isMissingFileError } from "../backend/file-errors";
import type { MailboxStore } from "../backend/mailbox-store";
import { applicationContentType } from "./application-content-type";
import type { AttachmentPreviews } from "./attachment-previews";
import {
  attachmentCorsHeaders,
  attachmentDocumentHeaders,
  type ChatVisualUnavailableText,
  chatVisualResponse,
  chatVisualUnavailableResponse,
  isStandaloneChatVisual,
  staticChatVisualOptions,
} from "./chat-visual-protocol";
import { inlineContentDisposition } from "./content-disposition";
import { buildContentSecurityPolicy, readSelfHostedSignalOrigin } from "./content-security-policy";
import { filePreviewPages } from "./file-preview-pages";
import { byteRange, bytesResponse, fileResponse, pieceResponse } from "./file-response";
import type { GameEngine } from "./game-engine";
import { GAME_ENGINE_SCHEME, gameEngineResponse } from "./game-engine-protocol";
import { canAnswerRemoteRanges, type RemoteAttachment } from "./remote-attachment-cache";
import { REMOTE_ATTACHMENT_BUFFER_PIECES, REMOTE_ATTACHMENT_PIECE_BYTES } from "./remote-attachment-pieces";
import { hostRequestStatus, RemoteRequestError } from "./remote-server-errors";
import type { RemoteServerManager } from "./remote-server-manager";
import { parseRemoteAvatarUrl, remoteAttachmentPreviewSize } from "./remote-server-urls";
import type { RendererEntryHold } from "./renderer-entry-hold";
import { canCheckRendererPermission, canRequestRendererPermission } from "./renderer-permissions";
import type { TeamStore } from "./team-store";
import { isTrustedRendererUrl } from "./trusted-renderer";

let contentSecurityPolicyConfigured = false;
let rendererPermissionsConfigured = false;
let applicationProtocolConfigured = false;

const TEAM_WEBRTC_PARTITION = "openbot-team-webrtc";
let teamWebRtcBridgeSession: Session | null = null;

export function isDefaultSessionConfigured(): boolean {
  return contentSecurityPolicyConfigured || rendererPermissionsConfigured || applicationProtocolConfigured;
}

export function ensureDefaultSessionConfigured(entryHold: RendererEntryHold | null = null): void {
  configureContentSecurityPolicy();
  configureRendererPermissions();
  configureApplicationProtocol(entryHold);
}

export function teamWebRtcSession(): Session {
  if (teamWebRtcBridgeSession) return teamWebRtcBridgeSession;
  const target = session.fromPartition(TEAM_WEBRTC_PARTITION);
  applyContentSecurityPolicy(target);
  applyRendererPermissions(target);
  applyApplicationProtocol(target, null);
  teamWebRtcBridgeSession = target;
  return target;
}

export function configureContentSecurityPolicy(): void {
  if (contentSecurityPolicyConfigured) return;
  contentSecurityPolicyConfigured = true;
  applyContentSecurityPolicy(session.defaultSession);
}

function applyContentSecurityPolicy(target: Session): void {
  const policy = buildContentSecurityPolicy(
    app.isPackaged,
    process.env.REMOTE_SIGNAL_URL,
    readSelfHostedSignalOrigin(process.env.OPENBOT_AUTH_API_URL, process.env.OPENBOT_REMOTE_SIGNAL_URL),
  );

  target.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType !== "mainFrame" || !isTrustedRendererUrl(details.url)) {
      callback(details.responseHeaders === undefined ? {} : { responseHeaders: details.responseHeaders });
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [policy],
      },
    });
  });
}

export function configureRendererPermissions(): void {
  if (rendererPermissionsConfigured) return;
  rendererPermissionsConfigured = true;
  applyRendererPermissions(session.defaultSession);
}

function applyRendererPermissions(target: Session): void {
  target.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) =>
    canCheckRendererPermission(permission, requestingOrigin, details),
  );
  target.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    const mediaTypes = ("mediaTypes" in details ? details.mediaTypes : undefined) ?? [];
    callback(
      canRequestRendererPermission(permission, {
        requestingUrl: details.requestingUrl,
        isMainFrame: details.isMainFrame,
        mediaTypes,
      }),
    );
  });
}

const SERVICE_PROTOCOLS = [
  "openbot-attachment",
  "openbot-remote-attachment",
  "openbot-visual",
  "openbot-remote-visual",
  "openbot-avatar",
  "openbot-remote-avatar",
  "openbot-server-logo",
  "openbot-remote-server-logo",
  GAME_ENGINE_SCHEME,
] as const;

type ServiceProtocol = (typeof SERVICE_PROTOCOLS)[number];
type ProtocolHandler = (request: Request) => Response | Promise<Response>;

const reservedServiceProtocols = new Map<ServiceProtocol, (handler: ProtocolHandler) => void>();

export function reserveServiceProtocols(): void {
  for (const scheme of SERVICE_PROTOCOLS) {
    const { promise: registered, resolve: register } = Promise.withResolvers<ProtocolHandler>();
    reservedServiceProtocols.set(scheme, register);
    session.defaultSession.protocol.handle(scheme, async (request) => (await registered)(request));
  }
}

function handleServiceProtocol(scheme: ServiceProtocol, handler: ProtocolHandler): void {
  const register = reservedServiceProtocols.get(scheme);
  if (register) register(handler);
  else session.defaultSession.protocol.handle(scheme, handler);
}

export interface AttachmentProtocolDependencies {
  mailbox: MailboxStore;
  agents: AgentService;
  remoteServers: RemoteServerManager;
  attachmentPreviews: AttachmentPreviews;
  translate: AppTranslate;
}

type UnavailablePageReason = "missing" | "tooLarge" | "server" | "unreadable";

function unavailablePageText(translate: AppTranslate, reason: UnavailablePageReason): ChatVisualUnavailableText {
  const title = translate("chat.visual.pageUnavailable");
  switch (reason) {
    case "missing":
      return { title, reason: translate("chat.visual.pageMissing"), step: translate("chat.visual.pageMakeAgain") };
    case "tooLarge":
      return {
        title,
        reason: translate("chat.visual.pageTooLarge", { megabytes: CHAT_VISUAL_PAGE_LIMIT / (1_024 * 1_024) }),
        step: translate("chat.visual.pageMakeSmaller"),
      };
    case "server":
      return {
        title,
        reason: translate("chat.visual.pageServerFailed"),
        step: translate("chat.visual.pageCheckServer"),
      };
    case "unreadable":
      return { title, reason: translate("chat.visual.pageUnreadable"), step: translate("chat.visual.pageMakeAgain") };
  }
}

function asksForPreview(url: URL): boolean {
  return url.searchParams.get("preview") === "1";
}

function asksForCheck(url: URL): boolean {
  return url.searchParams.get("check") === "1";
}

function presenceStatus(hostStatus: number): 204 | 404 | 502 {
  if (hostStatus === 404) return 404;
  return hostStatus < 300 || hostStatus === 415 ? 204 : 502;
}

function asksToOpen(url: URL): boolean {
  return url.searchParams.get("open") === "1";
}

async function runAbortableCauseEffect<A>(
  operation: Effect.Effect<A, { readonly cause: unknown }>,
  signal: AbortSignal,
): Promise<A | "aborted"> {
  if (signal.aborted) return "aborted";
  const exit = await Effect.runPromiseExit(operation, { signal });
  if (Exit.isSuccess(exit)) return exit.value;
  if (signal.aborted || Cause.hasInterruptsOnly(exit.cause)) return "aborted";
  const failure = Cause.findError(exit.cause);
  throw Result.isSuccess(failure) ? failure.success.cause : Cause.squash(exit.cause);
}

export function configureAttachmentProtocol({
  mailbox,
  agents,
  remoteServers,
  attachmentPreviews,
  translate,
}: AttachmentProtocolDependencies): void {
  const logger = createOpenBotLogger("attachment-protocol");
  const unavailableVisual = (url: URL, reason: UnavailablePageReason) =>
    chatVisualUnavailableResponse(url, unavailablePageText(translate, reason));
  handleServiceProtocol("openbot-attachment", async (request) => {
    try {
      const url = new URL(request.url);
      const id = url.pathname.split("/").filter(Boolean).at(-1);
      if (id && asksForCheck(url)) {
        const found = await runCauseEffect(mailbox.resolveAttachment(id)).then(
          (resolved) => (resolved ? 204 : 404),
          () => 502,
        );
        return new Response(null, { status: found, headers: attachmentCorsHeaders(request.headers.get("Origin")) });
      }
      const attachment = id ? await runCauseEffect(mailbox.resolveAttachment(id)) : null;
      if (!id || !attachment) return new Response("Not found", { status: 404 });
      const copy =
        asksForPreview(url) && attachment.mimeType.startsWith("image/")
          ? await runCauseEffect(attachmentPreviews.file(id, { path: attachment.path, mimeType: attachment.mimeType }))
          : null;
      const shown = copy ?? attachment;
      return await runCauseEffect(
        fileResponse(
          shown.path,
          {
            "Content-Type": shown.mimeType,
            "Cache-Control": "private, max-age=31536000, immutable",
            ...attachmentCorsHeaders(request.headers.get("Origin")),
            ...attachmentDocumentHeaders(shown.mimeType),
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": inlineContentDisposition(attachment.name),
          },
          request.headers.get("Range"),
        ),
      );
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  handleServiceProtocol("openbot-remote-attachment", async (request) => {
    const abortedResponse = () =>
      new Response(null, { status: 499, headers: attachmentCorsHeaders(request.headers.get("Origin")) });
    try {
      if (request.signal.aborted) return abortedResponse();
      const url = new URL(request.url);
      const serverId = decodeURIComponent(url.hostname);
      const attachmentId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
      if (!serverId || !attachmentId) return new Response("Not found", { status: 404 });
      if (asksForCheck(url)) {
        try {
          const hostStatus = await runAbortableCauseEffect(
            remoteServers.attachmentPresence(attachmentId, serverId),
            request.signal,
          );
          if (hostStatus === "aborted") return abortedResponse();
          return new Response(null, {
            status: presenceStatus(hostStatus),
            headers: attachmentCorsHeaders(request.headers.get("Origin")),
          });
        } catch (error) {
          return new Response(null, {
            status: presenceStatus(hostRequestStatus(error) ?? 502),
            headers: attachmentCorsHeaders(request.headers.get("Origin")),
          });
        }
      }
      const shownHeaders = (attachment: RemoteAttachment) => ({
        "Content-Type": attachment.mimeType,
        "Cache-Control": "no-store",
        ...attachmentCorsHeaders(request.headers.get("Origin")),
        ...attachmentDocumentHeaders(attachment.mimeType),
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": inlineContentDisposition(attachment.name),
      });
      if (asksForAttachmentPoster(url.searchParams)) {
        const poster = await runAbortableCauseEffect(
          remoteServers.downloadAttachmentPoster(attachmentId, serverId),
          request.signal,
        );
        if (poster === "aborted") return abortedResponse();
        return poster ? bytesResponse(poster.bytes, shownHeaders(poster)) : new Response("Not found", { status: 404 });
      }
      const size = remoteAttachmentPreviewSize(url);
      const range =
        size &&
        !asksForPreview(url) &&
        remoteServers.supportsAttachmentRanges(serverId) &&
        !remoteServers.hasCachedAttachment(serverId, attachmentId)
          ? byteRange(request.headers.get("Range"), size)
          : null;
      if (range === "unsatisfiable")
        return new Response(null, {
          status: 416,
          headers: { ...attachmentCorsHeaders(request.headers.get("Origin")), "Content-Range": `bytes */${size}` },
        });
      if (size && range) {
        const piece = (index: number) =>
          runCauseEffect(remoteServers.downloadAttachmentPiece(attachmentId, serverId, size, index));
        const first = await runAbortableCauseEffect(
          remoteServers.downloadAttachmentPiece(
            attachmentId,
            serverId,
            size,
            Math.floor(range.start / REMOTE_ATTACHMENT_PIECE_BYTES),
          ),
          request.signal,
        );
        if (first === "aborted") return abortedResponse();
        if (playableMediaKind(first.mimeType) !== null) {
          const prepared = await runAbortableCauseEffect(
            remoteServers.prepareAttachmentPlayback(attachmentId, serverId, size),
            request.signal,
          );
          if (prepared === "aborted") return abortedResponse();
          return pieceResponse(
            {
              size,
              pieceBytes: REMOTE_ATTACHMENT_PIECE_BYTES,
              bufferPieces: REMOTE_ATTACHMENT_BUFFER_PIECES,
              readAhead: () => remoteServers.attachmentPieceReadAhead(serverId),
              safeBufferBytes: (remainingBytes) =>
                remoteServers.attachmentSafeBufferBytes(serverId, attachmentId, size, remainingBytes),
              piece: (index) => piece(index).then((loaded) => loaded.bytes),
            },
            shownHeaders(first),
            range,
          );
        }
      }
      const attachment = await runAbortableCauseEffect(
        asksForPreview(url)
          ? remoteServers.downloadAttachmentPreview(attachmentId, serverId)
          : remoteServers.downloadAttachment(
              attachmentId,
              serverId,
              true,
              remoteAttachmentPreviewSize(url),
              !asksToOpen(url),
            ),
        request.signal,
      );
      if (attachment === "aborted") return abortedResponse();
      return bytesResponse(
        attachment.bytes,
        shownHeaders(attachment),
        canAnswerRemoteRanges(attachment) ? request.headers.get("Range") : undefined,
      );
    } catch (error) {
      if (request.signal.aborted) return abortedResponse();
      if (hostRequestStatus(error) === 415) return new Response("Not found", { status: 404 });
      logger.warn("A remote attachment could not be shown.", { cause: toLogValue(error) });
      const hostSaysMissing = hostRequestStatus(error) === 404;
      return new Response(hostSaysMissing ? "Not found" : "Download failed", {
        status: hostSaysMissing ? 404 : 502,
        headers: attachmentCorsHeaders(request.headers.get("Origin")),
      });
    }
  });
  handleServiceProtocol("openbot-visual", async (request) => {
    const url = URL.parse(request.url);
    if (!url) return new Response("Not found", { status: 404 });
    if (url.hostname === "preview") {
      try {
        return await filePreviewPages.response(request);
      } catch {
        return new Response("Not found", { status: 404 });
      }
    }
    try {
      const id = url.hostname === "file" ? url.pathname.split("/").filter(Boolean).at(-1) : undefined;
      const attachment = id ? await runCauseEffect(mailbox.resolveAttachment(id)) : null;
      if (!attachment) return unavailableVisual(url, "missing");
      if (!isChatVisualMimeType(attachment.mimeType)) return unavailableVisual(url, "unreadable");
      if ((await stat(attachment.path)).size > CHAT_VISUAL_PAGE_LIMIT) return unavailableVisual(url, "tooLarge");
      return chatVisualResponse(
        await readFile(attachment.path),
        { standalone: isStandaloneChatVisual(url) },
        staticChatVisualOptions(url),
      );
    } catch (error) {
      return unavailableVisual(url, isMissingFileError(error) ? "missing" : "unreadable");
    }
  });
  handleServiceProtocol("openbot-remote-visual", async (request) => {
    const url = URL.parse(request.url);
    if (!url) return new Response("Not found", { status: 404 });
    try {
      const serverId = decodeURIComponent(url.hostname);
      const attachmentId = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
      if (!serverId || !attachmentId) return unavailableVisual(url, "unreadable");
      const attachment = await runCauseEffect(remoteServers.downloadAttachment(attachmentId, serverId));
      if (!isChatVisualMimeType(attachment.mimeType)) return unavailableVisual(url, "unreadable");
      if (attachment.bytes.byteLength > CHAT_VISUAL_PAGE_LIMIT) return unavailableVisual(url, "tooLarge");
      return chatVisualResponse(
        attachment.bytes,
        { standalone: isStandaloneChatVisual(url) },
        staticChatVisualOptions(url),
      );
    } catch (error) {
      logger.warn("A remote visual reply could not be shown.", { cause: toLogValue(error) });
      return unavailableVisual(url, error instanceof RemoteRequestError && error.status === 404 ? "missing" : "server");
    }
  });
  handleServiceProtocol("openbot-avatar", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== "agent" && url.hostname !== "channel") return new Response("Not found", { status: 404 });
      const hasSlot = url.searchParams.has("slot");
      if (url.hostname === "channel" && hasSlot) return new Response("Not found", { status: 404 });
      const slot = url.searchParams.get("slot");
      if (url.hostname === "agent" && hasSlot && !isAvatarStateSlot(slot)) {
        return new Response("Not found", { status: 404 });
      }
      const id = decodeURIComponent(url.pathname.split("/").filter(Boolean)[0] ?? "");
      const avatar = !id
        ? null
        : url.hostname === "agent"
          ? agents.resolveAvatar(id, hasSlot && isAvatarStateSlot(slot) ? slot : undefined)
          : agents.resolveChannelImage(id);
      if (!avatar || avatar.version !== url.searchParams.get("v")) {
        return new Response("Not found", { status: 404 });
      }
      return await runCauseEffect(fileResponse(avatar.path, immutableImageHeaders(avatar.mimeType)));
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  handleServiceProtocol("openbot-remote-avatar", async (request) => {
    try {
      const target = parseRemoteAvatarUrl(request.url);
      if (!target) return new Response("Not found", { status: 404 });
      const avatar = await runCauseEffect(
        target.kind === "agent"
          ? remoteServers.downloadAgentAvatar(target.id, target.serverId, target.version)
          : remoteServers.downloadChannelImage(target.id, target.serverId, target.version),
      );
      return new Response(Buffer.from(avatar.bytes), {
        headers: immutableImageHeaders(avatar.mimeType),
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

function immutableImageHeaders(mimeType: string): Record<string, string> {
  return {
    "Content-Type": mimeType,
    "Cache-Control": "private, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  };
}

export function configureGameEngineProtocol(engine: GameEngine | undefined): void {
  handleServiceProtocol(GAME_ENGINE_SCHEME, (request) =>
    engine ? gameEngineResponse(engine, "web", request.url) : new Response("Not found", { status: 404 }),
  );
}

export interface ServerLogoProtocolDependencies {
  teamStore: TeamStore;
  remoteServers: RemoteServerManager;
}

export function configureServerLogoProtocols({ teamStore, remoteServers }: ServerLogoProtocolDependencies): void {
  handleServiceProtocol("openbot-server-logo", async (request) => {
    try {
      const url = new URL(request.url);
      const logo = teamStore.resolveLogo();
      if (url.hostname !== LOCAL_SERVER_ID || !logo || logo.version !== url.searchParams.get("v")) {
        return new Response("Not found", { status: 404 });
      }
      return await runCauseEffect(fileResponse(logo.path, immutableImageHeaders(logo.mimeType)));
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  handleServiceProtocol("openbot-remote-server-logo", async (request) => {
    try {
      const url = new URL(request.url);
      const serverId = decodeURIComponent(url.hostname);
      const version = url.searchParams.get("v");
      if (!serverId || !version) return new Response("Not found", { status: 404 });
      const logo = await runCauseEffect(remoteServers.downloadServerLogo(serverId, version));
      return new Response(Buffer.from(logo.bytes), {
        headers: immutableImageHeaders(logo.mimeType),
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

export const RENDERER_ROOT = resolve(__dirname, "../renderer");

function configureApplicationProtocol(entryHold: RendererEntryHold | null = null): void {
  if (applicationProtocolConfigured) return;
  applicationProtocolConfigured = true;
  applyApplicationProtocol(session.defaultSession, entryHold);
}

function applyApplicationProtocol(target: Session, entryHold: RendererEntryHold | null): void {
  if (target.protocol.isProtocolHandled("openbot-app")) return;
  target.protocol.handle("openbot-app", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== "app") return new Response("Not found", { status: 404 });
      const pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
      const filePath = resolve(RENDERER_ROOT, `.${pathname}`);
      const candidate = relative(RENDERER_ROOT, filePath);
      if (candidate.startsWith("..") || isAbsolute(candidate)) {
        return new Response("Not found", { status: 404 });
      }
      const body = await readFile(filePath);
      if (filePath === entryHold?.entryPath) await entryHold.released;
      return new Response(body, {
        headers: {
          "Content-Type": applicationContentType(filePath),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}
