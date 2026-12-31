import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/link";

export const messages = {
  "mobile.link.connectFailed": "OpenBot ulana olmadi. Qayta urinib koʻring.",
  "mobile.link.invite.signInTitle": "Ushbu serverga qoʻshilish uchun kiring",
  "mobile.link.invite.signInDescription":
    "Kompyuteringizdagi OpenBotʼda QR kodini skanerlang. Shundan soʻng taklifni koʻrib chiqishingiz mumkin.",
  "mobile.link.invite.cancel": "Taklifni bekor qilish",
  "mobile.link.pairing.title": "Ushbu telefonni ulash",
  "mobile.link.pairing.alreadySignedIn":
    "Siz allaqachon tizimga kirgansiz. Boshqa hisobni ulashdan oldin Sozlamalar boʻlimidan chiqing.",
  "mobile.link.pairing.description":
    "Faqat ushbu Mobile Connect havolasini kompyuteringizdan oʻzingiz soʻragan boʻlsangiz davom eting.",
  "mobile.link.pairing.accountService":
    "Ushbu havola OpenBot hisob xizmatiga emas, {origin} manzilidagi hisob xizmatiga ulanadi.",
  "mobile.link.pairing.connect": "Ulash",
  "mobile.link.plugin.title": "Plagin sahifasini ochish",
  "mobile.link.plugin.description": "Ushbu plaginni OpenBot veb-saytida koʻring.",
  "mobile.link.plugin.openFailed": "Plagin sahifasini ochib boʻlmadi.",
  "mobile.link.plugin.view": "Plaginni koʻrish",
  "mobile.link.email.title": "Ushbu xatni kompyuterda oching",
  "mobile.link.email.description":
    "OpenBot hozir ushbu xatni bu telefonda ocha olmaydi. Buning oʻrniga uni brauzerda ochishingiz mumkin.",
  "mobile.link.email.browser": "Brauzerda ochish",
  "mobile.link.email.openFailed": "Xatni brauzerda ochib boʻlmadi.",
  "mobile.link.chat.signInTitle": "Ushbu chatni ochish uchun kiring",
  "mobile.link.chat.signInDescription":
    "Kompyuteringizdagi OpenBotʼda QR kodini skanerlang. Shundan soʻng chat ochiladi.",
  "mobile.link.chat.noServer": "Siz ushbu chatning OpenBot serveri aʼzosi emassiz.",
  "mobile.link.chat.localOnly": "Ushbu havola faqat nusxalangan kompyuterda ishlaydi.",
  "mobile.link.unavailable.title": "Havola mavjud emas",
  "mobile.link.unavailable.description":
    "Ushbu havola notoʻgʻri, endi mavjud emas yoki mobil ilovada qoʻllab-quvvatlanmaydi.",
  "mobile.link.unavailable.home": "Bosh sahifaga oʻtish",
  "mobile.link.template.signInTitle": "Ushbu agentni qoʻshish uchun kiring",
  "mobile.link.template.signInDescription":
    "Kompyuteringizdagi OpenBotʼda QR kodini skanerlang. Shundan soʻng agentni qoʻshishdan oldin koʻrib chiqishingiz mumkin.",
  "mobile.link.template.loading": "Agent yuklanmoqda…",
  "mobile.link.template.creator": "Muallif: {name}",
  "mobile.link.template.section.instructions": "Koʻrsatmalar",
  "mobile.link.template.section.skills": "Koʻnikmalar",
  "mobile.link.template.section.noSkills": "Koʻnikmalar yoʻq.",
  "mobile.link.template.section.routines": "Muntazam vazifalar",
  "mobile.link.template.section.noRoutines": "Muntazam vazifalar yoʻq.",
  "mobile.link.template.skill.local": "Mahalliy koʻnikma (faqat SKILL.md)",
  "mobile.link.template.skill.marketplace": "Marketplace koʻnikmasi, {version}-versiya",
  "mobile.link.template.server.title": "Serverga qoʻshish",
  "mobile.link.template.server.footer": "Faqat siz egasi yoki maʼmuri boʻlgan serverlar roʻyxatga kiritiladi.",
  "mobile.link.template.server.updateRequired":
    "Ulashilgan agentlarni qoʻshish uchun ushbu serverda OpenBotʼni yangilang.",
  "mobile.link.template.server.none": "Ulashilgan agentni qoʻshish uchun server egasi yoki maʼmuri boʻlishingiz kerak.",
  "mobile.link.template.install.action": "Agent qoʻshish",
  "mobile.link.template.install.pending": "Qoʻshilmoqda…",
  "mobile.link.template.install.failed": "Agentni qoʻshib boʻlmadi.",
  "mobile.link.template.notFound.title": "Agent topilmadi",
  "mobile.link.template.notFound.description":
    "Ushbu ulashilgan agent mavjud emas yoki muallifi uni nashrdan olib tashlagan.",
  "mobile.link.template.error.title": "Agentni yuklab boʻlmadi",
  "mobile.link.template.error.loadFailed": "Ulashilgan agentni oʻqib boʻlmadi. Qayta urinib koʻring.",
  "mobile.link.template.error.unsupported":
    "Ushbu server ulashilgan agentlarni qoʻsha olmaydi. Server ishlayotgan kompyuterda OpenBotʼni yangilang.",
  "mobile.link.mcpInstall.signInTitle": "Ushbu MCP serverini qoʻshish uchun kiring",
  "mobile.link.mcpInstall.signInDescription":
    "Kompyuteringizdagi OpenBotʼda QR kodini skanerlang. Shundan soʻng MCP serverini qoʻshishdan oldin koʻrib chiqishingiz mumkin.",
  "mobile.link.mcpInstall.description": "Tashqi havola {url} manzilidagi {name} MCP serverini qoʻshishni soʻramoqda.",
  "mobile.link.mcpInstall.notSaved":
    "Tafsilotlarni tekshirib, keyingi sahifada Qoʻshish tugmasini bosmaguningizcha OpenBot hech narsani saqlamaydi. Faqat ushbu havolaga ishonsangiz davom eting.",
  "mobile.link.mcpInstall.server.title": "Serverga qoʻshish",
  "mobile.link.mcpInstall.server.footer":
    "Faqat siz MCP serverlarini boshqara oladigan serverlar roʻyxatga kiritiladi.",
  "mobile.link.mcpInstall.server.none":
    "Serverlaringizga MCP serverlarini qoʻsha olmaysiz. Egasidan yoki maʼmuridan soʻrang yoxud serverda OpenBotʼni yangilang.",
  "mobile.link.mcpInstall.refused.title": "Ushbu MCP serverini qoʻshib boʻlmadi",
  "mobile.link.mcpInstall.refused.config": "Ushbu havola shikastlangan yoki OpenBot oʻqiy olmaydigan formatda.",
  "mobile.link.mcpInstall.refused.name": "Ushbu havolada toʻgʻri server nomi yoʻq.",
  "mobile.link.mcpInstall.refused.stdio":
    "Ushbu havola buyruq ishga tushirishni soʻramoqda. Havolalar faqat masofaviy (HTTP) MCP serverlarini qoʻsha oladi. Buyruq qoʻshish uchun serverni server sozlamalarida qoʻlda qoʻshing.",
  "mobile.link.mcpInstall.refused.transport":
    "Ushbu havola SSE transportidan foydalanadi. Havolalar faqat Streamable HTTPʼdan foydalanadigan MCP serverlarini qoʻsha oladi.",
  "mobile.link.mcpInstall.refused.credentials":
    "Ushbu havolada sarlavhalar yoki muhit qiymatlari, masalan kalitlar mavjud. OpenBot ularni havoladan qabul qilmaydi. Serverni qoʻlda qoʻshing.",
  "mobile.link.mcpInstall.refused.url": "Ushbu havolada toʻgʻri http yoki https server manzili yoʻq.",
} as const satisfies PartialTranslation<typeof source>;
