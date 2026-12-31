import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/connector";

export const messages = {
  "error.connector.githubUnavailable": "OpenBotning ushbu yigʻmasida GitHub App yoʻq.",
  "error.connector.githubDenied": "GitHub orqali kirish rad etildi.",
  "error.connector.githubCodeExpired": "GitHub kodi muddati tugadi. GitHubni qayta ulang.",
  "error.connector.githubDeviceFlowDisabled": "GitHub App qurilma orqali kirishga ruxsat bermaydi.",
  "error.connector.githubClientUnknown": "GitHub ushbu GitHub Appning Client ID qiymatini tanimadi.",
  "error.connector.githubUnexpected": "GitHub kutilmagan javob yubordi: {detail}",
  "error.connector.githubUnreachable": "OpenBot GitHubga ulana olmadi: {detail}",
  "error.connector.githubOffline":
    "OpenBot GitHubga ulana olmadi. OpenBot ishlayotgan kompyuter yoki serverning internet aloqasi va DNS sozlamalarini tekshiring, soʻng qayta urinib koʻring.",
  "error.connector.githubExpired": "GitHub ulanishi muddati tugadi. GitHubni qayta ulang.",
  "error.connector.githubTooManyAccounts":
    "OpenBot koʻpi bilan {limit} ta GitHub hisobini ulashi mumkin. Avval bitta hisobni oʻchiring.",
  "error.connector.githubFileUnreadable": "GitHub ulanish faylini oʻqib boʻlmadi.",
  "error.connector.githubFileTooLarge": "GitHub ulanish fayli juda katta.",
  "error.connector.linkDenied": "Link orqali kirish rad etildi.",
  "error.connector.linkCodeExpired": "Link orqali kirish muddati tugadi. Linkni qayta ulang.",
  "error.connector.linkUnexpected": "Link kutilmagan javob yubordi: {detail}",
  "error.connector.linkUnreachable": "OpenBot Linkka ulana olmadi: {detail}",
  "error.connector.linkExpired": "Link ulanishi muddati tugadi. Linkni qayta ulang.",
  "error.connector.linkNotConnected": "Link ulanmagan. Uni Server sozlamalari > Ombor > Kartalar boʻlimida ulang.",
  "error.connector.linkNoCard": "Link hisobida karta yoʻq. Linkda karta qoʻshing.",
  "error.connector.linkFileUnreadable": "Link ulanish faylini oʻqib boʻlmadi.",
  "error.connector.linkFileTooLarge": "Link ulanish fayli juda katta.",
  "error.connector.nearSignIn": "Kriptohamyondan foydalanish uchun OpenBotga kiring.",
  "error.connector.nearServiceUnavailable": "Kriptohamyon xizmati mavjud emas. Keyinroq qayta urinib koʻring.",
  "error.connector.nearWalletNotFound": "Bu hamyon ushbu OpenBot hisobi yoki serveriga tegishli emas.",
  "error.connector.nearWalletLimit": "Bugun juda koʻp yangi hamyon yaratildi. Ertaga qayta urinib koʻring.",
  "error.connector.nearProviderBusy":
    "NEAR Intents hozir javob bermayapti. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.connector.nearNoWallet":
    "Kriptohamyon sozlanmagan. Uni Server sozlamalari > Ombor > Kripto boʻlimida sozlang.",
  "error.connector.nearWalletExists": "Kriptohamyon allaqachon sozlangan.",
  "error.connector.nearFrozen":
    "Kriptohamyondan toʻlovlar toʻxtatib qoʻyilgan. Ularni Server sozlamalari > Ombor > Kripto boʻlimida davom ettiring.",
  "error.connector.nearAgentNotAllowed":
    "Bu agent kriptohamyondan toʻlov qila olmaydi. Uni Server sozlamalari > Ombor > Kripto boʻlimida yoqing.",
  "error.connector.nearGrantExpired":
    "OpenBotda kriptohamyon uchun toʻlov ruxsati yoʻq. Uni Server sozlamalari > Ombor > Kripto boʻlimida yangilang.",
  "error.connector.nearUnknownAsset": "Kriptohamyonda {asset} aktivi yoʻq.",
  "error.connector.nearAmountInvalid": "{amount} — {asset} uchun yaroqli miqdor emas.",
  "error.connector.nearRecipientInvalid": "{recipient} — NEAR hisobi yoki chain:address manzili emas.",
  "error.connector.nearRefused": "NEAR Intents Agent API soʻrovni rad etdi: {detail}",
  "error.connector.nearUnexpected": "NEAR Intents Agent API kutilmagan javob yubordi: {detail}",
  "error.connector.nearUnreachable": "OpenBot NEAR Intents Agent API ga ulana olmadi: {detail}",
  "error.connector.nearFileUnreadable": "Kriptohamyon faylini oʻqib boʻlmadi.",
  "error.connector.nearFileTooLarge": "Kriptohamyon fayli juda katta.",
  "error.connector.nearSigningCanceled": "Imzolash bekor qilindi.",
  "error.connector.nearSigningExpired": "Imzo oʻz vaqtida yetib kelmadi. Qayta urinib koʻring.",
  "error.connector.nearSigningInvalid": "Brauzerdan olingan imzo yaroqsiz.",
  "error.connector.nearSigningBusy": "Brauzerda boshqa imzo kutilmoqda. Avval uni yakunlang yoki bekor qiling.",
  "error.connector.nearPolicyCooldown": "Hamyon qoidalarini {time} da qayta oʻzgartirishingiz mumkin.",
  "error.connector.nearPolicyPending":
    "Qoidani oʻzgartirish yakunlanmadi. Bir necha daqiqadan soʻng qayta urinib koʻring.",
  "error.connector.nearDeclined": "Ega toʻlovni rad etdi.",
  "error.connector.nearUncertain":
    "OpenBot toʻlov yuborilgan-yuborilmaganini bilmaydi. Qayta toʻlamang. Ega hamyon tarixini tekshirishi mumkin.",
  "error.connector.nearPaymentFailed": "Toʻlov amalga oshmadi: {detail}",
  "error.connector.nearPaymentUnknown": "Bu toʻlov endi javob kutmayapti.",
  "error.connector.nearRuleFull": "Bitta toʻlov qoidasida koʻpi bilan {limit} ta qabul qiluvchi boʻlishi mumkin.",
  "error.connector.nearRulesFull": "Hamyonda koʻpi bilan {limit} ta toʻlov qoidasi boʻlishi mumkin.",
  "error.connector.onePasswordCliMissing":
    "OpenBot 1Password CLI dasturini topa olmadi. Uni oʻrnating va 1Password ilovasida integratsiyani yoqing yoki xizmat hisobi tokenidan foydalaning.",
  "error.connector.onePasswordCliInstallFailed":
    "OpenBot 1Password CLI dasturini oʻrnata olmadi. Internet aloqasini tekshiring va qayta urinib koʻring.",
  "error.connector.onePasswordCliSignedOut":
    "1Password CLI hisobga kirmagan. 1Password ilovasida uning integratsiyasini yoqing va qayta ulang.",
  "error.connector.onePasswordAppUnreachable":
    "OpenBot 1Password ilovasiga ulana olmadi. 1Password ilovasini oching va qulfini oching. Sozlamalar > Developer boʻlimida “Integrate with 1Password CLI” yoqilganiga ishonch hosil qiling. Soʻng qayta urinib koʻring.",
  "error.connector.onePasswordCliFailed": "1Password CLI xatoga uchradi: {detail}",
  "error.connector.onePasswordCliForbidden":
    "1Password hisobingiz umumiy ombor yoki xizmat hisobi yaratishga ruxsat bermaydi. Hisob egasi yoki maʼmuridan ushbu ruxsatni soʻrang yoki xizmat hisobi tokenini olib, “Tokendan foydalanish” tugmasini bosing.",
  "error.connector.onePasswordUnexpected": "1Password kutilmagan javob yubordi: {detail}",
  "error.connector.onePasswordTokenRejected": "1Password xizmat hisobi tokenini qabul qilmadi.",
  "error.connector.onePasswordUnreachable":
    "OpenBot 1Passwordga ulana olmadi. Internet aloqasini tekshiring va qayta urinib koʻring.",
  "error.connector.onePasswordRateLimited":
    "1Password juda koʻp soʻrov qabul qildi. Bir necha daqiqa kuting, soʻng qayta urinib koʻring.",
  "error.connector.onePasswordRequestLimit":
    "1Password xizmat hisoblaridan juda koʻp soʻrov qabul qildi. 1 soatdan soʻng qayta urinib koʻring. Agar xato davom etsa, 1Password hisobingiz kunlik limitga yetgan: 24 soatdan soʻng qayta urinib koʻring. Hisobingizdagi barcha xizmat hisoblari ushbu limitga kiradi.",
  "error.connector.onePasswordNoVault":
    "Xizmat hisobi omborni oʻqiy olmaydi. Unga omborga kirish ruxsatini bering va qayta urinib koʻring.",
  "error.connector.onePasswordReadFailed":
    "OpenBot 1Passworddagi loginlaringizni oʻqiy olmadi. 1Passwordni uzing va qayta ulang.",
  "error.connector.onePasswordFileUnreadable": "1Password ulanish faylini oʻqib boʻlmadi.",
  "error.connector.onePasswordFileTooLarge": "1Password ulanish fayli juda katta.",
  "error.connector.bitwardenFailed":
    "Bitwardenni oʻqib boʻlmadi. bw CLI dasturini oʻrnating, kiring, qulfini oching va Shared with OpenBot nomli bitta jild yarating. Yangi seans kaliti bilan ulang.",
  "error.connector.bitwardenCliMissing":
    "OpenBot Bitwarden CLI dasturini topa olmadi. bw dasturini oʻrnating, yangi terminalda ishlashini tekshiring va qayta ulang.",
  "error.connector.bitwardenFolderMissing":
    "Bitwardenda Shared with OpenBot nomli aniq bitta jild boʻlishi kerak. Uni yarating yoki ortiqchasini oʻchiring, soʻng qayta ulang.",
  "error.connector.bitwardenHostInput":
    "HTTPS server manzilini, API kalitining client_id va client_secret qiymatlarini hamda asosiy parolni kiriting.",
  "error.connector.bitwardenHostFailed":
    "Ushbu serverda Bitwardenni ochib boʻlmadi. Server manzili, API kaliti va asosiy parolni tekshiring hamda Shared with OpenBot nomli bitta jild borligiga ishonch hosil qiling. Soʻng qayta ulang.",
  "error.connector.bitwardenHostSignInFailed":
    "Ushbu serverda Bitwardenga kirib boʻlmadi. Server manzili va API kalitini tekshiring, soʻng qayta ulang.",
  "error.connector.bitwardenHostUnlockFailed":
    "Ushbu serverda Bitwarden qulfini ochib boʻlmadi. Asosiy parolni tekshiring, soʻng qayta ulang.",
  "error.connector.bitwardenCliInstallFailed":
    "Ushbu serverda Bitwarden CLI dasturini oʻrnatib boʻlmadi. Uning tarmoq aloqasini tekshiring, soʻng qayta ulang.",
  "error.connector.bitwardenCliCannotStart":
    "Ushbu serverda Bitwarden CLI ishga tushmadi. Qayta ulang. Agar baribir ishga tushmasa, Yordam > Muammo haqida xabar berish bandini tanlang.",
  "error.connector.bitwardenCliOutdated":
    "Bitwarden ushbu serverdagi Bitwarden CLI juda eski boʻlgani uchun uni rad etdi. Ushbu serverda OpenBotni yangilang, soʻng qayta ulang. Agar bw dasturini bu serverga oʻzingiz oʻrnatgan boʻlsangiz, uni ham yangilang.",
  "error.connector.bitwardenFileUnreadable": "Bitwarden ulanish faylini oʻqib boʻlmadi.",
  "error.connector.passwordManagerUnknown": "OpenBot bu parol menejerini tanimaydi.",
  "error.connector.passwordManagerMethod": "Bu parol menejerini ushbu usulda ulab boʻlmaydi.",
  "error.connector.passwordManagerNoSignIn": "Hech qanday kirish sahifasi ochiq emas. Qayta ulang.",
  "error.connector.protonPassFailed": "Proton Passni ulab boʻlmadi. Qayta ulang.",
  "error.connector.protonPassCliInstallFailed":
    "Proton Pass CLI dasturini oʻrnatib boʻlmadi. Tarmoq aloqasini tekshiring, soʻng qayta ulang.",
  "error.connector.protonPassPlan":
    "Proton tarifingiz Proton Pass CLI ga ruxsat bermaydi. Tarifni oʻzgartiring, soʻng qayta ulang.",
  "error.connector.protonPassPlanMissing":
    "Proton tarifingizga Proton Pass CLI kirmaydi. Buning uchun Pass Plus kiradigan Proton tarifi kerak. Tarifni oʻzgartiring, soʻng qayta ulang.",
  "error.connector.protonPassExpired": "Proton Passga kirish muddati tugadi. Qayta ulang.",
  "error.connector.protonPassKeyInvalid": "pst_ bilan boshlanadigan Proton Pass kirish kalitini kiriting.",
  "error.connector.protonPassExtraPassword": "Qoʻshimcha parol notoʻgʻri. Uni qayta kiriting.",
  "error.connector.protonPassExtraPasswordNotAsked": "Proton Pass qoʻshimcha parol soʻramadi.",
  "error.connector.protonPassFileUnreadable": "Proton Pass ulanish faylini oʻqib boʻlmadi.",
  "error.connector.protonPassSignInTimeout": "Proton orqali kirish juda uzoq davom etdi. Qayta ulang.",
  "error.connector.protonPassSetupFailed":
    "Proton Passda Shared with OpenBot omborini yoki uning kirish kalitini yaratib boʻlmadi. Qayta ulang.",
} as const satisfies PartialTranslation<typeof source>;
