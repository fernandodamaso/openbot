import type { AppTranslate } from "@openbot/i18n";
import type { WorkflowNotice } from "../backend/workflows/workflows";

export function workflowNoticeText(translate: AppTranslate, kind: WorkflowNotice["kind"]): string {
  switch (kind) {
    case "approval":
      return translate("notification.workflowApproval");
    case "output":
      return translate("notification.workflowOutput");
    case "failed":
      return translate("notification.workflowFailed");
  }
}
