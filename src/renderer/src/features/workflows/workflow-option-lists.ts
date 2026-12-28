import { type RoutineResultConnectionOption, telegramChatIsDirect } from "@openbot/contracts/ipc";
import type {
  WorkflowPlace,
  WorkflowSlackWorkspace,
  WorkflowTelegramChat,
} from "@openbot/ui/features/workflows/workflow-model";

export function workflowPlaces(connections: readonly RoutineResultConnectionOption[]): WorkflowPlace[] {
  return connections.flatMap((connection) =>
    connection.places.map((place) => ({
      connectionId: connection.connectionId,
      placeId: place.id,
      label: `${connection.connectionName} · ${place.name}`,
      platform: connection.platform,
      connection: connection.connectionName,
      name: place.name,
    })),
  );
}

export function workflowTelegramChats(connections: readonly RoutineResultConnectionOption[]): WorkflowTelegramChat[] {
  return connections
    .filter((option) => option.platform === "telegram")
    .map((option) => ({
      connectionId: option.connectionId,
      name: option.connectionName,
      direct: telegramChatIsDirect(option.places),
    }));
}

export function workflowSlackWorkspaces(
  connections: readonly RoutineResultConnectionOption[],
): WorkflowSlackWorkspace[] {
  return connections
    .filter((option) => option.platform === "slack")
    .map((option) => ({
      connectionId: option.connectionId,
      name: option.connectionName,
      channels: option.places.map((place) => ({ id: place.id, name: place.name.replace(/^#/u, "") })),
    }));
}
