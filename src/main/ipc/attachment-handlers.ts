import { createHash, randomUUID } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { chmod, copyFile, type FileHandle, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import {
  ARCHIVE_ATTACHMENT_EXTENSIONS,
  assertSupportedAttachmentName,
  attachmentFileExtension,
  attachmentMimeTypeForName,
  IMAGE_ATTACHMENT_EXTENSIONS,
  isOpenableAttachmentName,
  MEDIA_ATTACHMENT_EXTENSIONS,
  MP4_ATTACHMENT_EXTENSIONS,
  SVG_ATTACHMENT_EXTENSIONS,
  supportedAttachmentExtensions,
} from "@openbot/contracts/attachment-files";
import { ATTACHMENT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type DownloadAttachmentsInput,
  decodeFoundWorkspacePath,
  decodeSpreadsheetCellValue,
  decodeWorkspaceDirectory,
  type FileAction,
  type ImportAttachmentsInput,
  LOCAL_SERVER_ID,
  type OpenAttachmentInput,
  type OpenStoredFileInput,
  type SpreadsheetFileTarget,
} from "@openbot/contracts/ipc";
import { decodeURIComponentSafely, isOneOf } from "@openbot/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  TEAM_ANY_FILE_ATTACHMENTS_CAPABILITY,
  TEAM_EML_ATTACHMENTS_CAPABILITY,
  TEAM_MEDIA_ATTACHMENTS_CAPABILITY,
  TEAM_MP4_ATTACHMENTS_CAPABILITY,
  TEAM_SVG_ATTACHMENTS_CAPABILITY,
  TEAM_ZIP_ATTACHMENTS_CAPABILITY,
} from "@openbot/contracts/team-protocol/current";
import type { HostFileTarget } from "@openbot/contracts/team-protocol/file-ranges-v1";
import {
  MESSAGE_ATTACHMENTS_CAPABILITY,
  messageAttachmentLimit,
} from "@openbot/contracts/team-protocol/message-attachments-v1";
import {
  SPREADSHEET_CELLS_CAPABILITY,
  SPREADSHEET_CELLS_ROUTES,
} from "@openbot/contracts/team-protocol/spreadsheet-cells-v1";
import {
  WORKSPACE_DIRECTORY_CAPABILITY,
  WORKSPACE_DIRECTORY_ROUTES,
} from "@openbot/contracts/team-protocol/workspace-directory-v1";
import {
  WORKSPACE_PATH_FIND_CAPABILITY,
  WORKSPACE_PATH_FIND_ROUTE,
} from "@openbot/contracts/team-protocol/workspace-path-find-v1";
import type { AppTranslate } from "@openbot/i18n";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Schema } from "effect";
import { app, BrowserWindow, type OpenDialogOptions, shell } from "electron";
import { type Zippable, zip } from "fflate";
import type { AgentService } from "../../backend/agent-service";
import { uniqueDownloadPath } from "../../backend/download-path";
import { causeHelpers, runCauseEffect } from "../../backend/effect-boundary";
import type { MailboxStore } from "../../backend/mailbox-store";
import { withoutLocationSuffix } from "../../backend/workspace-paths";
import { downloadsFolderForSave, downloadsSaveDialogPath } from "../downloads-folder";
import { openWithXdg } from "../external-link-opener";
import { showOpenDialog, showSaveDialog } from "../file-dialog";
import { filePreviewFromBytes, localFilePreview } from "../file-preview";
import { filePreviewPages } from "../file-preview-pages";
import { AttachmentDownloadStopped } from "../remote-attachment-cache";
import { decodeVoid } from "../remote-host-decoding";
import {
  isHtmlPageName,
  type PageFileDownload,
  remotePageSibling,
  remotePreviewFiles,
  writeRemotePage,
} from "../remote-page-files";
import type { RemoteServerManager } from "../remote-server-manager";
import { remoteCall, remoteDecode } from "../remote-service-effects";
import {
  closeSpreadsheetPreview,
  editSpreadsheetCell,
  openSpreadsheetPreview,
  readSpreadsheetCell,
  readSpreadsheetMedia,
  readSpreadsheetPreviewCell,
  renderSpreadsheetViewport,
} from "../spreadsheet-cell-editor";
import {
  agentRequest,
  parseAttachmentData,
  parseAttachmentId,
  parseChooseAttachments,
  parseDownloadAttachments,
  parseEditSpreadsheetCell,
  parseFilePreviewPageUrl,
  parseImportAttachments,
  parseOpenAttachment,
  parseOpenSharedFile,
  parseOpenWorkspaceFile,
  parsePreviewPageHtml,
  parsePreviewSharedFile,
  parsePreviewWorkspaceFile,
  parseSpreadsheetCell,
  parseSpreadsheetMediaInput,
  parseSpreadsheetPreviewBytes,
  parseSpreadsheetPreviewCellInput,
  parseSpreadsheetPreviewHandle,
  parseSpreadsheetViewportInput,
} from "./agent-inputs";
import { eventPayloadHandler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";
import { routeToServer } from "./route-to-server";
import { scopedHandler } from "./scoped-handler";

const logger = createOpenBotLogger("attachments");

export interface AttachmentIpcDependencies {
  service: Pick<
    AgentService,
    | "prepareAttachments"
    | "prepareImportedAttachments"
    | "discardDraftAttachment"
    | "findWorkspacePath"
    | "resolveSharedFile"
    | "resolveLocalWorkspaceFile"
    | "listLocalWorkspaceDirectory"
  >;
  mailbox: Pick<MailboxStore, "resolveAttachment" | "attachmentPathToOpen">;
  remoteServers: Pick<
    RemoteServerManager,
    | "supportsCapability"
    | "request"
    | "downloadAttachment"
    | "stopAttachmentDownload"
    | "downloadSharedFile"
    | "downloadWorkspaceFile"
    | "downloadPageFile"
    | "previewMediaFile"
    | "uploadAttachment"
    | "finishAttachmentDraft"
  >;
  getMainWindow: () => BrowserWindow | null;
  translate: AppTranslate;
}

export function attachmentIpcHandlers({
  service,
  mailbox,
  remoteServers,
  getMainWindow,
  translate,
}: AttachmentIpcDependencies): Pick<IpcGroupHandlers, "agentAttachments" | "attachmentImports"> {
  async function spreadsheetFilePath(file: SpreadsheetFileTarget): Promise<string> {
    const resolved =
      file.kind === "shared"
        ? await runCauseEffect(service.resolveSharedFile(file.path))
        : await runCauseEffect(
            service
              .resolveLocalWorkspaceFile(file.agentId, file.path)
              .pipe(
                Effect.flatMap((shown) =>
                  service.resolveLocalWorkspaceFile(file.agentId, shown.path, { exactPath: true }),
                ),
              ),
          );
    return resolved.path;
  }

  function requireSpreadsheetCells(serverId: string): void {
    if (!remoteServers.supportsCapability(serverId, SPREADSHEET_CELLS_CAPABILITY))
      throw new Error(sourceText("error.team.spreadsheetCellsUnsupported"));
  }

  async function deliverLocalFile(
    path: string,
    name: string,
    action: FileAction | undefined,
    open: () => Promise<void>,
  ) {
    if (action === "reveal") {
      shell.showItemInFolder(path);
      return;
    }
    if (action === "download") {
      const filePath = await chooseSavePath(getMainWindow(), translate, basename(name) || basename(path));
      if (filePath) await copyFile(path, filePath);
      return;
    }
    await open();
  }

  async function deliverRemoteFile(
    directory: string,
    cacheKey: string,
    hostPath: string,
    download: () => Promise<{ name: string; bytes: Uint8Array }>,
    action: FileAction | undefined,
    downloadPageFile: PageFileDownload,
  ) {
    if (action === "download") {
      const suggestedName = safeFileName(withoutLocationSuffix(hostPath)) || "file";
      const filePath = await chooseSavePath(getMainWindow(), translate, suggestedName);
      if (filePath) await saveDownloadTo(filePath, async () => (await download()).bytes);
      return;
    }
    const downloaded = await download();
    const cached = isHtmlPageName(downloaded.name)
      ? await writeRemotePage(
          remoteFileFolder(directory, cacheKey),
          { name: safeFileName(downloaded.name) || "page.html", bytes: downloaded.bytes },
          downloadPageFile,
        )
      : await cacheRemoteFile(directory, cacheKey, downloaded);
    if (action === "reveal") shell.showItemInFolder(cached);
    else await openOrRevealPath(cached);
  }

  function pageFiles(page: HostFileTarget, serverId: string): PageFileDownload {
    return (siblingPath, maxBytes, signal) =>
      runCauseEffect(remoteServers.downloadPageFile(remotePageSibling(page, siblingPath), serverId, maxBytes, signal));
  }

  function importRoutes<Input>(decode: (raw: unknown) => Input, toImport: (input: Input) => ImportAttachmentsInput) {
    return scopedHandler(decode, {
      local: (value) => {
        const { paths, data } = toImport(value);
        return runCauseEffect(service.prepareImportedAttachments(paths, data));
      },
      remote: (value, serverId) => runCauseEffect(uploadRemoteImports(remoteServers, serverId, toImport(value))),
    });
  }

  function previewLocal(
    resolve: Effect.Effect<{ path: string; name: string; size: number }, { readonly cause: unknown }>,
    maxBytes?: number,
  ) {
    const generation = filePreviewPages.generation;
    return runCauseEffect(
      resolve.pipe(Effect.flatMap(({ path, name, size }) => localFilePreview(path, name, size, generation, maxBytes))),
    );
  }

  return {
    attachmentImports: {
      importAttachments: importRoutes(parseImportAttachments, (input) => input),
    },
    agentAttachments: {
      importAttachmentData: importRoutes(parseAttachmentData, (data) => ({ data, paths: [] })),
      releaseFilePreview: payloadHandler(parseFilePreviewPageUrl, filePreviewPages.release.bind(filePreviewPages)),
      addPreviewPage: payloadHandler(
        parsePreviewPageHtml,
        (html) =>
          filePreviewPages.add("text/html", new TextEncoder().encode(html), filePreviewPages.generation) ?? null,
      ),
      chooseAttachments: payloadHandler(agentRequest(parseChooseAttachments), async (parsed) => {
        const mainWindow = getMainWindow();
        const {
          serverId,
          payload: { filter },
        } = parsed;
        const supportsEml =
          serverId === LOCAL_SERVER_ID || remoteServers.supportsCapability(serverId, TEAM_EML_ATTACHMENTS_CAPABILITY);
        const supportsMedia =
          serverId === LOCAL_SERVER_ID || remoteServers.supportsCapability(serverId, TEAM_MEDIA_ATTACHMENTS_CAPABILITY);
        const supportsZip =
          serverId === LOCAL_SERVER_ID || remoteServers.supportsCapability(serverId, TEAM_ZIP_ATTACHMENTS_CAPABILITY);
        const supportsMp4 =
          serverId === LOCAL_SERVER_ID || remoteServers.supportsCapability(serverId, TEAM_MP4_ATTACHMENTS_CAPABILITY);
        const supportsSvg =
          serverId === LOCAL_SERVER_ID || remoteServers.supportsCapability(serverId, TEAM_SVG_ATTACHMENTS_CAPABILITY);
        const supportsAnyFile =
          serverId === LOCAL_SERVER_ID ||
          remoteServers.supportsCapability(serverId, TEAM_ANY_FILE_ATTACHMENTS_CAPABILITY);
        const options: OpenDialogOptions = { properties: ["openFile", "multiSelections"] };
        if (filter === "images") {
          options.filters = [{ name: translate("dialog.filter.images"), extensions: [...IMAGE_ATTACHMENT_EXTENSIONS] }];
        } else if (!supportsAnyFile) {
          options.filters = [
            {
              name: translate("dialog.filter.supportedFiles"),
              extensions: supportedAttachmentExtensions({
                eml: supportsEml,
                media: supportsMedia,
                zip: supportsZip,
                mp4: supportsMp4,
                svg: supportsSvg,
              }),
            },
          ];
        }
        const result = await showOpenDialog(mainWindow, options);
        if (result.canceled) return [];
        return routeToServer(serverId, {
          local: () => runCauseEffect(service.prepareAttachments(result.filePaths)),
          remote: (target) => runCauseEffect(uploadRemotePaths(remoteServers, target, result.filePaths)),
        });
      }),
      discardDraftAttachment: scopedHandler(parseAttachmentId, {
        local: (attachmentId) => runCauseEffect(service.discardDraftAttachment(attachmentId)),
        remote: async (attachmentId, serverId) => {
          await runCauseEffect(
            remoteServers.request(serverId, TEAM_API_ROUTES.attachment(attachmentId), decodeVoid, { method: "DELETE" }),
          );
          remoteServers.finishAttachmentDraft(serverId, attachmentId);
        },
      }),
      downloadAttachments: payloadHandler(agentRequest(parseDownloadAttachments), async (scoped) => {
        const parsed = scoped.payload;
        await runCauseEffect(
          saveAttachmentArchive(
            parsed,
            () => archiveIO(() => chooseSavePath(getMainWindow(), translate, "attachments.zip")),
            (item) =>
              scoped.serverId === LOCAL_SERVER_ID
                ? Effect.gen(function* () {
                    const attachment = yield* mailbox
                      .resolveAttachment(item.id)
                      .pipe(Effect.mapError(({ cause }) => new AttachmentArchiveFailed({ cause })));
                    if (!attachment) return yield* archiveFailure(sourceText("error.attachment.notFound"));
                    if ((yield* archiveIO(() => stat(attachment.path))).size > ATTACHMENT_LIMITS.fileBytes)
                      return yield* archiveFailure(sourceText("error.attachment.fileTooLarge"));
                    return yield* archiveIO(() => readFile(attachment.path));
                  })
                : remoteServers.downloadAttachment(item.id, scoped.serverId).pipe(
                    Effect.map((downloaded) => downloaded.bytes),
                    Effect.mapError(({ cause }) => new AttachmentArchiveFailed({ cause })),
                  ),
          ),
        );
      }),
      openAttachment: eventPayloadHandler(agentRequest(parseOpenAttachment), (event, scoped) =>
        openAttachmentForServer(
          {
            mailbox,
            remoteServers,
            getMainWindow: () => BrowserWindow.fromWebContents(event.sender) ?? getMainWindow(),
            translate,
          },
          scoped.serverId,
          scoped.payload,
        ),
      ),
      stopAttachmentDownload: scopedHandler(parseAttachmentId, {
        local: async () => undefined,
        remote: async (attachmentId, serverId) => remoteServers.stopAttachmentDownload(attachmentId, serverId),
      }),
      openSharedFile: scopedHandler(parseOpenSharedFile, {
        local: async (parsed) => {
          const sharedFile = await runCauseEffect(
            service.resolveSharedFile(parsed.path, { allowDirectory: parsed.action === "reveal", followLinks: true }),
          );
          await deliverLocalFile(sharedFile.path, sharedFile.name, parsed.action, () =>
            openOrRevealPath(sharedFile.path),
          );
        },
        remote: async (parsed, serverId) => {
          await deliverRemoteFile(
            "remote-shared-files",
            `${serverId}:${parsed.path}`,
            parsed.path,
            () => runCauseEffect(remoteServers.downloadSharedFile(parsed.path, serverId)),
            parsed.action,
            pageFiles({ kind: "shared", path: parsed.path }, serverId),
          );
        },
      }),
      openWorkspaceFile: scopedHandler(parseOpenWorkspaceFile, {
        local: async (parsed) => {
          const workspaceFile = await runCauseEffect(service.resolveLocalWorkspaceFile(parsed.agentId, parsed.path));
          await deliverLocalFile(workspaceFile.path, workspaceFile.name, parsed.action, async () => {
            if (workspaceFile.insideWorkspace) await openPath(workspaceFile.path);
            else await openOrRevealPath(workspaceFile.path);
          });
        },
        remote: async (parsed, serverId) => {
          const key = `${serverId}:${parsed.agentId}:${parsed.path}`;
          await deliverRemoteFile(
            "remote-workspace-files",
            key,
            decodeURIComponentSafely(parsed.path.trim()),
            () => runCauseEffect(remoteServers.downloadWorkspaceFile(parsed.agentId, parsed.path, serverId)),
            parsed.action,
            pageFiles({ kind: "workspace", agentId: parsed.agentId, path: parsed.path, exactPath: true }, serverId),
          );
        },
      }),
      listWorkspaceDirectory: scopedHandler(parseOpenWorkspaceFile, {
        local: (parsed) => runCauseEffect(service.listLocalWorkspaceDirectory(parsed.agentId, parsed.path)),
        remote: (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, WORKSPACE_DIRECTORY_CAPABILITY))
            throw new Error(sourceText("error.team.workspaceDirectoryUnsupported"));
          return runCauseEffect(
            remoteServers.request(serverId, WORKSPACE_DIRECTORY_ROUTES.list, decodeWorkspaceDirectory, {
              method: "POST",
              body: { agentId: parsed.agentId, path: parsed.path },
            }),
          );
        },
      }),
      findWorkspacePath: scopedHandler(parseOpenWorkspaceFile, {
        local: async (parsed) => ({
          path: await runCauseEffect(service.findWorkspacePath(parsed.agentId, parsed.path)),
        }),
        remote: async (parsed, serverId) => {
          if (!remoteServers.supportsCapability(serverId, WORKSPACE_PATH_FIND_CAPABILITY)) return { path: null };
          return runCauseEffect(
            remoteServers.request(serverId, WORKSPACE_PATH_FIND_ROUTE, decodeFoundWorkspacePath, {
              method: "POST",
              body: { agentId: parsed.agentId, path: parsed.path },
            }),
          );
        },
      }),
      previewSharedFile: scopedHandler(parsePreviewSharedFile, {
        local: ({ path, maxBytes }) => previewLocal(service.resolveSharedFile(path, { followLinks: true }), maxBytes),
        remote: async (parsed, serverId) => {
          const generation = filePreviewPages.generation;
          const file: HostFileTarget = { kind: "shared", path: parsed.path };
          const media = await runCauseEffect(remoteServers.previewMediaFile(file, serverId));
          if (media) return media;
          const downloaded = await runCauseEffect(
            remoteServers.downloadSharedFile(parsed.path, serverId, parsed.maxBytes),
          );
          const files = isHtmlPageName(downloaded.name)
            ? await remotePreviewFiles(
                remoteFileFolder("remote-shared-files", `${serverId}:${parsed.path}`),
                pageFiles(file, serverId),
              )
            : undefined;
          return filePreviewFromBytes(downloaded.name, downloaded.bytes, generation, files);
        },
      }),
      previewWorkspaceFile: scopedHandler(parsePreviewWorkspaceFile, {
        local: ({ agentId, path, exactPath, maxBytes }) =>
          previewLocal(service.resolveLocalWorkspaceFile(agentId, path, { exactPath: exactPath === true }), maxBytes),
        remote: async (parsed, serverId) => {
          const generation = filePreviewPages.generation;
          const exactPath = parsed.exactPath === true;
          const file: HostFileTarget = { kind: "workspace", agentId: parsed.agentId, path: parsed.path, exactPath };
          const media = await runCauseEffect(remoteServers.previewMediaFile(file, serverId));
          if (media) return media;
          const downloaded = await runCauseEffect(
            remoteServers.downloadWorkspaceFile(parsed.agentId, parsed.path, serverId, parsed.maxBytes, exactPath),
          );
          const files = isHtmlPageName(downloaded.name)
            ? await remotePreviewFiles(
                remoteFileFolder("remote-workspace-files", `${serverId}:${parsed.agentId}:${parsed.path}`),
                pageFiles(file, serverId),
              )
            : undefined;
          return filePreviewFromBytes(downloaded.name, downloaded.bytes, generation, files);
        },
      }),
      readSpreadsheetCell: scopedHandler(parseSpreadsheetCell, {
        local: async (parsed) =>
          readSpreadsheetCell(await spreadsheetFilePath(parsed.file), parsed.sheet, parsed.row, parsed.column),
        remote: (parsed, serverId) => {
          requireSpreadsheetCells(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, SPREADSHEET_CELLS_ROUTES.read, decodeSpreadsheetCellValue, {
              method: "POST",
              body: parsed,
            }),
          );
        },
      }),
      editSpreadsheetCell: scopedHandler(parseEditSpreadsheetCell, {
        local: async (parsed) =>
          editSpreadsheetCell(
            await spreadsheetFilePath(parsed.file),
            parsed.sheet,
            parsed.row,
            parsed.column,
            parsed.input,
          ),
        remote: (parsed, serverId) => {
          requireSpreadsheetCells(serverId);
          return runCauseEffect(
            remoteServers.request(serverId, SPREADSHEET_CELLS_ROUTES.edit, decodeVoid, {
              method: "POST",
              body: parsed,
            }),
          );
        },
      }),
      openSpreadsheetPreview: payloadHandler(parseSpreadsheetPreviewBytes, (bytes) => openSpreadsheetPreview(bytes)),
      renderSpreadsheetViewport: payloadHandler(parseSpreadsheetViewportInput, (input) =>
        renderSpreadsheetViewport(input),
      ),
      readSpreadsheetMedia: payloadHandler(parseSpreadsheetMediaInput, (input) =>
        readSpreadsheetMedia(input.handleId, input.assetId),
      ),
      readSpreadsheetPreviewCell: payloadHandler(parseSpreadsheetPreviewCellInput, (input) =>
        readSpreadsheetPreviewCell(input),
      ),
      closeSpreadsheetPreview: payloadHandler(parseSpreadsheetPreviewHandle, (handleId) =>
        closeSpreadsheetPreview(handleId),
      ),
    },
  };
}

export type OpenAttachmentDependencies = Pick<AttachmentIpcDependencies, "getMainWindow" | "translate"> & {
  mailbox: Pick<MailboxStore, "resolveAttachment" | "attachmentPathToOpen">;
  remoteServers: Pick<RemoteServerManager, "downloadAttachment">;
};

export function openAttachmentForServer(
  { mailbox, remoteServers, getMainWindow, translate }: OpenAttachmentDependencies,
  serverId: string,
  input: Omit<OpenAttachmentInput, "action"> & { action: OpenStoredFileInput["action"] },
): Promise<void> {
  return routeToServer<void>(serverId, {
    local: async () => {
      if (input.action !== "save" && input.action !== "download") {
        const path = await runCauseEffect(mailbox.attachmentPathToOpen(input.attachmentId));
        if (!path) throw new Error(sourceText("error.attachment.unavailable"));
        if (input.action === "reveal") shell.showItemInFolder(path);
        else await openOrRevealPath(path);
        return;
      }
      const attachment = await runCauseEffect(mailbox.resolveAttachment(input.attachmentId));
      if (!attachment) throw new Error(sourceText("error.attachment.unavailable"));
      if (input.action === "save") {
        await saveInDownloads(attachment.name, (path) => copyFile(attachment.path, path, constants.COPYFILE_EXCL));
        return;
      }
      const safeId = basename(input.attachmentId).replace(/[^a-z0-9_-]/gi, "-") || "attachment";
      const suggestedName = basename(attachment.name) || `attachment-${safeId}`;
      const filePath = await chooseSavePath(getMainWindow(), translate, suggestedName);
      if (!filePath) return;
      await copyFile(attachment.path, filePath);
    },
    remote: async (target) => {
      const chosenPath =
        input.action === "download" && input.name !== undefined
          ? await chooseSavePath(getMainWindow(), translate, safeFileName(input.name) || "attachment")
          : null;
      if (chosenPath === undefined) return;
      const downloadRemote = () =>
        runCauseEffect(remoteServers.downloadAttachment(input.attachmentId, target, false, input.size)).catch(
          (error: unknown) => {
            if (error instanceof AttachmentDownloadStopped && input.action !== "save") return null;
            throw error;
          },
        );
      if (chosenPath) {
        await saveDownloadTo(chosenPath, async () => (await downloadRemote())?.bytes ?? null);
        return;
      }
      const downloaded = await downloadRemote();
      if (!downloaded) return;
      const suggestedName = basename(downloaded.name) || `attachment-${input.attachmentId}`;
      if (input.action === "save") {
        await saveInDownloads(suggestedName, (path) => writeNewFile(path, downloaded.bytes));
        return;
      }
      if (input.action === "download") {
        const filePath = await chooseSavePath(getMainWindow(), translate, suggestedName);
        if (!filePath) return;
        await writeFile(filePath, downloaded.bytes, { mode: 0o600 });
        return;
      }
      const cached = await cacheRemoteFile("remote-attachments", `${target}:${input.attachmentId}`, {
        name: suggestedName,
        bytes: downloaded.bytes,
      });
      if (input.action === "reveal") shell.showItemInFolder(cached);
      else await openOrRevealPath(cached);
    },
  });
}

function remoteFileFolder(directory: string, cacheKeyInput: string): string {
  return join(app.getPath("userData"), directory, createHash("sha256").update(cacheKeyInput).digest("hex"));
}

async function cacheRemoteFile(
  directory: string,
  cacheKeyInput: string,
  downloaded: { name: string; bytes: Uint8Array },
): Promise<string> {
  const cacheFolder = remoteFileFolder(directory, cacheKeyInput);
  await mkdir(cacheFolder, { recursive: true, mode: 0o700 });
  const target = join(cacheFolder, safeFileName(downloaded.name) || "file");
  await writeFile(target, downloaded.bytes, { mode: 0o600 });
  await chmod(target, 0o600);
  return target;
}

async function openPath(path: string): Promise<void> {
  if (process.platform === "linux") {
    await openWithXdg(path).catch((cause: unknown) => {
      logger.warn("No app on this computer opened the file.", toLogValue(cause));
      throw new Error(sourceText("error.attachment.noApp"));
    });
    return;
  }
  const error = await shell.openPath(path);
  if (error) throw new Error(error);
}

async function openOrRevealPath(path: string): Promise<void> {
  if (isOpenableAttachmentName(path)) await openPath(path);
  else shell.showItemInFolder(path);
}

function safeFileName(name: string): string {
  return (
    name
      .replaceAll("\\", "/")
      .split("/")
      .at(-1)
      ?.replace(/[<>:"|?*\p{Cc}]/gu, "-")
      .replace(/[. ]+$/g, "") ?? ""
  );
}

const runningSaves = new Set<string>();

async function saveDownloadTo(filePath: string, download: () => Promise<Uint8Array | null>): Promise<void> {
  const ownsPath = !runningSaves.has(filePath);
  const replacesFile = ownsPath && existsSync(filePath);
  runningSaves.add(filePath);
  try {
    const bytes = await download();
    if (!bytes) return;
    if (replacesFile) await writeFile(filePath, bytes, { mode: 0o600 });
    else await saveUnderFreeName(dirname(filePath), basename(filePath), (path) => writeNewFile(path, bytes));
  } finally {
    if (ownsPath) runningSaves.delete(filePath);
  }
}

async function writeNewFile(path: string, bytes: Uint8Array): Promise<void> {
  try {
    await writeFile(path, bytes, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if (!isFileExistsError(error)) await rm(path, { force: true }).catch(() => undefined);
    throw error;
  }
}

function isFileExistsError(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

const SAVE_NAME_ATTEMPTS = 1000;

async function saveInDownloads(name: string, write: (path: string) => Promise<void>): Promise<void> {
  await saveUnderFreeName(await downloadsFolderForSave(), safeFileName(name) || "attachment", write);
}

async function saveUnderFreeName(folder: string, name: string, write: (path: string) => Promise<void>): Promise<void> {
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  for (let attempt = 1; ; attempt++) {
    const path = join(folder, attempt === 1 ? name : `${stem} (${attempt})${extension}`);
    try {
      await write(path);
      return;
    } catch (error) {
      if (!isFileExistsError(error) || attempt >= SAVE_NAME_ATTEMPTS) throw error;
    }
  }
}

export async function chooseSavePath(
  mainWindow: BrowserWindow | null,
  translate: AppTranslate,
  suggestedName: string,
): Promise<string | undefined> {
  const extension = extname(suggestedName).slice(1).toLowerCase();
  const suggestedPath = await downloadsSaveDialogPath(suggestedName);
  const options: Electron.SaveDialogOptions = {
    defaultPath: runningSaves.has(suggestedPath)
      ? uniqueDownloadPath(dirname(suggestedPath), basename(suggestedPath), runningSaves)
      : suggestedPath,
    filters: [{ name: translate("dialog.filter.attachment"), extensions: extension ? [extension] : ["*"] }],
    showsTagField: false,
  };
  const result = await showSaveDialog(mainWindow, options);
  return result.canceled ? undefined : result.filePath || undefined;
}

async function openUploadFile(path: string): Promise<FileHandle> {
  const found = await stat(path).catch(() => null);
  if (found?.isDirectory()) await readFile(path);
  else if (found && !found.isFile())
    throw new Error(sourceText("error.backend.attachmentNotRegularFile", { name: basename(path) }));
  return open(path);
}

async function readUploadFile(file: FileHandle, size: number): Promise<Uint8Array> {
  if (size === 0) {
    const stream = file.createReadStream({ end: ATTACHMENT_LIMITS.fileBytes, autoClose: false });
    return Buffer.concat(await stream.toArray());
  }
  const bytes = Buffer.alloc(size);
  let length = 0;
  while (length < size) {
    const { bytesRead } = await file.read(bytes, length, size - length, null);
    if (bytesRead === 0) break;
    length += bytesRead;
  }
  return bytes.subarray(0, length);
}

const readUploadFiles = Effect.fn("AttachmentIpc.readUploadFiles")(function* (
  paths: readonly string[],
  otherSizes: readonly number[] = [],
) {
  const opened = yield* Effect.forEach(
    paths,
    (path) =>
      Effect.gen(function* () {
        const file = yield* Effect.acquireRelease(
          remoteCall(() => openUploadFile(path)),
          (handle) => remoteCall(() => handle.close()).pipe(Effect.ignore),
        );
        const { size } = yield* remoteCall(() => file.stat());
        return { path, file, size };
      }),
    { concurrency: "unbounded" },
  );
  yield* remoteDecode(() => assertUploadSizes([...opened.map(({ size }) => size), ...otherSizes]));
  return yield* Effect.forEach(
    opened,
    ({ path, file, size }) =>
      remoteCall(() => readUploadFile(file, size)).pipe(
        Effect.map((bytes) => ({ name: basename(path), mimeType: attachmentMimeTypeForName(path), bytes })),
      ),
    { concurrency: "unbounded" },
  );
}, Effect.scoped);

function assertUploadSizes(sizes: readonly number[]): void {
  if (sizes.some((size) => size > ATTACHMENT_LIMITS.fileBytes)) {
    throw new Error(sourceText("error.attachment.fileTooLarge"));
  }
  if (sizes.reduce((sum, size) => sum + size, 0) > ATTACHMENT_LIMITS.totalBytes) {
    throw new Error(sourceText("error.attachment.totalTooLarge"));
  }
}

const PARALLEL_UPLOADS = 8;

const uploadRemotePaths = Effect.fn("AttachmentIpc.uploadRemotePaths")(function* (
  remoteServers: AttachmentIpcDependencies["remoteServers"],
  serverId: string,
  paths: string[],
) {
  yield* remoteDecode(() => {
    assertRemoteAttachmentCount(remoteServers, serverId, paths.length);
    assertRemoteAttachmentSupport(
      remoteServers,
      serverId,
      paths.map((path) => basename(path)),
    );
  });
  const files = yield* readUploadFiles(paths);
  return yield* uploadRemoteFiles(remoteServers, serverId, files);
});

export const uploadRemoteImports = Effect.fn("AttachmentIpc.uploadRemoteImports")(function* (
  remoteServers: AttachmentIpcDependencies["remoteServers"],
  serverId: string,
  input: ImportAttachmentsInput,
) {
  yield* remoteDecode(() => {
    assertRemoteAttachmentCount(remoteServers, serverId, input.paths.length + input.data.length);
    assertRemoteAttachmentSupport(remoteServers, serverId, [
      ...input.paths.map((path) => basename(path)),
      ...input.data.map((item) => basename(item.name)),
    ]);
  });
  const pathFiles = yield* readUploadFiles(
    input.paths,
    input.data.map((item) => item.bytes.byteLength),
  );
  const files = [
    ...pathFiles,
    ...input.data.map((item) => ({
      name: basename(item.name),
      mimeType: item.mimeType,
      bytes: item.bytes,
    })),
  ];
  return yield* uploadRemoteFiles(remoteServers, serverId, files, input.requestId);
});

function uploadRemoteFiles(
  remoteServers: AttachmentIpcDependencies["remoteServers"],
  serverId: string,
  files: { name: string; mimeType: string; bytes: Uint8Array }[],
  requestId?: string,
) {
  const progressId = files.length === 1 ? requestId : undefined;
  return remoteDecode(() => assertUploadSizes(files.map((file) => file.bytes.byteLength))).pipe(
    Effect.andThen(
      Effect.forEach(
        files,
        (file) => remoteServers.uploadAttachment(file.name, file.mimeType, file.bytes, serverId, progressId),
        { concurrency: PARALLEL_UPLOADS },
      ),
    ),
  );
}

function assertRemoteAttachmentCount(
  remoteServers: AttachmentIpcDependencies["remoteServers"],
  serverId: string,
  count: number,
): void {
  const limit = messageAttachmentLimit(remoteServers.supportsCapability(serverId, MESSAGE_ATTACHMENTS_CAPABILITY));
  if (count > limit) throw new Error(sourceText("error.attachment.tooMany", { limit }));
}

function assertRemoteAttachmentNames(
  remoteServers: AttachmentIpcDependencies["remoteServers"],
  serverId: string,
  names: readonly string[],
): void {
  if (remoteServers.supportsCapability(serverId, TEAM_ANY_FILE_ATTACHMENTS_CAPABILITY)) return;
  for (const name of names) assertSupportedAttachmentName(name);
}

const ATTACHMENT_KINDS = [
  {
    extensions: MEDIA_ATTACHMENT_EXTENSIONS,
    capability: TEAM_MEDIA_ATTACHMENTS_CAPABILITY,
    unsupported: "error.attachment.mediaUnsupported",
  },
  {
    extensions: ARCHIVE_ATTACHMENT_EXTENSIONS,
    capability: TEAM_ZIP_ATTACHMENTS_CAPABILITY,
    unsupported: "error.attachment.zipUnsupported",
  },
  {
    extensions: MP4_ATTACHMENT_EXTENSIONS,
    capability: TEAM_MP4_ATTACHMENTS_CAPABILITY,
    unsupported: "error.attachment.mp4Unsupported",
  },
  {
    extensions: SVG_ATTACHMENT_EXTENSIONS,
    capability: TEAM_SVG_ATTACHMENTS_CAPABILITY,
    unsupported: "error.attachment.svgUnsupported",
  },
  {
    extensions: ["eml"],
    capability: TEAM_EML_ATTACHMENTS_CAPABILITY,
    unsupported: "error.attachment.emlUnsupported",
  },
] as const;

function assertRemoteAttachmentSupport(
  remoteServers: AttachmentIpcDependencies["remoteServers"],
  serverId: string,
  names: readonly string[],
): void {
  assertRemoteAttachmentNames(remoteServers, serverId, names);
  for (const { extensions, capability, unsupported } of ATTACHMENT_KINDS) {
    if (
      names.some((name) => isOneOf<string>(extensions, attachmentFileExtension(name))) &&
      !remoteServers.supportsCapability(serverId, capability)
    )
      throw new Error(sourceText(unsupported));
  }
}

class AttachmentArchiveFailed extends Schema.TaggedError<AttachmentArchiveFailed>()("AttachmentArchiveFailed", {
  cause: Schema.Defect(),
}) {}

const { io: archiveIO } = causeHelpers(AttachmentArchiveFailed);

function archiveFailure(message: string): Effect.Effect<never, AttachmentArchiveFailed> {
  return Effect.fail(new AttachmentArchiveFailed({ cause: new Error(message) }));
}

const saveAttachmentArchive = Effect.fn("Attachments.saveArchive")(function* (
  input: DownloadAttachmentsInput,
  chooseDestination: () => Effect.Effect<string | undefined, AttachmentArchiveFailed>,
  readAttachment: (
    item: DownloadAttachmentsInput["attachments"][number],
  ) => Effect.Effect<Uint8Array, AttachmentArchiveFailed>,
) {
  const destination = yield* chooseDestination();
  if (!destination) return;
  const files: Zippable = {};
  const usedNames = new Set<string>();
  let totalBytes = 0;
  for (const item of input.attachments) {
    const bytes = yield* readAttachment(item);
    totalBytes += bytes.byteLength;
    if (bytes.byteLength > ATTACHMENT_LIMITS.fileBytes)
      return yield* archiveFailure(sourceText("error.attachment.fileTooLarge"));
    if (totalBytes > ATTACHMENT_LIMITS.totalBytes)
      return yield* archiveFailure(sourceText("error.attachment.totalTooLarge"));
    const safeName = safeFileName(item.name) || "attachment";
    const extension = extname(safeName);
    const stem = safeName.slice(0, safeName.length - extension.length);
    let name = safeName;
    let suffix = 2;
    while (usedNames.has(name.toLowerCase()) || name === "__proto__") {
      name = `${stem} (${suffix++})${extension}`;
    }
    usedNames.add(name.toLowerCase());
    files[`./${name}`] = bytes;
  }
  const archive = yield* Effect.callback<Uint8Array, AttachmentArchiveFailed>((resume) => {
    zip(files, { level: 6 }, (error, data) =>
      resume(error ? Effect.fail(new AttachmentArchiveFailed({ cause: error })) : Effect.succeed(data)),
    );
  });
  const temporary = `${destination}.${randomUUID()}.tmp`;
  yield* archiveIO(() => writeFile(temporary, archive, { mode: 0o600, flag: "wx" })).pipe(
    Effect.andThen(archiveIO(() => rename(temporary, destination))),
    Effect.ensuring(Effect.promise(() => rm(temporary, { force: true }))),
  );
});
