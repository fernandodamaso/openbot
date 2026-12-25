import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "{mailboxes} のメールサーバーはメールを検索できません。メールプロバイダーのウェブメールで検索してください。",
  "mobile.email.thread.content": "メッセージの内容",
  "mobile.email.thread.showPictures": "画像を表示",
} as const satisfies PartialTranslation<typeof source>;
