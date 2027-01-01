import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "OpenBotʼning ushbu yigʻmasida sudrab olib oʻtish uchun ilova yoʻq.",
  "error.computerUse.helpWindowChanged": "Ruxsat yordami oynasi sudrash boshlanishidan oldin oʻzgardi.",
  "error.computerUse.noAppToShow": "OpenBotʼning ushbu yigʻmasida koʻrsatish uchun ilova yoʻq.",
  "error.computerUse.screenModel":
    "Glide rasmlarni oʻqiy oladigan mavjud Codex, Claude yoki Gemini modelini talab qiladi.",
  "error.computerUse.assistantFailed": "Yordamchi ushbu bosqichni bajara olmadi. Qayta urinib koʻring.",
  "error.computerUse.noAnswer": "Modeldan javob kelmadi. Iltimos, qaytadan ayting.",
  "error.computerUse.signedOut": "AI hisobidan chiqilgan. OpenBotʼda qayta kiring.",
  "error.computerUse.busy": "OpenBot boshqa soʻrovlar bilan band. Birozdan soʻng qayta urinib koʻring.",
  "error.computerUse.overloaded": "Model hozir band. Birozdan soʻng qayta urinib koʻring.",
  "error.computerUse.offline": "Modelga ulanib boʻlmadi. Internet ulanishini tekshiring.",
  "error.computerUse.permissionRequest":
    "Tizim ruxsati soʻrovini koʻrib chiqing. OpenBot toʻxtadi va navbatni tozaladi.",
  "error.computerUse.queueFull": "Navbat toʻla. Biror soʻrov tugashini kuting.",
  "error.computerUse.enable":
    "Ilovalarni boshqarish uchun OpenBotʼda Kompyuter boshqaruvini yoqing va ekranga kirishga ruxsat bering.",
  "error.computerUse.changed": "Maqsadli oyna oʻzgardi. Keyin nima qilishni ayting.",
  "error.computerUse.promptInTheWay":
    "Ushbu joyni macOS xabari toʻsib turibdi. Unga javob bering, soʻng mendan qayta soʻrang.",
  "error.computerUse.backgroundDrag": "Kursorning joyini oʻzgartirmasdan bu oynada sudrab boʻlmaydi. Men toʻxtadim.",
  "error.computerUse.protectedApp":
    "Men OpenBot, parol menejerlari, terminallar yoki tizim sozlamalari va vositalarini boshqara olmayman. Bu bosqichni oʻzingiz bajaring.",
  "error.computerUse.limit": "Men ushbu vazifani pauza qildim. Davom etishimni soʻrang.",
  "error.computerUse.noDriver": "Ushbu kompyuterda Kompyuter boshqaruvi drayveri yoʻq.",
  "error.computerUse.socketPathTooLong":
    "Kompyuter boshqaruvi soket yoʻli {length} belgidan iborat, ushbu tizim esa {limit} belgigacha ruxsat beradi.",
  "error.computerUse.socketDirectoryNotDirectory": "Kompyuter boshqaruvi soket jildi {path} jild emas.",
  "error.computerUse.socketDirectoryOtherOwner":
    "Kompyuter boshqaruvi soket jildi {path} boshqa foydalanuvchiga tegishli.",
  "error.computerUse.socketDirectoryShared":
    "Kompyuter boshqaruvi soket jildi {path} boshqa foydalanuvchilar uchun ochiq.",
  "error.computerUse.socketNotReady": "U {seconds} soniya ichida ulanishni qabul qilmadi. {reason}",
  "error.computerUse.stoppedByUser":
    "Foydalanuvchi ushbu agent uchun Kompyuter boshqaruvini toʻxtatdi. Ushbu bosqichda Kompyuter boshqaruvidan qayta foydalanmang.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. Ilova ushbu bosishni tasdiqlamadi, shuning uchun u allaqachon taʼsir qilgan boʻlishi mumkin. Qayta bosishdan oldin oynani oʻqing va natijani tekshiring, masalan chop etish navbatini.",
} as const satisfies PartialTranslation<typeof source>;
