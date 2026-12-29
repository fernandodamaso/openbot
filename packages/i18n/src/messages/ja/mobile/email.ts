import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "{mailboxes} のメールサーバーはメールを検索できません。メールプロバイダーのウェブメールで検索してください。",
  "mobile.email.filter.anyTag": "すべてのタグ",
  "mobile.email.sort.label": "並べ替え",
  "mobile.email.sort.date": "日付",
  "mobile.email.sort.tags": "タグ",
  "mobile.email.thread.content": "メッセージの内容",
  "mobile.email.thread.showPictures": "画像を表示",
} as const satisfies PartialTranslation<typeof source>;
