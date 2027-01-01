import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "لا يحتوي هذا الإصدار من OpenBot على تطبيق للسحب.",
  "error.computerUse.helpWindowChanged": "تغيّرت نافذة مساعدة الأذونات قبل بدء السحب.",
  "error.computerUse.noAppToShow": "لا يحتوي هذا الإصدار من OpenBot على تطبيق للعرض.",
  "error.computerUse.screenModel": "يحتاج Glide إلى نموذج Codex أو Claude أو Gemini متاح يمكنه قراءة الصور.",
  "error.computerUse.assistantFailed": "تعذر على المساعد إكمال هذه الخطوة. حاول مرة أخرى.",
  "error.computerUse.noAnswer": "لم يرد النموذج. من فضلك قل ذلك مرة أخرى.",
  "error.computerUse.signedOut": "تم تسجيل الخروج من حساب الذكاء الاصطناعي. سجّل الدخول مرة أخرى في OpenBot.",
  "error.computerUse.busy": "ينفّذ OpenBot طلبات أخرى الآن. أعد المحاولة بعد قليل.",
  "error.computerUse.overloaded": "النموذج مشغول الآن. أعد المحاولة بعد قليل.",
  "error.computerUse.offline": "تعذّر الوصول إلى النموذج. تحقّق من الاتصال بالإنترنت.",
  "error.computerUse.permissionRequest": "راجع طلب الإذن من النظام. توقف OpenBot وأفرغ قائمة الانتظار.",
  "error.computerUse.queueFull": "قائمة الانتظار ممتلئة. انتظر حتى يكتمل أحد الطلبات.",
  "error.computerUse.enable": "للتحكم في التطبيقات، فعّل استخدام الكمبيوتر في OpenBot واسمح بالوصول إلى الشاشة.",
  "error.computerUse.changed": "تغيرت النافذة المستهدفة. أخبرني بما تريد فعله الآن.",
  "error.computerUse.promptInTheWay": "تغطي رسالة من macOS هذا الموضع. استجب لها، ثم اطلب مني مجددًا.",
  "error.computerUse.backgroundDrag": "لا يمكنني السحب في هذه النافذة من دون تحريك مؤشرك. توقفت.",
  "error.computerUse.protectedApp":
    "لا يمكنني التحكم في OpenBot أو مديري كلمات المرور أو الطرفيات أو إعدادات النظام وأدواته. يُرجى تنفيذ هذه الخطوة بنفسك.",
  "error.computerUse.limit": "أوقفت هذه المهمة مؤقتًا. اطلب مني المتابعة.",
  "error.computerUse.noDriver": "لا يوجد على هذا الحاسوب برنامج تشغيل للتحكم في الحاسوب.",
  "error.computerUse.socketPathTooLong": "طول مسار مقبس التحكم في الحاسوب {length} حرفًا، ويسمح هذا النظام بـ {limit}.",
  "error.computerUse.socketDirectoryNotDirectory": "مجلد مقبس التحكم في الحاسوب {path} ليس مجلدًا.",
  "error.computerUse.socketDirectoryOtherOwner": "مجلد مقبس التحكم في الحاسوب {path} يخص مستخدمًا آخر.",
  "error.computerUse.socketDirectoryShared": "مجلد مقبس التحكم في الحاسوب {path} مفتوح لمستخدمين آخرين.",
  "error.computerUse.socketNotReady": "لم يقبل اتصالًا خلال {seconds} ثانية. {reason}",
  "error.computerUse.stoppedByUser":
    "أوقف المستخدم التحكم في الحاسوب لهذا الوكيل. لا تستخدم التحكم في الحاسوب مرة أخرى في هذا الدور.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. لم يؤكد التطبيق هذا الضغط، لذلك ربما نُفّذ بالفعل. قبل أن تضغط مرة أخرى، اقرأ النافذة وتحقق من النتيجة، مثل قائمة انتظار الطباعة.",
} as const satisfies PartialTranslation<typeof source>;
