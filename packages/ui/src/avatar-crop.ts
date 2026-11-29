export interface AvatarCrop {
  centerX: number;
  centerY: number;
  zoom: number;
}

export interface AvatarCropRect {
  sourceX: number;
  sourceY: number;
  sourceSize: number;
}

export interface AvatarCropTransform {
  width: number;
  height: number;
  translateX: number;
  translateY: number;
}

export const DEFAULT_AVATAR_CROP: AvatarCrop = { centerX: 0.5, centerY: 0.5, zoom: 1 };
export const MIN_AVATAR_ZOOM = 1;
export const MAX_AVATAR_ZOOM = 4;

export function clampAvatarCrop(crop: AvatarCrop, width: number, height: number): AvatarCrop {
  const zoom = clampZoom(crop.zoom);
  const size = avatarCropSize(width, height, zoom);
  if (size === null) return { centerX: 0.5, centerY: 0.5, zoom };
  const halfX = size / (2 * width);
  const halfY = size / (2 * height);
  return {
    centerX: clamp(crop.centerX, halfX, 1 - halfX),
    centerY: clamp(crop.centerY, halfY, 1 - halfY),
    zoom,
  };
}

export function avatarCropSourceRect(width: number, height: number, crop: AvatarCrop): AvatarCropRect {
  const clamped = clampAvatarCrop(crop, width, height);
  const sourceSize = avatarCropSize(width, height, clamped.zoom) ?? 0;
  return {
    sourceX: clamped.centerX * width - sourceSize / 2,
    sourceY: clamped.centerY * height - sourceSize / 2,
    sourceSize,
  };
}

export function avatarCropImageTransform(
  width: number,
  height: number,
  viewportSize: number,
  crop: AvatarCrop,
): AvatarCropTransform {
  const { sourceX, sourceY, sourceSize } = avatarCropSourceRect(width, height, crop);
  const scale = sourceSize > 0 ? viewportSize / sourceSize : 1;
  return {
    width: width * scale,
    height: height * scale,
    translateX: -sourceX * scale,
    translateY: -sourceY * scale,
  };
}

export function panAvatarCrop(
  crop: AvatarCrop,
  width: number,
  height: number,
  viewportSize: number,
  deltaX: number,
  deltaY: number,
): AvatarCrop {
  const sourceSize = avatarCropSize(width, height, clampZoom(crop.zoom));
  if (sourceSize === null) return { ...DEFAULT_AVATAR_CROP, zoom: clampZoom(crop.zoom) };
  const scale = viewportSize / sourceSize;
  return clampAvatarCrop(
    {
      centerX: crop.centerX - deltaX / (scale * width),
      centerY: crop.centerY - deltaY / (scale * height),
      zoom: crop.zoom,
    },
    width,
    height,
  );
}

export function zoomAvatarCropAtPoint(
  crop: AvatarCrop,
  width: number,
  height: number,
  offsetX: number,
  offsetY: number,
  nextZoom: number,
): AvatarCrop {
  const zoom = clampZoom(nextZoom);
  const current = clampAvatarCrop(crop, width, height);
  const currentSize = avatarCropSize(width, height, current.zoom);
  const nextSize = avatarCropSize(width, height, zoom);
  if (currentSize === null || nextSize === null) return { ...DEFAULT_AVATAR_CROP, zoom };
  const sourceCenterX = current.centerX * width;
  const sourceCenterY = current.centerY * height;
  return clampAvatarCrop(
    {
      centerX: sourceCenterX / width + (offsetX * (currentSize - nextSize)) / width,
      centerY: sourceCenterY / height + (offsetY * (currentSize - nextSize)) / height,
      zoom,
    },
    width,
    height,
  );
}

function avatarCropSize(width: number, height: number, zoom: number): number | null {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) return null;
  return Math.min(width, height) / zoom;
}

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return MIN_AVATAR_ZOOM;
  return clamp(value, MIN_AVATAR_ZOOM, MAX_AVATAR_ZOOM);
}

function clamp(value: number, minimum: number, maximum: number): number {
  if (!Number.isFinite(value)) return minimum;
  return Math.min(Math.max(value, minimum), maximum);
}
