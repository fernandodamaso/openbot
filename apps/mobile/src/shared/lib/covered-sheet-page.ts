import { useIsFocused } from "expo-router";
import type { NativeStackNavigationProp } from "expo-router/native-stack";
import { type ParamListBase, useNavigation, useRoute } from "expo-router/react-navigation";
import { useEffect, useState } from "react";
import { isAndroid } from "@/shared/lib/platform";

const pageShownListeners = new Set<(stackKey: string) => void>();

export function useCoveredSheetPage(): boolean {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const { key: routeKey } = useRoute();
  const focused = useIsFocused();
  const [covered, setCovered] = useState(false);
  if (focused && covered) setCovered(false);
  useEffect(() => {
    if (!isAndroid) return;
    const isTopPage = () => {
      const { index, routes } = navigation.getState();
      return routes[index]?.key === routeKey;
    };
    const onPageShown = (stackKey: string) => {
      if (stackKey === navigation.getState().key && !isTopPage()) setCovered(true);
    };
    pageShownListeners.add(onPageShown);
    const stopState = navigation.addListener("state", () => {
      if (isTopPage()) setCovered(false);
    });
    const stopTransition = navigation.addListener("transitionEnd", (event) => {
      if (event.data.closing) return;
      for (const listener of pageShownListeners) listener(navigation.getState().key);
    });
    return () => {
      pageShownListeners.delete(onPageShown);
      stopState();
      stopTransition();
    };
  }, [navigation, routeKey]);
  return covered && !focused;
}
