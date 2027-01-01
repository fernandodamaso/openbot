import type { RunnerSshStage } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";

export const SSH_STAGE_TEXT: Readonly<Record<RunnerSshStage, AppTextKey>> = {
  checking: "server.install.sshChecking",
  installing: "server.install.sshInstalling",
  waiting: "server.install.sshWaiting",
  connecting: "server.install.sshConnecting",
};
