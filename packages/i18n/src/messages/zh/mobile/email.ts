import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable": "{mailboxes} 的邮件服务器无法搜索邮件。请在邮件服务商的网页邮箱中搜索。",
  "mobile.email.filter.anyTag": "任何标签",
  "mobile.email.sort.label": "排序方式",
  "mobile.email.sort.date": "日期",
  "mobile.email.sort.tags": "标签",
  "mobile.email.thread.content": "邮件内容",
  "mobile.email.thread.showPictures": "显示图片",
} as const satisfies PartialTranslation<typeof source>;
