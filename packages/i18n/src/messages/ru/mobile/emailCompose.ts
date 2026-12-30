import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Отправлено с адреса {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail не использовал {alias}. Проверьте в Gmail, что адрес добавлен и подтверждён: Настройки > Аккаунты > Отправлять письма как.",
  "mobile.emailCompose.notInSent": "Не сохранено в «Отправленные»",
  "mobile.emailCompose.notInSentHint":
    "Ваше письмо на {recipient} отправлено. Не отправляйте его ещё раз. OpenBot не смог сохранить копию в «Отправленные».",
  "mobile.emailCompose.notInSentCopyHint":
    "Ваше письмо на {recipient} отправлено. Не отправляйте его ещё раз. OpenBot не смог сохранить копию в «Отправленные». Копия находится в разделе «Архив».",
  "mobile.emailCompose.notInSentDraftHint":
    "Ваше письмо на {recipient} отправлено. Не отправляйте его ещё раз. OpenBot не смог сохранить копию в «Отправленные». Последний сохранённый черновик находится в разделе «Архив».",
  "mobile.emailCompose.savedWithoutAttachments": "Черновик сохранён без вложений",
  "mobile.emailCompose.saveWithoutAttachments": "Сохранить без вложений",
} as const satisfies PartialTranslation<typeof source>;
