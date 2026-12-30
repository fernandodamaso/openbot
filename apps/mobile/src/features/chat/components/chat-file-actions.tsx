import { attachmentMimeTypeForName } from "@openbot/contracts/attachment-files";
import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { matchingSourceKeys } from "@openbot/i18n/source";
import type { RemoteFileUpload } from "@openbot/team-client/remote-peer";
import { File } from "expo-file-system";
import { useToast } from "heroui-native";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { showWarningAlert } from "@/features/analytics/failure-reports";
import { useRemoteChatContent } from "@/features/servers/model/use-remote-chat-content";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { LargeFileRefusal } from "@/features/workspace/model/large-file-refusal";
import { haptics } from "@/shared/lib/haptics";
import { showConfirmSheet } from "@/shared/lib/state-feedback";
import { type MobileText, useText } from "@/shared/lib/text";
import { attachmentPreviewKind } from "../model/attachment-file-preview";
import { noteChatMediaWritten } from "../model/chat-media-folder";
import { savedDownloadOf, useAutomaticDownload } from "../model/large-files";
import {
  type MessageFileActionsOf,
  type MessageFileTarget,
  messageFileTarget,
  messageLinkFileTargets,
  type OpenMessageFile,
} from "../model/message-file-target";
import { imageFileDimensions, shareLocalAttachment, showFileFailure } from "./attachment-preview";
import { type LocalImage, LocalImageViewer } from "./chat-image-viewer";
import { openFilePreview } from "./use-attachment-preview";
import { mediaFile, messageFileCopy, writeMediaFile } from "./use-media-file";

export const ChatFileActionsContext = createContext<OpenMessageFile | undefined>(undefined);

export function useOpenMessageFile(): OpenMessageFile | undefined {
  return useContext(ChatFileActionsContext);
}

interface LocalFile {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

type WorkspaceActions = ReturnType<typeof useMobileWorkspaceActions>;

type DownloadLargeFile = (source: MessageFileTarget, refusal: LargeFileRefusal, ask?: boolean) => Promise<LocalFile>;

class OpeningCancelled extends Error {}

const FOLDER_REFUSALS = new Set<string>([
  "error.backend.pathIsFolder",
  "error.backend.sharedPathIsFolder",
  "error.backend.workspacePathNotFile",
]);

const MISSING_FILE_REFUSALS = new Set<string>([
  "error.backend.workspacePathMissing",
  "error.backend.workspacePathMissingForMember",
]);

function refusedFor(error: unknown, refusals: ReadonlySet<string>): boolean {
  return error instanceof Error && matchingSourceKeys(error.message).some((key) => refusals.has(key));
}

async function currentLargeFile(
  source: MessageFileTarget,
  refusal: LargeFileRefusal,
  downloadLargeFile: DownloadLargeFile,
  ask = false,
): Promise<LocalFile> {
  try {
    return await downloadLargeFile(source, refusal, ask);
  } catch (error) {
    if (error instanceof LargeFileRefusal) return currentLargeFile(source, error, downloadLargeFile, true);
    throw error;
  }
}

async function localMessageFile(
  serverId: string,
  target: MessageFileTarget,
  written: MessageFileTarget | null,
  downloadMessageFile: WorkspaceActions["downloadMessageFile"],
  downloadLargeFile: DownloadLargeFile,
): Promise<LocalFile> {
  const read = async (source: MessageFileTarget): Promise<[MessageFileTarget, RemoteFileUpload | LargeFileRefusal]> => {
    try {
      return [source, await downloadMessageFile(serverId, source)];
    } catch (error) {
      if (error instanceof LargeFileRefusal) return [source, error];
      throw error;
    }
  };
  const [source, data] = await read(target).catch((error: unknown) => {
    if (!written) throw error;
    return read(written);
  });
  if (data instanceof LargeFileRefusal) return currentLargeFile(source, data, downloadLargeFile);
  const mimeType = attachmentMimeTypeForName(data.name);
  const copy = messageFileCopy(serverId, JSON.stringify(source), data.name);
  copy.parentDirectory.create({ intermediates: true, idempotent: true });
  copy.writeSync(data.base64, { encoding: "base64" });
  noteChatMediaWritten(copy.size);
  return { uri: copy.uri, name: data.name, mimeType, size: copy.size };
}

function confirmLargeFile(name: string, size: string, t: MobileText["t"]): Promise<boolean> {
  return new Promise((resolve) => {
    showConfirmSheet(name, `${size}\n${t("mobile.chat.attachment.downloadLargeHint")}`, [
      { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
      { text: t("common.download"), onPress: () => resolve(true) },
    ]);
  });
}

function useLargeMessageFile(serverId: string) {
  const { downloadMessageFile, cancelMessageFileDownload } = useMobileWorkspaceActions();
  const { t, format } = useText();
  const { toast } = useToast();
  const automatic = useAutomaticDownload();
  const shown = useRef(true);
  const running = useRef(new Map<string, { stop: () => void; showNotice: () => void }>());
  useEffect(() => {
    const downloads = running.current;
    shown.current = true;
    return () => {
      shown.current = false;
      for (const download of downloads.values()) download.stop();
    };
  }, []);

  return useCallback(
    async (
      source: MessageFileTarget,
      refusal: LargeFileRefusal,
      ask: boolean,
      onStart: () => void,
    ): Promise<LocalFile> => {
      const { name, size } = refusal.file;
      const copy = messageFileCopy(serverId, JSON.stringify(source), name);
      running.current.get(copy.uri)?.showNotice();
      if (!shown.current || running.current.has(copy.uri)) throw new OpeningCancelled();
      const wanted = (automatic && !ask) || (await confirmLargeFile(name, format.fileSize(size), t));
      if (!wanted || !shown.current) throw new OpeningCancelled();
      copy.parentDirectory.create({ intermediates: true, idempotent: true });
      if (copy.exists) copy.delete();
      let cancelled = false;
      const stop = () => {
        cancelled = true;
        cancelMessageFileDownload(serverId, copy.uri);
      };
      const showNotice = () => {
        toast.show({
          id: copy.uri,
          duration: "persistent",
          label: t("mobile.chat.attachment.downloading"),
          description: `${name} · ${format.fileSize(size)}`,
          actionLabel: t("common.cancel"),
          onActionPress: stop,
        });
      };
      running.current.set(copy.uri, { stop, showNotice });
      onStart();
      showNotice();
      try {
        const data = await downloadMessageFile(serverId, source, { uri: copy.uri, size });
        if (data.file) noteChatMediaWritten(size);
        else await writeMediaFile(copy, data.base64);
      } catch (error) {
        throw cancelled ? new OpeningCancelled() : error;
      } finally {
        running.current.delete(copy.uri);
        toast.hide(copy.uri);
      }
      if (cancelled) throw new OpeningCancelled();
      return { uri: copy.uri, name, mimeType: attachmentMimeTypeForName(name), size: copy.size };
    },
    [automatic, cancelMessageFileDownload, downloadMessageFile, format, serverId, t, toast],
  );
}

async function foundMessageFile(
  serverId: string,
  targets: readonly (MessageFileTarget | null)[],
  findWorkspacePath: WorkspaceActions["findWorkspacePath"],
): Promise<MessageFileTarget | null> {
  for (const target of targets) {
    if (target?.kind !== "workspace") continue;
    const path = await findWorkspacePath(serverId, target.agentId, target.path).catch(() => null);
    if (path !== null) return { ...target, path };
  }
  return null;
}

async function localAttachment(
  serverId: string,
  attachment: AttachmentSummary,
  downloadAttachment: WorkspaceActions["downloadAttachment"],
): Promise<LocalFile> {
  const copy = mediaFile(serverId, attachment);
  if (!copy.exists || copy.size !== attachment.size) {
    copy.parentDirectory.create({ intermediates: true, idempotent: true });
    const data = await downloadAttachment(
      serverId,
      attachment.id,
      savedDownloadOf(attachment, copy.uri),
      undefined,
      true,
    );
    if (data.file) noteChatMediaWritten(attachment.size);
    else await writeMediaFile(copy, data.base64);
  }
  const mimeType = attachment.mimeType || attachmentMimeTypeForName(attachment.name);
  return { uri: copy.uri, name: attachment.name, mimeType, size: attachment.size };
}

export function useMessageFileOpener(serverId: string) {
  const { downloadMessageFile, downloadAttachment, findWorkspacePath } = useMobileWorkspaceActions();
  const remoteContent = useRemoteChatContent(serverId);
  const { t, sourceText } = useText();
  const [image, setImage] = useState<LocalImage | null>(null);
  const opening = useRef<symbol | null>(null);
  const downloadLarge = useLargeMessageFile(serverId);

  const open = useCallback(
    async (
      target: MessageFileTarget,
      written: MessageFileTarget | null,
      attachment?: AttachmentSummary,
      missingFileAttachment?: AttachmentSummary,
    ) => {
      if (opening.current) return;
      const own = Symbol("opening");
      opening.current = own;
      const release = () => {
        if (opening.current === own) opening.current = null;
      };
      const downloadLargeFile: DownloadLargeFile = (source, refusal, ask = false) =>
        downloadLarge(source, refusal, ask, release);
      void haptics.selection();
      try {
        const file = attachment
          ? await localAttachment(serverId, attachment, downloadAttachment)
          : await localMessageFile(serverId, target, written, downloadMessageFile, downloadLargeFile).catch(
              async (error: unknown) => {
                if (!refusedFor(error, MISSING_FILE_REFUSALS)) throw error;
                if (missingFileAttachment) return localAttachment(serverId, missingFileAttachment, downloadAttachment);
                const found = await foundMessageFile(serverId, [target, written], findWorkspacePath);
                if (!found) throw error;
                return localMessageFile(serverId, found, null, downloadMessageFile, downloadLargeFile);
              },
            );
        const kind = attachmentPreviewKind(file);
        if (file.mimeType.startsWith("image/"))
          setImage({ ...file, dimensions: await imageFileDimensions(new File(file.uri)) });
        else if (kind) await openFilePreview(kind, file, remoteContent);
        else await shareLocalAttachment(file);
      } catch (error) {
        if (error instanceof OpeningCancelled) return;
        if (refusedFor(error, FOLDER_REFUSALS)) {
          showWarningAlert("turn", t("mobile.chat.markdown.openFileFailed"), t("mobile.chat.markdown.folderLink"));
        } else {
          showFileFailure(error, t("mobile.chat.markdown.openFileFailed"), { t, sourceText });
        }
      } finally {
        release();
      }
    },
    [downloadMessageFile, downloadLarge, downloadAttachment, findWorkspacePath, serverId, sourceText, t, remoteContent],
  );

  const viewer = image ? (
    <LocalImageViewer serverId={serverId} image={image} onDismissed={() => setImage(null)} />
  ) : null;

  return { open, viewer };
}

export function MessageFileLinks({
  serverId,
  fileActions,
  children,
}: {
  serverId: string;
  fileActions: MessageFileActionsOf;
  children: ReactNode;
}) {
  const { open, viewer } = useMessageFileOpener(serverId);
  const actions = useMemo(() => fileActions(open), [fileActions, open]);
  return (
    <ChatFileActionsContext value={actions}>
      {children}
      {viewer}
    </ChatFileActionsContext>
  );
}

export function SharedFileLinks({ serverId, children }: { serverId: string; children: ReactNode }) {
  const { open, viewer } = useMessageFileOpener(serverId);
  const actions = useMemo<OpenMessageFile>(() => {
    const opener = (target: ReturnType<typeof messageLinkFileTargets>) =>
      target ? () => void open(target.file, target.written) : null;
    const link = (href: string) => opener(messageLinkFileTargets(href, undefined));
    return { code: (text) => opener(messageFileTarget(text, null, undefined)), link, image: link };
  }, [open]);
  return (
    <ChatFileActionsContext value={actions}>
      {children}
      {viewer}
    </ChatFileActionsContext>
  );
}
