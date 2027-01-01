import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "Um agente está a trabalhar em {name}. Espere que termine ou pare-o e depois remova o computador.",
  "error.runner.fileTooLarge":
    "{path} tem mais de 100 MB, por isso fica em {name}. O OpenBot não o copiou para este computador.",
} as const satisfies PartialTranslation<typeof source>;
