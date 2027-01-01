import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "Un agente está trabajando en {name}. Espera a que termine o detenlo y luego quita el ordenador.",
  "error.runner.fileTooLarge":
    "{path} supera los 100 MB, así que se queda en {name}. OpenBot no lo copió a este ordenador.",
} as const satisfies PartialTranslation<typeof source>;
