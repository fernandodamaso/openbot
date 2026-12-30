import { BROWSER_SECRET_RESPONSE_PATH } from "@openbot/contracts/ipc";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { BROWSER_SECRET_VAULT_ROUTES } from "@openbot/contracts/team-protocol/browser-secret-vault-v1";
import { GEMINI_LIVE_VOICE_ROUTES } from "@openbot/contracts/team-protocol/gemini-live-voice-v1";
import {
  INSTANCE_TRANSFER_REMOTE_BYTES,
  INSTANCE_TRANSFER_ROUTES,
} from "@openbot/contracts/team-protocol/instance-transfer-v1";
import { LIVE_VOICE_ROUTES } from "@openbot/contracts/team-protocol/live-voice-v1";
import { PENDING_APPROVAL_ROUTES } from "@openbot/contracts/team-protocol/pending-approval-v1";
import { PHONE_FEEDBACK_ROUTES } from "@openbot/contracts/team-protocol/phone-feedback-v1";
import { isQueueEditRoute, QueueEditRejectedError } from "@openbot/contracts/team-protocol/queue-edit-v1";
import type { TeamProtocolV2Json } from "@openbot/contracts/team-protocol/v2";
import type { MobileTextKey } from "@openbot/i18n/mobile";
import { sourceText } from "@openbot/i18n/source";
import { type RemoteTeamBootstrap, type RemoteTeamDirectoryClient, runTeamEffect } from "@openbot/team-client";
import type {
  RemoteDownloadProgress,
  RemoteFileUpload,
  RemoteLargeDownload,
  RemoteTeamCommand,
  RemoteTeamCommandResult,
  RemoteTeamDiagnostic,
  RemoteUploadProgress,
} from "@openbot/team-client/remote-peer";
import { remoteWorkspaceReadTimeout } from "@openbot/team-client/remote-recovery";
import { referenceFrom } from "@openbot/user-errors";
import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import { supportLog, supportLogUrl } from "@/features/support/model/support-log";
import { LargeFileRefusal } from "@/features/workspace/model/large-file-refusal";
import { InactiveRequestError, RefusedActionError } from "@/features/workspace/model/pending-approvals";
import { referencedError } from "@/features/workspace/model/referenced-error";
import { uploadCancelled } from "@/features/workspace/model/upload-cancels";
import { readFileBase64Part } from "@/shared/lib/read-file-base64";
import { currentText } from "@/shared/lib/text";

export type RemoteTeamCommandInput =
  | { type: "connect"; hostId: string; hostPublicKey: string }
  | {
      type: "request";
      method: string;
      path: string;
      body: TeamProtocolV2Json;
      upload?: RemoteFileUpload;
      largeDownload?: RemoteLargeDownload;
      downloadSize?: number;
    };

export function teamCommand(id: string, next: RemoteTeamCommandInput): RemoteTeamCommand {
  if (next.type === "connect") return { id, type: "connect", hostId: next.hostId, hostPublicKey: next.hostPublicKey };
  return {
    id,
    type: "request",
    method: next.method,
    path: next.path,
    body: next.body,
    upload: next.upload,
    timeoutMs: remoteWorkspaceReadTimeout(next.method, next.path),
    ...(next.path === INSTANCE_TRANSFER_ROUTES.export
      ? { largeDownload: { maxBytes: INSTANCE_TRANSFER_REMOTE_BYTES, mimeType: "application/zip" } }
      : next.largeDownload
        ? { largeDownload: next.largeDownload }
        : {}),
    ...(next.downloadSize === undefined ? {} : { downloadSize: next.downloadSize }),
  };
}

const partialFile = (uri: string) => new File(`${uri}.part`);

const ownBuffer = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);

const hexBytes = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function removePartialFile(uri: string) {
  try {
    const part = partialFile(uri);
    if (part.exists) part.delete();
  } catch {}
}

async function keepDownloadedFile(uri: string, size: number) {
  const file = new File(uri);
  if (file.exists && file.size === size) return removePartialFile(uri);
  try {
    const part = partialFile(uri);
    if (part.size !== size) throw new Error(sourceText("error.remote.downloadIncompleteRetry"));
    await part.move(file, { overwrite: true });
  } catch (error) {
    removePartialFile(uri);
    throw error;
  }
}

function savedTo(result: RemoteTeamCommandResult, uri: string) {
  const file = isDynamicRecord(result.body) ? result.body.file : undefined;
  return result.ok && isDynamicRecord(file) && file.ref === uri;
}

export function createTeamFileTransfers(cancelUpload: () => void) {
  const uploadListeners = new Map<string, (fraction: number) => void>();
  const downloadListeners = new Map<string, (received: number, total: number) => void>();
  const uploadFiles = new Map<string, number>();
  const downloadFiles = new Set<string>();
  const uploadFile = (ref: string) => {
    if (!uploadFiles.has(ref)) throw new Error("The file is not part of an upload.");
    if (uploadCancelled(ref)) {
      cancelUpload();
      throw new Error("The upload was cancelled.");
    }
    return new File(ref);
  };
  const savedPart = (ref: string) => {
    if (!downloadFiles.has(ref)) throw new Error("The file is not part of a download.");
    return partialFile(ref);
  };
  return {
    nativeActions: {
      writeDownloadBytes: async ({ ref, bytes, append }: { ref: string; bytes: Uint8Array; append: boolean }) =>
        savedPart(ref).write(bytes, { append }),
      digestDownloadFile: async (ref: string) => savedPart(ref).digest("SHA-256"),
      digestDownloadBytes: async (bytes: Uint8Array) =>
        hexBytes(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, ownBuffer(bytes)))),
    },
    run(
      command: RemoteTeamCommand,
      send: (command: RemoteTeamCommand) => Promise<RemoteTeamCommandResult>,
      onUploadProgress?: (fraction: number) => void,
      onDownloadProgress?: (received: number, total: number) => void,
    ): Promise<RemoteTeamCommandResult> {
      const id = command.id;
      const fileRef = command.type === "request" ? command.upload?.file?.ref : undefined;
      const saved = command.type === "request" ? command.largeDownload : undefined;
      const savedFile = saved?.file;
      if (!onUploadProgress && !onDownloadProgress && !fileRef && !savedFile) return send(command);
      if (onUploadProgress) uploadListeners.set(id, onUploadProgress);
      if (onDownloadProgress) downloadListeners.set(id, onDownloadProgress);
      if (fileRef) uploadFiles.set(fileRef, (uploadFiles.get(fileRef) ?? 0) + 1);
      if (savedFile) downloadFiles.add(savedFile);
      const sent =
        saved && savedFile
          ? send(command).then(
              async (result) => {
                downloadFiles.delete(savedFile);
                if (savedTo(result, savedFile)) await keepDownloadedFile(savedFile, saved.maxBytes);
                else removePartialFile(savedFile);
                return result;
              },
              (error: unknown) => {
                downloadFiles.delete(savedFile);
                removePartialFile(savedFile);
                throw error;
              },
            )
          : send(command);
      return sent.finally(() => {
        uploadListeners.delete(id);
        downloadListeners.delete(id);
        if (savedFile) downloadFiles.delete(savedFile);
        if (!fileRef) return;
        const count = (uploadFiles.get(fileRef) ?? 1) - 1;
        if (count > 0) uploadFiles.set(fileRef, count);
        else uploadFiles.delete(fileRef);
      });
    },
    actions: {
      digestUploadFile: async (ref: string) => uploadFile(ref).digest("SHA-256"),
      readUploadFile: async ({ ref, offset, length }: { ref: string; offset: number; length: number }) =>
        readFileBase64Part(uploadFile(ref), offset, length),
      writeDownloadFile: async ({ ref, base64, append }: { ref: string; base64: string; append: boolean }) => {
        if (!downloadFiles.has(ref)) throw new Error("The file is not part of a download.");
        await partialFile(ref).write(base64, { encoding: "base64", append });
      },
      onUploadProgress: async ({ commandId, sent, total }: RemoteUploadProgress) =>
        uploadListeners.get(commandId)?.(total > 0 ? sent / total : 1),
      onDownloadProgress: async ({ commandId, received, total }: RemoteDownloadProgress) =>
        downloadListeners.get(commandId)?.(received, total),
    },
  };
}

export function diagnosticLevel(step: RemoteTeamDiagnostic["step"]): "warn" | "info" {
  return step === "failed" ||
    step === "stalled" ||
    step === "signal-error" ||
    step === "ice-candidate-error" ||
    step === "ice-gathering-stalled"
    ? "warn"
    : "info";
}

export function createBootstrapTickets(
  directory: () => RemoteTeamDirectoryClient,
  endSession?: (sessionId: string) => Promise<void>,
) {
  let early:
    | {
        kind: "bootstrap";
        hostId: string;
        directory: RemoteTeamDirectoryClient;
        clientPublicKey: Promise<string | null>;
        bootstrap: Promise<RemoteTeamBootstrap | null>;
      }
    | {
        kind: "session";
        hostId: string;
        directory: RemoteTeamDirectoryClient;
        sessionId: Promise<string | null>;
      }
    | null = null;
  let asked = false;
  const endEarlySession = (targetDirectory: RemoteTeamDirectoryClient, sessionId: string) => {
    const close = endSession ? endSession(sessionId) : runTeamEffect(targetDirectory.endSession(sessionId));
    return close.catch(() => undefined);
  };
  const endEarly = (started: NonNullable<typeof early>, keepSessionId?: string | null) => {
    if (started.kind === "bootstrap") {
      void started.bootstrap.then((value) => {
        if (value !== null && value.sessionId !== keepSessionId)
          void endEarlySession(started.directory, value.sessionId);
      });
      return;
    }
    void started.sessionId.then((sessionId) => {
      if (sessionId !== null && sessionId !== keepSessionId) void endEarlySession(started.directory, sessionId);
    });
  };
  return {
    startEarly(hostId: string, clientPublicKey?: string | (() => Promise<string>)) {
      if (asked) return;
      asked = true;
      const client = directory();
      if (clientPublicKey !== undefined) {
        const key = (typeof clientPublicKey === "string" ? Promise.resolve(clientPublicKey) : clientPublicKey()).catch(
          () => null,
        );
        early = {
          kind: "bootstrap",
          hostId,
          directory: client,
          clientPublicKey: key,
          bootstrap: key.then((publicKey) =>
            publicKey === null
              ? null
              : runTeamEffect(client.createBootstrap(hostId, publicKey, null)).catch(() => null),
          ),
        };
        return;
      }
      early = {
        kind: "session",
        hostId,
        directory: client,
        sessionId: runTeamEffect(client.startSession(hostId)).catch(() => null),
      };
    },
    cancel(endsSession: boolean) {
      const started = early;
      early = null;
      if (endsSession && started) endEarly(started);
    },
    async ticket(hostId: string, clientPublicKey: string, existingSessionId: string | null) {
      const client = directory();
      const started = early;
      early = null;
      if (started === null) return runTeamEffect(client.createBootstrap(hostId, clientPublicKey, existingSessionId));
      const sameTarget = started.hostId === hostId && started.directory === client;
      if (!sameTarget) {
        endEarly(started);
        return runTeamEffect(client.createBootstrap(hostId, clientPublicKey, existingSessionId));
      }
      if (existingSessionId !== null) {
        const result = await runTeamEffect(client.createBootstrap(hostId, clientPublicKey, existingSessionId));
        endEarly(started, result.sessionId);
        return result;
      }
      if (started.kind === "bootstrap") {
        const startedKey = await started.clientPublicKey;
        const earlyBootstrap = await started.bootstrap;
        if (earlyBootstrap === null) return runTeamEffect(client.createBootstrap(hostId, clientPublicKey, null));
        if (startedKey === clientPublicKey) return earlyBootstrap;
        return runTeamEffect(client.createBootstrap(hostId, clientPublicKey, earlyBootstrap.sessionId)).catch(
          async (error: unknown) => {
            await endEarlySession(started.directory, earlyBootstrap.sessionId);
            throw error;
          },
        );
      }
      const earlySessionId = await started.sessionId;
      if (earlySessionId === null) return runTeamEffect(client.createBootstrap(hostId, clientPublicKey, null));
      return runTeamEffect(client.createBootstrap(hostId, clientPublicKey, earlySessionId)).catch(
        async (error: unknown) => {
          await endEarlySession(started.directory, earlySessionId);
          throw error;
        },
      );
    },
  };
}

function liveVoiceErrorText(path: string, status: number, body: unknown): string | null {
  const starts = path === LIVE_VOICE_ROUTES.start || path === GEMINI_LIVE_VOICE_ROUTES.start;
  if (starts && status >= 500) return sourceText("error.voice.live.hostFailed");
  if (!starts && path !== LIVE_VOICE_ROUTES.stop && path !== GEMINI_LIVE_VOICE_ROUTES.ask) return null;
  return isDynamicRecord(body) && isString(body.error) && body.error ? body.error : null;
}

function refusesMemberAction(path: string, status: number | undefined, message: unknown): boolean {
  return (
    status === 403 &&
    path === TEAM_API_ROUTES.respond.prompt &&
    message === sourceText("error.backend.uiBlockActionNotAllowed")
  );
}

function hostRefusal(result: RemoteTeamCommandResult): { status: number | undefined; message: unknown } {
  if (result.ok)
    return { status: result.status, message: isDynamicRecord(result.body) ? result.body.error : undefined };
  const status = result.reference?.match(/^host\/(\d{3})\//u)?.[1];
  return { status: status === undefined ? undefined : Number(status), message: result.error };
}

function inactiveRequestText(method: string, path: string, status: number | undefined): MobileTextKey | null {
  if (status !== 409 || method !== "POST") return null;
  switch (path) {
    case TEAM_API_ROUTES.respond.approval:
    case PENDING_APPROVAL_ROUTES.read:
    case PHONE_FEEDBACK_ROUTES.send:
      return "mobile.workspace.error.approvalInactive";
    case TEAM_API_ROUTES.respond.prompt:
      return "mobile.workspace.error.formUnavailable";
    case BROWSER_SECRET_RESPONSE_PATH:
    case BROWSER_SECRET_VAULT_ROUTES.respond:
      return "mobile.chat.browserSecret.ended";
    default:
      return null;
  }
}

function liveVoiceHostFailure(path: string, reference: string | undefined): string | null {
  return path === LIVE_VOICE_ROUTES.start && reference?.startsWith("host/500/")
    ? sourceText("error.voice.live.hostFailed")
    : null;
}

export function settleTeamRequest<T>(
  hostId: string | null,
  method: string,
  path: string,
  started: number,
  result: RemoteTeamCommandResult,
  decode: (value: unknown) => T,
): T {
  const request = `${hostId ?? "unknown server"} ${method} ${supportLogUrl(path)}`;
  const time = `(${Date.now() - started} ms)`;
  if (!result.ok)
    supportLog.add(
      "warn",
      "connection",
      `${request} -> failed: ${result.error ?? "no error"}${result.reference ? ` [${result.reference}]` : ""} ${time}`,
    );
  else
    supportLog.add(
      result.status !== undefined && result.status >= 400 ? "warn" : "info",
      "connection",
      `${request} -> ${result.status ?? "no status"} ${time}`,
    );
  if (!result.ok && result.refusedFile)
    throw new LargeFileRefusal(
      result.error ?? sourceText("error.remote.attachmentTooLarge"),
      result.refusedFile,
      result.reference,
    );
  const refusal = hostRefusal(result);
  const inactive = inactiveRequestText(method, path, refusal.status);
  if (inactive) throw new InactiveRequestError(currentText().t(inactive));
  if (refusesMemberAction(path, refusal.status, refusal.message))
    throw new RefusedActionError(currentText().t("error.backend.uiBlockActionNotAllowed"));
  if (!result.ok)
    throw referencedError(
      liveVoiceHostFailure(path, result.reference) ?? result.error ?? sourceText("error.remote.serverRequestFailed"),
      result.reference,
    );
  if (result.status === 409 && isQueueEditRoute(method, path))
    throw new QueueEditRejectedError(currentText().t("mobile.workspace.error.queueEditRejected"));
  if (result.status !== undefined && result.status >= 400)
    throw referencedError(
      liveVoiceErrorText(path, result.status, result.body) ?? sourceText("error.remote.serverRequestFailed"),
      referenceFrom("http", result.status),
    );
  return decode(result.body);
}
