import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "{mailboxes} posta sunucusu e-postalarda arama yapamıyor. E-posta sağlayıcınızın web postasında arayın.",
  "mobile.email.filter.anyTag": "Tüm etiketler",
  "mobile.email.sort.label": "Sıralama ölçütü",
  "mobile.email.sort.date": "Tarih",
  "mobile.email.sort.tags": "Etiketler",
  "mobile.email.thread.content": "İleti içeriği",
  "mobile.email.thread.showPictures": "Resimleri göster",
} as const satisfies PartialTranslation<typeof source>;
