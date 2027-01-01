import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "בגרסה הזו של OpenBot אין אפליקציה לגרירה.",
  "error.computerUse.helpWindowChanged": "חלון העזרה להרשאות השתנה לפני תחילת הגרירה.",
  "error.computerUse.noAppToShow": "בגרסה הזו של OpenBot אין אפליקציה להצגה.",
  "error.computerUse.screenModel": "Glide זקוק למודל זמין של Codex, Claude או Gemini שיכול לקרוא תמונות.",
  "error.computerUse.assistantFailed": "העוזר לא הצליח להשלים את השלב הזה. יש לנסות שוב.",
  "error.computerUse.noAnswer": "המודל לא ענה. נא לומר זאת שוב.",
  "error.computerUse.signedOut": "חשבון ה-AI מנותק. יש להתחבר שוב ב-OpenBot.",
  "error.computerUse.busy": "OpenBot מטפל בבקשות אחרות. יש לנסות שוב בעוד רגע.",
  "error.computerUse.overloaded": "המודל עמוס כרגע. יש לנסות שוב בעוד רגע.",
  "error.computerUse.offline": "אין גישה למודל. יש לבדוק את החיבור לאינטרנט.",
  "error.computerUse.permissionRequest": "יש לבדוק את בקשת ההרשאה של המערכת. OpenBot עצר ורוקן את התור.",
  "error.computerUse.queueFull": "התור מלא. יש להמתין לסיום הטיפול בבקשה.",
  "error.computerUse.enable": "כדי לשלוט ביישומים, יש להפעיל את השליטה במחשב ב־OpenBot ולאפשר גישה למסך.",
  "error.computerUse.changed": "חלון היעד השתנה. מה לעשות עכשיו?",
  "error.computerUse.promptInTheWay": "הודעה של macOS מסתירה את המקום הזה. יש להגיב לה ואז לבקש ממני שוב.",
  "error.computerUse.backgroundDrag": "אי אפשר לגרור בחלון הזה בלי להזיז את הסמן שלך. עצרתי.",
  "error.computerUse.protectedApp":
    "אין לי אפשרות לשלוט ב-OpenBot, במנהלי סיסמאות, במסופים או בהגדרות ובכלים של המערכת. יש לבצע את השלב הזה באופן עצמאי.",
  "error.computerUse.limit": "השהיתי את המשימה. אפשר לבקש ממני להמשיך.",
  "error.computerUse.noDriver": "במחשב הזה אין מנהל התקן לשליטה במחשב.",
  "error.computerUse.socketPathTooLong": "נתיב הסוקט של שליטה במחשב באורך {length} תווים, והמערכת מאפשרת {limit}.",
  "error.computerUse.socketDirectoryNotDirectory": "הנתיב {path} של תיקיית הסוקט של שליטה במחשב אינו תיקייה.",
  "error.computerUse.socketDirectoryOtherOwner": "תיקיית הסוקט {path} של שליטה במחשב שייכת למשתמש אחר.",
  "error.computerUse.socketDirectoryShared": "תיקיית הסוקט {path} של שליטה במחשב פתוחה למשתמשים אחרים.",
  "error.computerUse.socketNotReady": "לא התקבל חיבור תוך {seconds} שניות. {reason}",
  "error.computerUse.stoppedByUser": "המשתמש עצר את השליטה במחשב עבור הסוכן הזה. אין להשתמש שוב בשליטה במחשב בתור הזה.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. האפליקציה לא אישרה את הלחיצה הזו, ולכן ייתכן שהיא כבר בוצעה. לפני לחיצה נוספת, יש לקרוא את החלון ולבדוק את התוצאה, למשל את תור ההדפסה.",
} as const satisfies PartialTranslation<typeof source>;
