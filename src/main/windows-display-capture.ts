import { createRequire } from "node:module";
import { SCREEN_ASK_MAX_PIXELS, type ScreenAskImage } from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import type * as Koffi from "koffi";
import type { ScreenCaptureRectangle } from "../backend/agent/screen-capture";

const logger = createOpenBotLogger("windows-display-capture");
const requireModule = createRequire(import.meta.url);

const SRCCOPY = 0x00cc0020;
const CAPTUREBLT = 0x40000000;
const HALFTONE = 4;
const DIB_RGB_COLORS = 0;
const BITMAPINFOHEADER_SIZE = 40;

interface WindowsGdi {
  getDC: (hwnd: unknown) => unknown;
  releaseDC: (hwnd: unknown, hdc: unknown) => number;
  createCompatibleDC: (hdc: unknown) => unknown;
  deleteDC: (hdc: unknown) => number;
  createCompatibleBitmap: (hdc: unknown, width: number, height: number) => unknown;
  selectObject: (hdc: unknown, obj: unknown) => unknown;
  deleteObject: (obj: unknown) => number;
  setStretchBltMode: (hdc: unknown, mode: number) => number;
  setBrushOrgEx: (hdc: unknown, x: number, y: number, pt: unknown) => number;
  bitBlt: (
    hdcDest: unknown,
    xDest: number,
    yDest: number,
    width: number,
    height: number,
    hdcSrc: unknown,
    xSrc: number,
    ySrc: number,
    rop: number,
  ) => number;
  stretchBlt: (
    hdcDest: unknown,
    xDest: number,
    yDest: number,
    widthDest: number,
    heightDest: number,
    hdcSrc: unknown,
    xSrc: number,
    ySrc: number,
    widthSrc: number,
    heightSrc: number,
    rop: number,
  ) => number;
  getDIBits: (
    hdc: unknown,
    bitmap: unknown,
    start: number,
    lines: number,
    bits: Buffer,
    info: Buffer,
    usage: number,
  ) => number;
}

let gdi: WindowsGdi | null | undefined;

function windowsGdi(): WindowsGdi | null {
  if (gdi !== undefined) return gdi;
  try {
    const koffi: typeof Koffi = requireModule("koffi");
    const user32 = koffi.load("user32.dll");
    const gdi32 = koffi.load("gdi32.dll");
    gdi = {
      getDC: user32.func("void * __stdcall GetDC(void *hWnd)"),
      releaseDC: user32.func("int __stdcall ReleaseDC(void *hWnd, void *hDC)"),
      createCompatibleDC: gdi32.func("void * __stdcall CreateCompatibleDC(void *hdc)"),
      deleteDC: gdi32.func("int __stdcall DeleteDC(void *hdc)"),
      createCompatibleBitmap: gdi32.func("void * __stdcall CreateCompatibleBitmap(void *hdc, int cx, int cy)"),
      selectObject: gdi32.func("void * __stdcall SelectObject(void *hdc, void *h)"),
      deleteObject: gdi32.func("int __stdcall DeleteObject(void *ho)"),
      setStretchBltMode: gdi32.func("int __stdcall SetStretchBltMode(void *hdc, int mode)"),
      setBrushOrgEx: gdi32.func("int __stdcall SetBrushOrgEx(void *hdc, int x, int y, void *lppt)"),
      bitBlt: gdi32.func(
        "int __stdcall BitBlt(void *hdc, int x, int y, int cx, int cy, void *hdcSrc, int x1, int y1, uint32_t rop)",
      ),
      stretchBlt: gdi32.func(
        "int __stdcall StretchBlt(void *hdcDest, int xDest, int yDest, int wDest, int hDest, void *hdcSrc, int xSrc, int ySrc, int wSrc, int hSrc, uint32_t rop)",
      ),
      getDIBits: gdi32.func(
        "int __stdcall GetDIBits(void *hdc, void *hbm, uint32_t start, uint32_t cLines, void *lpvBits, void *lpbmi, uint32_t usage)",
      ),
    };
  } catch (error) {
    logger.warn("Unable to load Windows display capture functions:", toLogValue(error));
    gdi = null;
  }
  return gdi;
}

function dibHeader(width: number, height: number): Buffer {
  const header = Buffer.alloc(BITMAPINFOHEADER_SIZE);
  header.writeUInt32LE(BITMAPINFOHEADER_SIZE, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(-height, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(width * height * 4, 20);
  return header;
}

function makeOpaque(bgra: Buffer): void {
  const pixels = new Uint32Array(bgra.buffer, bgra.byteOffset, bgra.byteLength >>> 2);
  for (let i = 0; i < pixels.length; i += 1) {
    pixels[i] = (pixels[i] ?? 0) | 0xff000000;
  }
}

export function captureWindowsDisplay(
  rect: ScreenCaptureRectangle,
  maxDimension = Infinity,
): ScreenAskImage | undefined {
  if (process.platform !== "win32" || rect.width < 1 || rect.height < 1) return undefined;
  const api = windowsGdi();
  if (!api) return undefined;
  const sourceWidth = Math.round(rect.width);
  const sourceHeight = Math.round(rect.height);
  if (sourceWidth < 1 || sourceHeight < 1) return undefined;
  const areaScale = Math.sqrt(SCREEN_ASK_MAX_PIXELS / (sourceWidth * sourceHeight));
  const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight), areaScale);
  const width = Math.max(1, Math.floor(sourceWidth * scale));
  const height = Math.max(1, Math.floor(sourceHeight * scale));
  let screenDC: unknown = null;
  let memoryDC: unknown = null;
  let bitmap: unknown = null;
  let previous: unknown = null;
  try {
    screenDC = api.getDC(null);
    if (!screenDC) return undefined;
    memoryDC = api.createCompatibleDC(screenDC);
    if (!memoryDC) return undefined;
    bitmap = api.createCompatibleBitmap(screenDC, width, height);
    if (!bitmap) return undefined;
    previous = api.selectObject(memoryDC, bitmap);
    if (!previous) return undefined;
    const rop = SRCCOPY | CAPTUREBLT;
    const x = Math.round(rect.x);
    const y = Math.round(rect.y);
    let copied = 0;
    if (width === sourceWidth && height === sourceHeight) {
      copied = api.bitBlt(memoryDC, 0, 0, width, height, screenDC, x, y, rop);
    } else {
      api.setStretchBltMode(memoryDC, HALFTONE);
      api.setBrushOrgEx(memoryDC, 0, 0, null);
      copied = api.stretchBlt(memoryDC, 0, 0, width, height, screenDC, x, y, sourceWidth, sourceHeight, rop);
    }
    if (!copied) return undefined;
    api.selectObject(memoryDC, previous);
    previous = null;
    const bgra = Buffer.alloc(width * height * 4);
    const header = dibHeader(width, height);
    const scanLines = api.getDIBits(memoryDC, bitmap, 0, height, bgra, header, DIB_RGB_COLORS);
    if (scanLines !== height) return undefined;
    makeOpaque(bgra);
    return { bgra, width, height };
  } catch (error) {
    logger.warn("A Windows display capture failed:", toLogValue(error));
    return undefined;
  } finally {
    if (memoryDC && previous) api.selectObject(memoryDC, previous);
    if (bitmap) api.deleteObject(bitmap);
    if (memoryDC) api.deleteDC(memoryDC);
    if (screenDC) api.releaseDC(null, screenDC);
  }
}
