import { Typography } from "heroui-native";
import { View } from "react-native";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";

const AVATAR_LIMIT = 3;

export function ScheduleAgentStack({ agents, size = 26 }: { agents: readonly MobileAgent[]; size?: number }) {
  const shown = agents.slice(0, AVATAR_LIMIT);
  const hidden = agents.length - shown.length;
  return (
    <View className="flex-row items-center" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {shown.map((agent, index) => (
        <View key={agent.id} style={{ marginLeft: index === 0 ? 0 : -size / 3 }}>
          <BloubAvatarThumbnail
            agentId={agent.id}
            serverId={agent.serverId}
            seed={agent.avatarSeed}
            hue={agent.avatarHue}
            color={agent.avatarColor}
            size={size}
          />
        </View>
      ))}
      {hidden > 0 ? (
        <Typography type="body-xs" className="ml-1 text-grouped-secondary">
          +{hidden}
        </Typography>
      ) : null}
    </View>
  );
}
