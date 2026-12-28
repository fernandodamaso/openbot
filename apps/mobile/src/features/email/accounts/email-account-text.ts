import type { EmailSecurity, EmailTemplateDesign } from "@openbot/contracts/ipc";
import type { MobileTextKey } from "@openbot/i18n/mobile";

export const EMAIL_DESIGN_KEYS = {
  banner: "mobile.emailAccounts.design.banner",
  card: "mobile.emailAccounts.design.card",
  letter: "mobile.emailAccounts.design.letter",
  editorial: "mobile.emailAccounts.design.editorial",
} as const satisfies Record<EmailTemplateDesign, MobileTextKey>;

export const EMAIL_SECURITY_KEYS = {
  tls: "mobile.emailAccounts.connect.tls",
  starttls: "mobile.emailAccounts.connect.starttls",
} as const satisfies Record<EmailSecurity, MobileTextKey>;
