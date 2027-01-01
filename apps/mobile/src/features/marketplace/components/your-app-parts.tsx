import { Typography } from "heroui-native";
import { type ReactElement, type RefObject, useRef } from "react";
import { Pressable, type PressableProps, View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import type { MenuComponentRef } from "@/shared/components/menu-view";
import { RowContextMenu } from "@/shared/components/row-context-menu";
import { haptics } from "@/shared/lib/haptics";
import { isAndroid, longPressDelay } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { typeScale } from "@/shared/lib/type-scale";
import { ChevronRight, Pause } from "@/shared/ui/icons";
import { APP_GROUP_LABELS } from "../model/app-groups";
import type { AppActions } from "../model/use-app-actions";
import { APP_STATE_KEYS, type YourApp } from "../model/your-apps";
import { ListingIcon, PlainRow } from "./marketplace-parts";

const TILE_ICON = 60;
const TILE_MIN_HEIGHT = 97;
const ROW_ICON = 44;
const BADGE = 20;
const BADGE_RING = 2.5;
const BADGE_OFFSET = -8;
const PAUSED_OPACITY = 0.42;

const isResting = (app: YourApp) => app.state === "paused" || app.state === "off";

function useAppStateText(): (app: YourApp) => string {
  const { t } = useText();
  return (app) =>
    app.state === "requests"
      ? t("mobile.marketplace.yours.requests", { count: app.requests })
      : t(APP_STATE_KEYS[app.state]);
}

function stateClassName(app: YourApp) {
  if (app.state === "requests") return "text-accent-text";
  return app.state === "attention" || app.state === "signIn" ? "text-warning-text" : "text-grouped-secondary";
}

function AppBadge({ app }: { app: YourApp }) {
  const { format } = useText();
  const [sheet, accent, onAccent, warning, control, secondary] = useCSSVariable([
    "--openbot-bg-sheet",
    "--openbot-accent",
    "--openbot-text-on-accent",
    "--openbot-warning-text",
    "--openbot-bg-control-active",
    "--openbot-text-secondary",
  ]).map(String);
  if (app.state === "connected" || app.state === "connecting") return null;
  const resting = isResting(app);
  const count = app.state === "requests";
  return (
    <View
      pointerEvents="none"
      className="absolute rounded-full"
      style={{ top: BADGE_OFFSET, right: BADGE_OFFSET, padding: BADGE_RING, backgroundColor: sheet }}
    >
      <View
        className="items-center justify-center rounded-full px-1"
        style={{ minWidth: BADGE, height: BADGE, backgroundColor: resting ? control : count ? accent : warning }}
      >
        {resting ? (
          <Pause color={secondary} fill={secondary} size={10} />
        ) : (
          <Typography.Paragraph
            allowFontScaling={false}
            className="font-semibold"
            style={{ ...typeScale.small, color: count ? onAccent : sheet }}
          >
            {count ? format.number(app.requests) : "!"}
          </Typography.Paragraph>
        )}
      </View>
    </View>
  );
}

function AppIcon({ app, size, fades = false }: { app: YourApp; size: number; fades?: boolean }) {
  return (
    <View>
      <View style={{ opacity: fades && isResting(app) ? PAUSED_OPACITY : 1 }}>
        <ListingIcon listing={app.listing} size={size} />
      </View>
      <AppBadge app={app} />
    </View>
  );
}

type AppPressProps = Pick<
  PressableProps,
  | "accessibilityRole"
  | "accessibilityLabel"
  | "accessibilityActions"
  | "onAccessibilityAction"
  | "delayLongPress"
  | "onPress"
  | "onLongPress"
>;

function useAppPress(
  app: YourApp,
  actions: AppActions,
): { press: AppPressProps; menu: RefObject<MenuComponentRef | null> } {
  const stateText = useAppStateText();
  const menu = useRef<MenuComponentRef | null>(null);
  const press: AppPressProps = {
    accessibilityRole: "button",
    accessibilityLabel: `${app.listing.name}, ${stateText(app)}`,
    accessibilityActions: actions.menu(app).map(({ id = "", title }) => ({ name: id, label: title })),
    onAccessibilityAction: ({ nativeEvent }) => actions.run(app, nativeEvent.actionName),
    delayLongPress: longPressDelay,
    onLongPress: () => {
      void haptics.longPress();
      if (isAndroid) menu.current?.show();
    },
    onPress: () => {
      void haptics.impact("soft");
      actions.open(app);
    },
  };
  return { press, menu };
}

function AppMenu({
  ref,
  app,
  actions,
  children,
}: {
  ref: RefObject<MenuComponentRef | null>;
  app: YourApp;
  actions: AppActions;
  children: ReactElement;
}) {
  const { theme } = useUniwind();
  return (
    <RowContextMenu
      ref={ref}
      colorScheme={theme === "dark" ? "dark" : "light"}
      loadActions={() => actions.menu(app)}
      onAction={(id) => actions.run(app, id)}
    >
      {children}
    </RowContextMenu>
  );
}

export function YourAppTile({ app, actions }: { app: YourApp; actions: AppActions }) {
  const stateText = useAppStateText();
  const { press, menu } = useAppPress(app, actions);
  return (
    <AppMenu ref={menu} app={app} actions={actions}>
      <Pressable
        {...press}
        className="items-center gap-2"
        style={({ pressed }) => ({ minHeight: TILE_MIN_HEIGHT, opacity: pressed ? 0.6 : 1 })}
      >
        <AppIcon app={app} size={TILE_ICON} fades />
        <View className="self-stretch">
          <Typography.Paragraph numberOfLines={1} align="center" style={typeScale.caption}>
            {app.listing.name}
          </Typography.Paragraph>
          {app.state === "connected" ? null : (
            <Typography.Paragraph
              numberOfLines={1}
              align="center"
              className={stateClassName(app)}
              style={typeScale.small}
            >
              {stateText(app)}
            </Typography.Paragraph>
          )}
        </View>
      </Pressable>
    </AppMenu>
  );
}

export function YourAppRow({ app, actions }: { app: YourApp; actions: AppActions }) {
  const { t } = useText();
  const stateText = useAppStateText();
  const { press, menu } = useAppPress(app, actions);
  const muted = String(useCSSVariable("--openbot-text-grouped-secondary"));
  const { group, description } = app.listing;
  const connected = app.state === "connected";
  return (
    <AppMenu ref={menu} app={app} actions={actions}>
      <PlainRow
        {...press}
        icon={<AppIcon app={app} size={ROW_ICON} />}
        title={app.listing.name}
        detail={connected ? (group ? t(APP_GROUP_LABELS[group]) : description) : stateText(app)}
        detailClassName={connected ? undefined : stateClassName(app)}
        trailing={<ChevronRight size={18} color={muted} style={MIRROR_IN_RTL} />}
      />
    </AppMenu>
  );
}
