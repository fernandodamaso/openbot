import { Host } from "@expo/ui";
import { Group, RNHostView } from "@expo/ui/swift-ui";
import { blur } from "@expo/ui/swift-ui/modifiers";
import type { ReactElement } from "react";

const SOFT = [blur(5)];

export function SoftTitle({ children }: { children: ReactElement }) {
  return (
    <Host pointerEvents="none" ignoreSafeArea="all" style={{ flex: 1 }}>
      <Group modifiers={SOFT}>
        <RNHostView>{children}</RNHostView>
      </Group>
    </Host>
  );
}
