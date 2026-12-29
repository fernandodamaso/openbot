import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "这个应用正在打盹",
  "liveApp.pause.body": "使用的人太多，它已达到上限。",
  "liveApp.pause.opens": "恢复时间",
  "liveApp.pause.note": "你仍然可以打开应用，但在此之前无法与他人一起玩，也无法发送回答。",
  "liveApp.pause.close": "继续",
} as const satisfies PartialTranslation<typeof source>;
