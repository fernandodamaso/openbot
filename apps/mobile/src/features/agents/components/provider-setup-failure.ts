import { type AgentProviderId, providerDisplayName } from "@openbot/contracts/agent-providers";
import { router } from "expo-router";
import type { AlertButton } from "react-native";
import { needsProviderSetup } from "@/features/agents/model/new-agent-refusal";
import { showFailureAlert, showWarningAlert } from "@/features/analytics/failure-reports";
import { currentText } from "@/shared/lib/text";

export function openProviders(serverId: string): void {
  router.push({ pathname: "/server-settings/providers", params: { serverId } });
}

export function openFreeModel(serverId: string): void {
  router.push({ pathname: "/server-settings/provider", params: { serverId, provider: "opencode" } });
}

export function showProviderSetupFailure(
  error: unknown,
  serverId: string,
  canManageProviders: boolean,
  other: { provider: AgentProviderId; create: () => void } | null = null,
): boolean {
  if (!needsProviderSetup(error)) return false;
  const { t, errorMessage } = currentText();
  const setup = t(canManageProviders ? "mobile.agent.add.providerSetupManage" : "mobile.agent.add.providerSetupAsk");
  const next = other
    ? `${t("mobile.agent.add.useOtherHint", { provider: providerDisplayName(other.provider) })}\n\n${setup}`
    : setup;
  const buttons: AlertButton[] = [
    ...(other
      ? [
          {
            text: t("mobile.agent.add.useOther", { provider: providerDisplayName(other.provider) }),
            onPress: other.create,
          },
        ]
      : []),
    ...(canManageProviders ? [openProvidersButton(serverId)] : []),
  ];
  showFailureAlert(
    error,
    "provider",
    t("mobile.agent.add.providerSetupTitle"),
    `${errorMessage(error, t("mobile.agent.add.failed"))}\n\n${next}`,
    buttons.length ? [...buttons, { text: t("common.cancel"), style: "cancel" }] : undefined,
  );
  return true;
}

export function showNoProviderReady(serverId: string, canManageProviders: boolean, freeModels: boolean): void {
  const { t } = currentText();
  showWarningAlert(
    "provider",
    t("mobile.agent.add.providerSetupTitle"),
    t(canManageProviders ? "mobile.agent.add.noProviderReady" : "mobile.agent.add.noProviderReadyAsk"),
    canManageProviders
      ? [
          openProvidersButton(serverId),
          ...(freeModels ? [{ text: t("mobile.agent.add.useFreeModel"), onPress: () => openFreeModel(serverId) }] : []),
          { text: t("common.cancel"), style: "cancel" },
        ]
      : undefined,
  );
}

export function openProvidersButton(serverId: string): AlertButton {
  return { text: currentText().t("mobile.agent.add.openProviders"), onPress: () => openProviders(serverId) };
}
