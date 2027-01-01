import { useThemeColor } from "heroui-native/hooks";
import { useRef, useState } from "react";
import { Keyboard, Pressable, TextInput, type TextInputInstance, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBottomFieldMetrics } from "@/shared/components/bottom-field-metrics";
import { GlassCapsule } from "@/shared/components/glass-capsule";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import { selectionColorProps } from "@/shared/lib/selection-color";
import { useText } from "@/shared/lib/text";
import { fieldDirectionStyle } from "@/shared/lib/text-direction";
import { useLiquidGlass } from "@/shared/lib/use-liquid-glass";
import { ChevronDown, CircleX, Search } from "@/shared/ui/icons";

const KEYBOARD_GAP = 8;

export function MarketplaceSearchBar({
  query,
  onQueryChange,
  label,
  placeholder,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  label: string;
  placeholder: string;
}) {
  const { t } = useText();
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const insets = useSafeAreaInsets();
  const liquidGlass = useLiquidGlass();
  const reduced = useReducedMotion();
  const [foreground, muted, fieldBackground] = useThemeColor(["foreground", "muted", "default"]);
  const { height: fieldHeight, bottomGap } = useBottomFieldMetrics();
  const { height: keyboardHeight } = useReanimatedKeyboardAnimation();
  const barStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, Math.abs(keyboardHeight.get()) - (bottomGap - KEYBOARD_GAP)) }],
  }));
  const showsClose = focused || query.length > 0;

  function close() {
    void haptics.impact("soft");
    input.current?.blur();
    Keyboard.dismiss();
    onQueryChange("");
    setFocused(false);
  }

  return (
    <Animated.View
      className="absolute flex-row items-center gap-2"
      pointerEvents="box-none"
      style={[{ bottom: bottomGap, left: insets.left + 16, right: insets.right + 16 }, barStyle]}
    >
      <View className="min-w-0 flex-1">
        <GlassCapsule liquidGlass={liquidGlass} fallbackBackground={fieldBackground} height={fieldHeight}>
          <View className="flex-1 flex-row items-center gap-2 pr-3 pl-4">
            <Search color={String(muted)} size={18} />
            <TextInput
              ref={input}
              value={query}
              onChangeText={onQueryChange}
              onFocus={() => {
                void haptics.impact("soft");
                setFocused(true);
              }}
              onBlur={() => setFocused(false)}
              placeholder={placeholder}
              placeholderTextColor={String(muted)}
              accessibilityLabel={label}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              submitBehavior="blurAndSubmit"
              {...selectionColorProps(String(foreground))}
              className="h-10 min-w-0 flex-1 font-sans text-foreground"
              style={{
                fontSize: 16,
                lineHeight: 20,
                paddingBottom: 0,
                paddingTop: 0,
                textAlignVertical: "center",
                ...fieldDirectionStyle(query),
              }}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("mobile.marketplace.search.clear")}
                hitSlop={8}
                className="items-center justify-center px-1"
                onPress={() => {
                  void haptics.impact("soft");
                  onQueryChange("");
                }}
              >
                <CircleX color={String(muted)} size={18} />
              </Pressable>
            ) : null}
          </View>
        </GlassCapsule>
      </View>
      {showsClose ? (
        <Animated.View
          entering={reduced ? undefined : FadeIn.duration(200)}
          exiting={reduced ? undefined : FadeOut.duration(160)}
        >
          <GlassCapsule
            liquidGlass={liquidGlass}
            fallbackBackground={fieldBackground}
            width={fieldHeight}
            height={fieldHeight}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mobile.marketplace.search.close")}
              className="flex-1 items-center justify-center"
              hitSlop={4}
              style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
              onPress={close}
            >
              <ChevronDown color={String(foreground)} size={22} />
            </Pressable>
          </GlassCapsule>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
