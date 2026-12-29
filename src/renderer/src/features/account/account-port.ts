import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export interface AccountPort {
  agent: Pick<OpenBotDesktopApi["agent"], "getUsage" | "refreshUsage">;
  auth: Pick<
    OpenBotDesktopApi["auth"],
    | "cancelAccountDeletion"
    | "cancelAddingAccount"
    | "cancelMobileConnect"
    | "confirmAccount"
    | "createMobileConnect"
    | "createMobileConnectLink"
    | "getAccountDeletion"
    | "getAccounts"
    | "getMobileConnectLink"
    | "getState"
    | "listAccountSessions"
    | "listMobileConnectedDevices"
    | "logout"
    | "onAccountsChanged"
    | "onEvent"
    | "openCompanySignIn"
    | "openHumanCheck"
    | "requestEmailCode"
    | "retry"
    | "scheduleAccountDeletion"
    | "revokeAccountSession"
    | "startAddingAccount"
    | "switchAccount"
    | "revokeMobileConnectedDevice"
    | "revokeMobileConnectLink"
    | "updateAvatar"
    | "updateChatColor"
    | "updateFollowUpPreferences"
    | "updateName"
    | "verifyEmailCode"
  >;
}

export function accountPort(): AccountPort {
  return window.openbot;
}
