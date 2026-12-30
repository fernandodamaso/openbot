import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "{address} から送信しました",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail は {alias} を使用しませんでした。Gmail の「設定 > アカウント > 名前」（送信元アドレスの一覧）に追加され、確認済みになっているか確かめてください。",
  "mobile.emailCompose.notInSent": "送信済みに保存できませんでした",
  "mobile.emailCompose.notInSentHint":
    "{recipient} へのメールは送信されました。もう一度送信しないでください。OpenBot は送信済みにコピーを保存できませんでした。",
  "mobile.emailCompose.notInSentCopyHint":
    "{recipient} へのメールは送信されました。もう一度送信しないでください。OpenBot は送信済みにコピーを保存できませんでした。コピーはアーカイブにあります。",
  "mobile.emailCompose.notInSentDraftHint":
    "{recipient} へのメールは送信されました。もう一度送信しないでください。OpenBot は送信済みにコピーを保存できませんでした。最後に保存された下書きはアーカイブにあります。",
  "mobile.emailCompose.savedWithoutAttachments": "添付ファイルなしで下書きを保存しました",
  "mobile.emailCompose.saveWithoutAttachments": "添付ファイルなしで保存",
} as const satisfies PartialTranslation<typeof source>;
