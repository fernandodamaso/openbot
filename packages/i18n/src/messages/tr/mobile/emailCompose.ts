import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "{address} adresinden gönderildi",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail {alias} adresini kullanmadı. Gmail'de Ayarlar > Hesaplar > Postayı şu adresten gönder bölümünde adresin ekli ve doğrulanmış olduğunu kontrol et.",
  "mobile.emailCompose.savedWithoutAttachments": "Taslak ekler olmadan kaydedildi",
  "mobile.emailCompose.saveWithoutAttachments": "Ekler olmadan kaydet",
} as const satisfies PartialTranslation<typeof source>;
