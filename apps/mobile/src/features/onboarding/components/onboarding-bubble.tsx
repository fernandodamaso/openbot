import { Typography } from "heroui-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, { LinearTransition, ReduceMotion } from "react-native-reanimated";

import {
  type OnboardingMotion,
  popEntering,
  swapEntering,
  swapExiting,
} from "@/features/onboarding/components/onboarding-motion";
import { readableOn } from "@/features/onboarding/model/onboarding-colors";
import { EASE_OUT_CSS } from "@/shared/lib/motion-values";
import { SPLASH_EASE_OUT } from "@/shared/lib/splash-motion";

export const TYPING_MS = 700;
const DOT = {
  from: { opacity: 0.35, transform: [{ translateY: 0 }] },
  to: { opacity: 1, transform: [{ translateY: -3 }] },
};
const RESIZE = LinearTransition.duration(180).easing(SPLASH_EASE_OUT).reduceMotion(ReduceMotion.System);

function TypingDots({ color }: { color: string }) {
  return (
    <View className="h-7 flex-row items-center gap-1.5 px-1">
      {[0, 1, 2].map((index) => (
        <Animated.View
          key={index}
          className="size-2 rounded-full"
          style={{
            backgroundColor: color,
            animationName: DOT,
            animationDuration: 360,
            animationDelay: index * 120,
            animationDirection: "alternate",
            animationIterationCount: "infinite",
            animationTimingFunction: EASE_OUT_CSS,
          }}
        />
      ))}
    </View>
  );
}

export function SpeechBubble({
  text,
  textKey = text,
  motion,
  tail,
  delay,
  color,
}: {
  text: string;
  textKey?: string;
  motion: OnboardingMotion;
  tail: "bottom" | "top";
  delay: number;
  color: string;
}) {
  const typing = motion === "full";
  const ink = readableOn(color);
  const [spoken, setSpoken] = useState(!typing);
  useEffect(() => {
    if (spoken) return;
    const timer = setTimeout(() => setSpoken(true), delay + TYPING_MS);
    return () => clearTimeout(timer);
  }, [delay, spoken]);

  return (
    <Animated.View
      entering={popEntering(motion, delay)}
      layout={motion === "none" ? undefined : RESIZE}
      className={tail === "bottom" ? "items-center self-center" : "items-start self-start"}
    >
      {tail === "top" ? <Tail placement="top" color={color} /> : null}
      <View
        className="max-w-80 rounded-[22px] px-4 py-3"
        style={{ borderCurve: "continuous", backgroundColor: color }}
        accessibilityLiveRegion="polite"
      >
        {spoken ? (
          <Animated.View key={textKey} entering={swapEntering(motion)} exiting={swapExiting(motion)}>
            <Typography.Heading
              type="h4"
              accessibilityRole="header"
              align={tail === "bottom" ? "center" : "start"}
              className="tracking-openbot-tight"
              style={{ color: ink }}
            >
              {text}
            </Typography.Heading>
          </Animated.View>
        ) : (
          <TypingDots color={ink} />
        )}
      </View>
      {tail === "bottom" ? <Tail placement="bottom" color={color} /> : null}
    </Animated.View>
  );
}

function Tail({ placement, color }: { placement: "top" | "bottom"; color: string }) {
  return (
    <View
      className="size-3.5"
      style={{
        backgroundColor: color,
        transform: [{ rotate: "45deg" }],
        marginTop: placement === "bottom" ? -8 : 0,
        marginBottom: placement === "top" ? -8 : 0,
        marginLeft: placement === "top" ? 20 : 0,
        borderRadius: 3,
      }}
    />
  );
}
