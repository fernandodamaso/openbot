import { createPickerStore } from "@/shared/lib/picker-store";

export interface VaultAgentPickerRequest {
  serverId: string;
  agents: readonly string[] | null;
  onChange: (agents: string[] | null) => void;
}

export const useVaultAgentPicker = createPickerStore<VaultAgentPickerRequest>();
