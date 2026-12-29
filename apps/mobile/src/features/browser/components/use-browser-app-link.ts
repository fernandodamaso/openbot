import { useEffect } from "react";
import { showWarningAlert } from "@/features/analytics/failure-reports";
import { useText } from "@/shared/lib/text";

const shownNoticeIds = new Set<string>();

export function useBrowserAppLink(noticeId: string | undefined): void {
  const { t } = useText();

  useEffect(() => {
    if (!noticeId || shownNoticeIds.has(noticeId)) return;
    shownNoticeIds.add(noticeId);
    showWarningAlert("browser", t("mobile.browser.appLink.title"), t("mobile.browser.appLink.description"));
  }, [noticeId, t]);
}
