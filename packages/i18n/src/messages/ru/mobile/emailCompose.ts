import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "Отправлено с адреса {address}",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail не использовал {alias}. Проверьте в Gmail, что адрес добавлен и подтверждён: Настройки > Аккаунты > Отправлять письма как.",
  "mobile.emailCompose.savedWithoutAttachments": "Черновик сохранён без вложений",
  "mobile.emailCompose.saveWithoutAttachments": "Сохранить без вложений",
} as const satisfies PartialTranslation<typeof source>;
