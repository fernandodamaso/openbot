import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "Завершите вход на странице Microsoft в браузере.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "Последняя страница Microsoft не загружается. Так и должно быть. Скопируйте её полный адрес и вставьте сюда.",
  "mobile.emailAccounts.signIn.failed": "Не удалось войти через Microsoft. Попробуйте ещё раз.",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft завершила вход в этот почтовый ящик. Войдите снова, чтобы получать новую почту.",
  "mobile.emailAccounts.signIn.onPage": "Вводится на странице Microsoft",
  "mobile.emailAccounts.signIn.again": "Войти снова",
} as const satisfies PartialTranslation<typeof source>;
