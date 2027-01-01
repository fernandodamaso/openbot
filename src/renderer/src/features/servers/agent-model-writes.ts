import { DEFAULT_PROVIDER_ACCOUNT_ID } from "@openbot/contracts/ipc";
import { classifyFailure } from "@openbot/telemetry";
import { TOAST_DURATION } from "@openbot/ui";
import { reasoningLabel } from "@openbot/ui/components/ProviderModelPicker";
import { providerAccountName } from "@openbot/ui/components/provider-accounts";
import {
  type AgentBulkTarget,
  type AgentModelChange,
  type AgentModelsCatalog,
  modelOptionOf,
} from "@openbot/ui/features/settings/agent-models";
import { currentText } from "@openbot/ui/text";
import { actionToast } from "../../action-toast";

const WRITES_AT_ONCE = 4;

interface AgentModelWriteResult {
  changed: string[];
  errors: unknown[];
}

export async function sendAgentChanges<Change extends { agentId: string }>(
  changes: readonly Change[],
  send: (change: Change) => Promise<unknown>,
): Promise<AgentModelWriteResult> {
  const waiting = [...changes];
  const result: AgentModelWriteResult = { changed: [], errors: [] };
  const sendWaiting = async () => {
    for (let change = waiting.shift(); change; change = waiting.shift()) {
      try {
        await send(change);
        result.changed.push(change.agentId);
      } catch (error) {
        result.errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: WRITES_AT_ONCE }, sendWaiting));
  return result;
}

export function agentModelTargetName(target: AgentBulkTarget, catalog: AgentModelsCatalog): string {
  const option = modelOptionOf(catalog, target.provider, target.model);
  const { t } = currentText();
  const parts = [option?.name ?? target.model];
  if (target.reasoningEffort !== "keep" && option && option.reasoningEffortConfigurable !== false)
    parts.push(reasoningLabel(target.reasoningEffort, t));
  const status = catalog.status.providers?.find((row) => row.id === target.provider);
  if (target.providerAccountId || (target.providerAccountId === null && !status?.accountPool))
    parts.push(providerAccountName(t, status?.accounts ?? [], target.providerAccountId ?? DEFAULT_PROVIDER_ACCOUNT_ID));
  return parts.join(" · ");
}

export function showAgentModelFailure(change: AgentModelChange, error: unknown): void {
  const { t, errorMessage } = currentText();
  actionToast.error(t(change.model === undefined ? "composer.error.changeEffort" : "composer.error.changeModel"), {
    description: errorMessage(error, t("dashboard.error.tryAgain")),
    report: { operation: "settings", source: "action", cause_code: classifyFailure(error) },
  });
}

export function showAgentModelFailures(errors: readonly unknown[]): void {
  const [first] = errors;
  if (first === undefined) return;
  const { t, errorMessage } = currentText();
  actionToast.error(t("settings.agentModels.changeFailed", { count: errors.length }), {
    description: errorMessage(first, t("dashboard.error.tryAgain")),
    report: { operation: "settings", source: "action", cause_code: classifyFailure(first) },
  });
}

export function showAgentModelsChanged(count: number, model: string, onUndo?: () => void): void {
  showAgentsChanged(currentText().t("settings.agentModels.changed", { count, model }), onUndo);
}

export function showAgentsChanged(message: string, onUndo?: () => void): void {
  const { t } = currentText();
  actionToast.success(message, {
    duration: TOAST_DURATION,
    ...(onUndo ? { action: { label: t("agent.hideUndo.action"), onClick: onUndo } } : {}),
  });
}
