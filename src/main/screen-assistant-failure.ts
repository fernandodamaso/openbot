import { isFixedSourceText, sourceText } from "@openbot/i18n/source";

export function publicFailure({ cause }: { readonly cause: unknown }): Error {
  return cause instanceof Error && isFixedSourceText(cause.message)
    ? cause
    : new Error(sourceText("error.computerUse.assistantFailed"));
}
