import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "На {name} сейчас работает агент. Дождитесь завершения или остановите его, затем удалите компьютер.",
  "error.runner.fileTooLarge":
    "Файл {path} больше 100 МБ, поэтому он остаётся на {name}. OpenBot не скопировал его на этот компьютер.",
} as const satisfies PartialTranslation<typeof source>;
