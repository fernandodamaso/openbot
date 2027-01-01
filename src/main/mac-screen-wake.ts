import { createRequire } from "node:module";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect } from "effect";
import type * as Koffi from "koffi";

const logger = createOpenBotLogger("mac-screen-wake");
const requireModule = createRequire(import.meta.url);

const WAKE_TIMEOUT_MS = 2_000;
const WAKE_POLL_MS = 100;
const POINTER_NUDGE_POINTS = 4;
const APPLICATION_SERVICES_PATH = "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices";
const CORE_FOUNDATION_PATH = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation";
const HID_SYSTEM_STATE = 1;
const HID_EVENT_TAP = 0;
const MOUSE_MOVED = 5;

export interface MacScreen {
  locked: () => boolean;
  wake: () => void;
}

interface ScreenPoint {
  x: number;
  y: number;
}

type PostPointerMove = (point: ScreenPoint) => void;

export interface MacScreenWakeOptions {
  locked: () => boolean;
  turnOnDisplay: () => void;
  hasAccessibility: () => boolean;
  pointer: () => ScreenPoint;
  postPointerMove?: PostPointerMove;
}

let macPointerMove: PostPointerMove | null = null;

function postMacPointerMove(point: ScreenPoint): void {
  macPointerMove ??= loadMacPointerMove();
  macPointerMove(point);
}

function loadMacPointerMove(): PostPointerMove {
  const koffi: typeof Koffi = requireModule("koffi");
  const appServices = koffi.load(APPLICATION_SERVICES_PATH);
  const coreFoundation = koffi.load(CORE_FOUNDATION_PATH);
  koffi.struct("OpenBotPointerPoint", { x: "double", y: "double" });
  const createSource = appServices.func("void *CGEventSourceCreate(int32_t stateId)");
  const createMouseEvent = appServices.func(
    "void *CGEventCreateMouseEvent(void *source, uint32_t type, OpenBotPointerPoint point, uint32_t button)",
  );
  const postEvent = appServices.func("void CGEventPost(uint32_t tap, void *event)");
  const release = coreFoundation.func("void CFRelease(void *cf)");
  return (point) => {
    const source = createSource(HID_SYSTEM_STATE);
    const event = createMouseEvent(source, MOUSE_MOVED, point, 0);
    if (event) {
      postEvent(HID_EVENT_TAP, event);
      release(event);
    }
    if (source) release(source);
  };
}

export function wakeMacScreen({
  locked,
  turnOnDisplay,
  hasAccessibility,
  pointer,
  postPointerMove = postMacPointerMove,
}: MacScreenWakeOptions): void {
  turnOnDisplay();
  try {
    if (!locked() || !hasAccessibility()) return;
    const { x, y } = pointer();
    postPointerMove({ x: x > POINTER_NUDGE_POINTS ? x - POINTER_NUDGE_POINTS : x + POINTER_NUDGE_POINTS, y });
    postPointerMove({ x, y });
  } catch (error) {
    logger.warn("The pointer move that ends the screen saver was not sent.", toLogValue(error));
  }
}

export const macScreenStaysLocked = Effect.fn("macScreenStaysLocked")(function* (screen: MacScreen) {
  if (!screen.locked()) return false;
  screen.wake();
  for (let waitedMs = 0; waitedMs < WAKE_TIMEOUT_MS; waitedMs += WAKE_POLL_MS) {
    yield* Effect.sleep(WAKE_POLL_MS);
    if (!screen.locked()) return false;
  }
  return true;
});
