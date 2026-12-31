import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/workflow";

export const messages = {
  "error.workflow.missing": "Bu ish jarayoni endi mavjud emas.",
  "error.workflow.versionMissing": "Ish jarayonining bu versiyasi endi mavjud emas.",
  "error.workflow.annotation": "Matn, eslatmalar va shakllarda ulanishlar boʻlishi mumkin emas.",
  "error.workflow.port": "Qadam ushbu turdagi kirish maʼlumotini qabul qila olmaydi.",
  "error.workflow.unknownValue":
    "Ushbu OpenBot qadam sozlamalaridan birini tanimaydi. OpenBot dasturini yangilang, soʻng qayta urinib koʻring.",
  "error.workflow.branch": "Faqat shart qadamida ha va yoʻq ulanishlari boʻlishi mumkin.",
  "error.workflow.conditionBranch": "Shartdan chiqadigan har bir ulanish ha yoki yoʻq boʻlishi kerak.",
  "error.workflow.duplicateEdge": "Ushbu ikki qadam orasida bu ulanish allaqachon mavjud.",
  "error.workflow.serverTooOld":
    "Ushbu server ish jarayonlarini qoʻllab-quvvatlamaydi. Uni ishlatayotgan kompyuterda OpenBot dasturini yangilang.",
  "error.workflow.newerSteps":
    "Ushbu ish jarayonida yangiroq OpenBot qadamlari mavjud. Uni oʻzgartirish uchun OpenBot dasturini yangilang.",
  "error.workflow.nodeUnsupported":
    "OpenBot dasturining ushbu versiyasi hali rasm, fayl va xabar qadamlarini bajara olmaydi.",
  "error.workflow.approvalAlone":
    "Tasdiqlash qadami alohida ishga tushmaydi. Ish jarayonini ishga tushiring yoki uni shu qadamdan boshlang.",
  "error.workflow.interrupted": "Bu qadam bajarilayotganda OpenBot toʻxtadi. Uni qayta ishga tushiring.",
  "error.workflow.agentMissing": "Ushbu qadam uchun agent tanlang.",
  "error.workflow.handoffFailed": "OpenBot ushbu qadamni uning agentiga yubora olmadi.",
  "error.workflow.agentStepEnded": "Agent javob berishidan oldin ushbu qadam uchun uning xabari oʻchirildi.",
  "error.workflow.agentStepStopped":
    "Agent ushbu qadamga javob berishidan oldin toʻxtadi. Qadamni qayta ishga tushiring.",
  "error.workflow.questionClosed":
    "Ushbu qadam savoliga hech kim javob berishidan oldin u yopildi. Qadamni qayta ishga tushiring.",
  "error.workflow.conditionUnclear": "Model ha yoki yoʻq deb javob bermadi.",
  "error.workflow.answerInvalid":
    "Javobda ushbu qadam soʻragan maydonlar yoʻq: {fields}. Qadamni qayta ishga tushiring.",
  "error.workflow.answerSetup":
    "Ushbu ish jarayonining javob maydonlarida xatolik bor: {fields}. Ish jarayonini tuzating, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.answerSourceEnded":
    "Ushbu maydonlarda qiymat yoʻq, chunki ularni beruvchi qadam tugamagan: {fields}. Avval oʻsha qadamni qayta ishga tushiring.",
  "error.workflow.runInputInvalid":
    "Ishga tushirish kirish maʼlumoti triggerning javob maydonlariga mos kelmaydi: {fields}. Shu maydonlarga ega bitta JSON obyektini yuboring.",
  "error.workflow.sourceNotDone":
    "Bundan oldingi qadam oxirgi marta ishga tushirilganda xato bergan yoki toʻxtagan. Avval oʻsha qadamni qayta ishga tushiring.",
  "error.workflow.checkInvalid": "Ushbu qadam tekshiruvi yaroqsiz. Uni tuzating, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.modelFailed": "Model javob bera olmadi. Qadamni qayta ishga tushiring.",
  "error.workflow.modelNoAnswer":
    "Model yaroqli javob bermadi. Boshqa model tanlang yoki qadamni qayta ishga tushiring.",
  "error.workflow.modelStopped":
    "Model javob berishidan oldin toʻxtadi. Qadamni qayta ishga tushiring yoki boshqa model tanlang.",
  "error.workflow.modelTimedOut":
    "Model oʻz vaqtida javob bermadi. Ushbu qadam uchun pastroq daraja yoki tezroq model tanlang, soʻng uni qayta ishga tushiring.",
  "error.workflow.modelToolUse":
    "Model vositadan foydalanishga urindi, ammo ushbu qadam faqat matn bilan javob bera oladi. Qadamni qayta ishga tushiring yoki uning uchun boshqa model tanlang.",
  "error.workflow.modelImageUnsupported":
    "Ushbu qadam modeli rasmlarni oʻqiy olmaydi. Oʻqiy oladigan modelni tanlang yoki rasm ulanishini oʻchiring.",
  "error.workflow.modelImageType":
    "Model qadami faqat PNG, JPEG, GIF va WebP rasmlarini oʻqiy oladi. Shu turlardan biridagi rasmni ulang.",
  "error.workflow.modelUnavailable": "Ushbu qadam modeli mavjud emas. Ushbu qadam uchun boshqa model tanlang.",
  "error.workflow.providerNoSteps":
    "{provider} ish jarayoni qadamlarini bajara olmaydi. Ushbu qadam uchun boshqa provayder modelini tanlang.",
  "error.workflow.providerBusy": "Provayder band. Bir necha daqiqa kuting, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.providerOffline":
    "OpenBot provayderga ulana olmadi. Internet aloqasini tekshiring, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.providerBilling":
    "Hisobda kreditlar yoʻq yoki uning tarifi ushbu modelni oʻz ichiga olmaydi. Tarifni tekshiring yoki boshqa model tanlang.",
  "error.workflow.modelRefused": "Provayder ushbu hisob uchun bu modelga ruxsat bermaydi. Boshqa model tanlang.",
  "error.workflow.modelRefusedReason":
    "Boshqa model tanlang. Provayder ushbu hisob uchun bu modelga ruxsat bermaydi: “{reason}”",
  "error.workflow.contentBlocked":
    "Provayder kirish maʼlumotini blokladi. Kirish maʼlumotini yoki soʻrovni oʻzgartiring, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.inputTooLong":
    "Kirish maʼlumoti ushbu model uchun juda uzun. Uni qisqartiring yoki boshqa model tanlang.",
  "error.workflow.requestRefused": "Provayder ushbu qadamni qabul qilmadi. Boshqa model tanlang.",
  "error.workflow.requestRefusedReason": "Boshqa model tanlang. Provayder ushbu qadamni qabul qilmadi: “{reason}”",
  "error.workflow.providerRefused":
    "Boshqa model tanlang yoki qadamni qayta ishga tushiring. Provayder javobi: “{reason}”",
  "error.workflow.modelBusy": "Boshqa model soʻrovi bajarilmoqda. Qadamni birozdan soʻng qayta ishga tushiring.",
  "error.workflow.mediaFailed": "Model rasm yoki video yarata olmadi. Qadamni qayta ishga tushiring.",
  "error.workflow.mediaNotMade": "Model rasm yoki video yaratmadi. Uning javobi: {answer}",
  "error.workflow.pictureMissing": "Rasm endi serverda mavjud emas. Uni qayta yuboring.",
  "error.workflow.pictureType": "PNG, JPEG yoki WebP rasmidan foydalaning.",
  "error.workflow.assetType":
    "PNG, JPEG yoki WebP rasmi, MP4 yoki MOV videosi, yoxud MP3, M4A, WAV, AAC, OGG yoki FLAC audio faylidan foydalaning.",
  "error.workflow.mediaInputMissing": "Oldingi qadamdagi rasm mavjud emas. Oʻsha qadamni qayta ishga tushiring.",
  "error.workflow.mediaEmptyRequest":
    "Tavsif yozing yoki matn yoxud rasm kelishi uchun bundan oldingi qadamlarni ishga tushiring.",
  "error.workflow.mediaInputNotImage":
    "Ushbu qadam faqat rasmlarni qabul qiladi, videolarni emas. Videodan ulanishni oʻchiring.",
  "error.workflow.mediaInputTooLarge":
    "Ushbu qadam uchun rasm juda katta. Har biri koʻpi bilan 7 MB va jami koʻpi bilan 14 MB boʻlgan rasmlardan foydalaning.",
  "error.workflow.mediaInputType":
    "Ushbu model faqat PNG, JPEG va WebP rasmlarini qabul qiladi. Shu turlardan biridagi rasmni ulang.",
  "error.workflow.creditMediaPictureRequired":
    "Ushbu modelga rasm kerak. Ushbu qadamga rasm qadamini ulang, soʻng uni qayta ishga tushiring.",
  "error.workflow.creditMediaPromptRequired":
    "Ushbu modelga tavsif kerak. Uni shu qadamda yozing yoki unga matn qadamini ulang.",
  "error.workflow.mediaInputNotClip":
    "Ushbu kirish faqat video va audio fayllarni qabul qiladi. Fayldan ulanishni oʻchiring.",
  "error.workflow.stepMissing": "Bu qadam endi mavjud emas.",
  "error.workflow.nodeMissing": "Bu qadam ish jarayonida yoʻq.",
  "error.workflow.runMissing": "Bu ishga tushirish endi mavjud emas.",
  "error.workflow.queuedMissing": "Navbatdagi bu hodisa endi mavjud emas.",
  "error.workflow.githubItemBusy":
    "Ushbu masala yoki pull request uchun ishga tushirish hali ham ochiq. Bu hodisa oʻsha ishga tushirish tugagach boshlanadi.",
  "error.workflow.notRetryable": "Faqat xato bergan yoki toʻxtagan qadamni qayta ishga tushirish mumkin.",
  "error.workflow.noDecision": "Bu qadam qaror kutmayapti.",
  "error.workflow.outputPlaceMissing": "Ushbu chiqish uchun xabar yuborish joyini tanlang.",
  "error.workflow.outputChannelMissing": "Ushbu chiqish uchun kanal tanlang.",
  "error.workflow.outputChannelFailed": "OpenBot natijani kanalga joylay olmadi. Qadamni qayta ishga tushiring.",
  "error.workflow.discordNoMessage":
    "Ushbu chiqish ishga tushirishni boshlagan Discord xabariga amal qiladi. Ishga tushirishni Discord eslatmasidan boshlang yoki “Kanalda joylash” bandini tanlang.",
  "error.workflow.slackNoMessage":
    "Ushbu chiqish ishga tushirishni boshlagan Slack xabariga amal qiladi. Ishga tushirishni Slack eslatmasidan boshlang yoki “Kanalda joylash” bandini tanlang.",
  "error.workflow.telegramNoMessage":
    "Ushbu chiqish ishga tushirishni boshlagan Telegram xabariga amal qiladi. Ishga tushirishni Telegram eslatmasidan boshlang yoki “Chatda joylash” bandini tanlang.",
  "error.workflow.emailNoMessage":
    "Ushbu chiqish ishga tushirishni boshlagan elektron xatga javob beradi. Ishga tushirishni ushbu pochta qutisidagi yangi xatdan boshlang yoki “Yangi elektron xat” bandini tanlang.",
  "error.workflow.emailNoRecipient": "“Kimga” maydoniga manzil qoʻshing.",
  "error.workflow.emailNoSubject": "Elektron xat uchun mavzu qoʻshing.",
  "error.workflow.emailMailboxGone": "Ushbu chiqishning pochta qutisi oʻchirilgan. Pochta qutisini qayta tanlang.",
  "error.workflow.emailOff":
    "OpenBot hozir pochta qutisiga ulana olmayapti. Elektron pochta boʻlimida pochta qutisini tekshiring, soʻng qayta urinib koʻring.",
  "error.workflow.emailRefused": "Pochta serveri xatni rad etdi. Manzil va xat hajmini tekshiring.",
  "error.workflow.emailUncertain":
    "Xat yuborish jarayonida toʻxtab qoldi. U yuborilgan boʻlishi mumkin. Qayta urinishdan oldin “Yuborilganlar” jildini tekshiring.",
  "error.workflow.emailSecretDraft":
    "OpenBot xatni yubormadi, chunki unda saqlangan parol yoki kalit bor. Xat “Qoralamalar” jildida oʻsha joy oʻrniga [redacted] yozuvi bilan saqlandi. Qoralamani tekshirib, oʻsha yerdan yuboring.",
  "error.workflow.emailSecretNoDraft":
    "OpenBot xatni yubormadi, chunki unda saqlangan parol yoki kalit bor. OpenBot qoralamani ham saqlay olmadi. Parol yoki kalitni ish jarayonidan oʻchiring, soʻng qayta urinib koʻring.",
  "error.workflow.emailDisabled":
    "Ushbu serverda elektron pochta oʻchirilgan. Ega yoki maʼmur uni server sozlamalarida yoqishi mumkin.",
  "error.workflow.outputConnectionOff":
    "Ushbu chiqishning xabar almashish ulanishi oʻchirilgan yoki oʻchirib tashlangan. Joyni qayta tanlang.",
  "error.workflow.outputNotRunning":
    "Xabar almashish ulanishi hozir ishlamayapti. U ishga tushganda qayta urinib koʻring.",
  "error.workflow.outputRefused": "Ushbu joy xabarni rad etdi. OpenBot u yerga xabar joylay olishini tekshiring.",
  "error.workflow.outputUncertain":
    "Xabar yuborish jarayonida toʻxtab qoldi. Uning bir qismi joylangan boʻlishi mumkin. Qayta urinishdan oldin u yerni tekshiring.",
  "error.workflow.tooLarge":
    "Ushbu ish jarayoni saqlash uchun juda katta. Baʼzi chizmalar yoki uzun matnlarni oʻchiring, soʻng qayta urinib koʻring.",
  "error.workflow.tooLargeToSend":
    "Ushbu ish jarayoni boshqa kompyuterga yuborish uchun juda katta. Uni server ishlayotgan kompyuterda oching.",
  "error.workflow.webhookMissing":
    "Bu qadam webhook triggeri emas. Ish jarayonini saqlang, soʻng qayta urinib koʻring.",
  "error.workflow.githubActionMissing": "Ushbu chiqish GitHub tizimida nima qilishini tanlang.",
  "error.workflow.githubRepositoryMissing": "Ushbu chiqish uchun repozitoriyni tanlang.",
  "error.workflow.githubItemMissing":
    "Ushbu chiqishda masala yoki pull request yoʻq. Ishga tushirishni GitHub hodisasidan boshlang yoki kirish maʼlumotiga raqamni kiriting.",
  "error.workflow.githubItemOtherRepository":
    "GitHub hodisasi {eventRepository} repozitoriysidan kelgan, ammo ushbu chiqish {repository} uchun sozlangan. Repozitoriyni “Trigger bilan bir xil” qilib belgilang yoki kirish maʼlumotiga raqamni kiriting.",
  "error.workflow.githubPullRequestOnly": "Bu amal faqat pull requestlar uchun ishlaydi.",
  "error.workflow.githubTextMissing": "Ushbu chiqishda yuborish uchun matn yoʻq. Uni yozadigan qadamni ulang.",
  "error.workflow.githubEventText":
    "Ushbu chiqish triggerning xom hodisasini yubora olmaydi. Trigger va ushbu chiqish orasiga agent qoʻying.",
  "error.workflow.githubChoiceMissing": "Ushbu chiqish uchun yorliqlarni yoki shaxsni tanlang.",
  "error.workflow.githubChoseNothing": "Model ushbu repozitoriydan birorta ham yorliq yoki shaxsni tanlamadi.",
  "error.workflow.githubNotConnected": "Ushbu ish jarayonini ishlatayotgan kompyuterda GitHub hisobini ulang.",
  "error.workflow.githubNoAccess":
    "OpenBot GitHub App ushbu repozitoriy yoki elementni koʻra olmaydi. GitHub sahifasini ochib, unga ruxsat bering.",
  "error.workflow.githubNoWrite":
    "OpenBot GitHub App ushbu repozitoriyni oʻzgartira olmaydi. GitHub sahifasini ochib, unga ruxsat bering.",
  "error.workflow.githubLocked": "Bu suhbat GitHub tizimida qulflangan.",
  "error.workflow.githubRefused": "GitHub oʻzgarishni rad etdi: {detail}",
  "error.workflow.githubUnreachable": "OpenBot GitHub xizmatiga ulana olmadi. Qadamni qayta ishga tushiring.",
  "error.workflow.githubUncertain":
    "Oʻzgarish yuborish jarayonida toʻxtab qoldi. U GitHub tizimida qoʻllangan boʻlishi mumkin. Qadamni qayta ishga tushirishdan oldin u yerni tekshiring.",
  "error.workflow.githubNoEvent": "GitHub tizimida ushbu trigger ishga tushadigan masala yoki pull request yoʻq.",
  "error.workflow.sunraSignIn": "Sunra modellaridan foydalanish uchun Ilovalar boʻlimida Sunra hisobiga kiring.",
  "error.workflow.sunraNoCredits":
    "Sunra hisobingizda yetarli kreditlar yoʻq. sunra.ai/pricing sahifasida kreditlar qoʻshing, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.sunraNeedsPlan":
    "Ushbu Sunra modeli uchun Sunra tarifi kerak. sunra.ai/pricing sahifasida tarif oling yoki boshqa model tanlang.",
  "error.workflow.sunraTeamInputs":
    "Sunra kirish rasmlaridan faqat Personal hisob bilan foydalanadi. Sunra tizimida Personal hisobingizni tanlang yoki rasm ulanishlarini oʻchiring.",
  "error.workflow.sunraFailed": "Sunra faylni yarata olmadi: {reason}",
  "error.workflow.sunraTimeout":
    "Sunra faylni oʻz vaqtida tugatmadi. Qadamni qayta ishga tushirishdan oldin sunra.ai saytidagi OpenBot loyihasini tekshiring.",
  "error.workflow.higgsfieldSignIn":
    "Higgsfield modellaridan foydalanish uchun Ilovalar boʻlimida Higgsfield hisobiga kiring.",
  "error.workflow.higgsfieldNoCredits":
    "Higgsfield hisobingizda yetarli kreditlar yoʻq. higgsfield.ai/pricing sahifasida kreditlar qoʻshing, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.higgsfieldNeedsPlan":
    "Ushbu Higgsfield modeli uchun Higgsfield tarifi kerak. higgsfield.ai/pricing sahifasida tarif oling yoki boshqa model tanlang.",
  "error.workflow.higgsfieldBlocked":
    "Higgsfield tarkib tekshiruvi toʻxtatgani sababli faylni yaratmadi. Soʻrovni yoki kirish rasmlarini oʻzgartiring, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.higgsfieldFramesWithReferences":
    "Ushbu Higgsfield modeli boshlangʻich yoki yakuniy kadrlarni namuna media bilan birga ishlata olmaydi. Kadrlarni yoki namunalarni oʻchiring, soʻng qadamni qayta ishga tushiring.",
  "error.workflow.higgsfieldFailed": "Higgsfield faylni yarata olmadi: {reason}",
  "error.workflow.higgsfieldTimeout":
    "Higgsfield faylni oʻz vaqtida tugatmadi. Qadamni qayta ishga tushirishdan oldin higgsfield.ai saytidagi tarixingizni tekshiring.",
} as const satisfies PartialTranslation<typeof source>;
