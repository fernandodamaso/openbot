import type { DatabaseSync } from "node:sqlite";
import { foldApostrophes } from "@openbot/contracts/search-text";

export const COLLAPSE_WHITESPACE_FUNCTION = "openbot_collapse_whitespace";

export const LOWERCASE_FUNCTION = "openbot_lowercase";

export const FOLD_APOSTROPHES_FUNCTION = "openbot_fold_apostrophes";

export function registerTextFunctions(db: DatabaseSync): void {
  db.function(COLLAPSE_WHITESPACE_FUNCTION, { deterministic: true }, (value) =>
    typeof value === "string" ? value.replace(/\s+/gu, " ") : value,
  );
  db.function(LOWERCASE_FUNCTION, { deterministic: true }, (value) =>
    typeof value === "string" ? value.toLocaleLowerCase() : value,
  );
  db.function(FOLD_APOSTROPHES_FUNCTION, { deterministic: true }, (value) =>
    typeof value === "string" ? foldApostrophes(value) : value,
  );
}
