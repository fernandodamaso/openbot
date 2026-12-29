import { type FileAction, type FilePreview, LOCAL_SERVER_ID } from "@openbot/contracts/ipc";
import { useText } from "@openbot/ui/text";
import { createMemo, createSignal, flush, onCleanup } from "solid-js";
import { actionToast } from "../../action-toast";
import { htmlFilePageHtml } from "../conversation/chat-visual-url";
import { releaseFilePreviewPage } from "../conversation/conversation-port";
import { filePreviewError, pageLinkPath, sharedFileMayBeMissing } from "../conversation/stores/panels-store";
import { FileViewer } from "../files/FileViewer";
import type { DashboardSharedFiles } from "./dashboard-port";

export interface DashboardSharedFile {
  path: string;
  preview: FilePreview;
  origin: HTMLElement | undefined;
}

export function createDashboardSharedFile(serverId: () => string, files: () => DashboardSharedFiles | undefined) {
  const [shown, setShown] = createSignal<DashboardSharedFile | null>(null);
  let generation = 0;

  const show = (next: DashboardSharedFile | null) => {
    releaseFilePreviewPage(shown()?.preview.pageUrl);
    setShown(next);
  };

  const close = () => {
    generation += 1;
    const origin = shown()?.origin;
    show(null);
    flush();
    if (origin?.isConnected) origin.focus({ preventScroll: true });
  };

  const open = (path: string, asWritten?: string, cutPath?: string) => {
    const shared = files();
    if (!shared) return;
    const server = serverId();
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const current = ++generation;
    const read = (target: string, otherTarget?: string) => {
      void shared.calls.previewSharedFile({ path: target }, server).then(
        (preview) => {
          if (current !== generation || server !== serverId()) {
            releaseFilePreviewPage(preview.pageUrl);
            return;
          }
          show({ path: target, preview, origin: shown()?.origin ?? focused });
        },
        (error: unknown) => {
          if (current !== generation) return;
          if (otherTarget && sharedFileMayBeMissing(error)) {
            read(otherTarget);
            return;
          }
          const showError = () => {
            if (current === generation) actionToast.error(filePreviewError(error, path));
          };
          if (server !== LOCAL_SERVER_ID) {
            showError();
            return;
          }
          void shared.calls.openSharedFile({ path: target, action: "reveal" }, server).catch(showError);
        },
      );
    };
    read(path, asWritten ?? cutPath);
  };

  onCleanup(close);

  return { shown, open, close, opener: () => (files() ? open : undefined) };
}

export function DashboardSharedFileViewer(props: {
  file: DashboardSharedFile;
  serverId: string;
  files: DashboardSharedFiles;
  remoteContent: boolean;
  onOpenLink: (url: string) => void;
  onOpenSharedFile: (path: string, asWritten?: string, cutPath?: string) => void;
  onClose: () => void;
}) {
  const { t, errorMessage } = useText();
  const act = (action: FileAction) => {
    const fallback = action === "download" ? t("attachment.error.download") : t("attachment.error.openFile");
    return props.files.calls
      .openSharedFile({ path: props.file.path, action }, props.serverId)
      .catch((error: unknown) => {
        actionToast.error(errorMessage(error, fallback));
      });
  };
  const pageHtml = createMemo(() => (props.files.opensFiles ? undefined : htmlFilePageHtml(null, props.file.preview)));
  const openPageFile = (link: string) => {
    const path = pageLinkPath(props.file.path, link);
    if (path !== null) props.onOpenSharedFile(path);
  };
  return (
    <FileViewer
      class="dashboard-file-viewer"
      name={props.file.preview.name}
      remoteContent={props.remoteContent}
      preview={props.file.preview}
      pageUrl={props.file.preview.pageUrl}
      pageHtml={pageHtml()}
      onOpenPageFile={openPageFile}
      agents={[]}
      onOpenLink={props.onOpenLink}
      onOpenSharedFile={props.onOpenSharedFile}
      allowExternalOpen={props.files.opensFiles}
      onOpenExternally={() => act("open")}
      onDownload={() => act("download")}
      onReveal={props.files.opensFiles ? () => act("reveal") : undefined}
      onClose={props.onClose}
    />
  );
}
