import type { ChannelSummary } from "@openbot/contracts/ipc";
import { type Href, Link } from "expo-router";
import { Typography } from "heroui-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AgentWaitBadge, agentListStateLabel } from "@/features/agents/components/agent-wait-badge";
import { CHAT_ROW_AVATAR_SIZE, ChatRowHeading, ChatRowTime } from "@/features/agents/components/chat-row";
import type { MobileAgentWaitReason } from "@/features/workspace/model/agent-activity";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { isAndroid, longPressDelay } from "@/shared/lib/platform";
import { fitTallScript } from "@/shared/lib/tall-script";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";
import { ChannelAvatar } from "./channel-avatar";
import { ChannelAndroidMenu, ChannelContextMenuLink, useChannelRowPreview } from "./channel-list";

const PRESSED_OPACITY = 0.58;

export function ChannelQueueHeader({
  channel,
  serverId,
  agents,
  reason,
  href,
  paddingStart,
  paddingEnd,
}: {
  channel: ChannelSummary;
  serverId: string;
  agents: ReadonlyMap<string, MobileAgent>;
  reason: MobileAgentWaitReason;
  href: Href;
  paddingStart: number;
  paddingEnd: number;
}) {
  const { t, format } = useText();
  const [menuKey, setMenuKey] = useState(0);
  const { preview, shownAt } = useChannelRowPreview(channel, serverId);
  const title = channel.title.trim();
  const unread = channel.unreadCount;
  const label = title
    ? t("mobile.channel.list.openWithTitle", { name: channel.name, title })
    : t("mobile.channel.list.open", { name: channel.name });
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={agentListStateLabel(t, label, reason, unread)}
      className="w-full"
      delayLongPress={longPressDelay}
      onLongPress={isAndroid ? () => setMenuKey((key) => key + 1) : undefined}
    >
      {({ pressed }) => (
        <View
          className="min-h-17 w-full flex-row items-center gap-3.5 py-1"
          style={{ paddingStart, paddingEnd, opacity: pressed ? PRESSED_OPACITY : 1 }}
        >
          <View
            style={{ width: CHAT_ROW_AVATAR_SIZE, height: CHAT_ROW_AVATAR_SIZE }}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <ChannelAvatar channel={channel} agents={agents} size={CHAT_ROW_AVATAR_SIZE} serverId={serverId} />
            <AgentWaitBadge reason={reason} />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <ChatRowHeading
              name={channel.name}
              title={title}
              trailing={<ChatRowTime label={formatUpdatedAt(shownAt, format)} />}
            />
            <Typography.Paragraph
              className={unread > 0 ? "font-semibold" : "text-text-secondary"}
              numberOfLines={1}
              style={fitTallScript(typeScale.chatDetail, preview)}
            >
              {preview}
            </Typography.Paragraph>
          </View>
        </View>
      )}
    </Pressable>
  );
  if (!isAndroid)
    return (
      <ChannelContextMenuLink channel={channel} serverId={serverId} href={href} dormant={false}>
        {row}
      </ChannelContextMenuLink>
    );
  return (
    <View>
      <Link href={href} asChild>
        <Link.Trigger>{row}</Link.Trigger>
      </Link>
      {menuKey > 0 ? (
        <ChannelAndroidMenu key={menuKey} channel={channel} serverId={serverId} onClose={() => setMenuKey(0)} />
      ) : null}
    </View>
  );
}
