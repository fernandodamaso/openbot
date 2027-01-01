import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "지금 {name}에서 에이전트가 작업 중입니다. 끝날 때까지 기다리거나 중지한 다음 컴퓨터를 제거하세요.",
  "error.runner.fileTooLarge":
    "{path}은(는) 100MB를 초과하므로 {name}에 남아 있습니다. OpenBot이 이 컴퓨터로 복사하지 않았습니다.",
} as const satisfies PartialTranslation<typeof source>;
