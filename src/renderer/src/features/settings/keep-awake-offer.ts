import type { ServerSummary, TeamPresenceSnapshot } from "@openbot/contracts/ipc";
import { toast } from "@openbot/ui";
import { runsOnThisComputer } from "@openbot/ui/features/servers/ServerRail";
import { currentText } from "@openbot/ui/text";
import { createEffect, createSignal } from "solid-js";
import { actionToast } from "../../action-toast";
import { settingsPort } from "./settings-port";

const TOAST_ID = "keep-awake-offer";
const NEW_MEMBER_MS = 24 * 60 * 60 * 1_000;

const [requested, setRequested] = createSignal(false);
let shownThisSession = false;

export function requestKeepAwakeOffer(): void {
  if (!shownThisSession) setRequested(true);
}

function memberJoinedRecently(presence: TeamPresenceSnapshot): boolean {
  return presence.members.some(
    (member) =>
      member.role !== "owner" && !member.disabled && Date.now() - Date.parse(member.createdAt) < NEW_MEMBER_MS,
  );
}

export function createKeepAwakeOffer(options: {
  server: () => ServerSummary | undefined;
  localHostId: () => string | null;
  presence: () => TeamPresenceSnapshot;
  turnOn: () => Promise<boolean>;
}): void {
  createEffect(
    () => {
      const server = options.server();
      const presence = options.presence();
      const presenceId = server?.kind === "local" ? options.localHostId() : server?.id;
      const own = presence.serverId === null || presence.serverId === presenceId;
      return runsOnThisComputer(server) && own && memberJoinedRecently(presence);
    },
    (joined) => {
      if (joined) requestKeepAwakeOffer();
    },
  );
  createEffect(requested, (wanted) => {
    if (!wanted) return;
    let current = true;
    settingsPort()
      .getAppBehaviorPreference()
      .then((preference) => {
        if (!current) return;
        setRequested(false);
        if (shownThisSession || preference.keepAwake !== false || preference.keepAwakeOfferAnswered !== false) return;
        shownThisSession = true;
        showOffer(options.turnOn);
      })
      .catch(() => {
        if (current) setRequested(false);
      });
    return () => {
      current = false;
    };
  });
}

function showOffer(turnOn: () => Promise<boolean>): void {
  const { t } = currentText();
  let answered = false;
  const decline = () => {
    if (answered) return;
    answered = true;
    void settingsPort()
      .setAppBehaviorPreference({ keepAwakeOfferAnswered: true })
      .catch(() => undefined);
  };
  toast(t("settings.keepAwakeOffer.title"), {
    id: TOAST_ID,
    description: t("settings.keepAwakeOffer.body"),
    duration: Number.POSITIVE_INFINITY,
    action: {
      label: t("settings.keepAwakeOffer.accept"),
      onClick: () => {
        answered = true;
        void turnOn().then((on) => {
          if (on) actionToast.success(t("settings.keepAwakeOffer.accepted"));
        });
      },
    },
    cancel: { label: t("settings.keepAwakeOffer.decline"), onClick: decline },
    onDismiss: decline,
  });
}
