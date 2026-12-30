import { Typography } from "heroui-native";
import { useCallback, useEffect, useRef } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptics } from "@/shared/lib/haptics";
import { useReducedMotion } from "@/shared/lib/motion";
import type { WheelPickerProps } from "./wheel-picker.types";

const ROW_HEIGHT = 44;
const ROWS_BESIDE = 2;
const WHEEL_HEIGHT = ROW_HEIGHT * (2 * ROWS_BESIDE + 1);

function tick() {
  void haptics.selection();
}

export function WheelPicker({ label, value, options, onChange }: WheelPickerProps) {
  const reducedMotion = useReducedMotion();
  const list = useAnimatedRef<Animated.ScrollView>();
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const last = options.length - 1;
  const start = useRef(index * ROW_HEIGHT).current;
  const offset = useSharedValue(start);
  const resting = useRef(index);
  const touched = useSharedValue(false);

  useEffect(() => {
    if (resting.current === index) return;
    resting.current = index;
    list.current?.scrollTo({ y: index * ROW_HEIGHT, animated: !reducedMotion });
  }, [index, list, reducedMotion]);

  const settle = useCallback(
    (next: number) => {
      const option = options[next];
      if (!option || resting.current === next) return;
      resting.current = next;
      onChange(option.value);
    },
    [onChange, options],
  );
  const choose = useCallback(
    (next: number) => {
      const option = options[next];
      if (option) onChange(option.value);
    },
    [onChange, options],
  );
  const onScroll = useAnimatedScrollHandler(
    {
      onBeginDrag: () => {
        touched.set(true);
      },
      onScroll: ({ contentOffset }) => {
        const before = Math.round(offset.get() / ROW_HEIGHT);
        offset.set(contentOffset.y);
        const now = Math.round(contentOffset.y / ROW_HEIGHT);
        if (touched.get() && now !== before && now >= 0 && now <= last) scheduleOnRN(tick);
      },
      onEndDrag: ({ contentOffset }) => {
        const row = Math.round(contentOffset.y / ROW_HEIGHT);
        if (Math.abs(contentOffset.y - row * ROW_HEIGHT) < 1) scheduleOnRN(settle, row);
      },
      onMomentumEnd: ({ contentOffset }) => {
        if (!touched.get()) return;
        touched.set(false);
        scheduleOnRN(settle, Math.round(contentOffset.y / ROW_HEIGHT));
      },
    },
    [last, offset, settle, touched],
  );

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: options[index]?.label }}
      accessibilityActions={[{ name: "decrement" }, { name: "increment" }]}
      onAccessibilityAction={({ nativeEvent }) => choose(index + (nativeEvent.actionName === "increment" ? 1 : -1))}
      className="flex-1"
      style={{ height: WHEEL_HEIGHT }}
    >
      <View
        pointerEvents="none"
        className="absolute right-0 left-0 rounded-xl bg-grouped"
        style={{ top: ROWS_BESIDE * ROW_HEIGHT, height: ROW_HEIGHT }}
      />
      <Animated.ScrollView
        ref={list}
        contentOffset={{ x: 0, y: start }}
        contentContainerStyle={{ paddingVertical: ROWS_BESIDE * ROW_HEIGHT }}
        snapToInterval={ROW_HEIGHT}
        decelerationRate="fast"
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={1}
        onScroll={onScroll}
      >
        {options.map((option, row) => (
          <WheelRow
            key={option.value}
            text={option.label}
            row={row}
            offset={offset}
            flat={reducedMotion}
            onPress={() => choose(row)}
          />
        ))}
      </Animated.ScrollView>
    </View>
  );
}

function WheelRow({
  text,
  row,
  offset,
  flat,
  onPress,
}: {
  text: string;
  row: number;
  offset: SharedValue<number>;
  flat: boolean;
  onPress: () => void;
}) {
  const style = useAnimatedStyle(() => {
    const distance = Math.abs(offset.get() / ROW_HEIGHT - row);
    return {
      opacity: interpolate(distance, [0, 1, ROWS_BESIDE + 0.5], [1, 0.5, 0.12], Extrapolation.CLAMP),
      transform: [{ scale: flat ? 1 : interpolate(distance, [0, ROWS_BESIDE], [1, 0.86], Extrapolation.CLAMP) }],
    };
  }, [flat, offset, row]);
  return (
    <Pressable className="items-center justify-center px-2" style={{ height: ROW_HEIGHT }} onPress={onPress}>
      <Animated.View style={style}>
        <Typography.Heading type="h4" numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {text}
        </Typography.Heading>
      </Animated.View>
    </Pressable>
  );
}
