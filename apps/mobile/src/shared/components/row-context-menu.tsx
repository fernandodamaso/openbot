import { type Href, Link } from "expo-router";
import type { ReactElement, Ref } from "react";
import { View } from "react-native";
import type { MenuAction, MenuComponentRef } from "@/shared/components/menu-view";
import { useHoldToLoad } from "@/shared/components/use-hold-to-load";

const UNUSED_HREF: Href = "/";
const ignorePress = (event: { preventDefault: () => void }) => event.preventDefault();

export interface RowContextMenuProps {
  ref?: Ref<MenuComponentRef>;
  colorScheme: "light" | "dark";
  loadActions: () => MenuAction[];
  onAction: (id: string) => void;
  onHeld?: () => void;
  children: ReactElement;
}

function menuItems(actions: readonly MenuAction[], onAction: (id: string) => void) {
  return actions.map((action) => {
    if (action.attributes?.hidden) return null;
    const id = action.id ?? action.title;
    const icon = typeof action.image === "string" ? action.image : undefined;
    if (action.subactions)
      return (
        <Link.Menu key={id} title={action.title} icon={icon} inline={action.displayInline}>
          {menuItems(action.subactions, onAction)}
        </Link.Menu>
      );
    return (
      <Link.MenuAction
        key={id}
        icon={icon}
        isOn={action.state === "on"}
        disabled={action.attributes?.disabled}
        destructive={action.attributes?.destructive}
        onPress={() => onAction(id)}
      >
        {action.title}
      </Link.MenuAction>
    );
  });
}

export function RowContextMenu({ loadActions, onAction, onHeld, children }: RowContextMenuProps) {
  const { loaded, touchHandlers } = useHoldToLoad(onHeld);
  return (
    <Link href={UNUSED_HREF} asChild onPress={ignorePress}>
      <Link.Trigger>
        <View role="none" {...touchHandlers}>
          {children}
        </View>
      </Link.Trigger>
      <Link.Menu>{loaded ? menuItems(loadActions(), onAction) : null}</Link.Menu>
    </Link>
  );
}
