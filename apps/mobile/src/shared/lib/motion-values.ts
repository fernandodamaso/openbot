import { cubicBezier, Easing } from "react-native-reanimated";

export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
export const EASE_OUT_FN = Easing.bezierFn(0.23, 1, 0.32, 1);
export const EASE_OUT_CSS = cubicBezier(0.23, 1, 0.32, 1);

export const MOTION_MS = { fast: 120, close: 200, move: 240, open: 280 } as const;

export const PANEL_SPRING = {
  mass: 1,
  stiffness: 440,
  damping: 42,
  energyThreshold: 1e-5,
  overshootClamping: true,
} as const;
