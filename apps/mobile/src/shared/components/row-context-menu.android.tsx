import { View } from "react-native";
import { type MenuAction, MenuView } from "@/shared/components/menu-view";
import type { RowContextMenuProps } from "@/shared/components/row-context-menu";
import { useHoldToLoad } from "@/shared/components/use-hold-to-load";

const NO_ACTIONS: MenuAction[] = [];

export function RowContextMenu({ ref, colorScheme, loadActions, onAction, onHeld, children }: RowContextMenuProps) {
  const { loaded, touchHandlers } = useHoldToLoad(onHeld);
  return (
    <View {...touchHandlers}>
      <MenuView
        ref={ref}
        colorScheme={colorScheme}
        shouldOpenOnLongPress
        actions={loaded ? loadActions() : NO_ACTIONS}
        onPressAction={(event) => onAction(event.nativeEvent.event)}
      >
        {children}
      </MenuView>
    </View>
  );
}
