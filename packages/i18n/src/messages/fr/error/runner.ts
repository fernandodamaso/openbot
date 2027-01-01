import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "Un agent travaille actuellement sur {name}. Attendez la fin ou arrêtez-le, puis retirez l’ordinateur.",
  "error.runner.fileTooLarge":
    "{path} dépasse 100 Mo et reste donc sur {name}. OpenBot ne l’a pas copié sur cet ordinateur.",
} as const satisfies PartialTranslation<typeof source>;
