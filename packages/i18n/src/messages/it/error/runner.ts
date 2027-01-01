import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "Un agente sta lavorando su {name}. Aspetta che finisca o interrompilo, poi rimuovi il computer.",
  "error.runner.fileTooLarge":
    "{path} supera 100 MB, quindi resta su {name}. OpenBot non lo ha copiato su questo computer.",
} as const satisfies PartialTranslation<typeof source>;
