import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "Почтовый сервер {mailboxes} не поддерживает поиск писем. Ищите в веб-почте вашего почтового сервиса.",
  "mobile.email.thread.content": "Содержимое письма",
  "mobile.email.thread.showPictures": "Показать изображения",
} as const satisfies PartialTranslation<typeof source>;
