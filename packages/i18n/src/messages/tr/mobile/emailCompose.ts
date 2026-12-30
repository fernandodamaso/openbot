import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "{address} adresinden gönderildi",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail {alias} adresini kullanmadı. Gmail'de Ayarlar > Hesaplar > Postayı şu adresten gönder bölümünde adresin ekli ve doğrulanmış olduğunu kontrol et.",
  "mobile.emailCompose.notInSent": "Gönderilen klasörüne kaydedilmedi",
  "mobile.emailCompose.notInSentHint":
    "{recipient} adresine e-postanız gönderildi. Yeniden göndermeyin. OpenBot, Gönderilen klasörüne bir kopya kaydedemedi.",
  "mobile.emailCompose.notInSentCopyHint":
    "{recipient} adresine e-postanız gönderildi. Yeniden göndermeyin. OpenBot, Gönderilen klasörüne bir kopya kaydedemedi. Bir kopyası Arşiv bölümünde.",
  "mobile.emailCompose.notInSentDraftHint":
    "{recipient} adresine e-postanız gönderildi. Yeniden göndermeyin. OpenBot, Gönderilen klasörüne bir kopya kaydedemedi. Son kaydedilen taslağı Arşiv bölümünde.",
  "mobile.emailCompose.savedWithoutAttachments": "Taslak ekler olmadan kaydedildi",
  "mobile.emailCompose.saveWithoutAttachments": "Ekler olmadan kaydet",
} as const satisfies PartialTranslation<typeof source>;
