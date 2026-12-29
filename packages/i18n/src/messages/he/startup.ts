import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/startup";

export const messages = {
  "startup.failedTitle": "OpenBot לא הצליח להיפתח",
  "startup.failedBody":
    "{message}\n\nהנתונים המקומיים שלך לא אופסו ולא נדרסו. בצעדי השחזור שבמדריך לפתרון בעיות אפשר לקרוא איך להמשיך.",
  "startup.damagedDataBody":
    "הנתונים של OpenBot במחשב הזה פגומים, ו-OpenBot לא יכול לפתוח אותם. הנתונים המקומיים שלך לא אופסו ולא נדרסו.\n\nאל תמחק את תיקיית הנתונים של OpenBot. צור ממנה עותק לפני שתנסה שוב. אם OpenBot לא נפתח אחרי כמה ניסיונות, הוא מציג חלון שחזור. שם אפשר לייצא את נתוני האבחון ולשלוח את הקובץ עם הדיווח שלך.",
  "startup.archiveChangedTitle": "קובצי OpenBot שונו",
  "startup.archiveChangedBody":
    "תוכנה אחרת שינתה את קובץ OpenBot app.asar. OpenBot פועל כעת, אך לא ייפתח לאחר היציאה ממנו.\n\nכדי לתקן את OpenBot, יש להתקין אותו מחדש. הנתונים המקומיים נשמרים.",
  "startup.archiveChangedDownload": "הורדת OpenBot",
  "startup.filesDamagedBody":
    "חלק מקובצי OpenBot פגומים או חסרים.\n\nכדי לתקן את OpenBot, יש להתקין אותו מחדש. הנתונים המקומיים נשמרים.",
  "startup.newerDataUpdatingTitle": "OpenBot מתעדכן",
  "startup.newerDataUpdatingBody":
    "גרסה חדשה יותר של OpenBot שמרה את הנתונים שלך. OpenBot מתקין את הגרסה האחרונה ואז נפתח מחדש.\n\nהנתונים המקומיים שלך לא אופסו ולא נדרסו.",
  "startup.newerDataTitle": "התקנת OpenBot העדכני ביותר",
  "startup.newerDataBody":
    "גרסה חדשה יותר של OpenBot שמרה את הנתונים שלך, והגרסה הזו ({version}) אינה יכולה לפתוח אותם. יש להתקין את הגרסה האחרונה כדי לפתוח את הנתונים.\n\nהנתונים המקומיים שלך לא אופסו ולא נדרסו.",
  "startup.newerDataDownload": "הורדת OpenBot",
  "startup.newerDataGuide": "פתיחת המדריך",
  "startup.newerDataQuit": "יציאה",
  "startup.newerDataLoopTitle": "הגרסה האחרונה של OpenBot לא נפתחה",
  "startup.newerDataLoopBody":
    "גרסה חדשה יותר של OpenBot שמרה את הנתונים שלך, והגרסה הזו ({version}) אינה יכולה לפתוח אותם. OpenBot {loopVersion} נעצר לפני שנפתח כמה פעמים ברצף, ולכן הוא לא יותקן שוב.\n\nיש להתקין גרסה חדשה יותר מ-{loopVersion} כשתהיה זמינה. לקבלת עזרה, יש לפתוח את המדריך.\n\nהנתונים המקומיים שלך לא אופסו ולא נדרסו.",
  "startup.missingDataTitle": "OpenBot לא מוצא את הסוכנים והצ׳אטים שלך",
  "startup.missingDataBody":
    "במחשב הזה יש תיקיות סוכנים משימוש קודם ב-OpenBot, אבל קובץ הנתונים של OpenBot חסר. אם ממשיכים, OpenBot ייפתח בלי סוכנים ובלי צ׳אטים. תיקיות הסוכנים יישארו.\n\nאם יש לך גיבוי, יש לצאת מ-OpenBot ולשחזר קודם את תיקיית הנתונים של OpenBot.",
  "startup.missingDataStart": "התחלה ריקה",
  "startup.newerDataReleases": "הצגת הגרסאות",
  "startup.windowBlockedTitle": "OpenBot לא הצליח לפתוח את החלון שלו",
  "startup.windowBlockedBody":
    "כנראה שתוכנת אבטחה במחשב הזה עצרה את החלון של OpenBot. יש להתקין את הגרסה האחרונה של OpenBot ולהפעיל אותו שוב. אם OpenBot עדיין לא נפתח, יש להוסיף את OpenBot.exe כאפליקציה מהימנה בתוכנת האבטחה. לבקרת אפליקציות חכמה באבטחת Windows אין הגדרה לכך.\n\nהנתונים המקומיים שלך לא אופסו ולא נדרסו.",
  "startup.windowBlockedUpdatingBody":
    "כנראה שתוכנת אבטחה במחשב הזה עצרה את החלון של OpenBot. OpenBot מתקין את הגרסה האחרונה ואז נפתח מחדש.\n\nהנתונים המקומיים שלך לא אופסו ולא נדרסו.",
  "startup.recoveryWindowTitle": "שחזור OpenBot",
  "startup.recoveryTitle": "OpenBot לא נפתח",
  "startup.recoveryBody": {
    one: "OpenBot {version} נעצר לפני שנפתח, פעם אחת ({count}). הנתונים המקומיים שלך לא אופסו ולא נדרסו.",
    two: "OpenBot {version} נעצר לפני שנפתח, פעמיים ברצף ({count}). הנתונים המקומיים שלך לא אופסו ולא נדרסו.",
    other: "OpenBot {version} נעצר לפני שנפתח, {count} פעמים ברצף. הנתונים המקומיים שלך לא אופסו ולא נדרסו.",
  },
  "startup.recoveryHint":
    "נסה שוב, או התקן את הגרסה האחרונה שנפתחה. לקבלת עזרה, ייצא את נתוני האבחון ושלח את הקובץ עם הדיווח שלך.",
  "startup.recoveryHintLatest":
    "OpenBot לא מצא גרסה קודמת שיכולה לפתוח את הנתונים שלך. נסה שוב, או התקן את הגרסה האחרונה. לקבלת עזרה, ייצא את נתוני האבחון ושלח את הקובץ עם הדיווח שלך.",
  "startup.recoveryHintDamagedData":
    "הנתונים של OpenBot במחשב הזה פגומים. גם גרסה אחרת של OpenBot לא יכולה לפתוח אותם. אל תמחק את תיקיית הנתונים: פתח אותה וצור עותק. אחר כך ייצא את נתוני האבחון ושלח את הקובץ עם הדיווח שלך.",
  "startup.recoveryRetry": "נסה שוב",
  "startup.recoveryPreviousVersion": "הורדת הגרסה הקודמת",
  "startup.recoveryLatestVersion": "הורדת הגרסה האחרונה",
  "startup.recoveryExportDiagnostics": "ייצוא אבחון",
  "startup.recoveryOpenDataFolder": "פתיחת תיקיית הנתונים",
  "startup.recoveryQuit": "יציאה",
  "startup.recoveryDiagnosticsSaved": "קובץ האבחון נשמר.",
  "startup.recoveryActionFailed": "OpenBot לא הצליח לבצע את הפעולה הזו.",
  "startup.databaseTitle": "מכין את הנתונים שלך",
  "startup.databaseBody": "OpenBot ייפתח מעצמו בסיום.",
  "startup.databaseReading": "קורא את הנתונים שלך",
  "startup.databaseReadAmount": "{read} מתוך {total}",
  "startup.databaseUpdating": "מעדכן את הנתונים שלך לגרסה הזו",
  "startup.databaseChecking": "בודק אם הנתונים שלך ניזוקו",
} as const satisfies PartialTranslation<typeof source>;
