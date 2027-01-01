import type { WhatsAppSender } from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";

export type WhatsAppAccess = "reply" | "mentions" | "every" | "read";

export const WHATSAPP_ACCESS_KEYS = {
  reply: {
    label: "mobile.server.connectors.whatsapp.accessReply",
    detail: "mobile.server.connectors.whatsapp.replyDetail",
  },
  mentions: {
    label: "mobile.server.connectors.whatsapp.accessMentions",
    detail: "mobile.server.connectors.whatsapp.mentionsDetail",
  },
  every: {
    label: "mobile.server.connectors.whatsapp.accessEvery",
    detail: "mobile.server.connectors.whatsapp.everyMessageDetail",
  },
  read: {
    label: "mobile.server.connectors.whatsapp.accessRead",
    detail: "mobile.server.connectors.whatsapp.readOnlyDetail",
  },
} as const satisfies Record<WhatsAppAccess, { label: MobileTextKey; detail: MobileTextKey }>;

export function whatsappAccessChoices(sender: WhatsAppSender): readonly WhatsAppAccess[] {
  const answers: WhatsAppAccess[] =
    sender.kind === "contact" ? ["reply"] : sender.everyMessage === undefined ? ["mentions"] : ["mentions", "every"];
  const choices: WhatsAppAccess[] = sender.readOnly === undefined ? answers : [...answers, "read"];
  return choices.length > 1 ? choices : [];
}

export function whatsappAccess(sender: WhatsAppSender): WhatsAppAccess {
  if (sender.readOnly) return "read";
  if (sender.kind === "contact") return "reply";
  return sender.everyMessage ? "every" : "mentions";
}

export type WhatsAppAccessChange = { setting: "everyMessage" | "readOnly"; value: boolean };

export function whatsappAccessChange(from: WhatsAppAccess, to: WhatsAppAccess): WhatsAppAccessChange | null {
  if (from === to) return null;
  if (to === "every") return { setting: "everyMessage", value: true };
  if (to === "read") return { setting: "readOnly", value: true };
  return from === "every" ? { setting: "everyMessage", value: false } : { setting: "readOnly", value: false };
}
