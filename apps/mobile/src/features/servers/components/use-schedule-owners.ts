import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type { RoutineCalendarOwner } from "@openbot/contracts/ipc";
import { useMemo } from "react";
import { useChannelList } from "@/features/channels/components/use-channels";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";

export interface ScheduleOwner {
  name: string | undefined;
  agents: readonly MobileAgent[];
}

export type FindScheduleOwner = (owner: RoutineCalendarOwner) => ScheduleOwner;

const NO_OWNER: ScheduleOwner = { name: undefined, agents: [] };

function sameAgents(previous: readonly MobileAgent[], next: readonly MobileAgent[]): boolean {
  return (
    previous.length === next.length &&
    previous.every((agent, index) => {
      const other = next[index];
      return (
        other !== undefined &&
        agent.id === other.id &&
        agent.name === other.name &&
        agent.avatarSeed === other.avatarSeed &&
        agent.avatarHue === other.avatarHue &&
        agent.avatarColor === other.avatarColor &&
        agent.avatarUrl === other.avatarUrl
      );
    })
  );
}

export function useScheduleAgents(serverId: string): readonly MobileAgent[] {
  return useMobileWorkspaceSelector(
    (workspace) => workspace.agents.filter((agent) => agent.serverId === serverId),
    sameAgents,
  );
}

export function useScheduleOwners(serverId: string): FindScheduleOwner {
  const agents = useScheduleAgents(serverId);
  const channels = useChannelList(serverId);
  return useMemo(() => {
    const agentById = new Map(agents.map((agent) => [agent.id, agent]));
    const channelById = new Map(channels.map((channel) => [channel.id, channel]));
    const known = new Map<string, ScheduleOwner>();
    return (owner) => {
      const key = owner.kind === "agent" ? `agent:${owner.agentId}` : `channel:${owner.channelId}`;
      const found = known.get(key);
      if (found) return found;
      let result = NO_OWNER;
      if (owner.kind === "agent") {
        const agent = agentById.get(owner.agentId);
        if (agent) result = { name: agent.name, agents: [agent] };
      } else {
        const channel = channelById.get(owner.channelId);
        if (channel)
          result = {
            name: channel.name,
            agents: channel.members.flatMap(({ agentId }) => agentById.get(agentId) ?? []),
          };
      }
      known.set(key, result);
      return result;
    };
  }, [agents, channels]);
}

export function scheduleOwnerColor({ agents: [agent] }: ScheduleOwner): string | undefined {
  return agent && avatarHeadColor(agent.avatarSeed, agent.avatarHue, agent.avatarColor);
}
