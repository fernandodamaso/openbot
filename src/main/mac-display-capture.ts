import { createRequire } from "node:module";
import { promisify } from "node:util";
import { SCREEN_ASK_MAX_PIXELS } from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect } from "effect";
import type * as Koffi from "koffi";

const logger = createOpenBotLogger("mac-display-capture");
const requireModule = createRequire(import.meta.url);

const CORE_GRAPHICS = "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics";
const CORE_FOUNDATION = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation";
const UTF8_ENCODING = 0x08000100;
const PREMULTIPLIED_FIRST = 2;
const BYTE_ORDER_32_LITTLE = 2 << 12;
const BLEND_MODE_COPY = 17;
const FRAME_LIMIT_MS = 2_000;

export interface DisplayPixels {
  bgra: Buffer;
  width: number;
  height: number;
}

interface CoreGraphics {
  createImage: Koffi.KoffiFunc<(displayId: number) => unknown>;
  imageWidth: (image: unknown) => number | bigint;
  imageHeight: (image: unknown) => number | bigint;
  releaseImage: (image: unknown) => void;
  createContext: (
    data: Buffer,
    width: number,
    height: number,
    bitsPerComponent: number,
    bytesPerRow: number,
    space: unknown,
    info: number,
  ) => unknown;
  setBlendMode: (context: unknown, mode: number) => void;
  drawImage: Koffi.KoffiFunc<
    (context: unknown, rect: { x: number; y: number; width: number; height: number }, image: unknown) => void
  >;
  releaseContext: (context: unknown) => void;
  srgb: unknown;
}

let graphics: CoreGraphics | null | undefined;

function coreGraphics(): CoreGraphics | null {
  if (graphics !== undefined) return graphics;
  try {
    const koffi: typeof Koffi = requireModule("koffi");
    const library = koffi.load(CORE_GRAPHICS);
    const foundation = koffi.load(CORE_FOUNDATION);
    koffi.struct("OpenBotDisplayRect", { x: "double", y: "double", width: "double", height: "double" });
    const createString = foundation.func("void *CFStringCreateWithCString(void *, const char *, uint32_t)");
    const release = foundation.func("void CFRelease(void *)");
    const spaceName = createString(null, "kCGColorSpaceSRGB", UTF8_ENCODING);
    const srgb = spaceName ? library.func("void *CGColorSpaceCreateWithName(void *)")(spaceName) : null;
    if (spaceName) release(spaceName);
    if (!srgb) throw new Error("No sRGB color space.");
    graphics = {
      createImage: library.func("void *CGDisplayCreateImage(uint32_t)"),
      imageWidth: library.func("size_t CGImageGetWidth(void *)"),
      imageHeight: library.func("size_t CGImageGetHeight(void *)"),
      releaseImage: library.func("void CGImageRelease(void *)"),
      createContext: library.func(
        "void *CGBitmapContextCreate(void *, size_t, size_t, size_t, size_t, void *, uint32_t)",
      ),
      setBlendMode: library.func("void CGContextSetBlendMode(void *, int)"),
      drawImage: library.func("void CGContextDrawImage(void *, OpenBotDisplayRect, void *)"),
      releaseContext: library.func("void CGContextRelease(void *)"),
      srgb,
    };
  } catch (error) {
    logger.warn("Unable to load the display capture functions:", toLogValue(error));
    graphics = null;
  }
  return graphics;
}

function bitmap(api: CoreGraphics, image: unknown, limit = Infinity) {
  const sourceWidth = Number(api.imageWidth(image));
  const sourceHeight = Number(api.imageHeight(image));
  if (sourceWidth < 1 || sourceHeight < 1) return undefined;
  const areaScale = Math.sqrt(SCREEN_ASK_MAX_PIXELS / (sourceWidth * sourceHeight));
  const scale = Math.min(1, limit / Math.max(sourceWidth, sourceHeight), areaScale);
  const width = Math.max(1, Math.floor(sourceWidth * scale));
  const height = Math.max(1, Math.floor(sourceHeight * scale));
  const bgra = Buffer.alloc(width * height * 4);
  const context = api.createContext(
    bgra,
    width,
    height,
    8,
    width * 4,
    api.srgb,
    PREMULTIPLIED_FIRST | BYTE_ORDER_32_LITTLE,
  );
  if (!context) return undefined;
  return { context, pixels: { bgra, width, height }, rect: { x: 0, y: 0, width, height } };
}

function draw(api: CoreGraphics, image: unknown): DisplayPixels | undefined {
  const target = bitmap(api, image);
  if (!target) return undefined;
  const { context, rect, pixels } = target;
  try {
    api.setBlendMode(context, BLEND_MODE_COPY);
    api.drawImage(context, rect, image);
  } finally {
    api.releaseContext(context);
  }
  return pixels;
}

async function frameWithinLimit(capture: Promise<DisplayPixels | undefined>): Promise<DisplayPixels | undefined> {
  const limit = Promise.withResolvers<null>();
  const timer = setTimeout(() => limit.resolve(null), FRAME_LIMIT_MS);
  timer.unref();
  try {
    const pixels = await Promise.race([capture, limit.promise]);
    if (pixels !== null) return pixels;
  } finally {
    clearTimeout(timer);
  }
  logger.warn("A display capture took too long.", { limitMs: FRAME_LIMIT_MS });
  void capture.then(
    (late) => late?.bgra.fill(0),
    () => undefined,
  );
  return undefined;
}

async function macFrame(api: CoreGraphics, displayId: number, maxDimension = 1440): Promise<DisplayPixels | undefined> {
  const image = await promisify(api.createImage.async)(displayId);
  if (!image) return undefined;
  try {
    const target = bitmap(api, image, maxDimension);
    if (!target) return undefined;
    const { context, rect, pixels } = target;
    try {
      api.setBlendMode(context, BLEND_MODE_COPY);
      await promisify(api.drawImage.async)(context, rect, image);
      return pixels;
    } finally {
      api.releaseContext(context);
    }
  } finally {
    api.releaseImage(image);
  }
}

export const captureMacFrame = Effect.fn("ScreenAssistant.captureMacFrame")(function* (
  displayId: number,
  maxDimension = 1440,
) {
  if (process.platform !== "darwin" || !Number.isInteger(displayId) || displayId < 0) return undefined;
  const api = coreGraphics();
  if (!api) return undefined;
  let pending: Promise<DisplayPixels | undefined> | null = null;
  return yield* Effect.tryPromise({
    try: () => {
      pending = frameWithinLimit(macFrame(api, displayId, maxDimension));
      return pending;
    },
    catch: (error) => {
      logger.warn("A display frame capture failed:", toLogValue(error));
      return undefined;
    },
  }).pipe(
    Effect.onInterrupt(() =>
      Effect.sync(() => {
        void pending?.then(
          (late) => late?.bgra.fill(0),
          () => undefined,
        );
      }),
    ),
    Effect.orElseSucceed(() => undefined),
  );
});

export function captureMacDisplay(displayId: number): DisplayPixels | undefined {
  if (process.platform !== "darwin" || !Number.isInteger(displayId) || displayId < 0) return undefined;
  const api = coreGraphics();
  if (!api) return undefined;
  try {
    const image = api.createImage(displayId);
    if (!image) return undefined;
    try {
      return draw(api, image);
    } finally {
      api.releaseImage(image);
    }
  } catch (error) {
    logger.warn("A display capture failed:", toLogValue(error));
    return undefined;
  }
}
