import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "Conclua o login na página da Microsoft no seu navegador.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "A última página da Microsoft não carrega. Isso é normal. Copie o endereço completo e cole aqui.",
  "mobile.emailAccounts.signIn.failed": "O login com a Microsoft não funcionou. Tente de novo.",
  "mobile.emailAccounts.signIn.ended":
    "A Microsoft encerrou o login nesta caixa de e-mail. Entre de novo para receber novos e-mails.",
  "mobile.emailAccounts.signIn.onPage": "Você digita na página da Microsoft",
  "mobile.emailAccounts.signIn.again": "Entrar de novo",
} as const satisfies PartialTranslation<typeof source>;
