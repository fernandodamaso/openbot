import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "已从 {address} 发送",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail 没有使用 {alias}。请在 Gmail 的“设置 > 账号 > 用这个地址发送邮件”中检查它是否已添加并通过验证。",
  "mobile.emailCompose.notInSent": "未保存到已发送",
  "mobile.emailCompose.notInSentHint":
    "您发给 {recipient} 的邮件已发送。请勿再次发送。OpenBot 无法在已发送中保存副本。",
  "mobile.emailCompose.notInSentCopyHint":
    "您发给 {recipient} 的邮件已发送。请勿再次发送。OpenBot 无法在已发送中保存副本。归档中有一份副本。",
  "mobile.emailCompose.notInSentDraftHint":
    "您发给 {recipient} 的邮件已发送。请勿再次发送。OpenBot 无法在已发送中保存副本。最后保存的草稿在归档中。",
  "mobile.emailCompose.savedWithoutAttachments": "草稿已保存，不含附件",
  "mobile.emailCompose.saveWithoutAttachments": "保存但不含附件",
} as const satisfies PartialTranslation<typeof source>;
