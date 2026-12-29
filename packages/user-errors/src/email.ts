import { EMAIL_IMAP_OFF_REASON, type EmailAccountRefusal, type EmailErrorCode } from "@openbot/contracts/ipc";
import type { SourceMessages } from "@openbot/i18n/source";

export const EMAIL_ERROR_KEYS = {
  auth: "error.email.auth",
  "app-password": "error.email.appPassword",
  "oauth-only": "error.email.oauthOnly",
  network: "error.email.network",
  tls: "error.email.tls",
  timeout: "error.email.timeout",
  server: "error.email.server",
  keywords: "error.email.keywords",
  duplicate: "error.email.duplicate",
  limit: "error.email.limit",
  missing: "error.email.missing",
  "too-large": "error.email.tooLarge",
  "files-gone": "error.email.filesGone",
  "sender-refused": "error.email.senderRefused",
  "recipient-refused": "error.email.recipientRefused",
  "message-refused": "error.email.messageRefused",
  busy: "error.email.busy",
  "maybe-sent": "error.email.maybeSent",
} as const satisfies Record<EmailErrorCode, keyof SourceMessages>;

const CONNECT_ERROR_KEYS = { ...EMAIL_ERROR_KEYS, "app-password": "error.email.appPasswordRefused" } as const;

export function emailConnectErrorKey({ error, reason }: EmailAccountRefusal) {
  return reason === EMAIL_IMAP_OFF_REASON ? "error.email.imapOff" : CONNECT_ERROR_KEYS[error];
}
