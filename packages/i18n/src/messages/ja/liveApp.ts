import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "このアプリはお昼寝中です",
  "liveApp.pause.body": "たくさんの人が使ったため、上限に達しました。",
  "liveApp.pause.opens": "再開",
  "liveApp.pause.note": "アプリは引き続き開けますが、それまではほかの人と遊んだり、回答を送ったりできません。",
  "liveApp.pause.close": "続ける",
} as const satisfies PartialTranslation<typeof source>;
