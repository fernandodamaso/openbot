import { Typography } from "heroui-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useCSSVariable, useUniwind } from "uniwind";
import { ThinkingTextGradient } from "@/features/chat/components/thinking-text-gradient";
import type { ThreadLiveState } from "@/features/servers/model/thread-list";
import { type MenuAction, type MenuComponentRef, MenuView } from "@/shared/components/menu-view";
import { formatUpdatedAt } from "@/shared/lib/format-updated-at";
import { haptics } from "@/shared/lib/haptics";
import { EASE_OUT } from "@/shared/lib/motion-values";
import { isAndroid, longPressDelay } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { typeScale } from "@/shared/lib/type-scale";

export const THREAD_ROW_EDGE = 20;
const ROW_MIN_HEIGHT = 44;
const TITLE_IN = FadeIn.duration(260).easing(EASE_OUT).reduceMotion(ReduceMotion.System);

export function sameMenuActions(
  previous: readonly MenuAction[] | undefined,
  next: readonly MenuAction[] | undefined,
): boolean {
  return previous === next || JSON.stringify(previous) === JSON.stringify(next);
}

export function ThreadRowFrame({
  title,
  naming = false,
  grouped = false,
  archived,
  unread,
  state,
  status,
  at,
  leading,
  onPress,
  actions,
  onAction,
  slotWidth,
}: {
  title: string;
  naming?: boolean;
  grouped?: boolean;
  archived: boolean;
  unread: number;
  state: ThreadLiveState;
  status: string;
  at: string;
  leading?: ReactNode;
  onPress: () => void;
  actions?: MenuAction[];
  onAction?: (id: string) => void;
  slotWidth?: number;
}) {
  const { t, format } = useText();
  const { theme } = useUniwind();
  const [primaryColor, secondaryColor, mutedColor, accentColor, dangerColor, warningColor] = useCSSVariable([
    "--openbot-text-primary",
    "--openbot-text-secondary",
    "--openbot-text-muted",
    "--openbot-accent-text",
    "--openbot-danger-text",
    "--openbot-warning-text",
  ]);
  const titleColor = grouped || unread > 0 ? String(primaryColor) : String(secondaryColor);
  const muted = String(mutedColor);
  const accent = String(accentColor);
  const danger = String(dangerColor);
  const warning = String(warningColor);
  const menuRef = useRef<MenuComponentRef | null>(null);
  const settled = useRef(false);
  useEffect(() => {
    settled.current = true;
  }, []);
  const [measuredWidth, setMeasuredWidth] = useState<number>();
  const width = slotWidth ?? measuredWidth;
  const statusColor =
    state === "needsYou" ? warning : state === "unread" ? accent : state === "problem" ? danger : muted;
  const when = formatUpdatedAt(at, format);
  const menuItems = actions ? leafActions(actions) : [];
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("mobile.chat.threads.open", {
        title,
        status,
      })}
      accessibilityActions={menuItems.map((action) => ({ name: action.id, label: action.title }))}
      onAccessibilityAction={(event) => onAction?.(event.nativeEvent.actionName)}
      className={grouped ? "flex-row items-center gap-3 py-2.5" : "flex-row items-center gap-3 py-3"}
      style={({ pressed }) => ({
        width: actions ? width : undefined,
        minHeight: ROW_MIN_HEIGHT,
        paddingHorizontal: THREAD_ROW_EDGE,
        opacity: pressed ? 0.58 : 1,
      })}
      onPress={() => {
        void haptics.selection();
        onPress();
      }}
      delayLongPress={longPressDelay}
      onLongPress={
        actions
          ? () => {
              void haptics.longPress();
              if (isAndroid) menuRef.current?.show();
            }
          : undefined
      }
    >
      {leading}
      <View className="min-w-0 flex-1 gap-0.5">
        <View className={grouped ? "flex-row items-center gap-3" : "flex-row items-center gap-2"}>
          <Animated.View key={title} entering={settled.current ? TITLE_IN : undefined} className="min-w-0 flex-1">
            <ThinkingTextGradient
              text={title}
              enabled={naming}
              foreground={archived ? muted : titleColor}
              muted={muted}
              numberOfLines={1}
              className={unread > 0 ? "font-semibold" : "font-normal"}
              textStyle={grouped ? typeScale.rowTitle : typeScale.body}
            />
          </Animated.View>
          <Typography.Paragraph
            className={unread > 0 ? "tabular-nums text-accent-text" : "tabular-nums text-muted"}
            numberOfLines={1}
            style={typeScale.caption}
          >
            {when}
          </Typography.Paragraph>
        </View>
        {state === "working" ? (
          <ThinkingTextGradient
            text={status}
            enabled
            foreground={accent}
            muted={muted}
            numberOfLines={1}
            textStyle={typeScale.caption}
          />
        ) : (
          <Typography.Paragraph numberOfLines={1} style={[typeScale.caption, { color: statusColor }]}>
            {status}
          </Typography.Paragraph>
        )}
      </View>
    </Pressable>
  );
  if (!actions) return row;
  return (
    <View onLayout={slotWidth === undefined ? (event) => setMeasuredWidth(event.nativeEvent.layout.width) : undefined}>
      {width === undefined ? (
        row
      ) : (
        <MenuView
          {...(isAndroid
            ? { ref: menuRef, colorScheme: theme === "dark" ? ("dark" as const) : ("light" as const) }
            : null)}
          shouldOpenOnLongPress
          actions={actions}
          onPressAction={(event) => onAction?.(event.nativeEvent.event)}
        >
          {row}
        </MenuView>
      )}
    </View>
  );
}

function leafActions(actions: readonly MenuAction[]): { id: string; title: string }[] {
  return actions.flatMap((action) =>
    action.subactions
      ? leafActions(action.subactions)
      : action.attributes?.disabled || action.attributes?.hidden
        ? []
        : [{ id: action.id ?? action.title, title: action.title }],
  );
}
