import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/import";

export const messages = {
  "error.import.manifestNotJson": "{manifest} yaroqli JSON emas.",
  "error.import.notAgentExport": "{manifest} OpenBot agent eksporti emas.",
  "error.import.newerExportSkill":
    "Bu eksport yangiroq eksport koʻnikmasi bilan yaratilgan. OpenBot ni yangilang va qayta urinib koʻring.",
  "error.import.noAgents": "Eksportda agentlar yoʻq.",
  "error.import.tooManyAgents": "Eksportda {limit} tadan ortiq agent bor.",
  "error.import.tooManyChannels": "Eksportda {limit} tadan ortiq kanal bor.",
  "error.import.channelSkipped":
    "{name}: bu kanalning birorta agenti eksportda boʻlmagani uchun kanal oʻtkazib yuborildi.",
  "error.import.membersLeftOut": "{name}: ushbu eksportda agent boʻlmagan aʼzolar qoldirildi.",
  "error.import.leadNotMember": "{name}: yetakchi aʼzo emas, shuning uchun kanalning yetakchisi yoʻq.",
  "error.import.routineLimit": "{name}: faqat dastlabki {limit} ta muntazam vazifa import qilinadi.",
  "error.import.routineInvalid":
    "{name}: “{routine}” muntazam vazifasi nomi, matni yoki jadvali yaroqsiz boʻlgani uchun oʻtkazib yuborildi.",
  "error.import.memoriesSkipped": {
    one: "{name}: {count} ta xotira boʻsh yoki {limit} belgidan uzun boʻlgani uchun oʻtkazib yuborildi.",
    other: "{name}: {count} ta xotira boʻsh yoki {limit} belgidan uzun boʻlgani uchun oʻtkazib yuborildi.",
  },
  "error.import.memoryLimit": "{name}: faqat dastlabki {limit} ta xotira import qilinadi.",
  "error.import.memoryInclusionReset":
    "{name}: OpenBot har bir chatda qaysi xotiralar ishlatilishini tiklay olmadi, shuning uchun ularni qayta tanladi.",
  "error.import.manifestMissing": "Eksportda {manifest} boʻlishi kerak.",
  "error.import.skillFolderMissing": "{name}: {skill} koʻnikma jildida SKILL.md yoʻq.",
  "error.import.avatarSkipped":
    "{name}: avatar 512 KB dan kichik PNG, JPEG yoki WebP emasligi uchun oʻtkazib yuborildi.",
  "error.import.exportClosed": "Eksport endi ochiq emas. Uni qayta tanlang.",
  "error.import.agentNotInExport": "Tanlovda eksportda mavjud boʻlmagan agent koʻrsatilgan.",
  "error.import.channelNotInExport": "Tanlovda eksportda mavjud boʻlmagan kanal koʻrsatilgan.",
  "error.import.serverAgentLimit": "Serverda koʻpi bilan {limit} ta agent boʻlishi mumkin.",
  "error.import.exportChanged": "Eksport tekshirilganidan keyin oʻzgargan. Uni qayta tanlang.",
  "error.import.noMembersImported": "Uning birorta agenti import qilinmadi.",
  "error.import.leadNotImported": "{name}: uning yetakchisi import qilinmadi, shuning uchun yetakchisi yoʻq.",
  "error.import.routineSkipped": "{name}: “{routine}” muntazam vazifasi oʻtkazib yuborildi. {reason}",
  "error.import.fileRenamed": "{name}: {file} allaqachon mavjud, shuning uchun bu nusxa {saved} nomi bilan saqlandi.",
  "error.import.fileSkipped": "{name}: {file} fayli oʻtkazib yuborildi. {reason}",
  "error.import.chooseZip": ".zip faylni tanlang.",
  "error.import.unsafeFile": "Eksportda xavfli fayl bor: {name}",
  "error.import.tooManyFiles": "Eksportda {limit} ta yoki undan kam fayl boʻlishi kerak.",
  "error.import.diskSpace":
    "{name}: uning fayllari uchun {size} GB boʻsh disk joyi kerak, hozir {free} GB boʻsh. Joy boʻshating, soʻng agentni qayta import qiling.",
  "error.import.remoteExpandedTooLarge": "Eksport ochilganda 500 MB va {limit} fayldan kam boʻlishi kerak.",
  "error.import.zipInvalid":
    "Tanlangan fayl yaroqli .zip emas. Agar Grok Bot uni hali saqlayotgan boʻlsa, kuting va qayta tanlang.",
  "error.import.entryDamaged": "Eksportdagi fayl shikastlangan.",
  "error.import.foldersSkipped": {
    one: ".git va node_modules jildlaridagi {count} ta fayl qoldirildi. Vosita uni qayta yaratishi mumkin.",
    other: ".git va node_modules jildlaridagi {count} ta fayl qoldirildi. Vosita ularni qayta yaratishi mumkin.",
  },
  "error.import.fullPathsSkipped": {
    one: "{count} ta fayl nomi toʻliq kompyuter yoʻli boʻlgani uchun qoldirildi.",
    other: "{count} ta fayl nomi toʻliq kompyuter yoʻli boʻlgani uchun qoldirildi.",
  },
  "error.import.fullPathSkillsSkipped": {
    one: "{name}: {count} ta koʻnikma jild nomi toʻliq kompyuter yoʻli boʻlgani uchun qoldirildi.",
    other: "{name}: {count} ta koʻnikma jild nomi toʻliq kompyuter yoʻli boʻlgani uchun qoldirildi.",
  },
  "error.import.agentsWithoutItems": {
    one: "Eksportda {count} ta agentda koʻnikmalar va muntazam vazifalar yoʻq ({names}). Agar ularda boʻlgan boʻlsa, yangi eksport yarating va oʻsha faylni import qiling. Har bir import agentning yangi nusxasini qoʻshadi.",
    other:
      "Eksportda {count} ta agentda koʻnikmalar va muntazam vazifalar yoʻq ({names}). Agar ularda boʻlgan boʻlsa, yangi eksport yarating va oʻsha faylni import qiling. Har bir import agentning yangi nusxasini qoʻshadi.",
  },
  "error.import.unlistedSkillsSkipped": {
    one: "Eksportda koʻrsatilmagani uchun {count} ta koʻnikma qoldirildi (agentlar: {names}). Uni olish uchun yangi eksport yarating va oʻsha faylni import qiling.",
    other:
      "Eksportda koʻrsatilmagani uchun {count} ta koʻnikma qoldirildi (agentlar: {names}). Ularni olish uchun yangi eksport yarating va oʻsha faylni import qiling.",
  },
  "error.import.onlyFullPaths":
    "Eksportdagi barcha fayl nomlari toʻliq kompyuter yoʻllari boʻlgani uchun hech narsani import qilib boʻlmaydi. Eksportni OpenBot eksport agenti bilan qayta yarating.",
  "error.import.transferChannelThreadsLeftOut": "{name} tarmoqlari koʻchirilmaydi. Uning asosiy chati koʻchiriladi.",
  "error.import.transferFoldersLeftOut":
    "node_modules, .venv va .git kabi jildlar ish maydoni fayllaridan qoldiriladi.",
  "error.import.empty": "Eksport boʻsh.",
  "error.import.remoteZipTooLarge":
    "Qoʻshilgan serverga import qilish uchun eksport 100 MB dan kichik .zip boʻlishi kerak.",
  "error.import.hostBusy": "Server boshqa eksportlarni oʻqimoqda. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.import.uploadDiskSpace":
    "Eksport uchun serverda {size} GB boʻsh disk joyi kerak, hozir {free} GB boʻsh. Serverda joy boʻshating, soʻng eksportni qayta tanlang.",
  "error.import.remoteZipTooLargeOldHost":
    "Bu server 100 MB gacha boʻlgan eksportni qabul qiladi. Kattaroq eksportni import qilish uchun serverda OpenBot ni yangilang.",
  "error.import.skillKept":
    "{name}: serverda “{skill}” koʻnikmasi allaqachon mavjud, shuning uchun agent undan foydalanadi. Uni yangilash uchun maʼmurdan soʻrang.",
  "error.import.skillRenamed":
    "{name}: “{skill}” koʻnikmasi nomi boshqa koʻnikma nomiga juda oʻxshash, shuning uchun u “{renamed}” nomi bilan saqlandi.",
  "error.import.hermesNoProfiles":
    "Bu jildda Hermes profillari yoʻq. config.yaml yoki SOUL.md joylashgan Hermes jildini tanlang.",
  "error.import.hermesClosed": "Hermes profillari endi ochiq emas. Ularni qayta oʻqing.",
  "error.import.hermesProfileMissing": "Tanlovda oʻqilmagan Hermes profili koʻrsatilgan.",
  "error.import.hermesSoulLong":
    "{name}: SOUL.md {limit} belgidan uzun, shuning uchun koʻrsatmalarda uning boshlanishi saqlanadi. Toʻliq fayl imported/hermes/SOUL.md da joylashgan.",
  "error.import.hermesSkillSkipped": "{name}: “{skill}” koʻnikmasi oʻtkazib yuborildi. {reason}",
  "error.import.hermesSkillCodeAdded":
    "Unda profillar oʻqilganda boʻlmagan kod bor. Ruxsat berish uchun ularni qayta oʻqing.",
  "error.import.hermesLinkNotSaved":
    "{name}: OpenBot bu profildan qaysi agent kelganini saqlay olmadi, shuning uchun keyingi import uni yangi agent sifatida qoʻshadi.",
  "error.import.transferRemoteTooLarge":
    "Qoʻshilgan server uchun koʻchirish fayli 100 MB dan kichik boʻlishi kerak. Eksportda “Ish maydoni fayllari” bandini tanlamang yoki kamroq agent eksport qiling.",
  "error.import.transferNotFile": "Bu fayl OpenBot koʻchirish fayli emas.",
  "error.import.transferNewer":
    "Bu fayl OpenBot ning yangiroq versiyasida yaratilgan. OpenBot ni yangilang va qayta urinib koʻring.",
  "error.import.transferEmpty": "Faylda agentlar va sozlamalar yoʻq.",
  "error.import.transferTooLarge":
    "Koʻchirish fayli 2 GB va 50 000 fayldan kam boʻlishi kerak. Eksportda “Ish maydoni fayllari” bandini tanlamang yoki kamroq agent eksport qiling.",
  "error.import.transferOverLimit":
    "Koʻchirish fayli 64 GB va 500 000 fayldan kam boʻlishi kerak. Eksportda “Ish maydoni fayllari” bandini tanlamang yoki kamroq agent eksport qiling.",
  "error.import.transferHostUpdate":
    "Bu server 2 GB va 50 000 fayldan kam koʻchirish fayllarini qabul qiladi. Kattaroq fayl yuborish uchun serverni yangilang.",
  "error.import.transferCopyHistoryUnavailable":
    "Bu serverlardan biri chat tarixini nusxalay olmaydi. Unda OpenBot ni yangilang yoki eksportda “Chat tarixi” bandini tanlamang.",
  "error.import.transferMessagesHostUpdate":
    "Bu serverda chat va kanal xabarlarini import qila olmaydigan eski OpenBot versiyasi ishlamoqda. Ularni saqlash uchun bu faylni import qilishdan oldin serverni yangilang.",
  "error.import.transferAgentInvalid": "Fayldagi {number}-agent yaroqsiz, shuning uchun oʻtkazib yuborildi.",
  "error.import.transferSettingsInvalid": "Fayldagi ilova sozlamalari yaroqsiz, shuning uchun import qilinmadi.",
  "error.import.transferModelMissing":
    "{name}: “{model}” modeli bu yerda hali mavjud emas, shuning uchun agent standart modeldan foydalanadi. Provayder tayyor boʻlganda modelni qayta tanlang.",
  "error.import.transferModelWaits":
    "{name}: agent oʻzining “{model}” modelini saqlab qoladi. Agentdan foydalanish uchun {provider} ni ulang.",
  "error.import.transferAgentSettingSkipped": "{name}: agent sozlamasi qoʻllanmadi. {reason}",
  "error.import.transferChannelInstructionsCut":
    "{name}: kanal koʻrsatmalarining faqat dastlabki {limit} belgisi faylda, chunki yangi kanalda {limit} belgi boʻlishi mumkin.",
  "error.import.transferSettingSkipped": "{name} import qilinmadi. {reason}",
  "error.import.transferRoutineModelMissing":
    "{name}: “{routine}” muntazam vazifasining “{model}” modeli bu yerda hali mavjud emas, shuning uchun u agent modelidan foydalanadi.",
  "error.import.transferRunsSkipped": "{name}: “{routine}” muntazam vazifasining bajarilish tarixi import qilinmadi.",
  "error.import.transferSharedSkillsSkipped": "Umumiy koʻnikmalarni oʻqib boʻlmadi, shuning uchun ular faylda yoʻq.",
  "error.import.transferThreadModelMissing":
    "{name}: “{thread}” tarmogʻining “{model}” modeli bu yerda hali mavjud emas, shuning uchun tarmoq agent modelidan foydalanadi.",
  "error.import.transferSharedSkillsNotAdded": "Fayldagi umumiy koʻnikmalarni bu serverga qoʻshib boʻlmadi.",
  "error.import.transferMemberPreferencesSkipped": {
    one: "{count} ta aʼzoning tanlovlarini saqlab boʻlmadi.",
    other: "{count} ta aʼzoning tanlovlarini saqlab boʻlmadi.",
  },
  "error.import.transferSharedSkillExists":
    "Bu nomli va boshqa fayllarga ega umumiy koʻnikma ushbu serverda allaqachon bor.",
  "error.import.transferServerPreferencesSkipped": {
    one: "Fayldagi {count} ta server afzalligi bu yerda yaroqsiz, shuning uchun import qilinmadi.",
    other: "Fayldagi {count} ta server afzalligi bu yerda yaroqsiz, shuning uchun import qilinmadi.",
  },
  "error.import.transferRoutineFlowSkipped": "Import muntazam vazifa oqimini qoldirdi. {reason}",
  "error.import.transferCustomAgentCommand":
    "{name}: maxsus agentlar buyruq bajargani uchun import qilinmaydi. “{command}” buyrugʻini tekshiring va agentni Sozlamalarda qayta qoʻshing.",
  "error.import.transferOlderSkillLimit":
    "OpenBot ning eski versiyasi har bir agentning faqat dastlabki {limit} ta koʻnikmasini import qiladi.",
  "error.import.transferSkillLimit":
    "{name}: {total} ta koʻnikmasidan faqat dastlabki {limit} tasi faylda, chunki agentda {limit} ta koʻnikma boʻlishi mumkin.",
  "error.import.transferFilesGone": {
    one: "Eksport davomida {count} ta fayl oʻchirilgan, shuning uchun u faylda yoʻq.",
    other: "Eksport davomida {count} ta fayl oʻchirilgan, shuning uchun ular faylda yoʻq.",
  },
  "error.import.transferFileBusy":
    "“{item}” dan boshqa dastur foydalanmoqda, shuning uchun eksport uni oʻqiy olmaydi. Oʻsha dasturni yoping, soʻng qayta urinib koʻring.",
  "error.import.transferFileNoAccess":
    "OpenBot da “{item}” ni oʻqish uchun ruxsat yoʻq. Ruxsatlarni oʻzgartiring, soʻng qayta urinib koʻring.",
  "error.import.transferFilePathLong":
    "“{item}” yoʻli juda uzun, shuning uchun eksport uni oʻqiy olmaydi. Yoʻlni qisqartirish uchun uni koʻchiring yoki nomini oʻzgartiring, soʻng qayta urinib koʻring.",
  "error.import.transferFileUnreadable":
    "Eksport “{item}” ni oʻqiy olmaydi. Undan foydalanayotgan dasturlarni yoping yoki uni bu jilddan koʻchiring, soʻng qayta urinib koʻring.",
  "error.import.transferProviderKey": "{name}: Sozlamalarda uning API kalitini qayta kiriting.",
  "error.import.transferAgentEnv": "{name}: Sozlamalarda {names} qiymatlarini qayta kiriting.",
  "error.import.transferMcpValues":
    "{name}: MCP serveri oʻchirilgan holda qoʻshildi. Uning buyrugʻini tekshiring, qiymatlari va toʻliq manzilini qayta kiriting hamda Marketplace, Ilovalar boʻlimida yoqing.",
  "error.import.transferMcpSignIn":
    "{name}: ilova oʻchirilgan holda qoʻshildi. Uni qayta ulang va Marketplace, Ilovalar boʻlimida yoqing.",
  "error.import.transferValuesCleared":
    "{name}: maxfiy maʼlumot saqlashi mumkin boʻlgan qiymatlar uning argumentlari yoki manzilidan olib tashlandi. Ularni Sozlamalarda qayta kiriting.",
  "error.import.transferSharedKept": {
    one: "Umumiy jilddagi {count} ta fayl bu yerda allaqachon mavjud, shuning uchun oʻz holicha qoldirildi.",
    other: "Umumiy jilddagi {count} ta fayl bu yerda allaqachon mavjud, shuning uchun oʻz holicha qoldirildi.",
  },
  "error.import.transferPartSkipped":
    "Faylning baʼzi qismlarini import qilib boʻlmadi. Boshqa qismlari bu serverda, shuning uchun faylni qayta import qilmang.",
  "error.import.transferChannelInvalid": "Fayldagi {number}-kanal yaroqsiz, shuning uchun oʻtkazib yuborildi.",
  "error.import.transferChannelLimit": "Faylda faqat dastlabki {limit} ta kanal bor.",
  "error.import.transferWorkflowInvalid": "Fayldagi ish jarayoni yaroqsiz, shuning uchun oʻtkazib yuborildi.",
  "error.import.transferRoutineWebhook":
    "{name}: “{routine}” muntazam vazifasida yangi webhook manzili bor. Uni oching, yangi maxfiy kalit yarating va ikkalasini yuboruvchiga bering.",
  "error.import.transferWorkflowWebhook":
    "{name}: ish jarayoni uchun yangi webhook manzili kerak. Uni oching, manzilni qayta yarating va yuboruvchiga bering.",
  "error.import.transferWorkflowConnection":
    "{name}: Slack, Discord yoki Telegram ni bu yerda ulaganingizdan soʻng ish jarayonining ulanishini qayta tanlang.",
  "error.import.transferWorkflowNewer":
    "{name}: baʼzi qadamlar uchun OpenBot ning yangiroq versiyasi kerak. Ular qulflangan qaydlar sifatida saqlanadi.",
  "error.import.transferWorkflowNewerSettings":
    "{name}: baʼzi sozlamalar uchun OpenBot ning yangiroq versiyasi kerak. Ish jarayonini oching va uning qadamlarini koʻrib chiqing.",
  "error.import.transferWorkflowPaused":
    "Import qilingan ish jarayonlari toʻxtatib qoʻyilgan. Har birini tekshiring, soʻng davom ettiring.",
  "error.import.transferHistorySkipped": "{name}: fayldagi chat tarixi yaroqsiz, shuning uchun import qilinmadi.",
  "error.import.transferChatsSkipped": {
    one: "{name}: {count} ta chat import qilinmadi.",
    other: "{name}: {count} ta chat import qilinmadi.",
  },
  "error.import.transferMessagesMissing":
    "{name}: baʼzi xabarlar faylda yoʻq yoki ularni oʻqib boʻlmaydi. Boshqa xabarlar import qilinadi. Asl nusxani hali oʻchirmang.",
  "error.import.transferMessagesTooLarge":
    "{name}: baʼzi xabarlar koʻchirish uchun juda katta, shuning uchun ular faylda yoʻq.",
  "error.import.transferLocalScripts":
    "{name}: bu agent uchun “Mahalliy skriptlar” yoqilgan edi. Faylga ishonsangiz, uni agent sozlamalarida qayta yoqing.",
  "error.import.transferAgentNewChats":
    "{name}: bu agent uchun “Agent yangi chatlar boshlaydi” yoqilgan edi. Faylga ishonsangiz, uni agent sozlamalarida qayta yoqing.",
  "error.import.transferAlwaysAllow":
    "{name}: boshqa kompyuterda bu agentga doimiy ruxsat bergansiz. Bu yerda siz yana ruxsat bermaguningizcha avval soʻraydi.",
  "error.import.transferFolders": {
    one: "{name}: u ish maydonidan tashqaridagi {count} ta jilddan foydalangan. Uni agent sozlamalaridagi Jildlar boʻlimida qayta qoʻshing.",
    other:
      "{name}: u ish maydonidan tashqaridagi {count} ta jilddan foydalangan. Ularni agent sozlamalaridagi Jildlar boʻlimida qayta qoʻshing.",
  },
  "error.import.transferPartsClosed": "Server bilan uzatish toʻxtadi. Qayta urinib koʻring.",
  "error.import.transferPartInvalid": "Koʻchirish faylining bir qismi toʻgʻri yetib kelmadi. Qayta urinib koʻring.",
  "error.import.transferStalled":
    "Server javob bermagani uchun yuklash toʻxtadi. Aloqani tekshiring va qayta urinib koʻring.",
  "error.import.transferStepFailed": "Bu server uni saqlamadi.",
  "error.import.transferNoSpace": "Serverda bu koʻchirish fayli uchun yetarli boʻsh disk joyi yoʻq.",
  "error.import.transferDiskFull":
    "Serverda koʻchirish fayli uchun yetarli boʻsh disk joyi yoʻq. Serverda joy boʻshating, soʻng qayta urinib koʻring.",
  "error.import.transferQuotaReached":
    "Server xotira limitiga yetdi, shuning uchun koʻchirish faylini saqlay olmaydi. Serverda joy boʻshating, soʻng qayta urinib koʻring.",
  "error.import.transferStillPreparing":
    "Server hali faylni tayyorlamoqda. Bir necha daqiqa kuting, soʻng xuddi shu tanlovlar bilan qayta urinib koʻring.",
} as const satisfies PartialTranslation<typeof source>;
