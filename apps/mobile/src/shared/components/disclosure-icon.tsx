import { View } from "react-native";
import Animated from "react-native-reanimated";
import { useReducedMotion } from "@/shared/lib/motion";
import { EASE_OUT_CSS, MOTION_MS } from "@/shared/lib/motion-values";
import { END_X, MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown } from "@/shared/ui/icons";

interface DisclosureIconProps {
  open: boolean;
  size: number;
  color: string;
}

function useTransition(property: "transform" | "opacity") {
  const reducedMotion = useReducedMotion();
  return {
    transitionProperty: property,
    transitionDuration: reducedMotion ? 0 : MOTION_MS.close,
    transitionTimingFunction: EASE_OUT_CSS,
  };
}

export function DisclosureChevron({
  open,
  size,
  color,
  closed = "end",
}: DisclosureIconProps & { closed?: "end" | "down" }) {
  const transition = useTransition("transform");
  const openRotation = closed === "end" ? `${90 * END_X}deg` : "180deg";
  return (
    <Animated.View style={{ transform: [{ rotate: open ? openRotation : "0deg" }], ...transition }}>
      {closed === "end" ? (
        <ChevronRight size={size} color={color} style={MIRROR_IN_RTL} />
      ) : (
        <ChevronDown size={size} color={color} />
      )}
    </Animated.View>
  );
}

export function DisclosureToggle({ open, size, color }: DisclosureIconProps) {
  const transition = useTransition("opacity");
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View className="absolute inset-0" style={{ opacity: open ? 0 : 1, ...transition }}>
        <ChevronsUpDown size={size} color={color} />
      </Animated.View>
      <Animated.View className="absolute inset-0" style={{ opacity: open ? 1 : 0, ...transition }}>
        <ChevronsDownUp size={size} color={color} />
      </Animated.View>
    </View>
  );
}
