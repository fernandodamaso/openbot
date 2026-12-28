import { createPickerStore } from "@/shared/lib/picker-store";

export interface ChannelAgentPickerRequest {
  serverId: string;
  members: readonly string[];
  toggle: (agentId: string) => void;
}

export const useChannelAgentPicker = createPickerStore<ChannelAgentPickerRequest>();
