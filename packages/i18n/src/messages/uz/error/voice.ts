import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/voice";

export const messages = {
  "error.voice.downloadFailed": "Ovoz modelini yuklab boʻlmadi. Qayta urinib koʻring.",
  "error.voice.downloadUnreachable":
    "Ovoz modelini yuklab olish uchun huggingface.co saytiga ulanib boʻlmadi. Internet aloqasi va proksi sozlamalarini tekshiring, soʻng qayta urinib koʻring.",
  "error.voice.downloadDiskSpace":
    "Ovoz modeli uchun diskda boʻsh joy yetarli emas. Biroz joy boʻshating, soʻng qayta urinib koʻring.",
  "error.voice.downloadDamaged": "Yuklab olingan ovoz modeli shikastlangan. Qayta urinib koʻring.",
  "error.voice.downloadUnavailable":
    "huggingface.co hozir ovoz modelini yubora olmaydi. Keyinroq qayta urinib koʻring.",
  "error.voice.downloadStopped": "Ovoz modelini yuklab olish toʻxtatildi.",
  "error.voice.removeBusy": "Ovozli matnga oʻgirish tugashini kuting, soʻng modelni oʻchiring.",
  "error.voice.removeFailed": "Ovoz modelini oʻchirib boʻlmadi. Qayta urinib koʻring.",
  "error.voice.runtimeUnavailable": "Ushbu platformada mahalliy ovozli matnga oʻgirish mavjud emas.",
  "error.voice.modelUnavailable": "Ovoz modeli mavjud emas.",
  "error.voice.transcriptionTimedOut": "Ovozni matnga oʻgirish vaqti tugadi.",
  "error.voice.prepareRequired":
    "Mahalliy ovozli matnga oʻgirish mavjud emas. `bun run voice:prepare` buyrugʻini ishga tushiring va OpenBot ni qayta ishga tushiring.",
  "error.voice.runtimeLoadFailed":
    "Mahalliy ovozli matnga oʻgirish ishga tushmadi. OpenBot ni yangilang yoki Sozlamalar → Ovoz boʻlimida bulutli diktovka modeli yoxud ovoz serverini tanlang.",
  "error.voice.transcriptionFailed": "OpenBot ushbu yozuvni matnga oʻgira olmadi.",
  "error.voice.notUnderstood":
    "OpenBot ushbu yozuvni tushuna olmadi. Qayta gapiring yoki Sozlamalar → Ovoz boʻlimida til va nutqni tanish modelini tekshiring.",
  "error.voice.videoModelMissing": "Sozlamalar → Ovoz boʻlimida yozuvlar uchun nutqni tanish modeli sozlanmagan.",
  "error.voice.videoModelMissingServer":
    "Ushbu serverda nutqni tanib olish modeli sozlanmagan. Server egasi yoki admin server sozlamalaridagi Nutqni tanib olish boʻlimida modelni sozlashi mumkin.",
  "error.voice.cloud.keyRequired": "Sozlamalar → Ovoz boʻlimida {provider} API kalitingizni qoʻshing.",
  "error.voice.cloud.keyRejected":
    "{provider} API kalitni qabul qilmadi. Sozlamalar → Ovoz boʻlimida kalitni tekshiring.",
  "error.voice.cloud.quotaExceeded": "{provider} kvotangiz tugadi.",
  "error.voice.cloud.rateLimited": "{provider} band. Birozdan soʻng qayta urinib koʻring.",
  "error.voice.cloud.termsRequired":
    "ElevenLabs hisobingizda ElevenLabs shartlarini qabul qiling, soʻng qayta urinib koʻring.",
  "error.voice.cloud.streamEnded": "Diktovka oqimi tugadi. Qayta yozib oling.",
  "error.voice.cloud.tooLong": "Yozuv juda uzun.",
  "error.voice.cloud.keySaveFailed": "{provider} API kalitini saqlab boʻlmadi.",
  "error.voice.speech.runtimeUnavailable": "Ushbu platformada mahalliy nutq sintezi mavjud emas.",
  "error.voice.speech.modelRequired": "Sozlamalar → Ovoz boʻlimida nutq modelini yuklab oling.",
  "error.voice.speech.timedOut": "Javobni ovoz chiqarib oʻqish vaqti tugadi.",
  "error.voice.speech.failed": "OpenBot javobni ovoz chiqarib oʻqiy olmadi.",
  "error.voice.speech.providerFailed": "{provider} audioni yubormadi. Qayta urinib koʻring.",
  "error.voice.speech.providerRefused": "{provider} audio yaratishni rad etdi: {reason}",
  "error.voice.speech.providerUnreachable": "{provider} ga ulanib boʻlmadi. Aloqani tekshiring.",
  "error.voice.recordingNotKept": "OpenBot ovozli yozuvni saqlay olmadi.",
  "error.voice.live.timedOut":
    "Codex jonli ovozi oʻz vaqtida ishga tushmadi. Internet aloqasini tekshiring va qayta urinib koʻring yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring.",
  "error.voice.live.failed": "Jonli ovoz toʻxtadi: {reason}",
  "error.voice.live.disconnected": "Jonli ovoz aloqasi uzildi.",
  "error.voice.live.connectionLost": "Jonli ovoz aloqani yoʻqotdi. Uni qayta ishga tushirish uchun mikrofonni yoqing.",
  "error.voice.live.startFailed":
    "Jonli ovoz ishga tushmadi. Keyinroq qayta urinib koʻring yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring. Sabab: {reason}",
  "error.voice.live.startFailedNoReason":
    "Jonli ovoz ishga tushmadi. Keyinroq qayta urinib koʻring yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring.",
  "error.voice.live.hostFailed":
    "Server jonli ovozni ishga tushira olmadi. Agar unda OpenBot ning eski versiyasi ishlayotgan boʻlsa, egasidan oʻsha kompyuterda OpenBot ni yangilashini soʻrang, soʻng qayta urinib koʻring. Yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring.",
  "error.voice.live.signIn": "Jonli ovozdan foydalanish uchun ChatGPT hisobingiz bilan Codex ga kiring.",
  "error.voice.live.chooseAccount": "OpenAI ushbu ChatGPT hisobini rad etdi. Boshqasini tanlang yoki qayta kiring.",
  "error.voice.live.unavailable":
    "OpenAI jonli ovozni ishga tushira olmadi. Bunga ChatGPT hisobi yoki OpenAI dagi muammo sabab boʻlishi mumkin. Keyinroq qayta urinib koʻring yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring.",
  "error.voice.live.refused":
    "OpenAI jonli ovozni ishga tushirishni rad etdi. Keyinroq qayta urinib koʻring yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring.",
  "error.voice.live.signInRefused":
    "Jonli ovoz Codex ga kirishni qabul qilmadi. Codex ga qayta kiring va ChatGPT tarifingizda ovoz borligini tekshiring yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring.",
  "error.voice.live.limited":
    "Jonli ovoz cheklovga yetdi. Keyinroq qayta urinib koʻring yoki ovoz bilan gaplashish uchun Sozlamalar boʻlimida jonli ovozni oʻchiring.",
  "error.voice.live.off": "Codex jonli ovozi oʻchirilgan. Uni Sozlamalar → Ovoz boʻlimida yoqing.",
  "error.voice.layered.off": "Tezkor ovoz oʻchirilgan. Uni Sozlamalar → Ovoz boʻlimida yoqing.",
  "error.voice.layered.noModel":
    "Tezkor ovoz faqat Claude, GPT va Gemini agentlari bilan ishlaydi. Bu agentning provayderi ulanganini tekshiring.",
  "error.voice.geminiLive.off": "Gemini jonli ovozi oʻchirilgan. Uni Sozlamalar → Ovoz boʻlimida yoqing.",
  "error.voice.geminiLive.serverKeyRequired":
    "Ushbu serverda Gemini API kaliti yoʻq. Uni server egasi yoki admin Server sozlamalari → Agent standartlari boʻlimida qoʻshadi.",
  "error.voice.geminiLive.serverKeyRejected":
    "Google ushbu serverning Gemini API kalitini qabul qilmadi. Uni server egasi yoki admin Server sozlamalari → Agent standartlari boʻlimida oʻzgartiradi.",
  "error.voice.geminiLive.unavailable": "Ushbu Gemini API kaliti Gemini 4 Live dan foydalana olmaydi.",
  "error.voice.geminiLive.failed": "Gemini jonli ovozi ishga tushmadi: {reason}",
  "error.voice.geminiLive.badAnswer": "Google OpenBot oʻqiy olmaydigan javob yubordi. Qayta urinib koʻring.",
  "error.voice.geminiLive.connectionLost":
    "Gemini jonli ovozi aloqani yoʻqotdi. Uni qayta ishga tushirish uchun mikrofonni yoqing.",
  "error.voice.server.routeOff": "Ovoz serveri buning uchun sozlanmagan. Sozlamalar → Ovoz boʻlimini tekshiring.",
  "error.voice.server.keyRefused": "{host} API kalitni rad etdi.",
  "error.voice.server.invalidAnswer": "{host} OpenAI ga mos javob yubormadi.",
  "error.voice.server.invalidAudio":
    "{host} OpenBot ijro eta olmaydigan audio yubordi. WAV yuboradigan serverdan foydalaning.",
  "error.voice.server.tooLarge": "{host} dan kelgan javob juda katta.",
  "error.voice.server.modelUnsupported":
    "{host} {model} bilan matnga oʻgira olmaydi. Sozlamalar → Ovoz boʻlimida ovoz serveri uchun boshqa diktovka modelini tanlang.",
  "error.voice.server.speechModelUnsupported":
    "{host} {model} bilan javoblarni ovoz chiqarib oʻqiy olmaydi. Sozlamalar → Ovoz boʻlimida ovoz serveri uchun boshqa ovozli javoblar modelini tanlang.",
  "error.voice.server.noModels":
    "{host} da diktovka yoki ovozli javoblar uchun modellar roʻyxati yoʻq. Manzilni tekshiring.",
  "error.voice.server.httpsRequired":
    "iOS {host} ga http:// ulanishlariga ruxsat bermaydi. https:// manzilidan foydalaning.",
  "error.voice.host.preparing":
    "Server nutqni tanish modelini yuklab olmoqda. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.voice.host.notSetUp":
    "Ushbu serverda nutqni tanish sozlanmagan. Egasidan uni Sozlamalar → Ovoz boʻlimida sozlashini soʻrang.",
  "error.voice.host.invalidRecording": "Yozuv yaroqsiz. Qayta yozib oling.",
  "error.voice.host.tooLong": "Yozuv juda uzun. 2 daqiqa yoki undan kamroq gapiring.",
} as const satisfies PartialTranslation<typeof source>;
