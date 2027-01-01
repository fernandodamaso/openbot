import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy": "有智能体正在 {name} 上工作。请等它完成或停止它，然后再移除这台电脑。",
  "error.runner.fileTooLarge": "{path} 超过 100 MB，因此保留在 {name} 上。OpenBot 没有将它复制到这台电脑。",
} as const satisfies PartialTranslation<typeof source>;
