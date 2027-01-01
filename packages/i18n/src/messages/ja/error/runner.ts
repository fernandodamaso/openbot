import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy":
    "現在 {name} でエージェントが作業中です。終わるまで待つか停止してから、コンピュータを削除してください。",
  "error.runner.fileTooLarge":
    "{path} は 100 MB を超えるため、{name} に残ります。OpenBot はこのコンピュータにコピーしませんでした。",
} as const satisfies PartialTranslation<typeof source>;
