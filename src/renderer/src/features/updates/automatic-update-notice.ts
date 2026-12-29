import type { UpdatePreference, UpdateStatus } from "@openbot/contracts/ipc";
import { toast } from "@openbot/ui";
import { currentText } from "@openbot/ui/text";
import { type Accessor, createEffect, onCleanup } from "solid-js";

const TOAST_ID = "automatic-update-notice";
const NOTICE_SEEN_KEY = "openbot:automatic-update-notice-v1";

type AutomaticUpdateNotice = "on" | "offer";

function noticeSeen(): boolean {
  try {
    return window.localStorage.getItem(NOTICE_SEEN_KEY) !== null;
  } catch {
    return true;
  }
}

function saveNoticeSeen(): void {
  try {
    window.localStorage.setItem(NOTICE_SEEN_KEY, "1");
  } catch {}
}

function noticeFor(preference: UpdatePreference | null): AutomaticUpdateNotice | null {
  if (!preference) return null;
  if (preference.autoInstallIsDefault === true) return preference.autoInstall ? "on" : null;
  return preference.autoDownload && !preference.autoInstall ? "offer" : null;
}

export function createAutomaticUpdateNotice(options: {
  installedBefore: boolean;
  status: Accessor<UpdateStatus>;
  preference: Accessor<UpdatePreference | null>;
  ready: Accessor<boolean>;
  openSettings: () => void;
}): void {
  if (!options.installedBefore) {
    saveNoticeSeen();
    return;
  }
  if (noticeSeen()) return;
  let shown: AutomaticUpdateNotice | null = null;
  let done = false;

  function finish(): void {
    done = true;
    shown = null;
    saveNoticeSeen();
  }

  function openSettings(): void {
    finish();
    options.openSettings();
  }

  createEffect(
    () => {
      const status = options.status();
      if (!options.ready()) return "covered";
      if (status.phase === "unsupported" || status.managedByHost === true) return null;
      const notice = noticeFor(options.preference());
      if (notice === null) return null;
      const { t } = currentText();
      return {
        notice,
        title: notice === "on" ? t("update.automatic.onTitle") : t("update.automatic.offerTitle"),
        description: notice === "on" ? t("update.automatic.onDescription") : t("update.automatic.offerDescription"),
        action: t("update.idleRestart.openSettings"),
      };
    },
    (view) => {
      if (done) return;
      if (view === "covered") {
        if (shown === null) return;
        shown = null;
        toast.dismiss(TOAST_ID);
        return;
      }
      if (shown !== null && view?.notice !== shown) {
        finish();
        toast.dismiss(TOAST_ID);
        return;
      }
      if (!view) return;
      shown = view.notice;
      toast(view.title, {
        id: TOAST_ID,
        description: view.description,
        duration: Number.POSITIVE_INFINITY,
        onDismiss: () => {
          if (shown !== null) finish();
        },
        action: { label: view.action, onClick: openSettings },
      });
    },
  );
  onCleanup(() => {
    shown = null;
    toast.dismiss(TOAST_ID);
  });
}
