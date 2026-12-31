import {
  COMPUTER_USE_STATUSES,
  type ComputerUseCoveredArea,
  type ComputerUseCursorPoint,
  type ComputerUseHighlightAgent,
  type ComputerUseHighlightPlacement,
  type ComputerUsePermission,
  type ComputerUsePermissionApp,
  type ComputerUseState,
  isAvatarColor,
} from "@openbot/contracts/ipc";
import { isDynamicRecord, isOneOf, isString } from "@openbot/contracts/runtime-values";

export function decodeScreenRecordingAccess(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Invalid Screen Recording permission.");
  return value;
}

export function decodeComputerUseState(value: unknown): ComputerUseState {
  if (
    !isDynamicRecord(value) ||
    typeof value.browserProfileAccess !== "boolean" ||
    !isOneOf(COMPUTER_USE_STATUSES, value.status) ||
    !Array.isArray(value.permissions) ||
    (value.message !== null && !isString(value.message))
  ) {
    throw new Error("Invalid Computer Use state.");
  }
  return {
    status: value.status,
    browserProfileAccess: value.browserProfileAccess,
    permissions: value.permissions.map(decodeComputerUsePermission),
    message: value.message,
  };
}

function decodeComputerUseCursorPoint(value: unknown): ComputerUseCursorPoint | null {
  if (value === null || value === undefined) return null;
  if (
    !isDynamicRecord(value) ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    !Number.isFinite(value.x) ||
    !Number.isFinite(value.y) ||
    (value.pressedAt !== undefined && !Number.isFinite(value.pressedAt)) ||
    (value.rapid !== undefined &&
      (value.rapid !== true || value.pressedAt === undefined || value.dragFrom !== undefined))
  ) {
    throw new Error("Invalid Computer Use highlight placement.");
  }
  const { x, y, pressedAt, dragFrom } = value;
  const cursor: ComputerUseCursorPoint = {
    x,
    y,
    ...(typeof pressedAt === "number" ? { pressedAt } : {}),
    ...(value.rapid ? { rapid: true } : {}),
  };
  if (dragFrom === undefined) return cursor;
  if (
    !isDynamicRecord(dragFrom) ||
    typeof pressedAt !== "number" ||
    typeof dragFrom.x !== "number" ||
    !Number.isFinite(dragFrom.x) ||
    typeof dragFrom.y !== "number" ||
    !Number.isFinite(dragFrom.y) ||
    typeof dragFrom.durationMs !== "number" ||
    !Number.isInteger(dragFrom.durationMs) ||
    dragFrom.durationMs < 0 ||
    dragFrom.durationMs > 10000
  )
    throw new Error("Invalid Computer Use highlight placement.");
  return { ...cursor, dragFrom: { x: dragFrom.x, y: dragFrom.y, durationMs: dragFrom.durationMs } };
}

export function decodeComputerUseHighlightPlacements(value: unknown): readonly ComputerUseHighlightPlacement[] {
  if (!Array.isArray(value)) throw new Error("Invalid Computer Use highlight placement.");
  return value.map(decodeComputerUseHighlightPlacement);
}

function decodeComputerUseHighlightPlacement(value: unknown): ComputerUseHighlightPlacement {
  if (
    !isDynamicRecord(value) ||
    typeof value.id !== "string" ||
    (value.cursorOnly !== undefined && value.cursorOnly !== true) ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    typeof value.width !== "number" ||
    typeof value.height !== "number" ||
    typeof value.cornerRadius !== "number" ||
    typeof value.windowTitle !== "string" ||
    !Array.isArray(value.covered)
  ) {
    throw new Error("Invalid Computer Use highlight placement.");
  }
  return {
    id: value.id,
    ...(value.cursorOnly ? { cursorOnly: true } : {}),
    x: value.x,
    y: value.y,
    width: value.width,
    height: value.height,
    cornerRadius: value.cornerRadius,
    windowTitle: value.windowTitle,
    cursor: decodeComputerUseCursorPoint(value.cursor),
    covered: value.covered.map(decodeComputerUseCoveredArea),
    ...decodeComputerUseHighlightAgent(value.agent),
  };
}

function decodeComputerUseHighlightAgent(value: unknown): { agent?: ComputerUseHighlightAgent } {
  if (value === undefined) return {};
  if (!isDynamicRecord(value) || !isString(value.name) || !isAvatarColor(value.color)) {
    throw new Error("Invalid Computer Use highlight placement.");
  }
  return { agent: { name: value.name, color: value.color } };
}

function decodeComputerUseCoveredArea(value: unknown): ComputerUseCoveredArea {
  if (
    !isDynamicRecord(value) ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    typeof value.width !== "number" ||
    typeof value.height !== "number"
  ) {
    throw new Error("Invalid Computer Use highlight placement.");
  }
  return { x: value.x, y: value.y, width: value.width, height: value.height };
}

export function decodeComputerUsePermissionApp(value: unknown): ComputerUsePermissionApp | null {
  if (value === null) return null;
  if (
    !isDynamicRecord(value) ||
    !isString(value.name) ||
    (value.iconDataUrl !== null && !isString(value.iconDataUrl)) ||
    (value.macos27 !== undefined && typeof value.macos27 !== "boolean") ||
    (value.canReset !== undefined && typeof value.canReset !== "boolean")
  ) {
    throw new Error("Invalid Computer Use application.");
  }
  return {
    name: value.name,
    iconDataUrl: value.iconDataUrl,
    ...(value.macos27 !== undefined ? { macos27: value.macos27 } : {}),
    ...(value.canReset !== undefined ? { canReset: value.canReset } : {}),
  };
}

function decodeComputerUsePermission(value: unknown): ComputerUsePermission {
  if (
    !isDynamicRecord(value) ||
    !isOneOf(["screen-recording", "accessibility"] as const, value.id) ||
    typeof value.granted !== "boolean"
  ) {
    throw new Error("Invalid Computer Use permission.");
  }
  return { id: value.id, granted: value.granted };
}
