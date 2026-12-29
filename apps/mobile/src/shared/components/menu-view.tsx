import {
  type MenuAction,
  type MenuComponentProps,
  type MenuComponentRef,
  MenuView as SystemMenuView,
} from "@expo/ui/community/menu";
import type { Ref } from "react";
import { View } from "react-native";
import { RowContextMenu } from "@/shared/components/row-context-menu";

export type { MenuAction, MenuComponentRef } from "@expo/ui/community/menu";

type MenuViewProps = MenuComponentProps & { ref?: Ref<MenuComponentRef> };

function withHeading(actions: MenuAction[], title: string | undefined): MenuAction[] {
  return title ? [{ title, displayInline: true, subactions: actions }] : actions;
}

function LongPressMenuView({
  ref,
  colorScheme = "light",
  actions,
  title,
  style,
  onPressAction,
  children,
}: MenuViewProps) {
  return (
    <View style={style}>
      <RowContextMenu
        ref={ref}
        colorScheme={colorScheme}
        loadActions={() => withHeading(actions, title)}
        onAction={(id) => onPressAction?.({ nativeEvent: { event: id } })}
      >
        <View>{children}</View>
      </RowContextMenu>
    </View>
  );
}

export function MenuView(props: MenuViewProps) {
  return props.shouldOpenOnLongPress ? <LongPressMenuView {...props} /> : <SystemMenuView {...props} />;
}
