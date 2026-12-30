import { memo } from "react";
import { View } from "react-native";
import { BloubAvatarThumbnail } from "@/features/agents/components/bloub-avatar";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";

const PAIR_SCALE = 0.68;

export const ScheduleFace = memo(function ScheduleFace({
  agents,
  size,
}: {
  agents: readonly MobileAgent[];
  size: number;
}) {
  const [first, second] = agents;
  const small = Math.round(size * PAIR_SCALE);
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {first ? <Face agent={first} size={second ? small : size} /> : null}
      {second ? (
        <View style={{ position: "absolute", right: 0, bottom: 0 }}>
          <Face agent={second} size={small} />
        </View>
      ) : null}
    </View>
  );
});

function Face({ agent, size }: { agent: MobileAgent; size: number }) {
  return (
    <BloubAvatarThumbnail
      agentId={agent.id}
      serverId={agent.serverId}
      seed={agent.avatarSeed}
      hue={agent.avatarHue}
      color={agent.avatarColor}
      size={size}
    />
  );
}
