import { EMAIL_LIMITS, type EmailSecurity, type EmailServer } from "@openbot/contracts/ipc";

export interface EmailServerDraft {
  host: string;
  port: string;
  security: EmailSecurity;
}

export const DEFAULT_IMAP_DRAFT: EmailServerDraft = { host: "", port: "993", security: "tls" };
export const DEFAULT_SMTP_DRAFT: EmailServerDraft = { host: "", port: "465", security: "tls" };

export const EMAIL_PROVIDER_NAMES: Readonly<Record<string, string>> = {
  gmail: "Gmail",
  icloud: "iCloud",
  yahoo: "Yahoo",
  aol: "AOL",
  fastmail: "Fastmail",
  zoho: "Zoho",
  gmx: "GMX",
  outlook: "Outlook",
  proton: "Proton",
  privateemail: "Private Email",
  ionos: "IONOS",
};

export function emailServerDraft(server: EmailServer): EmailServerDraft {
  return { host: server.host, port: String(server.port), security: server.security };
}

export function emailServerOf(draft: EmailServerDraft): EmailServer | null {
  const host = draft.host.trim();
  const port = Number(draft.port.trim());
  if (host === "" || !Number.isInteger(port) || port < 1 || port > EMAIL_LIMITS.port) return null;
  return { host, port, security: draft.security };
}
