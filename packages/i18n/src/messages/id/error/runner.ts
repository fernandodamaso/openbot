import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "Agen sedang bekerja di {name}. Tunggu sampai selesai atau hentikan, lalu hapus komputernya.",
  "error.runner.fileTooLarge":
    "{path} lebih dari 100 MB, jadi tetap berada di {name}. OpenBot tidak menyalinnya ke komputer ini.",
} as const satisfies PartialTranslation<typeof source>;
