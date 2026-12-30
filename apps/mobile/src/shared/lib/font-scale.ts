import { useSyncExternalStore } from "react";
import { Dimensions, type ScaledSize } from "react-native";
import { useTextScale } from "@/features/settings/model/text-size-store";

const listeners = new Set<() => void>();
let subscription: ReturnType<typeof Dimensions.addEventListener> | null = null;
let systemFontScale = Dimensions.get("window").fontScale;

function subscribeSystemFontScale(listener: () => void): () => void {
  if (listeners.size === 0) {
    systemFontScale = Dimensions.get("window").fontScale;
    subscription = Dimensions.addEventListener("change", ({ window }: { window: ScaledSize }) => {
      if (window.fontScale === systemFontScale) return;
      systemFontScale = window.fontScale;
      for (const notify of listeners) notify();
    });
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      subscription?.remove();
      subscription = null;
    }
  };
}

function getSystemFontScale(): number {
  return listeners.size > 0 ? systemFontScale : Dimensions.get("window").fontScale;
}

export function useSystemFontScale(): number {
  return useSyncExternalStore(subscribeSystemFontScale, getSystemFontScale, getSystemFontScale);
}

export function useFontScale(): number {
  return useSystemFontScale() * useTextScale();
}
