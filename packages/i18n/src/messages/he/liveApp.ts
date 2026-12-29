import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "האפליקציה הזו מנמנמת",
  "liveApp.pause.body": "כל כך הרבה אנשים השתמשו בה שהיא הגיעה למגבלה שלה.",
  "liveApp.pause.opens": "חוזרת לפעול",
  "liveApp.pause.note": "עדיין אפשר לפתוח את האפליקציה, אבל עד אז אי אפשר לשחק עם אחרים או לשלוח תשובות.",
  "liveApp.pause.close": "המשך",
} as const satisfies PartialTranslation<typeof source>;
