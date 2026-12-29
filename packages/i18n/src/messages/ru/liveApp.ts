import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Это приложение прилегло вздремнуть",
  "liveApp.pause.body": "Им пользовалось так много людей, что оно достигло своего лимита.",
  "liveApp.pause.opens": "Снова заработает",
  "liveApp.pause.note": "Приложение можно открывать, но до этого времени нельзя играть с другими и отправлять ответы.",
  "liveApp.pause.close": "Продолжить",
} as const satisfies PartialTranslation<typeof source>;
