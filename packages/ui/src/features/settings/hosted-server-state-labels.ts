import type { HostedServerState } from "@openbot/contracts/hosted-servers";
import type { AppTextKey } from "@openbot/i18n";

export const HOSTED_SERVER_STATE_LABELS = {
  awaiting_payment: "settings.hostedServers.state.awaitingPayment",
  creating: "settings.hostedServers.state.creating",
  starting: "settings.hostedServers.state.starting",
  running: "settings.hostedServers.state.running",
  stopping: "settings.hostedServers.state.stopping",
  stopped: "settings.hostedServers.state.stopped",
  waking: "settings.hostedServers.state.waking",
  error: "settings.hostedServers.state.error",
  deleted: "settings.hostedServers.state.deleted",
} as const satisfies Record<HostedServerState, AppTextKey>;
