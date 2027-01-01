import type { NativeStackHeaderProps } from "expo-router/native-stack";
import { HeaderHeightContext, HeaderShownContext, NavigationContext } from "expo-router/react-navigation";
import { type PropsWithChildren, type ReactNode, type Ref, useContext, useLayoutEffect, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  type ScrollViewProps,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from "react-native-keyboard-controller";
import { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { withUniwind } from "uniwind";
import { AndroidBlurHeader, AndroidBlurTarget } from "@/shared/components/android-header-blur";
import { ANDROID_BLUR } from "@/shared/components/glass-capsule";
import { SheetScrollEdgeEffect } from "@/shared/components/sheet-scroll-edge-effect";
import { useCoveredSheetPage } from "@/shared/lib/covered-sheet-page";
import { isAndroid, isIOS } from "@/shared/lib/platform";
import { isSheetHeader } from "@/shared/lib/sheet-header";

const StyledKeyboardAwareScrollView = withUniwind(KeyboardAwareScrollView);
const HEADER_BLUR_SCROLL = 32;
const COVERED_PAGE_TOUCH_BOUNDS = { transform: [{ scale: 4 }] };

interface SheetScrollViewProps extends PropsWithChildren {
  className?: string;
  contentContainerClassName?: string;
  header?: ReactNode;
  headerOverlaysContent?: boolean;
  scrollEdgeEffect?: boolean;
  keyboardDismissMode?: ScrollViewProps["keyboardDismissMode"];
  keyboardShouldPersistTaps?: ScrollViewProps["keyboardShouldPersistTaps"];
  keyboardAware?: boolean;
  androidNativeHeader?: boolean;
  androidHeaderClearAtTop?: boolean;
  scrollRef?: Ref<KeyboardAwareScrollViewRef>;
  onScroll?: ScrollViewProps["onScroll"];
  onContentSizeChange?: ScrollViewProps["onContentSizeChange"];
  scrollEnabled?: boolean;
}

export function SheetScrollView({
  children,
  className = "bg-sheet",
  contentContainerClassName,
  header,
  headerOverlaysContent = true,
  scrollEdgeEffect = true,
  keyboardDismissMode,
  keyboardShouldPersistTaps,
  keyboardAware = true,
  androidNativeHeader = false,
  androidHeaderClearAtTop = false,
  scrollRef,
  onScroll,
  onContentSizeChange,
  scrollEnabled = true,
}: SheetScrollViewProps) {
  const headerHeight = useContext(HeaderHeightContext) ?? 0;
  const headerShown = useContext(HeaderShownContext);
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const [sheetWidth, setSheetWidth] = useState<number | null>(null);
  const covered = useCoveredSheetPage();
  const sideInsets = sheetWidth === null || sheetWidth >= windowWidth - 1;
  const androidCustomHeader = isAndroid && headerShown && !header && headerOverlaysContent && !androidNativeHeader;
  const androidBlurHeader = ANDROID_BLUR && androidCustomHeader;
  const blurTarget = useRef<ViewInstance>(null);
  const navigation = useContext(NavigationContext);
  const headerBlurShown = useSharedValue(androidHeaderClearAtTop ? 0 : 1);
  const clearHeader = androidBlurHeader && androidHeaderClearAtTop;
  const handleScroll: ScrollViewProps["onScroll"] = clearHeader
    ? (event) => {
        headerBlurShown.set(Math.min(1, Math.max(0, event.nativeEvent.contentOffset.y / HEADER_BLUR_SCROLL)));
        onScroll?.(event);
      }
    : onScroll;
  useLayoutEffect(() => {
    if (!androidCustomHeader || !navigation) return;
    navigation.setOptions({
      headerTransparent: androidBlurHeader,
      header: ({ options, back, navigation: stack }: NativeStackHeaderProps) => (
        <AndroidBlurHeader
          options={options}
          back={back}
          navigation={stack}
          blurTarget={blurTarget}
          underStatusBar={!isSheetHeader(options)}
          blurShown={clearHeader ? headerBlurShown : undefined}
        />
      ),
    });
    return () => navigation.setOptions({ header: undefined, headerTransparent: false });
  }, [androidBlurHeader, androidCustomHeader, clearHeader, headerBlurShown, navigation]);
  const nativeHeader = isIOS && headerShown && !header;
  const nativeInsets = nativeHeader && headerOverlaysContent;
  const stickyEdge = scrollEdgeEffect && !nativeHeader;
  const showCustomEdge = stickyEdge && isIOS;
  const androidFade = isAndroid && !header && (headerShown || scrollEdgeEffect) && !androidBlurHeader;
  const [viewportHeight, setViewportHeight] = useState(0);
  const androidScrollProps = isAndroid
    ? {
        nestedScrollEnabled: true,
        onLayout: (event: LayoutChangeEvent) => setViewportHeight(event.nativeEvent.layout.height),
        contentContainerStyle: viewportHeight > 0 ? { minHeight: viewportHeight + 1 } : undefined,
      }
    : null;

  return (
    <View
      collapsable={isAndroid ? false : undefined}
      style={[{ flex: 1 }, covered ? COVERED_PAGE_TOUCH_BOUNDS : null]}
      onLayout={(event) => setSheetWidth(event.nativeEvent.layout.width)}
    >
      <AndroidBlurTarget target={blurTarget} surface="sheet" enabled={androidBlurHeader}>
        <StyledKeyboardAwareScrollView
          ref={scrollRef}
          className={className}
          enabled={keyboardAware}
          bottomOffset={16}
          disableScrollOnKeyboardHide
          mode="insets"
          automaticallyAdjustKeyboardInsets={false}
          style={[
            { flex: 1 },
            nativeInsets && sideInsets ? { marginLeft: insets.left, marginRight: insets.right } : null,
          ]}
          alwaysBounceVertical={false}
          {...androidScrollProps}
          overScrollMode="auto"
          contentInsetAdjustmentBehavior={nativeInsets ? "always" : nativeHeader ? "never" : "automatic"}
          keyboardDismissMode={keyboardDismissMode}
          keyboardShouldPersistTaps={keyboardShouldPersistTaps}
          showsVerticalScrollIndicator={false}
          scrollEnabled={scrollEnabled}
          stickyHeaderIndices={stickyEdge ? [0] : undefined}
          onScroll={handleScroll}
          scrollEventThrottle={handleScroll ? 16 : undefined}
          onContentSizeChange={onContentSizeChange}
        >
          <View
            className={isAndroid && stickyEdge && header ? "z-10 bg-sheet" : "z-10"}
            style={header ? undefined : { height: 1, marginBottom: -1 }}
          >
            {showCustomEdge ? (
              <SheetScrollEdgeEffect
                surface="sheet"
                style={
                  header
                    ? { bottom: -24, left: 0, position: "absolute", right: 0, top: 0 }
                    : { height: 34, left: 0, position: "absolute", right: 0, top: 0 }
                }
              />
            ) : null}
            {header}
          </View>
          {androidBlurHeader ? <View style={{ height: headerHeight }} /> : null}
          <View
            style={sideInsets && !nativeInsets ? { paddingLeft: insets.left, paddingRight: insets.right } : undefined}
          >
            <View className={contentContainerClassName}>{children}</View>
          </View>
        </StyledKeyboardAwareScrollView>
      </AndroidBlurTarget>
      {nativeInsets ? (
        <SheetScrollEdgeEffect
          surface="sheet"
          style={{ position: "absolute", top: 0, left: 0, right: 0, height: headerHeight + 48 }}
        />
      ) : null}
      {androidFade ? (
        <SheetScrollEdgeEffect
          surface="sheet"
          style={{ position: "absolute", top: 0, left: 0, right: 0, height: 32 }}
        />
      ) : null}
    </View>
  );
}
