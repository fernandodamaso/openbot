import { ATTACHMENT_FILE_EXTENSIONS } from "@openbot/contracts/attachment-files";
import { MOBILE_ATTACHMENT_BYTES } from "@openbot/team-client/remote-peer";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ReactNode } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { currentText } from "@/shared/lib/text";
import type { InlinePrediction } from "../model/composer-prediction";
import { type ComposerFile, deleteComposerFiles } from "../model/composer-requests";
import type { ChatAttachments } from "./use-chat-attachments";

export interface PastedFiles {
  files: ComposerFile[];
  failed: number;
}

interface NativeProps extends ViewProps {
  extensions: readonly string[];
  maxBytes: number;
  onPasteFiles: (event: NativeSyntheticEvent<PastedFiles>) => void;
  onSubmitKey: (event: NativeSyntheticEvent<{ text: string }>) => void;
  onInlinePrediction: (event: NativeSyntheticEvent<InlinePrediction>) => void;
}

const nativeModule = requireOptionalNativeModule<{ chatDrop?: boolean }>("OpenBotComposerPaste");
const NativePasteTarget = nativeModule ? requireNativeView<NativeProps>("OpenBotComposerPaste") : null;

interface NativeDropProps extends ViewProps {
  enabled: boolean;
  extensions: readonly string[];
  maxBytes: number;
  onDropFiles: (event: NativeSyntheticEvent<PastedFiles>) => void;
}

const NativeDropTarget = nativeModule?.chatDrop
  ? requireNativeView<NativeDropProps>("OpenBotComposerPaste", "ChatDrop")
  : null;

export function addPastedFiles(attachments: ChatAttachments | undefined, { files, failed }: PastedFiles): void {
  if (!attachments) {
    deleteComposerFiles(files);
    return;
  }
  void attachments
    .addShared("", files, () => {})
    .finally(() => {
      deleteComposerFiles(files);
      if (failed === 0) return;
      const { t } = currentText();
      showFailureAlert(
        undefined,
        "turn",
        t("mobile.chat.attachment.addFailed"),
        t("mobile.chat.attachment.unavailable"),
      );
    });
}

export function ChatDropTarget({
  children,
  enabled,
  onDropFiles,
}: {
  children: ReactNode;
  enabled: boolean;
  onDropFiles: (dropped: PastedFiles) => void;
}) {
  if (!NativeDropTarget) return children;
  return (
    <NativeDropTarget
      style={{ flex: 1 }}
      enabled={enabled}
      extensions={ATTACHMENT_FILE_EXTENSIONS}
      maxBytes={MOBILE_ATTACHMENT_BYTES}
      onDropFiles={({ nativeEvent }) => onDropFiles(nativeEvent)}
    >
      {children}
    </NativeDropTarget>
  );
}

export function ComposerPasteTarget({
  children,
  onPasteFiles,
  onSubmitKey,
  onInlinePrediction,
}: {
  children: ReactNode;
  onPasteFiles: (pasted: PastedFiles) => void;
  onSubmitKey: (text: string) => void;
  onInlinePrediction: (prediction: InlinePrediction | null) => void;
}) {
  if (!NativePasteTarget) return children;
  return (
    <NativePasteTarget
      style={{ flex: 1, minWidth: 0 }}
      extensions={ATTACHMENT_FILE_EXTENSIONS}
      maxBytes={MOBILE_ATTACHMENT_BYTES}
      onPasteFiles={({ nativeEvent }) => onPasteFiles(nativeEvent)}
      onSubmitKey={({ nativeEvent }) => onSubmitKey(nativeEvent.text)}
      onInlinePrediction={({ nativeEvent: { start, text } }) => onInlinePrediction(text ? { start, text } : null)}
    >
      {children}
    </NativePasteTarget>
  );
}
