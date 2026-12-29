import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { haptics } from "@/shared/lib/haptics";
import { EASE_OUT, MOTION_MS } from "@/shared/lib/motion-values";
import { movePosition, orderOf, type Positions, positionsOf, selectionHaptic } from "@/shared/lib/sort-positions";
import { GripVertical } from "@/shared/ui/icons";

export const SERVER_ROW_HEIGHT = 64;
const HOLD_MS = 350;
const SHIFT = { duration: 180, reduceMotion: ReduceMotion.System } as const;
const LIFT_SCALE = 0.02;
const LIFT = { duration: MOTION_MS.fast, easing: EASE_OUT, reduceMotion: ReduceMotion.System } as const;
const SETTLE = { dampingRatio: 1, duration: 220, reduceMotion: ReduceMotion.System } as const;

interface DragState {
  positions: SharedValue<Positions>;
  activeId: SharedValue<string | null>;
  startY: SharedValue<number>;
  offset: SharedValue<number>;
  lift: SharedValue<number>;
}

type SortActivation = "handle" | "hold";

interface SortableServerListProps {
  activation?: SortActivation;
  color: string;
  ids: string[];
  renderRow: (id: string) => ReactNode;
  onDragActive: (active: boolean) => void;
  onReorder: (ids: string[]) => boolean;
  rowHeight?: number;
}

export function SortableServerList({
  activation = "handle",
  color,
  ids,
  renderRow,
  onDragActive,
  onReorder,
  rowHeight = SERVER_ROW_HEIGHT,
}: SortableServerListProps) {
  const signature = ids.join("\n");
  const drag: DragState = {
    positions: useSharedValue(positionsOf(ids)),
    activeId: useSharedValue<string | null>(null),
    startY: useSharedValue(0),
    offset: useSharedValue(0),
    lift: useSharedValue(0),
  };
  const { positions } = drag;

  useEffect(() => {
    positions.set(positionsOf(signature ? signature.split("\n") : []));
  }, [positions, signature]);

  const finish = (order: string[]) => {
    onDragActive(false);
    if (order.join("\n") === signature) return;
    if (onReorder(order)) return;
    positions.set(positionsOf(signature.split("\n")));
    void haptics.notification("error");
  };

  return (
    <View style={{ height: ids.length * rowHeight }}>
      {ids.map((id) => (
        <SortableServerRow
          key={id}
          activation={activation}
          color={color}
          count={ids.length}
          drag={drag}
          id={id}
          onDragActive={onDragActive}
          rowHeight={rowHeight}
          onDrop={finish}
        >
          {renderRow(id)}
        </SortableServerRow>
      ))}
    </View>
  );
}

interface SortableServerRowProps {
  activation: SortActivation;
  children: ReactNode;
  color: string;
  count: number;
  drag: DragState;
  id: string;
  onDragActive: (active: boolean) => void;
  onDrop: (order: string[]) => void;
  rowHeight: number;
}

function SortableServerRow({
  activation,
  children,
  color,
  count,
  drag,
  id,
  onDragActive,
  onDrop,
  rowHeight,
}: SortableServerRowProps) {
  const { activeId, lift, offset, positions, startY } = drag;
  const start = activation === "hold" ? Gesture.Pan().activateAfterLongPress(HOLD_MS) : Gesture.Pan().minDistance(0);
  const pan = start
    .onStart(() => {
      activeId.set(id);
      startY.set((positions.get()[id] ?? 0) * rowHeight);
      offset.set(0);
      lift.set(withTiming(1, LIFT));
      scheduleOnRN(onDragActive, true);
      scheduleOnRN(selectionHaptic);
    })
    .onUpdate((event) => {
      const start = startY.get();
      const next = Math.max(-start, Math.min((count - 1) * rowHeight - start, event.translationY));
      offset.set(next);
      const target = Math.round((start + next) / rowHeight);
      if (target !== positions.get()[id]) {
        positions.set(movePosition(positions.get(), id, target));
        scheduleOnRN(selectionHaptic);
      }
    })
    .onFinalize(() => {
      if (activeId.get() !== id) return;
      lift.set(withTiming(0, LIFT));
      const settled = (positions.get()[id] ?? 0) * rowHeight - startY.get();
      offset.set(
        withSpring(settled, SETTLE, (finished) => {
          if (!finished) return;
          activeId.set(null);
          scheduleOnRN(onDrop, orderOf(positions.get()));
        }),
      );
    });

  const style = useAnimatedStyle(() => {
    const active = activeId.get();
    if (active === id)
      return {
        transform: [{ translateY: startY.get() + offset.get() }, { scale: 1 + LIFT_SCALE * lift.get() }],
        zIndex: 10,
      };
    const y = (positions.get()[id] ?? 0) * rowHeight;
    return { transform: [{ translateY: active === null ? y : withTiming(y, SHIFT) }, { scale: 1 }], zIndex: 0 };
  });

  const frame = { height: rowHeight, left: 0, position: "absolute", right: 0, top: 0 } as const;
  if (activation === "hold")
    return (
      <Animated.View style={[frame, style]}>
        <GestureDetector gesture={pan}>
          <View className="flex-1">{children}</View>
        </GestureDetector>
      </Animated.View>
    );
  return (
    <Animated.View style={[frame, style]}>
      <View className="flex-1 flex-row items-center">
        <View className="min-w-0 flex-1">{children}</View>
        <GestureDetector gesture={pan}>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="w-11 items-center justify-center self-stretch"
            hitSlop={8}
          >
            <GripVertical color={color} size={20} />
          </View>
        </GestureDetector>
      </View>
    </Animated.View>
  );
}
