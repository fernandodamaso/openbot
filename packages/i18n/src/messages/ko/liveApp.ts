import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "이 앱은 낮잠을 자고 있어요",
  "liveApp.pause.body": "많은 사람이 사용해서 한도에 도달했어요.",
  "liveApp.pause.opens": "다시 작동",
  "liveApp.pause.note": "앱은 계속 열 수 있지만, 그때까지는 다른 사람과 플레이하거나 답변을 보낼 수 없어요.",
  "liveApp.pause.close": "계속",
} as const satisfies PartialTranslation<typeof source>;
