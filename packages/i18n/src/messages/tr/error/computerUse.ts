import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "OpenBot'un bu derlemesinde sürüklenecek uygulama yok.",
  "error.computerUse.helpWindowChanged": "Sürükleme başlamadan önce izin yardım penceresi değişti.",
  "error.computerUse.noAppToShow": "OpenBot'un bu derlemesinde gösterilecek uygulama yok.",
  "error.computerUse.screenModel":
    "Glide için görüntüleri okuyabilen, kullanılabilir bir Codex, Claude veya Gemini modeli gerekir.",
  "error.computerUse.assistantFailed": "Asistan bu adımı tamamlayamadı. Tekrar deneyin.",
  "error.computerUse.noAnswer": "Model yanıt vermedi. Lütfen tekrar söyleyin.",
  "error.computerUse.signedOut": "Yapay zeka hesabının oturumu kapalı. OpenBot'ta yeniden oturum açın.",
  "error.computerUse.busy": "OpenBot şu anda başka isteklerle meşgul. Kısa bir süre sonra tekrar deneyin.",
  "error.computerUse.overloaded": "Model şu anda meşgul. Kısa bir süre sonra tekrar deneyin.",
  "error.computerUse.offline": "Modele ulaşılamıyor. İnternet bağlantısını kontrol edin.",
  "error.computerUse.permissionRequest": "Sistemin izin isteğini kontrol edin. OpenBot durdu ve sırayı temizledi.",
  "error.computerUse.queueFull": "Sıra dolu. Bir isteğin tamamlanmasını bekleyin.",
  "error.computerUse.enable":
    "Uygulamaları denetlemek için OpenBot’ta bilgisayar kullanımını etkinleştirin ve ekran erişimine izin verin.",
  "error.computerUse.changed": "Hedef pencere değişti. Şimdi ne yapmam gerektiğini söyleyin.",
  "error.computerUse.promptInTheWay":
    "Bir macOS iletisi o noktayı kapatıyor. İletiyi yanıtlayın, sonra benden yeniden isteyin.",
  "error.computerUse.backgroundDrag":
    "Bu pencerede sürükleme yapmak için işaretçinizi hareket ettirmem gerekiyor. İşlemi durdurdum.",
  "error.computerUse.protectedApp":
    "OpenBot'u, parola yöneticilerini, terminalleri veya sistem ayarlarını ve araçlarını denetleyemem. Lütfen bu adımı kendiniz yapın.",
  "error.computerUse.limit": "Bu görevi duraklattım. Devam etmemi isteyin.",
  "error.computerUse.noDriver": "Bu bilgisayarda Bilgisayar Kullanımı sürücüsü yok.",
  "error.computerUse.socketPathTooLong":
    "Bilgisayar Kullanımı soket yolu {length} karakter, bu sistem ise {limit} karaktere izin veriyor.",
  "error.computerUse.socketDirectoryNotDirectory": "Bilgisayar Kullanımı soket dizini {path} bir dizin değil.",
  "error.computerUse.socketDirectoryOtherOwner": "Bilgisayar Kullanımı soket dizini {path} başka bir kullanıcıya ait.",
  "error.computerUse.socketDirectoryShared": "Bilgisayar Kullanımı soket dizini {path} diğer kullanıcılara açık.",
  "error.computerUse.socketNotReady": "{seconds} saniye içinde bağlantı kabul etmedi. {reason}",
  "error.computerUse.stoppedByUser":
    "Kullanıcı bu ajan için Bilgisayar Kullanımını durdurdu. Bu turda Bilgisayar Kullanımını yeniden kullanma.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. Uygulama bu basmayı onaylamadı, bu yüzden işlem zaten gerçekleşmiş olabilir. Yeniden basmadan önce pencereyi oku ve sonucu, örneğin yazdırma kuyruğunu, kontrol et.",
} as const satisfies PartialTranslation<typeof source>;
