import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/provider";

export const messages = {
  "status.provider.downloadStopped": "Yuklab olish toʻxtatildi. Qayta urinib koʻring.",
  "status.provider.downloadFailed": "Yuklab olib boʻlmadi. Qayta urinib koʻring.",
  "status.provider.updateWaiting": "Yangilanish joriy javob tugagach boshlanadi.",
  "status.provider.confirmContinue": "Davom etish",
  "status.provider.confirmCancel": "Bekor qilish",
  "status.provider.retryUnreachable": "{provider} oʻz serveriga ulana olmadi. Qayta urinish: {attempt}/{maxAttempts}.",
  "status.provider.retryServerError":
    "{provider} serveri band yoki unda xato bor. Qayta urinish: {attempt}/{maxAttempts}.",
  "status.provider.retryUnreachableAgain": "{provider} oʻz serveriga ulana olmadi va qayta urinmoqda.",
  "status.provider.retryServerErrorAgain": "{provider} serveri band yoki unda xato bor. {provider} qayta urinmoqda.",
  "status.provider.retryNow": "{provider} ga qayta urinilmoqda…",
  "status.provider.retryEmptyAnswer":
    "Model {provider} ga boʻsh javob yubordi. Qayta urinish: {attempt}/{maxAttempts}.",
  "status.provider.retryEmptyAnswerAgain": "Model {provider} ga boʻsh javob yubordi. {provider} qayta urinmoqda.",
  "status.provider.modelRetryUnreachable":
    "{provider} model provayderiga ulana olmadi. Qayta urinmoqda: {attempt}-urinish.",
  "status.provider.modelRetryServerError":
    "Model provayderi band yoki unda xato bor. {provider} qayta urinmoqda: {attempt}-urinish.",
  "status.provider.modelRetryOutOfMemory":
    "Bu chat uchun model serverida xotira yetmay qoldi. {provider} qayta urinmoqda: {attempt}-urinish. Yangi chat kamroq xotira talab qiladi.",
  "status.provider.modelRetryRateLimited":
    "Model provayderi soʻrovlar sonini cheklaydi. {provider} qayta urinmoqda: {attempt}-urinish.",
  "status.provider.endpointRetryNotFound":
    "OpenBot “{provider}” manzili boʻlgan {host} ni topa olmadi. Qayta urinmoqda: {attempt}-urinish.",
  "status.provider.endpointRetryRefused":
    "{host} manzilidagi “{provider}” ulanishni qabul qilmayapti. OpenBot qayta urinmoqda: {attempt}-urinish.",
  "status.provider.endpointRetryCertificate":
    "{host} manzilidagi “{provider}” xavfsizlik sertifikati ishonchli emas. OpenBot qayta urinmoqda: {attempt}-urinish.",
  "status.provider.endpointRetryUnreachable":
    "OpenBot {host} manzilidagi “{provider}” ga ulana olmadi. Qayta urinmoqda: {attempt}-urinish.",
  "status.provider.modelRetryRecovered": "Model provayderi yana javob bermoqda.",
  "status.provider.modelAttemptRetried": "Model tugatmasdan toʻxtadi. {provider} qayta urinib koʻrdi.",
  "status.provider.retryRecovered": "{provider} oʻz serveridan yana javob olmoqda.",
  "status.provider.claudeFastModeNeedsUsageCredits":
    "Claude oddiy tezlikda javob berdi. Claude obunasi bilan tezkor rejim foydalanish kreditlaridan sarflaydi. Ularni Claude hisobingizda yoqing.",
  "status.provider.claudeFastModeNotOnPlan":
    "Claude oddiy tezlikda javob berdi. Claude tarifingiz tezkor rejimni oʻz ichiga olmaydi.",
  "status.provider.claudeFastModeNotFirstParty":
    "Claude oddiy tezlikda javob berdi. Tezkor rejim faqat Anthropic API kaliti yoki Claude obunasi bilan ishlaydi, Bedrock, Vertex, Foundry yoki shlyuz bilan emas.",
  "status.provider.claudeFastModeModelNotAllowed":
    "Claude oddiy tezlikda javob berdi. Bu model hisobingizda tezkor rejimdan foydalana olmaydi.",
  "status.provider.claudeFastModeTurnedOff":
    "Claude oddiy tezlikda javob berdi. Tezkor rejim Claude Code sozlamalarida yoki tashkilotingiz tomonidan oʻchirilgan.",
  "status.provider.claudeFastModeUnavailable":
    "Claude oddiy tezlikda javob berdi. Claude Code bu javob uchun tezkor rejimdan foydalana olmadi.",
  "status.provider.claudeOwnApiKey":
    "Claude Code Anthropic API kalitidan foydalanishga sozlangan. Anthropic har bir soʻrovni Claude tarifingizdan emas, kalitning API kreditidan yechadi. Tarifingizdan foydalanish uchun kalitni Claude Code sozlamalaridan yoki muhit oʻzgaruvchilaridan olib tashlang, soʻng OpenBot ni qayta ishga tushiring.",
  "status.provider.claudeCustomApiHost":
    "Claude Code bu hisob soʻrovlarini Anthropic ga emas, {host} ga yubormoqda. Bu manzil Claude Code sozlamalari yoki muhit oʻzgaruvchilarida oʻrnatilgan.",
  "status.provider.codexAccountShared":
    "Bu {provider} hisobi boshqa qatorda ({account}) ham ulangan, shuning uchun ikkala qator bir xil tarif limitlaridan foydalanadi. Bu yerda boshqa hisobdan foydalanish uchun “Uzish” ni tanlang, brauzeringizda chatgpt.com dan chiqing, soʻng yana “Kirish” ni tanlang.",
  "status.provider.accountRemovesAfterTurn":
    "Ishlayotgan javoblar tugagach, OpenBot bu hisobni oʻchiradi. Shundan soʻng uning agentlari boshqa hisoblardan foydalanadi.",
  "status.provider.usageNoConnection":
    "{provider} ga ulanish yoʻq. OpenBot ishlayotgan kompyuterning internet aloqasi va VPN ulanishini tekshiring.",
  "status.provider.usageRateLimited":
    "{provider} sarfni qanchalik tez-tez oʻqish mumkinligini cheklaydi. OpenBot keyinroq qayta urinadi.",
  "status.provider.usageRefused": "{provider} sarfingizni yuborishni rad etdi. OpenBot keyinroq qayta urinadi.",
} as const satisfies PartialTranslation<typeof source>;
