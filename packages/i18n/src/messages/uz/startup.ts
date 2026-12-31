import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/startup";

export const messages = {
  "startup.failedTitle": "OpenBot ishga tushmadi",
  "startup.failedBody":
    "{message}\n\nMahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi. Tiklash bosqichlari uchun nosozliklarni bartaraf etish qoʻllanmasiga qarang.",
  "startup.damagedDataBody":
    "Ushbu kompyuterdagi OpenBot maʼlumotlari shikastlangan va OpenBot ularni ocha olmaydi. Mahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.\n\nOpenBot maʼlumotlar jildini oʻchirmang. Qayta urinishdan oldin uning nusxasini oling. Agar OpenBot bir necha urinishdan keyin ham ochilmasa, tiklash oynasi koʻrsatiladi. U yerda diagnostikani eksport qilib, hisobotingiz bilan birga yuborishingiz mumkin.",
  "startup.archiveChangedTitle": "OpenBot fayllari oʻzgartirildi",
  "startup.archiveChangedBody":
    "Boshqa dastur OpenBotʼning app.asar faylini oʻzgartirdi. OpenBot hozir ishlayapti, ammo undan chiqqaningizdan keyin qayta ochilmaydi.\n\nOpenBotʼni tuzatish uchun uni qayta oʻrnating. Mahalliy maʼlumotlaringiz saqlanib qoladi.",
  "startup.archiveChangedDownload": "OpenBotʼni yuklab olish",
  "startup.filesDamagedBody":
    "Baʼzi OpenBot fayllari shikastlangan yoki yetishmayapti.\n\nOpenBotʼni tuzatish uchun uni qayta oʻrnating. Mahalliy maʼlumotlaringiz saqlanib qoladi.",
  "startup.newerDataUpdatingTitle": "OpenBot yangilanmoqda",
  "startup.newerDataUpdatingBody":
    "Maʼlumotlaringiz OpenBotʼning yangiroq versiyasi tomonidan saqlangan. OpenBot eng soʻnggi versiyani oʻrnatadi va qayta ochiladi.\n\nMahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.",
  "startup.newerDataTitle": "Eng soʻnggi OpenBotʼni oʻrnating",
  "startup.newerDataBody":
    "Maʼlumotlaringiz OpenBotʼning yangiroq versiyasi tomonidan saqlangan va bu versiya ({version}) ularni ocha olmaydi. Maʼlumotlaringizni ochish uchun eng soʻnggi versiyani oʻrnating.\n\nMahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.",
  "startup.newerDataDownload": "OpenBotʼni yuklab olish",
  "startup.newerDataGuide": "Qoʻllanmani ochish",
  "startup.newerDataQuit": "Chiqish",
  "startup.newerDataLoopTitle": "Eng soʻnggi OpenBot ochilmadi",
  "startup.newerDataLoopBody":
    "Maʼlumotlaringiz OpenBotʼning yangiroq versiyasi tomonidan saqlangan va bu versiya ({version}) ularni ocha olmaydi. OpenBot {loopVersion} ketma-ket bir necha marta ochilmasdan toʻxtagani uchun qayta oʻrnatilmadi.\n\n{loopVersion} dan yangiroq versiya chiqqanda uni oʻrnating. Yordam olish uchun qoʻllanmani oching.\n\nMahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.",
  "startup.missingDataTitle": "OpenBot agentlaringiz va chatlaringizni topa olmadi",
  "startup.missingDataBody":
    "Ushbu kompyuterda OpenBotʼdan avval foydalanilgandagi agent jildlari mavjud, ammo OpenBot maʼlumotlar fayli yoʻq. Davom etsangiz, OpenBot agentlarsiz va chatlarsiz ishga tushadi. Agent jildlari saqlanib qoladi.\n\nAgar zaxira nusxangiz boʻlsa, avval OpenBotʼdan chiqing va OpenBot maʼlumotlar jildini tiklang.",
  "startup.missingDataStart": "Boʻsh boshlash",
  "startup.newerDataReleases": "Versiyalarni koʻrsatish",
  "startup.windowBlockedTitle": "OpenBot oʻz oynasini ocha olmadi",
  "startup.windowBlockedBody":
    "Ushbu kompyuterdagi xavfsizlik dasturi OpenBot oynasini bloklagan boʻlishi mumkin. OpenBotʼning eng soʻnggi versiyasini oʻrnating va qayta ishga tushiring. Agar OpenBot baribir ochilmasa, xavfsizlik dasturingizda OpenBot.exe faylini ishonchli ilova sifatida qoʻshing. Windows Securityʼdagi Smart App Controlʼda buning uchun sozlama yoʻq.\n\nMahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.",
  "startup.windowBlockedUpdatingBody":
    "Ushbu kompyuterdagi xavfsizlik dasturi OpenBot oynasini bloklagan boʻlishi mumkin. OpenBot eng soʻnggi versiyani oʻrnatadi va qayta ochiladi.\n\nMahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.",
  "startup.recoveryWindowTitle": "OpenBotʼni tiklash",
  "startup.recoveryTitle": "OpenBot ochilmadi",
  "startup.recoveryBody": {
    one: "OpenBot {version} ochilishidan oldin ketma-ket {count} marta toʻxtadi. Mahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.",
    other:
      "OpenBot {version} ochilishidan oldin ketma-ket {count} marta toʻxtadi. Mahalliy maʼlumotlaringiz tozalanmadi va ustidan yozilmadi.",
  },
  "startup.recoveryHint":
    "Qayta urinib koʻring yoki oxirgi marta ochilgan versiyani oʻrnating. Yordam olish uchun diagnostikani eksport qiling va faylni hisobotingiz bilan yuboring.",
  "startup.recoveryHintLatest":
    "OpenBot maʼlumotlaringizni ocha oladigan oldingi versiyani topmadi. Qayta urinib koʻring yoki eng soʻnggi versiyani oʻrnating. Yordam olish uchun diagnostikani eksport qiling va faylni hisobotingiz bilan yuboring.",
  "startup.recoveryHintDamagedData":
    "Ushbu kompyuterdagi OpenBot maʼlumotlari shikastlangan. OpenBotʼning boshqa versiyasi ham ularni ocha olmaydi. Maʼlumotlar jildini oʻchirmang: uni oching va nusxasini oling. Soʻng diagnostikani eksport qiling va faylni hisobotingiz bilan yuboring.",
  "startup.recoveryRetry": "Qayta urinish",
  "startup.recoveryPreviousVersion": "Oldingi versiyani yuklab olish",
  "startup.recoveryLatestVersion": "Eng soʻnggi versiyani yuklab olish",
  "startup.recoveryExportDiagnostics": "Diagnostikani eksport qilish",
  "startup.recoveryOpenDataFolder": "Maʼlumotlar jildini ochish",
  "startup.recoveryQuit": "Chiqish",
  "startup.recoveryDiagnosticsSaved": "Diagnostika fayli saqlandi.",
  "startup.recoveryActionFailed": "OpenBot bu amalni bajara olmadi.",
  "startup.databaseTitle": "Maʼlumotlaringiz tayyorlanmoqda",
  "startup.databaseBody": "Tugagach, OpenBot oʻzi ochiladi.",
  "startup.databaseReading": "Maʼlumotlaringiz oʻqilmoqda",
  "startup.databaseReadAmount": "{total} dan {read}",
  "startup.databaseUpdating": "Maʼlumotlaringiz ushbu versiya uchun yangilanmoqda",
  "startup.databaseChecking": "Maʼlumotlaringiz shikastlanishga tekshirilmoqda",
} as const satisfies PartialTranslation<typeof source>;
