import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/connector";

export const messages = {
  "connector.github.title": "GitHub",
  "connector.github.description":
    "Bu kompyuterdagi agentlar sizning GitHub repozitoriylaringiz, issue va pull request laringiz, shuningdek gh va git vositalaridan foydalanishi mumkin.",
  "connector.github.connect": "GitHub ni ulash",
  "connector.github.pendingTitle": "Bu kodni GitHub da kiriting",
  "connector.github.pendingDescription": "Brauzeringizda GitHub ochildi. Ulash uchun kodni oʻsha yerda kiriting.",
  "connector.github.waiting": "GitHub kutilmoqda",
  "connector.github.copyCode": "Kodni nusxalash",
  "connector.github.codeCopied": "Nusxalandi",
  "connector.github.openGitHub": "GitHub ni ochish",
  "connector.github.cancel": "Bekor qilish",
  "connector.github.connectedAs": "@{login} sifatida ulandi",
  "connector.github.repositoriesTitle": "Repozitoriylar",
  "connector.github.repositoriesDescription":
    "Agentlar faqat OpenBot GitHub App oʻrnatilgan repozitoriylardan foydalana oladi.",
  "connector.github.agentsNote":
    "GitHub vositalari, gh va git ni qamrab oladi. Agent u ishlayotgan kompyuterda saqlangan GitHub kirish maʼlumotini baribir topishi mumkin.",
  "connector.github.chooseRepositories": "Repozitoriylarni tanlash",
  "connector.github.repositoriesLoading": "GitHub dan repozitoriylar oʻqilmoqda",
  "connector.github.repositoriesFailed": "OpenBot GitHub dan repozitoriylarni oʻqiy olmadi.",
  "connector.github.noRepositories": "OpenBot GitHub App hali birorta ham repozitoriyga oʻrnatilmagan.",
  "connector.github.moreRepositories": {
    one: "Va yana {count} ta repozitoriy",
    other: "Va yana {count} ta repozitoriy",
  },
  "connector.github.private": "Shaxsiy",
  "connector.github.disconnect": "Uzish",
  "connector.github.disconnectTitle": "GitHub ni uzish",
  "connector.github.disconnectSummary":
    "Har bir agent GitHub dan foydalanish imkonini yoʻqotadi. Chatlaringiz va fayllaringiz saqlanib qoladi.",
  "connector.github.expiredTitle": "GitHub ulanishining muddati tugadi",
  "connector.github.expiredDescription": "Agentlarga yana GitHub berish uchun @{login} sifatida qayta ulaning.",
  "connector.github.reconnect": "Qayta ulash",
  "connector.github.actionFailed": "OpenBot GitHub ulanishini oʻzgartira olmadi.",
  "connector.github.statusConnected": "Ulangan",
  "connector.github.statusConnecting": "Ulanmoqda",
  "connector.github.statusExpired": "Muddati tugagan",
  "connector.github.accountTitle": "Hisob",
  "connector.github.filterPlaceholder": {
    one: "{count} ta repozitoriyni filtrlash",
    other: "{count} ta repozitoriyni filtrlash",
  },
  "connector.github.filterLabel": "Repozitoriylarni filtrlash",
  "connector.github.noMatch": "“{query}” ga mos repozitoriy topilmadi.",
  "connector.github.stepSignIn": "Kirish",
  "connector.github.stepConnected": "Ulangan",
  "connector.github.requestingCode": "OpenBot GitHub dan kod soʻramoqda.",
  "connector.github.codeLabel": "Kod {code}",
  "connector.github.failedTitle": "GitHub ulanmadi",
  "connector.github.cancelConnecting": "GitHub ulanishini bekor qilish",
  "connector.github.connectedSummary": {
    one: "{count} ta repozitoriy",
    other: "{count} ta repozitoriy",
  },
  "connector.github.done": "Tayyor",
  "connector.github.later": "Keyinroq",
  "connector.github.disconnectConfirmTitle": "GitHub uzilsinmi?",
  "connector.github.disconnectConfirmDescription": "Uzish bu kompyuterdan @{login} kirish maʼlumotini oʻchiradi.",
  "connector.github.disconnectEffectTools":
    "Har bir agent GitHub vositalari, gh va git dan foydalanish imkonini yoʻqotadi.",
  "connector.github.disconnectEffectRevoke":
    "Soʻng GitHub ochiladi va u yerda OpenBot ruxsatini bekor qilishingiz mumkin.",
  "connector.github.disconnectEffectKept": "Chatlar, fayllar va agent xotirasi bu kompyuterda saqlanib qoladi.",
  "connector.github.descriptionHost":
    "{host} xostidagi agentlar sizning GitHub repozitoriylaringiz, issue va pull request laringiz, shuningdek gh va git vositalaridan foydalanishi mumkin.",
  "connector.github.disconnectConfirmDescriptionHost": "Uzish {host} xostidan @{login} kirish maʼlumotini oʻchiradi.",
  "connector.github.disconnectEffectKeptHost": "Chatlar, fayllar va agent xotirasi {host} xostida saqlanib qoladi.",
  "connector.github.keepConnected": "Ulangan holda qoldirish",
  "connector.github.close": "Yopish",
  "connector.github.accountsTitle": "Hisoblar",
  "connector.github.accountsDescription":
    "Agentlar har bir repozitoriyga kira oladigan hisobdan foydalanadi. Birinchi hisob sukut boʻyicha ishlatiladi.",
  "connector.github.addAccount": "Hisob qoʻshish",
  "connector.github.addAccountHint":
    "Brauzeringizda GitHub ochildi. Qoʻshmoqchi boʻlgan hisobingiz bilan oʻsha yerda kiring, soʻng kodni kiriting.",
  "connector.github.removeAccount": "Oʻchirish",
  "connector.github.removeAccountLabel": "@{login} ni oʻchirish",
  "connector.github.removeAccountConfirmTitle": "@{login} oʻchirilsinmi?",
  "connector.github.removeAccountConfirmDescription":
    "Agentlar faqat @{login} kira oladigan repozitoriylarni yoʻqotadi. Boshqa GitHub hisoblari ulangan holda qoladi.",
  "connector.github.disconnectAllDescription": "Uzish bu kompyuterdan barcha GitHub hisoblarini oʻchiradi.",
  "connector.github.disconnectAllDescriptionHost": "Uzish {host} xostidan barcha GitHub hisoblarini oʻchiradi.",
  "connector.dangerZone": "Xavfli hudud",
  "connector.statusUnknown": "Nomaʼlum",
  "connector.readFailed": "OpenBot bu ulanish holatini oʻqiy olmadi.",
  "connector.statusReconnecting": "Qayta ulanmoqda",
  "connector.summaryReconnecting": "OpenBot {app} ga qayta ulanmoqda",
  "connector.helpReconnecting": "OpenBot {app} ga oʻzi qayta ulanmoqda. Ungacha u yerdagi xabarlarga javob bermaydi.",

  "connector.slack.title": "Slack",
  "connector.slack.description":
    "Odamlar Slack da @OpenBot ni eslatib oʻtadi yoki unga shaxsiy xabar yuboradi. Slack Orchestrator mos agentdan soʻraydi va javob beradi.",
  "connector.slack.statusConnected": "Ulangan",
  "connector.slack.statusAttention": "Eʼtibor talab qiladi",
  "connector.slack.summaryConnected": "{workspace} · Slack Orchestrator javob beradi",
  "connector.slack.summaryNoAgent": "{workspace} · Hali hech bir agent javob bermayapti",
  "connector.slack.attentionTitle": {
    one: "{count} ta ish maydoni eʼtibor talab qiladi",
    other: "{count} ta ish maydoni eʼtibor talab qiladi",
  },
  "connector.slack.attentionDescription": "Quyidagi holatda nima qilish kerakligi koʻrsatilgan.",
  "connector.slack.noAgentTitle": {
    one: "{count} ta ish maydonida agent yoʻq",
    other: "{count} ta ish maydonida agent yoʻq",
  },
  "connector.slack.connect": "Slack ni ulash",
  "connector.slack.addAgent": "Agent qoʻshish",
  "connector.slack.actionFailed": "Slack bu oʻzgarishni qabul qilmadi",
  "connector.slack.workspaceTitle": "Ish maydonlari",
  "connector.slack.workspaceDescription": "Odamlar @OpenBot ni eslatib oʻtadi yoki unga shaxsiy xabar yuboradi.",
  "connector.slack.disconnectWorkspace": "Uzish",
  "connector.slack.disconnectAllTitle": "Slack ni uzish",
  "connector.slack.disconnectAllSummary":
    "Barcha ish maydonlari uziladi. Odamlar endi @OpenBot orqali agentlaringizga murojaat qila olmaydi.",
  "connector.slack.disconnectAllSummaryOrchestrator":
    "Barcha ish maydonlari uziladi. Slack Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.slack.missingScopes":
    "OpenBot da Slack ichida quyidagi ruxsatlar yoʻq: {scopes}. Ish maydonini uzing, soʻng uni qayta ulang.",
  "connector.slack.retryAt": "Slack OpenBot dan kutishni soʻradi. U {time} da qayta urinadi.",
  "connector.slack.reconnect": "Qayta ulash",
  "connector.slack.pause": "Toʻxtatib turish",
  "connector.slack.resume": "Davom ettirish",
  "connector.slack.rowAction": "{action}: {name}",
  "connector.slack.orchestratorTitle": "Slack Orchestrator",
  "connector.slack.orchestratorDescription":
    "Bu agent Slack dan kelgan har bir soʻrovni qabul qiladi. Qisqa soʻrovlarga oʻzi javob beradi, boshqa ishlarni mos agentga topshiradi va javobni tarmoqda joylaydi.",
  "connector.slack.orchestratorNone": "Hali hech bir agent javob bermayapti",
  "connector.slack.orchestratorNoneDescription": "Slack Orchestrator ni qoʻshing, aks holda Slack javob olmaydi.",
  "connector.slack.inviteNote":
    "OpenBot har bir ommaviy kanalga va har bir yangi kanalga oʻzi qoʻshiladi. Yopiq kanal uchun uni taklif qiling: /invite @OpenBot.",
  "connector.slack.stepWorkspace": "Ish maydoni",
  "connector.slack.stepAgent": "Agent",
  "connector.slack.connectTitle": "Slack ish maydonini ulash",
  "connector.slack.connectDescription":
    "OpenBot ish maydoniga OpenBot nomli bitta ilova oʻrnatadi va har bir ommaviy kanalga qoʻshiladi.",
  "connector.slack.connectStepBrowser": "Brauzeringizda Slack ochiladi",
  "connector.slack.connectStepAllow": "Yuqori oʻng burchakda ish maydonini tanlang, soʻng Allow tugmasini bosing",
  "connector.slack.connectStepReturn": "Slack tugagach, bu oyna davom etadi",
  "connector.slack.connectInSlack": "Slack da ulash",
  "connector.slack.connectWaiting": "Slack kutilmoqda. Oʻrnatishni brauzeringizda yakunlang.",
  "connector.slack.connectFailed": "Slack ulanishni yakunlamadi. Qayta urinish uchun quyidagi tugmani tanlang.",
  "connector.slack.agentStepTitle": "Slack Orchestrator ni qoʻshish",
  "connector.slack.agentStepDescription":
    "Bu yangi agent {workspace} ish maydonida odamlar @OpenBot ga yuborgan barcha soʻrovlarga javob beradi.",
  "connector.slack.orchestratorName": "Slack Orchestrator",
  "connector.slack.orchestratorRole": "Slack da javob beradi va jamoadan soʻraydi",
  "connector.slack.orchestratorDoesReceive": "Har bir Slack soʻrovini birinchi boʻlib qabul qiladi",
  "connector.slack.orchestratorDoesDelegate": "Har bir vazifani eng mos agentga topshiradi",
  "connector.slack.orchestratorDoesAnswer": "Javobni Slack tarmogʻida joylaydi",
  "connector.slack.orchestratorModel": "Model",
  "connector.slack.doneTitle": "OpenBot {workspace} ish maydonida",
  "connector.slack.doneDescription":
    "Istalgan ommaviy kanalda @OpenBot ni eslatib oʻting yoki unga shaxsiy xabar yuboring.",
  "connector.slack.done": "Tayyor",
  "connector.slack.disconnectTitle": "{workspace} uzilsinmi?",
  "connector.slack.disconnectDescription":
    "OpenBot {workspace} ish maydonida javob berishni toʻxtatadi va bu kompyuterdan uning Slack tokenini oʻchiradi.",
  "connector.slack.disconnectDescriptionHost":
    "OpenBot {workspace} ish maydonida javob berishni toʻxtatadi va {host} xostidan uning Slack tokenini oʻchiradi.",
  "connector.slack.disconnectEffect":
    "{workspace} ish maydonidagi odamlar endi @OpenBot orqali agentlaringizga murojaat qila olmaydi.",
  "connector.slack.removeEffectKept": "Suhbatlar va Slack Orchestrator OpenBot da saqlanib qoladi.",
  "connector.slack.removeEffectDeleted": "Slack Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.slack.keep": "Ulangan holda qoldirish",
  "connector.slack.close": "Yopish",
  "connector.slack.addWorkspace": "Ish maydoni qoʻshish",
  "connector.slack.limitReached": {
    one: "Koʻpi bilan {count} ta ish maydonini ulashingiz mumkin.",
    other: "Koʻpi bilan {count} ta ish maydonini ulashingiz mumkin.",
  },
  "connector.slack.summaryMany": {
    one: "{count} ta ish maydoni · Slack Orchestrator javob beradi",
    other: "{count} ta ish maydoni · Slack Orchestrator javob beradi",
  },

  "connector.discord.title": "Discord",
  "connector.discord.description":
    "Odamlar Discord serveri kanalida @OpenBot ni eslatib oʻtadi. Discord Orchestrator mos agentdan soʻraydi va javob beradi.",
  "connector.discord.statusConnected": "Ulangan",
  "connector.discord.statusAttention": "Eʼtibor talab qiladi",
  "connector.discord.summaryConnected": "{workspace} · Discord Orchestrator javob beradi",
  "connector.discord.summaryNoAgent": "{workspace} · Hali hech bir agent javob bermayapti",
  "connector.discord.attentionTitle": {
    one: "{count} ta Discord serveri eʼtibor talab qiladi",
    other: "{count} ta Discord serveri eʼtibor talab qiladi",
  },
  "connector.discord.attentionDescription": "Quyidagi holatda nima qilish kerakligi koʻrsatilgan.",
  "connector.discord.noAgentTitle": {
    one: "{count} ta Discord serverida agent yoʻq",
    other: "{count} ta Discord serverida agent yoʻq",
  },
  "connector.discord.connect": "Discord ni ulash",
  "connector.discord.addAgent": "Agent qoʻshish",
  "connector.discord.actionFailed": "Discord bu oʻzgarishni qabul qilmadi",
  "connector.discord.workspaceTitle": "Discord serverlari",
  "connector.discord.workspaceDescription":
    "Kanalda @OpenBot ni eslatib oʻting. Davom etish uchun OpenBot ga javob yozing.",
  "connector.discord.disconnectWorkspace": "Uzish",
  "connector.discord.disconnectAllTitle": "Discord ni uzish",
  "connector.discord.disconnectAllSummary":
    "Barcha serverlar uziladi. Odamlar endi @OpenBot orqali agentlaringizga murojaat qila olmaydi.",
  "connector.discord.disconnectAllSummaryOrchestrator":
    "Barcha serverlar uziladi. Discord Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.discord.missingScopes":
    "OpenBot da Discord ichida quyidagi ruxsatlar yoʻq: {scopes}. Discord serverini uzing, soʻng uni qayta ulang.",
  "connector.discord.retryAt": "Discord OpenBot dan kutishni soʻradi. U {time} da qayta urinadi.",
  "connector.discord.reconnect": "Qayta ulash",
  "connector.discord.pause": "Toʻxtatib turish",
  "connector.discord.resume": "Davom ettirish",
  "connector.discord.rowAction": "{action}: {name}",
  "connector.discord.orchestratorTitle": "Discord Orchestrator",
  "connector.discord.orchestratorDescription":
    "Bu agent Discord dan kelgan har bir soʻrovni qabul qiladi. Qisqa soʻrovlarga oʻzi javob beradi, boshqa ishlarni mos agentga topshiradi va javobni kanalda yuboradi.",
  "connector.discord.orchestratorNone": "Hali hech bir agent javob bermayapti",
  "connector.discord.orchestratorNoneDescription": "Discord Orchestrator ni qoʻshing, aks holda Discord javob olmaydi.",
  "connector.discord.channelsNote": "OpenBot oʻz roli koʻra oladigan kanallarni koʻradi.",
  "connector.discord.stepWorkspace": "Discord serveri",
  "connector.discord.stepAgent": "Agent",
  "connector.discord.connectTitle": "Discord serverini ulash",
  "connector.discord.connectDescription": "OpenBot Discord serveriga OpenBot nomli bitta bot qoʻshadi.",
  "connector.discord.connectStepBrowser": "Brauzeringizda Discord ochiladi",
  "connector.discord.connectStepAllow": "Serverni tanlang, soʻng Authorize tugmasini bosing",
  "connector.discord.connectStepReturn": "Discord tugagach, bu oyna davom etadi",
  "connector.discord.connectInDiscord": "Discord da ulash",
  "connector.discord.connectWaiting": "Discord kutilmoqda. Avtorizatsiyani brauzeringizda yakunlang.",
  "connector.discord.connectFailed": "Discord ulanishni yakunlamadi. Qayta urinish uchun quyidagi tugmani tanlang.",
  "connector.messaging.pasteLinkLabel": "Brauzer sahifasidagi havola",
  "connector.messaging.pasteLinkHint":
    "OpenBot brauzerdan ochilmadimi? Oʻsha sahifada OpenBot ni ochish, soʻng Havolani nusxalash ni tanlang va havolani shu yerga joylashtiring.",
  "connector.messaging.pasteLinkFinish": "Ulanishni yakunlash",
  "connector.messaging.pasteLinkFailed":
    "Bu havola ishlamadi. Havolani brauzer sahifasidan qayta nusxalang yoki bu oynani yopib, qayta ulaning.",
  "connector.discord.agentStepTitle": "Discord Orchestrator ni qoʻshish",
  "connector.discord.agentStepDescription":
    "Bu yangi agent {workspace} serverida odamlar @OpenBot ga yuborgan barcha soʻrovlarga javob beradi.",
  "connector.discord.orchestratorName": "Discord Orchestrator",
  "connector.discord.orchestratorRole": "Discord da javob beradi va jamoadan soʻraydi",
  "connector.discord.orchestratorDoesReceive": "Har bir Discord soʻrovini birinchi boʻlib qabul qiladi",
  "connector.discord.orchestratorDoesDelegate": "Har bir vazifani eng mos agentga topshiradi",
  "connector.discord.orchestratorDoesAnswer": "Javobni Discord kanalida yuboradi",
  "connector.discord.orchestratorModel": "Model",
  "connector.discord.doneTitle": "OpenBot {workspace} serverida",
  "connector.discord.doneDescription": "Kanalda @OpenBot ni eslatib oʻting. Davom etish uchun OpenBot ga javob yozing.",
  "connector.discord.done": "Tayyor",
  "connector.discord.disconnectTitle": "{workspace} uzilsinmi?",
  "connector.discord.disconnectDescription":
    "OpenBot {workspace} serverida javob berishni toʻxtatadi va bu kompyuterdan Discord ulanishini oʻchiradi.",
  "connector.discord.disconnectDescriptionHost":
    "OpenBot {workspace} serverida javob berishni toʻxtatadi va {host} xostidan Discord ulanishini oʻchiradi.",
  "connector.discord.disconnectEffect":
    "{workspace} serveridagi odamlar endi @OpenBot orqali agentlaringizga murojaat qila olmaydi.",
  "connector.discord.removeEffectKept": "Suhbatlar va Discord Orchestrator OpenBot da saqlanib qoladi.",
  "connector.discord.removeEffectDeleted": "Discord Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.discord.keep": "Ulangan holda qoldirish",
  "connector.discord.close": "Yopish",
  "connector.discord.addWorkspace": "Discord serveri qoʻshish",
  "connector.discord.limitReached": {
    one: "Koʻpi bilan {count} ta Discord serverini ulashingiz mumkin.",
    other: "Koʻpi bilan {count} ta Discord serverini ulashingiz mumkin.",
  },
  "connector.discord.summaryMany": {
    one: "{count} ta Discord serveri · Discord Orchestrator javob beradi",
    other: "{count} ta Discord serveri · Discord Orchestrator javob beradi",
  },
  "connector.discord.accessTitle": "OpenBot dan kimlar foydalana oladi",
  "connector.discord.accessDescription":
    "OpenBot faqat shu odamlarga javob beradi. Boshqalarning eslatmalarini eʼtiborsiz qoldiradi.",
  "connector.discord.accessEveryone": "Serverdagi hamma",
  "connector.discord.accessEveryoneDescription":
    "OpenBot koʻradigan kanalga yozishi mumkin boʻlgan har bir kishi uni eslatib oʻtishi mumkin.",
  "connector.discord.accessRoles": "{roles} rollariga ega aʼzolar",
  "connector.discord.accessChoose": "Rollarni tanlash",
  "connector.discord.accessDialogTitle": "{workspace} serverida OpenBot dan kimlar foydalana oladi?",
  "connector.discord.accessDialogDescription": "Hech qanday rol tanlanmasa, hamma OpenBot ni eslatib oʻtishi mumkin.",
  "connector.discord.accessLoading": "Rollar yuklanmoqda…",
  "connector.discord.accessLoadFailed": "Discord rollari yuklanmadi",
  "connector.discord.accessNoRoles": "Bu serverda tanlash uchun rollar yoʻq.",
  "connector.discord.accessRoleDeleted": "{role} (oʻchirilgan)",
  "connector.discord.accessSave": "Saqlash",
  "connector.discord.accessHostUpdate": "Rollarni tanlash uchun {host} xostidagi OpenBot ilovasini yangilang.",

  "connector.telegram.title": "Telegram",
  "connector.telegram.description":
    "OpenBot botini Telegram guruhiga qoʻshing yoki u bilan shaxsiy chat oching. Telegram Orchestrator mos agentdan soʻraydi va javob beradi.",
  "connector.telegram.statusConnected": "Ulangan",
  "connector.telegram.statusAttention": "Eʼtibor talab qiladi",
  "connector.telegram.summaryConnected": {
    one: "{count} ta chat · Telegram Orchestrator javob beradi",
    other: "{count} ta chat · Telegram Orchestrator javob beradi",
  },
  "connector.telegram.summaryNoAgent": {
    one: "{count} ta chat · Hali hech bir agent javob bermayapti",
    other: "{count} ta chat · Hali hech bir agent javob bermayapti",
  },
  "connector.telegram.attentionTitle": {
    one: "{count} ta chat eʼtibor talab qiladi",
    other: "{count} ta chat eʼtibor talab qiladi",
  },
  "connector.telegram.attentionDescription": "Quyidagi holatda nima qilish kerakligi koʻrsatilgan.",
  "connector.telegram.noAgentTitle": {
    one: "{count} ta chatda agent yoʻq",
    other: "{count} ta chatda agent yoʻq",
  },
  "connector.telegram.connect": "Telegram ni ulash",
  "connector.telegram.addAgent": "Agent qoʻshish",
  "connector.telegram.actionFailed": "Telegram bu oʻzgarishni qabul qilmadi",
  "connector.telegram.chatsTitle": "Chatlar",
  "connector.telegram.groupDescription": "Odamlar botni eslatib oʻtadi yoki uning xabarlariga javob yozadi.",
  "connector.telegram.directDescription": "Bu chatdagi har bir xabar Telegram Orchestrator ga boradi.",
  "connector.telegram.helpRemoved":
    "Bot olib tashlangan yoki guruh superguruhga aylangan. Chatni bogʻlash orqali uni qayta bogʻlang.",
  "connector.telegram.helpRelayUnavailable":
    "OpenBot bu kompyuterda Telegram xabarlarini qabul qila olmaydi. Tizimga kiring, Server sozlamalarida bu kompyuterga nom bering va OpenBot ilovasini ochiq qoldiring.",
  "connector.telegram.helpRelayUnavailableHost":
    "{host} xostidagi OpenBot Telegram xabarlarini qabul qila olmaydi. {host} xostida tizimga kiring, Server sozlamalarida serverga nom bering va OpenBot ilovasini ochiq qoldiring.",
  "connector.telegram.helpError": "OpenBot bu chatga ulana olmayapti. Qayta ulang yoki chatni uzing.",
  "connector.telegram.helpNotLinked": "Bu chat ushbu serverga bogʻlanmagan. Uni bogʻlash uchun Qayta ulash ni tanlang.",
  "connector.telegram.retryAt": "Telegram OpenBot dan kutishni soʻradi. U {time} da qayta urinadi.",
  "connector.telegram.pause": "Toʻxtatib turish",
  "connector.telegram.resume": "Davom ettirish",
  "connector.telegram.reconnect": "Qayta ulash",
  "connector.telegram.disconnectChat": "Uzish",
  "connector.telegram.disconnectAllTitle": "Telegram ni uzish",
  "connector.telegram.disconnectAllSummary":
    "Barcha chatlar uziladi. Odamlar endi OpenBot boti orqali agentlaringizga murojaat qila olmaydi.",
  "connector.telegram.disconnectAllSummaryOrchestrator":
    "Barcha chatlar uziladi. Telegram Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.telegram.rowAction": "{action}: {name}",
  "connector.telegram.linkChat": "Chatni bogʻlash",
  "connector.telegram.addToGroup": "Guruhga qoʻshish",
  "connector.telegram.openDirectChat": "Shaxsiy chat ochish",
  "connector.telegram.orchestratorTitle": "Telegram Orchestrator",
  "connector.telegram.orchestratorDescription":
    "Bu agent barcha Telegram chatlaringizdan OpenBot uchun kelgan xabarlarni qabul qiladi. Qisqalariga oʻzi javob beradi, boshqa ishlarni mos agentga topshiradi va javobni chatda joylaydi.",
  "connector.telegram.orchestratorNone": "Hali hech bir agent javob bermayapti",
  "connector.telegram.orchestratorNoneDescription":
    "Telegram Orchestrator ni qoʻshing, aks holda Telegram javob olmaydi.",
  "connector.telegram.mentionNote":
    "Guruhda botni eslatib oʻting yoki uning xabarlariga javob yozing. Shaxsiy chatda har bir xabar botga boradi.",
  "connector.telegram.stepChat": "Chat",
  "connector.telegram.stepAgent": "Agent",
  "connector.telegram.connectTitle": "Telegram chatini bogʻlash",
  "connector.telegram.connectDescription":
    "OpenBot botini guruhga qoʻshing yoki u bilan shaxsiy chat oching. Bitta bot barcha chatlaringizga xizmat qiladi.",
  "connector.telegram.connectStepBrowser": "Brauzeringiz Telegram havolasini ochadi",
  "connector.telegram.connectStepPick": "Guruhni tanlang yoki shaxsiy chatda Start tugmasini bosing",
  "connector.telegram.connectStepReturn": "Chat bogʻlangach, bu oyna davom etadi",
  "connector.telegram.connectWaiting": "Telegram kutilmoqda. Telegram da chatni tanlang.",
  "connector.telegram.qrLabel": "Telegram havolasining QR kodi",
  "connector.telegram.linkScan": "Telegram ochilmadimi? Telefoningizdagi Telegram ilovasi bilan bu kodni skanerlang.",
  "connector.telegram.copyLink": "Havolani nusxalash",
  "connector.telegram.openAgain": "Qayta ochish",
  "connector.telegram.linkExpired": "Havolaning muddati tugadi. Yangi havola olish uchun quyidagi tugmani tanlang.",
  "connector.telegram.agentStepTitle": "Telegram Orchestrator ni qoʻshish",
  "connector.telegram.agentStepDescription":
    "Bu yangi agent {chat} chatida va keyinchalik bogʻlaydigan har bir chatingizda OpenBot uchun yuborilgan xabarlarga javob beradi.",
  "connector.telegram.orchestratorName": "Telegram Orchestrator",
  "connector.telegram.orchestratorRole": "Telegram da javob beradi va jamoadan soʻraydi",
  "connector.telegram.orchestratorDoesReceive":
    "OpenBot uchun kelgan har bir Telegram xabarini birinchi boʻlib qabul qiladi",
  "connector.telegram.orchestratorDoesDelegate": "Har bir vazifani eng mos agentga topshiradi",
  "connector.telegram.orchestratorDoesAnswer": "Javobni Telegram chatida joylaydi",
  "connector.telegram.orchestratorModel": "Model",
  "connector.telegram.doneTitle": "OpenBot {chat} chatida",
  "connector.telegram.done": "Tayyor",
  "connector.telegram.disconnectTitle": "{chat} uzilsinmi?",
  "connector.telegram.leaveDescription":
    "OpenBot boti {chat} chatidan chiqadi va OpenBot u yerda javob berishni toʻxtatadi.",
  "connector.telegram.disconnectEffect":
    "{chat} chatidagi odamlar endi OpenBot boti orqali agentlaringizga murojaat qila olmaydi.",
  "connector.telegram.removeEffectKept": "Suhbatlar va Telegram Orchestrator OpenBot da saqlanib qoladi.",
  "connector.telegram.removeEffectDeleted":
    "Bu oxirgi chat, shuning uchun Telegram Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.telegram.keep": "Ulangan holda qoldirish",
  "connector.telegram.close": "Yopish",
  "connector.whatsapp.title": "WhatsApp",
  "connector.whatsapp.description":
    "WhatsApp raqamini bu kompyuterga bogʻlang. WhatsApp Orchestrator mos agentdan soʻraydi va javob beradi.",
  "connector.whatsapp.descriptionHost":
    "WhatsApp raqamini bu serverga bogʻlang. WhatsApp Orchestrator mos agentdan soʻraydi va javob beradi.",
  "connector.whatsapp.statusConnected": "Ulangan",
  "connector.whatsapp.statusAttention": "Eʼtibor talab qiladi",
  "connector.whatsapp.summaryConnected": {
    one: "{count} ta raqam · WhatsApp Orchestrator javob beradi",
    other: "{count} ta raqam · WhatsApp Orchestrator javob beradi",
  },
  "connector.whatsapp.summaryNoAgent": {
    one: "{count} ta raqam · Hali hech bir agent javob bermayapti",
    other: "{count} ta raqam · Hali hech bir agent javob bermayapti",
  },
  "connector.whatsapp.attentionTitle": {
    one: "{count} ta raqam eʼtibor talab qiladi",
    other: "{count} ta raqam eʼtibor talab qiladi",
  },
  "connector.whatsapp.attentionDescription": "Quyidagi holatda nima qilish kerakligi koʻrsatilgan.",
  "connector.whatsapp.noAgentTitle": {
    one: "{count} ta raqamda agent yoʻq",
    other: "{count} ta raqamda agent yoʻq",
  },
  "connector.whatsapp.connect": "WhatsApp ni bogʻlash",
  "connector.whatsapp.addAgent": "Agent qoʻshish",
  "connector.whatsapp.actionFailed": "WhatsApp bu oʻzgarishni qabul qilmadi",
  "connector.whatsapp.numbersTitle": "Raqamlar",
  "connector.whatsapp.linkNumber": "Raqam bogʻlash",
  "connector.whatsapp.ownNumberNote":
    "“Oʻzingizga xabar” chatingiz va siz ruxsat bergan odamlar OpenBot ga murojaat qila oladi.",
  "connector.whatsapp.dedicatedNote":
    "“Oʻzingizga xabar” chatingiz va siz ruxsat bergan odamlar OpenBot ga murojaat qila oladi. Boshqa odamlar sizga berish uchun kod oladi.",
  "connector.whatsapp.helpLoggedOut":
    "WhatsApp bu kompyuterni bogʻlangan qurilmalardan olib tashladi. Raqamni qayta bogʻlang.",
  "connector.whatsapp.helpLoggedOutHost":
    "WhatsApp bu serverni bogʻlangan qurilmalardan olib tashladi. Raqamni qayta bogʻlang.",
  "connector.whatsapp.helpError": "OpenBot bu raqamda WhatsApp ga ulana olmayapti. Qayta ulang yoki raqamni uzing.",
  "connector.whatsapp.helpReconnecting":
    "OpenBot WhatsApp bilan aloqani yoʻqotdi va oʻzi qayta ulanmoqda. Agent xabarlari buning uchun bir necha daqiqa kutadi.",
  "connector.whatsapp.helpKeysUnreadable":
    "OpenBot bu raqamning saqlangan kalitlarini oʻqiy olmadi. Raqamni qayta bogʻlang.",
  "connector.whatsapp.retryAt": "WhatsApp OpenBot dan kutishni soʻradi. U {time} da qayta urinadi.",
  "connector.whatsapp.pause": "Toʻxtatib turish",
  "connector.whatsapp.resume": "Davom ettirish",
  "connector.whatsapp.reconnect": "Qayta ulash",
  "connector.whatsapp.linkAgain": "Qayta bogʻlash",
  "connector.whatsapp.disconnect": "Uzish",
  "connector.whatsapp.disconnectAllTitle": "WhatsApp ni uzish",
  "connector.whatsapp.disconnectAllSummary":
    "Barcha raqamlar uziladi. Odamlar endi WhatsApp orqali agentlaringizga murojaat qila olmaydi.",
  "connector.whatsapp.disconnectAllSummaryOrchestrator":
    "Barcha raqamlar uziladi. WhatsApp Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.whatsapp.disconnectAllSummaryKept":
    "Barcha raqamlar uziladi. Suhbatlar va WhatsApp Orchestrator OpenBot da saqlanib qoladi. Agar kerak boʻlmasa, agentni oʻchirishingiz mumkin.",
  "connector.whatsapp.rowAction": "{action}: {name}",
  "connector.whatsapp.ownNumber": "Shaxsiy raqam",
  "connector.whatsapp.ownNumberDescription":
    "Faqat “Oʻzingizga xabar” chatingiz va siz ruxsat bergan odamlar yoza oladi. Boshqa odamlar javob olmaydi. U oʻchirilganida, OpenBot notanish odamlarga kod bilan javob beradi.",
  "connector.whatsapp.workingMessage": "“Bajarilmoqda…” xabari",
  "connector.whatsapp.workingMessageDescription":
    "Agent ishlayotganda OpenBot uni joylaydi, soʻng javob bilan almashtiradi. Oldingi soʻrovni kutayotgan soʻrov ham kutish xabarini oladi. Bu xabarlarni faqat “Oʻzingizga xabar” chatingiz oladi. Boshqa chatlar va guruhlar ularni olmaydi. “Shaxsiy raqam” oʻchirilganida, shaxsiy chat hali ham sizning “Jamoa aʼzosiga tayinlandi” matningizni va soʻrov toʻxtaganda yoki javobsiz tugaganda qisqa xabarni oladi. Faqat javobni joylash uchun oʻchiring.",
  "connector.whatsapp.statusReactions": "Holat reaksiyalari",
  "connector.whatsapp.statusReactionsDescription":
    "OpenBot xabar kelganda 👀 va javob tayyor boʻlganda ✅ reaksiyasini qoʻyadi. Reaksiyalar yubormaslik uchun oʻchiring.",
  "connector.whatsapp.privateGroupFailures": "Guruh xato bildirishnomalarini shaxsiy yuborish",
  "connector.whatsapp.privateGroupFailuresDescription":
    "OpenBot bildirishnoma, guruh nomi va vaqtni “Oʻzingizga xabar” chatiga yuboradi. Guruhga bildirishnoma yoki ❌ reaksiyasi bormaydi.",
  "connector.whatsapp.failureLanguage": "Bildirishnoma tili",
  "connector.whatsapp.orchestratorTitle": "WhatsApp Orchestrator",
  "connector.whatsapp.orchestratorDescription":
    "Bu agent barcha bogʻlangan raqamlaringizdan OpenBot uchun kelgan xabarlarni qabul qiladi. Qisqalariga oʻzi javob beradi, boshqa ishlarni mos agentga topshiradi va WhatsApp da javob beradi.",
  "connector.whatsapp.orchestratorNone": "Hali hech bir agent javob bermayapti",
  "connector.whatsapp.orchestratorNoneDescription":
    "WhatsApp Orchestrator ni qoʻshing, aks holda WhatsApp javob olmaydi.",
  "connector.whatsapp.note":
    "Shaxsiy raqamingizda “Oʻzingizga xabar” chatingizga yozing. Siz ruxsat bergan odamlar oʻsha raqamga yozadi.",
  "connector.whatsapp.stepNumber": "Raqam",
  "connector.whatsapp.stepAgent": "Agent",
  "connector.whatsapp.connectTitle": "WhatsApp ni bogʻlash",
  "connector.whatsapp.connectDescription":
    "Raqamni tanlang, soʻng telefoningizdagi WhatsApp orqali bu kompyuterni bogʻlang.",
  "connector.whatsapp.connectDescriptionHost":
    "Raqamni tanlang, soʻng telefoningizdagi WhatsApp orqali bu serverni bogʻlang.",
  "connector.whatsapp.kindLabel": "Raqam",
  "connector.whatsapp.kindPersonal": "Shaxsiy raqamim",
  "connector.whatsapp.kindPersonalDescription":
    "OpenBot faqat “Oʻzingizga xabar” chatingizga va siz ruxsat bergan odamlarga javob beradi. Boshqa odamlar javob olmaydi.",
  "connector.whatsapp.kindDedicated": "Faqat OpenBot uchun raqam",
  "connector.whatsapp.kindDedicatedDescription":
    "OpenBot bu raqamdan har bir notanish kishiga sizga berishi uchun kod bilan javob qaytaradi. Siz ularni shu yerda tasdiqlaysiz.",
  "connector.whatsapp.methodLabel": "Qanday bogʻlash",
  "connector.whatsapp.methodQr": "QR kod",
  "connector.whatsapp.methodCode": "Bogʻlash kodi",
  "connector.whatsapp.phoneLabel": "Telefon raqami",
  "connector.whatsapp.phoneDescription": "Mamlakat kodi bilan, masalan +44 7700 900123.",
  "connector.whatsapp.phoneInvalid": "Telefon raqamini mamlakat kodi bilan kiriting.",
  "connector.whatsapp.showQr": "QR kodni koʻrsatish",
  "connector.whatsapp.getCode": "Kod olish",
  "connector.whatsapp.starting": "WhatsApp dan kod soʻralmoqda…",
  "connector.whatsapp.connectStepOpen": "Telefoningizda WhatsApp ni oching",
  "connector.whatsapp.connectStepDevices":
    "Sozlamalar, soʻng Bogʻlangan qurilmalar va Qurilma bogʻlash tugmasini bosing",
  "connector.whatsapp.connectStepScan": "Telefon kamerasini bu kodga qarating",
  "connector.whatsapp.connectWaiting": "Telefon kutilmoqda. Kod taxminan har 20 soniyada oʻzgaradi.",
  "connector.whatsapp.qrLabel": "WhatsApp bogʻlash kodi",
  "connector.whatsapp.codeStepDevices": "WhatsApp da Bogʻlangan qurilmalar ni oching va Qurilma bogʻlash ni bosing",
  "connector.whatsapp.codeStepPhone": "Buning oʻrniga Telefon raqami bilan bogʻlash ni bosing",
  "connector.whatsapp.codeStepType": "Bu kodni telefonda kiriting",
  "connector.whatsapp.codeLabel": "Bogʻlash kodi {code}",
  "connector.whatsapp.copyCode": "Kodni nusxalash",
  "connector.whatsapp.codeWaiting": "Telefon kutilmoqda.",
  "connector.whatsapp.failedTitle": "WhatsApp bogʻlanmadi",
  "connector.whatsapp.failedTimeout": "Telefon undan foydalanishidan oldin kodning muddati tugadi.",
  "connector.whatsapp.failedRefused": "WhatsApp bogʻlanishni rad etdi. Bir necha daqiqa kutib, qayta urinib koʻring.",
  "connector.whatsapp.failedBusy": "Boshqa bogʻlash jarayoni ketmoqda. Uning tugashini kutib, qayta urinib koʻring.",
  "connector.whatsapp.failedUnavailable": "OpenBot WhatsApp ga ulana olmayapti. Internet ulanishini tekshiring.",
  "connector.whatsapp.failedDeclined":
    "WhatsApp OpenBot dan kelgan ulanishni qabul qilmadi. Bir necha daqiqa kutib, qayta urinib koʻring.",
  "connector.whatsapp.tryAgain": "Qayta urinish",
  "connector.whatsapp.agentStepTitle": "WhatsApp Orchestrator ni qoʻshish",
  "connector.whatsapp.agentStepDescription":
    "Bu yangi agent {number} raqamida va keyinchalik bogʻlaydigan har bir raqamingizda OpenBot uchun kelgan xabarlarga javob beradi.",
  "connector.whatsapp.orchestratorName": "WhatsApp Orchestrator",
  "connector.whatsapp.orchestratorRole": "WhatsApp da javob beradi va jamoadan soʻraydi",
  "connector.whatsapp.orchestratorDoesReceive":
    "OpenBot uchun kelgan har bir WhatsApp xabarini birinchi boʻlib qabul qiladi",
  "connector.whatsapp.orchestratorDoesDelegate": "Har bir vazifani eng mos agentga topshiradi",
  "connector.whatsapp.orchestratorDoesAnswer": "WhatsApp chatida javob beradi",
  "connector.whatsapp.orchestratorModel": "Model",
  "connector.whatsapp.doneTitle": "OpenBot {number} raqamiga bogʻlandi",
  "connector.whatsapp.done": "Tayyor",
  "connector.whatsapp.disconnectTitle": "{number} uzilsinmi?",
  "connector.whatsapp.disconnectDescription":
    "OpenBot {number} raqamidagi WhatsApp dan chiqadi. Agar OpenBot oʻchiq boʻlgan boʻlsa, qurilmani WhatsApp > Bogʻlangan qurilmalar boʻlimidan ham oʻchiring.",
  "connector.whatsapp.disconnectEffect": "Odamlar endi {number} orqali agentlaringizga murojaat qila olmaydi.",
  "connector.whatsapp.removeEffectKept": "Suhbatlar va WhatsApp Orchestrator OpenBot da saqlanib qoladi.",
  "connector.whatsapp.removeEffectKeptLast":
    "Suhbatlar va WhatsApp Orchestrator OpenBot da saqlanib qoladi. Agar kerak boʻlmasa, agentni oʻchirishingiz mumkin.",
  "connector.whatsapp.removeEffectDeleted":
    "Bu oxirgi raqam, shuning uchun WhatsApp Orchestrator va uning suhbatlari OpenBot dan oʻchiriladi.",
  "connector.whatsapp.keep": "Bogʻlangan holda qoldirish",
  "connector.whatsapp.close": "Yopish",
  "connector.whatsappAgent.description":
    "Oʻz WhatsApp chatingizda OpenBot agenti bilan gaplashing. U guruhlarga yoza olmaydi. Telefoningizdagi WhatsApp ilovasi Sozlamalar > Agentlar boʻlimida har bir agentga kalit beradi.",
  "connector.whatsappAgent.descriptionHost":
    "Oʻz WhatsApp chatingizda ushbu serverdagi agent bilan gaplashing. U guruhlarga yoza olmaydi. Telefoningizdagi WhatsApp ilovasi Sozlamalar > Agentlar boʻlimida har bir agentga kalit beradi.",
  "connector.whatsappAgent.summary": {
    one: "WhatsApp da {count} ta agent",
    other: "WhatsApp da {count} ta agent",
  },
  "connector.whatsappAgent.attentionTitle": {
    one: "{count} ta WhatsApp agenti eʼtibor talab qiladi",
    other: "{count} ta WhatsApp agenti eʼtibor talab qiladi",
  },
  "connector.whatsappAgent.connect": "WhatsApp ni ulash",
  "connector.whatsappAgent.addKey": "Agent qoʻshish",
  "connector.whatsappAgent.chatsTitle": "WhatsApp dagi agentlar",
  "connector.whatsappAgent.rowNote": "WhatsApp chatingizda {agent} javob beradi.",
  "connector.whatsappAgent.rowNoAgent":
    "Bu chatga hech bir OpenBot agenti javob bermayapti. Kalitni agent bilan qayta ulang.",
  "connector.whatsappAgent.helpInvalidKey":
    "WhatsApp hozir bu kalitni qabul qilmayapti. WhatsApp da yangi kalit yarating, soʻng qayta ulang.",
  "connector.whatsappAgent.helpError": "OpenBot WhatsApp ga ulana olmayapti. Tez orada qayta urinadi.",
  "connector.whatsappAgent.newKey": "Qayta ulash",
  "connector.whatsappAgent.dialogTitle": "WhatsApp agentini ulash",
  "connector.whatsappAgent.dialogDescription":
    "WhatsApp da bu agentga faqat siz yoza olasiz va u guruhlarga yoza olmaydi. Xabarlar WhatsApp serverlari orqali oʻtadi va uchdan-uchga shifrlanmagan.",
  "connector.whatsappAgent.stepSettings": "Telefoningizdagi WhatsApp da Sozlamalar, soʻng Agentlar boʻlimini oching",
  "connector.whatsappAgent.stepNoAgents": "WhatsApp da Agentlar boʻlimi yoʻqmi?",
  "connector.whatsappAgent.stepAdd": "Agent qoʻshish tugmasini bosing, nom kiriting va API kalitini nusxalang",
  "connector.whatsappAgent.stepPaste": "Kalitni shu yerga joylashtiring va javob beradigan agentni tanlang",
  "connector.whatsappAgent.keyLabel": "API kaliti",
  "connector.whatsappAgent.keyInvalid": "WhatsApp dan toʻliq kalitni boʻsh joysiz joylashtiring.",
  "connector.whatsappAgent.agentLabel": "Javob beradigan agent",
  "connector.whatsappAgent.connectButton": "Ulash",
  "connector.whatsappAgent.disconnectTitle": "{name} uzilsinmi?",
  "connector.whatsappAgent.disconnectDescription":
    "OpenBot kalitni oʻchiradi va bu WhatsApp chatini oʻqishni toʻxtatadi. Agentni WhatsApp dan ham oʻchirish uchun telefoningizdagi WhatsApp ilovasida Sozlamalar > Agentlar boʻlimidan oʻchiring.",
  "connector.whatsappAgent.disconnectEffect": "WhatsApp da endi {name} ga yoza olmaysiz.",
  "connector.whatsappAgent.disconnectKept": "Agent va uning suhbatlari OpenBot da saqlanib qoladi.",
  "connector.whatsappAgent.legacyLabel": "Raqamni qurilma sifatida bogʻlash",
  "connector.whatsappAgent.legacyDescription":
    "Guruhlar uchun yoki WhatsApp da Agentlar opsiyasi boʻlmaganda bundan foydalaning. OpenBot WhatsApp raqamini bogʻlangan qurilma sifatida bogʻlaydi va siz ruxsat bergan odamlar hamda guruhlar unga yoza oladi.",
  "connector.whatsappAgent.linkNumberInstead": "Buning oʻrniga raqam bogʻlash",
  "connector.whatsapp.sendersTitle": "{number} raqamiga kimlar yoza oladi",
  "connector.whatsapp.sendersDescription": "Bu kontaktlar va guruhlar agentlaringizga vazifa bera oladi.",
  "connector.whatsapp.sendersEmpty": "Faqat siz yoza olasiz. Kontakt yoki guruh qoʻshing.",
  "connector.whatsapp.sendersLimit": "Bitta raqam koʻpi bilan {count} ta kontakt va guruhga ruxsat bera oladi.",
  "connector.whatsapp.sendersPaused":
    "Bu raqam toʻxtatib turilgan. Guruh qoʻshish uchun avval “{action}” tugmasini bosing.",
  "connector.whatsapp.senderGroup": "Guruh",
  "connector.whatsapp.removeSender": "Oʻchirish",
  "connector.whatsapp.senderAccess": "{name} uchun ruxsat",
  "connector.whatsapp.senderReplies": "Vazifa bera oladi",
  "connector.whatsapp.senderReadOnly": "Faqat oʻqish",
  "connector.whatsapp.senderMentions": "Faqat eslatmalar",
  "connector.whatsapp.senderEveryMessage": "Har bir xabar",
  "connector.whatsapp.everyMessageDetail":
    "Agent har bir xabarni oʻqiydi va soʻrovlarga javob beradi. Salomlashish, minnatdorchilik va odamlar orasidagi suhbatlarga javob berilmaydi. Har doim javob olish uchun raqamni eslatib oʻting.",
  "connector.whatsapp.addContact": "Kontakt qoʻshish",
  "connector.whatsapp.addGroup": "Guruh qoʻshish",
  "connector.whatsapp.contactTitle": "Kontakt qoʻshish",
  "connector.whatsapp.contactDescription": "Bu kishi WhatsApp dan agentlaringizga vazifa bera oladi.",
  "connector.whatsapp.contactName": "Ism",
  "connector.whatsapp.contactNameDescription": "Ixtiyoriy. Boʻsh qoldirilsa, roʻyxatda telefon raqami koʻrinadi.",
  "connector.whatsapp.add": "Qoʻshish",
  "connector.whatsapp.groupTitle": "Guruh qoʻshish",
  "connector.whatsapp.groupDescription":
    "Bu guruhdagi odamlar raqamni eslatib oʻtganda yoki uning xabarlariga javob yozganda agentlaringizga vazifa bera oladi.",
  "connector.whatsapp.groupSearch": "Guruhlarni qidirish",
  "connector.whatsapp.groupsLoading": "Guruhlar oʻqilmoqda…",
  "connector.whatsapp.groupsLoadFailed": "OpenBot guruhlarni oʻqiy olmadi",
  "connector.whatsapp.groupsEmpty": "Bu raqam hech bir guruhda emas.",
  "connector.whatsapp.groupsNoMatch": "Bu nomdagi guruh yoʻq.",
  "connector.whatsapp.groupAdded": "Qoʻshildi",
  "connector.whatsapp.requestsTitle": "{number} uchun soʻrovlar",
  "connector.whatsapp.requestsDescription":
    "Bu odamlar raqamga yozishdi va kod olishdi. Kishi sizga aynan shu kodni aytgandagina tasdiqlang. Soʻrovni rad etsangiz, u yangi kod olish uchun qayta yozishi mumkin.",
  "connector.whatsapp.requestsEmpty": "Soʻrovlar yoʻq.",
  "connector.whatsapp.requestDetail": "Kod {code} · {number}",
  "connector.whatsapp.approve": "Tasdiqlash",
  "connector.whatsapp.deny": "Rad etish",
  "connector.whatsapp.deniedToast": "{name} soʻrovi rad etildi",
  "connector.whatsapp.deniedToastDetail": "Agar bu kishi qayta yozsa, bu yerda yangi soʻrov koʻrinadi.",
  "connector.onePassword.title": "1Password",
  "connector.onePassword.description":
    "Agentlar OpenBot brauzeridagi saytlarga kira olishi uchun xizmat hisobi orqali maxsus 1Password omborini OpenBot bilan ulashing.",
  "connector.onePassword.howItWorks":
    "Ulanish 1Password hisobingizda “Shared with OpenBot” omborini va faqat shu omborni oʻqiy oladigan xizmat hisobini sozlaydi. OpenBot saqlangan kirish maʼlumotlarini bu kompyuterdagi brauzerida toʻldiradi, shuning uchun faqat oʻsha omborga koʻchirgan elementlaringizgina ulashiladi. Agentlar hech qachon parolni koʻrmaydi.",
  "connector.onePassword.connect": "1Password ni ulash",
  "connector.onePassword.setupTitle": "Sozlash",
  "connector.onePassword.stepCliTitle": "1Password CLI ni oʻrnatish",
  "connector.onePassword.stepCliChecking": "Bu kompyuterda 1Password CLI qidirilmoqda",
  "connector.onePassword.stepCliInstalling": "1Password dan 1Password CLI yuklab olinmoqda",
  "connector.onePassword.stepCliReady": "{version} versiyasi oʻrnatilgan.",
  "connector.onePassword.stepCliMissing":
    "OpenBot uni 1Password dan oʻz jildiga yuklab oladi. Administrator paroli talab qilinmaydi.",
  "connector.onePassword.stepCliManual":
    "OpenBot uni bu kompyuterga oʻrnata olmaydi. Uni 1Password dan oʻrnating, soʻng bu sahifaga qayting.",
  "connector.onePassword.installCli": "Oʻrnatish",
  "connector.onePassword.stepAppTitle": "CLI integratsiyasini yoqish",
  "connector.onePassword.stepAppDescription":
    "1Password ilovasida Settings > Developer boʻlimini oching va “Integrate with 1Password CLI” ni yoqing.",
  "connector.onePassword.stepAppReady": "1Password ilovasi CLI ga umumiy omborni yaratishga ruxsat beradi.",
  "connector.onePassword.openApp": "1Password ni ochish",
  "connector.onePassword.openAppFailed": "OpenBot 1Password ni ocha olmadi.",
  "connector.onePassword.checkAgain": "Qayta tekshirish",
  "connector.onePassword.stepVaultTitle": "Umumiy omborni yaratish",
  "connector.onePassword.stepVaultDescription":
    "OpenBot “Shared with OpenBot” omborini va faqat uni oʻqiy oladigan xizmat hisobini yaratadi. 1Password sizdan tasdiqlashni soʻraydi.",
  "connector.onePassword.useTokenDescription":
    "Bu qadamlar oʻrniga 1Password.com dan olingan xizmat hisobi tokenini joylashtiring.",
  "connector.onePassword.useTokenAction": "Tokendan foydalanish",
  "connector.onePassword.tokenLabel": "Xizmat hisobi tokeni",
  "connector.onePassword.tokenPlaceholder": "ops_…",
  "connector.onePassword.connectWithToken": "Ulash",
  "connector.onePassword.approveInApp": "1Password ilovasida soʻrovni tasdiqlang",
  "connector.onePassword.cancel": "Bekor qilish",
  "connector.onePassword.chooseAccountTitle": "Hisob tanlang",
  "connector.onePassword.chooseAccountDescription": "OpenBot umumiy omborni siz tanlagan hisobda yaratadi.",
  "connector.onePassword.useAccount": "Shu hisobdan foydalanish",
  "connector.onePassword.vaultTitle": "Umumiy ombor",
  "connector.onePassword.vaultDescription":
    "Agentlar u bilan kira olishi uchun 1Password da kirish maʼlumotini ushbu omborga koʻchiring. Toʻxtatish uchun uni olib tashlang.",
  "connector.onePassword.loginsLoading": "1Password dan kirish maʼlumotlari oʻqilmoqda",
  "connector.onePassword.loginCount": { one: "{count} ta login", other: "{count} ta login" },
  "connector.onePassword.disconnect": "Uzish",
  "connector.onePassword.disconnectTitle": "1Password ni uzish",
  "connector.onePassword.disconnectSummary":
    "OpenBot tokenni unutadi. Ombor va xizmat hisobi 1Password da saqlanib qoladi; agar kerak boʻlmasa, ularni oʻsha yerda oʻchiring.",
  "connector.onePassword.actionFailed": "OpenBot 1Password ulanishini oʻzgartira olmadi.",
  "connector.onePassword.statusConnected": "Ulangan",
  "connector.onePassword.statusConnecting": "Ulanmoqda",
  "connector.onePassword.descriptionHost":
    "{host} xostidagi agentlar uning brauzeridagi saytlarga kira olishi uchun xizmat hisobi orqali maxsus 1Password omborini {host} xostidagi OpenBot bilan ulashing.",
  "connector.onePassword.howItWorksHost":
    "{host} xizmat hisobi tokeni bilan ulanadi. 1Password.com da faqat OpenBot bilan ulashadigan omboringizni oʻqiy oladigan xizmat hisobi yarating, soʻng uning tokenini shu yerga joylashtiring. {host} tokenni tekshiradi va saqlaydi; bu kompyuter uni saqlamaydi. Agentlar hech qachon parolni koʻrmaydi.",
  "connector.onePassword.disconnectSummaryHost":
    "{host} tokenni unutadi. Ombor va xizmat hisobi 1Password da saqlanib qoladi; agar kerak boʻlmasa, ularni oʻsha yerda oʻchiring.",
  "connector.bitwarden.title": "Bitwarden",
  "connector.bitwarden.description": "Brauzer kirish maʼlumotlarini Bitwarden dan toʻldiring.",
  "connector.bitwarden.setup":
    "Bitwarden CLI ni oʻrnating va bw login orqali kiring. Shared with OpenBot nomli jild yarating va unga faqat agentlar foydalanishi mumkin boʻlgan kirish maʼlumotlarini joylashtiring. bw unlock --raw buyrugʻini ishga tushiring va seans kalitini quyida joylashtiring. Asosiy parolingizni joylashtirmang.",
  "connector.bitwarden.scope":
    "Bu kompyuterdagi barcha agentlar Shared with OpenBot ichidagi mos kirish maʼlumotlaridan foydalanishi mumkin. OpenBot aniq HTTPS manzillaridan foydalanadi. U asosiy parol soʻrovi yoki maxsus URI moslik qoidasini talab qiladigan elementlardan foydalanmaydi.",
  "connector.bitwarden.session":
    "Seans kaliti xotirada saqlanadi. Ombordan 8 soat foydalanilmagandan soʻng yoki OpenBot yopilgandan keyin qayta ulang. Uzish OpenBot ruxsatini toʻxtatadi; boshqa Bitwarden mijozlarini qulflamaydi.",
  "connector.bitwarden.sessionKey": "Bitwarden seans kaliti",
  "connector.bitwarden.connect": "Bitwarden ni ulash",
  "connector.bitwarden.disconnect": "Bitwarden ni uzish",
  "connector.bitwarden.disconnectAction": "Uzish",
  "connector.bitwarden.disconnectSummary":
    "OpenBot seans kalitini unutadi. Agentlar endi Bitwarden dan kirish maʼlumotlarini toʻldira olmaydi. Boshqa Bitwarden mijozlari qulfsiz qoladi.",
  "connector.bitwarden.disconnectSummaryHost":
    "{host} API kaliti va asosiy parolni oʻchiradi. {host} xostidagi agentlar endi Bitwarden dan kirish maʼlumotlarini toʻldira olmaydi.",
  "connector.bitwarden.connected": "Ulangan",
  "connector.bitwarden.actionFailed": "OpenBot Bitwarden ulanishini oʻzgartira olmadi.",
  "connector.bitwarden.descriptionHost":
    "{host} xostida brauzer kirish maʼlumotlarini Bitwarden yoki Vaultwarden dan toʻldiring.",
  "connector.bitwarden.setupHost":
    "{host} oʻzining Bitwarden CLI orqali kiradi. Omboringizda Shared with OpenBot nomli jild yarating va unga faqat agentlar foydalanishi mumkin boʻlgan kirish maʼlumotlarini joylashtiring. Veb omborda Settings › Security › Keys boʻlimini oching va API kalitingizni koʻring. Quyida server manzili, client_id, client_secret va asosiy parolingizni kiriting.",
  "connector.bitwarden.scopeHost":
    "{host} xostidagi barcha agentlar Shared with OpenBot ichidagi mos kirish maʼlumotlaridan foydalanishi mumkin. OpenBot aniq HTTPS manzillaridan foydalanadi. U asosiy parol soʻrovi yoki maxsus URI moslik qoidasini talab qiladigan elementlardan foydalanmaydi.",
  "connector.bitwarden.sessionHost":
    "{host} qayta ishga tushirishdan soʻng yana qulfdan chiqara olishi uchun API kaliti va asosiy parolni shifrlangan holda saqlaydi. Bu kompyuter ularni saqlamaydi. Uzish ularni {host} xostidan oʻchiradi. {host} server manziliga HTTPS orqali ulana olishi kerak.",
  "connector.bitwarden.serverUrl": "Server manzili",
  "connector.bitwarden.folderTitle": "Umumiy jild",
  "connector.bitwarden.folderDescription":
    "Agentlar u bilan kira olishi uchun Bitwarden da kirish maʼlumotini ushbu jildga koʻchiring. Toʻxtatish uchun uni olib tashlang.",
  "connector.bitwarden.folderName": "Shared with OpenBot",
  "connector.bitwarden.folderKind": "Bitwarden dagi jild",
  "connector.bitwarden.clientId": "API kaliti client_id",
  "connector.bitwarden.clientSecret": "API kaliti client_secret",
  "connector.bitwarden.masterPassword": "Asosiy parol",
  "connector.bitwarden.connecting": "Ulanmoqda",
  "connector.protonPass.title": "Proton Pass",
  "connector.protonPass.description":
    "Agentlarga umumiy Proton Pass omboridagi kirish maʼlumotlari bilan saytlarga kirishga ruxsat bering.",
  "connector.protonPass.descriptionHost":
    "{host} xostidagi agentlarga umumiy Proton Pass omboridagi kirish maʼlumotlari bilan saytlarga kirishga ruxsat bering.",
  "connector.protonPass.connect": "Ulash",
  "connector.protonPass.moreWays": "Ulashning boshqa usullari",
  "connector.protonPass.useKey": "Kirish kalitidan foydalanish",
  "connector.protonPass.keyLabel": "Kirish kaliti",
  "connector.protonPass.keyPlaceholder": "pst_…",
  "connector.protonPass.setupTitle": "Sozlash",
  "connector.protonPass.setupDescription":
    "Ulash brauzeringizda Proton kirish sahifasini ochadi. Soʻng OpenBot umumiy omborni yaratadi va uning uchun faqat oʻqish kalitini saqlaydi.",
  "connector.protonPass.setupDescriptionHost":
    "Ulash brauzeringizda Proton kirish sahifasini ochadi. Soʻng {host} umumiy omborni yaratadi va uning uchun faqat oʻqish kalitini saqlaydi.",
  "connector.protonPass.vaultName": "Shared with OpenBot",
  "connector.protonPass.vaultSetup":
    "Ulanganingizda OpenBot bu omborni yaratadi. Ulashish uchun kirish maʼlumotlarini unga koʻchiring.",
  "connector.protonPass.showSteps": "Qadamlarni koʻrsatish",
  "connector.protonPass.stepsLabel": "Ulash qadamlari",
  "connector.protonPass.stepSignIn": "Kirish",
  "connector.protonPass.stepVault": "Umumiy omborni yaratish",
  "connector.protonPass.stepDone": "Tayyor",
  "connector.protonPass.signInTitle": "Proton hisobiga kirish",
  "connector.protonPass.signInStarting": "OpenBot kirishni boshlamoqda. Brauzeringizda Proton sahifasi ochiladi.",
  "connector.protonPass.signInDescription":
    "Kirish sahifasi brauzeringizda ochildi. Proton parolingiz va ikkinchi bosqich tasdiqlashini soʻraydi.",
  "connector.protonPass.signInDescriptionHost":
    "{host} uchun kirish sahifasi brauzeringizda ochildi. Proton parolingiz va ikkinchi bosqich tasdiqlashini soʻraydi.",
  "connector.protonPass.extraPasswordDescription": "Proton Pass qoʻshimcha parolingizni soʻramoqda.",
  "connector.protonPass.extraPasswordWrong": "Qoʻshimcha parol notoʻgʻri. Uni qayta kiriting.",
  "connector.protonPass.extraPasswordLabel": "Qoʻshimcha parol",
  "connector.protonPass.continue": "Davom etish",
  "connector.protonPass.setupStepTitle": "Umumiy ombor yaratilmoqda",
  "connector.protonPass.setupStepDescription":
    "OpenBot “{vault}” omborini va uning uchun faqat oʻqish kalitini yaratmoqda. Soʻng u Proton seansingizdan chiqadi.",
  "connector.protonPass.doneTitle": "Proton Pass ulandi",
  "connector.protonPass.doneDescription":
    "Agentlar ular bilan kira olishi uchun kirish maʼlumotlarini “{vault}” omboriga koʻchiring.",
  "connector.protonPass.failedTitle": "Proton Pass ulanmadi",
  "connector.protonPass.copyLink": "Havolani nusxalash",
  "connector.protonPass.linkCopied": "Nusxalandi",
  "connector.protonPass.openAgain": "Qayta ochish",
  "connector.protonPass.done": "Tayyor",
  "connector.protonPass.close": "Yopish",
  "connector.protonPass.statusConnecting": "Ulanmoqda",
  "connector.protonPass.statusConnected": "Ulangan",
  "connector.protonPass.statusExpired": "Kalit muddati tugagan",
  "connector.protonPass.expiredTitle": "Proton Pass kalitining muddati tugadi",
  "connector.protonPass.expiredDescription":
    "Qayta kirmaguningizcha agentlar ulashilgan kirish maʼlumotlaringiz bilan kira olmaydi.",
  "connector.protonPass.reconnect": "Qayta ulash",
  "connector.protonPass.planTitle": "Proton Pass uchun Pass Plus tarif rejasi kerak",
  "connector.protonPass.planDescription":
    "Proton Pass CLI uchun Pass Plus kiritilgan Proton tarifi kerak. Mail Plus kabi boshqa pullik tariflar uni oʻz ichiga olmaydi. Tarifingizni oʻzgartiring, soʻng qayta ulang.",
  "connector.protonPass.vaultTitle": "Umumiy ombor",
  "connector.protonPass.vaultDescription":
    "Agentlar bu ombordagi kirish maʼlumotlari bilan kira oladi. Ulashish uchun kirish maʼlumotini unga koʻchiring.",
  "connector.protonPass.loginCount": { one: "{count} ta login", other: "{count} ta login" },
  "connector.protonPass.loginsLoading": "Loginlar sanalmoqda…",
  "connector.protonPass.keyExpires": "Faqat oʻqish. Muddati {date} da tugaydi.",
  "connector.protonPass.keyExpired": "Faqat oʻqish. Muddati {date} da tugagan.",
  "connector.protonPass.keyNoExpiry": "Faqat oʻqish. Muddati cheklanmagan.",
  "connector.protonPass.disconnectTitle": "Proton Pass ni uzish",
  "connector.protonPass.disconnectSummary":
    "OpenBot bu kompyuterdagi kirish kalitini oʻchiradi. Ombor va uning kirish maʼlumotlari Proton hisobingizda saqlanib qoladi.",
  "connector.protonPass.disconnectSummaryHost":
    "OpenBot {host} xostidagi kirish kalitini oʻchiradi. Ombor va uning kirish maʼlumotlari Proton hisobingizda saqlanib qoladi.",
  "connector.protonPass.disconnect": "Uzish",
  "connector.protonPass.actionFailed": "OpenBot Proton Pass ulanishini oʻzgartira olmadi.",
} as const satisfies PartialTranslation<typeof source>;
