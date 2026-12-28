import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { BloubAvatar } from "./bloub-avatar";

export function AgentAvatar({ agent, size }: { agent: MobileAgent; size: number }) {
  return (
    <BloubAvatar
      agentId={agent.id}
      serverId={agent.serverId}
      hue={agent.avatarHue}
      color={agent.avatarColor}
      seed={agent.avatarSeed}
      size={size}
      animateIdle={false}
    />
  );
}
