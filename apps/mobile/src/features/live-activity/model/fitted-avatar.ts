import { FilterMode, ImageFormat, MipmapMode, Skia } from "@shopify/react-native-skia";

export const LIVE_ACTIVITY_AVATAR_PIXELS = 132;

export function fittedAvatar(data: string, extension: string): { data: string; extension: string } | null {
  const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(data));
  if (!image) return null;
  const side = Math.min(image.width(), image.height());
  if (image.width() === image.height() && side <= LIVE_ACTIVITY_AVATAR_PIXELS) return { data, extension };
  const pixels = Math.min(side, LIVE_ACTIVITY_AVATAR_PIXELS);
  const surface = Skia.Surface.Make(pixels, pixels);
  if (!surface) return null;
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  surface
    .getCanvas()
    .drawImageRectOptions(
      image,
      Skia.XYWHRect((image.width() - side) / 2, (image.height() - side) / 2, side, side),
      Skia.XYWHRect(0, 0, pixels, pixels),
      FilterMode.Linear,
      MipmapMode.Linear,
      paint,
    );
  surface.flush();
  return { data: surface.makeImageSnapshot().encodeToBase64(ImageFormat.PNG), extension: "png" };
}
