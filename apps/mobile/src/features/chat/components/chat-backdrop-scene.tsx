import { type ChatBackdropScene, paintChatBackdropScene } from "@openbot/brand/chat-backdrop-scenes";
import {
  AlphaType,
  Canvas,
  ColorType,
  createPicture,
  FilterMode,
  MipmapMode,
  Picture,
  Skia,
  type SkPicture,
} from "@shopify/react-native-skia";
import { useEffect, useRef, useState } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { type BackdropPixels, createBackdropPixels } from "../model/backdrop-pixels";

const CELL = 6;
const FRAME_MS = 66;
const STILL_TIME = 42;
let lastTime = STILL_TIME;

const EMPTY = createPicture(() => undefined);

function framePicture(
  pixels: BackdropPixels,
  scene: ChatBackdropScene,
  width: number,
  height: number,
  time: number,
  dark: boolean,
) {
  paintChatBackdropScene(pixels, { scene, width, height, time, dark });
  const data = Skia.Data.fromBytes(pixels.bytes);
  const image = Skia.Image.MakeImage(
    { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Opaque },
    data,
    width * 4,
  );
  data.dispose();
  if (!image) return EMPTY;
  const size = { width: width * CELL, height: height * CELL };
  const picture = createPicture((canvas) => {
    canvas.drawImageRectOptions(
      image,
      Skia.XYWHRect(0, 0, width, height),
      Skia.XYWHRect(0, 0, size.width, size.height),
      FilterMode.Nearest,
      MipmapMode.None,
      Skia.Paint(),
    );
  }, size);
  image.dispose();
  return picture;
}

export function ChatBackdropSceneView({
  scene,
  dark,
  animate,
}: {
  scene: ChatBackdropScene;
  dark: boolean;
  animate: boolean;
}) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const picture = useSharedValue<SkPicture>(EMPTY);
  const time = useRef(lastTime);
  const drawn = useRef<string | null>(null);
  const onLayout = (event: LayoutChangeEvent) => {
    const width = Math.max(1, Math.ceil(event.nativeEvent.layout.width / CELL));
    const height = Math.max(1, Math.ceil(event.nativeEvent.layout.height / CELL));
    setSize((current) => (current?.width === width && current.height === height ? current : { width, height }));
  };

  useEffect(() => {
    if (!size) return;
    const pixels = createBackdropPixels(size.width, size.height);
    const look = `${scene}:${dark}:${size.width}x${size.height}`;
    const draw = (at: number) => {
      time.current = at;
      if (animate) lastTime = at;
      drawn.current = look;
      picture.set(framePicture(pixels, scene, size.width, size.height, at, dark));
    };
    if (!animate) {
      if (drawn.current !== look) draw(time.current);
      return;
    }
    const from = time.current;
    const start = Date.now();
    draw(from);
    const timer = setInterval(() => draw(from + (Date.now() - start) / 1000), FRAME_MS);
    return () => clearInterval(timer);
  }, [scene, dark, animate, size, picture]);

  return (
    <View style={{ flex: 1 }} onLayout={onLayout} pointerEvents="none">
      {size ? (
        <Canvas style={{ flex: 1 }} accessible={false} accessibilityElementsHidden pointerEvents="none">
          <Picture picture={picture} />
        </Canvas>
      ) : null}
    </View>
  );
}
