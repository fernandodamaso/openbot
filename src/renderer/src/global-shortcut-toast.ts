import { toast } from "@openbot/ui";
import { type ShortcutChord, shortcutText } from "@openbot/ui/features/settings/keyboard-shortcuts";
import { useText } from "@openbot/ui/text";
import { createEffect, onCleanup } from "solid-js";
import { modeShortcut, screenShortcut, selectionShortcut } from "./global-shortcut-preference";
import { shortcutEnvironment } from "./keyboard-shortcut-preference";
import { readStored, writeStored } from "./stored-value";

const TOASTS = {
  askScreen: { id: "screen-shortcut-taken", shownKey: "openbot:screen-ask-taken-shown" },
  screenMode: { id: "screen-mode-taken", shownKey: "openbot:screen-mode-taken-shown" },
  readSelection: { id: "selection-shortcut-taken", shownKey: "openbot:read-selection-taken-shown" },
};

function chordId(key: ShortcutChord): string {
  return [key.ctrl, key.alt, key.shift, key.meta, key.code].join(":");
}

export function createGlobalShortcutToasts(openSettings: (tab: "keyboard" | "read-aloud" | "glide") => void): void {
  createShortcutToast(screenShortcut, () => openSettings("keyboard"));
  createShortcutToast(modeShortcut, () => openSettings("glide"));
  createShortcutToast(selectionShortcut, () => openSettings("read-aloud"));
}

function createShortcutToast(preference: typeof screenShortcut, openSettings: () => void): void {
  const { t } = useText();
  const { id: toastId, shownKey } = TOASTS[preference.command];
  let open = false;
  const close = () => {
    if (!open) return;
    open = false;
    toast.dismiss(toastId);
  };
  createEffect(
    () => {
      const key = preference.blocked();
      if (!key) return preference.status() === "on" ? "resolved" : null;
      const shortcut = shortcutText(key, shortcutEnvironment().platform, t);
      return {
        id: chordId(key),
        ...noticeText(preference.command, shortcut, t),
        label: t("agent.screenAsk.takenNotice.action"),
      };
    },
    (notice) => {
      if (!notice || notice === "resolved") {
        if (notice === "resolved") writeStored(shownKey, null);
        close();
        return;
      }
      if (readStored(shownKey) === notice.id) return;
      writeStored(shownKey, notice.id);
      open = true;
      toast(notice.title, {
        id: toastId,
        description: notice.description,
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: notice.label,
          onClick: () => {
            close();
            openSettings();
          },
        },
      });
    },
  );
  onCleanup(close);
}

function noticeText(
  command: keyof typeof TOASTS,
  shortcut: string,
  t: ReturnType<typeof useText>["t"],
): { title: string; description: string } {
  if (command === "askScreen")
    return {
      title: t("agent.screenAsk.takenNotice.title", { shortcut }),
      description: t("agent.screenAsk.takenNotice.description", { shortcut }),
    };
  return {
    title: t(command === "screenMode" ? "agent.screenAsk.live.title" : "settings.shortcuts.command.readSelection"),
    description: t("agent.screenAsk.taken", { shortcut }),
  };
}
