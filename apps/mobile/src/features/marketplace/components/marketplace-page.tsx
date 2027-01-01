import { type PropsWithChildren, type ReactNode, useRef } from "react";
import { View, type ViewInstance } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AndroidBlurTarget } from "@/shared/components/android-header-blur";
import { GLASS_CAPSULE_HEIGHT } from "@/shared/components/glass-capsule";
import { LargeTitle, LargeTitleBar, useLargeTitleScroll } from "@/shared/components/large-title";

export function MarketplacePage({
  title,
  searchBar = null,
  children,
}: PropsWithChildren<{ title: string; searchBar?: ReactNode }>) {
  const scroll = useLargeTitleScroll();
  const blurTarget = useRef<ViewInstance>(null);
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-sheet">
      <AndroidBlurTarget target={blurTarget} surface="sheet">
        <Animated.ScrollView
          className="flex-1"
          style={{ marginLeft: insets.left, marginRight: insets.right }}
          contentInsetAdjustmentBehavior={scroll.ownsInset ? "never" : "always"}
          contentContainerStyle={{
            paddingTop: scroll.ownsInset ? scroll.headerHeight : 0,
            paddingBottom: insets.bottom + (searchBar ? GLASS_CAPSULE_HEIGHT + 32 : 20),
          }}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          onScroll={scroll.onScroll}
        >
          <LargeTitle scroll={scroll} title={title} />
          <View className="pt-2">{children}</View>
        </Animated.ScrollView>
      </AndroidBlurTarget>
      <LargeTitleBar scroll={scroll} title={title} surface="sheet" blurTarget={blurTarget} />
      {searchBar}
    </View>
  );
}
