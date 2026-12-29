import type { AppLanguage } from "@openbot/contracts/app-language";
import type { MessagingStatusKey, MessagingStatusTexts } from "@openbot/contracts/ipc";
import { sourceTranslateFor } from "./source-languages";

export const MESSAGING_STATUS_LABELS = {
  working: "common.statusMessages.working",
  queued: "common.statusMessages.queued",
  busy: "common.statusMessages.busy",
  delegated: "common.statusMessages.delegated",
  stopped: "common.statusMessages.stopped",
  failed: "common.statusMessages.failed",
  noAnswer: "common.statusMessages.noAnswer",
} as const satisfies { [Key in MessagingStatusKey]: `common.statusMessages.${Key}` };

export function messagingNoticeDefaults(
  language: AppLanguage | undefined,
  forAll = false,
): Partial<MessagingStatusTexts> {
  if (!language || language === "system") return {};
  const t = sourceTranslateFor(language);
  const failures = { busy: t("status.messaging.busy"), failed: t("status.messaging.failed") };
  if (!forAll) return failures;
  return {
    ...failures,
    working: t("status.messaging.working"),
    queued: t("status.messaging.queued"),
    delegated: t("status.messaging.delegated"),
    stopped: t("status.messaging.stopped"),
    noAnswer: t("status.messaging.noAnswer"),
  } satisfies MessagingStatusTexts;
}
