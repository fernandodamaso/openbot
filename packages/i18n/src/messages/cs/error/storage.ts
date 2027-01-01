import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/storage";

export const messages = {
  "error.storage.unsupported": "Tento server nepodporuje úložiště.",
  "error.storage.agentMissing": "Agent neexistuje.",
  "error.storage.unreadableFile": "OpenBot nemůže přečíst {path}. Soubor je poškozený.",
  "error.storage.studioToolsInUse": "App Studio právě používá své nástroje. Zkuste to znovu po dokončení.",
} as const satisfies PartialTranslation<typeof source>;
