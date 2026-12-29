import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "Oturum açmayı tarayıcınızdaki Microsoft sayfasında tamamlayın.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "Son Microsoft sayfası yüklenmez. Bu normaldir. Tam adresini kopyalayıp buraya yapıştırın.",
  "mobile.emailAccounts.signIn.failed": "Microsoft ile oturum açılamadı. Tekrar deneyin.",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft bu posta kutusunun oturumunu sonlandırdı. Yeni e-postaları almak için yeniden oturum açın.",
  "mobile.emailAccounts.signIn.onPage": "Microsoft sayfasında girersiniz",
  "mobile.emailAccounts.signIn.again": "Yeniden oturum aç",
} as const satisfies PartialTranslation<typeof source>;
