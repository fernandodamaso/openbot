import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/marketplace";

export const messages = {
  "marketplace.category.coding": "Dasturlash",
  "marketplace.category.design": "Dizayn",
  "marketplace.category.dataAnalytics": "Maʼlumotlar va tahlil",
  "marketplace.category.documents": "Hujjatlar",
  "marketplace.category.productivity": "Samaradorlik",
  "marketplace.category.research": "Tadqiqot",
  "marketplace.category.automation": "Avtomatlashtirish",
  "marketplace.category.other": "Boshqa",
  "marketplace.loadFailed": "Marketplace yuklanmadi.",
  "marketplace.loading.skills": "Koʻnikmalar yuklanmoqda",
  "marketplace.loading.agents": "Agentlar yuklanmoqda",
  "marketplace.noMatch.skills": "Bu qidiruvga mos koʻnikma topilmadi.",
  "marketplace.noMatch.agents": "Bu qidiruvga mos agent topilmadi.",
  "marketplace.loadMore": "Yana yuklash",
  "marketplace.version": "Versiya {version}",

  "marketplace.title": "Marketplace",
  "marketplace.kinds": "Marketplace kontent turlari",
  "marketplace.tab.agents": "Agentlar",
  "marketplace.tab.skills": "Koʻnikmalar",
  "marketplace.description.apps": "Agentlaringiz ishlaydigan vositalar va xizmatlarni ulang.",
  "marketplace.description.agents": "Oʻz yoʻriqnomalari va koʻnikmalariga ega tayyor agentlar.",
  "marketplace.description.skills": "Agentga biror vazifa yoki vositani oʻrgatuvchi yoʻriqnomalar.",

  "marketplace.plugins.missing": "Bu plagin OpenBot katalogida mavjud emas.",

  "marketplace.agents.loadingDetail": "Agent tafsilotlari yuklanmoqda…",
  "marketplace.agents.skills": "Koʻnikmalar",
  "marketplace.agents.routines": "Muntazam vazifalar",
  "marketplace.agents.routineInactive": "Faol emas",
  "marketplace.agents.by": "muallif: {name}",
  "marketplace.agents.routineCount": { one: "{count} ta muntazam vazifa", other: "{count} ta muntazam vazifa" },
  "marketplace.agents.yours": "Agentlaringiz",
  "marketplace.agents.all": "Barcha agentlar",
  "marketplace.agents.missing": "Bu agent Marketplace da mavjud emas.",
  "marketplace.agents.trust.reviewed":
    "Boshqa OpenBot foydalanuvchisi yaratgan. OpenBot uni eʼlon qilinishidan oldin tekshirgan.",
  "marketplace.agents.trust.reviewedBeforeAdd":
    "Boshqa OpenBot foydalanuvchisi yaratgan. OpenBot uni eʼlon qilinishidan oldin tekshirgan. Qoʻshilgach, sizning nomingizdan harakat qilishi mumkin.",
  "marketplace.agents.trust.pending": "OpenBot tekshirishidan oldin muallifi tomonidan ulashilgan.",
  "marketplace.agents.trust.pendingBeforeAdd":
    "OpenBot tekshirishidan oldin muallifi tomonidan ulashilgan. Qoʻshilgach, sizning nomingizdan harakat qilishi mumkin.",
  "marketplace.agents.source.pending": "Hali tekshirilmagan",

  "marketplace.skill.loading": "Koʻnikma yuklanmoqda",
  "marketplace.try.readFailed": "OpenBot bu agentning koʻnikmalarini oʻqiy olmadi. Qayta urinib koʻring.",
  "marketplace.try.enable": "Sinab koʻrish uchun agent sozlamalarida bu koʻnikmani yoqing.",
  "marketplace.try.repair": "Sinab koʻrish uchun agent sozlamalarida bu koʻnikmani tiklang.",
  "marketplace.try.update": "Ushbu versiyani sinab koʻrish uchun bu koʻnikmani yangilang.",
  "marketplace.try.composerUnavailable": "Agent xabar kiritish maydoni mavjud emas.",

  "marketplace.open": "{name} ni ochish",
  "marketplace.tab.apps": "Ilovalar",
  "marketplace.crumbs.label": "Joylashuv",
  "marketplace.search.label": "Marketplace da qidirish",
  "marketplace.search.placeholder": "Qidirish",
  "marketplace.installs": { one: "{installs} marta oʻrnatilgan", other: "{installs} marta oʻrnatilgan" },
  "marketplace.filter.clear": "Filtrlarni tozalash",
  "marketplace.noMatch.apps": "Bu qidiruvga mos ilova topilmadi.",
  "marketplace.noMatch.filters": "Filtrlarga hech narsa mos kelmadi.",
  "marketplace.noMatch.showAgents": { one: "{count} ta agentni koʻrsatish", other: "{count} ta agentni koʻrsatish" },
  "marketplace.noMatch.showApps": { one: "{count} ta ilovani koʻrsatish", other: "{count} ta ilovani koʻrsatish" },
  "marketplace.noMatch.showSkills": {
    one: "{count} ta koʻnikmani koʻrsatish",
    other: "{count} ta koʻnikmani koʻrsatish",
  },
  "marketplace.empty.agents": "Marketplace da hali agentlar yoʻq.",
  "marketplace.empty.apps": "Marketplace da hali ilovalar yoʻq.",
  "marketplace.empty.skills": "Marketplace da hali koʻnikmalar yoʻq.",
  "marketplace.properties.creator": "Yaratuvchi",
  "marketplace.properties.category": "Turkum",
  "marketplace.properties.version": "Versiya",
  "marketplace.properties.updated": "Yangilangan",
  "marketplace.properties.installs": "Oʻrnatishlar",

  "marketplace.agent.add": "Qoʻshish",
  "marketplace.agent.addNamed": "{name} ni qoʻshish",
  "marketplace.agent.addAgent": "Agent qoʻshish",
  "marketplace.agent.added": "Qoʻshildi",
  "marketplace.agent.updateAvailable": "Yangilanish mavjud",
  "marketplace.agent.update": "Yangilash",
  "marketplace.agent.openChat": "Chatni ochish",

  "marketplace.agentUpdate.title": "{name} yangilansinmi?",
  "marketplace.agentUpdate.body": {
    one: "{count} ta koʻnikmada mahalliy oʻzgarishlar bor. Almashtirish ni tanlamasangiz, u oʻz holicha qoladi.",
    other: "{count} ta koʻnikmada mahalliy oʻzgarishlar bor. Almashtirish ni tanlamasangiz, ular oʻz holicha qoladi.",
  },
  "marketplace.agentUpdate.listLabel": "Mahalliy oʻzgarishlari bor koʻnikmalar",
  "marketplace.agentUpdate.keep": "Oʻzgarishlaringiz saqlanib qoladi",
  "marketplace.agentUpdate.lost": "Oʻzgarishlaringiz yoʻqoladi",
  "marketplace.agentUpdate.choiceLabel": "{name} ni saqlab qolish yoki almashtirish",
  "marketplace.agentUpdate.keepOption": "Saqlab qolish",
  "marketplace.agentUpdate.replace": "Almashtirish",
  "marketplace.agentUpdate.others": {
    one: "Yana {count} ta koʻnikma ham yangilanadi.",
    other: "Yana {count} ta koʻnikma ham yangilanadi.",
  },
  "marketplace.agentUpdate.confirm": "Agentni yangilash",

  "marketplace.app.connect": "Ulash",
  "marketplace.app.reconnect": "Qayta ulash",
  "marketplace.app.connectNamed": "{name} ni ulash",
  "marketplace.app.reconnectNamed": "{name} ni qayta ulash",
  "marketplace.app.addAgent": "Agent qoʻshish",
  "marketplace.app.addAgentNamed": "{name} uchun agent qoʻshish",
  "marketplace.app.connected": "Ulangan",
  "marketplace.app.attention": "Eʼtibor talab qiladi",
  "marketplace.app.partialTitle": "{name} toʻliq oʻrnatilmagan",
  "marketplace.app.partialDescription":
    "Uning baʼzi ilovalari yoki koʻnikmalari oʻrnatilmagan. Qayta ulash ularni oʻrnatadi.",
  "marketplace.app.pausedTitle": "{name} oʻchirilgan",
  "marketplace.app.pausedDescription": "Agentlar {name} vositalarini olmaydi. Qayta ulash uni yoqadi.",
  "marketplace.app.notConnected": "Ulanmagan",
  "marketplace.app.paused": "Toʻxtatilgan",
  "marketplace.app.custom": "MCP server",
  "marketplace.app.githubTagline": "Repozitoriylar, masalalar va pull-requestlar",
  "marketplace.app.onePasswordTagline": "Siz ulashgan loginlar bilan saytlarga kirish",
  "marketplace.app.slackTagline": "Slack dagi eslatmalar va shaxsiy xabarlar",
  "marketplace.app.discordTagline": "Discord dagi eslatmalar va shaxsiy xabarlar",
  "marketplace.app.telegramTagline": "Telegram dagi guruhlar va shaxsiy chatlar",
  "marketplace.app.whatsappTagline": "WhatsApp dagi oʻz chatingiz va siz ruxsat bergan kishilar",
  "marketplace.app.bitwardenTagline": "Ulashilgan jilddagi loginlar bilan saytlarga kirish",
  "marketplace.app.protonPassTagline": "Ulashilgan ombordagi loginlar bilan saytlarga kirish",
  "marketplace.xApp.title": "X",
  "marketplace.xApp.tagline": "X dagi postga @openbot_ bilan javob bering va agent ishni bajaradi",
  "marketplace.xApp.description":
    "X bu serverga X deb nomlangan bitta agentni qoʻshadi. X da istalgan postga javob yozing va nima kerakligini aytib @openbot_ ni belgilang: qisqacha mazmun tuzish, tarjima qilish, javob qoralamasini yozish, qayd saqlash yoki eslatma qoʻyish. Chrome uchun OpenBot kengaytmasi postni oʻqib, X agentiga yuboradi, X esa javobingizni odatdagidek joylaydi. Javob OpenBot dagi X chatida kutib turadi. X agenti X da hech qachon post joylamaydi, layk bosmaydi, obuna boʻlmaydi yoki xabar yubormaydi.",
  "marketplace.xApp.developer": "OpenBot",
  "marketplace.xApp.notSetUp": "Sozlanmagan",
  "marketplace.xApp.setUp": "Sozlash",
  "marketplace.xApp.howTitle": "Bu qanday ishlaydi",
  "marketplace.xApp.howReplyTitle": "X da javob yozing.",
  "marketplace.xApp.howReply":
    "Istalgan postga javob yozing va nima kerakligini koʻrsatib @openbot_ ni belgilang, masalan, “@openbot_ buni qisqacha tushuntir”.",
  "marketplace.xApp.howSendTitle": "Kengaytma uni yuboradi.",
  "marketplace.xApp.howSend":
    "Chrome uchun OpenBot postni va undan yuqoridagi postlarni oʻqiydi hamda X agentiga yuboradi. X javobingizni odatdagidek joylaydi.",
  "marketplace.xApp.howWorkTitle": "X ishni bajaradi.",
  "marketplace.xApp.howWork": "Javob OpenBot dagi X chatida kutib turadi. OpenBot dan hech narsa X da koʻrinmaydi.",
  "marketplace.xApp.agentTitle": "Agent",
  "marketplace.xApp.agentDescription": "X siz X dan yuborgan har bir postga oʻz chatida javob beradi.",
  "marketplace.xApp.extensionTitle": "Chrome da",
  "marketplace.xApp.extensionDescription": "X faqat Chrome uchun OpenBot kengaytmasi orqali ishlaydi.",
  "marketplace.xApp.extensionName": "OpenBot for Chrome",
  "marketplace.xApp.extensionNote":
    "Uning yon panelini oching va ushbu serverga kiring. U faqat @openbot_ bilan javob berganingizda postni oʻqiydi.",
  "marketplace.xApp.getExtension": "Kengaytmani olish",
  "marketplace.xApp.stepExtension": "Kengaytma",
  "marketplace.xApp.stepAgent": "Agent",
  "marketplace.xApp.next": "Keyingi",
  "marketplace.xApp.extensionStepTitle": "OpenBot ni Chrome ga qoʻshing",
  "marketplace.xApp.extensionStepDescription":
    "Kengaytma siz @openbot_ bilan javob yozganingizda X dagi postni oʻqiydi va ushbu serverga yuboradi.",
  "marketplace.xApp.extensionStepStore": "Chrome Web Store da OpenBot sahifasini oching",
  "marketplace.xApp.extensionStepAdd": "Chrome ga qoʻshish tugmasini bosing",
  "marketplace.xApp.extensionStepSignIn": "OpenBot yon panelini oching va ushbu serverga kiring",
  "marketplace.xApp.agentStepTitle": "X agentini qoʻshing",
  "marketplace.xApp.agentStepDescription":
    "X siz X dan yuboradigan postlarni oladi. OpenBot uni ushbu serverga qoʻshadi.",
  "marketplace.xApp.agentDoesReceive": "X da @openbot_ bilan javob yozgan har bir postingizni oladi",
  "marketplace.xApp.agentDoesWork":
    "Qisqacha mazmun tuzadi, tarjima qiladi, javob qoralamalarini yozadi, qaydlar saqlaydi va eslatmalar qoʻyadi",
  "marketplace.xApp.agentDoesNoPost": "X da hech qachon post joylamaydi: javob uning chatida kutib turadi",
  "marketplace.xApp.addAgent": "Agent qoʻshish",
  "marketplace.xApp.doneTitle": "X tayyor",
  "marketplace.xApp.doneDescription":
    "X dagi postga javob yozing va @openbot_ ni belgilang. Javob X chatida kutib turadi.",
  "marketplace.app.onePasswordCategory": "Login va hisob maʼlumotlarini boshqarish",
  "marketplace.app.yourApps": "Ilovalaringiz",
  "marketplace.app.off": "Oʻchiq",
  "marketplace.app.addCustom": "Maxsus qoʻshish",
  "marketplace.app.server": "Server",
  "marketplace.app.command": "Buyruq",
  "marketplace.app.address": "Manzil",
  "marketplace.app.disconnect.title": "{name} ni uzish",
  "marketplace.app.disconnect.description":
    "{name} va uning koʻnikmalarini bu kompyuterdan oʻchiradi. Keyinroq uni qayta ulashingiz mumkin.",
  "marketplace.app.disconnect.action": "Uzish",
  "marketplace.app.remove.title": "Serverni oʻchirish",
  "marketplace.app.remove.description":
    "Agentlaringiz endi bu serverdan foydalana olmaydi. Uning sozlamalari oʻchiriladi.",
  "marketplace.app.remove.action": "Oʻchirish",
  "marketplace.app.remove.confirmTitle": "{name} oʻchirilsinmi?",
  "marketplace.app.remove.keep": "Saqlab qolish",
  "marketplace.app.replace.title": "{server} almashtirilsinmi?",
  "marketplace.app.replace.description":
    "Sizda allaqachon {server} nomli server bor, ammo u {name} emas. Uni {name} bilan almashtirasizmi? Uning manzili va saqlangan kalitlari oʻchiriladi.",
  "marketplace.app.replace.action": "Almashtirish",
  "marketplace.app.connection": "Ulanish",
  "marketplace.app.access.use": "Foydalana oladi",
  "marketplace.app.access.noAgents": "Agentlar yoʻq",
  "marketplace.app.access.agentsOf": "{name} dan foydalana oladigan agentlar",
  "marketplace.app.access.chooseAgents": "{name}: {summary}. Agentlarni tanlang",
  "marketplace.app.access.discardDescription":
    "{name} dan foydalana oladigan agentlarga kiritgan oʻzgarishlaringiz yoʻqoladi.",
  "marketplace.app.access.level": "{role} ning {name} ga kirish huquqi",
  "marketplace.app.setup.account": "Brauzerda {name} hisobingiz bilan kiring.",
  "marketplace.app.setup.key": "{name} hisobingizdan API kaliti kerak.",
  "marketplace.app.setup.keySaved": "{field} {host} xostida saqlandi.",
  "marketplace.app.account.removeDescription": "OpenBot ushbu hisobning {host} xostidagi kirish maʼlumotini oʻchiradi.",
  "marketplace.app.account.nameTaken": "Boshqa hisobda allaqachon {name} nomi bor. Boshqa nom tanlang.",
  "marketplace.app.setup.desktop": "{address} manzilidagi {name} ish stoli ilovasida ishlaydi.",
  "marketplace.app.setup.desktopConnected": "{address} ga ulandi.",
  "marketplace.app.setup.open": "Kirish yoki kalit talab qilinmaydi.",
  "marketplace.app.blocked.update":
    "{host} ilovalarni ulay olmaydigan eskiroq OpenBot versiyasida ishlamoqda. {host} dagi OpenBot ni yangilang yoki egasidan yangilashni soʻrang.",
  "marketplace.app.blocked.member":
    "U yerda ilovalarni faqat {host} egasi yoki administratori ulay oladi. Ulardan biridan {name} ni ulashni yoki aʼzolar ilova ulay olishi uchun {host} dagi OpenBot ni yangilashni soʻrang.",
  "marketplace.app.blocked.mac": "{name} faqat OpenBot ishlayotgan Mac kompyuterida ishlaydi.",
  "marketplace.app.connectAgain": "Qayta ulash",
  "marketplace.app.automation.askOnInstall": "Oʻrnatishda macOS dan kirish ruxsatini soʻrash",
  "marketplace.app.automation.title": "Apple ilovalariga kirish",
  "marketplace.app.automation.description":
    "macOS har bir ilova uchun bittadan soʻrov koʻrsatadi. Yopiq ilova bir lahzaga ochilib, soʻng yopiladi.",
  "marketplace.app.automation.request": "Kirish ruxsatini soʻrash",
  "marketplace.app.automation.allowed": "OpenBot endi barcha Apple ilovalarini boshqara oladi.",
  "marketplace.app.automation.refused":
    "macOS {apps} uchun kirish ruxsatini bermadi. Tizim sozlamalari › Maxfiylik va xavfsizlik › Avtomatlashtirish boʻlimida OpenBot ga ruxsat bering.",
  "marketplace.app.automation.failed": "OpenBot macOS dan {apps} haqida soʻray olmadi. Qayta urinib koʻring.",
  "marketplace.app.automation.app.calendar": "Calendar",
  "marketplace.app.automation.app.contacts": "Contacts",
  "marketplace.app.automation.app.mail": "Mail",
  "marketplace.app.automation.app.notes": "Notes",
  "marketplace.app.automation.app.reminders": "Reminders",
  "marketplace.app.automation.app.messages": "Messages",
  "marketplace.app.automation.app.safari": "Safari",
  "marketplace.app.signInTitle": "{name} ga qayta kiring",
  "marketplace.app.signInDescription":
    "{name} saqlangan kirish maʼlumotini rad etdi. Qayta kirmaguningizcha agentlaringiz undan foydalana olmaydi.",

  "marketplace.plugin.aave.tagline": "Aave maʼlumotlari va tranzaksiyalari",
  "marketplace.plugin.aave.description":
    "Aave foydalanuvchilarga jonli Aave V3 va V4 bozorlarini oʻrganish, hamyon pozitsiyalari va DAO boshqaruvini koʻrib chiqish, kreditlash amallarini simulyatsiya qilish hamda nokastodial tranzaksiyalarni tayyorlashga yordam beradi. Har bir tranzaksiya imzolanmagan holda qaytariladi: plagin bozorlarni oʻqiydi va chaqiruvni tayyorlaydi, hamyon esa foydalanuvchida qoladi.",
  "marketplace.plugin.aave.app":
    "Bitta MCP server orqali jonli V3 va V4 bozorlari, hamyon pozitsiyalari, DAO boshqaruvi va tayyorlangan tranzaksiyalar.",
  "marketplace.plugin.aave.prompt.stablecoinYield":
    "Hozir Aave boʻylab steyblkoinlardan eng koʻp daromadni qayerda olish mumkin?",
  "marketplace.plugin.aave.prompt.usdcRates":
    "Hozir Ethereum dagi Aave V3 yoki V4 dan qaysi biri USDC uchun koʻproq toʻlaydi?",
  "marketplace.plugin.aave.prompt.healthFactor":
    "0x0a42b2f3a0d54157dbd7cc346335a4f1909fc02c manzilining sogʻliq koeffitsiyenti qancha va u likvidatsiyadan qanchalik uzoq?",
  "marketplace.plugin.t3Code.tagline": "T3 Code tarmoqlarini boshlash va kuzatish",
  "marketplace.plugin.t3Code.description":
    "Agentlarga loyihalaringizda T3 Code tarmoqlarini boshlash, ularni kutish va natijalarini oʻqish imkonini bering. OpenBot nima qila olishini T3 Code hal qiladi: Faqat oʻqish, Nazorat ostida yoki Toʻliq kirish.",
  "marketplace.plugin.t3Code.app": "T3 Code muhitining tarmoqlari, loyihalari va modellari.",
  "marketplace.plugin.t3Code.prompt.launch": "Loyihamda muvaffaqiyatsiz testni tuzatadigan T3 Code tarmogʻini boshla.",
  "marketplace.plugin.t3Code.prompt.wait": "T3 Code tarmoqlarim tugashini kut va qaysilariga javob kerakligini ayt.",
  "marketplace.plugin.t3Code.prompt.list": "Hozir qaysi T3 Code tarmoqlari ishlayapti?",
  "marketplace.t3Code.steps": "Bosqichlar",
  "marketplace.t3Code.step.where": "Qayerda ishlaydi",
  "marketplace.t3Code.step.signIn": "Kirish",
  "marketplace.t3Code.step.agents": "Agentlar",
  "marketplace.t3Code.where.title": "T3 Code qayerda ishlaydi?",
  "marketplace.t3Code.where.description": "OpenBot oʻsha T3 Code ning MCP serveriga ulanadi.",
  "marketplace.t3Code.where.choice": "T3 Code qayerda ishlaydi",
  "marketplace.t3Code.where.here": "Bu kompyuter",
  "marketplace.t3Code.where.server": "{name} serveri",
  "marketplace.t3Code.where.found": "Topildi",
  "marketplace.t3Code.where.looking": "Qidirilmoqda",
  "marketplace.t3Code.where.notRunning": "Ishlamayapti",
  "marketplace.t3Code.where.foundHint": "{address} · versiya {version}",
  "marketplace.t3Code.where.notRunningHint": "Bu yerda foydalanish uchun ushbu kompyuterda T3 Code ni oching.",
  "marketplace.t3Code.where.notRunningServerHint": "U yerda foydalanish uchun {name} da T3 Code ni ishga tushiring.",
  "marketplace.t3Code.where.other": "Boshqa kompyuter",
  "marketplace.t3Code.where.otherHint":
    "T3 Code › Settings › Sharing & access boʻlimidagi MCP URL manzilidan foydalaning.",
  "marketplace.t3Code.where.address": "MCP URL",
  "marketplace.t3Code.where.invalid": "T3 Code koʻrsatgan MCP URL manzilini joylashtiring.",
  "marketplace.t3Code.where.notSecure":
    "Kirish uchun https manzili kerak. T3 Code da T3 Connect ni yoqing va uning MCP URL manzilidan foydalaning.",
  "marketplace.t3Code.agents.title": "T3 Code dan foydalanadigan agentlarni tanlang",
  "marketplace.t3Code.agents.description":
    "T3 Code vositalarini faqat shu agentlar oladi. Buni keyinroq ushbu sahifada oʻzgartirishingiz mumkin.",
  "marketplace.t3Code.agents.label": "T3 Code dan foydalana oladigan agentlar",
  "marketplace.plugin.canva.tagline": "Dizaynlar, resurslar va eksportlar",
  "marketplace.plugin.canva.description":
    "Canva foydalanuvchilarga soʻzlar orqali dizaynlar yaratish va tahrirlash, oʻz dizayn kutubxonasini qidirish, resurslarni yuklash va tartiblash, kanalga kerakli formatda eksport qilish hamda ish joyida izoh qoldirish imkonini beradi. Har bir foydalanuvchi oʻz Canva hisobiga kiradi va agent oʻsha hisob qila oladigan ishlarni bajara oladi.",
  "marketplace.plugin.canva.app":
    "Bitta MCP server orqali dizayn yaratish va tahrirlash, kutubxonada qidirish, resurslar va brendni boshqarish, eksport va izohlar.",
  "marketplace.plugin.canva.prompt.recentDesign": "Menga eng oxirgi tahrirlangan Canva dizaynimni koʻrsat.",
  "marketplace.plugin.canva.prompt.socialResize":
    "Taqdimot posterimni Instagram uchun oʻlchamini oʻzgartir va ikkalasini PNG formatida eksport qil.",
  "marketplace.plugin.canva.prompt.deckFromNotes":
    "Ushbu reliz qaydlarini olti slayddan iborat Canva taqdimotiga aylantir.",
  "marketplace.plugin.linear.tagline": "Masalalar va loyiha saralash",
  "marketplace.plugin.linear.description":
    "Linear agentlarga tayinlangan masalalar roʻyxatini koʻrish, beklogni saralash, holatlarni yangilash va kirilgan hisob tegishli ish maydonida yangi masalalar qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Linear hisobiga kiradi.",
  "marketplace.plugin.linear.app":
    "Brauzer orqali kiriladigan Linear MCP serveri orqali masalalarni qidirish, saralash, holatlarni yangilash va yaratish.",
  "marketplace.plugin.linear.prompt.myWeek": "Bu hafta menga nimalar tayinlangan?",
  "marketplace.plugin.linear.prompt.backlog":
    "Beklogni sarala: qaysi masalalar eskirgan, bloklangan yoki masʼul shaxssiz qolgan?",
  "marketplace.plugin.linear.prompt.newIssue":
    "Sinxronlash navbatidagi uzilish boʻyicha qayta takrorlash qadamlari bilan masala yarat.",
  "marketplace.plugin.notion.tagline": "Hujjatlar va bilimlar bazasi",
  "marketplace.plugin.notion.description":
    "Notion agentlarga sahifalarni oʻqish va yozish, ish maydonida qidirish hamda uchrashuv qaydlari va texnik topshiriqlarni jamoa ishlayotgan joyda saqlash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Notion hisobiga kiradi.",
  "marketplace.plugin.notion.app":
    "Brauzer orqali kiriladigan Notion MCP serveri orqali sahifalarni qidirish, oʻqish, yozish va ish maydonida harakatlanish.",
  "marketplace.plugin.notion.prompt.findSpec":
    "Joriy ishga tushirish spetsifikatsiyasini top va ochiq savollarni umumlashtir.",
  "marketplace.plugin.notion.prompt.meetingNotes":
    "Ushbu bandlarni jamoa maydonimdagi tartibli uchrashuv qaydiga aylantir.",
  "marketplace.plugin.notion.prompt.updateDoc":
    "Yangi xodimlarni moslashtirish hujjatini yangi reliz chek-listi bilan yangila.",
  "marketplace.plugin.cobrain.tagline": "AI agentlaringiz uchun umumiy xotira",
  "marketplace.plugin.cobrain.description":
    "Cobrain — siz ulagan har bir AI oʻqiy va yoza oladigan Markdown xotirasi. Agentlar ishlashdan oldin mijoz yoki loyiha kontekstini yuklaydi, oldingi qaydlar va qarorlarni qidiradi hamda keyingi tarmoq oldingisi tugagan joydan boshlanishi uchun oʻrganganlarini saqlaydi. Har bir foydalanuvchi oʻz Cobrain hisobiga kiradi.",
  "marketplace.plugin.cobrain.app":
    "Bitta MCP server orqali Cobrain xotirangizdagi qaydlarni oʻqish, qidirish va yozish.",
  "marketplace.plugin.cobrain.prompt.startSession":
    "Boshlashimizdan oldin ushbu loyiha uchun Cobrain kontekstimni yukla.",
  "marketplace.plugin.cobrain.prompt.searchDecision":
    "Narxlash boʻyicha nima qaror qilganimizni Cobrain qaydlarimdan qidir.",
  "marketplace.plugin.cobrain.prompt.saveNote":
    "Bugun nima qilganimiz va nimalar qolgani haqida Cobrain da qayd saqla.",
  "marketplace.plugin.honcho.tagline": "AI vositalari boʻylab xotirangiz",
  "marketplace.plugin.honcho.description":
    "Plastic Labs tomonidan yaratilgan Honcho agentlarga siz haqingizda boshqa ulangan AI vositalari ham ulasha oladigan uzoq muddatli xotira beradi. Agentlar oʻrganganlarini saqlaydi, Honcho esa buni tahlil qilib, afzalliklaringiz, maqsadlaringiz va ish uslubingiz modelini tuzadi. Agentlar ish boshlashdan oldin undan savollar soʻraydi. OpenBot agentlari oʻz xotirasini ham saqlaydi; Honcho siz bilan boshqa vositalarga koʻchadigan xotiradir. Agentlar saqlaydigan xabarlar Honcho hisobingizga yuboriladi.",
  "marketplace.plugin.honcho.app":
    "Bitta MCP server orqali Honcho ish maydonlaringizda uzoq muddatli xotirani saqlash va soʻrash.",
  "marketplace.plugin.honcho.prompt.recall":
    "Boshlashimizdan oldin qanday ishlashni yoqtirishim haqida Honcho nima bilishini soʻra.",
  "marketplace.plugin.honcho.prompt.save": "Ushbu tarmoqdagi qarorlarni Honcho ga saqla.",
  "marketplace.plugin.honcho.prompt.preferences":
    "Honcho mening yozish uslubim haqida nima deydi? Ushbu qoralama uchun undan foydalan.",
  "marketplace.plugin.honcho.hint.apiKey": "app.honcho.dev saytida kalit yarating.",
  "marketplace.plugin.hindsight.tagline": "Vaqt oʻtishi bilan oʻrganadigan xotira",
  "marketplace.plugin.hindsight.description":
    "Vectorize tomonidan yaratilgan Hindsight agentlarga Hindsight Cloud da uzoq muddatli xotira beradi. Agentlar faktlar va hodisalarni saqlaydi, ularni maʼno, vaqt va obyekt boʻyicha eslaydi hamda fikriy modellar shakllantirish uchun tahlil qiladi. Xotiralar banklarda saqlanadi va agentlar har bir loyiha yoki kishi uchun bank yaratishi mumkin. OpenBot agentlari oʻz xotirasini ham saqlaydi; Hindsight siz ulagan boshqa AI vositalari ham ulasha oladigan xotiradir. Agentlar saqlagan maʼlumotlar Hindsight Cloud hisobingizga boradi.",
  "marketplace.plugin.hindsight.app":
    "Bitta MCP server orqali Hindsight Cloud banklaringizdagi xotiralarni saqlash, eslash va tahlil qilish.",
  "marketplace.plugin.hindsight.prompt.recall":
    "Boshlashimizdan oldin bu loyiha haqida nima bilishimizni Hindsight dan esla.",
  "marketplace.plugin.hindsight.prompt.retain": "Ushbu tarmoqdagi qarorlar va ochiq savollarni Hindsight da saqla.",
  "marketplace.plugin.hindsight.prompt.reflect":
    "Hindsight xotiralarimni tahlil qil: oʻtgan oydagi ishimda qanday qonuniyatlarni koʻryapsan?",
  "marketplace.plugin.hindsight.hint.apiKey": "Hindsight Cloud ning Connect sahifasida kalit yarating.",
  "marketplace.plugin.figma.tagline": "Dizaynlar va prototiplar",
  "marketplace.plugin.figma.description":
    "Figma agentlarga dizayn fayllarini oʻqish, komponentlar, uslublar va oʻzgaruvchilarni tekshirish hamda muhandislarga ishlab chiqarish spetsifikatsiyalarini topshirish imkonini beradi. U ushbu kompyuterdagi Figma ish stoli ilovasining MCP serveriga ulanadi. Server faqat dizaynlarni oʻqiy oladi; yozish imkoniyati ishlab chiqilmoqda.",
  "marketplace.plugin.figma.app":
    "Figma ish stoli ilovasidagi MCP server orqali dizayn konteksti, metamaʼlumotlar, oʻzgaruvchilar va skrinshotlar. Hozircha faqat oʻqish uchun.",
  "marketplace.plugin.figma.prompt.handoff":
    "Toʻlov faylini topshirishga tayyorla: ekranlar, komponentlar va uslublarni sanab ber.",
  "marketplace.plugin.figma.prompt.audit": "Bu faylni nomuvofiq oraliqlar va ranglardan foydalanish boʻyicha tekshir.",
  "marketplace.plugin.figma.prompt.assets": "Ilova paketi uchun marketing piktogrammalarini 2x oʻlchamda ajratib ol.",
  "marketplace.plugin.paper.tagline": "Paper Desktop dan foydalanadi",
  "marketplace.plugin.paper.description":
    "Paper agentlarga Paper Desktop da ochiq boʻlgan dizayn faylini oʻqish va yozish imkonini beradi: artbordlar, tanlovlar, hisoblangan uslublar, JSX va tokenlarni tekshirish hamda freymlar, matn va uslublarni yaratish yoki oʻzgartirish. Boshlashdan oldin Paper Desktop ni oʻrnating, uni bir marta oching va fayl oching. OpenBot Paper Desktop oʻrnatadigan Paper CLI ni ishga tushiradi. Paper ga kalit kerak emas. Yozish vositalari ochiq faylni oʻzgartiradi, shuning uchun har bir yozishni tasdiqlashdan oldin koʻrib chiqing.",
  "marketplace.plugin.paper.app":
    "Paper CLI uzatadigan mahalliy MCP server orqali ochiq Paper Desktop faylini oʻqiydi va yozadi. Ochiq faylli Paper Desktop kerak.",
  "marketplace.plugin.paper.prompt.implement":
    "Tanlangan Paper freymini kod qoidalarimizga muvofiq ushbu kod bazasida amalga oshir.",
  "marketplace.plugin.paper.prompt.codeToDesign":
    "Ushbu repozitoriydagi uslublardan foydalanib Paper da sozlamalar sahifasini dizayn qil.",
  "marketplace.plugin.paper.prompt.tokens":
    "Ochiq Paper faylidagi dizayn tokenlarini sanab ber va mavzumiz bilan taqqosla.",
  "marketplace.plugin.paperCloud.tagline": "Paper Desktop kerak emas",
  "marketplace.plugin.paperCloud.description":
    "Paper agentlarga Paper dizayn fayllaringizni oʻqish va yozish imkonini beradi: artbordlar, tanlovlar, hisoblangan uslublar, JSX va tokenlarni tekshirish hamda freymlar, matn va uslublarni yaratish yoki oʻzgartirish. Paper hisobingiz bilan kiring. OpenBot masofaviy Paper MCP serveriga ulanadi, shuning uchun hatto agentlaringiz serverda ishlaganda ham Paper Desktop kerak boʻlmaydi. Paper bu serverni erta kirish deb ataydi. Yozish vositalari faylingizni oʻzgartiradi, shuning uchun har bir yozishni tasdiqlashdan oldin koʻrib chiqing.",
  "marketplace.plugin.paperCloud.app":
    "Masofaviy Paper MCP serveri orqali Paper fayllaringizni oʻqiydi va yozadi. Har bir foydalanuvchi oʻz Paper hisobiga kiradi.",
  "marketplace.plugin.paperCloud.prompt.codeToDesign":
    "Ushbu repozitoriydagi uslublardan foydalanib Paper da sozlamalar sahifasini dizayn qil.",
  "marketplace.plugin.paperCloud.prompt.tokens":
    "Paper faylimdagi dizayn tokenlarini sanab ber va mavzumiz bilan taqqosla.",
  "marketplace.plugin.higgsfield.tagline": "AI tasvirlar, videolar va audio",
  "marketplace.plugin.higgsfield.description":
    "Higgsfield agentlarga Seedance, Kling, Veo va MiniMax Hailuo kabi Higgsfield modellari yordamida tasvirlar, videolar, personajlar va audio yaratish, kreditlar balansini tekshirish hamda Asset Library ni koʻrish imkonini beradi. Natijalar foydalanuvchining Higgsfield Assets boʻlimiga saqlanadi. Har bir foydalanuvchi brauzer orqali oʻz Higgsfield hisobiga kiradi. Har bir generatsiya, hatto cheksiz tarifda ham, standart stavkalar boʻyicha oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.higgsfield.app":
    "Brauzer orqali kiriladigan Higgsfield MCP serveri orqali tasvir, video va audio yaratish, personajlar, kreditlar va resurslar.",
  "marketplace.plugin.higgsfield.prompt.credits": "Menda qancha Higgsfield krediti bor?",
  "marketplace.plugin.higgsfield.prompt.productShot":
    "Yogʻoch stol ustidagi sopol krujkaning Higgsfield mahsulot fotosini yarat.",
  "marketplace.plugin.higgsfield.prompt.clip":
    "Quyosh botishidagi toʻlqinlarning 5 soniyalik Higgsfield videosini yarat.",
  "marketplace.plugin.sunra.tagline": "AI tasvirlar, videolar, audio va 3D",
  "marketplace.plugin.sunra.description":
    "Sunra agentlarga GPT Image, Nano Banana, Seedream, FLUX, Seedance, Kling va Veo kabi modellar bilan tasvirlar, videolar, audio va 3D modellar yaratish, kreditlar balansini tekshirish va natijalarni oʻqish imkonini beradi. Natijalar foydalanuvchining Sunra hisobidagi loyihaga tushadi. Har bir foydalanuvchi brauzer orqali oʻz Sunra hisobiga kiradi. Sunra avval har bir generatsiya narxini hisoblaydi va faqat tasdiqlangandan keyin oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.sunra.app":
    "Brauzer orqali kiriladigan Sunra MCP serveri orqali tasvir, video, audio va 3D yaratish, kreditlar va natijalar.",
  "marketplace.plugin.sunra.prompt.balance": "Menda qancha Sunra krediti bor?",
  "marketplace.plugin.sunra.prompt.poster": "Yomgʻirdagi tungi bozorning portret formatidagi Sunra posterini yarat.",
  "marketplace.plugin.sunra.prompt.clip":
    "Daryodagi qogʻoz qayiqning 5 soniyalik Sunra videosini yarat. Avval narxini ayt.",
  "marketplace.plugin.elevenlabs.tagline": "Nutq, ovozlar va ovozli agentlar",
  "marketplace.plugin.elevenlabs.description":
    "ElevenLabs agentlarga matnni nutqqa aylantirish, ovozlar bilan ishlash hamda ElevenLabs ovozli agentlari va ularning suhbatlarini yaratish, sinash va koʻrib chiqish imkonini beradi. Yaratilgan audio qisqa muddatli yuklab olish havolasi sifatida qaytadi. Har bir foydalanuvchi brauzer orqali oʻz ElevenLabs hisobiga kiradi va har bir generatsiya oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.elevenlabs.app":
    "Brauzer orqali kiriladigan ElevenLabs MCP serveri orqali matnni nutqqa aylantirish, ovozlar va ovozli agentlarni boshqarish.",
  "marketplace.plugin.elevenlabs.prompt.speech":
    "Ushbu xatboshini sokin ElevenLabs ovozi bilan oʻqib ber va menga audioni taqdim et.",
  "marketplace.plugin.elevenlabs.prompt.agents":
    "ElevenLabs ovozli agentlarimni va har biri foydalanadigan ovozni sanab ber.",
  "marketplace.plugin.elevenlabs.prompt.conversations":
    "Qoʻllab-quvvatlash ovozli agentimning oxirgi oʻnta suhbatini umumlashtir.",
  "marketplace.plugin.appleApps.tagline": "Mac kompyuteringizda Mail, Calendar va boshqalar",
  "marketplace.plugin.appleApps.description":
    "Apple ilovalari agentlarga ushbu Mac da Mail, Calendar, Contacts, Reminders, Notes, Messages va Safari dan foydalanish imkonini beradi. U faqat macOS da ishlaydi. OpenBot Apple yoki OpenBot yaratmagan hamjamiyat serveri — mcp-icloud ni ishga tushiradi. Server ushbu kompyuterda ilovalarni AppleScript orqali boshqaradi va unga hisob ham, kalit ham kerak emas. Oʻrnatganingizda OpenBot macOS dan ushbu barcha ilovalar uchun bir yoʻla, har bir ilova uchun bittadan soʻrov bilan kirish ruxsatini soʻrashi mumkin. Agar oʻrnatishda soʻralmasa, macOS agent biror ilovadan ilk bor foydalanganda soʻraydi. Buni keyinroq oʻzgartirish uchun Tizim sozlamalari › Maxfiylik va xavfsizlik › Avtomatlashtirish boʻlimini oching. Agentlar elektron pochta va iMessage yuborishi, tadbirlar, kontaktlar va eslatmalarni oʻzgartirishi yoki oʻchirishi mumkin, shuning uchun har bir yozishni tasdiqlashdan oldin koʻrib chiqing. Vositalar oʻqigan maʼlumotlar, masalan xat matni, agentning model provayderiga yuboriladi.",
  "marketplace.plugin.appleApps.app":
    "Mahalliy mcp-icloud serveri orqali Mail, Calendar, Contacts, Reminders, Notes, Messages va Safari. macOS va Avtomatlashtirish ruxsati kerak.",
  "marketplace.plugin.appleApps.prompt.unread": "Apple Mail dagi bugungi oʻqilmagan xatlarimni umumlashtir.",
  "marketplace.plugin.appleApps.prompt.today": "Bugun va ertaga Apple Calendar taqvimimda nimalar bor?",
  "marketplace.plugin.appleApps.prompt.schedule":
    "Loyiha uchrashuvi haqidagi eng oxirgi xatni top va uchrashuvni taqvimimga qoʻsh.",
  "marketplace.plugin.sentry.tagline": "Xatolar va uzilishlarni saralash",
  "marketplace.plugin.sentry.description":
    "Sentry agentlarga yaqindagi xatolarni qidirish, stek izlari va taʼsirlangan relizlarni tekshirish hamda joylashtirishdan keyin nima buzilganini umumlashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Sentry hisobiga kiradi.",
  "marketplace.plugin.sentry.app":
    "Brauzer orqali kiriladigan Sentry MCP serveri orqali xatolarni qidirish, muammolarni tekshirish va reliz holati.",
  "marketplace.plugin.sentry.prompt.newErrors": "Kechagi joylashtirishdan beri qanday yangi xatolar paydo boʻldi?",
  "marketplace.plugin.sentry.prompt.topCrash":
    "Mobil loyihadagi eng koʻp uchraydigan uzilishni va uning ehtimoliy sababini tushuntir.",
  "marketplace.plugin.sentry.prompt.releaseHealth": "Joriy reliz holati oldingisiga nisbatan qanday?",
  "marketplace.plugin.gitlab.tagline": "Masalalar, merge-requestlar va konveyerlar",
  "marketplace.plugin.gitlab.description":
    "GitLab agentlarga GitLab.com da loyihalarni qidirish, masalalarni oʻqish va yaratish, merge-requestlarni koʻrib chiqish va yangilash, repozitoriy fayllari va kommitlarini oʻqish hamda CI konveyerlari va topshiriqlarini tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz GitLab hisobiga kiradi. Agentlar foydalanuvchi bilan bir xil ruxsatlarni oladi: ular kommitlarni yuborishi, masalalar va merge-requestlarni oʻzgartirishi hamda birlashtirishi mumkin. Oʻz serveringizdagi GitLab uchun MCP serverlari sozlamalarida GitLab manzilingiz oxiriga /api/v4/mcp qoʻshib MCP server qoʻshing va u yerda kiring.",
  "marketplace.plugin.gitlab.app":
    "Brauzer orqali kiriladigan GitLab MCP serveri orqali loyihalar, masalalar, merge-requestlar, repozitoriylar va CI konveyerlari.",
  "marketplace.plugin.gitlab.prompt.reviewQueue": "Qaysi merge-requestlar mening tekshiruvimni kutmoqda?",
  "marketplace.plugin.gitlab.prompt.failedPipeline": "Standart tarmoqdagi oxirgi konveyer nega muvaffaqiyatsiz tugadi?",
  "marketplace.plugin.gitlab.prompt.newIssue":
    "Sinxronlash navbatidagi uzilish boʻyicha qayta takrorlash qadamlari bilan masala yarat.",
  "marketplace.plugin.vercel.tagline": "Joylashtirishlar, yigʻish jurnallari va loyihalar",
  "marketplace.plugin.vercel.description":
    "Vercel agentlarga loyihalar va yaqindagi joylashtirishlar roʻyxatini koʻrish, yigʻish va ishlash vaqti jurnallarini oʻqish hamda yigʻish nega muvaffaqiyatsiz tugaganini topish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Vercel hisobiga kiradi va agentlar foydalana oladigan jamoalarni tanlaydi. Oʻsha jamoalarda agentlar foydalanuvchi hisobi bilan bir xil huquqlarni oladi. Ular shuningdek muhit oʻzgaruvchilari, domenlar, DNS yozuvlari va joylashtirishlarni oʻzgartirishi hamda domenlar sotib olishi mumkin.",
  "marketplace.plugin.vercel.app":
    "Brauzer orqali kiriladigan Vercel MCP serveri orqali loyihalar, joylashtirishlar, yigʻish va ishlash jurnallari.",
  "marketplace.plugin.vercel.prompt.failedBuild": "Oxirgi ishlab chiqarish joylashtiruvi nega muvaffaqiyatsiz tugadi?",
  "marketplace.plugin.vercel.prompt.recentDeployments": "Bugungi joylashtirishlar va ularning holatini sanab ber.",
  "marketplace.plugin.vercel.prompt.runtimeErrors":
    "Oxirgi bir soatda qaysi marshrutlarda ishlash vaqti xatolari yuz berdi?",
  "marketplace.plugin.cloudflare.tagline": "Workers, DNS, xotira va jurnallar",
  "marketplace.plugin.cloudflare.description":
    "Cloudflare agentlarga Cloudflare API orqali Workers, DNS yozuvlari, R2, D1 va KV ni koʻrish va boshqarish, Workers jurnallarini soʻrash hamda Cloudflare hujjatlarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Cloudflare hisobiga kiradi. Cloudflare rozilik sahifasida Read only ni tanlang: standart Minimal rejimi agentlarga Workers, jurnallar yoki DNS yozuvlarini koʻrishga ruxsat bermaydi. Yozish ruxsatlari bilan agentlar Workers ni joylashtirishi va oʻchirishi, DNS yozuvlari va boshqa hisob sozlamalarini oʻzgartirishi mumkin.",
  "marketplace.plugin.cloudflare.app":
    "Brauzer orqali kiriladigan Cloudflare API MCP serveri orqali Workers, DNS, xotira va jurnallar.",
  "marketplace.plugin.cloudflare.prompt.workers": "Cloudflare hisobimda qaysi Workers joylashtirilgan?",
  "marketplace.plugin.cloudflare.prompt.errors": "Oxirgi bir soatda qaysi Cloudflare Workers xato yozib qoldirdi?",
  "marketplace.plugin.cloudflare.prompt.dns": "Cloudflare hisobimdagi har bir zonaning DNS yozuvlarini sanab ber.",
  "marketplace.plugin.supabase.tagline": "Maʼlumotlar bazalari, jurnallar va edge-funksiyalar",
  "marketplace.plugin.supabase.description":
    "Supabase agentlarga loyihalar roʻyxatini koʻrish, SQL ishga tushirish, jadval sxemalari va jurnallarni oʻqish, xavfsizlik va unumdorlik tavsiyalarini tekshirish, edge-funksiyalar va tarmoqlarni boshqarish hamda Supabase hujjatlarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Supabase hisobiga kiradi va tashkilotni tanlaydi. Agentlar toʻliq kirish huquqini oladi: ular maʼlumotlarni oʻzgartiradigan yoki oʻchiradigan SQL ni ishga tushirishi, migratsiyalarni qoʻllashi, edge-funksiyalarni joylashtirishi hamda loyihalar yaratishi yoki toʻxtatishi mumkin.",
  "marketplace.plugin.supabase.app":
    "Brauzer orqali kiriladigan Supabase MCP serveri orqali maʼlumotlar bazalari, jurnallar va edge-funksiyalar.",
  "marketplace.plugin.supabase.prompt.projects": "Supabase tashkilotimda qaysi loyihalar bor?",
  "marketplace.plugin.supabase.prompt.tables": "Supabase maʼlumotlar bazamdagi jadvallar va ustunlarni sanab ber.",
  "marketplace.plugin.supabase.prompt.errors": "Oxirgi bir soatda Supabase loyiham qanday xatolarni yozib qoldirdi?",
  "marketplace.plugin.context7.tagline": "Dolzarb kutubxona hujjatlari",
  "marketplace.plugin.context7.description":
    "Context7 kutubxonalar va freymvorklar uchun dolzarb hujjatlar va API maʼlumotnomalarini yuklaydi, shunda javoblar loyihada haqiqatda ishlayotgan versiyaga mos keladi. Unga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.context7.app":
    "Kirish talab qilinmaydigan Context7 MCP serveri orqali dolzarb kutubxona hujjatlarini qidirish.",
  "marketplace.plugin.context7.prompt.apiCheck":
    "Bu freymvorkda virtualizatsiya qilingan roʻyxatlar uchun joriy API qanday?",
  "marketplace.plugin.context7.prompt.migrate": "Bu marshrutizatorning v2 va v3 versiyalari orasida nimalar oʻzgardi?",
  "marketplace.plugin.context7.prompt.example": "Autentifikatsiyalangan fayl yuklash uchun dolzarb misol koʻrsat.",
  "marketplace.plugin.stripe.tagline": "Toʻlovlar va hisob-kitobni koʻrib chiqish",
  "marketplace.plugin.stripe.description":
    "Stripe agentlarga kirilgan foydalanuvchi kira oladigan hisobda toʻlovlar, mijozlar va hisob-fakturalarni tekshirish hamda toʻlov havolalari qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Stripe hisobiga kiradi.",
  "marketplace.plugin.stripe.app":
    "Brauzer orqali kiriladigan Stripe MCP serveri orqali toʻlovlar, mijozlar va hisob-fakturalarni qidirish.",
  "marketplace.plugin.stripe.prompt.payment": "Ushbu toʻlovni tekshir va nega amalga oshmaganini tushuntir.",
  "marketplace.plugin.stripe.prompt.customer":
    "Ushbu mijozning hisob-fakturalari va toʻlanmagan qoldigʻini umumlashtir.",
  "marketplace.plugin.stripe.prompt.link": "Oyiga 49 boʻlgan Pro tarifi uchun toʻlov havolasi qoralamasini tayyorla.",
  "marketplace.plugin.revenuecat.tagline": "Obunalar, mahsulotlar va toʻlov oynalari",
  "marketplace.plugin.revenuecat.description":
    "RevenueCat agentlarga ilova ichidagi obunalaringiz sozlamalarini oʻqish va oʻzgartirish imkonini beradi: ilovalar, mahsulotlar, huquqlar, takliflar, paketlar, toʻlov oynalari va tajribalar. Agentlar shuningdek mijozlar va ularning xaridlarini tekshirishi, grafiklar va metrikalarni oʻqishi mumkin. RevenueCat maxfiy API kaliti bitta Authorization sarlavhasiga joylashtiriladi. Kalit bitta loyihaga tegishli boʻladi. Faqat oʻqish kaliti bilan agentlar faqat oʻqiy oladi. Yozish kaliti bilan agentlar mahsulotlarni App Store tekshiruviga yuborishi, mijozlarga huquqlar berishi hamda paketlar, maqsadlash qoidalari va vebxuklarni oʻchirishi mumkin.",
  "marketplace.plugin.revenuecat.app":
    "Maxfiy API kalitli RevenueCat MCP serveri orqali mahsulotlar, huquqlar, takliflar, toʻlov oynalari va metrikalar.",
  "marketplace.plugin.revenuecat.prompt.offerings": "RevenueCat loyihamda qaysi takliflar va paketlar bor?",
  "marketplace.plugin.revenuecat.prompt.revenue": "Bu oy RevenueCat daromadim va faol obunalarim qanday oʻzgardi?",
  "marketplace.plugin.revenuecat.prompt.customer":
    "Ushbu RevenueCat mijozida qaysi huquqlar bor va ularning muddati qachon tugaydi?",
  "marketplace.plugin.revenuecat.hint.apiKey":
    "RevenueCat boshqaruv panelida loyihangizdagi API keys boʻlimini oching va maxfiy API kaliti yarating. Maʼlumotlarni koʻrish uchun faqat oʻqish kaliti yetarli.",
  "marketplace.plugin.posthog.tagline": "Mahsulot tahlili va bayroqlar",
  "marketplace.plugin.posthog.description":
    "PostHog agentlarga hodisalar va voronkalarni soʻrash, funksiya bayroqlarini tekshirish hamda relizdan keyin nima oʻzgarganini umumlashtirish imkonini beradi. Loyiha sozlamalaridan olingan shaxsiy API kaliti bitta Authorization sarlavhasiga joylashtiriladi.",
  "marketplace.plugin.posthog.app":
    "Shaxsiy API kalitli PostHog MCP serveri orqali hodisalar, voronkalar va funksiya bayroqlariga kirish.",
  "marketplace.plugin.posthog.prompt.funnel": "Oxirgi 14 kunlik roʻyxatdan oʻtish voronkasi qanday koʻrinishda?",
  "marketplace.plugin.posthog.prompt.flag": "Ushbu foydalanuvchi uchun qaysi funksiya bayroqlari yoqilgan?",
  "marketplace.plugin.posthog.prompt.release": "Oʻtgan haftadagi relizdan keyin faollashuv oʻzgardimi?",
  "marketplace.plugin.airtable.tagline": "Bazalar va yozuvlar",
  "marketplace.plugin.airtable.description":
    "Airtable agentlarga bazalar roʻyxatini koʻrish, yozuvlarni oʻqish va yangilash hamda jadval tarkibini umumlashtirish imkonini beradi. Hisob sahifasidan olingan API kaliti mahalliy serverga bitta muhit oʻzgaruvchisi sifatida uzatiladi.",
  "marketplace.plugin.airtable.app":
    "Airtable API kalitli mahalliy MCP server orqali bazalar roʻyxati va yozuvlarga kirish.",
  "marketplace.plugin.airtable.prompt.bases": "Qaysi bazalarga kirish huquqim bor?",
  "marketplace.plugin.airtable.prompt.records": "Ishga tushirish kuzatuvchisi jadvalini umumlashtir.",
  "marketplace.plugin.airtable.prompt.update":
    "Yoʻl xaritasi bazasida chiqarilgan funksiyalarni bajarilgan deb belgilab qoʻy.",
  "marketplace.plugin.firecrawl.tagline": "Vebdan maʼlumot olish va qidirish",
  "marketplace.plugin.firecrawl.description":
    "Firecrawl agentlarga bitta API orqali sahifalarni yigʻish, tuzilgan maʼlumotlarni ajratib olish va internetda qidirish imkonini beradi. Firecrawl boshqaruv panelidan olingan API kaliti mahalliy serverga bitta muhit oʻzgaruvchisi sifatida uzatiladi.",
  "marketplace.plugin.firecrawl.app":
    "Firecrawl API kalitli mahalliy MCP server orqali sahifalarni yigʻish, ajratib olish va internetda qidirish.",
  "marketplace.plugin.firecrawl.prompt.scrape":
    "Ushbu sahifadagi narxlar jadvalini tuzilgan maʼlumot sifatida ajratib ol.",
  "marketplace.plugin.firecrawl.prompt.research":
    "Raqobatchilar narxlarini tadqiq qil va har bir manba sahifasini keltir.",
  "marketplace.plugin.firecrawl.prompt.monitor": "Bu oy oʻzgarishlar jurnali sahifamizda nimalar oʻzgardi?",
  "marketplace.plugin.braveSearch.tagline": "Maxfiy veb-qidiruv",
  "marketplace.plugin.braveSearch.description":
    "Brave Search agentlarga kuzatuvsiz internet va mahalliy natijalarni qidirish imkonini beradi. Brave Search API boshqaruv panelidan olingan API kaliti mahalliy serverga bitta muhit oʻzgaruvchisi sifatida uzatiladi.",
  "marketplace.plugin.braveSearch.app": "Brave API kalitli mahalliy MCP server orqali veb va mahalliy qidiruv.",
  "marketplace.plugin.braveSearch.prompt.search": "Sharhlovchilar ushbu freymvork versiyasi haqida nima deyishmoqda?",
  "marketplace.plugin.braveSearch.prompt.news": "Ushbu mahsulot sohasi boʻyicha bugungi eʼlonlarni top.",
  "marketplace.plugin.braveSearch.prompt.compare": "Ushbu ikki yetkazib beruvchini manbalar bilan taqqosla.",
  "marketplace.plugin.obsidian.tagline": "Ombordagi qaydlaringiz",
  "marketplace.plugin.obsidian.description":
    "Obsidian agentlarga omboringizdagi qaydlarni qidirish, oʻqish va yozish imkonini beradi, shunda ombor ularning xotirasiga aylanishi mumkin. Mahalliy server ushbu kompyuterdagi Obsidian ilovasida joylashgan Local REST API plaginiga ulanadi. Plaginning API kaliti mahalliy serverga bitta muhit oʻzgaruvchisi sifatida uzatiladi. Agentlar undan foydalanayotganda Obsidian ni ochiq tuting.",
  "marketplace.plugin.obsidian.app":
    "Local REST API plagin kalitli mahalliy MCP server orqali qaydlarni qidirish, oʻqish va tahrirlash.",
  "marketplace.plugin.obsidian.prompt.recall": "Qaydlarimda ushbu loyiha boʻyicha qarorlar haqida nima deyilgan?",
  "marketplace.plugin.obsidian.prompt.save": "Ushbu qarorni omborimda yangi qayd sifatida saqla.",
  "marketplace.plugin.obsidian.prompt.log": "Bugungi ishning qisqacha mazmunini Work log qaydimga qoʻsh.",
  "marketplace.plugin.obsidian.hint.apiKey":
    "Obsidian da Settings > Community plugins > Browse boʻlimini oching, soʻng Adam Coddington yaratgan “Local REST API with MCP” plaginini oʻrnating va yoqing. Plagin sozlamalaridan API kalitini nusxalang.",
  "marketplace.plugin.resend.tagline": "Tranzaksion elektron pochta",
  "marketplace.plugin.resend.description":
    "Resend agentlarga bitta API orqali tranzaksion elektron pochta yuborish va yetkazilishini tekshirish imkonini beradi. Resend boshqaruv panelidan olingan API kaliti mahalliy serverga bitta muhit oʻzgaruvchisi sifatida uzatiladi.",
  "marketplace.plugin.resend.app":
    "Resend API kalitli mahalliy MCP server orqali xat yuborish va yetkazilishini tekshirish.",
  "marketplace.plugin.resend.prompt.send": "Ishga tushirish eʼloni qoralamasini beta roʻyxatiga yubor.",
  "marketplace.plugin.resend.prompt.status": "Hisob-faktura xati mijozga yetib bordimi?",
  "marketplace.plugin.resend.prompt.template": "Yangi jarayon uchun parolni tiklash xati qoralamasini yoz.",
  "marketplace.plugin.omnisend.tagline": "Email va SMS marketing",
  "marketplace.plugin.omnisend.description":
    "Omnisend agentlarga kampaniya va forma hisobotlarini oʻqish, kontaktlar va segmentlarni topish hamda kampaniyalar, avtomatlashtirishlar, email shablonlari, formalar va mahsulotlarni yaratish va tahrirlash imkonini beradi. Har bir foydalanuvchi oʻz Omnisend hisobidan olingan API kaliti bilan ulanadi. Agentlar kalit ruxsat bergan hamma narsani bajara oladi, bu kampaniyalarni yuborish va maʼlumotlarni oʻchirishni ham oʻz ichiga olishi mumkin.",
  "marketplace.plugin.omnisend.app":
    "API kalitli Omnisend MCP serveri orqali kampaniyalar, avtomatlashtirishlar, kontaktlar, segmentlar, formalar va hisobotlar.",
  "marketplace.plugin.omnisend.prompt.lastCampaign":
    "Oʻtgan haftadagi kampaniyalar undan oldingi haftaga nisbatan qanday natija berdi?",
  "marketplace.plugin.omnisend.prompt.segment": "VIP segmentida nechta kontakt bor va bu oy u qanday oʻzgardi?",
  "marketplace.plugin.omnisend.prompt.draftCampaign":
    "Yangi kolleksiya uchun kampaniya qoralamasini tuz, lekin uni yuborma.",
  "marketplace.plugin.postiz.tagline": "Ijtimoiy tarmoqlarda rejalashtirish",
  "marketplace.plugin.omnisend.hint.apiKey":
    "Omnisend da Store settings > API keys boʻlimini oching va kalit yarating.",
  "marketplace.plugin.postiz.description":
    "Postiz agentlarga ijtimoiy tarmoq kanallaringiz roʻyxatini koʻrish hamda X, LinkedIn, Instagram va TikTok kabi 30 dan ortiq tarmoqda postlar qoralamasini tuzish, rejalashtirish va joylash imkonini beradi. Agentlar media yuklashi va AI tasvirlar hamda videolar ham yaratishi mumkin. Brauzer orqali Postiz hisobingizga kiring yoki Postiz dagi Settings › Developers boʻlimidan API kalitini joylashtiring. Barcha Postiz bulutli tariflari API kirishini oʻz ichiga oladi. Agentlar postni darhol joylashi mumkin, shuning uchun har bir postni tasdiqlashdan oldin koʻrib chiqing.",
  "marketplace.plugin.postiz.app":
    "Brauzer orqali kiriladigan yoki API kalitli Postiz MCP serveri orqali kanallar, qoralamalar, rejalashtirilgan postlar va media.",
  "marketplace.plugin.postiz.prompt.channels": "Postiz ga qaysi ijtimoiy tarmoq kanallari ulangan?",
  "marketplace.plugin.postiz.prompt.week": "Kelasi haftaga qaysi postlar rejalashtirilgan?",
  "marketplace.plugin.postiz.prompt.draft":
    "Yangi relizimiz haqida LinkedIn posti qoralamasini yoz, lekin uni rejalashtirma.",
  "marketplace.plugin.trypost.tagline": "Ijtimoiy tarmoqlarda rejalashtirish",
  "marketplace.plugin.trypost.description":
    "TryPost agentlarga ulangan kanallaringiz roʻyxatini koʻrish hamda X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Mastodon, Pinterest va boshqa tarmoqlarda postlar qoralamasini tuzish, rejalashtirish, navbatga qoʻyish va joylash imkonini beradi. Agentlar tahlillarni oʻqishi, gʻoyalar va tasdiqlashlarni boshqarishi hamda joylash vaqtlarini belgilashi mumkin. Brauzer orqali TryPost hisobingizga kiring va ish maydonini tanlang. Agentlar postni darhol joylashi mumkin, shuning uchun har bir postni tasdiqlashdan oldin koʻrib chiqing.",
  "marketplace.plugin.trypost.app":
    "Brauzer orqali kiriladigan TryPost MCP serveri orqali kanallar, postlar, navbat, gʻoyalar va tahlillar.",
  "marketplace.plugin.trypost.prompt.week": "Bu haftaga qaysi postlar rejalashtirilgan?",
  "marketplace.plugin.trypost.prompt.draft":
    "Yangi relizimiz haqida LinkedIn posti qoralamasini yoz, lekin uni rejalashtirma.",
  "marketplace.plugin.trypost.prompt.analytics": "Oʻtgan oydagi postlarimdan qaysi biri eng koʻp faollik toʻpladi?",
  "marketplace.plugin.composio.tagline": "Gmail, Slack, GitHub va yana 1 000+ ilova",
  "marketplace.plugin.composio.description":
    "Composio agentlaringizni bitta MCP server orqali Gmail, Slack, GitHub va 1 000 dan ortiq boshqa ilovalarga ulaydi. Composio hisobingiz bilan kiring. Agentga biror ilova kerak boʻlganda, u sizdan oʻsha ilovani ulashni soʻraydi.",
  "marketplace.plugin.composio.app":
    "Composio hisobingizda ulagan ilovalaringiz. Agentga ilova kerak boʻlganda uni ulashni soʻraydi.",
  "marketplace.plugin.composio.prompt.inbox":
    "Oʻqilmagan xatlarimni umumlashtir va shoshilinchlariga javob qoralamalarini yoz.",
  "marketplace.plugin.composio.prompt.handoff": "Ushbu pull-requestning qisqacha mazmunini jamoa kanalimizga yubor.",
  "marketplace.plugin.composio.prompt.apps": "Composio orqali qaysi ilovalar va amallardan foydalana olasan?",
  "marketplace.plugin.composio.hint.apiKey":
    "ck_ bilan boshlanadigan Composio Connect kalitidan foydalaning. Uni Composio hisobingizdagi Settings > Sessions & API Key boʻlimidan toping. ak_ bilan boshlanadigan loyiha kaliti bu yerda ishlamaydi, chunki unga oʻz seans manzili kerak.",
  "marketplace.plugin.neon.tagline": "Postgres loyihalari, tarmoqlari va migratsiyalari",
  "marketplace.plugin.neon.description":
    "Neon agentlarga loyihalar va tarmoqlar roʻyxatini koʻrish, SQL ishga tushirish, jadval sxemalarini oʻqish, vaqtinchalik tarmoqda sxema oʻzgarishlarini sinash, sekin soʻrovlarni topish va Neon hujjatlarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Neon hisobiga kiradi va ruxsat berishda faqat oʻqish huquqini tanlashi mumkin. Toʻliq kirish bilan agentlar maʼlumotlarni oʻzgartiradigan yoki oʻchiradigan SQL ni ishga tushirishi hamda tarmoqlar, maʼlumotlar bazalari va loyihalarni yaratishi, tiklashi yoki oʻchirishi mumkin. Neon oʻz MCP serverini ishlab chiqarish maʼlumotlar bazalari uchun emas, ishlab chiqish va sinov uchun tavsiya qiladi.",
  "marketplace.plugin.neon.app":
    "Brauzer orqali kiriladigan Neon MCP serveri orqali Postgres loyihalari, tarmoqlari, SQL va migratsiyalar.",
  "marketplace.plugin.neon.prompt.projects": "Neon hisobimda qaysi loyihalar va tarmoqlar bor?",
  "marketplace.plugin.neon.prompt.slowQueries":
    "Neon maʼlumotlar bazamda qaysi soʻrovlar eng sekin ishlayapti va nega?",
  "marketplace.plugin.neon.prompt.migration":
    "Vaqtinchalik tarmoqda orders jadvaliga indeks qoʻsh va qoʻllashdan oldin natijasini koʻrsat.",
  "marketplace.plugin.prisma.tagline": "Postgres maʼlumotlar bazalari, zaxiralar va Compute ilovalari",
  "marketplace.plugin.prisma.description":
    "Prisma agentlarga Prisma Postgres maʼlumotlar bazalarini koʻrish va yaratish, sxemalarni oʻqish, SQL ishga tushirish, zaxira nusxalarni koʻrish va ularni yangi bazaga tiklash, Object Storage chelaklarini boshqarish, Compute yigʻishlari va jurnallarini oʻqish hamda Prisma hujjatlarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Prisma hisobiga kiradi va ish maydonini tanlaydi. Agentlar toʻliq kirish huquqini oladi: ular maʼlumotlarni oʻzgartiradigan yoki oʻchiradigan SQL ni ishga tushirishi, sxemalarni yangilashi, maʼlumotlar bazalari va chelaklarni oʻchirishi hamda Compute joylashtirishlarini toʻxtatishi, ortga qaytarishi yoki oʻchirishi mumkin.",
  "marketplace.plugin.prisma.app":
    "Brauzer orqali kiriladigan Prisma MCP serveri orqali maʼlumotlar bazalari, SQL, zaxiralar va Compute ilovalari.",
  "marketplace.plugin.prisma.prompt.databases": "Prisma ish maydonimda qaysi maʼlumotlar bazalari bor?",
  "marketplace.plugin.prisma.prompt.backups": "Maʼlumotlar bazamning barcha mavjud zaxira nusxalarini koʻrsat.",
  "marketplace.plugin.prisma.prompt.logs": "Eng oxirgi Compute joylashtiruvimning ishlash vaqti jurnallarini koʻrsat.",
  "marketplace.plugin.netlify.tagline": "Loyihalar, joylashtirishlar va soʻrov jurnallari",
  "marketplace.plugin.netlify.description":
    "Netlify agentlarga loyihalar va joylashtirishlar roʻyxatini koʻrish, edge soʻrov jurnallarini oʻqish, loyihalar yaratish va mavjud loyihaga kod joylashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Netlify hisobiga kiradi. Agentlar foydalanuvchi hisobi bilan bir xil kirish huquqini oladi: ular muhit oʻzgaruvchilari, formalar va tashrif buyuruvchilar kirishini oʻzgartirishi, kengaytmalarni oʻrnatishi yoki oʻchirishi hamda forma yuborishlari va muhit oʻzgaruvchilarini oʻchirishi mumkin.",
  "marketplace.plugin.netlify.app":
    "Brauzer orqali kiriladigan Netlify MCP serveri orqali loyihalar, joylashtirishlar, soʻrov jurnallari va sayt sozlamalari.",
  "marketplace.plugin.netlify.prompt.latestDeploy":
    "Har bir Netlify loyihamning eng oxirgi joylashtiruv holati qanday?",
  "marketplace.plugin.netlify.prompt.errors":
    "Oxirgi bir kunda saytimning qaysi URL manzillari server xatolarini qaytardi?",
  "marketplace.plugin.netlify.prompt.deploy": "Ushbu jildni mavjud Netlify loyihamga joylashtir.",
  "marketplace.plugin.railway.tagline": "Loyihalar, xizmatlar va joylashtirishlar",
  "marketplace.plugin.railway.description":
    "Railway agentlarga loyihalar va xizmatlar roʻyxatini koʻrish, loyihalar yaratish, xizmatlarni qayta joylashtirish va funksiya bayroqlarini boshqarish imkonini beradi. Agentlar koʻp bosqichli ishlarni jurnallarni oʻqiydigan, joylashtirish nega muvaffaqiyatsiz tugaganini topadigan, xizmatlar yaratadigan va oʻzgaruvchilarni sozlaydigan Railway Agent ga ham topshirishi mumkin. Har bir foydalanuvchi brauzer orqali oʻz Railway hisobiga kiradi va agentlar foydalana oladigan ish maydonlari hamda loyihalarni tanlaydi. Agentlar oʻsha loyihalarda toʻliq kirish huquqini oladi: ular tayyorlangan oʻzgarishlarni joylashtirishi, funksiya bayroqlarini oʻchirishi hamda Railway Agent orqali xizmatlar, oʻzgaruvchilar, maʼlumotlar bazalari va tarmoqni oʻzgartirishi mumkin.",
  "marketplace.plugin.railway.app":
    "Brauzer orqali kiriladigan Railway MCP serveri orqali loyihalar, xizmatlar va joylashtirishlar.",
  "marketplace.plugin.railway.prompt.projects": "Railway ish maydonimda qaysi loyihalar va xizmatlar bor?",
  "marketplace.plugin.railway.prompt.crash":
    "Railway dagi backend xizmatim joylashtirish paytida nega ishdan chiqmoqda?",
  "marketplace.plugin.railway.prompt.redeploy": "Railway loyihamdagi API xizmatini qayta joylashtir.",
  "marketplace.plugin.render.tagline": "Xizmatlar, joylashtirishlar va jurnallar",
  "marketplace.plugin.render.description":
    "Render agentlarga ish maydonlari va xizmatlar roʻyxatini koʻrish, jurnallar, hodisalar va metrikalarni oʻqish, joylashtirish tarixini koʻrish, joylashtirishlarni ishga tushirish hamda Render Postgres da faqat oʻqish SQL soʻrovlarini bajarish imkonini beradi. Render API kaliti bitta Authorization sarlavhasiga joylashtiriladi. Kalit Render hisobining barcha ish maydonlariga kiradi. Agentlar pullik boʻlishi mumkin boʻlgan veb-xizmatlar, statik saytlar, cron vazifalari, Postgres maʼlumotlar bazalari va Key Value nusxalarini yaratishi hamda xizmatning muhit oʻzgaruvchilarini almashtirishi mumkin. Server resurslarni oʻchira olmaydi.",
  "marketplace.plugin.render.app":
    "API kalitli Render MCP serveri orqali xizmatlar, joylashtirishlar, jurnallar va metrikalar.",
  "marketplace.plugin.render.prompt.services": "Render ish maydonimda qaysi xizmatlar bor?",
  "marketplace.plugin.render.prompt.logs": "Oxirgi bir soatda Render veb-xizmatim qanday xatolarni yozib qoldirdi?",
  "marketplace.plugin.render.prompt.deploy": "Render xizmatimning oxirgi joylashtiruvi nega muvaffaqiyatsiz tugadi?",
  "marketplace.plugin.atlassian.tagline": "Jira ish elementlari va Confluence sahifalari",
  "marketplace.plugin.atlassian.description":
    "Atlassian agentlarga Jira ish elementlari, Confluence sahifalari va Bitbucket pull-requestlarini qidirish va oʻqish hamda ish elementlari, sahifalar va izohlarni yaratish yoki yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Atlassian hisobiga kiradi va rozilik ekranida kirishni tasdiqlaydi. Agentlar foydalanuvchi bilan bir xil ruxsatlarni oladi: ular ish elementlari va sahifalarni oʻzgartirishi, sahifa ruxsatlarini oʻzgartirishi va pull-requestlarni birlashtirishi mumkin. Jira maʼlumotlarini oʻchiruvchi vositalar tashkilot administratori ularni yoqmaguncha oʻchiq qoladi. Har bir vosita chaqiruvi Rovo kreditlarini sarflaydi.",
  "marketplace.plugin.atlassian.app":
    "Brauzer orqali kiriladigan Atlassian MCP serveri orqali Jira, Confluence va Bitbucket.",
  "marketplace.plugin.atlassian.prompt.assigned": "Qaysi ochiq Jira ish elementlari menga tayinlangan?",
  "marketplace.plugin.atlassian.prompt.releasePage":
    "Reliz jarayonimiz haqidagi Confluence sahifasini top va uni umumlashtir.",
  "marketplace.plugin.atlassian.prompt.newItem":
    "Kirish xatosi boʻyicha qayta takrorlash qadamlari bilan Jira ish elementi yarat.",
  "marketplace.plugin.todoist.tagline": "Vazifalar, loyihalar va eslatmalar",
  "marketplace.plugin.todoist.description":
    "Todoist agentlarga vazifalarni sana, matn, yorliq yoki filtr boʻyicha topish, vazifalar qoʻshish va qayta rejalashtirish hamda loyihalar, boʻlimlar, yorliqlar, izohlar va eslatmalarni boshqarish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Todoist hisobiga kiradi. Agentlar oʻqish va yozish ruxsatini oladi: ular vazifalar, loyihalar va boshqa elementlarni oʻzgartirishi, bajarilgan deb belgilashi va oʻchirishi mumkin.",
  "marketplace.plugin.todoist.app":
    "Brauzer orqali kiriladigan Todoist MCP serveri orqali vazifalar, loyihalar va eslatmalar.",
  "marketplace.plugin.todoist.prompt.today": "Bugun bajarilishi kerak boʻlgan qaysi Todoist vazifalari bor?",
  "marketplace.plugin.todoist.prompt.capture": "Ushbu harakat bandlarini Todoist Inbox imga qoʻsh.",
  "marketplace.plugin.todoist.prompt.overdue": "Muddati oʻtgan Todoist vazifalarimni ertaga koʻchir.",
  "marketplace.plugin.ticktick.tagline": "Vazifalar, roʻyxatlar, odatlar va diqqat",
  "marketplace.plugin.ticktick.description":
    "TickTick agentlarga vazifalarni qidirish va filtrlash, vazifalar qoʻshish va yangilash hamda roʻyxatlar, boʻlimlar, jildlar, teglar va izohlarni boshqarish imkonini beradi. Agentlar shuningdek odatlar va diqqat yozuvlarini oʻqishi va oʻzgartirishi hamda TickTick ga ulangan taqvimlardagi tadbirlarni oʻqishi mumkin. Har bir foydalanuvchi brauzer orqali oʻz TickTick hisobiga kiradi. Agentlar oʻqish va yozish ruxsatini oladi: ular vazifalarni yakunlashi, koʻchirishi va oʻchirishi hamda teglar va diqqat yozuvlarini oʻchirishi mumkin.",
  "marketplace.plugin.ticktick.app":
    "Brauzer orqali kiriladigan TickTick MCP serveri orqali vazifalar, roʻyxatlar, odatlar va diqqat yozuvlari.",
  "marketplace.plugin.ticktick.prompt.today": "Bugun bajarilishi kerak boʻlgan qaysi TickTick vazifalari bor?",
  "marketplace.plugin.ticktick.prompt.capture": "Ushbu harakat bandlarini TickTick Inbox imga qoʻsh.",
  "marketplace.plugin.ticktick.prompt.week": "Oʻtgan hafta qaysi TickTick vazifalarini bajardim?",
  "marketplace.plugin.trello.tagline": "Doskalar, roʻyxatlar va kartochkalar",
  "marketplace.plugin.trello.description":
    "Trello agentlarga doskalar, roʻyxatlar, kartochkalar, chek-listlar va izohlarni qidirish va oʻqish, doskalar va kartochkalar yaratish, roʻyxatlar va kartochkalarni koʻchirish, kartochkalarni bajarilgan deb belgilash hamda chek-listlar, izohlar va yorliqlar qoʻshish imkonini beradi. Agentlar foydalanuvchining Trello Inbox idagi kartochkalarni ham oʻqishi va qoʻshishi, shuningdek ulangan Google yoki Outlook taqvimidan keladigan Planner tadbirlarini oʻqishi mumkin. Har bir foydalanuvchi brauzer orqali oʻz Trello hisobiga kiradi va rozilik ekranida ish maydonlarini tanlaydi. Agentlar oʻsha ish maydonlarida foydalanuvchi bilan bir xil ruxsatlarni oladi. Ular kartochkalar va roʻyxatlarni arxivlashi mumkin, ammo server hech narsani butunlay oʻchira olmaydi.",
  "marketplace.plugin.trello.app":
    "Brauzer orqali kiriladigan Trello MCP serveri orqali doskalar, roʻyxatlar va kartochkalar.",
  "marketplace.plugin.trello.prompt.myCards": "Qaysi Trello kartochkalari menga tayinlangan?",
  "marketplace.plugin.trello.prompt.board": "Trello doskamda bajarilayotgan ishlarni umumlashtir.",
  "marketplace.plugin.trello.prompt.newCards": "Ushbu harakat bandlarini Trello doskamga kartochkalar sifatida qoʻsh.",
  "marketplace.plugin.gmail.tagline": "Xatlarni qidirish, qoralamalar va yorliqlar",
  "marketplace.plugin.gmail.description":
    "Gmail agentlarga xat tarmoqlari va xabarlarini qidirish va oʻqish, qoralamalar yozish, yorliqlar qoʻshish va olib tashlash, yorliqlar yaratish, xatlarni chiqindiga koʻchirish va qaytarish hamda xatlarni spam deb belgilash imkonini beradi. Agent xatni faqat tasdiq bilan yuboradi: u qoralama yozadi, OpenBot qabul qiluvchilar, mavzu va matnni koʻrsatadi va xat faqat server egasi yoki administrator Yuborish tugmasini bosganda ketadi. Agentlar xatlarni butunlay oʻchira olmaydi. Bu Google ning Developer Preview bosqichidagi rasmiy Gmail MCP serveri. Har bir foydalanuvchi brauzer orqali oʻz Google hisobiga kiradi va Google rozilik sahifasida kirishni tasdiqlaydi. OpenBot ning oʻz Google kirish ilovasi bor, shuning uchun foydalanuvchi Google Cloud sozlamaydi. Boshqa shaxsdan kelgan xatda agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ishonchsiz xatni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.gmail.app":
    "Brauzer orqali kiriladigan Google Gmail MCP serveri orqali xatlarni qidirish, qoralamalar, yorliqlar va chiqindi.",
  "marketplace.plugin.gmail.prompt.unread": "Bugungi oʻqilmagan xatlarimni umumlashtir.",
  "marketplace.plugin.gmail.prompt.thread":
    "Bu haftadagi oʻqilmagan axborot byulletenlarini Newsletters deb yorliqla va chiqindiga koʻchir.",
  "marketplace.plugin.gmail.prompt.draft": "Rahbarimdan kelgan eng oxirgi xatga javob qoralamasini yoz.",
  "marketplace.plugin.googleDrive.tagline": "Fayllarni qidirish, oʻqish va qoʻshish",
  "marketplace.plugin.googleDrive.description":
    "Google Drive agentlarga fayllarni qidirish, oxirgi fayllar roʻyxatini koʻrish, fayl tarkibi va tafsilotlarini oʻqish, faylga kim kirish huquqiga ega ekanini koʻrish hamda fayllar yaratish va nusxalash imkonini beradi. Agentlar foydalanuvchi ocha oladigan barcha fayllarni oʻqiy oladi. Ular fayl yaratishi va oʻqiy oladigan istalgan fayldan nusxa olishi mumkin. Google Drive serverida faylni oʻzgartiruvchi, koʻchiruvchi yoki oʻchiruvchi vosita yoʻq. Bu Google ning Developer Preview bosqichidagi rasmiy Drive MCP serveri. Har bir foydalanuvchi brauzer orqali oʻz Google hisobiga kiradi va Google rozilik sahifasida kirishni tasdiqlaydi. OpenBot ning oʻz Google kirish ilovasi bor, shuning uchun foydalanuvchi Google Cloud sozlamaydi. Boshqa shaxsning faylida agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ishonchsiz faylni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.googleDrive.app":
    "Brauzer orqali kiriladigan Google Drive MCP serveri orqali fayllarni qidirish, oʻqish va yaratish.",
  "marketplace.plugin.googleDrive.prompt.find": "Google Drive imdan marketing rejasini top va uni umumlashtir.",
  "marketplace.plugin.googleDrive.prompt.recent": "Google Drive da eng yaqinda foydalangan fayllarimni sanab ber.",
  "marketplace.plugin.googleDrive.prompt.access": "Google Drive imdagi budjet faylidan kelasi yil uchun nusxa yarat.",
  "marketplace.plugin.googleDocs.tagline": "Hujjatlarni oʻqish va tahrirlash",
  "marketplace.plugin.googleDocs.description":
    "Google Docs agentlarga hujjatlarni oʻqish va ularning mazmunini oʻzgartirish imkonini beradi. Agentlar foydalanuvchi ocha oladigan barcha hujjatlarni oʻqishi va foydalanuvchi tahrirlay oladigan hujjatlarni tahrirlashi mumkin. Bu Google ning Developer Preview bosqichidagi rasmiy Docs MCP serveri. Har bir foydalanuvchi brauzer orqali oʻz Google hisobiga kiradi va Google rozilik sahifasida kirishni tasdiqlaydi. OpenBot ning oʻz Google kirish ilovasi bor, shuning uchun foydalanuvchi Google Cloud sozlamaydi. Boshqa shaxsning hujjatida agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ishonchsiz hujjatni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.googleDocs.app":
    "Brauzer orqali kiriladigan Google Docs MCP serveri orqali hujjatlarni oʻqish va tahrirlash.",
  "marketplace.plugin.googleDocs.prompt.summarize": "Ishga tushirish rejasi hujjatimdagi ochiq savollarni umumlashtir.",
  "marketplace.plugin.googleDocs.prompt.edit": "Uchrashuv qaydlari hujjatimning boshiga qisqacha mazmun qoʻsh.",
  "marketplace.plugin.googleDocs.prompt.review": "Loyiha taklifi hujjatimdagi tushunarsiz jumlalarni top.",
  "marketplace.plugin.googleSheets.tagline": "Jadvallarni oʻqish va yangilash",
  "marketplace.plugin.googleSheets.description":
    "Google Sheets agentlarga elektron jadvallar va katak qiymatlarini oʻqish, qiymatlar va formulalar yozish, satrlar va ustunlar qoʻshish hamda jadvallarni oʻzgartirish imkonini beradi. Agentlar foydalanuvchi ocha oladigan barcha jadvallarni oʻqishi va foydalanuvchi tahrirlay oladigan jadvallarni oʻzgartirishi mumkin. Bu Google ning Developer Preview bosqichidagi rasmiy Sheets MCP serveri. Har bir foydalanuvchi brauzer orqali oʻz Google hisobiga kiradi va Google rozilik sahifasida kirishni tasdiqlaydi. OpenBot ning oʻz Google kirish ilovasi bor, shuning uchun foydalanuvchi Google Cloud sozlamaydi. Boshqa shaxsning elektron jadvalida agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ishonchsiz jadvalni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.googleSheets.app":
    "Brauzer orqali kiriladigan Google Sheets MCP serveri orqali jadval qiymatlari, formulalar va yangilanishlar.",
  "marketplace.plugin.googleSheets.prompt.summarize": "Budjet jadvalimdagi jami koʻrsatkichlarni umumlashtir.",
  "marketplace.plugin.googleSheets.prompt.addRows":
    "Ushbu xarajatlarni xarajatlar jadvalimga yangi satrlar sifatida qoʻsh.",
  "marketplace.plugin.googleSheets.prompt.formula": "Sotuvlar jadvalimga har bir satr jami bilan ustun qoʻsh.",
  "marketplace.plugin.googleSlides.tagline": "Taqdimotlarni oʻqish va tahrirlash",
  "marketplace.plugin.googleSlides.description":
    "Google Slides agentlarga taqdimotlar, slaydlar va slayd eskizlarini oʻqish hamda taqdimot tarkibini oʻzgartirish imkonini beradi: slaydlar, matn, shakllar va tasvirlarni qoʻshish, oʻzgartirish va oʻchirish. Agentlar foydalanuvchi ocha oladigan barcha taqdimotlarni oʻqishi va foydalanuvchi tahrirlay oladigan taqdimotlarni tahrirlashi mumkin. Google Slides serverida taqdimot yaratuvchi yoki oʻchiruvchi vosita yoʻq. Bu Google ning Developer Preview bosqichidagi rasmiy Slides MCP serveri. Har bir foydalanuvchi brauzer orqali oʻz Google hisobiga kiradi va Google rozilik sahifasida kirishni tasdiqlaydi. OpenBot ning oʻz Google kirish ilovasi bor, shuning uchun foydalanuvchi Google Cloud sozlamaydi. Boshqa shaxsning taqdimotida agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ishonchsiz taqdimotni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.googleSlides.app":
    "Brauzer orqali kiriladigan Google Slides MCP serveri orqali taqdimotlarni oʻqish va tahrirlash.",
  "marketplace.plugin.googleSlides.prompt.summary": "Choraklik sharh taqdimotimni slaydlar boʻyicha umumlashtir.",
  "marketplace.plugin.googleSlides.prompt.agenda":
    "Jamoa uchrashuvi taqdimotimning sarlavha slaydidan keyin kun tartibi slaydini qoʻsh.",
  "marketplace.plugin.googleSlides.prompt.typos": "Mahsulot taqdimoti slaydlarimdagi imlo xatolarini top va tuzat.",
  "marketplace.plugin.googleCalendar.tagline": "Tadbirlar, taqvimlar va boʻsh vaqt",
  "marketplace.plugin.googleCalendar.description":
    "Google Calendar agentlarga taqvimlar roʻyxatini koʻrish, tadbirlarni oʻqish va qidirish, odamlar boʻsh boʻlgan vaqtlarni topish, tadbirlarni yaratish, oʻzgartirish va oʻchirish hamda takliflarga javob berish imkonini beradi. Bu Google ning Developer Preview bosqichidagi rasmiy Calendar MCP serveri. Har bir foydalanuvchi brauzer orqali oʻz Google hisobiga kiradi va Google rozilik sahifasida kirishni tasdiqlaydi. OpenBot ning oʻz Google kirish ilovasi bor, shuning uchun foydalanuvchi Google Cloud sozlamaydi. Boshqa shaxsning tadbirida agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ishonchsiz tadbirni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.googleCalendar.app":
    "Brauzer orqali kiriladigan Google Calendar MCP serveri orqali taqvimlar, tadbirlar va boʻsh vaqt.",
  "marketplace.plugin.googleCalendar.prompt.today": "Bugun Google Calendar taqvimimda nimalar bor?",
  "marketplace.plugin.googleCalendar.prompt.week": "Bu haftadagi uchrashuvlarimni umumlashtir.",
  "marketplace.plugin.googleCalendar.prompt.freeTime":
    "Kelasi hafta boʻsh bir soat top va Aleks bilan uchrashuvni taqvimimga qoʻsh.",
  "marketplace.plugin.clickup.tagline": "Vazifalar, hujjatlar va jamoa yangilanishlari",
  "marketplace.plugin.clickup.description":
    "ClickUp agentlarga vazifalar, hujjatlar, izohlar va chatni qidirish, vazifalar, roʻyxatlar va hujjatlarni yaratish va yangilash, izoh qoldirish, chat xabarlarini yuborish va vaqtni hisobga olish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz ClickUp hisobiga kiradi. Agentlar foydalanuvchi bilan bir xil ruxsatlarni oladi. Ular vazifalarni chiqindiga koʻchirishi va izohlarni oʻchirishi mumkin.",
  "marketplace.plugin.clickup.app":
    "Brauzer orqali kiriladigan ClickUp MCP serveri orqali vazifalar, hujjatlar, izohlar, chat va vaqt hisobi.",
  "marketplace.plugin.clickup.prompt.findTasks": "Bu hafta bajarilishi kerak boʻlgan ochiq ClickUp vazifalarimni top.",
  "marketplace.plugin.clickup.prompt.createTask":
    "Ushbu harakat bandlari uchun ClickUp vazifasi yarat va menga tayinla.",
  "marketplace.plugin.clickup.prompt.summarizeDoc":
    "ClickUp dagi eng oxirgi loyiha yangilanishini top va ochiq savollarni umumlashtir.",
  "marketplace.plugin.coinbase.tagline": "Kripto narxlari, portfellar va savdo",
  "marketplace.plugin.coinbase.description":
    "Coinbase agentlarga Coinbase Advanced Trade da narxlar, balanslar, portfellar, buyurtmalar va komissiyalarni oʻqish, buyurtmalarni oldindan koʻrish va joylashtirish, aktivlar oʻrtasida konvertatsiya qilish hamda portfellar oʻrtasida mablagʻ koʻchirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Coinbase hisobiga kiradi. Agentlar foydalanuvchi bilan bir xil ruxsatlarni oladi. Buyurtmalar va konvertatsiyalar haqiqiy mablagʻlardan foydalanadi va agentlar x402 soʻrovlari uchun USDC balansidan toʻlashi mumkin.",
  "marketplace.plugin.coinbase.app":
    "Brauzer orqali kiriladigan Coinbase MCP serveri orqali narxlar, balanslar, portfellar, buyurtmalar va konvertatsiyalar.",
  "marketplace.plugin.coinbase.prompt.balances": "Har bir portfeldagi Coinbase balanslarim qancha?",
  "marketplace.plugin.coinbase.prompt.price": "Coinbase da BTC-USD narxini va bu hafta u qanday oʻzgarganini koʻrsat.",
  "marketplace.plugin.coinbase.prompt.previewOrder":
    "Coinbase da 50 USD ga bozor narxida ETH sotib olishni oldindan koʻr. Buyurtmani joylashtirma.",
  "marketplace.plugin.robinhood.tagline": "Brokerlik hisoblari va agentlik savdosi",
  "marketplace.plugin.robinhood.description":
    "Robinhood agentlarga Robinhood mijozining hisoblari, pozitsiyalari, balanslari, tranzaksiya tarixi va kuzatuv roʻyxatlarini oʻqish, bozor maʼlumotlarini koʻrish hamda aksiyalar, opsionlar va kripto buyurtmalarini joylashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Robinhood hisobiga kiradi. Birinchi kirishda Robinhood foydalanuvchidan alohida Agentic hisob ochishni soʻraydi. Agentlar faqat oʻsha hisobda savdo qila oladi va standart holatda har bir buyurtma uchun foydalanuvchidan tasdiq soʻramasdan joylashtiradi.",
  "marketplace.plugin.robinhood.app":
    "Brauzer orqali kiriladigan Robinhood MCP serveri orqali hisoblar, pozitsiyalar, bozor maʼlumotlari va savdolar.",
  "marketplace.plugin.robinhood.prompt.positions":
    "Robinhood pozitsiyalarimni va bugun qanday oʻzgarganini umumlashtir.",
  "marketplace.plugin.robinhood.prompt.watchlist":
    "Robinhood kuzatuv roʻyxatimdagi har bir aksiya bu hafta qanday oʻzgardi?",
  "marketplace.plugin.robinhood.prompt.agenticCash": "Robinhood Agentic hisobimda qancha naqd pul bor?",
  "marketplace.plugin.huggingface.tagline": "Hub dagi modellar, datasetlar va maqolalar",
  "marketplace.plugin.huggingface.description":
    "Hugging Face agentlarga Hugging Face Hub da modellar, datasetlar, Spaces, kolleksiyalar va ilmiy maqolalarni qidirish, model kartalari va repozitoriy fayllarini oʻqish, datasetlarni oldindan koʻrish hamda Hugging Face hujjatlarini qidirish imkonini beradi. U ochiq Hub maʼlumotlaridan foydalanadi va hisob ham, kalit ham talab qilmaydi. Vositalar faqat oʻqiydi: agentlar repozitoriy yarata olmaydi yoki topshiriq bajara olmaydi.",
  "marketplace.plugin.huggingface.app":
    "Kirish talab qilinmaydigan Hugging Face MCP serveri orqali modellar, datasetlar, Space, maqolalar va hujjatlarni qidirish.",
  "marketplace.plugin.huggingface.prompt.models": "Hugging Face da nutqni tanish uchun kichik ochiq modellarni top.",
  "marketplace.plugin.huggingface.prompt.papers": "Bugun Hugging Face da qaysi maqolalar ommalashmoqda?",
  "marketplace.plugin.huggingface.prompt.dataset":
    "Ob-havo vaqt qatorlari datasetini top va uning ustunlarini koʻrsat.",
  "marketplace.plugin.mem0.tagline": "AI agentlari uchun xotira qatlami",
  "marketplace.plugin.mem0.description":
    "Mem0 agentlarga Mem0 hisobingizda uzoq muddatli xotira beradi. Agentlar faktlar va afzalliklarni qoʻshadi, ularni maʼno boʻyicha qidiradi hamda yangilaydi yoki oʻchiradi. Mem0 ga ulagan boshqa AI vositalaringiz ham oʻsha xotiralarni ulashadi. Mem0 ni agentning yagona xotirasiga aylantirish uchun agent sozlamalarida OpenBot xotirasini oʻchiring. Agentlar saqlaydigan maʼlumotlar Mem0 hisobingizga boradi.",
  "marketplace.plugin.mem0.app":
    "Brauzer orqali kiriladigan Mem0 MCP serveri orqali Mem0 hisobingizda xotiralarni qoʻshish, qidirish, yangilash va oʻchirish.",
  "marketplace.plugin.mem0.prompt.recall":
    "Boshlashimizdan oldin joriy loyihalarim haqida bilganlaringni Mem0 dan qidir.",
  "marketplace.plugin.mem0.prompt.save":
    "Men ochiq savollar birinchi keladigan qisqa holat hisobotlarini afzal koʻrishimni Mem0 ga qoʻsh.",
  "marketplace.plugin.mem0.prompt.clean": "Eski ofis haqidagi Mem0 xotiralarimni sanab ber va eskirganlarini oʻchir.",
  "marketplace.plugin.appsignal.tagline": "Xatolar, unumdorlik va jurnallar",
  "marketplace.plugin.appsignal.description":
    "AppSignal agentlarga xato hodisalari va stek izlarini qidirish, sekin amallar va izlarni topish, jurnallar, metrikalar, tekshiruvlar va ishga layoqatlilik monitorlarini oʻqish hamda boshqaruv panellarini qurish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz AppSignal hisobiga kiradi. Kirish barcha oʻqish va yozish vositalarini beradi, shuning uchun agentlar hodisa holati, darajasi va masʼul shaxsini oʻzgartirishi hamda qayd qoʻshishi mumkin.",
  "marketplace.plugin.appsignal.app":
    "Brauzer orqali kiriladigan AppSignal MCP serveri orqali xato hodisalari, unumdorlik, jurnallar, metrikalar va boshqaruv panellari.",
  "marketplace.plugin.appsignal.prompt.newErrors":
    "Oxirgi joylashtirishdan beri ishlab chiqarish ilovamda qanday yangi xatolar yuz berdi?",
  "marketplace.plugin.appsignal.prompt.slowActions": "Bu hafta qaysi amallar eng sekin boʻldi va nega?",
  "marketplace.plugin.appsignal.prompt.uptime":
    "Oxirgi 24 soatda biror ishga layoqatlilik monitori yoki tekshiruv muvaffaqiyatsiz boʻldimi?",
  "marketplace.plugin.cloud66.tagline": "Ilovalar, joylashtirishlar va serverlar",
  "marketplace.plugin.cloud66.description":
    "Cloud 66 agentlarga hisoblar, ilovalar, serverlar va bulutlar roʻyxatini koʻrish, joylashtirishlar va ularning jurnallarini oʻqish, joylashtirishlarni boshlash, joylashtirish profillarini boshqarish hamda Deploy v3 klasterlarini yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Cloud 66 hisobiga kiradi va rozilik sahifasida ruxsatlarni tanlaydi. Agentlar foydalanuvchining Cloud 66 roli ruxsat berganidan ortigʻini qila olmaydi. Joylashtirish va server yaratish pullik boʻlishi mumkin. Ilovani yoki joylashtirish profilini oʻchirish yoxud bulut qoʻshish uchun Cloud 66 agentdan tasdiqlash havolasini koʻrsatishni soʻraydi. Chat uni koʻrsata olmasa, bu amallarni Cloud 66 boshqaruv panelida bajaring.",
  "marketplace.plugin.cloud66.app":
    "Brauzer orqali kiriladigan Cloud 66 MCP serveri orqali ilovalar, joylashtirishlar, serverlar, bulutlar va klasterlar.",
  "marketplace.plugin.cloud66.prompt.applications": "Cloud 66 hisoblarimda qaysi ilovalar bor?",
  "marketplace.plugin.cloud66.prompt.failedDeploy":
    "Ilovamning oxirgi joylashtiruvi nega muvaffaqiyatsiz tugadi? Uning jurnallarini oʻqi.",
  "marketplace.plugin.cloud66.prompt.deploy": "Staging ilovamni joylashtir va tugagach menga xabar ber.",
  "marketplace.plugin.openpanel.tagline": "Ochiq kodli veb va mahsulot tahlili",
  "marketplace.plugin.openpanel.description":
    "OpenPanel agentlarga OpenPanel da hodisalar, seanslar, profillar, voronkalar, ushlab qolish, eng mashhur sahifalar va manbalarni soʻrash hamda boshqaruv panellari va hisobotlarni oʻqish imkonini beradi. Oʻqish mijozi bitta loyihani koʻra oladi. Root mijozi tashkilotning barcha loyihalarini koʻra oladi va boshqaruv panellari hamda hisobotlarni ham oʻzgartira oladi. Settings → API Clients boʻlimidagi MCP tokeni bitta Authorization sarlavhasiga joylashtiriladi.",
  "marketplace.plugin.openpanel.app":
    "MCP tokenli OpenPanel MCP serveri orqali hodisalar, seanslar, profillar, voronkalar, ushlab qolish va boshqaruv panellari.",
  "marketplace.plugin.openpanel.prompt.overview":
    "Oxirgi 7 kunda oldingi haftaga nisbatan nechta tashrif buyuruvchi va seans boʻldi?",
  "marketplace.plugin.openpanel.prompt.funnel":
    "Oxirgi 30 kunlik roʻyxatdan oʻtish voronkasini va eng katta tushish boʻlgan bosqichni koʻrsat.",
  "marketplace.plugin.openpanel.prompt.retention":
    "Bu oy roʻyxatdan oʻtgan foydalanuvchilarning haftalik ushlab qolish koʻrsatkichi qanday?",
  "marketplace.plugin.bulkpublish.tagline": "Ijtimoiy tarmoqlarda rejalashtirish",
  "marketplace.plugin.bulkpublish.description":
    "BulkPublish agentlarga ulangan ijtimoiy tarmoq kanallaringiz roʻyxatini koʻrish, tasvirlar va video yuklash hamda Instagram, TikTok, YouTube, LinkedIn, X va Pinterest kabi 15 ta tarmoqda postlar qoralamasini tuzish, rejalashtirish yoki joylash imkonini beradi. Agentlar shuningdek post tahlillarini oʻqishi hamda Inbox dagi izohlar, shaxsiy xabarlar va sharhlarni oʻqishi va javob berishi mumkin. Brauzer orqali BulkPublish hisobingizga kiring. Agentlar postni darhol joylashi mumkin, shuning uchun har bir postni tasdiqlashdan oldin koʻrib chiqing.",
  "marketplace.plugin.bulkpublish.app":
    "Brauzer orqali kiriladigan BulkPublish MCP serveri orqali kanallar, postlar, media, tahlillar va Inbox.",
  "marketplace.plugin.bulkpublish.prompt.channels": "BulkPublish ga qaysi ijtimoiy tarmoq kanallari ulangan?",
  "marketplace.plugin.bulkpublish.prompt.week": "Kelasi haftaga qaysi postlar rejalashtirilgan?",
  "marketplace.plugin.bulkpublish.prompt.draft":
    "Yangi relizimiz haqida LinkedIn posti qoralamasini yoz, lekin uni rejalashtirma.",
  "marketplace.plugin.1inch.tagline": "API hujjatlari va SDK misollari",
  "marketplace.plugin.1inch.description":
    "1inch agentlarga 1inch Business API hujjatlarini qidirish hamda almashtirishlar, limit buyurtmalar va boshqa integratsiyalar uchun SDK kod misollarini oʻqish imkonini beradi. Hujjatlarni qidirish va SDK misollari uchun hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.1inch.app":
    "Kirish talab qilinmaydigan 1inch MCP serveri orqali 1inch hujjatlarini qidirish va SDK misollari.",
  "marketplace.plugin.1inch.prompt.swapApi":
    "1inch API bilan almashtirish narxini qanday olaman? Soʻrov parametrlarini koʻrsat.",
  "marketplace.plugin.1inch.prompt.sdkExample": "Limit buyurtma yaratish uchun SDK misolini koʻrsat.",
  "marketplace.plugin.1inch.prompt.chains": "1inch Swap API qaysi tarmoqlarni qoʻllab-quvvatlaydi?",
  "marketplace.plugin.21st.tagline": "React UI komponentlari katalogi",
  "marketplace.plugin.21st.description":
    "21st agentlarga React UI komponentlari katalogini qidirish va tanlangan komponentlarni loyihaga qoʻshish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz 21st hisobiga kiradi.",
  "marketplace.plugin.21st.app":
    "Brauzer orqali kiriladigan 21st MCP serveri orqali UI komponentlarini qidirish va oʻrnatish.",
  "marketplace.plugin.21st.prompt.pricingTable":
    "Ushbu landing sahifaga mos keladigan narxlar jadvali komponentini top.",
  "marketplace.plugin.21st.prompt.navbar": "Sarlavha qismiga moslashuvchan navigatsiya paneli komponentini qoʻsh.",
  "marketplace.plugin.21st.prompt.compare":
    "Uchta sana tanlagich komponentini koʻrsat va ularning proplarini taqqosla.",
  "marketplace.plugin.2chat.tagline": "WhatsApp, SMS va ovozli aloqa",
  "marketplace.plugin.2chat.description":
    "2Chat agentlarga kirilgan hisobning 2Chat raqamlarida WhatsApp va SMS suhbatlarini oʻqish, kontaktlarni topish va qoʻshish hamda javob qoralamalarini yozish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz 2Chat hisobiga kiradi.",
  "marketplace.plugin.2chat.app":
    "Brauzer orqali kiriladigan 2Chat MCP serveri orqali WhatsApp, SMS, kontakt va qoʻngʻiroq vositalari.",
  "marketplace.plugin.2chat.prompt.unread": "Hali javob berilmagan WhatsApp suhbatlarini umumlashtir.",
  "marketplace.plugin.2chat.prompt.contact": "Ana Ruiz uchun telefon raqami va kompaniyasi bilan kontakt qoʻsh.",
  "marketplace.plugin.2chat.prompt.draftReply":
    "Ushbu mijozning yetkazib berish sanasi haqidagi oxirgi xabariga javob qoralamasini yoz.",
  "marketplace.plugin.adobeAnalytics.tagline": "Veb-tahlil hisobotlari va segmentlar",
  "marketplace.plugin.adobeAnalytics.description":
    "Adobe Analytics agentlarga hisobot toʻplamlari, oʻlchamlar, metrikalar, segmentlar va Workspace loyihalarini topish hamda reyting va dinamika hisobotlarini ishga tushirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Adobe ID si bilan kiradi va tashkilotni tanlaydi. Adobe administratori avval hisobga MCP Read-only Access yoki MCP Full Access berishi kerak. MCP Full Access bilan agentlar segmentlar, hisoblangan metrikalar, sana oraliqlari va Workspace loyihalarini ham yaratishi va yangilashi mumkin.",
  "marketplace.plugin.adobeAnalytics.app":
    "Brauzer orqali kiriladigan Adobe MCP serveri orqali hisobot toʻplamlari, hisobotlar, segmentlar va Workspace loyihalari.",
  "marketplace.plugin.adobeAnalytics.prompt.topPages": "Oʻtgan hafta qaysi sahifalarga eng koʻp tashrif buyurildi?",
  "marketplace.plugin.adobeAnalytics.prompt.trend":
    "Bu oydagi kunlik buyurtmalarni koʻrsat va oʻtgan oy bilan taqqosla.",
  "marketplace.plugin.adobeAnalytics.prompt.segment":
    "Mobil tashrif buyuruvchilar uchun qaysi segmentlarimiz bor va ular qanday aniqlangan?",
  "marketplace.plugin.adspirer.tagline": "Reklama kampaniyalari hisoboti",
  "marketplace.plugin.adspirer.description":
    "Adspirer agentlarga foydalanuvchi Adspirer da ulagan Google Ads, Meta Ads, LinkedIn Ads va TikTok Ads hisoblarida kampaniya natijalarini oʻqish va kampaniya oʻzgarishlari qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Adspirer hisobiga kiradi.",
  "marketplace.plugin.adspirer.app":
    "Brauzer orqali kiriladigan Adspirer MCP serveri orqali reklama hisoblari hisoboti va kampaniyalarni boshqarish.",
  "marketplace.plugin.adspirer.prompt.weekly":
    "Oʻtgan hafta Google Ads kampaniyalarim oldingi haftaga nisbatan qanday ishladi?",
  "marketplace.plugin.adspirer.prompt.waste": "Bu oy qaysi kalit soʻzlar konversiyasiz eng koʻp xarajat qildi?",
  "marketplace.plugin.adspirer.prompt.draftAds":
    "Bahorgi chegirma kampaniyasi uchun uchta yangi reklama sarlavhasi qoralamasini tuz.",
  "marketplace.plugin.affinity.tagline": "Bitimlar uchun munosabatlar CRM tizimi",
  "marketplace.plugin.affinity.description":
    "Affinity agentlarga kirilgan hisobning CRM tizimida odamlar, kompaniyalar va imkoniyatlarni qidirish, qaydlar va aloqa tarixini oʻqish hamda roʻyxatlarni yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Affinity hisobiga kiradi.",
  "marketplace.plugin.affinity.app":
    "Brauzer orqali kiriladigan Affinity MCP serveri orqali CRM qidiruvi, qaydlar va roʻyxatlarni yangilash.",
  "marketplace.plugin.affinity.prompt.whoKnows": "Jamoamda ushbu kompaniya bilan eng kuchli aloqaga kim ega?",
  "marketplace.plugin.affinity.prompt.pipeline":
    "30 kun ichida aloqa boʻlmagan voronka roʻyxatimdagi bitimlarni umumlashtir.",
  "marketplace.plugin.affinity.prompt.meetingPrep":
    "Qaydlarimiz va oldingi xatlarimiz asosida ushbu asoschi haqida qisqacha maʼlumotnoma tayyorla.",
  "marketplace.plugin.agentmail.tagline": "Agentlar uchun elektron pochta qutilari",
  "marketplace.plugin.agentmail.description":
    "AgentMail agentlarga elektron pochta qutilarini yaratish, tarmoqlarni oʻqish hamda oʻsha qutilardan xabarlar qoralamasini yozish va yuborish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz AgentMail hisobiga kiradi.",
  "marketplace.plugin.agentmail.app":
    "Brauzer orqali kiriladigan AgentMail MCP serveri orqali pochta qutisi, tarmoq va xabar vositalari.",
  "marketplace.plugin.agentmail.prompt.newInbox": "Qoʻllab-quvvatlash agenti uchun pochta qutisi yarat.",
  "marketplace.plugin.agentmail.prompt.summarize":
    "Qoʻllab-quvvatlash pochta qutisidagi oʻqilmagan tarmoqlarni umumlashtir.",
  "marketplace.plugin.agentmail.prompt.draft": "Toʻlov tarmogʻidagi eng oxirgi xabarga javob qoralamasini yoz.",
  "marketplace.plugin.ahrefs.tagline": "SEO va kalit soʻz maʼlumotlari",
  "marketplace.plugin.ahrefs.description":
    "Ahrefs agentlarga Ahrefs maʼlumotlari yordamida kalit soʻzlar, tashqi havolalar, organik trafik va raqobatchi saytlarni tadqiq qilish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Ahrefs hisobiga kiradi.",
  "marketplace.plugin.ahrefs.app":
    "Brauzer orqali kiriladigan Ahrefs MCP serveri orqali kalit soʻzlar, tashqi havolalar va sayt tadqiqoti.",
  "marketplace.plugin.ahrefs.prompt.keywords": "Uy espresso mashinalari haqida raqobati past kalit soʻzlarni top.",
  "marketplace.plugin.ahrefs.prompt.competitors":
    "Ushbu raqobatchiga eng koʻp organik trafikni qaysi sahifalar keltirmoqda?",
  "marketplace.plugin.ahrefs.prompt.backlinks":
    "Oxirgi 30 kunda saytimizga qoʻshilgan yangi tashqi havolalarni sanab ber.",
  "marketplace.plugin.airwallex.tagline": "Biznes hisoblari va kartalar",
  "marketplace.plugin.airwallex.description":
    "Airwallex agentlarga kirilgan foydalanuvchining ishchi hisobida balanslar va tranzaksiyalarni oʻqish, pul oqimi hisobotlarini tuzish, oluvchilarni yaratish va kartalar chiqarish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Airwallex hisobiga kiradi.",
  "marketplace.plugin.airwallex.app":
    "Brauzer orqali kiriladigan Airwallex MCP serveri orqali balanslar, tranzaksiyalar, hisobotlar, oluvchilar va kartalar.",
  "marketplace.plugin.airwallex.prompt.balances": "Bugun har bir valyutadagi balanslarim qancha?",
  "marketplace.plugin.airwallex.prompt.cashflow": "Oʻtgan oy uchun pul oqimi hisobotini tuz.",
  "marketplace.plugin.airwallex.prompt.cardSpend": "Bu chorakda qaysi kartalar eng koʻp xarajat qildi?",
  "marketplace.plugin.akiflow.tagline": "Vazifalar va taqvimni rejalashtirish",
  "marketplace.plugin.akiflow.description":
    "Akiflow agentlarga kirilgan hisobda vazifalarni oʻqish va qoʻshish, kunni rejalashtirish va taqvim tadbirlarini tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Akiflow hisobiga kiradi.",
  "marketplace.plugin.akiflow.app":
    "Brauzer orqali kiriladigan Akiflow MCP serveri orqali vazifa, taqvim va rejalashtirish vositalari.",
  "marketplace.plugin.akiflow.prompt.today": "Bugungi rejamda nimalar bor?",
  "marketplace.plugin.akiflow.prompt.addTask":
    "Juma kuni ertalab shartnoma qoralamasini koʻrib chiqish vazifasini qoʻsh.",
  "marketplace.plugin.akiflow.prompt.freeTime": "Bu hafta chuqur ishlash uchun qachon ikki soat boʻsh vaqtim bor?",
  "marketplace.plugin.aleph.tagline": "FP&A uchun moliyaviy maʼlumotlar",
  "marketplace.plugin.aleph.description":
    "Aleph agentlarga kirilgan foydalanuvchining Aleph ish maydonidagi moliyaviy maʼlumotlar, hisobotlar va modellarni soʻrash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Aleph hisobiga kiradi.",
  "marketplace.plugin.aleph.app":
    "Brauzer orqali kiriladigan Aleph MCP serveri orqali moliyaviy maʼlumotlar va hisobot soʻrovlari.",
  "marketplace.plugin.aleph.prompt.variance":
    "Oʻtgan chorakdagi budjet va haqiqiy koʻrsatkichlar orasidagi farqni tushuntir.",
  "marketplace.plugin.aleph.prompt.burn": "Oxirgi olti oydagi oylik xarajat surʼatimiz qanday?",
  "marketplace.plugin.aleph.prompt.boardSummary":
    "Kengash toʻplami uchun daromad va marja tendensiyalarining qisqacha mazmunini tuz.",
  "marketplace.plugin.algolia.tagline": "Qidiruv indeksini boshqarish",
  "marketplace.plugin.algolia.description":
    "Algolia agentlarga kirilgan foydalanuvchi kira oladigan ilovalarda indekslarni qidirish, indeks sozlamalarini oʻqish va yangilash hamda qidiruv tahlillarini tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Algolia hisobiga kiradi.",
  "marketplace.plugin.algolia.app":
    "Brauzer orqali kiriladigan Algolia MCP serveri orqali indeks qidiruvi, sozlamalar va tahlillar.",
  "marketplace.plugin.algolia.prompt.noResults": "Oʻtgan hafta qaysi qidiruv soʻrovlari hech qanday natija qaytarmadi?",
  "marketplace.plugin.algolia.prompt.settings":
    "products indeksining qidiriladigan atributlari va reyting sozlamalarini koʻrsat.",
  "marketplace.plugin.algolia.prompt.testQuery":
    "products indeksida “running shoes” soʻrovini qidir va tartiblashni tushuntir.",
  "marketplace.plugin.allo.tagline": "Biznes telefoni va SMS",
  "marketplace.plugin.allo.description":
    "Allo agentlarga kirilgan ish maydonida qoʻngʻiroq transkriptlari va SMS larni oʻqish, kontaktlarni topish va yangilash hamda matnli xabarlar qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Allo hisobiga kiradi.",
  "marketplace.plugin.allo.app":
    "Brauzer orqali kiriladigan Allo MCP serveri orqali qoʻngʻiroq, SMS va kontakt vositalari.",
  "marketplace.plugin.allo.prompt.missed":
    "Bugun qaysi qoʻngʻiroqlarni oʻtkazib yubordim va qoʻngʻiroq qilganlar nima istashdi?",
  "marketplace.plugin.allo.prompt.transcript": "Ushbu mijoz bilan oxirgi qoʻngʻirogʻimni umumlashtir.",
  "marketplace.plugin.allo.prompt.contact": "Tom Becker kontaktini yangi kompaniya nomi bilan yangila.",
  "marketplace.plugin.alphavantage.tagline": "Aksiya va bozor maʼlumotlari",
  "marketplace.plugin.alphavantage.description":
    "Alpha Vantage agentlarga aksiya narxlari, kompaniya fundamental koʻrsatkichlari, valyuta va kripto kurslari, iqtisodiy koʻrsatkichlar hamda texnik indikatorlarni tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Alpha Vantage hisobiga kiradi.",
  "marketplace.plugin.alphavantage.app":
    "Brauzer orqali kiriladigan Alpha Vantage MCP serveri orqali bozor narxlari, fundamental koʻrsatkichlar va indikatorlar.",
  "marketplace.plugin.alphavantage.prompt.quote": "MSFT ning eng oxirgi narxi va kunlik oʻzgarishi qancha?",
  "marketplace.plugin.alphavantage.prompt.earnings":
    "AAPL va GOOGL ning oxirgi toʻrt choraklik daromadlarini taqqosla.",
  "marketplace.plugin.alphavantage.prompt.rsi": "Oxirgi oy davomida NVDA uchun 14 kunlik RSI ni koʻrsat.",
  "marketplace.plugin.amplemarket.tagline": "Sotuv lidlarini qidirish va boyitish",
  "marketplace.plugin.amplemarket.description":
    "Amplemarket agentlarga kirilgan hisobda lidlarni topish va tadqiq qilish, kompaniyalar va kontaktlarni boyitish, murojaat faolligini koʻrib chiqish hamda roʻyxatlarga lid qoʻshish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Amplemarket hisobiga kiradi.",
  "marketplace.plugin.amplemarket.app":
    "Brauzer orqali kiriladigan Amplemarket MCP serveri orqali lid qidiruvi, boyitish va murojaat maʼlumotlari.",
  "marketplace.plugin.amplemarket.prompt.findLeads":
    "Germaniyadagi 200 dan 1 000 gacha xodimi bor logistika kompaniyalarining moliya rahbarlarini top.",
  "marketplace.plugin.amplemarket.prompt.account":
    "Ushbu kompaniyani tadqiq qil: texnologik stek, yaqinda yollanganlar va moliyalashtirish.",
  "marketplace.plugin.amplemarket.prompt.touchpoints":
    "Ushbu elektron pochta manzili bilan oldingi aloqalarimiz qanday boʻlgan?",
  "marketplace.plugin.amplitude.tagline": "Mahsulot tahlili",
  "marketplace.plugin.amplitude.description":
    "Amplitude agentlarga kirilgan foydalanuvchi kira oladigan loyihalarda hodisalar, grafiklar, boshqaruv panellari va tajribalarni soʻrash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Amplitude hisobiga kiradi.",
  "marketplace.plugin.amplitude.app":
    "Brauzer orqali kiriladigan Amplitude MCP serveri orqali mahsulot tahlili soʻrovlari va grafiklari.",
  "marketplace.plugin.amplitude.prompt.retention":
    "Oxirgi relizdan keyin birinchi haftalik ushlab qolish qanday oʻzgardi?",
  "marketplace.plugin.amplitude.prompt.funnel":
    "Roʻyxatdan oʻtish voronkasida foydalanuvchilar qayerda chiqib ketmoqda?",
  "marketplace.plugin.amplitude.prompt.experiment": "Davom etayotgan toʻlov tajribasi natijalarini umumlashtir.",
  "marketplace.plugin.ando.tagline": "Agentlar bilan jamoaviy chat",
  "marketplace.plugin.ando.description":
    "Ando agentlarga ish maydoniga aʼzo sifatida qoʻshilish, kanallar va tarmoqlarni oʻqish hamda xabarlar joylash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Ando hisobiga kiradi.",
  "marketplace.plugin.ando.app":
    "Brauzer orqali kiriladigan Ando MCP serveri orqali kanal, tarmoq va xabar vositalari.",
  "marketplace.plugin.ando.prompt.catchUp": "Bugun mahsulot kanalida nimalar boʻlganini umumlashtir.",
  "marketplace.plugin.ando.prompt.mentions": "Qaysi tarmoqlarda meni belgilashgan va hali javob kerak?",
  "marketplace.plugin.ando.prompt.draftUpdate": "Ishga tushirish tarmogʻi uchun holat yangilanishi qoralamasini yoz.",
  "marketplace.plugin.apify.tagline": "Vebdan maʼlumot yigʻish va avtomatlashtirish",
  "marketplace.plugin.apify.description":
    "Apify agentlarga Apify Store da qidirish, veb-maʼlumotlarni yigʻuvchi va ajratib oluvchi Actor larni ishga tushirish hamda natijalarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Apify hisobiga kiradi.",
  "marketplace.plugin.apify.app":
    "Brauzer orqali kiriladigan Apify MCP serveri orqali Actor qidiruvi, ishga tushirishlar va dataset natijalari.",
  "marketplace.plugin.apify.prompt.findActor": "Google Maps dan sharhlarni ajratib oladigan Actor top.",
  "marketplace.plugin.apify.prompt.scrape": "Ushbu turkum sahifasidan mahsulot nomlari va narxlarini yigʻib ol.",
  "marketplace.plugin.apify.prompt.lastRun": "Oxirgi Actor ishga tushirishim natijalarini koʻrsat.",
  "marketplace.plugin.apollo.tagline": "B2B kontaktlar va mijoz qidirish",
  "marketplace.plugin.apollo.description":
    "Apollo agentlarga kirilgan hisobda B2B kontaktlar va kompaniyalarni qidirish, yozuvlarni boyitish va ketma-ketliklarni koʻrib chiqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Apollo hisobiga kiradi.",
  "marketplace.plugin.apollo.app":
    "Brauzer orqali kiriladigan Apollo MCP serveri orqali kontakt qidiruvi, boyitish va ketma-ketliklar.",
  "marketplace.plugin.apollo.prompt.findContacts":
    "Londondagi fintex kompaniyalarining muhandislik boʻyicha vitse-prezidentlarini top.",
  "marketplace.plugin.apollo.prompt.enrich": "Ushbu kompaniyalar roʻyxatini hajmi, sohasi va joylashuvi bilan boyit.",
  "marketplace.plugin.apollo.prompt.sequences":
    "Bu oy qaysi ketma-ketliklarim eng yaxshi javob koʻrsatkichiga ega boʻldi?",
  "marketplace.plugin.artie.tagline": "Real vaqtli maʼlumot konveyerlari",
  "marketplace.plugin.artie.description":
    "Artie agentlarga kirilgan hisobning real vaqtli maʼlumotlar bazasi replikatsiya konveyerlarini yaratish, tekshirish va boshqarish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Artie hisobiga kiradi.",
  "marketplace.plugin.artie.app":
    "Brauzer orqali kiriladigan Artie MCP serveri orqali konveyerlarni sozlash, holat va boshqaruv.",
  "marketplace.plugin.artie.prompt.status": "Hozir qaysi konveyerlarimda xato yoki kechikish bor?",
  "marketplace.plugin.artie.prompt.tables":
    "Postgres konveyeri Snowflake ga replikatsiya qiladigan jadvallarni sanab ber.",
  "marketplace.plugin.artie.prompt.newPipeline":
    "MySQL maʼlumotlar bazamizdan BigQuery ga konveyer sozlashda yordam ber.",
  "marketplace.plugin.atlan.tagline": "Maʼlumotlar katalogi va kelib chiqishi",
  "marketplace.plugin.atlan.description":
    "Atlan agentlarga kirilgan foydalanuvchi ruxsatlari bilan maʼlumot aktivlarini qidirish, kelib chiqishi va egaligini oʻqish hamda aktiv metamaʼlumotlarini yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Atlan hisobiga kiradi.",
  "marketplace.plugin.atlan.app":
    "Brauzer orqali kiriladigan Atlan MCP serveri orqali aktiv qidiruvi, kelib chiqishi va metamaʼlumotlar.",
  "marketplace.plugin.atlan.prompt.findTable": "Tasdiqlangan daromad raqamlari qaysi jadvalda saqlanadi?",
  "marketplace.plugin.atlan.prompt.lineage": "Oylik ketish boshqaruv panelining yuqori oqim kelib chiqishini koʻrsat.",
  "marketplace.plugin.atlan.prompt.owner":
    "orders jadvalining egasi kim va undan qaysi boshqaruv panellari foydalanadi?",
  "marketplace.plugin.attio.tagline": "CRM yozuvlari va bitimlar",
  "marketplace.plugin.attio.description":
    "Attio agentlarga kirilgan hisobning ish maydonida yozuvlarni qidirish, bitimlarni yangilash, qaydlar kiritish va vazifalar yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Attio hisobiga kiradi.",
  "marketplace.plugin.attio.app":
    "Brauzer orqali kiriladigan Attio MCP serveri orqali yozuv qidiruvi, bitim yangilanishlari, qaydlar va vazifalar.",
  "marketplace.plugin.attio.prompt.staleDeals": "Oxirgi ikki haftada faolligi boʻlmagan ochiq bitimlar qaysilar?",
  "marketplace.plugin.attio.prompt.logNote": "Bugungi qoʻngʻiroqdagi fikrlar bilan Acme bitimiga qayd kirit.",
  "marketplace.plugin.attio.prompt.followUp": "Kelasi seshanba kuni ushbu kontakt bilan bogʻlanish uchun vazifa yarat.",
  "marketplace.plugin.awsKnowledge.tagline": "AWS hujjatlarini qidirish",
  "marketplace.plugin.awsKnowledge.description":
    "AWS Knowledge agentlarga dolzarb AWS hujjatlarini qidirish va oʻqish hamda har bir AWS Region da qaysi xizmatlar va funksiyalar mavjudligini tekshirish imkonini beradi. Unga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.awsKnowledge.app":
    "Kirish talab qilinmaydigan AWS Knowledge MCP serveri orqali AWS hujjatlarini qidirish va mintaqaviy mavjudlik.",
  "marketplace.plugin.awsKnowledge.prompt.region": "Amazon Bedrock eu-central-1 mintaqasida mavjudmi?",
  "marketplace.plugin.awsKnowledge.prompt.bestPractice":
    "AWS hujjatlari S3 chelaklariga kirishni nazorat qilish uchun nimani tavsiya qiladi?",
  "marketplace.plugin.awsKnowledge.prompt.limits":
    "Standart Lambda parallellik limitlari qancha va ularni qanday oshiraman?",
  "marketplace.plugin.base44.tagline": "AI ilova yaratuvchi",
  "marketplace.plugin.base44.description":
    "Base44 agentlarga Base44 loyihalarini yaratish va boshqarish, sandbox da ilova kodini tahrirlash hamda Base44 platforma API sini chaqirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Base44 hisobiga kiradi.",
  "marketplace.plugin.base44.app":
    "Brauzer orqali kiriladigan Base44 MCP serveri orqali loyiha, ilova kodi va platforma vositalari.",
  "marketplace.plugin.base44.prompt.listApps":
    "Base44 ilovalarimni va har biri oxirgi marta qachon oʻzgartirilganini sanab ber.",
  "marketplace.plugin.base44.prompt.newApp": "Majlis xonalarini band qilish uchun Base44 ilovasi yarat.",
  "marketplace.plugin.base44.prompt.fix": "Ilovamning roʻyxatdan oʻtish sahifasidagi forma tekshiruvini tuzat.",
  "marketplace.plugin.basecamp.tagline": "Loyihalar, vazifalar va xabarlar",
  "marketplace.plugin.basecamp.description":
    "Basecamp agentlarga kirilgan foydalanuvchining mavjud ruxsatlari bilan loyihalar va xabar tarmoqlarini oʻqish, vazifalar qoʻshish va yangilanishlar joylash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Basecamp hisobiga kiradi.",
  "marketplace.plugin.basecamp.app":
    "Brauzer orqali kiriladigan Basecamp MCP serveri orqali loyiha, vazifa va xabar vositalari.",
  "marketplace.plugin.basecamp.prompt.catchUp":
    "Bu hafta veb-sayt qayta dizayni loyihasidagi yangiliklarni qisqacha aytib ber.",
  "marketplace.plugin.basecamp.prompt.overdue": "Menga tayinlangan qaysi vazifalarning muddati oʻtgan?",
  "marketplace.plugin.basecamp.prompt.addTodo":
    "Payshanbagacha ishga tushirish chek-listini koʻrib chiqish vazifasini qoʻsh.",
  "marketplace.plugin.beehiiv.tagline": "Axborot byulleteni postlari va obunachilar",
  "marketplace.plugin.beehiiv.description":
    "beehiiv agentlarga kirilgan hisob nashrlarida postlar, obunachilar va samaradorlik maʼlumotlarini oʻqish hamda postlar qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz beehiiv hisobiga kiradi.",
  "marketplace.plugin.beehiiv.app":
    "Brauzer orqali kiriladigan beehiiv MCP serveri orqali post, obunachi va tahlil vositalari.",
  "marketplace.plugin.beehiiv.prompt.topPosts":
    "Oxirgi oʻnta postimdan qaysilari eng yaxshi ochilish va bosish koʻrsatkichlariga ega boʻldi?",
  "marketplace.plugin.beehiiv.prompt.growth": "Bu oy obunachilarim soni qanday oʻzgardi va qaysi manbalardan keldi?",
  "marketplace.plugin.beehiiv.prompt.draftPost": "Yangi narxlarimizni eʼlon qiluvchi post qoralamasini yoz.",
  "marketplace.plugin.betterstack.tagline": "Ishga layoqatlilik, jurnallar va hodisalar",
  "marketplace.plugin.betterstack.description":
    "Better Stack agentlarga kirilgan jamoada monitorlar va hodisalarni tekshirish, jurnallar va metrikalarni soʻrash hamda navbatchilik jadvallarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Better Stack hisobiga kiradi.",
  "marketplace.plugin.betterstack.app":
    "Brauzer orqali kiriladigan Better Stack MCP serveri orqali monitor, hodisa va jurnal vositalari.",
  "marketplace.plugin.betterstack.prompt.incidents": "Qaysi hodisalar ochiq va ularga nima sabab boʻlgan?",
  "marketplace.plugin.betterstack.prompt.errors": "Oxirgi bir soatda API jurnallarida eng koʻp uchragan xatolarni top.",
  "marketplace.plugin.betterstack.prompt.onCall": "Bu dam olish kunlari kim navbatchi?",
  "marketplace.plugin.bird.tagline": "Email, SMS va WhatsApp API lari",
  "marketplace.plugin.bird.description":
    "Bird agentlarga kirilgan hisobning ish maydonida email, SMS va WhatsApp xabarlarini yuborish, domenlarni tasdiqlash, raqamlarni boshqarish va xabarlar yetkazilishini tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Bird hisobiga kiradi.",
  "marketplace.plugin.bird.app":
    "Brauzer orqali kiriladigan Bird MCP serveri orqali xabarlar, domen, raqam va yetkazilish vositalari.",
  "marketplace.plugin.bird.prompt.delivery": "Ushbu manzilga yuborilgan oxirgi parol tiklash xati nega yetib bormadi?",
  "marketplace.plugin.bird.prompt.domain":
    "Yuboruvchi domenimizning DNS yozuvlarini tekshir va nima yetishmayotganini ayt.",
  "marketplace.plugin.bird.prompt.testSms": "Yangi shablon bilan oʻz raqamimga sinov SMS yubor.",
  "marketplace.plugin.blotato.tagline": "Ijtimoiy tarmoqlarda nashr etish",
  "marketplace.plugin.blotato.description":
    "Blotato agentlarga foydalanuvchi Blotato da ulagan ijtimoiy tarmoq hisoblariga postlar qoralamasini yozish, rejalashtirish va joylash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Blotato hisobiga kiradi.",
  "marketplace.plugin.blotato.app":
    "Brauzer orqali kiriladigan Blotato MCP serveri orqali post qoralamasi, rejalashtirish va nashr etish.",
  "marketplace.plugin.blotato.prompt.draftThread": "Ushbu blog maqolasidan LinkedIn posti qoralamasini yoz.",
  "marketplace.plugin.blotato.prompt.schedule": "Ushbu postni seshanba kuni soat 9:00 ga X hisobim uchun rejalashtir.",
  "marketplace.plugin.blotato.prompt.queue": "Bu haftaga qaysi postlar rejalashtirilgan?",
  "marketplace.plugin.brex.tagline": "Xarajatlar, kartalar va hisoblar",
  "marketplace.plugin.brex.description":
    "Brex agentlarga kirilgan foydalanuvchi hisobida xarajatlar, foydalanuvchilar, kartalar, bank tranzaksiyalari va toʻlov hisoblarini tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Brex hisobiga kiradi.",
  "marketplace.plugin.brex.app":
    "Brauzer orqali kiriladigan Brex MCP serveri orqali xarajatlar, kartalar, tranzaksiyalar va hisoblarni qidirish.",
  "marketplace.plugin.brex.prompt.missingReceipts": "Bu oydagi qaysi xarajatlarimning cheklari yoʻq?",
  "marketplace.plugin.brex.prompt.teamSpend": "Oʻtgan chorakdagi karta xarajatlarini jamoalar boʻyicha umumlashtir.",
  "marketplace.plugin.brex.prompt.bills": "Keyingi ikki hafta ichida qaysi hisoblarni toʻlash kerak?",
  "marketplace.plugin.brightdata.tagline": "Veb-qidiruv va maʼlumot yigʻish",
  "marketplace.plugin.brightdata.description":
    "Bright Data agentlarga Bright Data ning blokdan chiqarish va brauzer infratuzilmasi orqali internetda qidirish, sahifalarni Markdown sifatida oʻqish hamda ochiq saytlardan tuzilgan maʼlumotlarni yigʻish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Bright Data hisobiga kiradi va soʻrovlar oʻsha hisob kvotasidan foydalanadi.",
  "marketplace.plugin.brightdata.app":
    "Brauzer orqali kiriladigan Bright Data MCP serveri orqali veb-qidiruv, sahifa yigʻish va tuzilgan veb-maʼlumotlar.",
  "marketplace.plugin.brightdata.prompt.search":
    "Ushbu mahsulot boʻyicha yaqindagi sharhlarni internetdan qidir va ularni umumlashtir.",
  "marketplace.plugin.brightdata.prompt.scrape":
    "Ushbu sahifani Markdown sifatida oʻqi va unda koʻrsatilgan narxlarni sanab ber.",
  "marketplace.plugin.brightdata.prompt.compare":
    "Ushbu uchta raqobatchining ochiq narxlar sahifalarini yigʻib ol va tariflarni taqqosla.",
  "marketplace.plugin.browserless.tagline": "Agentlar uchun bulutli brauzerlar",
  "marketplace.plugin.browserless.description":
    "Browserless agentlarga hatto JavaScript talab qiladigan saytlarda ham xostlangan brauzerda sahifalarni ochish, ularning mazmunini oʻqish, skrinshot olish va PDF yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Browserless hisobiga kiradi.",
  "marketplace.plugin.browserless.app":
    "Brauzer orqali kiriladigan Browserless MCP serveri orqali xostlangan brauzer seanslari, sahifa tarkibi, skrinshotlar va PDF lar.",
  "marketplace.plugin.browserless.prompt.readPage": "Ushbu sahifani brauzerda och va uning asosiy matnini ber.",
  "marketplace.plugin.browserless.prompt.screenshot": "Narxlar sahifamizning toʻliq sahifali skrinshotini ol.",
  "marketplace.plugin.browserless.prompt.pdf": "Ushbu maqoladan PDF yarat.",
  "marketplace.plugin.buffer.tagline": "Ijtimoiy tarmoqlarda rejalashtirish",
  "marketplace.plugin.buffer.description":
    "Buffer agentlarga ulangan kanallar, postlar navbati, qoralamalar va gʻoyalarni oʻqish, post tahlillarini koʻrish hamda postlarni yozish, rejalashtirish yoki tahrirlash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Buffer hisobiga kiradi.",
  "marketplace.plugin.buffer.app":
    "Brauzer orqali kiriladigan Buffer MCP serveri orqali kanallar, navbat, qoralamalar, gʻoyalar va post tahlillari.",
  "marketplace.plugin.buffer.prompt.queue": "Bu hafta uchun Buffer navbatimda nimalar bor?",
  "marketplace.plugin.buffer.prompt.draft":
    "Yangi relizimiz haqida LinkedIn posti qoralamasini yoz va uni Buffer qoralamasi sifatida saqla.",
  "marketplace.plugin.buffer.prompt.analytics": "Oʻtgan oydagi postlarimdan qaysi biri eng koʻp faollik toʻpladi?",
  "marketplace.plugin.buildkite.tagline": "CI konveyerlari va yigʻishlar",
  "marketplace.plugin.buildkite.description":
    "Buildkite agentlarga kirilgan hisob tashkilotlarida konveyerlar, yigʻishlar, topshiriqlar, jurnallar va test natijalarini oʻqish hamda yigʻish nega muvaffaqiyatsiz tugaganini topish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Buildkite hisobiga kiradi.",
  "marketplace.plugin.buildkite.app":
    "Brauzer orqali kiriladigan Buildkite MCP serveri orqali konveyerlar, yigʻishlar, topshiriq jurnallari va test natijalari.",
  "marketplace.plugin.buildkite.prompt.failedBuild":
    "main tarmogʻidagi eng oxirgi yigʻish nega muvaffaqiyatsiz tugadi?",
  "marketplace.plugin.buildkite.prompt.flaky":
    "Oxirgi haftadagi yigʻishlarda qaysi testlar eng koʻp muvaffaqiyatsiz boʻldi?",
  "marketplace.plugin.buildkite.prompt.status": "Ushbu tarmoq uchun ochiq yigʻishlar holatini koʻrsat.",
  "marketplace.plugin.calendly.tagline": "Rejalashtirish va boʻsh vaqt",
  "marketplace.plugin.calendly.description":
    "Calendly agentlarga boʻsh vaqtni tekshirish, rejalashtirilgan tadbirlar va taklif qilinganlarni koʻrish hamda tadbir turlari va band qilish havolalarini boshqarish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Calendly hisobiga kiradi.",
  "marketplace.plugin.calendly.app":
    "Brauzer orqali kiriladigan Calendly MCP serveri orqali boʻsh vaqt, rejalashtirilgan tadbirlar va band qilish havolalari.",
  "marketplace.plugin.calendly.prompt.week": "Bu hafta qaysi Calendly uchrashuvlarim bor?",
  "marketplace.plugin.calendly.prompt.availability": "Payshanba kuni 30 daqiqalik uchrashuv uchun qachon boʻshman?",
  "marketplace.plugin.calendly.prompt.link": "Tanishuv qoʻngʻirogʻi tadbir turim uchun band qilish havolasini ber.",
  "marketplace.plugin.cartesia.tagline": "Nutq va ovozlar",
  "marketplace.plugin.cartesia.description":
    "Cartesia agentlarga matnni nutqqa aylantirish, audioni matnga oʻgirish hamda ovozlarni koʻrish, klonlash va mahalliylashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Cartesia hisobiga kiradi va har bir generatsiya oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.cartesia.app":
    "Brauzer orqali kiriladigan Cartesia MCP serveri orqali matnni nutqqa aylantirish, transkripsiya va ovozlarni boshqarish.",
  "marketplace.plugin.cartesia.prompt.speech":
    "Ushbu xatboshini iliq Cartesia ovozi bilan oʻqib ber va menga audioni taqdim et.",
  "marketplace.plugin.cartesia.prompt.voices": "Nemis tilida soʻzlashadigan Cartesia ovozlarini sanab ber.",
  "marketplace.plugin.cartesia.prompt.transcribe": "Ushbu audio faylni matnga oʻgir.",
  "marketplace.plugin.circleback.tagline": "Uchrashuv qaydlari va transkriptlar",
  "marketplace.plugin.circleback.description":
    "Circleback agentlarga uchrashuvlarni qidirish, qaydlar, transkriptlar va harakat bandlarini oʻqish hamda ulardagi odamlar va kompaniyalarni tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Circleback hisobiga kiradi.",
  "marketplace.plugin.circleback.app":
    "Brauzer orqali kiriladigan Circleback MCP serveri orqali uchrashuvlar, qaydlar, transkriptlar va harakat bandlari.",
  "marketplace.plugin.circleback.prompt.lastMeeting":
    "Acme bilan oxirgi uchrashuvimni va uning harakat bandlarini umumlashtir.",
  "marketplace.plugin.circleback.prompt.mentions":
    "Bu oydagi uchrashuv transkriptlarida narxlash haqida qayerda gapirilganini top.",
  "marketplace.plugin.circleback.prompt.openItems": "Menga tayinlangan qaysi harakat bandlari hali ham ochiq?",
  "marketplace.plugin.clarify.tagline": "Sanoat maʼlumotlari va signallar",
  "marketplace.plugin.clarify.description":
    "Clarify agentlarga kirilgan Clarify tashkilotining sanoat maʼlumotlaridan signallar, vaqt qatorlari va hodisalarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Clarify hisobiga kiradi.",
  "marketplace.plugin.clarify.app":
    "Brauzer orqali kiriladigan Clarify MCP serveri orqali sanoat signallari, vaqt qatorlari va hodisalar.",
  "marketplace.plugin.clarify.prompt.trend":
    "Oxirgi 24 soat ichida ushbu obyektdagi harorat signallari qanday oʻzgardi?",
  "marketplace.plugin.clarify.prompt.anomalies": "Bu hafta qaysi signallar oʻz meʼyoriy oraligʻidan chiqib ketdi?",
  "marketplace.plugin.clarify.prompt.find": "Nasos bosimini oʻlchaydigan signallarni top.",
  "marketplace.plugin.clerk.tagline": "Autentifikatsiya va foydalanuvchilar",
  "marketplace.plugin.clerk.description":
    "Clerk agentlarga Clerk ilovalarini yaratish va sozlash, autentifikatsiya sozlamalarini koʻrish, foydalanuvchilarni boshqarish va ishlab chiqarish nusxalarining DNS yozuvlarini tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Clerk hisobiga kiradi.",
  "marketplace.plugin.clerk.app":
    "Brauzer orqali kiriladigan Clerk MCP serveri orqali ilovalar, autentifikatsiya sozlamalari va foydalanuvchilar.",
  "marketplace.plugin.clerk.prompt.apps": "Clerk ilovalarim va ularning nusxalarini sanab ber.",
  "marketplace.plugin.clerk.prompt.signups": "Bu hafta ishlab chiqish nusxamda kimlar roʻyxatdan oʻtdi?",
  "marketplace.plugin.clerk.prompt.dns": "Ishlab chiqarish nusxamga yana qaysi DNS yozuvlari kerak?",
  "marketplace.plugin.clickhouse.tagline": "Faqat oʻqish uchun ClickHouse Cloud soʻrovlari",
  "marketplace.plugin.clickhouse.description":
    "ClickHouse Cloud agentlarga xizmatlar, maʼlumotlar bazalari va jadvallar roʻyxatini koʻrish, faqat oʻqish SELECT soʻrovlarini bajarish hamda zaxiralar, ClickPipes va xarajatlarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz ClickHouse Cloud hisobiga kiradi va har bir xizmat uchun masofaviy MCP serveri yoqilgan boʻlishi kerak.",
  "marketplace.plugin.clickhouse.app":
    "Brauzer orqali kiriladigan ClickHouse Cloud MCP serveri orqali xizmatlar, sxemalar, faqat oʻqish soʻrovlari va xarajatlar.",
  "marketplace.plugin.clickhouse.prompt.tables":
    "Ishlab chiqarish xizmatimning analytics maʼlumotlar bazasida qaysi jadvallar bor?",
  "marketplace.plugin.clickhouse.prompt.query": "Oʻtgan hafta kuniga nechta hodisani saqladik?",
  "marketplace.plugin.clickhouse.prompt.cost": "Oʻtgan oy ClickHouse Cloud tashkilotim qanchaga tushdi?",
  "marketplace.plugin.close.tagline": "Sotuv CRM tizimi",
  "marketplace.plugin.close.description":
    "Close agentlarga lidlar, kontaktlar va imkoniyatlarni qidirish, faollik tarixini oʻqish hamda qaydlar va vazifalar kiritish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Close hisobiga kiradi va kirish vaqtida ruxsat doiralarini tanlaydi.",
  "marketplace.plugin.close.app":
    "Brauzer orqali kiriladigan Close MCP serveri orqali lidlar, kontaktlar, imkoniyatlar va faolliklar.",
  "marketplace.plugin.close.prompt.stale": "Oxirgi ikki haftada faolligi boʻlmagan ochiq imkoniyatlar qaysilar?",
  "marketplace.plugin.close.prompt.lead": "Acme lidi tarixini umumlashtir.",
  "marketplace.plugin.close.prompt.note": "Bugungi qoʻngʻiroqdagi fikrlar bilan ushbu lidga qayd kirit.",
  "marketplace.plugin.cloudinary.tagline": "Tasvir va video resurslari",
  "marketplace.plugin.cloudinary.description":
    "Cloudinary agentlarga tasvirlar, videolar va fayllarni qidirish, yuklash, teglash va tartiblash hamda oʻzgartirish URL larini yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Cloudinary hisobiga kiradi.",
  "marketplace.plugin.cloudinary.app":
    "Brauzer orqali kiriladigan Cloudinary MCP serveri orqali resurs qidiruvi, yuklash, teglash va jildlar.",
  "marketplace.plugin.cloudinary.prompt.find": "Cloudinary hisobimda summer tegi qoʻyilgan mahsulot tasvirlarini top.",
  "marketplace.plugin.cloudinary.prompt.upload": "Ushbu tasvirni marketing jildiga yukla.",
  "marketplace.plugin.cloudinary.prompt.resize": "Ushbu tasvirning eni 800 pikselga kichraytirilgan URL manzilini ber.",
  "marketplace.plugin.coda.tagline": "Hujjatlar, sahifalar va jadvallar",
  "marketplace.plugin.coda.description":
    "Coda agentlarga kirilgan hisobning ish maydonida hujjatlar, sahifalar va jadvallarni oʻqish va yozish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Coda hisobiga kiradi.",
  "marketplace.plugin.coda.app":
    "Brauzer orqali kiriladigan Coda MCP serveri orqali hujjatlar, sahifalar va jadvallar.",
  "marketplace.plugin.coda.prompt.summary": "Coda dagi loyiha rejasi hujjatini umumlashtir.",
  "marketplace.plugin.coda.prompt.table": "Ishga tushirish kuzatuvchisi jadvalidagi qaysi satrlar hali ham ochiq?",
  "marketplace.plugin.coda.prompt.page":
    "Bugungi uchrashuv qaydlari bilan ushbu hujjatda yangi sahifa qoralamasini yarat.",
  "marketplace.plugin.coingecko.tagline": "Kripto bozor maʼlumotlari",
  "marketplace.plugin.coingecko.description":
    "CoinGecko agentlarga CoinGecko API dan joriy va tarixiy kripto narxlari, bozor kapitallashuvi, savdo hajmi va token maʼlumotlarini oʻqish imkonini beradi. Ochiq serverga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.coingecko.app":
    "Kirish talab qilinmaydigan CoinGecko MCP serveri orqali kripto narxlari va bozor maʼlumotlari.",
  "marketplace.plugin.coingecko.prompt.price": "Bitcoin va Ethereum ning EUR dagi joriy narxlari qancha?",
  "marketplace.plugin.coingecko.prompt.topMovers":
    "Oxirgi 24 soat ichida eng yuqori 100 ta tangadan qaysilari eng koʻp oʻzgardi?",
  "marketplace.plugin.coingecko.prompt.history": "Oxirgi 30 kun davomida Solana ning kunlik yopilish narxini koʻrsat.",
  "marketplace.plugin.coinmarketcap.tagline": "Kripto bozor maʼlumotlari va yangiliklar",
  "marketplace.plugin.coinmarketcap.description":
    "CoinMarketCap agentlarga CoinMarketCap dan kripto narxlari, bozor maʼlumotlari, texnik indikatorlar, on-chain metrikalar, bozor kayfiyati va kripto yangiliklarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz CoinMarketCap hisobiga kiradi yoki API kaliti bilan ulanadi. Bepul hisob oylik kreditlarni oʻz ichiga oladi. Vositalar faqat maʼlumotlarni oʻqiydi: ular savdo qila olmaydi yoki mablagʻ koʻchira olmaydi.",
  "marketplace.plugin.coinmarketcap.app":
    "Brauzer orqali kiriladigan yoki API kalitli CoinMarketCap MCP serveri orqali kripto narxlari, bozor maʼlumotlari, indikatorlar va yangiliklar.",
  "marketplace.plugin.coinmarketcap.prompt.price":
    "Bitcoin va Ethereum ning joriy narxlari qancha va ular oxirgi 7 kunda qanday oʻzgardi?",
  "marketplace.plugin.coinmarketcap.prompt.market":
    "Menga bozor sharhini ber: umumiy bozor kapitallashuvi, Bitcoin ulushi va Fear and Greed indeksi.",
  "marketplace.plugin.coinmarketcap.prompt.rsi":
    "Solana uchun 14 kunlik RSI va MACD ni koʻrsat va ular nimani anglatishini ayt.",
  "marketplace.plugin.convex.tagline": "Convex ilovasini sozlash qoʻllanmasi",
  "marketplace.plugin.convex.description":
    "Convex agentlarga yangi ilova boshlash yoki mavjud loyihaga Convex qoʻshish boʻyicha Convex yoʻriqnomasini, shuningdek indekslar, sahifalash va masshtablash boʻyicha tavsiyalarni beradi. Ushbu qoʻllanma vositalariga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.convex.app":
    "Kirish talab qilinmaydigan Convex MCP serveri orqali Convex ilovasini sozlash va masshtablash qoʻllanmasi.",
  "marketplace.plugin.convex.prompt.newApp":
    "Kirish imkoniyatiga ega umumiy vazifalar roʻyxati uchun yangi Convex ilovasini boshla.",
  "marketplace.plugin.convex.prompt.addConvex": "Ushbu mavjud React loyihasiga backend sifatida Convex qoʻsh.",
  "marketplace.plugin.convex.prompt.scaling":
    "Millionlab satrgacha oʻsadigan messages jadvalini qanday indekslash va sahifalash kerak?",
  "marketplace.plugin.craft.tagline": "Qaydlar, hujjatlar va vazifalar",
  "marketplace.plugin.craft.description":
    "Craft agentlarga foydalanuvchi tasdiqlagan Craft maydonida hujjatlar va vazifalarni oʻqish, qidirish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Craft hisobiga kiradi.",
  "marketplace.plugin.craft.app":
    "Brauzer orqali kiriladigan Craft MCP serveri orqali hujjatlar, qidiruv va vazifalar.",
  "marketplace.plugin.craft.prompt.search": "Q3 yoʻl xaritasi haqidagi Craft qaydlarimni top.",
  "marketplace.plugin.craft.prompt.summary": "Bu haftadagi kunlik qaydlarimni umumlashtir.",
  "marketplace.plugin.craft.prompt.tasks": "Ushbu harakat bandlarini Craft ga vazifalar sifatida qoʻsh.",
  "marketplace.plugin.crustdata.tagline": "Kompaniya va shaxslar maʼlumotlari",
  "marketplace.plugin.crustdata.description":
    "Crustdata agentlarga kompaniyalar va shaxslarni qidirish va boyitish, vakansiyalarni qidirish hamda ijtimoiy tarmoq postlarini kuzatish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Crustdata hisobiga kiradi va har bir soʻrov oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.crustdata.app":
    "Brauzer orqali kiriladigan Crustdata MCP serveri orqali kompaniya va shaxslarni qidirish, boyitish, vakansiyalar va postlar.",
  "marketplace.plugin.crustdata.prompt.companies":
    "Berlindagi 50 dan 200 gacha xodimi bor Series A fintex kompaniyalarini top.",
  "marketplace.plugin.crustdata.prompt.profile":
    "Ushbu kompaniya profilini ber: xodimlar soni, moliyalashtirish va yaqinda yollanganlar.",
  "marketplace.plugin.crustdata.prompt.jobs": "Ushbu kompaniya hozir qaysi muhandislik lavozimlariga xodim qidirmoqda?",
  "marketplace.plugin.customerio.tagline": "Mijozlarga xabar yuborish maʼlumotlari",
  "marketplace.plugin.customerio.description":
    "Customer.io agentlarga foydalanuvchi tanlagan ish maydonlarida odamlar, segmentlar, kampaniyalar, tarqatmalar va xabar metrikalarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Customer.io hisobiga kiradi va administrator avval hisob uchun MCP ni yoqishi kerak. EU mintaqasidagi hisob uchun Customer.io EU ilovasidan foydalaning.",
  "marketplace.plugin.customerio.app":
    "Brauzer orqali kiriladigan Customer.io MCP serveri orqali odamlar, segmentlar, kampaniyalar va xabar metrikalari.",
  "marketplace.plugin.customerio.prompt.campaigns": "Oʻtgan oy faol Customer.io kampaniyalarim qanday natija berdi?",
  "marketplace.plugin.customerio.prompt.segment": "Sinov foydalanuvchilari segmentida nechta kishi bor?",
  "marketplace.plugin.customerio.prompt.person": "Ushbu mijozning profili va oxirgi xabarlarini koʻrsat.",
  "marketplace.plugin.dart.tagline": "Vazifalar va loyiha hujjatlari",
  "marketplace.plugin.dart.description":
    "Dart agentlarga kirilgan hisobning ish maydonida vazifalar, loyihalar va hujjatlarni oʻqish, yaratish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Dart hisobiga kiradi.",
  "marketplace.plugin.dart.app":
    "Brauzer orqali kiriladigan Dart MCP serveri orqali vazifalar, loyihalar va hujjatlar.",
  "marketplace.plugin.dart.prompt.mine": "Bu hafta menga qaysi Dart vazifalari tayinlangan?",
  "marketplace.plugin.dart.prompt.create": "Ushbu rejaning har bir qadami uchun Dart vazifalarini yarat.",
  "marketplace.plugin.dart.prompt.doc": "Dart dagi loyiha qisqacha tavsifi hujjatini umumlashtir.",
  "marketplace.plugin.datadog.tagline": "Monitoring, jurnallar va izlar",
  "marketplace.plugin.datadog.description":
    "Datadog agentlarga kirilgan hisob tashkilotida jurnallar, metrikalar, izlar, monitorlar, boshqaruv panellari va hodisalarni qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali US1 saytidagi oʻz Datadog hisobiga kiradi.",
  "marketplace.plugin.datadog.app":
    "Brauzer orqali kiriladigan Datadog MCP serveri orqali jurnallar, metrikalar, izlar, monitorlar va hodisalar.",
  "marketplace.plugin.datadog.prompt.errors": "Oxirgi bir soatda qaysi xizmatlarda eng koʻp xato boʻldi?",
  "marketplace.plugin.datadog.prompt.monitor": "Toʻlov kechikishi monitori nega ogohlantirish bermoqda?",
  "marketplace.plugin.datadog.prompt.incident": "Ochiq hodisalarni va ularning holatini umumlashtir.",
  "marketplace.plugin.datadogEu.tagline": "Monitoring, jurnallar va izlar",
  "marketplace.plugin.datadogEu.description":
    "Datadog EU agentlarga kirilgan hisob tashkilotida jurnallar, metrikalar, izlar, monitorlar, boshqaruv panellari va hodisalarni qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali EU saytidagi (datadoghq.eu) oʻz Datadog hisobiga kiradi.",
  "marketplace.plugin.datadogEu.app":
    "Brauzer orqali kiriladigan Datadog EU MCP serveri orqali jurnallar, metrikalar, izlar, monitorlar va hodisalar.",
  "marketplace.plugin.datadogEu.prompt.errors": "Oxirgi bir soatda qaysi xizmatlarda eng koʻp xato boʻldi?",
  "marketplace.plugin.datadogEu.prompt.monitor": "Toʻlov kechikishi monitori nega ogohlantirish bermoqda?",
  "marketplace.plugin.datadogEu.prompt.incident": "Ochiq hodisalarni va ularning holatini umumlashtir.",
  "marketplace.plugin.dataforseo.tagline": "SEO va qidiruv maʼlumotlari",
  "marketplace.plugin.dataforseo.description":
    "DataForSEO agentlarga qidiruv natijalari, kalit soʻz hajmlari, tashqi havolalar, reytinglar va sahifa maʼlumotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz DataForSEO hisobiga kiradi va har bir soʻrov oʻsha hisob balansidan toʻlanadi.",
  "marketplace.plugin.dataforseo.app":
    "Brauzer orqali kiriladigan DataForSEO MCP serveri orqali qidiruv natijalari, kalit soʻzlar, tashqi havolalar va reytinglar.",
  "marketplace.plugin.dataforseo.prompt.keywords": "AQSH da ushbu kalit soʻzlarning oylik qidiruv hajmi qancha?",
  "marketplace.plugin.dataforseo.prompt.serp": "Ushbu soʻrov boʻyicha Google da kuchli oʻntalikda kimlar turadi?",
  "marketplace.plugin.dataforseo.prompt.backlinks": "Ushbu domenning tashqi havolalar profilini umumlashtir.",
  "marketplace.plugin.dealroom.tagline": "Startap va investor maʼlumotlari",
  "marketplace.plugin.dealroom.description":
    "Dealroom agentlarga kompaniyalar, investorlar, moliyalashtirish raundlari va asoschilarni qidirish hamda investorlar va hamkor investorlarni tahlil qilish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Dealroom hisobiga kiradi va MCP kirishi uchun Dealroom Premium litsenziyasi kerak.",
  "marketplace.plugin.dealroom.app":
    "Brauzer orqali kiriladigan Dealroom MCP serveri orqali kompaniyalar, investorlar, moliyalashtirish raundlari va asoschilar.",
  "marketplace.plugin.dealroom.prompt.rounds":
    "Bu chorakda Yevropadagi qaysi iqlim texnologiyalari startaplari Series A jalb qildi?",
  "marketplace.plugin.dealroom.prompt.investor":
    "Ushbu investor oxirgi ikki yilda qaysi kompaniyalarga sarmoya kiritdi?",
  "marketplace.plugin.dealroom.prompt.company":
    "Ushbu startap profilini ber: moliyalashtirish, investorlar va xodimlar soni.",
  "marketplace.plugin.deepledger.tagline": "QuickBooks va Xero uchun buxgalteriya",
  "marketplace.plugin.deepledger.description":
    "DeepLedger agentlarga QuickBooks Online, Xero va Bill.com da tranzaksiyalar, hisobotlar, debitorlik va kreditorlik qarzlarini oʻqish va yozib borish hamda solishtirish va oy yakunini yopishda yordam berish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz DeepLedger hisobiga kiradi.",
  "marketplace.plugin.deepledger.app":
    "Brauzer orqali kiriladigan DeepLedger MCP serveri orqali buxgalteriya, hisobotlar va oy yakunini yopish.",
  "marketplace.plugin.deepledger.prompt.pnl": "Oʻtgan oy uchun foyda va zarar hisobotini koʻrsat.",
  "marketplace.plugin.deepledger.prompt.uncategorized": "Qaysi bank tranzaksiyalari hali turkumlanmagan?",
  "marketplace.plugin.deepledger.prompt.receivables": "Qaysi hisob-fakturalarning muddati 30 kundan ortiq oʻtgan?",
  "marketplace.plugin.deepwiki.tagline": "Ochiq GitHub repozitoriylari hujjatlari",
  "marketplace.plugin.deepwiki.description":
    "DeepWiki agentlarga ochiq GitHub repozitoriylari uchun yaratilgan hujjatlarni oʻqish va ularning kodi haqida savollar berish imkonini beradi. Unga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.deepwiki.app":
    "Kirish talab qilinmaydigan DeepWiki MCP serveri orqali repozitoriy hujjatlari va kod boʻyicha savollar.",
  "marketplace.plugin.deepwiki.prompt.architecture": "facebook/react repozitoriysining arxitekturasini tushuntir.",
  "marketplace.plugin.deepwiki.prompt.whereDefined": "vercel/next.js da router keshi qayerda amalga oshirilgan?",
  "marketplace.plugin.deepwiki.prompt.topics": "tokio-rs/tokio repozitoriysi uchun hujjat mavzularini sanab ber.",
  "marketplace.plugin.dida365.tagline": "Vazifalar va roʻyxatlar",
  "marketplace.plugin.dida365.description":
    "DIDA (滴答清单) agentlarga vazifalar va roʻyxatlarni oʻqish, qoʻshish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz DIDA hisobiga kiradi.",
  "marketplace.plugin.dida365.app": "Brauzer orqali kiriladigan DIDA MCP serveri orqali vazifalar va roʻyxatlar.",
  "marketplace.plugin.dida365.prompt.today": "Bugun bajarilishi kerak boʻlgan qaysi DIDA vazifalari bor?",
  "marketplace.plugin.dida365.prompt.capture": "Ushbu harakat bandlarini DIDA Inbox imga qoʻsh.",
  "marketplace.plugin.dida365.prompt.week": "Oʻtgan hafta qaysi DIDA vazifalarini bajardim?",
  "marketplace.plugin.digitalocean.tagline": "Bulutli resurslar va ilovalar",
  "marketplace.plugin.digitalocean.description":
    "DigitalOcean agentlarga bitta marshrutizator manzili orqali App Platform, Droplets, maʼlumotlar bazalari, Kubernetes, Spaces va tarmoq vositalarini topish va ishga tushirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz DigitalOcean hisobiga kiradi.",
  "marketplace.plugin.digitalocean.app":
    "Brauzer orqali kiriladigan DigitalOcean MCP serveri orqali ilovalar, Droplets, maʼlumotlar bazalari va boshqa bulutli resurslar.",
  "marketplace.plugin.digitalocean.prompt.droplets":
    "Droplets larimni, ularning mintaqalari va oʻlchamlarini sanab ber.",
  "marketplace.plugin.digitalocean.prompt.deploy":
    "App Platform ilovamning oxirgi joylashtiruvi nega muvaffaqiyatsiz tugadi?",
  "marketplace.plugin.digitalocean.prompt.databases":
    "Menda qaysi boshqariladigan maʼlumotlar bazalari bor va har biri qaysi tarifdan foydalanadi?",
  "marketplace.plugin.dropbox.tagline": "Fayllar va jildlar",
  "marketplace.plugin.dropbox.description":
    "Dropbox agentlarga fayllar va jildlar roʻyxatini koʻrish, qidirish, oʻqish va yuklash hamda ulashish havolalarini yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Dropbox hisobiga kiradi.",
  "marketplace.plugin.dropbox.app":
    "Brauzer orqali kiriladigan Dropbox MCP serveri orqali fayllarni qidirish, oʻqish, yuklash va ulashish.",
  "marketplace.plugin.dropbox.prompt.find": "Dropbox imdan Q3 hisobotining eng oxirgi versiyasini top.",
  "marketplace.plugin.dropbox.prompt.summary": "Contracts jildimdagi PDF fayllarni umumlashtir.",
  "marketplace.plugin.dropbox.prompt.save": "Ushbu qoralamani Dropbox Drafts jildimga saqla.",
  "marketplace.plugin.eden.tagline": "Muallif kontenti va postlar",
  "marketplace.plugin.eden.description":
    "Eden agentlarga ijtimoiy tarmoq postlarini tadqiq qilish, platformalararo tahlillarni oʻqish hamda foydalanuvchi tasdigʻini kutadigan postlar qoralamasini tuzish va rejalashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Eden hisobiga kiradi.",
  "marketplace.plugin.eden.app":
    "Brauzer orqali kiriladigan Eden MCP serveri orqali post tadqiqoti, tahlillar, qoralamalar va rejalashtirish.",
  "marketplace.plugin.eden.prompt.trends": "Bu hafta mening yoʻnalishimda qaysi postlar eng yaxshi natija koʻrsatdi?",
  "marketplace.plugin.eden.prompt.analytics": "Oʻtgan oy postlarim platformalar boʻylab qanday natija berdi?",
  "marketplace.plugin.eden.prompt.draft":
    "Ushbu maqoladan uchta post gʻoyasi qoralamasini tuz va ularni Eden da saqla.",
  "marketplace.plugin.era.tagline": "Shaxsiy moliya",
  "marketplace.plugin.era.description":
    "Era agentlarga foydalanuvchi Era ga ulagan bank hisoblarining hisoblari, tranzaksiyalari va tahlillarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Era hisobiga kiradi.",
  "marketplace.plugin.era.app":
    "Brauzer orqali kiriladigan Era MCP serveri orqali hisoblar, tranzaksiyalar va tahlillar.",
  "marketplace.plugin.era.prompt.spending": "Oʻtgan oy restoranlarga qancha sarfladim?",
  "marketplace.plugin.era.prompt.subscriptions": "Qaysi muntazam obunalar uchun pul toʻlayapman?",
  "marketplace.plugin.era.prompt.balances": "Hisob balanslarimni umumlashtir.",
  "marketplace.plugin.etoro.tagline": "Portfel va bozor maʼlumotlari",
  "marketplace.plugin.etoro.description":
    "eToro agentlarga eToro Public API orqali foydalanuvchining portfeli, pozitsiyalari va bozor maʼlumotlarini oʻqish hamda API marshrutlarini tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz eToro hisobiga kiradi va server buyurtmalar kabi hisobni oʻzgartiradigan API marshrutlarini ham chaqirishi mumkin.",
  "marketplace.plugin.etoro.app":
    "Brauzer orqali kiriladigan eToro MCP serveri orqali portfel, pozitsiyalar va Public API marshrutlari.",
  "marketplace.plugin.etoro.prompt.portfolio": "eToro portfelimni va bugun qanday oʻzgarganini umumlashtir.",
  "marketplace.plugin.etoro.prompt.copied": "Qaysi treyderlardan nusxa koʻchiryapman va ularning natijalari qanday?",
  "marketplace.plugin.etoro.prompt.routes": "Qaysi eToro Public API marshrutlari bozor maʼlumotlarini qaytaradi?",
  "marketplace.plugin.evernote.tagline": "Qaydlar va daftarlar",
  "marketplace.plugin.evernote.description":
    "Evernote agentlarga qaydlarni oʻqish, qidirish va yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Evernote hisobiga kiradi.",
  "marketplace.plugin.evernote.app":
    "Brauzer orqali kiriladigan Evernote MCP serveri orqali qaydlarni qidirish, oʻqish va yaratish.",
  "marketplace.plugin.evernote.prompt.search": "Oshxona taʼmiri haqidagi Evernote qaydlarimni top.",
  "marketplace.plugin.evernote.prompt.summary": "Oʻtgan hafta saqlagan qaydlarimni umumlashtir.",
  "marketplace.plugin.evernote.prompt.create": "Ushbu uchrashuv qaydlari bilan Evernote qaydi yarat.",
  "marketplace.plugin.exa.tagline": "Agentlar uchun veb-qidiruv",
  "marketplace.plugin.exa.description":
    "Exa agentlarga internetda qidirish va sahifalarni toza matn sifatida oʻqish imkonini beradi. Unga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.exa.app": "Kirish talab qilinmaydigan Exa MCP serveri orqali veb-qidiruv va sahifa oʻqish.",
  "marketplace.plugin.exa.prompt.findPapers":
    "Retrieval-augmented generation ni baholash boʻyicha yaqindagi maqolalarni top.",
  "marketplace.plugin.exa.prompt.companyResearch": "Stripe Billing API ning rasmiy hujjat sahifalarini top.",
  "marketplace.plugin.exa.prompt.readPage": "Ushbu blog postini oʻqi va uning asosiy fikrlarini sanab ber.",
  "marketplace.plugin.extend.tagline": "Virtual kartalar va xarajatlar",
  "marketplace.plugin.extend.description":
    "Extend agentlarga kirilgan Extend hisobida virtual kartalar, karta tranzaksiyalari va cheklarni tekshirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Extend hisobiga kiradi.",
  "marketplace.plugin.extend.app":
    "Brauzer orqali kiriladigan Extend MCP serveri orqali virtual kartalar, tranzaksiyalar va cheklarni qidirish.",
  "marketplace.plugin.extend.prompt.cardSpend": "Bu oy qaysi virtual kartalar eng koʻp xarajat qildi?",
  "marketplace.plugin.extend.prompt.missingReceipts": "Oʻtgan haftadagi cheki boʻlmagan tranzaksiyalarni sanab ber.",
  "marketplace.plugin.extend.prompt.cardSummary":
    "Faol virtual kartalarimning limitlari va qolgan balansini umumlashtir.",
  "marketplace.plugin.fal.tagline": "Generativ media modellari",
  "marketplace.plugin.fal.description":
    "fal agentlarga tasvir, video va audio yaratish modellarini topish hamda ularni kirilgan fal hisobi bilan ishga tushirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz fal hisobiga kiradi.",
  "marketplace.plugin.fal.app":
    "Brauzer orqali kiriladigan fal MCP serveri orqali model qidiruvi hamda tasvir, video va audio yaratish.",
  "marketplace.plugin.fal.prompt.findModel": "Qaysi fal modellari mahsulot fotosini qisqa videoga aylantira oladi?",
  "marketplace.plugin.fal.prompt.generateImage":
    "Yassi illyustratsiya uslubida tong otishidagi mayoqning kvadrat tasvirini yarat.",
  "marketplace.plugin.fal.prompt.modelInputs":
    "fal da FLUX tasvir modeli qanday kirish maʼlumotlari va sozlamalarni qabul qiladi?",
  "marketplace.plugin.fanvue.tagline": "Muallif hisobi tahlillari",
  "marketplace.plugin.fanvue.description":
    "Fanvue agentlarga kirilgan Fanvue muallif hisobida daromadlar, obunachilar, xabarlar va postlarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Fanvue hisobiga kiradi.",
  "marketplace.plugin.fanvue.app":
    "Brauzer orqali kiriladigan Fanvue MCP serveri orqali daromadlar, obunachilar, xabarlar va postlarga kirish.",
  "marketplace.plugin.fanvue.prompt.earnings": "Bu oydagi daromadim oʻtgan oyga nisbatan qanday boʻldi?",
  "marketplace.plugin.fanvue.prompt.unread": "Qaysi obunachi xabarlari hali ham javob kutmoqda?",
  "marketplace.plugin.fanvue.prompt.draftPost":
    "Yangi haftalik jadvalimni eʼlon qiluvchi post uchun matn qoralamasini yoz.",
  "marketplace.plugin.fastmail.tagline": "Pochta, taqvim va kontaktlar",
  "marketplace.plugin.fastmail.description":
    "Fastmail agentlarga kirilgan Fastmail hisobida xatlarni qidirish va oʻqish, taqvimlarni tekshirish va kontaktlarni topish imkonini beradi. Har bir foydalanuvchi brauzer orqali kiradi va yuborishni ham qoʻshgan holda qanday kirish huquqi berishni tanlaydi.",
  "marketplace.plugin.fastmail.app":
    "Brauzer orqali kiriladigan Fastmail MCP serveri orqali pochta, taqvim va kontaktlarga kirish.",
  "marketplace.plugin.fastmail.prompt.inboxSummary":
    "Kiruvchi xatlar qutimdagi bugungi oʻqilmagan xatlarni umumlashtir.",
  "marketplace.plugin.fastmail.prompt.calendar": "Ertaga taqvimimda nimalar bor?",
  "marketplace.plugin.fastmail.prompt.draftReply": "Uy egamdan kelgan eng oxirgi xatga javob qoralamasini yoz.",
  "marketplace.plugin.fathom.tagline": "Uchrashuv qaydlari va transkriptlar",
  "marketplace.plugin.fathom.description":
    "Fathom agentlarga kirilgan Fathom hisobida yozib olingan uchrashuvlarni qidirish hamda ularning qisqacha mazmuni, transkriptlari va harakat bandlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Fathom hisobiga kiradi.",
  "marketplace.plugin.fathom.app":
    "Brauzer orqali kiriladigan Fathom MCP serveri orqali uchrashuv qidiruvi, qisqacha mazmunlar, transkriptlar va harakat bandlari.",
  "marketplace.plugin.fathom.prompt.lastCall":
    "Mijoz bilan oxirgi qoʻngʻirogʻimni umumlashtir va harakat bandlarini sanab ber.",
  "marketplace.plugin.fathom.prompt.searchMeetings": "Bu oy narxlash muhokama qilingan uchrashuvlarni top.",
  "marketplace.plugin.fathom.prompt.followUp":
    "Kechagi dizayn jamoasi bilan uchrashuvdan keyingi kuzatuv xati qoralamasini yoz.",
  "marketplace.plugin.feishu.tagline": "Hujjatlar, xabarlar va guruhlar",
  "marketplace.plugin.feishu.description":
    "Feishu agentlarga kirilgan Feishu hisobida bulutli hujjatlarni oʻqish va tahrirlash hamda xabarlar va guruhlarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Feishu hisobiga kiradi.",
  "marketplace.plugin.feishu.app":
    "Brauzer orqali kiriladigan Feishu MCP serveri orqali bulutli hujjatlar, xabarlar va guruhlarga kirish.",
  "marketplace.plugin.feishu.prompt.docSummary": "Q3 ishga tushirish rejasi haqidagi Feishu hujjatini umumlashtir.",
  "marketplace.plugin.feishu.prompt.groupCatchup": "Loyiha guruhi bugun nimani muhokama qildi?",
  "marketplace.plugin.feishu.prompt.draftDoc":
    "Kelasi haftadagi jamoa uchrashuvi kun tartibi bilan Feishu hujjati qoralamasini yoz.",
  "marketplace.plugin.fellow.tagline": "Uchrashuv qaydlari va harakatlar",
  "marketplace.plugin.fellow.description":
    "Fellow agentlarga kirilgan Fellow ish maydonida uchrashuvlarni qidirish hamda ularning qisqacha mazmuni, transkriptlari va harakat bandlarini oʻqish imkonini beradi. Ish maydoni administratori MCP serverini yoqishi kerak va har bir foydalanuvchi brauzer orqali kiradi.",
  "marketplace.plugin.fellow.app":
    "Brauzer orqali kiriladigan Fellow MCP serveri orqali uchrashuv qisqacha mazmunlari, transkriptlar va harakat bandlari.",
  "marketplace.plugin.fellow.prompt.openActions":
    "Bu haftadagi uchrashuvlarimdan qaysi harakat bandlari hali ham ochiq?",
  "marketplace.plugin.fellow.prompt.meetingSummary": "Oxirgi mahsulot sharhi uchrashuvini umumlashtir.",
  "marketplace.plugin.fellow.prompt.prep":
    "Oldingi uchrashuvlarimiz asosida keyingi yakka uchrashuvim uchun suhbat mavzularini tayyorla.",
  "marketplace.plugin.fireflies.tagline": "Uchrashuv transkriptlari va qidiruv",
  "marketplace.plugin.fireflies.description":
    "Fireflies.ai agentlarga kirilgan Fireflies hisobida uchrashuv transkriptlarini qidirish hamda qisqacha mazmunlar va harakat bandlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Fireflies hisobiga kiradi.",
  "marketplace.plugin.fireflies.app":
    "Brauzer orqali kiriladigan Fireflies.ai MCP serveri orqali transkript qidiruvi, qisqacha mazmunlar va harakat bandlari.",
  "marketplace.plugin.fireflies.prompt.recentMeetings":
    "Bu haftadagi uchrashuvlarimni har birining bir qatorli qisqacha mazmuni bilan sanab ber.",
  "marketplace.plugin.fireflies.prompt.searchTopic":
    "Acme bilan qoʻngʻiroqlarimda uzaytirish sanasi haqida nima deyilganini top.",
  "marketplace.plugin.fireflies.prompt.actionItems":
    "Kechagi uchrashuvlarda menga tayinlangan harakat bandlarini yigʻib ber.",
  "marketplace.plugin.floot.tagline": "Veb-ilovalarni yaratish va tahrirlash",
  "marketplace.plugin.floot.description":
    "Floot agentlarga kirilgan Floot hisobida Floot ilovalarini yaratish, tahrirlash, ishga tushirish va nashr etish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Floot hisobiga kiradi.",
  "marketplace.plugin.floot.app":
    "Brauzer orqali kiriladigan Floot MCP serveri orqali ilova yaratish, tahrirlash, ishga tushirish va nashr etish.",
  "marketplace.plugin.floot.prompt.newApp": "Jamoamning haftalik maqsadlarini kuzatuvchi Floot ilovasi yarat.",
  "marketplace.plugin.floot.prompt.listApps":
    "Floot ilovalarimni va har biri oxirgi marta qachon oʻzgartirilganini sanab ber.",
  "marketplace.plugin.floot.prompt.editApp": "Odatlar kuzatuvchisi ilovamga tungi rejim oʻtkazgichini qoʻsh.",
  "marketplace.plugin.folk.tagline": "Munosabatlar CRM tizimi",
  "marketplace.plugin.folk.description":
    "folk agentlarga kirilgan folk ish maydonida odamlar, kompaniyalar, qaydlar va bitimlarni qidirish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz folk hisobiga kiradi.",
  "marketplace.plugin.folk.app":
    "Brauzer orqali kiriladigan folk MCP serveri orqali odamlar, kompaniyalar, qaydlar va bitimlarga kirish.",
  "marketplace.plugin.folk.prompt.findContact":
    "folk ish maydonimda Acme xodimlarini va ular bilan oxirgi marta qachon gaplashganimni top.",
  "marketplace.plugin.folk.prompt.addNote":
    "Jane Doe ning folk profiliga bugungi tanishuv qoʻngʻirogʻi haqida qayd qoʻsh.",
  "marketplace.plugin.folk.prompt.staleDeals": "30 kundan ortiq faolligi boʻlmagan bitimlar qaysilar?",
  "marketplace.plugin.freee.tagline": "Buxgalteriya, HR va hisob-fakturalar",
  "marketplace.plugin.freee.description":
    "freee agentlarga kirilgan freee hisobida buxgalteriya, hisob-faktura, HR va ish haqi hamda vaqt hisobi maʼlumotlarini oʻqish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz freee hisobiga kiradi.",
  "marketplace.plugin.freee.app":
    "Brauzer orqali kiriladigan freee MCP serveri orqali buxgalteriya, hisob-faktura, HR va vaqt hisobiga kirish.",
  "marketplace.plugin.freee.prompt.monthlyPl": "freee buxgalteriyasida bu oydagi daromad va xarajatlarni umumlashtir.",
  "marketplace.plugin.freee.prompt.unpaidInvoices": "Toʻlov muddati oʻtgan hisob-fakturalarni sanab ber.",
  "marketplace.plugin.freee.prompt.draftInvoice":
    "Example Co. uchun 10 soatlik maslahat xizmati boʻyicha hisob-faktura qoralamasini tayyorla.",
  "marketplace.plugin.futu.tagline": "Bozor maʼlumotlari va portfel",
  "marketplace.plugin.futu.description":
    "Futu agentlarga kirilgan Futu hisobida aksiya kotirovkalari, bozor maʼlumotlari va portfel pozitsiyalarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Futu hisobiga kiradi.",
  "marketplace.plugin.futu.app":
    "Brauzer orqali kiriladigan Futu MCP serveri orqali kotirovkalar, bozor maʼlumotlari va portfelga kirish.",
  "marketplace.plugin.futu.prompt.quote": "Tencent (00700) uchun eng oxirgi kotirovka va kunlik oraliq qanday?",
  "marketplace.plugin.futu.prompt.positions": "Joriy pozitsiyalarimni hamda ularning foyda va zararini umumlashtir.",
  "marketplace.plugin.futu.prompt.watchlist": "Kuzatuv roʻyxatimdagi aksiyalarning 30 kunlik natijalarini taqqosla.",
  "marketplace.plugin.gitbook.tagline": "Hujjatlar maydonlari",
  "marketplace.plugin.gitbook.description":
    "GitBook agentlarga kirilgan GitBook tashkilotining hujjatlar maydonlarida sahifalarni qidirish va oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz GitBook hisobiga kiradi.",
  "marketplace.plugin.gitbook.app":
    "Brauzer orqali kiriladigan GitBook MCP serveri orqali hujjatlarni qidirish va sahifalarga kirish.",
  "marketplace.plugin.gitbook.prompt.searchDocs":
    "API kalitlari qanday yangilanishi haqida GitBook hujjatlarimizdan qidir.",
  "marketplace.plugin.gitbook.prompt.outdated":
    "API maʼlumotnomasi maydonidagi qaysi sahifalarda eski v1 yakuniy nuqtalari tilga olingan?",
  "marketplace.plugin.gitbook.prompt.draftPage":
    "Mavjud oʻrnatish hujjatlari asosida ishni boshlash sahifasi qoralamasini yoz.",
  "marketplace.plugin.godaddy.tagline": "Domen nomlarini qidirish",
  "marketplace.plugin.godaddy.description":
    "GoDaddy agentlarga domen nomlari band emasligini tekshirish hamda kalit soʻzlar yoki biznes tavsifi asosida nomlar taklif qilish imkonini beradi. Unga hisob ham, kalit ham kerak emas. Bu ilova oʻz GoDaddy domenlaringiz, pochta qutilaringiz yoki doʻkonlaringizni ocha olmaydi: GoDaddy faqat ayrim ilovalarga kirishga ruxsat beradi va OpenBot hali ular qatorida emas.",
  "marketplace.plugin.godaddy.app":
    "Kirish talab qilinmaydigan domen mavjudligini tekshirish va nom takliflari. Oʻz GoDaddy hisobingizni ocha olmaydi.",
  "marketplace.plugin.godaddy.prompt.availability":
    "northwind-bakery.com boʻshmi? .com, .co va .shop nomlarini ham tekshir.",
  "marketplace.plugin.godaddy.prompt.suggest":
    "Koʻchma it parvarishlash biznesi uchun oʻnta qisqa domen nomini taklif qil.",
  "marketplace.plugin.godaddy.prompt.compare":
    "Ushbu beshta nomdan qaysilari hali boʻsh: brightdesk, deskly, workbay, tasknest, plannr?",
  "marketplace.plugin.gojiberry.tagline": "B2B lid signallari",
  "marketplace.plugin.gojiberry.description":
    "Gojiberry agentlarga kirilgan Gojiberry hisobida B2B lid signallari, boyitilgan lid maʼlumotlari va kampaniya natijalarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Gojiberry hisobiga kiradi.",
  "marketplace.plugin.gojiberry.app":
    "Brauzer orqali kiriladigan Gojiberry MCP serveri orqali lid signallari, boyitish va kampaniyalarga kirish.",
  "marketplace.plugin.gojiberry.prompt.newLeads": "Bu hafta qaysi lidlar xarid signallarini koʻrsatdi?",
  "marketplace.plugin.gojiberry.prompt.leadProfile": "Gojiberry Acme lidlari haqida nima bilishini umumlashtir.",
  "marketplace.plugin.gojiberry.prompt.campaignResults":
    "Faol kampaniyalarim javoblar boʻyicha qanday natija bermoqda?",
  "marketplace.plugin.grafana.tagline": "Boshqaruv panellari, metrikalar va jurnallar",
  "marketplace.plugin.grafana.description":
    "Grafana Cloud agentlarga kirilgan Grafana Cloud stekida boshqaruv panellarini qidirish, metrikalar va jurnallarni soʻrash hamda ogohlantirishlar va hodisalarni oʻqish imkonini beradi. Foydalanuvchiga Cloud MCP User roli kerak va u brauzer orqali kiradi.",
  "marketplace.plugin.grafana.app":
    "Brauzer orqali kiriladigan Grafana Labs MCP serveri orqali boshqaruv panellari, metrikalar, jurnallar va ogohlantirishlarga kirish.",
  "marketplace.plugin.grafana.prompt.firingAlerts": "Hozir qaysi ogohlantirishlar ishlamoqda va qachondan beri?",
  "marketplace.plugin.grafana.prompt.errorLogs": "Oxirgi bir soatdagi toʻlov xizmati xato jurnallarini koʻrsat.",
  "marketplace.plugin.grafana.prompt.findDashboard":
    "API kechikishi uchun boshqaruv panelini top va oxirgi 24 soatni umumlashtir.",
  "marketplace.plugin.granola.tagline": "Uchrashuv qaydlarini qidirish",
  "marketplace.plugin.granola.description":
    "Granola agentlarga kirilgan Granola hisobida uchrashuv qaydlari va transkriptlarini qidirish va oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Granola hisobiga kiradi.",
  "marketplace.plugin.granola.app":
    "Brauzer orqali kiriladigan Granola MCP serveri orqali uchrashuv qaydlari va transkriptlarini qidirish.",
  "marketplace.plugin.granola.prompt.weekRecap":
    "Bu haftadagi uchrashuvlarim va qabul qilgan qarorlarimizni qisqacha bayon qil.",
  "marketplace.plugin.granola.prompt.findNote":
    "Ishga qabul qilish rejasini muhokama qilgan qoʻngʻiroqdan qaydlarimni top.",
  "marketplace.plugin.granola.prompt.followUp": "Oxirgi uchrashuv qaydlarim asosida kuzatuv xati qoralamasini yoz.",
  "marketplace.plugin.greenhouse.tagline": "Ishga qabul qilish va nomzodlar",
  "marketplace.plugin.greenhouse.description":
    "Greenhouse agentlarga kirilgan Greenhouse hisobida vakansiyalar, nomzodlar, arizalar va suhbat fikr-mulohazalarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Greenhouse hisobiga kiradi.",
  "marketplace.plugin.greenhouse.app":
    "Brauzer orqali kiriladigan Greenhouse MCP serveri orqali vakansiyalar, nomzodlar, arizalar va fikr-mulohazalarga kirish.",
  "marketplace.plugin.greenhouse.prompt.openJobs":
    "Ochiq vakansiyalarimni va har birida nechta faol nomzod borligini sanab ber.",
  "marketplace.plugin.greenhouse.prompt.candidateSummary":
    "Eng oxirgi backend muhandisi nomzodi boʻyicha suhbat fikr-mulohazalarini umumlashtir.",
  "marketplace.plugin.greenhouse.prompt.stuck": "Qaysi arizalar ikki haftadan ortiq bir xil bosqichda qolib ketgan?",
  "marketplace.plugin.guru.tagline": "Kompaniya bilimlarini qidirish",
  "marketplace.plugin.guru.description":
    "Guru agentlarga kirilgan Guru ish maydonida tasdiqlangan kompaniya bilimlarini qidirish, ular asosida savollarga javob berish va yangi kartochkalar qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Guru hisobiga kiradi.",
  "marketplace.plugin.guru.app":
    "Brauzer orqali kiriladigan Guru MCP serveri orqali bilimlarni qidirish, javoblar va kartochka qoralamalari.",
  "marketplace.plugin.guru.prompt.policy": "Guru maʼlumotlariga koʻra xizmat safari xarajatlari siyosatimiz qanday?",
  "marketplace.plugin.guru.prompt.onboarding":
    "Yangi qoʻllab-quvvatlash agenti birinchi boʻlib oʻqishi kerak boʻlgan Guru kartochkalarini top.",
  "marketplace.plugin.guru.prompt.draftCard":
    "Mijoz parolini qanday tiklashni tushuntiruvchi Guru kartochkasi qoralamasini yoz.",
  "marketplace.plugin.harmonic.tagline": "Kompaniya va investor maʼlumotlari",
  "marketplace.plugin.harmonic.description":
    "Harmonic agentlarga kirilgan Harmonic hisobi bilan kompaniyalar, shaxslar va investorlarni qidirish hamda ularning moliyalashtirish va xodimlar soni maʼlumotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Harmonic hisobiga kiradi.",
  "marketplace.plugin.harmonic.app":
    "Brauzer orqali kiriladigan Harmonic MCP serveri orqali kompaniyalar, shaxslar va investorlarni qidirish.",
  "marketplace.plugin.harmonic.prompt.findStartups":
    "Oxirgi olti oyda sarmoya jalb qilgan Yevropadagi seed bosqichidagi iqlim startaplarini top.",
  "marketplace.plugin.harmonic.prompt.companyProfile":
    "Acme Robotics ning moliyalashtirish tarixi va xodimlar soni oʻsishini umumlashtir.",
  "marketplace.plugin.harmonic.prompt.founders": "Acme Robotics asoschilari kimlar va ular avval qayerda ishlagan?",
  "marketplace.plugin.helium10.tagline": "Amazon sotuvchi tadqiqoti",
  "marketplace.plugin.helium10.description":
    "Helium 10 agentlarga kirilgan Helium 10 hisobi bilan Amazon mahsulotlari va kalit soʻzlarini tadqiq qilish hamda sotuvchi maʼlumotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Helium 10 hisobiga kiradi.",
  "marketplace.plugin.helium10.app":
    "Brauzer orqali kiriladigan Helium 10 MCP serveri orqali mahsulot, kalit soʻz va sotuvchi maʼlumotlariga kirish.",
  "marketplace.plugin.helium10.prompt.keywords":
    "Amazon US da zanglamaydigan poʻlat suv idishi uchun yuqori hajmli kalit soʻzlarni top.",
  "marketplace.plugin.helium10.prompt.productResearch":
    "Yoga gilamchalari boʻyicha eng yuqori 10 ta eʼlonni sotuvlar va sharhlar boʻyicha taqqosla.",
  "marketplace.plugin.helium10.prompt.listingDraft":
    "Bambuk kesish taxtam uchun mahsulot sarlavhasi va beshta asosiy band qoralamasini yoz.",
  "marketplace.plugin.helpscout.tagline": "Qoʻllab-quvvatlash suhbatlari va hisobotlar",
  "marketplace.plugin.helpscout.description":
    "Help Scout agentlarga kirilgan Help Scout hisobida qoʻllab-quvvatlash suhbatlarini qidirish, hisobotlarni olish va Docs maqolalarini qidirish imkonini beradi. Kirish faqat oʻqish uchun va har bir foydalanuvchi brauzer orqali kiradi.",
  "marketplace.plugin.helpscout.app":
    "Brauzer orqali kiriladigan Help Scout MCP serveri orqali suhbat qidiruvi, hisobotlar va Docs qidiruvi.",
  "marketplace.plugin.helpscout.prompt.topIssues": "Bu hafta mijozlarda eng koʻp uchragan muammolar nimalar boʻldi?",
  "marketplace.plugin.helpscout.prompt.report": "Oʻtgan oy uchun javob berish vaqti hisobotini ol.",
  "marketplace.plugin.helpscout.prompt.findConversation":
    "Mijozlar yillik tariflar uchun pulni qaytarish haqida soʻragan suhbatlarni top.",
  "marketplace.plugin.hevy.tagline": "Mashgʻulotlar jurnali",
  "marketplace.plugin.hevy.description":
    "Hevy agentlarga mashgʻulotlaringiz, dasturlaringiz, mashq tarixingiz va tana oʻlchovlaringizni oʻqish imkonini beradi. Agentlar shuningdek mashgʻulotlar, dasturlar va oʻlchovlarni kiritishi yoki oʻzgartirishi hamda maxsus mashqlar va dastur jildlarini qoʻshishi mumkin. Hamjamiyat MCP serveri Hevy hisobingizning API kaliti bilan OpenBot ishlayotgan kompyuterda ishlaydi. API kaliti uchun Hevy Pro kerak. Agentlar Hevy dagi maʼlumotlarni oʻchira olmaydi.",
  "marketplace.plugin.hevy.app":
    "Hevy API kalitingiz bilan mahalliy MCP server orqali mashgʻulotlar, dasturlar, mashq tarixi va tana oʻlchovlari.",
  "marketplace.plugin.hevy.prompt.week": "Oʻtgan haftadagi mashgʻulotlarimni umumlashtir.",
  "marketplace.plugin.hevy.prompt.progress":
    "Oxirgi uch oy davomida yotib shtanga koʻtarish koʻrsatkichim qanday oʻzgardi?",
  "marketplace.plugin.hevy.prompt.routine": "Hevy da uch kunlik itarish, tortish va oyoq mashqlari dasturini tuz.",
  "marketplace.plugin.hex.tagline": "Maʼlumotlar loyihalari va tahlil",
  "marketplace.plugin.hex.description":
    "Hex agentlarga kirilgan Hex ish maydonida loyihalarni qidirish, ularning natijalarini oʻqish va maʼlumotlar boʻyicha savollar berish imkonini beradi. Unga Team yoki Enterprise tarifi kerak va har bir foydalanuvchi brauzer orqali kiradi.",
  "marketplace.plugin.hex.app":
    "Brauzer orqali kiriladigan Hex MCP serveri orqali loyiha qidiruvi, natijalar va maʼlumotlar boʻyicha savollar.",
  "marketplace.plugin.hex.prompt.findProject": "Haftalik faol foydalanuvchilarni kuzatuvchi Hex loyihasini top.",
  "marketplace.plugin.hex.prompt.question": "Oʻtgan chorakda mintaqalar boʻyicha daromad qanday oʻzgardi?",
  "marketplace.plugin.hex.prompt.explain":
    "Mijozlar ketishi tahlili loyihasi nimani hisoblashini va qaysi jadvallardan foydalanishini tushuntir.",
  "marketplace.plugin.highlevel.tagline": "CRM va marketing ish maydoni",
  "marketplace.plugin.highlevel.description":
    "HighLevel agentlarga bitta HighLevel quyi hisobida kontaktlar, suhbatlar, imkoniyatlar va taqvimlarni oʻqish va yangilash imkonini beradi. Har bir foydalanuvchi Private Integration tokeni va oʻz quyi hisobining joylashuv ID si bilan ulanadi.",
  "marketplace.plugin.highlevel.app":
    "Private Integration tokenli HighLevel MCP serveri orqali kontakt, suhbat, imkoniyat va taqvimlarga kirish.",
  "marketplace.plugin.highlevel.prompt.newLeads": "Bu hafta qoʻshilgan kontaktlarni sanab ber.",
  "marketplace.plugin.highlevel.prompt.pipeline": "Sotuv voronkamdagi imkoniyatlarni bosqichlar boʻyicha umumlashtir.",
  "marketplace.plugin.highlevel.prompt.appointments": "Ertaga taqvimimda qaysi uchrashuvlar band qilingan?",
  "marketplace.plugin.hospitable.tagline": "Qisqa muddatli ijara boshqaruvi",
  "marketplace.plugin.hospitable.description":
    "Hospitable agentlarga kirilgan xost hisobida mulklar, band qilishlar, taqvimlar va tranzaksiyalarni oʻqish hamda mehmon xabarlariga javob qoralamalarini yozish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Hospitable hisobiga kiradi.",
  "marketplace.plugin.hospitable.app":
    "Brauzer orqali kiriladigan Hospitable MCP serveri orqali mulklar, band qilishlar, taqvimlar va mehmon xabarlari.",
  "marketplace.plugin.hospitable.prompt.checkIns": "Bu hafta qaysi mehmonlar va qaysi mulklarga joylashadi?",
  "marketplace.plugin.hospitable.prompt.guestInbox": "Hali javob talab qiladigan mehmon xabarlarini umumlashtir.",
  "marketplace.plugin.hospitable.prompt.draftReply":
    "Mehmonning avtoturargoh haqidagi oxirgi savoliga javob qoralamasini yoz.",
  "marketplace.plugin.hostinger.tagline": "Xosting, domenlar va DNS",
  "marketplace.plugin.hostinger.description":
    "Hostinger agentlarga kirilgan Hostinger hisobida veb-saytlar, domenlar, DNS yozuvlari va VPS nusxalarini oʻqish va boshqarish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Hostinger hisobiga kiradi.",
  "marketplace.plugin.hostinger.app":
    "Brauzer orqali kiriladigan Hostinger MCP serveri orqali xosting, domenlar, DNS va VPS boshqaruvi.",
  "marketplace.plugin.hostinger.prompt.domains":
    "Domenlarimni sanab ber va qaysilarining muddati keyingi 60 kunda tugashini koʻrsat.",
  "marketplace.plugin.hostinger.prompt.dns": "Asosiy domenim uchun DNS yozuvlarini koʻrsat.",
  "marketplace.plugin.hostinger.prompt.vps": "Har bir VPS nusxamning holati va tarifi qanday?",
  "marketplace.plugin.hubspot.tagline": "CRM yozuvlari, bitimlar va qaydlar",
  "marketplace.plugin.hubspot.description":
    "HubSpot agentlarga kontaktlar, kompaniyalar, bitimlar va tiketlarni qidirish va oʻqish hamda yozuvlar, bogʻlanishlar, qaydlar va vazifalarni yaratish yoki yangilash imkonini beradi. HubSpot ning oʻz mahalliy serveri HubSpot hisobingizdagi xizmat kaliti bilan ishlaydi. Kalitning ruxsat doiralari agentlar nimani oʻqiy va oʻzgartira olishini belgilaydi. Serverda oʻchirish vositalari yoʻq.",
  "marketplace.plugin.hubspot.app":
    "Xizmat kalitli HubSpot mahalliy MCP serveri orqali CRM qidiruvi, yozuv va bogʻlanish yangilanishlari, qaydlar va vazifalar.",
  "marketplace.plugin.hubspot.prompt.deals": "Ochiq bitimlarimni bosqich va summa boʻyicha umumlashtir.",
  "marketplace.plugin.hubspot.prompt.contact": "Ushbu kompaniyadagi kontaktlar haqida nima bilamiz?",
  "marketplace.plugin.hubspot.prompt.note": "HubSpot da ushbu kontaktga bugungi qoʻngʻiroq haqida qayd qoʻsh.",
  "marketplace.plugin.ibkr.tagline": "Brokerlik hisobi maʼlumotlari",
  "marketplace.plugin.ibkr.description":
    "IBKR agentlarga kirilgan Interactive Brokers hisobi uchun pozitsiyalar, balanslar, buyurtmalar va bozor maʼlumotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Interactive Brokers hisobiga kiradi.",
  "marketplace.plugin.ibkr.app":
    "Brauzer orqali kiriladigan Interactive Brokers MCP serveri orqali pozitsiyalar, balanslar, buyurtmalar va bozor maʼlumotlari.",
  "marketplace.plugin.ibkr.prompt.positions":
    "Joriy pozitsiyalarimni va ularning amalga oshirilmagan foyda-zararini umumlashtir.",
  "marketplace.plugin.ibkr.prompt.balances": "Naqd pul balansim va xarid qobiliyatim qancha?",
  "marketplace.plugin.ibkr.prompt.quote": "AAPL uchun eng oxirgi kotirovka va kunlik oraliqni koʻrsat.",
  "marketplace.plugin.ifttt.tagline": "Ilovalar va qurilmalarni ulash",
  "marketplace.plugin.ifttt.description":
    "IFTTT agentlarga kirilgan IFTTT hisobiga ulangan xizmatlar va qurilmalarda, masalan Slack xabari yoki aqlli chiroqlarda amallarni bajarish hamda appletlar yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz IFTTT hisobiga kiradi.",
  "marketplace.plugin.ifttt.app":
    "Brauzer orqali kiriladigan IFTTT MCP serveri orqali ulangan xizmatlardagi amallar va applet yaratish.",
  "marketplace.plugin.ifttt.prompt.services": "Ulangan xizmatlarimdan qaysilaridan IFTTT orqali foydalana olasan?",
  "marketplace.plugin.ifttt.prompt.ideas":
    "Yangi xatlardagi biriktirmalarni bulutli xotiraga saqlaydigan appletlarni taklif qil.",
  "marketplace.plugin.ifttt.prompt.draftApplet": "Quyosh botganda ayvon chirogʻimni yoqadigan applet sozla.",
  "marketplace.plugin.incidentio.tagline": "Hodisalar va navbatchilik",
  "marketplace.plugin.incidentio.description":
    "incident.io agentlarga kirilgan tashkilotda hodisalar, ogohlantirishlar, navbatchilik jadvallari va katalog yozuvlarini oʻqish hamda hodisalarni yangilash imkonini beradi. Administrator Sozlamalarda MCP serverini yoqishi kerak va har bir foydalanuvchi brauzer orqali kiradi.",
  "marketplace.plugin.incidentio.app":
    "Brauzer orqali kiriladigan incident.io MCP serveri orqali hodisalar, ogohlantirishlar, navbatchilik jadvallari va katalog.",
  "marketplace.plugin.incidentio.prompt.openIncidents": "Ochiq hodisalar va ularning jiddiylik darajasini sanab ber.",
  "marketplace.plugin.incidentio.prompt.onCall": "Hozir platforma jamoasi uchun kim navbatchi?",
  "marketplace.plugin.incidentio.prompt.incidentSummary":
    "Tahlil hisoboti uchun kechagi maʼlumotlar bazasi hodisasining qisqacha mazmunini tuz.",
  "marketplace.plugin.instantly.tagline": "Sovuq email kampaniyalari",
  "marketplace.plugin.instantly.description":
    "Instantly agentlarga kirilgan ish maydonida kampaniyalar, lidlar va tahlillarni oʻqish hamda kampaniyalar va lid roʻyxatlari qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Instantly hisobiga kiradi.",
  "marketplace.plugin.instantly.app":
    "Brauzer orqali kiriladigan Instantly MCP serveri orqali kampaniyalar, lidlar va tahlillar.",
  "marketplace.plugin.instantly.prompt.campaignStats":
    "Faol kampaniyalarimning ochilish va javob koʻrsatkichlarini taqqosla.",
  "marketplace.plugin.instantly.prompt.leads": "Bu hafta qaysi lidlar va qaysi kampaniyaga javob berdi?",
  "marketplace.plugin.instantly.prompt.draftSequence":
    "Yangi SaaS lidlar roʻyxati uchun uch bosqichli kuzatuv ketma-ketligi qoralamasini tuz, lekin uni ishga tushirma.",
  "marketplace.plugin.intercom.tagline": "Mijozlarni qoʻllab-quvvatlash suhbatlari",
  "marketplace.plugin.intercom.description":
    "Intercom agentlarga kirilgan ish maydonida suhbatlar, tiketlar va kontaktlarni qidirish va oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Intercom hisobiga kiradi; ushbu manzil AQSH da joylashgan ish maydonlari uchun.",
  "marketplace.plugin.intercom.app":
    "Brauzer orqali kiriladigan Intercom MCP serveri orqali suhbat, tiket va kontakt qidiruvi.",
  "marketplace.plugin.intercom.prompt.openConversations": "Oxirgi 24 soatdagi ochiq suhbatlarni umumlashtir.",
  "marketplace.plugin.intercom.prompt.customer":
    "Ushbu mijoz elektron pochtasi uchun oxirgi suhbatlar va tiketlarini koʻrsat.",
  "marketplace.plugin.intercom.prompt.themes":
    "Bu haftadagi qoʻllab-quvvatlash suhbatlarida eng koʻp uchragan mavzular qaysilar?",
  "marketplace.plugin.invideo.tagline": "AI video yaratish",
  "marketplace.plugin.invideo.description":
    "invideo agentlarga kirilgan invideo hisobida ssenariy yoki soʻrov asosida videolar yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz invideo hisobiga kiradi.",
  "marketplace.plugin.invideo.app":
    "Brauzer orqali kiriladigan invideo MCP serveri orqali ssenariy va soʻrovlardan video yaratish.",
  "marketplace.plugin.invideo.prompt.explainer":
    "Ilovamiz fayllarni qanday sinxronlashi haqida 60 soniyalik tushuntiruvchi video yarat.",
  "marketplace.plugin.invideo.prompt.script": "Ushbu blog postini ovozli sharhli qisqa videoga aylantir.",
  "marketplace.plugin.invideo.prompt.social": "Bahorgi chegirmamizni eʼlon qiluvchi 30 soniyalik vertikal video yarat.",
  "marketplace.plugin.jobtread.tagline": "Qurilish ishlarini boshqarish",
  "marketplace.plugin.jobtread.description":
    "JobTread agentlarga kirilgan JobTread tashkilotida ishlar, budjetlar, kunlik jurnallar, vazifalar va hujjatlarni oʻqish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz JobTread hisobiga kiradi.",
  "marketplace.plugin.jobtread.app":
    "Brauzer orqali kiriladigan JobTread MCP serveri orqali ishlar, budjetlar, kunlik jurnallar va vazifalar.",
  "marketplace.plugin.jobtread.prompt.activeJobs": "Faol ishlarimni va ularning joriy holatini sanab ber.",
  "marketplace.plugin.jobtread.prompt.budget": "Smith oshxona taʼmiri uchun budjet va haqiqiy xarajatlarni taqqosla.",
  "marketplace.plugin.jobtread.prompt.dailyLog":
    "Ushbu qaydlar asosida Main Street ishi uchun bugungi kunlik jurnal qoralamasini yoz.",
  "marketplace.plugin.kajabi.tagline": "Kurslar va muallif biznesi",
  "marketplace.plugin.kajabi.description":
    "Kajabi agentlarga kirilgan Kajabi saytida mahsulotlar, kurslar, kontaktlar va takliflarni oʻqish va boshqarish imkonini beradi. U toʻlov qabul qila olmaydi yoki email tarqatmalarini yubora olmaydi.",
  "marketplace.plugin.kajabi.app":
    "Brauzer orqali kiriladigan Kajabi MCP serveri orqali mahsulotlar, kurslar, kontaktlar va takliflar.",
  "marketplace.plugin.kajabi.prompt.products":
    "Mahsulotlarim va kurslarimni hamda har birida nechta aʼzo borligini sanab ber.",
  "marketplace.plugin.kajabi.prompt.contacts": "Oxirgi 30 kunda qaysi kontaktlar qoʻshildi?",
  "marketplace.plugin.kajabi.prompt.courseOutline": "Narxlash haqidagi yangi kurs moduli uchun reja qoralamasini tuz.",
  "marketplace.plugin.kensho.tagline": "S&P Global moliyaviy maʼlumotlari",
  "marketplace.plugin.kensho.description":
    "Kensho agentlarga Kensho LLM-ready API orqali S&P Global kompaniya moliyaviy koʻrsatkichlari, daromad qoʻngʻiroqlari transkriptlari va bozor maʼlumotlarini oʻqish imkonini beradi. Unga S&P Global yoki Kensho obunasi kerak va har bir foydalanuvchi brauzer orqali kiradi.",
  "marketplace.plugin.kensho.app":
    "Brauzer orqali kiriladigan Kensho MCP serveri orqali kompaniya moliyaviy koʻrsatkichlari, transkriptlar va bozor maʼlumotlari.",
  "marketplace.plugin.kensho.prompt.financials":
    "Microsoft ning oxirgi besh yillik daromadi va operatsion marjasini koʻrsat.",
  "marketplace.plugin.kensho.prompt.transcript": "Nvidia ning eng oxirgi daromad hisoboti qoʻngʻirogʻini umumlashtir.",
  "marketplace.plugin.kensho.prompt.compare": "AQSH ning uchta eng yirik aviakompaniyasining sof qarzini taqqosla.",
  "marketplace.plugin.kit.tagline": "Mualliflar uchun email byulletenlari",
  "marketplace.plugin.kit.description":
    "Kit agentlarga kirilgan Kit hisobida obunachilar, teglar, segmentlar, ketma-ketliklar va tarqatmalarni oʻqish, obunachilarni boshqarish va tarqatmalar qoralamasini tuzish imkonini beradi. U hech qachon tarqatma yubormaydi va unga pullik Kit tarifi kerak.",
  "marketplace.plugin.kit.app":
    "Brauzer orqali kiriladigan Kit MCP serveri orqali obunachilar, teglar, ketma-ketliklar va tarqatma qoralamalari.",
  "marketplace.plugin.kit.prompt.growth": "Bu oy nechta obunachi qoʻshildi va qaysi formalardan?",
  "marketplace.plugin.kit.prompt.broadcastStats":
    "Oxirgi beshta tarqatmamning ochilish va bosish koʻrsatkichlarini taqqosla.",
  "marketplace.plugin.kit.prompt.draftBroadcast": "Yangi seminarimni eʼlon qiluvchi tarqatma qoralamasini yoz.",
  "marketplace.plugin.klaviyo.tagline": "Email va SMS marketing",
  "marketplace.plugin.klaviyo.description":
    "Klaviyo agentlarga kirilgan Klaviyo hisobida kampaniyalar, oqimlar, roʻyxatlar, segmentlar, profillar va samaradorlik hisobotlarini oʻqish hamda kampaniyalar qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali Owner, Admin yoki Manager roli bilan kiradi.",
  "marketplace.plugin.klaviyo.app":
    "Brauzer orqali kiriladigan Klaviyo MCP serveri orqali kampaniyalar, oqimlar, segmentlar va hisobotlar.",
  "marketplace.plugin.klaviyo.prompt.campaignReport":
    "Oʻtgan oy qaysi email kampaniyalari eng yuqori daromad keltirdi?",
  "marketplace.plugin.klaviyo.prompt.flows":
    "Xush kelibsiz va tark etilgan savat oqimlarimning natijalarini umumlashtir.",
  "marketplace.plugin.klaviyo.prompt.draftCampaign":
    "Yangi yozgi kolleksiya uchun email kampaniyasi qoralamasini tuz, lekin uni rejalashtirma.",
  "marketplace.plugin.knowify.tagline": "Pudratchi ishlarini boshqarish",
  "marketplace.plugin.knowify.description":
    "Knowify agentlarga kirilgan Knowify hisobida ishlar, mijozlar, smetalar, hisob-fakturalar va vaqt yozuvlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Knowify hisobiga kiradi.",
  "marketplace.plugin.knowify.app":
    "Brauzer orqali kiriladigan Knowify MCP serveri orqali ishlar, mijozlar, smetalar va hisob-fakturalar.",
  "marketplace.plugin.knowify.prompt.activeJobs":
    "Faol ishlarimni va har bir budjetning qanchasi ishlatilganini sanab ber.",
  "marketplace.plugin.knowify.prompt.unpaid": "Qaysi hisob-fakturalarning muddati oʻtgan va qaysi mijozlar boʻyicha?",
  "marketplace.plugin.knowify.prompt.estimate": "Ushbu qaydlar asosida hammom taʼmiri uchun smeta qoralamasini tuz.",
  "marketplace.plugin.krisp.tagline": "Uchrashuv qaydlari va transkriptlar",
  "marketplace.plugin.krisp.description":
    "Krisp agentlarga kirilgan Krisp hisobida uchrashuv transkriptlari, qisqacha mazmunlari, harakat bandlari va kelgusi uchrashuvlarni qidirish va oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Krisp hisobiga kiradi.",
  "marketplace.plugin.krisp.app":
    "Brauzer orqali kiriladigan Krisp MCP serveri orqali uchrashuv transkriptlari, qisqacha mazmunlar va harakat bandlari.",
  "marketplace.plugin.krisp.prompt.actionItems": "Bu haftadagi uchrashuvlarimdan harakat bandlarini sanab ber.",
  "marketplace.plugin.krisp.prompt.meetingSummary": "Dizayn jamoasi bilan kechagi qoʻngʻiroqni umumlashtir.",
  "marketplace.plugin.krisp.prompt.upcoming":
    "Ertaga qaysi uchrashuvlarim bor va har bir guruh bilan oxirgi marta nimalarni muhokama qildik?",
  "marketplace.plugin.lark.tagline": "Hujjatlar va jamoaviy xabarlar",
  "marketplace.plugin.lark.description":
    "Lark agentlarga kirilgan Lark ish maydonida hujjatlarni qidirish, oʻqish, yaratish va izohlash, guruh chatlari va xabarlarni oʻqish hamda foydalanuvchilarni topish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Lark hisobiga kiradi.",
  "marketplace.plugin.lark.app":
    "Brauzer orqali kiriladigan Lark MCP serveri orqali hujjatlar, guruh chatlari va foydalanuvchi qidiruvi.",
  "marketplace.plugin.lark.prompt.findDoc": "Eng oxirgi mahsulot yoʻl xaritasi hujjatini top va uni umumlashtir.",
  "marketplace.plugin.lark.prompt.chatSummary": "Loyiha guruh chatidagi bugungi xabarlarni umumlashtir.",
  "marketplace.plugin.lark.prompt.draftDoc": "Ushbu bandlardan uchrashuv qaydlari hujjatini yarat.",
  "marketplace.plugin.launchdarkly.tagline": "Funksiya bayroqlari va tajribalar",
  "marketplace.plugin.launchdarkly.description":
    "LaunchDarkly agentlarga kirilgan LaunchDarkly hisobida funksiya bayroqlari, segmentlar va AI konfiguratsiyalarini oʻqish, yaratish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali kiradi; EU va Federal nusxalari qoʻllab-quvvatlanmaydi.",
  "marketplace.plugin.launchdarkly.app":
    "Brauzer orqali kiriladigan LaunchDarkly MCP serveri orqali funksiya bayroqlari, segmentlar va AI konfiguratsiyalari.",
  "marketplace.plugin.launchdarkly.prompt.staleFlags":
    "Qaysi funksiya bayroqlari 90 kun ichida oʻzgarmagan va tozalash uchun xavfsiz?",
  "marketplace.plugin.launchdarkly.prompt.flagStatus":
    "Ishlab chiqarishda new-checkout bayrogʻining maqsadlash qoidalarini koʻrsat.",
  "marketplace.plugin.launchdarkly.prompt.newFlag":
    "Tungi rejimni ishga tushirish uchun barcha muhitlarda oʻchiq boʻlgan mantiqiy bayroq yarat.",
  "marketplace.plugin.lemlist.tagline": "Sotuv murojaat kampaniyalari",
  "marketplace.plugin.lemlist.description":
    "lemlist agentlarga kirilgan jamoada kampaniyalar, lidlar va kampaniya statistikasini oʻqish hamda ketma-ketliklar va lid roʻyxatlari qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz lemlist hisobiga kiradi.",
  "marketplace.plugin.lemlist.app":
    "Brauzer orqali kiriladigan lemlist MCP serveri orqali kampaniyalar, lidlar va statistika.",
  "marketplace.plugin.lemlist.prompt.campaignStats": "Faol kampaniyalarimning javob koʻrsatkichlarini taqqosla.",
  "marketplace.plugin.lemlist.prompt.interested": "Bu hafta qaysi lidlar qiziqqan deb belgilandi?",
  "marketplace.plugin.lemlist.prompt.draftSequence":
    "Agentlik asoschilari uchun toʻrt bosqichli ketma-ketlik qoralamasini tuz, lekin uni ishga tushirma.",
  "marketplace.plugin.littlebird.tagline": "Shaxsiy ish xotirasi",
  "marketplace.plugin.littlebird.description":
    "Littlebird agentlarga kirilgan foydalanuvchining uchrashuvlar, qarorlar va oldingi ishlar boʻyicha Littlebird xotirasini qidirish imkonini beradi. Unga Littlebird Power yoki undan yuqori tarif kerak va har bir foydalanuvchi brauzer orqali kiradi.",
  "marketplace.plugin.littlebird.app":
    "Brauzer orqali kiriladigan Littlebird MCP serveri orqali uchrashuvlar, qarorlar va oldingi ishlarni qidirish.",
  "marketplace.plugin.littlebird.prompt.decisions": "Oʻtgan hafta narx oʻzgarishi haqida nima qaror qildik?",
  "marketplace.plugin.littlebird.prompt.recap": "Kecha nimalar ustida ishlaganimni umumlashtir.",
  "marketplace.plugin.littlebird.prompt.context":
    "Ishga tushirish rejasi haqida Anna bilan nimalarni muhokama qilganimni top.",
  "marketplace.plugin.localmcp.tagline": "Kompyuteringizdagi ilovalar",
  "marketplace.plugin.localmcp.description":
    "LMCP agentlarga LMCP uzatuvchisi orqali foydalanuvchining oʻz Mac yoki Windows kompyuteridagi pochta, taqvim, fayllar va boshqa ilovalardan foydalanish imkonini beradi. Foydalanuvchi LMCP ilovasini oʻrnatishi va Cloud Data Forwarding ni yoqishi, soʻng brauzer orqali kirishi kerak.",
  "marketplace.plugin.localmcp.app":
    "Brauzer orqali kiriladigan Colibird MCP serveri orqali foydalanuvchi kompyuteridagi pochta, taqvim va fayllar.",
  "marketplace.plugin.localmcp.prompt.calendar": "Ertaga taqvimimda nimalar bor?",
  "marketplace.plugin.localmcp.prompt.unreadMail": "Bugungi oʻqilmagan xatlarimni umumlashtir.",
  "marketplace.plugin.localmcp.prompt.draftMail":
    "Rahbarimdan kelgan oxirgi xatga javob qoralamasini yoz, lekin uni yuborma.",
  "marketplace.plugin.longbridge.tagline": "Brokerlik va bozor maʼlumotlari",
  "marketplace.plugin.longbridge.description":
    "Longbridge agentlarga kirilgan Longbridge hisobi uchun kotirovkalar, bozor maʼlumotlari, pozitsiyalar va hisob balanslarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Longbridge hisobiga kiradi.",
  "marketplace.plugin.longbridge.app":
    "Brauzer orqali kiriladigan Longbridge MCP serveri orqali kotirovkalar, bozor maʼlumotlari, pozitsiyalar va balanslar.",
  "marketplace.plugin.longbridge.prompt.positions": "Pozitsiyalarimni va ularning bugungi foyda-zararini umumlashtir.",
  "marketplace.plugin.longbridge.prompt.quote": "TSLA uchun eng oxirgi kotirovka va savdo hajmini koʻrsat.",
  "marketplace.plugin.longbridge.prompt.watch": "Bu oy AAPL, MSFT va NVDA narx oʻzgarishlarini taqqosla.",
  "marketplace.plugin.lovable.tagline": "Soʻrovlardan ilovalar yaratish",
  "marketplace.plugin.lovable.description":
    "Lovable agentlarga kirilgan Lovable ish maydonida loyihalar yaratish, yigʻish soʻrovlarini yuborish, loyiha tahlillarini oʻqish va loyihalarni nashr etish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Lovable hisobiga kiradi.",
  "marketplace.plugin.lovable.app":
    "Brauzer orqali kiriladigan Lovable MCP serveri orqali loyiha yaratish, yigʻish soʻrovlari va tahlillar.",
  "marketplace.plugin.lovable.prompt.projects":
    "Lovable loyihalarimni va har biri oxirgi marta qachon oʻzgartirilganini sanab ber.",
  "marketplace.plugin.lovable.prompt.newApp":
    "Kirish sahifasiga ega oddiy odatlar kuzatuvchisi uchun yangi loyiha boshla.",
  "marketplace.plugin.lovable.prompt.change": "Landing sahifa loyihamga uchta tarifli narxlar boʻlimini qoʻsh.",
  "marketplace.plugin.lusha.tagline": "B2B kontakt va kompaniya maʼlumotlari",
  "marketplace.plugin.lusha.description":
    "Lusha agentlarga kirilgan Lusha hisobidan olingan B2B maʼlumotlari bilan kontaktlar va kompaniyalarni qidirish hamda boyitish imkonini beradi. Boyitish hisobning Lusha kreditlarini sarflaydi.",
  "marketplace.plugin.lusha.app":
    "Brauzer orqali kiriladigan Lusha MCP serveri orqali kontakt va kompaniya qidiruvi hamda boyitish.",
  "marketplace.plugin.lusha.prompt.company": "Acme Robotics kompaniyasining hajmi, sohasi va joylashuvini top.",
  "marketplace.plugin.lusha.prompt.prospects":
    "Berlindagi 50 dan 200 gacha xodimi bor dasturiy taʼminot kompaniyalarining marketing rahbarlarini top.",
  "marketplace.plugin.lusha.prompt.enrich": "Ushbu beshta kontakt roʻyxatini lavozimlari va kompaniyalari bilan boyit.",
  "marketplace.plugin.magicpatterns.tagline": "AI UI prototiplari",
  "marketplace.plugin.magicpatterns.description":
    "Magic Patterns agentlarga kirilgan Magic Patterns hisobida UI dizaynlari va prototiplarini yaratish va oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Magic Patterns hisobiga kiradi.",
  "marketplace.plugin.magicpatterns.app":
    "Brauzer orqali kiriladigan Magic Patterns MCP serveri orqali UI dizayni va prototip yaratish.",
  "marketplace.plugin.magicpatterns.prompt.dashboard":
    "Loyihalarni boshqarish ilovasi uchun sozlamalar sahifasini dizayn qil.",
  "marketplace.plugin.magicpatterns.prompt.iterate":
    "Boshlangʻich tanishuv dizaynini soddalashtir va kamroq bosqichdan foydalan.",
  "marketplace.plugin.magicpatterns.prompt.code": "Ilovaga qoʻshishim uchun eng oxirgi dizaynimning kodini ol.",
  "marketplace.plugin.magnific.tagline": "AI tasvir va video vositalari",
  "marketplace.plugin.magnific.description":
    "Magnific agentlarga kirilgan Magnific hisobi bilan tasvirlar va videolarni yaratish, sifatini oshirish va tahrirlash imkonini beradi. Unga pullik Magnific tarifi kerak va hisob kreditlarini sarflaydi.",
  "marketplace.plugin.magnific.app":
    "Brauzer orqali kiriladigan Magnific MCP serveri orqali tasvir va video yaratish hamda sifatini oshirish.",
  "marketplace.plugin.magnific.prompt.heroImage": "Quyosh chiqishidagi sokin ish joyining bosh sahifa tasvirini yarat.",
  "marketplace.plugin.magnific.prompt.upscale": "Ushbu mahsulot fotosini 4K gacha kattalashtir.",
  "marketplace.plugin.magnific.prompt.variations": "Ushbu logotip eskizining uchta uslub variantini yarat.",
  "marketplace.plugin.mailerlite.tagline": "Email marketing",
  "marketplace.plugin.mailerlite.description":
    "MailerLite agentlarga kirilgan MailerLite hisobida obunachilar, guruhlar, kampaniyalar va avtomatlashtirishlarni oʻqish hamda kampaniyalar qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz MailerLite hisobiga kiradi.",
  "marketplace.plugin.mailerlite.app":
    "Brauzer orqali kiriladigan MailerLite MCP serveri orqali obunachilar, guruhlar, kampaniyalar va avtomatlashtirishlar.",
  "marketplace.plugin.mailerlite.prompt.campaignStats":
    "Oxirgi beshta kampaniyamning ochilish va bosish koʻrsatkichlarini taqqosla.",
  "marketplace.plugin.mailerlite.prompt.groups": "Har bir guruhda nechta faol obunachi bor?",
  "marketplace.plugin.mailerlite.prompt.draftCampaign":
    "Yangi funksiyalarimiz haqida axborot byulleteni qoralamasini tuz, lekin uni yuborma.",
  "marketplace.plugin.make.tagline": "Vizual ish jarayoni avtomatlashtiruvi",
  "marketplace.plugin.make.description":
    "Make agentlarga kirilgan Make tashkilotida ssenariylar roʻyxatini koʻrish, ularni oʻqish va ishga tushirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Make hisobiga kiradi.",
  "marketplace.plugin.make.app":
    "Brauzer orqali kiriladigan Make MCP serveri orqali ssenariy qidiruvi va ishga tushirishlar.",
  "marketplace.plugin.make.prompt.scenarios":
    "Faol ssenariylarimni va bu hafta qaysilari muvaffaqiyatsiz boʻlganini sanab ber.",
  "marketplace.plugin.make.prompt.explain": "Lid qabul qilish ssenariyim nima qilishini bosqichma-bosqich tushuntir.",
  "marketplace.plugin.make.prompt.inputs": "Haftalik hisobot ssenariyimga qaysi kirish maʼlumotlari kerak?",
  "marketplace.plugin.massive.tagline": "Aksiya va kripto bozor maʼlumotlari",
  "marketplace.plugin.massive.description":
    "Massive agentlarga kirilgan Massive hisobi bilan aksiya, opsion, valyuta va kripto bozor maʼlumotlarini, masalan narxlar, umumlashmalar va kompaniya tafsilotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Massive hisobiga kiradi.",
  "marketplace.plugin.massive.app":
    "Brauzer orqali kiriladigan Massive MCP serveri orqali aksiya, opsion, valyuta va kripto bozor maʼlumotlari.",
  "marketplace.plugin.massive.prompt.dailyBars": "Oxirgi oy davomida AAPL ning kunlik yopilish narxlarini koʻrsat.",
  "marketplace.plugin.massive.prompt.compare": "SPY, QQQ va IWM ning yil boshidan beri daromadliligini taqqosla.",
  "marketplace.plugin.massive.prompt.crypto": "Bitcoin ning joriy narxi va 24 soatlik hajmi qancha?",
  "marketplace.plugin.mem.tagline": "Qaydlar va kolleksiyalar",
  "marketplace.plugin.mem.description":
    "Mem agentlarga qaydlarni qidirish, oʻqish va yaratish hamda ularni kolleksiyalarda tartiblash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Mem hisobiga kiradi.",
  "marketplace.plugin.mem.app":
    "Brauzer orqali kiriladigan Mem MCP serveri orqali qaydlarni qidirish, oʻqish, yaratish va kolleksiyalar.",
  "marketplace.plugin.mem.prompt.findNotes": "Q3 rejalashtirish uchrashuvi haqidagi qaydlarimni top va umumlashtir.",
  "marketplace.plugin.mem.prompt.newNote": "Ushbu suhbatdagi harakat bandlari bilan qayd yarat.",
  "marketplace.plugin.mem.prompt.collection": "Oxirgi oydagi Research kolleksiyamda turgan qaydlarni sanab ber.",
  "marketplace.plugin.mercury.tagline": "Biznes bank hisoblari va tranzaksiyalar",
  "marketplace.plugin.mercury.description":
    "Mercury agentlarga hisob balanslari, tranzaksiyalar, kartalar va oluvchilarni oʻqish hamda Mercury da tasdiqlashni talab qiluvchi toʻlov soʻrovlari qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Mercury hisobiga kiradi.",
  "marketplace.plugin.mercury.app":
    "Brauzer orqali kiriladigan Mercury MCP serveri orqali balanslar, tranzaksiyalar, kartalar va toʻlov soʻrovlari.",
  "marketplace.plugin.mercury.prompt.balances": "Mercury hisoblarimning joriy balanslari qancha?",
  "marketplace.plugin.mercury.prompt.spend": "Oʻtgan oydagi karta xarajatlarini turkumlar boʻyicha umumlashtir.",
  "marketplace.plugin.mercury.prompt.receipts": "Bu oydagi qaysi tranzaksiyalarda chek yoki qayd yoʻq?",
  "marketplace.plugin.metaAds.tagline": "Facebook va Instagram reklama kampaniyalari",
  "marketplace.plugin.metaAds.description":
    "Agentlar siz boshqaradigan reklama hisoblarida kampaniya, reklama guruhi va reklama natijalarini oʻqishi hamda kampaniyalarga oʻzgarishlar qoralamasini tuzishi mumkin.",
  "marketplace.plugin.metaAds.app":
    "Brauzer orqali kiriladigan Meta MCP serveri orqali kampaniya hisoboti va boshqaruvi.",
  "marketplace.plugin.metaAds.prompt.performance":
    "Oʻtgan hafta kampaniyalarim qanday ishladi? Xarajat, natijalar va har bir natija narxini koʻrsat.",
  "marketplace.plugin.metaAds.prompt.underperform": "Bu oy qaysi reklama guruhlarida natija narxi eng yuqori?",
  "marketplace.plugin.metaAds.prompt.draftAd":
    "Yangi bahorgi chegirma reklamasi uchun uchta sarlavha va asosiy matn variantini tayyorla.",
  "marketplace.plugin.metricool.tagline": "Ijtimoiy tarmoqlar tahlili va rejalashtirish",
  "marketplace.plugin.metricool.description":
    "Metricool agentlarga ulangan brendlar uchun ijtimoiy tarmoqlar va reklama tahlillarini oʻqish hamda kontent taqvimida postlarni rejalashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Metricool hisobiga kiradi.",
  "marketplace.plugin.metricool.app":
    "Brauzer orqali kiriladigan Metricool MCP serveri orqali ijtimoiy tahlillar va postlarni rejalashtirish.",
  "marketplace.plugin.metricool.prompt.bestPosts": "Oʻtgan oy qaysi Instagram postlarim eng koʻp faollik toʻpladi?",
  "marketplace.plugin.metricool.prompt.bestTime":
    "Brendim uchun LinkedIn da post joylashning eng yaxshi vaqtlari qaysilar?",
  "marketplace.plugin.metricool.prompt.draftPost":
    "Mahsulot yangilanishimiz haqida kelasi seshanba uchun post qoralamasini yoz, lekin uni rejalashtirma.",
  "marketplace.plugin.miro.tagline": "Doskalar, diagrammalar va hujjatlar",
  "marketplace.plugin.miro.description":
    "Miro agentlarga foydalanuvchi kira oladigan doskalarda doska tarkibini oʻqish hamda diagrammalar, hujjatlar va jadvallar yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Miro hisobiga kiradi.",
  "marketplace.plugin.miro.app":
    "Brauzer orqali kiriladigan Miro MCP serveri orqali doska oʻqish va diagramma yaratish.",
  "marketplace.plugin.miro.prompt.summarizeBoard": "Retrospektiva doskamdagi stiker qaydlarni umumlashtir.",
  "marketplace.plugin.miro.prompt.flowchart":
    "Yangi doskada foydalanuvchi roʻyxatdan oʻtish jarayonining blok-sxemasini yarat.",
  "marketplace.plugin.miro.prompt.boardToSpec":
    "Ushbu doskadagi gʻoyalarni qisqa mahsulot spetsifikatsiyasiga aylantir.",
  "marketplace.plugin.mixpanel.tagline": "Mahsulot tahlili va hisobotlar",
  "marketplace.plugin.mixpanel.description":
    "Mixpanel agentlarga foydalanuvchi kira oladigan loyihalarda hodisalar, voronkalar, ushlab qolish va saqlangan hisobotlarni soʻrash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Mixpanel hisobiga kiradi.",
  "marketplace.plugin.mixpanel.app":
    "Brauzer orqali kiriladigan Mixpanel MCP serveri orqali hodisa, voronka va ushlab qolish soʻrovlari.",
  "marketplace.plugin.mixpanel.prompt.signups": "Bu chorakda har hafta nechta roʻyxatdan oʻtish boʻldi?",
  "marketplace.plugin.mixpanel.prompt.funnel":
    "Boshlangʻich tanishuv voronkasida foydalanuvchilar qayerda chiqib ketmoqda?",
  "marketplace.plugin.mixpanel.prompt.retention":
    "Oxirgi ikki reliz foydalanuvchilarining 30 kunlik ushlab qolishini taqqosla.",
  "marketplace.plugin.mobbin.tagline": "Haqiqiy ilova UI namunalari",
  "marketplace.plugin.mobbin.description":
    "Mobbin agentlarga dizayn namunasi sifatida haqiqiy mobil va veb-ilovalardan ekranlar, oqimlar va UI elementlarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Mobbin hisobiga kiradi.",
  "marketplace.plugin.mobbin.app":
    "Brauzer orqali kiriladigan Mobbin MCP serveri orqali ekran, oqim va UI elementlarini qidirish.",
  "marketplace.plugin.mobbin.prompt.onboarding":
    "Ommabop moliya ilovalaridagi boshlangʻich tanishuv oqimlarini koʻrsat.",
  "marketplace.plugin.mobbin.prompt.paywall": "iOS dagi toʻlov oynasi ekranlariga misollar top.",
  "marketplace.plugin.mobbin.prompt.compare":
    "Uchta sayohat ilovasi oʻz qidiruv ekranini qanday dizayn qilganini taqqosla.",
  "marketplace.plugin.monarch.tagline": "Shaxsiy moliya va budjetlar",
  "marketplace.plugin.monarch.description":
    "Monarch agentlarga foydalanuvchining Monarch hisobida hisoblar, tranzaksiyalar, budjetlar va pul oqimini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Monarch hisobiga kiradi.",
  "marketplace.plugin.monarch.app":
    "Brauzer orqali kiriladigan Monarch MCP serveri orqali hisoblar, tranzaksiyalar, budjetlar va pul oqimi.",
  "marketplace.plugin.monarch.prompt.spending": "Oʻtgan oy tashqarida ovqatlanishga qancha sarfladim?",
  "marketplace.plugin.monarch.prompt.budget": "Bu oy qaysi budjet toifalaridan oshib ketdim?",
  "marketplace.plugin.monarch.prompt.cashFlow": "Oxirgi uch oydagi daromad va xarajatlarimni umumlashtir.",
  "marketplace.plugin.monday.tagline": "Doskalar, elementlar va yangilanishlar",
  "marketplace.plugin.monday.description":
    "monday.com agentlarga foydalanuvchi kira oladigan ish maydonlarida doskalar va elementlarni oʻqish, elementlarni yaratish va yangilash hamda yangilanishlar joylash imkonini beradi. Hisob administratori avval monday MCP ilovasini oʻrnatishi kerak boʻlishi mumkin.",
  "marketplace.plugin.monday.app":
    "Brauzer orqali kiriladigan monday.com MCP serveri orqali doska va elementlarni oʻqish, element yaratish va yangilanishlar.",
  "marketplace.plugin.monday.prompt.myItems": "Qaysi elementlar menga tayinlangan va bu hafta bajarilishi kerak?",
  "marketplace.plugin.monday.prompt.stuck": "Mahsulot yoʻl xaritasi doskasidagi qaysi elementlar toʻxtab qolgan?",
  "marketplace.plugin.monday.prompt.newItem":
    "Marketing doskasida juma muddati bilan axborot byulletenini ishga tushirish elementi yarat.",
  "marketplace.plugin.moomoo.tagline": "Bozor kotirovkalari va brokerlik hisobi",
  "marketplace.plugin.moomoo.description":
    "moomoo agentlarga kirilgan brokerlik hisobida bozor kotirovkalari, pozitsiyalar va buyurtmalarni oʻqish hamda buyurtmalar joylashtirish imkonini beradi. Buyurtmalar haqiqiy mablagʻlardan foydalanadi.",
  "marketplace.plugin.moomoo.app":
    "Brauzer orqali kiriladigan moomoo MCP serveri orqali bozor maʼlumotlari, pozitsiyalar va buyurtmalar.",
  "marketplace.plugin.moomoo.prompt.quote": "AAPL ning eng oxirgi kotirovkasi qancha va bugun u qanday oʻzgardi?",
  "marketplace.plugin.moomoo.prompt.positions":
    "Joriy pozitsiyalarimni va ularning amalga oshirilmagan foyda-zararini umumlashtir.",
  "marketplace.plugin.moomoo.prompt.orders": "Ochiq buyurtmalarim va yaqindagi bajarilgan bitimlarni sanab ber.",
  "marketplace.plugin.mural.tagline": "Tuvalar, stikerlar va diagrammalar",
  "marketplace.plugin.mural.description":
    "Mural agentlarga foydalanuvchi kira oladigan ish maydonlarida murallarni oʻqish hamda ularga stiker qaydlar, matn va diagrammalar qoʻshish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Mural hisobiga kiradi.",
  "marketplace.plugin.mural.app":
    "Brauzer orqali kiriladigan Mural MCP serveri orqali muralni oʻqish va tuvalni tahrirlash.",
  "marketplace.plugin.mural.prompt.summarize": "Fikrlar almashish muralimdagi gʻoyalarni umumlashtir.",
  "marketplace.plugin.mural.prompt.cluster": "Ushbu muraldagi stiker qaydlarni mavzular boʻyicha guruhla.",
  "marketplace.plugin.mural.prompt.journey": "Yangi muralda toʻlov jarayonimiz uchun mijoz sayohati xaritasini yarat.",
  "marketplace.plugin.navan.tagline": "Sayohat va xarajat maʼlumotlari",
  "marketplace.plugin.navan.description":
    "Navan agentlarga xarajatlar xulosalari, tranzaksiyalar va siyosat tafsilotlari kabi sayohat va xarajat maʼlumotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Navan hisobiga kiradi.",
  "marketplace.plugin.navan.app": "Brauzer orqali kiriladigan Navan MCP serveri orqali sayohat va xarajat hisoboti.",
  "marketplace.plugin.navan.prompt.travelSpend": "Oʻtgan chorakda jamoamiz xizmat safarlariga qancha sarfladi?",
  "marketplace.plugin.navan.prompt.outOfPolicy": "Oʻtgan oydagi siyosatga zid xarajatlarni sanab ber.",
  "marketplace.plugin.navan.prompt.topVendors": "Bu yil qaysi mehmonxonalar va aviakompaniyalarga eng koʻp sarfladik?",
  "marketplace.plugin.northbeam.tagline": "Marketing atributsiya maʼlumotlari",
  "marketplace.plugin.northbeam.description":
    "Northbeam agentlarga marketing kanallari va kampaniyalari boʻylab atributsiyalanadigan daromad, xarajat va reklama xarajatlaridan qaytishni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Northbeam hisobiga kiradi.",
  "marketplace.plugin.northbeam.app":
    "Brauzer orqali kiriladigan Northbeam MCP serveri orqali atributsiya va kanal samaradorligi hisoboti.",
  "marketplace.plugin.northbeam.prompt.roas": "Oxirgi 30 kunda kanallar boʻyicha ROAS qanday boʻldi?",
  "marketplace.plugin.northbeam.prompt.campaigns":
    "Oʻtgan hafta qaysi Meta kampaniyalari eng koʻp atributsiyalanadigan daromad keltirdi?",
  "marketplace.plugin.northbeam.prompt.spendTrend": "Bu oydagi xarajat va daromadni oʻtgan oy bilan taqqosla.",
  "marketplace.plugin.omneky.tagline": "AI reklama kreativlarini yaratish",
  "marketplace.plugin.omneky.description":
    "Omneky agentlarga brend maʼlumotlarini oʻqish hamda tasvir va video reklama kreativlarini yaratish imkonini beradi. Generatsiya Omneky kreditlarini sarflaydi.",
  "marketplace.plugin.omneky.app":
    "Brauzer orqali kiriladigan Omneky MCP serveri orqali brend maʼlumotlari va reklama kreativlarini yaratish.",
  "marketplace.plugin.omneky.prompt.brand": "Omneky hisobimda saqlangan brend qoʻllanmalarini umumlashtir.",
  "marketplace.plugin.omneky.prompt.imageAds": "Yozgi chegirmamiz uchun uchta tasvirli reklama variantini yarat.",
  "marketplace.plugin.omneky.prompt.adCopy":
    "Yangi mahsulotimiz haqidagi video reklama uchun sarlavhalar qoralamasini yoz.",
  "marketplace.plugin.openart.tagline": "AI tasvirlar va videolar",
  "marketplace.plugin.openart.description":
    "OpenArt agentlarga AI modellari yordamida tasvirlar va videolarni yaratish va tahrirlash imkonini beradi. Generatsiya OpenArt kreditlarini sarflaydi.",
  "marketplace.plugin.openart.app": "Brauzer orqali kiriladigan OpenArt MCP serveri orqali tasvir va video yaratish.",
  "marketplace.plugin.openart.prompt.image": "Quyosh botishidagi mayoqning akvarel illyustratsiyasini yarat.",
  "marketplace.plugin.openart.prompt.video": "Ushbu mahsulot fotosi sekin aylanayotgan qisqa video yarat.",
  "marketplace.plugin.openart.prompt.variations": "Oxirgi tasvirimning uchta uslub variantini yarat.",
  "marketplace.plugin.opusclip.tagline": "Uzun videolardan qisqa kliplar",
  "marketplace.plugin.opusclip.description":
    "OpusClip agentlarga uzun videolarni qisqa kliplarga aylantirish hamda foydalanuvchi hisobidagi kliplar va loyihalarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz OpusClip hisobiga kiradi.",
  "marketplace.plugin.opusclip.app":
    "Brauzer orqali kiriladigan OpusClip MCP serveri orqali klip yaratish va loyihalarga kirish.",
  "marketplace.plugin.opusclip.prompt.clip": "Ushbu podkast epizodi havolasidan qisqa kliplar yarat.",
  "marketplace.plugin.opusclip.prompt.projects": "Yaqindagi loyihalarim va ularning holatini sanab ber.",
  "marketplace.plugin.opusclip.prompt.bestClips": "Oxirgi loyihamdagi qaysi kliplar eng yuqori viruslilik balliga ega?",
  "marketplace.plugin.otter.tagline": "Uchrashuv transkriptlari va qaydlar",
  "marketplace.plugin.otter.description":
    "Otter.ai agentlarga foydalanuvchining Otter hisobida uchrashuv transkriptlari va qisqacha mazmunlarini qidirish va oʻqish imkonini beradi. Kirish faqat oʻqish uchun.",
  "marketplace.plugin.otter.app":
    "Brauzer orqali kiriladigan Otter.ai MCP serveri orqali uchrashuv qidiruvi va transkript oʻqish.",
  "marketplace.plugin.otter.prompt.lastMeeting": "Oxirgi uchrashuvimni umumlashtir va harakat bandlarini sanab ber.",
  "marketplace.plugin.otter.prompt.search": "Bu oy narxlash muhokama qilingan uchrashuvlarni top.",
  "marketplace.plugin.otter.prompt.followUp":
    "Kechagi mijoz bilan qoʻngʻiroqdan keyingi kuzatuv xati qoralamasini yoz.",
  "marketplace.plugin.pandadoc.tagline": "Hujjatlar, takliflar va elektron imzolar",
  "marketplace.plugin.pandadoc.description":
    "PandaDoc agentlarga hujjatlar va shablonlar roʻyxatini koʻrish, hujjat holatini tekshirish va shablonlardan hujjat yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz PandaDoc hisobiga kiradi.",
  "marketplace.plugin.pandadoc.app":
    "Brauzer orqali kiriladigan PandaDoc MCP serveri orqali hujjat va shablonlarga kirish hamda hujjat yaratish.",
  "marketplace.plugin.pandadoc.prompt.status": "Qaysi hujjatlarim imzoni kutmoqda?",
  "marketplace.plugin.pandadoc.prompt.templates": "Taklif shablonlarimni sanab ber.",
  "marketplace.plugin.pandadoc.prompt.draft": "Standart shablonimdan Acme Corp uchun taklif qoralamasini yarat.",
  "marketplace.plugin.parallel.tagline": "Veb-qidiruv va maʼlumot olish",
  "marketplace.plugin.parallel.description":
    "Parallel agentlarga internetda qidirish, sahifalardan kontent ajratib olish va dolzarb veb-dalillar asosida savollarga javob berish imkonini beradi. Qidiruv va sahifadan maʼlumot olish uchun hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.parallel.app":
    "Kirish talab qilinmaydigan Parallel MCP serveri orqali veb-qidiruv, sahifadan maʼlumot olish va vebga asoslangan javoblar.",
  "marketplace.plugin.parallel.prompt.search":
    "PostgreSQL uchun eng oxirgi reliz qaydlarini top va yangi funksiyalarni umumlashtir.",
  "marketplace.plugin.parallel.prompt.extract": "Ushbu sahifadan narxlar jadvalini ajratib ol.",
  "marketplace.plugin.parallel.prompt.question":
    "Hozirgacha qaysi Yevropa davlatlari eIDAS 2.0 raqamli hamyonini qabul qildi? Manbalarni keltir.",
  "marketplace.plugin.pennylane.tagline": "Buxgalteriya va hisob-fakturalar",
  "marketplace.plugin.pennylane.description":
    "Pennylane agentlarga hisob-fakturalar, tranzaksiyalar va bosh daftar yozuvlari kabi buxgalteriya maʼlumotlarini oʻqish imkonini beradi. Kirish faqat oʻqish uchun.",
  "marketplace.plugin.pennylane.app":
    "Brauzer orqali kiriladigan Pennylane MCP serveri orqali hisob-faktura, tranzaksiya va bosh daftarni oʻqish.",
  "marketplace.plugin.pennylane.prompt.unpaid": "Muddati oʻtgan mijoz hisob-fakturalarini sanab ber.",
  "marketplace.plugin.pennylane.prompt.expenses":
    "Oʻtgan chorakdagi yetkazib beruvchi xarajatlarini turkumlar boʻyicha umumlashtir.",
  "marketplace.plugin.pennylane.prompt.revenue": "Bu oydagi daromad oʻtgan yilning shu oyiga nisbatan qanday boʻldi?",
  "marketplace.plugin.picsart.tagline": "AI tasvir, video va audio vositalari",
  "marketplace.plugin.picsart.description":
    "Picsart agentlarga fonni olib tashlash va sifatni oshirish kabi AI vositalari yordamida tasvirlar, videolar va audioni yaratish va tahrirlash imkonini beradi. Ayrim vositalar Picsart kreditlarini sarflaydi.",
  "marketplace.plugin.picsart.app":
    "Brauzer orqali kiriladigan Picsart MCP serveri orqali tasvir, video va audio yaratish hamda tahrirlash.",
  "marketplace.plugin.picsart.prompt.removeBg": "Ushbu mahsulot fotosidan fonni olib tashla.",
  "marketplace.plugin.picsart.prompt.upscale": "Ushbu tasvirni ikki baravar kattalashtir.",
  "marketplace.plugin.picsart.prompt.generate": "Qahvaxona ochilishi uchun banner tasvirini yarat.",
  "marketplace.plugin.pipedrive.tagline": "Sotuv CRM bitimlari va kontaktlar",
  "marketplace.plugin.pipedrive.description":
    "Pipedrive agentlarga foydalanuvchining CRM tizimida bitimlar, kontaktlar va faolliklarni qidirish va oʻqish hamda yozuvlarni yaratish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Pipedrive hisobiga kiradi.",
  "marketplace.plugin.pipedrive.app":
    "Brauzer orqali kiriladigan Pipedrive MCP serveri orqali bitim, kontakt va faolliklarni boshqarish.",
  "marketplace.plugin.pipedrive.prompt.pipeline": "Ochiq bitimlarimni bosqich va qiymat boʻyicha umumlashtir.",
  "marketplace.plugin.pipedrive.prompt.stale": "Oxirgi ikki haftada faolligi boʻlmagan bitimlar qaysilar?",
  "marketplace.plugin.pipedrive.prompt.activity":
    "Kelasi dushanba kuni Acme bitimi uchun kuzatuv qoʻngʻirogʻi faolligini qoʻsh.",
  "marketplace.plugin.planetscale.tagline": "Maʼlumotlar bazalari, tarmoqlar va soʻrov tahlillari",
  "marketplace.plugin.planetscale.description":
    "PlanetScale agentlarga maʼlumotlar bazalari va tarmoqlar roʻyxatini koʻrish, sxemalar va soʻrov tahlillarini oʻqish hamda tashkilot administratori ruxsat berganidek soʻrovlarni bajarish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz PlanetScale hisobiga kiradi.",
  "marketplace.plugin.planetscale.app":
    "Brauzer orqali kiriladigan PlanetScale MCP serveri orqali maʼlumotlar bazasi, tarmoq, sxema va soʻrov tahlillariga kirish.",
  "marketplace.plugin.planetscale.prompt.databases": "Maʼlumotlar bazalarim va ularning tarmoqlarini sanab ber.",
  "marketplace.plugin.planetscale.prompt.slowQueries": "Bu hafta main tarmogʻida qaysi soʻrovlar eng sekin boʻldi?",
  "marketplace.plugin.planetscale.prompt.schema": "main tarmogʻidagi users jadvalining sxemasini koʻrsat.",
  "marketplace.plugin.planningcenter.tagline": "Cherkov aʼzolari, xizmatlar va guruhlar",
  "marketplace.plugin.planningcenter.description":
    "Planning Center agentlarga foydalanuvchi tashkilotidagi odamlar, xizmat rejalari, guruhlar, roʻyxatga olishlar, qatnashishlar, taqvim va xayriya maʼlumotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Planning Center hisobiga kiradi.",
  "marketplace.plugin.planningcenter.app":
    "Brauzer orqali kiriladigan Planning Center MCP serveri orqali odamlar, xizmatlar, guruhlar va xayriya maʼlumotlari.",
  "marketplace.plugin.planningcenter.prompt.sunday":
    "Bu yakshanba kimlar xizmat qilishga belgilangan va kimlar hali tasdiqlamagan?",
  "marketplace.plugin.planningcenter.prompt.checkins": "Oxirgi ikki oyda qatnashish koʻrsatkichi qanday oʻzgardi?",
  "marketplace.plugin.planningcenter.prompt.groups": "Ish kunlari kechqurun uchrashadigan guruhlarni sanab ber.",
  "marketplace.plugin.plaud.tagline": "Yozuvlar, transkriptlar va qisqacha mazmunlar",
  "marketplace.plugin.plaud.description":
    "Plaud agentlarga foydalanuvchining Plaud hisobidan yozuvlarni qidirish hamda transkriptlar va AI qisqacha mazmunlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Plaud hisobiga kiradi.",
  "marketplace.plugin.plaud.app":
    "Brauzer orqali kiriladigan Plaud MCP serveri orqali yozuv qidiruvi, transkriptlar va qisqacha mazmunlar.",
  "marketplace.plugin.plaud.prompt.latest": "Eng oxirgi yozuvimni umumlashtir.",
  "marketplace.plugin.plaud.prompt.search": "Bu haftadagi budjet tilga olingan yozuvlarni top.",
  "marketplace.plugin.plaud.prompt.notes":
    "Kechagi yozuvdan qarorlar va harakat bandlari bilan uchrashuv qaydlari qoralamasini yoz.",
  "marketplace.plugin.postman.tagline": "API kolleksiyalari va ish maydonlari",
  "marketplace.plugin.postman.description":
    "Postman agentlarga foydalanuvchining Postman hisobida ish maydonlari, kolleksiyalar, muhitlar va API spetsifikatsiyalarini oʻqish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Postman hisobiga kiradi.",
  "marketplace.plugin.postman.app":
    "Brauzer orqali kiriladigan Postman MCP serveri orqali ish maydoni, kolleksiya, muhit va spetsifikatsiyalarga kirish.",
  "marketplace.plugin.postman.prompt.collections": "Jamoa ish maydonimdagi kolleksiyalarni sanab ber.",
  "marketplace.plugin.postman.prompt.document": "Payments API kolleksiyamdagi soʻrovlar uchun hujjat yoz.",
  "marketplace.plugin.profound.tagline": "AI qidiruv koʻrinuvchanligi tahlili",
  "marketplace.plugin.profound.description":
    "Profound agentlarga brendning AI javob tizimlarida qanday koʻrinishini, jumladan koʻrinuvchanlik, iqtiboslar va soʻrov maʼlumotlarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Profound hisobiga kiradi.",
  "marketplace.plugin.profound.app":
    "Brauzer orqali kiriladigan Profound MCP serveri orqali koʻrinuvchanlik, iqtibos va soʻrov hisoboti.",
  "marketplace.plugin.profound.prompt.visibility": "Bu oy AI javoblarida brendimiz koʻrinuvchanligi qanday oʻzgardi?",
  "marketplace.plugin.profound.prompt.citations":
    "Bizning toifamiz haqidagi javoblarda qaysi domenlardan eng koʻp iqtibos keltiriladi?",
  "marketplace.plugin.profound.prompt.competitors":
    "Koʻrinuvchanligimizni eng yirik uchta raqobatchimiz bilan taqqosla.",
  "marketplace.plugin.public.tagline": "Brokerlik hisoblari va savdo",
  "marketplace.plugin.public.description":
    "Public agentlarga Public mijozining hisoblari, portfeli, buyurtma tarixi va bozor kotirovkalarini oʻqish hamda buyurtmalarni oldindan koʻrish va joylashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Public hisobiga kiradi va u orqali joylashtirilgan buyurtma haqiqiy pul bilan amalga oshiriladigan haqiqiy buyurtmadir.",
  "marketplace.plugin.public.app":
    "Brauzer orqali kiriladigan Public MCP serveri orqali hisoblar, portfel, bozor maʼlumotlari va buyurtmalar.",
  "marketplace.plugin.public.prompt.portfolio": "Public portfelimni va bugun qanday oʻzgarganini umumlashtir.",
  "marketplace.plugin.public.prompt.quotes": "AAPL va MSFT uchun eng oxirgi kotirovkalar qancha?",
  "marketplace.plugin.public.prompt.orders": "Bu hafta qaysi buyurtmalarim bajarildi?",
  "marketplace.plugin.pylon.tagline": "Mijozlarni qoʻllab-quvvatlash masalalari",
  "marketplace.plugin.pylon.description":
    "Pylon agentlarga kirilgan foydalanuvchining Pylon ish maydonida qoʻllab-quvvatlash masalalari, hisoblar va kontaktlarni tekshirish va yangilash imkonini beradi. Pylon administratori avval ish maydoni uchun MCP kirishini yoqishi kerak.",
  "marketplace.plugin.pylon.app":
    "Brauzer orqali kiriladigan Pylon MCP serveri orqali qoʻllab-quvvatlash masalalari, hisoblar va kontaktlar.",
  "marketplace.plugin.pylon.prompt.waiting": "Qaysi yuqori ustuvorlikdagi masalalar hali javobimizni kutmoqda?",
  "marketplace.plugin.pylon.prompt.accountIssues": "Acme hisobi boʻyicha ochiq masalalarni umumlashtir.",
  "marketplace.plugin.pylon.prompt.draftReply": "Kirish xatolari haqidagi eng yangi masalaga javob qoralamasini yoz.",
  "marketplace.plugin.qonto.tagline": "Biznes banking va kartalar",
  "marketplace.plugin.qonto.description":
    "Qonto agentlarga kirilgan foydalanuvchi ruxsatlari doirasida biznes hisoblari, balanslar, kartalar va tranzaksiyalarni oʻqish hamda Qonto maʼlumotlari bilan ishlash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Qonto hisobiga kiradi.",
  "marketplace.plugin.qonto.app":
    "Brauzer orqali kiriladigan Qonto MCP serveri orqali hisoblar, kartalar va tranzaksiyalar.",
  "marketplace.plugin.qonto.prompt.balances": "Har bir Qonto hisobimning balansi qancha?",
  "marketplace.plugin.qonto.prompt.missingReceipts": "Oʻtgan oydagi cheki yoʻq karta tranzaksiyalarini sanab ber.",
  "marketplace.plugin.qonto.prompt.spendCategories": "Bu chorakdagi xarajatlarimizni turkumlar boʻyicha umumlashtir.",
  "marketplace.plugin.quo.tagline": "Biznes telefon qoʻngʻiroqlari va SMS",
  "marketplace.plugin.quo.description":
    "Quo (avvalgi OpenPhone) agentlarga kirilgan foydalanuvchining Quo ish maydonida qoʻngʻiroqlar, matnli xabarlar, qoʻngʻiroq transkriptlari va kontaktlarni oʻqish hamda xabarlar yuborish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Quo hisobiga kiradi.",
  "marketplace.plugin.quo.app":
    "Brauzer orqali kiriladigan Quo MCP serveri orqali qoʻngʻiroqlar, xabarlar, transkriptlar va kontaktlar.",
  "marketplace.plugin.quo.prompt.missedCalls": "Kecha oʻtkazib yuborgan qoʻngʻiroqlarimni umumlashtir.",
  "marketplace.plugin.quo.prompt.lastCall": "Jordan bilan oxirgi qoʻngʻirogʻimda mijoz nima dedi?",
  "marketplace.plugin.quo.prompt.draftText": "Eng yangi oʻqilmagan xabarga matnli javob qoralamasini yoz.",
  "marketplace.plugin.raindrop.tagline": "Xatchoʻplar va ajratmalar",
  "marketplace.plugin.raindrop.description":
    "Raindrop.io agentlarga kirilgan foydalanuvchining xatchoʻplari, kolleksiyalari, teglari va ajratmalarini qidirish, saqlash va tartiblash imkonini beradi. MCP serveri beta bosqichida va unga Raindrop.io Pro tarifi kerak.",
  "marketplace.plugin.raindrop.app":
    "Brauzer orqali kiriladigan Raindrop.io MCP serveri orqali xatchoʻplar, kolleksiyalar, teglar va ajratmalar.",
  "marketplace.plugin.raindrop.prompt.findSaved": "TypeScript unumdorligi haqida saqlangan maqolalarimni top.",
  "marketplace.plugin.raindrop.prompt.untagged": "Unsorted kolleksiyamdagi qaysi xatchoʻplarda teg yoʻq?",
  "marketplace.plugin.raindrop.prompt.highlights": "Bu oy saqlagan ajratmalarimni umumlashtir.",
  "marketplace.plugin.ramp.tagline": "Xarajatlar, kartalar va hisoblar",
  "marketplace.plugin.ramp.description":
    "Ramp agentlarga kirilgan foydalanuvchi ruxsatlari doirasida tranzaksiyalar, kartalar va hisoblar kabi xarajat maʼlumotlari bilan ishlash imkonini beradi. Kirish vaqtida foydalanuvchi toʻliq yoki faqat oʻqish ruxsatini tanlaydi.",
  "marketplace.plugin.ramp.app":
    "Brauzer orqali kiriladigan Ramp MCP serveri orqali tranzaksiyalar, kartalar va hisoblar.",
  "marketplace.plugin.ramp.prompt.missingReceipts": "Bu oydagi qaysi karta tranzaksiyalarimda chek yetishmayapti?",
  "marketplace.plugin.ramp.prompt.departmentSpend":
    "Oʻtgan chorakdagi kompaniya kartasi xarajatlarini boʻlimlar boʻyicha umumlashtir.",
  "marketplace.plugin.ramp.prompt.bills": "Keyingi ikki hafta ichida qaysi hisoblarni toʻlash kerak?",
  "marketplace.plugin.readai.tagline": "Uchrashuv hisobotlari va transkriptlar",
  "marketplace.plugin.readai.description":
    "Read AI agentlarga kirilgan foydalanuvchining uchrashuv hisobotlari, qisqacha mazmunlari, transkriptlari va harakat bandlarini qidirish va oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Read AI hisobiga kiradi.",
  "marketplace.plugin.readai.app":
    "Brauzer orqali kiriladigan Read AI MCP serveri orqali uchrashuv hisobotlari, transkriptlar va harakat bandlari.",
  "marketplace.plugin.readai.prompt.yesterday": "Kechagi uchrashuvlarimni umumlashtir.",
  "marketplace.plugin.readai.prompt.actionItems": "Bu hafta menga qaysi harakat bandlari tayinlandi?",
  "marketplace.plugin.readai.prompt.decision":
    "Oxirgi mahsulot uchrashuvida ishga tushirish sanasi haqida nima qaror qildik?",
  "marketplace.plugin.readwise.tagline": "Ajratmalar va saqlangan mutolaalar",
  "marketplace.plugin.readwise.description":
    "Readwise agentlarga kirilgan foydalanuvchining ajratmalarini qidirish va Readwise Reader da saqlangan hujjatlarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Readwise hisobiga kiradi.",
  "marketplace.plugin.readwise.app":
    "Brauzer orqali kiriladigan Readwise MCP serveri orqali ajratmalar va Reader hujjatlari.",
  "marketplace.plugin.readwise.prompt.topicHighlights": "Odat shakllantirish haqidagi ajratmalarimni top.",
  "marketplace.plugin.readwise.prompt.unread": "Bu hafta Reader ga saqlagan va hali oʻqimagan narsalarim nimalar?",
  "marketplace.plugin.readwise.prompt.bookSummary": "Oxirgi tugatgan kitobimdagi ajratmalarni umumlashtir.",
  "marketplace.plugin.refero.tagline": "UI dizayn namunalari",
  "marketplace.plugin.refero.description":
    "Refero agentlarga dizayn namunasi uchun haqiqiy ilovalar va veb-saytlardan olingan ekranlar, oqimlar va uslublar kutubxonasini qidirish imkonini beradi. Unga Refero Pro obunasi kerak.",
  "marketplace.plugin.refero.app": "Brauzer orqali kiriladigan Refero MCP serveri orqali dizayn namunalarini qidirish.",
  "marketplace.plugin.refero.prompt.onboarding": "Fintex ilovalaridan boshlangʻich tanishuv ekranlarini top.",
  "marketplace.plugin.refero.prompt.pricing": "Oylik va yillik oʻtkazgichga ega narxlar sahifalarini koʻrsat.",
  "marketplace.plugin.refero.prompt.emptyStates": "Vazifa boshqaruvchisi uchun boʻsh holat dizaynlarini top.",
  "marketplace.plugin.restream.tagline": "Jonli efirlar va yozuvlar",
  "marketplace.plugin.restream.description":
    "Restream agentlarga kirilgan foydalanuvchi hisobida striming tadbirlari, manzillar, yozuvlar, kliplar va efir tahlillarini oʻqish va boshqarish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Restream hisobiga kiradi.",
  "marketplace.plugin.restream.app":
    "Brauzer orqali kiriladigan Restream MCP serveri orqali tadbirlar, manzillar, yozuvlar va tahlillar.",
  "marketplace.plugin.restream.prompt.upcoming": "Kelgusi rejalashtirilgan efirlarimni sanab ber.",
  "marketplace.plugin.restream.prompt.viewers": "Oxirgi efirimda qaysi platformamda eng koʻp tomoshabin boʻldi?",
  "marketplace.plugin.restream.prompt.recordings": "Oʻtgan haftadagi efirlarim yozuvlarini top.",
  "marketplace.plugin.riverside.tagline": "Yozuvlar, kliplar va transkriptlar",
  "marketplace.plugin.riverside.description":
    "Riverside agentlarga kirilgan foydalanuvchi studiyalarida yozuv transkriptlarini qidirish, kliplar tayyorlash va yozuvlarni tahrirlash imkonini beradi. Unga Riverside Grow yoki undan yuqori tarif kerak.",
  "marketplace.plugin.riverside.app":
    "Brauzer orqali kiriladigan Riverside MCP serveri orqali yozuvlar, kliplar va transkriptlar.",
  "marketplace.plugin.riverside.prompt.findTopic":
    "Oʻtgan haftadagi epizodda mehmonim narxlash haqida qayerda gapirganini top.",
  "marketplace.plugin.riverside.prompt.clipIdeas": "Eng oxirgi yozuvimdan uchta qisqa klip gʻoyasini taklif qil.",
  "marketplace.plugin.riverside.prompt.transcriptSummary": "Eng oxirgi yozuvimning transkriptini umumlashtir.",
  "marketplace.plugin.roam.tagline": "Grafik qaydlar va sahifalar",
  "marketplace.plugin.roam.description":
    "Roam Research agentlarga kirilgan foydalanuvchining Roam graflarida bloklar va sahifalarni qidirish, oʻqish va qoʻshish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Roam hisobiga kiradi.",
  "marketplace.plugin.roam.app":
    "Brauzer orqali kiriladigan Roam Research MCP serveri orqali graf qidiruvi, sahifalar va bloklar.",
  "marketplace.plugin.roam.prompt.dailyNotes": "Bu hafta kunlik qaydlarimda nimalar yozdim?",
  "marketplace.plugin.roam.prompt.backlinks": "[[Project Atlas]] ga havola qilgan barcha bloklarni top.",
  "marketplace.plugin.roam.prompt.addNotes": "Bugungi uchrashuv qaydlari bilan kunlik sahifamga blok qoʻsh.",
  "marketplace.plugin.runpod.tagline": "GPU podlar va serverless",
  "marketplace.plugin.runpod.description":
    "Runpod agentlarga kirilgan foydalanuvchi hisobida podlar, serverless yakuniy nuqtalari, shablonlar va tarmoq hajmlarini koʻrish va boshqarish imkonini beradi. Agent yaratgan podlar va yakuniy nuqtalar hisob kreditini sarflaydi.",
  "marketplace.plugin.runpod.app":
    "Brauzer orqali kiriladigan Runpod MCP serveri orqali podlar, serverless yakuniy nuqtalari, shablonlar va hajmlar.",
  "marketplace.plugin.runpod.prompt.runningPods": "Ishlayotgan podlarimni va ularning GPU turlarini sanab ber.",
  "marketplace.plugin.runpod.prompt.volumes": "Menda qaysi tarmoq hajmlari bor va ular qaysi maʼlumot markazlarida?",
  "marketplace.plugin.runpod.prompt.templates": "Men yaratgan shablonlarni koʻrsat.",
  "marketplace.plugin.runway.tagline": "AI tasvir va video yaratish",
  "marketplace.plugin.runway.description":
    "Runway agentlarga kirilgan foydalanuvchi hisobida Runway modellari bilan tasvirlar va videolar yaratish imkonini beradi. Har bir generatsiya hisob kreditlarini sarflaydi.",
  "marketplace.plugin.runway.app": "Brauzer orqali kiriladigan Runway MCP serveri orqali tasvir va video yaratish.",
  "marketplace.plugin.runway.prompt.productImage":
    "Yogʻoch stol ustidagi sopol krujkaning kvadrat mahsulot tasvirini yarat.",
  "marketplace.plugin.runway.prompt.shortVideo": "Yomgʻirdagi qogʻoz qayiqning 5 soniyalik videosini yarat.",
  "marketplace.plugin.runway.prompt.imageToVideo": "Ushbu tasvirni sekin kamera harakati bilan qisqa videoga aylantir.",
  "marketplace.plugin.ryze.tagline": "Reklama kampaniyasi tahlili",
  "marketplace.plugin.ryze.description":
    "Ryze AI agentlarga kirilgan foydalanuvchi Ryze AI ga ulagan reklama hisoblarida Google Ads va Meta Ads kampaniyalari samaradorligini oʻqish va tahlil qilish imkonini beradi.",
  "marketplace.plugin.ryze.app":
    "Brauzer orqali kiriladigan Ryze AI MCP serveri orqali Google Ads va Meta Ads tahlili.",
  "marketplace.plugin.ryze.prompt.costPerConversion":
    "Oʻtgan hafta qaysi Google Ads kampaniyalarida konversiya narxi eng yuqori boʻldi?",
  "marketplace.plugin.ryze.prompt.metaRoas": "Oxirgi 30 kun uchun Meta Ads xarajati va ROAS ni taqqosla.",
  "marketplace.plugin.ryze.prompt.lowPerformers":
    "Qaysi reklama guruhlari men koʻrib chiqishim kerak darajada past ishlamoqda?",
  "marketplace.plugin.salesloft.tagline": "Sotuv voronkasi va kadensiyalar",
  "marketplace.plugin.salesloft.description":
    "Salesloft agentlarga kirilgan foydalanuvchining Salesloft ish maydonida odamlar, hisoblar, kadensiyalar, qoʻngʻiroqlar va bitimlarni oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Salesloft hisobiga kiradi.",
  "marketplace.plugin.salesloft.app":
    "Brauzer orqali kiriladigan Salesloft MCP serveri orqali odamlar, hisoblar, kadensiyalar, qoʻngʻiroqlar va bitimlar.",
  "marketplace.plugin.salesloft.prompt.staleDeals": "Qaysi bitimlarimda ikki haftadan beri faollik yoʻq?",
  "marketplace.plugin.salesloft.prompt.callSummary": "Acme hisobi bilan oxirgi qoʻngʻirogʻimni umumlashtir.",
  "marketplace.plugin.salesloft.prompt.replies": "Kadensiyalarimdagi qaysi kishilar bu hafta javob berdi?",
  "marketplace.plugin.sanity.tagline": "Kontent soʻrovlari va hujjatlar",
  "marketplace.plugin.sanity.description":
    "Sanity agentlarga kirilgan foydalanuvchi loyihalarida GROQ soʻrovlarini bajarish, hujjatlarni oʻqish va tahrirlash hamda Sanity hujjatlarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Sanity hisobiga kiradi.",
  "marketplace.plugin.sanity.app":
    "Brauzer orqali kiriladigan Sanity MCP serveri orqali GROQ soʻrovlari, hujjatlar va hujjat qidiruvi.",
  "marketplace.plugin.sanity.prompt.recentPosts":
    "Ishlab chiqarish datasetimda bu oy nashr etilgan blog postlarini sanab ber.",
  "marketplace.plugin.sanity.prompt.groq": "Tasviri boʻlmagan barcha mahsulotlar uchun GROQ soʻrovini yoz.",
  "marketplace.plugin.sanity.prompt.draftDoc":
    "“Spring release notes” sarlavhali yangi maqola hujjati qoralamasini tuz.",
  "marketplace.plugin.scrapecreators.tagline": "Ochiq ijtimoiy tarmoq maʼlumotlari",
  "marketplace.plugin.scrapecreators.description":
    "Scrape Creators agentlarga TikTok, Instagram va YouTube kabi ijtimoiy platformalardan ochiq profillar, postlar va izohlarni oʻqish imkonini beradi. Kirish vaqtida foydalanuvchi brauzerda Scrape Creators API kalitini kiritadi va har bir soʻrov hisob kreditlarini sarflaydi.",
  "marketplace.plugin.scrapecreators.app":
    "Brauzer orqali kiriladigan Scrape Creators MCP serveri orqali ochiq ijtimoiy tarmoq profillari va postlari.",
  "marketplace.plugin.scrapecreators.prompt.latestPosts": "@nasa Instagram hisobidan eng oxirgi 10 ta postni ol.",
  "marketplace.plugin.scrapecreators.prompt.followers": "@nike va @adidas ning TikTok obunachilari sonini taqqosla.",
  "marketplace.plugin.scrapecreators.prompt.channelVideos":
    "MKBHD YouTube kanalidagi eng oxirgi videolarni umumlashtir.",
  "marketplace.plugin.searchatlas.tagline": "SEO, kontent va reklama maʼlumotlari",
  "marketplace.plugin.searchatlas.description":
    "Search Atlas agentlarga kirilgan foydalanuvchining Search Atlas hisobida SEO, sayt auditi, kontent va PPC maʼlumotlarini oʻqish imkonini beradi.",
  "marketplace.plugin.searchatlas.app":
    "Brauzer orqali kiriladigan Search Atlas MCP serveri orqali SEO, sayt auditi, kontent va PPC maʼlumotlari.",
  "marketplace.plugin.searchatlas.prompt.lostRank": "Bu hafta saytim uchun qaysi kalit soʻzlar oʻrnini yoʻqotdi?",
  "marketplace.plugin.searchatlas.prompt.audit": "Oxirgi sayt auditimdagi eng muhim muammolarni umumlashtir.",
  "marketplace.plugin.searchatlas.prompt.outline": "Mahalliy SEO haqidagi blog posti uchun reja qoralamasini tuz.",
  "marketplace.plugin.semrush.tagline": "SEO va trafik maʼlumotlari",
  "marketplace.plugin.semrush.description":
    "Semrush agentlarga kirilgan foydalanuvchining Semrush hisobi bilan kalit soʻz, domen, tashqi havola va trafik maʼlumotlarini oʻqish imkonini beradi. Soʻrovlar oʻsha hisobning API birliklarini sarflaydi.",
  "marketplace.plugin.semrush.app":
    "Brauzer orqali kiriladigan Semrush MCP serveri orqali kalit soʻz, domen, tashqi havola va trafik maʼlumotlari.",
  "marketplace.plugin.semrush.prompt.competitors": "Organik qidiruvda notion.so bilan qaysi domenlar raqobatlashadi?",
  "marketplace.plugin.semrush.prompt.longTail": "Yugurish krossovkalari haqida raqobati past uzun kalit soʻzlarni top.",
  "marketplace.plugin.semrush.prompt.backlinks": "asana.com va monday.com ning tashqi havola profillarini taqqosla.",
  "marketplace.plugin.seranking.tagline": "SEO maʼlumotlari va sayt auditlari",
  "marketplace.plugin.seranking.description":
    "SE Ranking agentlarga kirilgan foydalanuvchining SE Ranking hisobi bilan kalit soʻz, tashqi havola, raqobatchi va sayt auditi maʼlumotlarini oʻqish imkonini beradi.",
  "marketplace.plugin.seranking.app":
    "Brauzer orqali kiriladigan SE Ranking MCP serveri orqali kalit soʻz, tashqi havola, raqobatchi va audit maʼlumotlari.",
  "marketplace.plugin.seranking.prompt.rankings": "Bu hafta kuzatilayotgan kalit soʻzlarim oʻrni qanday oʻzgardi?",
  "marketplace.plugin.seranking.prompt.competitorKeywords":
    "Eng yirik raqobatchim oʻrin olgan, ammo men olmagan kalit soʻzlar qaysilar?",
  "marketplace.plugin.seranking.prompt.auditErrors": "Oxirgi sayt auditimdagi eng jiddiy xatolarni sanab ber.",
  "marketplace.plugin.servicem8.tagline": "Maydon xizmati ishlari",
  "marketplace.plugin.servicem8.description":
    "ServiceM8 agentlarga kirilgan foydalanuvchining ServiceM8 hisobida ishlar, mijozlar, takliflar va jadvallarni tekshirish va yangilash imkonini beradi.",
  "marketplace.plugin.servicem8.app":
    "Brauzer orqali kiriladigan ServiceM8 MCP serveri orqali ishlar, mijozlar, takliflar va rejalashtirish.",
  "marketplace.plugin.servicem8.prompt.tomorrow": "Ertaga qaysi ishlar rejalashtirilgan?",
  "marketplace.plugin.servicem8.prompt.openQuotes":
    "Bu oy yuborilgan va hali qabul qilinmagan narx takliflarini sanab ber.",
  "marketplace.plugin.servicem8.prompt.jobNote":
    "12 King Street manzilidagi santexnika taʼmiri uchun ish qaydi qoralamasini yoz.",
  "marketplace.plugin.smartlead.tagline": "Sovuq email kampaniyalari",
  "marketplace.plugin.smartlead.description":
    "Smartlead agentlarga kirilgan foydalanuvchining Smartlead hisobida email kampaniyalari, lidlar va yuboruvchi hisoblarni oʻqish va boshqarish hamda kampaniya statistikasi va yetkazilishini tekshirish imkonini beradi.",
  "marketplace.plugin.smartlead.app":
    "Brauzer orqali kiriladigan Smartlead MCP serveri orqali kampaniyalar, lidlar va yetkazilish.",
  "marketplace.plugin.smartlead.prompt.replyRates":
    "Oʻtgan hafta qaysi kampaniyalarda javob darajasi eng yuqori boʻldi?",
  "marketplace.plugin.smartlead.prompt.warmup": "Qaysi elektron pochta hisoblarimda qizdirish muammolari bor?",
  "marketplace.plugin.smartlead.prompt.draftSequence":
    "Yangi kampaniya uchun uch bosqichli kuzatuv ketma-ketligi qoralamasini tuz, lekin uni boshlama.",
  "marketplace.plugin.snaptrade.tagline": "Brokerlik portfeli maʼlumotlari",
  "marketplace.plugin.snaptrade.description":
    "SnapTrade agentlarga kirilgan foydalanuvchi SnapTrade ga ulagan brokerlik hisoblaridan balanslar, pozitsiyalar, buyurtmalar va hisob faolligini oʻqish imkonini beradi. Bu server faqat oʻqish uchun va savdo buyurtmalarini joylashtira olmaydi.",
  "marketplace.plugin.snaptrade.app":
    "Brauzer orqali kiriladigan SnapTrade MCP serveri orqali balanslar, pozitsiyalar, buyurtmalar va faollik.",
  "marketplace.plugin.snaptrade.prompt.positions":
    "Barcha ulangan brokerlik hisoblarimdagi pozitsiyalarimni umumlashtir.",
  "marketplace.plugin.snaptrade.prompt.balances": "Har bir brokerlik hisobimda qancha naqd pul bor?",
  "marketplace.plugin.snaptrade.prompt.activity": "Oʻtgan oy qanday dividendlar oldim?",
  "marketplace.plugin.sonarqube.tagline": "Kod sifati va xavfsizlik muammolari",
  "marketplace.plugin.sonarqube.description":
    "SonarQube Cloud agentlarga kirilgan foydalanuvchi tashkilotlaridagi loyihalar uchun muammolar, xavfsizlik nuqtalari, sifat darvozasi holati va metrikalarni oʻqish imkonini beradi. Ushbu manzil SonarQube Cloud ning EU mintaqasi uchun.",
  "marketplace.plugin.sonarqube.app":
    "Brauzer orqali kiriladigan SonarQube Cloud MCP serveri orqali muammolar, xavfsizlik nuqtalari va sifat darvozalari.",
  "marketplace.plugin.sonarqube.prompt.qualityGate":
    "Loyihamning main tarmogʻida sifat darvozasi muvaffaqiyatli oʻtdimi?",
  "marketplace.plugin.sonarqube.prompt.criticalIssues":
    "Loyihamda hali ham ochiq boʻlgan jiddiy muammolarni sanab ber.",
  "marketplace.plugin.sonarqube.prompt.hotspot":
    "Loyihamdagi eng yangi xavfsizlik nuqtasini tushuntir va tuzatish taklif qil.",
  "marketplace.plugin.spacefast.tagline": "Sahifalarni Space sifatida nashr etish",
  "marketplace.plugin.spacefast.description":
    "Spacefast agentlarga veb-saytlar, hisobotlar va boshqaruv panellarini Space sifatida nashr etish hamda kirilgan foydalanuvchining Space larini koʻrish va yangilash imkonini beradi.",
  "marketplace.plugin.spacefast.app":
    "Brauzer orqali kiriladigan Spacefast MCP serveri orqali Space nashr etish va yangilash.",
  "marketplace.plugin.spacefast.prompt.publishReport": "Ushbu hisobotni Space sifatida nashr et.",
  "marketplace.plugin.spacefast.prompt.listSpaces":
    "Space larimni va har biri oxirgi marta qachon yangilanganini sanab ber.",
  "marketplace.plugin.spacefast.prompt.bakerySite":
    "Nonvoyxonam uchun bir sahifali veb-sayt yarat va uni Space sifatida nashr et.",
  "marketplace.plugin.speko.tagline": "Ovozli AI agentlar",
  "marketplace.plugin.speko.description":
    "Speko agentlarga kirilgan foydalanuvchining Speko hisobida ovozli AI agentlarni yaratish va boshqarish hamda ularning qoʻngʻiroqlari, seanslari, bilimlar bazalari va baholashlarini oʻqish imkonini beradi.",
  "marketplace.plugin.speko.app":
    "Brauzer orqali kiriladigan Speko MCP serveri orqali ovozli agentlar, qoʻngʻiroqlar va bilimlar bazalari.",
  "marketplace.plugin.speko.prompt.listAgents": "Ovozli agentlarimni va ularning telefon raqamlarini sanab ber.",
  "marketplace.plugin.speko.prompt.todayCalls":
    "Bugun qoʻllab-quvvatlash agentim bajargan qoʻngʻiroqlarni umumlashtir.",
  "marketplace.plugin.speko.prompt.draftPrompt":
    "Stomatologiya qabuliga yozadigan ovozli agent uchun tizim koʻrsatmasi qoralamasini yoz.",
  "marketplace.plugin.square.tagline": "Toʻlovlar, buyurtmalar va katalog",
  "marketplace.plugin.square.description":
    "Square agentlarga kirilgan sotuvchining Square hisobida toʻlovlar, buyurtmalar, katalog elementlari, mijozlar va zaxiralarni oʻqish va boshqarish imkonini beradi.",
  "marketplace.plugin.square.app":
    "Brauzer orqali kiriladigan Square MCP serveri orqali toʻlovlar, buyurtmalar, katalog va mijozlar.",
  "marketplace.plugin.square.prompt.sales": "Kecha jami sotuvlarim qancha boʻldi?",
  "marketplace.plugin.square.prompt.lowStock": "Qaysi katalog mahsulotlari zaxirada kam qolgan?",
  "marketplace.plugin.square.prompt.regulars": "Bu oy qaysi mijozlar besh martadan koʻp tashrif buyurdi?",
  "marketplace.plugin.statsig.tagline": "Funksiya darvozalari va tajribalar",
  "marketplace.plugin.statsig.description":
    "Statsig agentlarga Statsig loyihasida funksiya darvozalari, dinamik konfiguratsiyalar, tajribalar va metrikalarni tekshirish hamda loyihaning koʻrib chiqish qoidalari amal qiladigan oʻzgarishlar qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Statsig hisobiga kiradi.",
  "marketplace.plugin.statsig.app":
    "Brauzer orqali kiriladigan Statsig MCP serveri orqali funksiya darvozalari, tajribalar va metrikalarni qidirish va tahrirlash.",
  "marketplace.plugin.statsig.prompt.staleGates":
    "Qaysi funksiya darvozalari bir oydan ortiq vaqtdan beri toʻliq ishga tushirilgan va tozalanishi mumkin?",
  "marketplace.plugin.statsig.prompt.experimentResults":
    "Toʻlov tajribasining hozirgacha boʻlgan natijalarini umumlashtir.",
  "marketplace.plugin.statsig.prompt.gateDraft":
    "Faqat ichki foydalanuvchilarga moʻljallangan beta qidiruv sahifasi uchun yangi funksiya darvozasi qoralamasini tuz.",
  "marketplace.plugin.sunsama.tagline": "Kunlik rejalashtirish va vazifalar",
  "marketplace.plugin.sunsama.description":
    "Sunsama agentlarga kunlik rejani oʻqish, vazifalar va quyi vazifalarni yaratish va yangilash hamda ularni kanallarga ajratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Sunsama hisobiga kiradi.",
  "marketplace.plugin.sunsama.app":
    "Brauzer orqali kiriladigan Sunsama MCP serveri orqali kunlik reja, vazifa va quyi vazifalarni boshqarish.",
  "marketplace.plugin.sunsama.prompt.today": "Bugungi rejamda nimalar bor va qancha vaqt rejalashtirilgan?",
  "marketplace.plugin.sunsama.prompt.backlog": "Beklogimdagi qaysi vazifalarda vaqt bahosi yoʻq?",
  "marketplace.plugin.sunsama.prompt.addTask":
    "Ertaga choraklik budjetni koʻrib chiqish uchun 30 daqiqalik baho bilan vazifa qoʻsh.",
  "marketplace.plugin.superhuman.tagline": "Elektron pochta va taqvim",
  "marketplace.plugin.superhuman.description":
    "Superhuman Mail agentlarga kirilgan Superhuman hisobida kiruvchi xatlarni qidirish, tarmoqlarni oʻqish, javob qoralamalarini yozish va taqvim tadbirlarini tekshirish imkonini beradi. Qoralamalar foydalanuvchi koʻrib chiqishi uchun Superhuman Mail da paydo boʻladi.",
  "marketplace.plugin.superhuman.app":
    "Brauzer orqali kiriladigan Superhuman MCP serveri orqali kiruvchi xatlarni qidirish, tarmoqlarni oʻqish, javob qoralamalari va taqvim.",
  "marketplace.plugin.superhuman.prompt.inboxSummary":
    "Bugun ertalabki javob talab qiladigan oʻqilmagan xatlarni umumlashtir.",
  "marketplace.plugin.superhuman.prompt.findThread":
    "Ishga tushirish sanasi haqida dizayn agentligi bilan oxirgi tarmoqni top.",
  "marketplace.plugin.superhuman.prompt.draftReply":
    "Annaga payshanba kuni tushdan keyin uchrashuv taklif qiluvchi javob qoralamasini yoz.",
  "marketplace.plugin.superme.tagline": "Tajribali kishilardan maslahatlar",
  "marketplace.plugin.superme.description":
    "SuperMe agentlarga mutaxassislar oʻz yozuvlari va ishlari asosida oʻqitgan AI profillariga savollar berish hamda ularning tajribasiga asoslangan javoblar olish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz SuperMe hisobiga kiradi.",
  "marketplace.plugin.superme.app":
    "Brauzer orqali kiriladigan SuperMe MCP serveri orqali ekspertlarning AI profillariga savollar.",
  "marketplace.plugin.superme.prompt.pricingAdvice":
    "B2B startaplarini boshqargan kishilardan birinchi narxlarini qanday belgilaganini soʻra.",
  "marketplace.plugin.superme.prompt.hiring":
    "Tajribali muhandislik menejerlari birinchi platforma muhandisini yollash haqida nima deyishadi?",
  "marketplace.plugin.superme.prompt.fundraise":
    "Seed raundini jalb qilgan kishilarni top va investor yangilanishlari boʻyicha maslahatlarini umumlashtir.",
  "marketplace.plugin.supermemory.tagline": "Suhbatlararo xotira",
  "marketplace.plugin.supermemory.description":
    "Supermemory agentlarga faktlar va afzalliklarni saqlash hamda keyinroq boshqa suhbatlar va vositalarda ularni eslash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Supermemory hisobiga kiradi.",
  "marketplace.plugin.supermemory.app":
    "Brauzer orqali kiriladigan Supermemory MCP serveri orqali xotirani saqlash va eslash.",
  "marketplace.plugin.supermemory.prompt.recall": "Kod tekshiruvlari boʻyicha afzalliklarim haqida nimalarni eslaysan?",
  "marketplace.plugin.supermemory.prompt.save":
    "Staging maʼlumotlar bazasi kelasi hafta yangi mintaqaga koʻchishini eslab qol.",
  "marketplace.plugin.supermemory.prompt.project": "Oʻtgan oy boshlangʻich tanishuv loyihasi haqida nima qaror qildik?",
  "marketplace.plugin.svelte.tagline": "Svelte va SvelteKit hujjatlari",
  "marketplace.plugin.svelte.description":
    "Svelte agentlarga dolzarb Svelte 5 va SvelteKit hujjatlarini beradi, Svelte komponentlarini muammolarga tekshiradi va Playground havolalarini yaratadi. Unga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.svelte.app":
    "Kirish talab qilinmaydigan Svelte MCP serveri orqali Svelte hujjatlari, komponent tekshiruvlari va Playground havolalari.",
  "marketplace.plugin.svelte.prompt.runes": "Bu komponentni store lardan rune larga qanday oʻtkazaman?",
  "marketplace.plugin.svelte.prompt.autofix":
    "Ushbu Svelte komponentini muammolarga tekshir va tuzatishlar taklif qil.",
  "marketplace.plugin.svelte.prompt.load": "SvelteKit sahifasida maʼlumotlarni serverda qanday yuklayman?",
  "marketplace.plugin.syncro.tagline": "MSP tiketlari va aktivlar",
  "marketplace.plugin.syncro.description":
    "Syncro agentlarga Syncro PSA va RMM hisobida tiketlar, mijozlar, aktivlar va hisob-fakturalarni oʻqish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Syncro hisobiga kiradi.",
  "marketplace.plugin.syncro.app":
    "Brauzer orqali kiriladigan Syncro MCP serveri orqali tiket, mijoz, aktiv va hisob-fakturalarga kirish.",
  "marketplace.plugin.syncro.prompt.openTickets": "Qaysi ochiq tiketlarda uch kundan beri yangilanish boʻlmagan?",
  "marketplace.plugin.syncro.prompt.customerAssets":
    "Acme Dental mijozining aktivlarini va ularning oxirgi tekshiruvini sanab ber.",
  "marketplace.plugin.syncro.prompt.ticketNote":
    "Printer tiketiga hozirgacha bajarilgan qadamlarni umumlashtiruvchi qayd qoralamasini yoz.",
  "marketplace.plugin.tableau.tagline": "Tableau Cloud tahlili",
  "marketplace.plugin.tableau.description":
    "Tableau agentlarga kirilgan foydalanuvchi ruxsatlari bilan Tableau Cloud da nashr etilgan maʼlumot manbalarini topish, ularni soʻrash hamda ish kitoblari, koʻrinishlar va Pulse metrikalarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Tableau Cloud saytiga kiradi.",
  "marketplace.plugin.tableau.app":
    "Brauzer orqali kiriladigan Tableau MCP serveri orqali maʼlumot manbalari soʻrovlari, ish kitobi va koʻrinish qidiruvi hamda Pulse metrikalari.",
  "marketplace.plugin.tableau.prompt.salesRegion":
    "Superstore maʼlumot manbasida oʻtgan chorakda qaysi mintaqa eng yuqori sotuvga ega boʻldi?",
  "marketplace.plugin.tableau.prompt.findDashboard":
    "Mijozlar ketishi haqidagi boshqaruv panellarini top va ularning egasi kimligini ayt.",
  "marketplace.plugin.tableau.prompt.metricTrend":
    "Oxirgi oyda haftalik faol foydalanuvchilar metrikasi qanday oʻzgardi?",
  "marketplace.plugin.tavily.tagline": "Agentlar uchun veb-qidiruv",
  "marketplace.plugin.tavily.description":
    "Tavily agentlarga internetda qidirish, sahifalar mazmunini ajratib olish va saytni skanerlash yoki xaritalash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Tavily hisobiga kiradi va qidiruvlar oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.tavily.app":
    "Brauzer orqali kiriladigan Tavily MCP serveri orqali veb-qidiruv, sahifadan maʼlumot olish va saytni skanerlash.",
  "marketplace.plugin.tavily.prompt.news":
    "Yevropa Ittifoqida AI tartibga solinishi haqidagi bu haftadagi yangiliklarni qidir va manbalar bilan umumlashtir.",
  "marketplace.plugin.tavily.prompt.extract": "Yetkazib beruvchining narxlar sahifasidan narxlar jadvalini ajratib ol.",
  "marketplace.plugin.tavily.prompt.siteMap":
    "Hujjatlar saytini xaritaga tushir va autentifikatsiya haqidagi sahifalarni sanab ber.",
  "marketplace.plugin.tessie.tagline": "Tesla avtomobili maʼlumotlari",
  "marketplace.plugin.tessie.description":
    "Tessie agentlarga foydalanuvchining Tesla avtomobillari holatini, masalan batareya, quvvatlash, joylashuv va safar tarixini oʻqish hamda hisob ruxsat bergan avtomobil buyruqlarini yuborish imkonini beradi. Har bir foydalanuvchi oʻz Tessie hisobidan olingan kirish tokeni bilan ulanadi. Token avtomobillarni boshqara oladi, shuning uchun uni faqat oʻzingiz ishongan agentlarga bering.",
  "marketplace.plugin.tessie.app":
    "Kirish tokenli Tessie MCP serveri orqali avtomobil holati, safar tarixi va avtomobil buyruqlari.",
  "marketplace.plugin.tessie.prompt.battery": "Hozir avtomobilimning batareya darajasi va yurish masofasi qancha?",
  "marketplace.plugin.tessie.prompt.drives":
    "Oʻtgan haftadagi safarlarimni masofa va sarflangan energiya bilan umumlashtir.",
  "marketplace.plugin.tessie.prompt.charging": "Bu oy uyda qancha quvvatladim?",
  "marketplace.plugin.tinyfish.tagline": "Veb-qidiruv va koʻrish",
  "marketplace.plugin.tinyfish.description":
    "TinyFish agentlarga internetda qidirish, sahifalarni yuklash hamda saytlarda harakatlanib maʼlumot ajratib oluvchi brauzer agentlarini ishga tushirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz TinyFish hisobiga kiradi va brauzer hamda agent ishga tushirishlari oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.tinyfish.app":
    "Brauzer orqali kiriladigan TinyFish MCP serveri orqali veb-qidiruv, sahifa yuklash va brauzer agentlari.",
  "marketplace.plugin.tinyfish.prompt.comparePrices":
    "Ushbu noutbuk modelining uchta chakana saytdagi koʻrsatilgan narxlarini taqqosla.",
  "marketplace.plugin.tinyfish.prompt.extractList":
    "Ushbu konferensiya saytidan kelgusi tadbirlarning nomlari va sanalarini yigʻib ol.",
  "marketplace.plugin.tinyfish.prompt.search":
    "Tik turib ishlash stollari haqidagi yaqindagi sharhlarni qidir va umumlashtir.",
  "marketplace.plugin.tradingview.tagline": "Bozor maʼlumotlari va tahlil",
  "marketplace.plugin.tradingview.description":
    "TradingView agentlarga kirilgan TradingView hisobi bilan belgilar boʻyicha narxlar va texnik indikatorlar kabi bozor maʼlumotlari va tahlillarini oʻqish imkonini beradi. U savdo buyurtmalarini joylashtirmaydi.",
  "marketplace.plugin.tradingview.app":
    "Brauzer orqali kiriladigan TradingView MCP serveri orqali bozor maʼlumotlari va texnik tahlil.",
  "marketplace.plugin.tradingview.prompt.symbolOverview": "Oxirgi oydagi AAPL narx harakati haqida umumiy sharh ber.",
  "marketplace.plugin.tradingview.prompt.indicators":
    "Kunlik grafikda BTCUSD uchun RSI va harakatlanuvchi oʻrtachalar nimani koʻrsatmoqda?",
  "marketplace.plugin.tradingview.prompt.compare":
    "S&P 500 va Nasdaq 100 ning yil boshidan beri natijalarini taqqosla.",
  "marketplace.plugin.transcriptapi.tagline": "YouTube transkriptlari",
  "marketplace.plugin.transcriptapi.description":
    "TranscriptAPI agentlarga YouTube videolari transkriptlarini olish hamda YouTube videolari va kanallarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz TranscriptAPI hisobiga kiradi va soʻrovlar oʻsha hisob kreditlarini sarflaydi.",
  "marketplace.plugin.transcriptapi.app":
    "Brauzer orqali kiriladigan TranscriptAPI MCP serveri orqali YouTube transkriptlari va video qidiruvi.",
  "marketplace.plugin.transcriptapi.prompt.summarizeVideo":
    "Ushbu YouTube videosining transkriptini ol va asosiy fikrlarni umumlashtir.",
  "marketplace.plugin.transcriptapi.prompt.quotes":
    "Ushbu nutqda maʼruzachi narxlash haqida nima deganini vaqt belgilari bilan top.",
  "marketplace.plugin.transcriptapi.prompt.channelVideos":
    "Ushbu kanaldagi eng oxirgi videolar va ularning mavzularini sanab ber.",
  "marketplace.plugin.truthifi.tagline": "Investitsiya hisobi tahlillari",
  "marketplace.plugin.truthifi.description":
    "Truthifi agentlarga foydalanuvchining ulangan investitsiya hisoblari, aktivlari, komissiyalari va samaradorligini oʻqish imkonini beradi. Kirish faqat oʻqish uchun va har bir foydalanuvchi brauzer orqali oʻz Truthifi hisobiga kiradi.",
  "marketplace.plugin.truthifi.app":
    "Brauzer orqali kiriladigan Truthifi MCP serveri orqali faqat oʻqish uchun investitsiya hisobi maʼlumotlari.",
  "marketplace.plugin.truthifi.prompt.allocation": "Barcha hisoblarim boʻyicha joriy aktivlar taqsimotim qanday?",
  "marketplace.plugin.truthifi.prompt.fees": "Qaysi fondlarimda komissiyalar eng yuqori?",
  "marketplace.plugin.truthifi.prompt.performance": "Bu yil portfelim oʻtgan yilga nisbatan qanday natija koʻrsatdi?",
  "marketplace.plugin.turso.tagline": "Turso Cloud maʼlumotlar bazalari",
  "marketplace.plugin.turso.description":
    "Turso agentlarga Turso Cloud hisobida maʼlumotlar bazalarini koʻrish va boshqarish hamda ularda SQL ishga tushirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Turso hisobiga kiradi.",
  "marketplace.plugin.turso.app":
    "Brauzer orqali kiriladigan Turso MCP serveri orqali maʼlumotlar bazasini boshqarish va SQL soʻrovlari.",
  "marketplace.plugin.turso.prompt.listDbs":
    "Turso maʼlumotlar bazalarimni va ular ishlayotgan mintaqalarni sanab ber.",
  "marketplace.plugin.turso.prompt.schema": "app maʼlumotlar bazasidagi jadvallar sxemasini koʻrsat.",
  "marketplace.plugin.turso.prompt.query":
    "users jadvalidan oxirgi yetti kunda nechta foydalanuvchi roʻyxatdan oʻtganini aniqlab ber.",
  "marketplace.plugin.twilioDocs.tagline": "Twilio API hujjatlari",
  "marketplace.plugin.twilioDocs.description":
    "Twilio Docs agentlarga Twilio hujjatlarini qidirish hamda Messaging, Voice va Verify kabi Twilio API amallari uchun toʻliq parametr sxemalarini oʻqish imkonini beradi. Unga hisob ham, kalit ham kerak emas.",
  "marketplace.plugin.twilioDocs.app":
    "Kirish talab qilinmaydigan Twilio MCP serveri orqali Twilio hujjatlari va API sxemasini qidirish.",
  "marketplace.plugin.twilioDocs.prompt.sendSms":
    "Holat qayta chaqiruvi bilan SMS yuborish uchun Twilio API ga qaysi parametrlar kerak?",
  "marketplace.plugin.twilioDocs.prompt.verify":
    "Twilio Verify bilan telefon tasdiqlashini qanday boshlayman va tekshiraman?",
  "marketplace.plugin.twilioDocs.prompt.a2p": "AQSH da A2P 10DLC xabarlari uchun roʻyxatdan oʻtishga nimalar kerak?",
  "marketplace.plugin.typeform.tagline": "Formalar va javoblar",
  "marketplace.plugin.typeform.description":
    "Typeform agentlarga kirilgan hisobda formalar yaratish va tahrirlash hamda forma javoblarini oʻqish va tahlil qilish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Typeform hisobiga kiradi.",
  "marketplace.plugin.typeform.app":
    "Brauzer orqali kiriladigan Typeform MCP serveri orqali forma yaratish va javoblarni tahlil qilish.",
  "marketplace.plugin.typeform.prompt.summarizeResponses":
    "Bu oydagi mijozlar fikr-mulohazasi formasiga kelgan javoblarni umumlashtir.",
  "marketplace.plugin.typeform.prompt.draftForm":
    "Besh savoldan iborat tadbirga roʻyxatdan oʻtish formasi qoralamasini tuz.",
  "marketplace.plugin.typeform.prompt.lowScores": "Qaysi respondentlar 6 dan past ball berdi va ular nima deyishdi?",
  "marketplace.plugin.typefully.tagline": "Ijtimoiy post qoralamalari",
  "marketplace.plugin.typefully.description":
    "Typefully agentlarga kirilgan foydalanuvchining ijtimoiy tarmoq hisoblari uchun qoralamalar yozish va tahrirlash, joylash navbatini boshqarish hamda postlarni rejalashtirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Typefully hisobiga kiradi.",
  "marketplace.plugin.typefully.app":
    "Brauzer orqali kiriladigan Typefully MCP serveri orqali qoralama yozish, navbatni boshqarish va rejalashtirish.",
  "marketplace.plugin.typefully.prompt.threadDraft":
    "Ushbu reliz qaydlaridan bu hafta nimalarni chiqarganimiz haqida tarmoq qoralamasini yoz.",
  "marketplace.plugin.typefully.prompt.queue": "Keyingi yetti kun uchun navbatimda qaysi postlar bor?",
  "marketplace.plugin.typefully.prompt.rewrite": "Eng oxirgi qoralamamni qisqaroq va tushunarliroq qilib qayta yoz.",
  "marketplace.plugin.ubersuggest.tagline": "SEO kalit soʻz tadqiqoti",
  "marketplace.plugin.ubersuggest.description":
    "Ubersuggest agentlarga kalit soʻz gʻoyalari, qidiruv hajmi, domen trafigi, tashqi havolalar va sayt auditi maʼlumotlarini oʻqish imkonini beradi. Kirish faqat oʻqish uchun va har bir foydalanuvchi brauzer orqali oʻz Ubersuggest hisobiga kiradi.",
  "marketplace.plugin.ubersuggest.app":
    "Brauzer orqali kiriladigan NP Digital MCP serveri orqali kalit soʻz, trafik, tashqi havola va sayt auditi maʼlumotlari.",
  "marketplace.plugin.ubersuggest.prompt.keywords":
    "Loyihalarni boshqarish dasturi uchun qidiruv hajmi bilan kalit soʻz gʻoyalarini top.",
  "marketplace.plugin.ubersuggest.prompt.competitor":
    "Taxminiy trafik boʻyicha raqobatchi domenining eng mashhur sahifalari qaysilar?",
  "marketplace.plugin.ubersuggest.prompt.backlinks":
    "Saytimning tashqi havolalarini va eng kuchli yoʻnaltiruvchi domenlarni umumlashtir.",
  "marketplace.plugin.upwork.tagline": "Frilans ishlari va mutaxassislar",
  "marketplace.plugin.upwork.description":
    "Upwork agentlarga kirilgan Upwork hisobida ishlar va frilanserlarni qidirish, ish eʼlonlari qoralamasini tuzish hamda takliflar va shartnomalarni koʻrib chiqish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Upwork hisobiga kiradi.",
  "marketplace.plugin.upwork.app":
    "Brauzer orqali kiriladigan Upwork MCP serveri orqali ish va mutaxassis qidiruvi, ish eʼlonlari qoralamasi va takliflarni koʻrib chiqish.",
  "marketplace.plugin.upwork.prompt.findTalent":
    "Yaxshi sharhlarga ega va soatlik stavkasi $80 dan past boʻlgan frilanser React dasturchilarini top.",
  "marketplace.plugin.upwork.prompt.draftJob":
    "Ikki haftalik logotip dizayni loyihasi uchun ish eʼloni qoralamasini yoz.",
  "marketplace.plugin.upwork.prompt.proposals": "Maʼlumot kiritish ishim boʻyicha takliflarni umumlashtir va tartibla.",
  "marketplace.plugin.videogen.tagline": "AI video yaratish",
  "marketplace.plugin.videogen.description":
    "VideoGen agentlarga kirilgan VideoGen hisobida ssenariy yoki soʻrov asosida videolar, tasvirlar, ovozli sharhlar va musiqa yaratish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz VideoGen hisobiga kiradi.",
  "marketplace.plugin.videogen.app":
    "Brauzer orqali kiriladigan VideoGen MCP serveri orqali video, tasvir va ovozli sharh yaratish.",
  "marketplace.plugin.videogen.prompt.explainer": "Ushbu mahsulot tavsifidan 60 soniyalik tushuntiruvchi video yarat.",
  "marketplace.plugin.videogen.prompt.voiceover": "Ushbu ssenariy uchun sokin, tiniq ovozda ovozli sharh yarat.",
  "marketplace.plugin.videogen.prompt.socialClip":
    "Ushbu blog postini ijtimoiy tarmoqlar uchun qisqa vertikal videoga aylantir.",
  "marketplace.plugin.vidiq.tagline": "YouTube tadqiqoti va tahlili",
  "marketplace.plugin.vidiq.description":
    "vidIQ agentlarga YouTube kanali va video statistikasi, kalit soʻz maʼlumotlari va trendlarni oʻqish imkonini beradi. Kirish faqat oʻqish uchun va har bir foydalanuvchi brauzer orqali oʻz vidIQ hisobiga kiradi.",
  "marketplace.plugin.vidiq.app":
    "Brauzer orqali kiriladigan vidIQ MCP serveri orqali YouTube kanal tahlili va kalit soʻz tadqiqoti.",
  "marketplace.plugin.vidiq.prompt.topVideos": "Oxirgi 90 kunda qaysi videolarim eng koʻp koʻrildi?",
  "marketplace.plugin.vidiq.prompt.keywords":
    "Uy espressosi haqidagi video uchun raqobat darajasi bilan kalit soʻz gʻoyalarini top.",
  "marketplace.plugin.vidiq.prompt.competitors": "Kanalim oʻsishini ikkita oʻxshash kanal bilan taqqosla.",
  "marketplace.plugin.webflow.tagline": "Saytlar va CMS kontenti",
  "marketplace.plugin.webflow.description":
    "Webflow agentlarga kirilgan foydalanuvchi ruxsat bergan Webflow ish maydonlarida saytlar, sahifalar va CMS kolleksiyalarini oʻqish va yangilash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Webflow hisobiga kiradi.",
  "marketplace.plugin.webflow.app":
    "Brauzer orqali kiriladigan Webflow MCP serveri orqali sayt, sahifa va CMS boshqaruvi.",
  "marketplace.plugin.webflow.prompt.cmsItems":
    "blog kolleksiyasidagi qoralama elementlarni va ular oxirgi marta qachon tahrirlanganini sanab ber.",
  "marketplace.plugin.webflow.prompt.seoCheck": "Saytimdagi qaysi sahifalarda meta tavsif yoʻq?",
  "marketplace.plugin.webflow.prompt.draftPost": "Ushbu qaydlardan CMS da qoralama blog posti yarat.",
  "marketplace.plugin.wellnessproject.tagline": "Fitnes va salomatlik maʼlumotlari",
  "marketplace.plugin.wellnessproject.description":
    "Wellness Project agentlarga kirilgan hisobda mashgʻulotlar, ovqatlanish, uyqu, tana metrikalari va taqiladigan qurilma maʼlumotlarini oʻqish va kiritish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Wellness Project hisobiga kiradi.",
  "marketplace.plugin.wellnessproject.app":
    "Brauzer orqali kiriladigan Wellness Project MCP serveri orqali mashgʻulot, ovqatlanish, uyqu va qurilma maʼlumotlari.",
  "marketplace.plugin.wellnessproject.prompt.trainingWeek":
    "Bu haftadagi mashgʻulot hajmimni oʻtgan hafta bilan taqqoslab umumlashtir.",
  "marketplace.plugin.wellnessproject.prompt.sleepTrend": "Oxirgi oyda uyqum qanday oʻzgardi?",
  "marketplace.plugin.wellnessproject.prompt.logWorkout":
    "Bugungi mashgʻulotni kirit: 100 kg bilan 5 martadan 5 yondashuv oʻtirib-turish.",
  "marketplace.plugin.whop.tagline": "Raqamli mahsulotlar va aʼzoliklar",
  "marketplace.plugin.whop.description":
    "Whop agentlarga kirilgan Whop hisobidagi mahsulotlar, aʼzoliklar va toʻlovlar kabi jonli maʼlumotlarni oʻqish va oʻzgartirish hamda Whop ishlab chiquvchi hujjatlarini qidirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Whop hisobiga kiradi.",
  "marketplace.plugin.whop.app":
    "Brauzer orqali kiriladigan Whop MCP serveri orqali jonli Whop maʼlumotlari va hujjat qidiruvi.",
  "marketplace.plugin.whop.prompt.members": "Har bir mahsulotimda nechta faol aʼzolik bor?",
  "marketplace.plugin.whop.prompt.revenue": "Oxirgi 30 kundagi toʻlovlarni mahsulotlar boʻyicha umumlashtir.",
  "marketplace.plugin.whop.prompt.apiDocs": "Ilovamda Whop vebxukini qanday tekshiraman? Hujjatlarni koʻr.",
  "marketplace.plugin.windsor.tagline": "Koʻplab manbalardan marketing maʼlumotlari",
  "marketplace.plugin.windsor.description":
    "Windsor.ai agentlarga foydalanuvchining Windsor.ai hisobiga ulangan Google Ads, Meta Ads, GA4 va HubSpot kabi manbalardan marketing va tahlil maʼlumotlarini soʻrash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Windsor.ai hisobiga kiradi.",
  "marketplace.plugin.windsor.app":
    "Brauzer orqali kiriladigan Windsor.ai MCP serveri orqali marketing va tahlil maʼlumotlari soʻrovlari.",
  "marketplace.plugin.windsor.prompt.adSpend":
    "Oʻtgan oy Google Ads va Meta Ads boʻyicha reklama xarajati va konversiyalarni taqqosla.",
  "marketplace.plugin.windsor.prompt.campaigns":
    "Bu chorakda qaysi kampaniyalarda mijoz jalb qilish narxi eng yuqori boʻldi?",
  "marketplace.plugin.windsor.prompt.traffic": "Oxirgi 30 kun uchun GA4 seanslarini kanallar boʻyicha umumlashtir.",
  "marketplace.plugin.withings.tagline": "Salomatlik oʻlchovlari",
  "marketplace.plugin.withings.description":
    "Withings agentlarga foydalanuvchining vazni, tana tarkibi, qon bosimi, uyqusi va faolligi maʼlumotlarini oʻqish hamda foydalanuvchi tasdiqlaganidan keyin oʻlchovlarni kiritish imkonini beradi. Unga faol Withings+ aʼzoligi kerak va har bir foydalanuvchi brauzer orqali oʻz Withings hisobiga kiradi.",
  "marketplace.plugin.withings.app":
    "Brauzer orqali kiriladigan Withings MCP serveri orqali vazn, qon bosimi, uyqu va faollik maʼlumotlari.",
  "marketplace.plugin.withings.prompt.weightTrend": "Oxirgi uch oy davomida vaznim qanday oʻzgardi?",
  "marketplace.plugin.withings.prompt.bloodPressure":
    "Shifokorim uchun oxirgi oydagi qon bosimi koʻrsatkichlarimni umumlashtir.",
  "marketplace.plugin.withings.prompt.sleepSteps": "8 000 qadamdan koʻp yurgan kunlarimda yaxshiroq uxladimmi?",
  "marketplace.plugin.wix.tagline": "Wix saytlari va ishlab chiquvchi hujjatlari",
  "marketplace.plugin.wix.description":
    "Wix agentlarga Wix ishlab chiquvchi hujjatlarini qidirish, kirilgan hisobdagi saytlar roʻyxatini koʻrish va tanlangan saytda Wix API larini chaqirish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Wix hisobiga kiradi.",
  "marketplace.plugin.wix.app":
    "Brauzer orqali kiriladigan Wix MCP serveri orqali Wix hujjatlarini qidirish, sayt qidiruvi va sayt API chaqiruvlari.",
  "marketplace.plugin.wix.prompt.listSites":
    "Wix hisobimdagi saytlarni va har biri oxirgi marta qachon nashr etilganini sanab ber.",
  "marketplace.plugin.wix.prompt.apiDocs":
    "Wix REST API bilan doʻkon mahsulotlarini qanday soʻrayman? Soʻrov misolini koʻrsat.",
  "marketplace.plugin.wix.prompt.bookings":
    "Saytim qaysi Bookings xizmatlarini taklif qiladi va har biri qancha turadi?",
  "marketplace.plugin.wordpress.tagline": "WordPress.com saytlari va postlari",
  "marketplace.plugin.wordpress.description":
    "WordPress.com agentlarga kirilgan hisob saytlarida postlar, sahifalar, izohlar va sayt sozlamalarini oʻqish hamda kontent qoralamasini tuzish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz WordPress.com hisobiga kiradi va toʻliq yoki faqat oʻqish ruxsatini tanlaydi.",
  "marketplace.plugin.wordpress.app":
    "Brauzer orqali kiriladigan WordPress.com MCP serveri orqali sayt, post va izohlarga kirish.",
  "marketplace.plugin.wordpress.prompt.recentPosts": "Eng oxirgi oʻnta postimni va ularning nashr holatini sanab ber.",
  "marketplace.plugin.wordpress.prompt.comments": "Saytimdagi qaysi izohlar moderatsiyani kutmoqda?",
  "marketplace.plugin.wordpress.prompt.draftPost":
    "Bahorgi ish vaqtlarimiz haqida post qoralamasini yoz, lekin uni nashr etma.",
  "marketplace.plugin.workable.tagline": "Ishga qabul qilish voronkasi va HR",
  "marketplace.plugin.workable.description":
    "Workable agentlarga kirilgan hisobda vakansiyalar, nomzodlar va voronka bosqichlarini tekshirish hamda xodimlar va taʼtil yozuvlarini oʻqish imkonini beradi. Kirilgan foydalanuvchining Workable ruxsatlari agent nimani koʻrishi va qila olishini cheklaydi.",
  "marketplace.plugin.workable.app":
    "Brauzer orqali kiriladigan Workable MCP serveri orqali vakansiya, nomzod va HR yozuvlariga kirish.",
  "marketplace.plugin.workable.prompt.openJobs":
    "Ochiq vakansiyalarimizni va har bir bosqichda nechta nomzod borligini sanab ber.",
  "marketplace.plugin.workable.prompt.candidateSummary":
    "Backend muhandisi vakansiyasi uchun suhbat bosqichidagi nomzodlarni umumlashtir.",
  "marketplace.plugin.workable.prompt.timeOff": "Kelasi hafta jamoadan kimlar taʼtilda?",
  "marketplace.plugin.workos.tagline": "Autentifikatsiya va SSO boshqaruvi",
  "marketplace.plugin.workos.description":
    "WorkOS agentlarga kirilgan WorkOS ish maydonida tashkilotlar, foydalanuvchilar, SSO ulanishlari va kataloglarni boshqarish hamda yaqindagi kirish faolligini koʻrib chiqish imkonini beradi. Agent foydalanuvchining oʻz boshqaruv paneli roli bilan ishlaydi va standart holatda sandbox muhitidan foydalanadi.",
  "marketplace.plugin.workos.app":
    "Brauzer orqali kiriladigan WorkOS MCP serveri orqali tashkilot, foydalanuvchi, SSO va katalog boshqaruvi.",
  "marketplace.plugin.workos.prompt.draftSso": "Qaysi SSO ulanishlari hali qoralamada va qaysi tashkilotlar uchun?",
  "marketplace.plugin.workos.prompt.directorySync": "Qaysi kataloglar oxirgi haftada sinxronlanmadi?",
  "marketplace.plugin.workos.prompt.signInActivity": "Oxirgi 24 soatdagi shubhali kirish urinishlarini koʻrsat.",
  "marketplace.plugin.wpvibe.tagline": "Oʻz serveridagi WordPress boshqaruvi",
  "marketplace.plugin.wpvibe.description":
    "WPVibe agentlarga WPVibe plagini oʻrnatilgan oʻz serveridagi WordPress saytida postlar, media, SEO maydonlari, WooCommerce maʼlumotlari va mavzu fayllarini oʻqish va tahrirlash imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz WPVibe hisobiga kiradi va saytini tasdiqlaydi.",
  "marketplace.plugin.wpvibe.app":
    "Brauzer orqali kiriladigan WPVibe MCP serveri orqali WordPress kontenti, media va doʻkonga kirish.",
  "marketplace.plugin.wpvibe.prompt.seoAudit": "Qaysi nashr etilgan postlarda meta tavsif yoʻq?",
  "marketplace.plugin.wpvibe.prompt.draftPage":
    "Ushbu qaydlardan Biz haqimizda sahifasi qoralamasini tuz va qoralama sifatida saqla.",
  "marketplace.plugin.wpvibe.prompt.lowStock": "Zaxirada besh donadan kam qolgan WooCommerce mahsulotlarini sanab ber.",
  "marketplace.plugin.ynab.tagline": "Budjet va xarajatlarni koʻrib chiqish",
  "marketplace.plugin.ynab.description":
    "YNAB agentlarga kirilgan hisobning budjetlari, toifalari, hisoblari va tranzaksiyalarini oʻqish imkonini beradi, shunda ular xarajatlar va rejalar haqidagi savollarga javob bera oladi. Har bir foydalanuvchi brauzer orqali oʻz YNAB hisobiga kiradi.",
  "marketplace.plugin.ynab.app":
    "Brauzer orqali kiriladigan YNAB MCP serveri orqali budjet, toifa va tranzaksiyalarni qidirish.",
  "marketplace.plugin.ynab.prompt.overspent": "Bu oy qaysi toifalarda ortiqcha xarajat boʻldi?",
  "marketplace.plugin.ynab.prompt.dining": "Oxirgi uch oyning har birida tashqarida ovqatlanishga qancha sarfladim?",
  "marketplace.plugin.ynab.prompt.uncategorized": "Oxirgi ikki haftadagi toifasiz tranzaksiyalarni sanab ber.",
  "marketplace.plugin.you.tagline": "Veb-qidiruv va tadqiqot",
  "marketplace.plugin.you.description":
    "You.com agentlarga internetda qidirish, sahifa mazmunini oʻqish va manbalar keltirilgan koʻp bosqichli tadqiqot oʻtkazish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz You.com hisobiga kiradi.",
  "marketplace.plugin.you.app":
    "Brauzer orqali kiriladigan You.com MCP serveri orqali veb-qidiruv, sahifa mazmuni va tadqiqot.",
  "marketplace.plugin.you.prompt.news":
    "Bu oy Yevropa Ittifoqida AI tartibga solinishida nimalar oʻzgardi? Manbalarni keltir.",
  "marketplace.plugin.you.prompt.compare":
    "Uchta eng yirik boshqariladigan Postgres provayderlarining joriy narxlarini taqqosla.",
  "marketplace.plugin.you.prompt.readPage": "Ushbu maqolani oʻqi va uning asosiy daʼvolarini umumlashtir.",
  "marketplace.plugin.zapier.tagline": "Ulangan ilovalar boʻylab amallar",
  "marketplace.plugin.zapier.description":
    "Zapier agentlarga kirilgan foydalanuvchi Zapier da ulagan ilovalarda amallarni bajarish, masalan jadval satrini topish yoki xat qoralamasini yozish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz Zapier hisobiga kiradi va agent foydalana oladigan amallarni tanlaydi.",
  "marketplace.plugin.zapier.app": "Brauzer orqali kiriladigan Zapier MCP serveri orqali ulangan ilovalardagi amallar.",
  "marketplace.plugin.zapier.prompt.listActions": "Hozir men uchun qaysi Zapier amallaridan foydalana olasan?",
  "marketplace.plugin.zapier.prompt.findRow": "Buyurtmalar jadvalimdan 1042-buyurtma satrini top.",
  "marketplace.plugin.zapier.prompt.draftEmail":
    "Dizayn jamoasidan kelgan eng oxirgi xabarga Gmail javob qoralamasini yoz, lekin uni yuborma.",
  "marketplace.plugin.zoominfo.tagline": "B2B kompaniya va kontakt maʼlumotlari",
  "marketplace.plugin.zoominfo.description":
    "ZoomInfo agentlarga ZoomInfo maʼlumotlarida kompaniyalar va kontaktlarni qidirish, hisob yozuvlarini boyitish va xarid signallarini topish imkonini beradi. Har bir foydalanuvchi brauzer orqali oʻz ZoomInfo hisobiga kiradi va hisobning tarifi hamda huquqlari maʼlumotlarni cheklaydi.",
  "marketplace.plugin.zoominfo.app":
    "Brauzer orqali kiriladigan ZoomInfo MCP serveri orqali kompaniya va kontakt qidiruvi hamda boyitish.",
  "marketplace.plugin.zoominfo.prompt.companyProfile":
    "Acme Robotics profilini ber: hajmi, sohasi va yaqindagi moliyalashtirish.",
  "marketplace.plugin.zoominfo.prompt.findContacts":
    "Polshadagi 500 dan ortiq xodimi bor logistika kompaniyalarining IT rahbarlarini top.",
  "marketplace.plugin.zoominfo.prompt.intent":
    "Roʻyxatimdagi qaysi hisoblar maʼlumotlar ombori vositalariga qiziqish bildirmoqda?",
  "marketplace.plugin.figma.auth.desktopApp": "Figma ish stoli ilovasi",
  "marketplace.plugin.openpanel.hint.mcpToken":
    "OpenPanel Settings → API Clients: oʻqish yoki root mijozini yarating va uning MCP tokenini nusxalang.",
  "marketplace.plugin.coinmarketcap.hint.apiKey":
    "CoinMarketCap da API > Dashboard > API Keys boʻlimini oching va kalitingizni nusxalang.",
  "marketplace.plugin.hevy.hint.apiKey":
    "hevy.com saytida Settings > Developer boʻlimini oching va API kaliti yarating. Buning uchun Hevy Pro kerak.",
  "marketplace.plugin.highlevel.hint.token":
    "HighLevel quyi hisobingizda Settings > Private Integrations boʻlimini oching va token yarating.",
  "marketplace.plugin.highlevel.hint.locationId":
    "HighLevel quyi hisobingizda Settings > Business Profile boʻlimini oching va Location ID ni nusxalang.",
  "marketplace.plugin.hubspot.hint.serviceKey":
    "HubSpot da Development > Keys > Service keys boʻlimini oching, kerakli CRM ruxsat doiralari bilan kalit yarating va uni nusxalang. Shaxsiy ilova kirish tokeni ham ishlaydi.",
  "marketplace.plugin.tessie.hint.accessToken":
    "Tessie da Settings > Developer boʻlimini oching va kirish tokeni yarating.",
  "marketplace.plugin.outer.tagline": "Maʼlumotlar bazasi, kirish va pochtaga ega xostlangan ilovalar",
  "marketplace.plugin.outer.description":
    "Outer agentingiz yaratgan ilovalarni maʼlumotlar bazasi, kirish va elektron pochta bilan birga siz ulasha oladigan havolada xostlaydi. Agent ilovani yaratadi, uning kodini yozadi va joylashtiradi, jurnallar va xatolarni tekshiradi hamda notoʻgʻri oʻzgarishni ortga qaytaradi. Har bir foydalanuvchi oʻz Outer hisobiga kiradi va agent faqat oʻsha hisobning ilovalarida ishlaydi. Oʻsha ilovalarda agentlar foydalanuvchi hisobi bilan bir xil huquqlarni oladi. Ular shuningdek ilovalarni oʻchirishi, maʼlumotlar bazasini zaxiradan tiklashi, ilova maxfiy qiymatlari va maxsus domenlarni oʻrnatishi hamda elektron pochta orqali hamkorlar qoʻshishi mumkin.",
  "marketplace.plugin.outer.app":
    "Brauzer orqali kiriladigan Outer MCP serveri orqali ilova yaratish, kod oʻzgarishlari, joylashtirishlar, jurnallar, maʼlumotlar va ortga qaytarishlar.",
  "marketplace.plugin.outer.prompt.rsvpApp":
    "Outer da tugʻilgan kun kechki ovqatim uchun RSVP sahifasi yarat va havolasini yubor.",
  "marketplace.plugin.outer.prompt.appErrors":
    "Outer ilovalarimda oxirgi bir kundagi xatolarni tekshir va topganlaringni tuzat.",
  "marketplace.plugin.outer.prompt.addSignIn":
    "Boshqaruv panelini faqat jamoam koʻra olishi uchun Outer ilovamga kirish qoʻsh.",
  "marketplace.plugin.plugent.tagline": "Tahlil, reklama, doʻkonlar va Polsha elektron hisob-fakturalari",
  "marketplace.plugin.plugent.description":
    "Plugent agentlaringizni bitta MCP server orqali Google Analytics, Search Console, Google Ads, WooCommerce, Allegro, Shopify, BaseLinker, KSeF va boshqa biznes ilovalariga ulaydi. Plugent hisobingiz bilan kiring va har bir ilovani oʻsha yerda ulang. Maʼlumotlarni oʻzgartiruvchi vositalar siz ularni Plugent da yoqmaguningizcha oʻchiq qoladi. Plugent siz ulagan ilovalarning kirish kalitlarini saqlaydi va agentlaringiz soʻragan maʼlumotlar uning serverlari orqali oʻtadi.",
  "marketplace.plugin.plugent.app": "Plugent hisobingizda ulagan biznes ilovalaringiz.",
  "marketplace.plugin.plugent.prompt.traffic":
    "Bu hafta va oʻtgan hafta uchun veb-saytimiz trafigini kanallar boʻyicha taqqosla.",
  "marketplace.plugin.plugent.prompt.orders": "Toʻlangan, lekin hali joʻnatilmagan doʻkon buyurtmalarini sanab ber.",
  "marketplace.plugin.plugent.prompt.invoices":
    "Oʻtgan oydagi KSeF xarid hisob-fakturalarini sotuvchilar boʻyicha umumlashtir.",
  "marketplace.plugin.customerioEu.tagline": "Mijozlarga xabar yuborish maʼlumotlari",
  "marketplace.plugin.customerioEu.description":
    "Customer.io EU agentlarga foydalanuvchi tanlagan ish maydonlarida odamlar, segmentlar, kampaniyalar, tarqatmalar va xabar metrikalarini oʻqish imkonini beradi. Har bir foydalanuvchi brauzer orqali EU mintaqasidagi oʻz Customer.io hisobiga kiradi va administrator avval hisob uchun MCP ni yoqishi kerak. AQSH mintaqasidagi hisob uchun Customer.io ilovasidan foydalaning.",
  "marketplace.plugin.customerioEu.app":
    "Brauzer orqali kiriladigan Customer.io EU MCP serveri orqali odamlar, segmentlar, kampaniyalar va xabar metrikalari.",
  "marketplace.plugin.customerioEu.prompt.campaigns": "Oʻtgan oy faol Customer.io kampaniyalarim qanday natija berdi?",
  "marketplace.plugin.customerioEu.prompt.segment": "Sinov foydalanuvchilari segmentida nechta kishi bor?",
  "marketplace.plugin.customerioEu.prompt.person": "Ushbu mijozning profili va oxirgi xabarlarini koʻrsat.",
  "marketplace.plugin.monid.tagline": "Pullik veb, ijtimoiy va kompaniya maʼlumot vositalari",
  "marketplace.plugin.monid.description":
    "Monid agentlaringizga veb-qidiruv, ijtimoiy tarmoq postlari va kompaniya maʼlumotlari kabi koʻplab provayderlarning maʼlumot vositalarini topish va ishga tushirish uchun bitta joy beradi. Monid hisobingiz bilan kiring. Qidiruv va narx tekshiruvlari bepul. Agent ishga tushiradigan har bir pullik vosita Monid balansingizdan foydalanadi, shuning uchun avval agentdan narxini soʻrang. Soʻrovlaringiz Monid orqali vosita provayderiga boradi.",
  "marketplace.plugin.monid.app":
    "Brauzer orqali kiriladigan Monid MCP serveri orqali maʼlumot vositalarini qidirish, narx tekshirish va pullik ishga tushirish.",
  "marketplace.plugin.monid.prompt.price":
    "X postlarini oʻqiydigan vositani topish uchun Monid dan foydalan va narxini ayt. Uni ishga tushirma.",
  "marketplace.plugin.monid.prompt.posts":
    "Monid yordamida AI agentlari haqidagi oxirgi X postlarini top va umumlashtir. Avval narxini ayt.",
  "marketplace.plugin.monid.prompt.tools":
    "Monid da qaysi kompaniya maʼlumot vositalari bor va har biri qancha turadi?",
  "marketplace.auth.apiKey": "API kaliti",
  "marketplace.auth.personalApiKey": "Shaxsiy API kaliti",
  "marketplace.auth.createKey": "Kalit yaratish",
  "marketplace.auth.mcpToken": "MCP tokeni",
  "marketplace.auth.getToken": "Token olish",
  "marketplace.auth.privateIntegrationToken": "Private Integration tokeni",
  "marketplace.auth.createToken": "Token yaratish",
  "marketplace.auth.locationId": "Location ID",
  "marketplace.auth.serviceKey": "Xizmat kaliti",
  "marketplace.auth.accessToken": "Kirish tokeni",

  "marketplace.skill.doc": "SKILL.md",
  "marketplace.try.in": "{name} da sinab koʻrish",

  "marketplace.skills.yours": "Koʻnikmalaringiz",
  "marketplace.skills.seeAll": "Barchasini koʻrish",
  "marketplace.skills.seeAllName": "Barchasini koʻrish: {name}",
  "marketplace.skills.none": "Hali hech bir agentda koʻnikma yoʻq.",
  "marketplace.skills.noneHint":
    "Koʻnikma agentga bitta vazifani oʻrgatadi. Quyidan birini qoʻshing yoki oʻzingiznikini yarating.",
  "marketplace.skills.sourceLabel": "Manba",
  "marketplace.skills.source.all": "Barchasi",
  "marketplace.skills.source.verified": "Tasdiqlangan",
  "marketplace.skills.source.public": "Ommaviy",
  "marketplace.skills.source.verifiedLong": "OpenBot tomonidan tasdiqlangan",
  "marketplace.skills.source.publicLong": "OpenBot tomonidan tekshirilgan",
  "marketplace.skills.sortLabel": "Saralash",
  "marketplace.skills.sortName": "Saralash: {name}",
  "marketplace.skills.sort.installs": "Eng koʻp foydalanilgan",
  "marketplace.skills.sort.updated": "Yaqinda yangilangan",
  "marketplace.skills.sort.name": "Nom",
  "marketplace.skills.featured": "Tanlangan",
  "marketplace.skills.all": "Barcha koʻnikmalar",
  "marketplace.skills.count": { one: "{count} ta koʻnikma", other: "{count} ta koʻnikma" },
  "marketplace.skills.searchIn": "{name} ichidan qidirish",
  "marketplace.skills.missing": "Bu koʻnikma Marketplace da mavjud emas.",
  "marketplace.skills.state.off": "Oʻchiq",
  "marketplace.skills.state.repair": "Tiklash kerak",
  "marketplace.skills.state.update": "Yangilanish mavjud",
  "marketplace.skills.state.modified": "Siz oʻzgartirgansiz",
  "marketplace.skills.stateOn": "{agents}: {state}",
  "marketplace.skills.version": "Versiya {version}",
  "marketplace.skills.origin.local": "Ushbu kompyuterda yaratilgan",
  "marketplace.skills.origin.workspace": "Ushbu agent jildida",
  "marketplace.skills.origin.marketplace": "Marketplace dan · versiya {version}",
  "marketplace.skills.origin.github": "GitHub dan · {repository}",
  "marketplace.skills.github.search": "Qidiring yoki GitHub havolasini joylashtiring",
  "marketplace.skills.github.reading": "Repozitoriydan koʻnikmalar qidirilmoqda",
  "marketplace.skills.github.trust":
    "OpenBot GitHub dan olingan koʻnikmalarni tekshirmagan. Qoʻshishdan oldin koʻnikmani oʻqib chiqing.",
  "marketplace.skills.github.source": "GitHub · {repository}, kommit {commit}",
  "marketplace.skills.github.open": "GitHub",
  "marketplace.skills.github.openName": "{repository} ni GitHub da ochish",
  "marketplace.skills.status.notAdded": "Qoʻshilmagan",
  "marketplace.skills.status.on": "Yoqilgan: {agents}",
  "marketplace.skills.status.newAgents": "Yangi agentlarda",
  "marketplace.skills.agentCount": { one: "{count} ta agent", other: "{count} ta agent" },
  "marketplace.skills.allAgents": "barcha agentlar",
  "marketplace.skills.agentsTitle": "Agentlar · {total}",
  "marketplace.skills.agents.search": "Agentlarni qidirish",
  "marketplace.skills.agents.searchName": "{name} ga ega agentlarni qidirish",
  "marketplace.skills.agents.noMatch": "“{query}” soʻroviga mos agent topilmadi.",
  "marketplace.skills.agents.removeAll": "Barchasini oʻchirish",
  "marketplace.skills.agents.removeAllName": {
    one: "{name} ni {count} ta agentdan oʻchirish",
    other: "{name} ni barcha {count} ta agentdan oʻchirish",
  },
  "marketplace.skills.agent.toggle": "{agent} uchun {name}",
  "marketplace.skills.agent.remove": "Oʻchirish",
  "marketplace.skills.agent.removeName": "{name} ni {agent} dan oʻchirish",
  "marketplace.skills.add": "Qoʻshish",
  "marketplace.skills.addName": "{name} ni agentlarga qoʻshish",
  "marketplace.skills.addToAgents": "Agentlarga qoʻshish",
  "marketplace.skills.onOf": "{total} tadan {have} tasida",
  "marketplace.skills.chooseAgents": "{name} — {agents}. Agentlarni tanlang",
  "marketplace.skills.newAgents.choice": "Yangi agentlarga ham qoʻshish",
  "marketplace.skills.newAgents.title": "Yangi agentlar",
  "marketplace.skills.newAgents.description": "Keyinroq yaratilgan agentlar bu koʻnikmani oladi",
  "marketplace.skills.newAgents.inline": "yangi agentlar",
  "marketplace.skills.newAgents.removeName": "{name} ni yangi agentlardan oʻchirish",
  "marketplace.skills.dialog.list": "{name} ga ega agentlar",
  "marketplace.skills.dialog.search": {
    one: "{count} ta agent ichidan qidirish",
    other: "{count} ta agent ichidan qidirish",
  },
  "marketplace.skills.dialog.all": { one: "Barcha {count} ta agent", other: "Barcha {count} ta agent" },
  "marketplace.skills.dialog.allMatches": { one: "Barcha {count} ta moslik", other: "Barcha {count} ta moslik" },
  "marketplace.skills.dialog.checked": "{total} tadan {checked} tasi",
  "marketplace.skills.dialog.save": "Saqlash",
  "marketplace.skills.dialog.saveBoth": "Saqlash: {added} ta qoʻshish, {removed} ta oʻchirish",
  "marketplace.skills.dialog.addTo": "Qoʻshish: {agents}",
  "marketplace.skills.dialog.removeFrom": "Oʻchirish: {agents}",
  "marketplace.skills.dialog.full": "Koʻnikmalar limitiga yetildi",
  "marketplace.skills.dialog.unread": "Koʻnikmalar oʻqilmadi",
  "marketplace.skills.local.gone": "Hozir hech bir agentda bu koʻnikma yoʻq.",
  "marketplace.skills.library.deleteTitle": "Kutubxonadan oʻchirish",
  "marketplace.skills.library.deleteDescription":
    "Bu koʻnikmani koʻnikmalar kutubxonasidan oʻchiradi. Unga ega agentlar ham uni yoʻqotadi.",
  "marketplace.skills.library.confirmTitle": "“{name}” oʻchirilsinmi?",
  "marketplace.skills.library.confirmDescription":
    "Bu koʻnikmani koʻnikmalar kutubxonasidan oʻchiradi. Agar ish jarayoni chatida u boʻlsa, u ham yoʻqotadi. Buni bekor qilib boʻlmaydi.",
  "marketplace.skills.library.confirm": "Koʻnikmani oʻchirish",
  "marketplace.skills.library.removedFrom": {
    one: "{count} ta agentdan oʻchirildi",
    other: "{count} ta agentdan oʻchirildi",
  },
  "marketplace.skills.library.unused": "Hech bir agentda emas",
  "marketplace.skills.library.selectAll": "Barchasini tanlash",
  "marketplace.skills.library.deleteCount": { one: "{count} tasini oʻchirish", other: "{count} tasini oʻchirish" },
  "marketplace.skills.library.select": "{name} ni tanlash",
  "marketplace.skills.library.toDelete": "Oʻchiriladigan koʻnikmalar",
  "marketplace.skills.library.confirmManyTitle": {
    one: "{count} ta koʻnikma oʻchirilsinmi?",
    other: "{count} ta koʻnikma oʻchirilsinmi?",
  },
  "marketplace.skills.library.confirmManyDescription":
    "Bu ushbu koʻnikmalarni koʻnikmalar kutubxonasidan oʻchiradi. Agar ish jarayoni chatida ulardan biri boʻlsa, u ham yoʻqotadi. Buni bekor qilib boʻlmaydi.",
  "marketplace.skills.library.confirmMany": {
    one: "{count} ta koʻnikmani oʻchirish",
    other: "{count} ta koʻnikmani oʻchirish",
  },

  "marketplace.notice.agentAdded": "{name} qoʻshildi.",
  "marketplace.notice.agentUpdated": "{name} yangilandi.",
  "marketplace.notice.appConnected": "{name} ulandi.",
  "marketplace.notice.appDisconnected": "{name} uzildi.",
  "marketplace.notice.serverRemoved": "{name} oʻchirildi.",
  "marketplace.notice.skillInstalled": {
    one: "{name} {count} ta agentga oʻrnatildi.",
    other: "{name} {count} ta agentga oʻrnatildi.",
  },
  "marketplace.notice.skillRemoved": {
    one: "{name} {count} ta agentdan oʻchirildi.",
    other: "{name} {count} ta agentdan oʻchirildi.",
  },
  "marketplace.notice.newAgentsOn": "{name} har bir yangi agentga qoʻshiladi.",
  "marketplace.notice.newAgentsOff": "{name} endi yangi agentlarga qoʻshilmaydi.",
  "marketplace.error.skillPartial": "{name} quyidagi agentlarda oʻzgarmadi: {agents}. {reason}",

  "marketplace.error.openLink": "Havolani ochib boʻlmadi.",
  "marketplace.error.copyLink": "Havolani nusxalab boʻlmadi.",
  "marketplace.error.connectNoServer": "Bu ilovani ulash uchun mahalliy serverni tanlang.",
  "marketplace.error.installNoServer": "Plaginni oʻrnatish uchun mahalliy serverni tanlang.",
  "marketplace.error.installNoAgent": "Ushbu plagin koʻnikmalarini oʻrnatish uchun agentni tanlang.",
  "marketplace.error.installLocalOnHost":
    "{name} ni ushbu agentlar ishlayotgan kompyuterga oʻrnating: uning ilovasi oʻz serverini oʻsha kompyuterda ishga tushiradi.",
  "marketplace.error.installOnHost":
    "{name} ni ushbu agentlar ishlayotgan kompyuterga oʻrnating: uning ilovasi brauzer orqali kirishni talab qiladi.",
  "marketplace.error.appInvalid": "{name} qoʻshib boʻlmadi: {reason}",
  "marketplace.error.appNotConnected": "{name} ulab boʻlmadi: {reason}",
  "marketplace.error.uninstallNoServer": "Plaginni oʻchirish uchun mahalliy serverni tanlang.",
  "marketplace.error.uninstallPartial": "{name} ning bir qismini oʻchirib boʻlmadi. {failures}",
  "marketplace.error.actionFailed": "Marketplace amalini bajarib boʻlmadi. Qayta urinib koʻring.",
  "marketplace.thisAgent": "bu agent",
  "marketplace.plugin.outlookMail.tagline": "Xatlarni qidirish, qoralamalar va jildlar",
  "marketplace.plugin.outlookMail.description":
    "Outlook Mail agentlarga elektron pochta xabarlari va suhbatlarini qidirish va oʻqish, qoralamalar yozish va tahrirlash, jildlarni tartiblash hamda xabarlarni oʻqilgan yoki bayroqlangan deb belgilash imkonini beradi. Agent xatni faqat tasdiq bilan yuboradi: u qoralama yozadi, OpenBot qabul qiluvchilar, mavzu va matnni koʻrsatadi va xat faqat server egasi yoki administrator Yuborish tugmasini bosganda ketadi. Agentlar oddiy xatlarni butunlay oʻchira olmaydi. Ushbu serverdan toʻgʻridan-toʻgʻri Microsoft Graph orqali shaxsiy Outlook.com hisoblari hamda ish yoki oʻqish Microsoft 365 hisoblari bilan ishlaydi. Boshqa shaxsdan kelgan xatda agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ishonchsiz xatni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.outlookMail.app":
    "Shaxsiy Outlook.com va Microsoft 365 hisoblari uchun xatlarni qidirish, oʻqish, qoralamalar va jildlarni tartiblash.",
  "marketplace.plugin.outlookMail.prompt.unread": "Bugungi oʻqilmagan Outlook xatlarimni umumlashtir.",
  "marketplace.plugin.outlookMail.prompt.search":
    "Choraklik sharh haqidagi eng oxirgi xatlarni top va ochiq harakat bandlarini sanab ber.",
  "marketplace.plugin.outlookMail.prompt.draft": "Rahbarimdan kelgan eng oxirgi xatga javob qoralamasini yoz.",
  "marketplace.plugin.outlookCalendar.tagline": "Jadval, tadbirlar va takliflar",
  "marketplace.plugin.outlookCalendar.description":
    "Outlook Calendar agentlarga taqvimlar roʻyxatini koʻrish, yaqinlashib kelayotgan tadbirlarni oʻqish, jadvallarni tekshirish, tadbirlarni yaratish va yangilash, tadbirlarni bekor qilish hamda takliflarni qabul qilish yoki rad etish imkonini beradi. Ushbu serverdan toʻgʻridan-toʻgʻri Microsoft Graph orqali shaxsiy Outlook.com hisoblari hamda ish yoki oʻqish Microsoft 365 hisoblari bilan ishlaydi. Boshqa kishilardan kelgan tadbir takliflarida agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun umumiy tadbirlarga kiritilgan oʻzgarishlarni tekshiring.",
  "marketplace.plugin.outlookCalendar.app":
    "Shaxsiy Outlook.com va Microsoft 365 hisoblari uchun taqvim tadbirlari, rejalashtirish va takliflarga javoblar.",
  "marketplace.plugin.outlookCalendar.prompt.today": "Bugun va ertaga Outlook taqvimimda nimalar bor?",
  "marketplace.plugin.outlookCalendar.prompt.schedule":
    "Ertaga tushdan keyin Outlook taqvimimga 30 daqiqalik loyiha uchrashuvini rejalashtir.",
  "marketplace.plugin.outlookCalendar.prompt.invites": "Men hali javob bermagan taqvim takliflarini koʻrsat.",
  "marketplace.plugin.googleSearchConsole.tagline": "Qidiruv natijalari va sahifalar indeksi",
  "marketplace.plugin.googleSearchConsole.description":
    "Google Search Console agentlarga saytlaringiz Google Qidiruvda qanday ishlayotganini oʻqish imkonini beradi. Agentlar hisobingizdagi saytlar roʻyxatini koʻrishi, bosishlar, koʻrsatishlar, bosish ulushi va oʻrtacha oʻrinni qidiruv, sahifa, mamlakat, qurilma yoki sana boʻyicha oʻqishi hamda Google sahifani indekslaganini tekshirishi mumkin. Agentlar faqat oʻqiy oladi: ular sozlamani oʻzgartira olmaydi, sayt xaritasini yubora olmaydi va Google dan sahifani indekslashni soʻray olmaydi. Har bir foydalanuvchi brauzer orqali oʻz Google hisobiga kiradi va Google rozilik sahifasida kirishni tasdiqlaydi. OpenBot ning oʻz Google kirish ilovasi bor, shuning uchun foydalanuvchi Google Cloud sozlamaydi. Bu hisobotlardagi qidiruvlarni boshqa odamlar yozadi va ularda agent uchun koʻrsatmalar boʻlishi mumkin, shuning uchun ularni oʻqigandan keyin agent nima qilishini tekshiring.",
  "marketplace.plugin.googleSearchConsole.app":
    "Saytlaringizning qidiruv natijalari va sahifalar indeksi holati, faqat oʻqish uchun, brauzer orqali kirish bilan.",
  "marketplace.plugin.googleSearchConsole.prompt.searches":
    "Oxirgi 28 kunda qaysi qidiruvlar saytimga eng koʻp tashrif buyuruvchi olib keldi?",
  "marketplace.plugin.googleSearchConsole.prompt.pages":
    "Saytimning qaysi sahifalari oʻtgan oyga nisbatan Google dan eng koʻp bosish yoʻqotdi?",
  "marketplace.plugin.googleSearchConsole.prompt.index":
    "Google narxlar sahifamni indekslaganini tekshir va muammo boʻlsa, tushuntir.",
  "marketplace.notion.sectionTitle": "Notion da OpenBot dan foydalaning",
  "marketplace.notion.sectionDescription":
    "OpenBot agentlaringizga toʻgʻridan-toʻgʻri Notion AI, sahifa izohlari va vazifa maʼlumotlar bazalaridan murojaat qiling.",
  "marketplace.notion.ai.title": "Notion AI va Custom Agents",
  "marketplace.notion.ai.description":
    "Notion AI da suhbatlashing, izohlarda @mention qiling va Notion Custom Agent orqali vazifalar tayinlang.",
  "marketplace.notion.ai.connectedSummary": {
    one: "{name} · {count} ta agent",
    other: "{name} · {count} ta agent",
  },
  "marketplace.notion.ai.connect": "Ulash",
  "marketplace.notion.ai.creating": "Yaratilmoqda…",
  "marketplace.notion.ai.stepsLabel": "Notion AI sozlash bosqichlari",
  "marketplace.notion.ai.stepAgents": "Agentlarni tanlash",
  "marketplace.notion.ai.stepAdd": "Notion da qoʻshish",
  "marketplace.notion.ai.chooseTitle": "Notion uchun agentlarni tanlang",
  "marketplace.notion.ai.chooseDescription":
    "Notion qaysi agentlarga ulana olishini tanlang. OpenBot ularning ulangan ilovalari yoqilgan bulutli MCP ulanishini yaratadi.",
  "marketplace.notion.ai.agentsLabel": "Notion ulana oladigan agentlar",
  "marketplace.notion.ai.permissionsNote":
    "Vazifa javoblari, nomlangan agent vositalari va har bir agentning ulangan ilovalarini yoqadi. Kompyuter boshqaruvi va hamkor havolalari oʻchiq qoladi.",
  "marketplace.notion.ai.publishTitle": "Avval ushbu serverni nashr eting",
  "marketplace.notion.ai.publishDescription":
    "Notion bulutda ishlaydi. Notion agentlaringizga ulana olishi uchun Server sozlamalari › Aʼzolar boʻlimida “Bu serverni nashr qilish” ni yoqing.",
  "marketplace.notion.ai.pickAgent": "Kamida bitta agentni tanlang.",
  "marketplace.notion.ai.createFailed": "Notion ulanishini yaratib boʻlmadi.",
  "marketplace.notion.ai.addTitle": "OpenBot ni Notion da qoʻshing",
  "marketplace.notion.ai.addDescription":
    "Suhbatlashish, @mention qilish va vazifalar tayinlash uchun Server URL va API kalitini Notion Custom Agent ga joylashtiring.",
  "marketplace.notion.ai.serverUrl": "Server URL",
  "marketplace.notion.ai.copyUrl": "URL ni nusxalash",
  "marketplace.notion.ai.apiKey": "API kaliti",
  "marketplace.notion.ai.copyKey": "Kalitni nusxalash",
  "marketplace.notion.ai.apiKeyNote": "Hozir nusxalang. Notion da undan Bearer tokeni sifatida foydalaning.",
  "marketplace.notion.ai.step1": "Notion da Agents › New Agent ni oching (yoki mavjud Custom Agent ni oching).",
  "marketplace.notion.ai.step2":
    "Tools & Access › Add Custom MCP server ni oching, Server URL ni joylashtiring va API kalitini Bearer tokeni sifatida qoʻshing.",
  "marketplace.notion.ai.step3":
    "Notion AI da agent bilan suhbatlashing, sahifa izohlarida uni @mention qiling yoki unga vazifalar tayinlang.",
  "marketplace.notion.ai.openNotion": "Notion ni ochish",
  "marketplace.notion.ai.disconnectTitle": "Notion AI uzilsinmi?",
  "marketplace.notion.ai.disconnectDescription":
    "Ushbu MCP kalitini darhol bekor qiladi. Undan foydalanayotgan Notion Custom Agents endi OpenBot ga ulana olmaydi.",
  "marketplace.notion.ai.disconnectFailed": "Notion AI ni uzib boʻlmadi.",
  "marketplace.notion.webhook.title": "Izohlar va vazifalar (Vebxuklar)",
  "marketplace.notion.webhook.description":
    "Istalgan Notion tarifida, Notion Custom Agents ishlatmasdan, izohlarga va tayinlangan vazifalarga javob bering.",
  "marketplace.notion.webhook.connectedSummary": "{agent} · {routine}",
  "marketplace.notion.webhook.setup": "Sozlash",
  "marketplace.notion.webhook.verifyAgain": "Qayta tasdiqlash",
  "marketplace.notion.webhook.stepsLabel": "Notion vebxukini sozlash bosqichlari",
  "marketplace.notion.webhook.stepEvents": "Agent va hodisalar",
  "marketplace.notion.webhook.stepVerify": "Notion da tasdiqlash",
  "marketplace.notion.webhook.chooseTitle": "Notion vebxuklarini ulash",
  "marketplace.notion.webhook.chooseDescription":
    "Agentni va u qayta ishlashi kerak boʻlgan Notion hodisalarini tanlang. Sikllarning oldini olish uchun OpenBot bot javoblarini filtrlaydi.",
  "marketplace.notion.webhook.agentLabel": "Agent",
  "marketplace.notion.webhook.eventsLabel": "Hodisalar",
  "marketplace.notion.webhook.commentsLabel": "Izohlar",
  "marketplace.notion.webhook.commentsHint": "comment.created · bot javoblarini avtomatik oʻtkazib yuboradi",
  "marketplace.notion.webhook.tasksLabel": "Vazifa va sahifa yangilanishlari",
  "marketplace.notion.webhook.tasksHint":
    "page.properties_updated · xususiyatlar yoki masʼullar oʻzgarganda ishga tushadi",
  "marketplace.notion.webhook.pickAgent": "Agentni tanlang.",
  "marketplace.notion.webhook.createFailed": "Notion vebxuk muntazam vazifasini yaratib boʻlmadi.",
  "marketplace.notion.webhook.verifyTitle": "Notion da tasdiqlang",
  "marketplace.notion.webhook.verifyDescription":
    "Webhook URL ni Notion ga joylashtiring. OpenBot Notion ning tasdiqlash tokenini avtomatik tutib oladi.",
  "marketplace.notion.webhook.urlLabel": "Webhook URL",
  "marketplace.notion.webhook.step1":
    "Notion Integrations ni oching va integratsiyangizning Webhooks yorligʻini tanlang.",
  "marketplace.notion.webhook.step2": "Yuqoridagi Webhook URL bilan obuna yarating va hodisalaringizni tanlang.",
  "marketplace.notion.webhook.step3": "Token quyida paydo boʻlishini biroz kuting, soʻng uni Notion ga joylashtiring.",
  "marketplace.notion.webhook.waiting": "Notion tasdiqlash tokeni kutilmoqda…",
  "marketplace.notion.webhook.readyTitle": "Tasdiqlash tokeni qabul qilindi va saqlandi",
  "marketplace.notion.webhook.openIntegrations": "Notion Integrations ni ochish",
  "marketplace.notion.webhook.removeTitle": "Notion vebxuki oʻchirilsinmi?",
  "marketplace.notion.webhook.removeDescription":
    "Bu vebxuk muntazam vazifasini oʻchiradi va Notion hodisalari agentni ishga tushirishini toʻxtatadi.",
  "marketplace.notion.webhook.removeFailed": "Notion vebxukini oʻchirib boʻlmadi.",
  "marketplace.notion.webhook.routineCommentsName": "Notion izohlari",
  "marketplace.notion.webhook.routineTasksName": "Notion vazifalari",
  "marketplace.notion.webhook.routineInstruction":
    "Notion vebxuk hodisasi keldi. Koʻrsatilgan sahifa yoki izoh tarmogʻini olish uchun Notion vositalaringizdan foydalaning, sizdan yordam soʻralgani yoki vazifa tayinlanganini tekshiring va sahifada javob yozing yoxud uni yangilang. Agar hech qanday amal kerak boʻlmasa, [[no-update]] deb javob bering.",
} as const satisfies PartialTranslation<typeof source>;
