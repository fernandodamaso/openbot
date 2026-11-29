import type { AvatarFrame } from "@openbot/contracts/avatar-images";
import { Button, Dialog, IconButton, RotateCcw, SliderField, SlidingTabs, X } from "@openbot/ui";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import {
  type AvatarCrop,
  avatarCropImageTransform,
  clampAvatarCrop,
  DEFAULT_AVATAR_CROP,
  MAX_AVATAR_ZOOM,
  MIN_AVATAR_ZOOM,
  panAvatarCrop,
  zoomAvatarCropAtPoint,
} from "../../avatar-crop";
import { useText } from "../../text";

const STAGE_SIZE = 280;
const SLIDER_STEP = 0.05;
const WHEEL_ZOOM_FACTOR = 1.1;

export interface AvatarCropDialogProps {
  file: File | null;
  frame: AvatarFrame;
  allowFrameChoice?: boolean | undefined;
  busy?: boolean | undefined;
  onCancel: () => void;
  onApply: (result: { crop: AvatarCrop; frame: AvatarFrame }) => Promise<void> | void;
}

interface NaturalSize {
  width: number;
  height: number;
}

interface DragState {
  crop: AvatarCrop;
  clientX: number;
  clientY: number;
}

async function avatarFileDataUrl(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${file.type};base64,${btoa(binary)}`;
}

export function AvatarCropDialog(props: AvatarCropDialogProps) {
  const { t, format } = useText();
  const [url, setUrl] = createSignal<string | null>(null);
  const [crop, setCrop] = createSignal<AvatarCrop>(DEFAULT_AVATAR_CROP);
  const [frame, setFrame] = createSignal<AvatarFrame>(props.frame);
  const [natural, setNatural] = createSignal<NaturalSize | null>(null);
  const [dragging, setDragging] = createSignal(false);
  let drag: DragState | null = null;
  let stage: HTMLDivElement | undefined;

  createEffect(
    () => props.file,
    (file) => {
      setCrop(DEFAULT_AVATAR_CROP);
      setFrame(props.frame);
      setNatural(null);
      setDragging(false);
      drag = null;
      if (!file) {
        setUrl(null);
        return;
      }
      let cancelled = false;
      void avatarFileDataUrl(file).then((next) => {
        if (!cancelled) setUrl(next);
      });
      return () => {
        cancelled = true;
      };
    },
  );

  const clamped = createMemo<AvatarCrop | null>(() => {
    const size = natural();
    return size ? clampAvatarCrop(crop(), size.width, size.height) : null;
  });

  const transform = createMemo(() => {
    const size = natural();
    if (!size) return null;
    return avatarCropImageTransform(size.width, size.height, STAGE_SIZE, crop());
  });

  createEffect(
    () => natural(),
    () => {
      if (!stage || !natural()) return;
      const element = stage;
      const onWheel = (event: WheelEvent) => {
        const size = natural();
        if (!size) return;
        event.preventDefault();
        const rect = element.getBoundingClientRect();
        const offsetX = (event.clientX - rect.left) / rect.width - 0.5;
        const offsetY = (event.clientY - rect.top) / rect.height - 0.5;
        const factor = event.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR;
        setCrop(zoomAvatarCropAtPoint(crop(), size.width, size.height, offsetX, offsetY, crop().zoom * factor));
      };
      element.addEventListener("wheel", onWheel, { passive: false });
      return () => element.removeEventListener("wheel", onWheel);
    },
  );

  function startDrag(event: PointerEvent): void {
    const size = natural();
    if (!size || props.busy) return;
    drag = { crop: clampAvatarCrop(crop(), size.width, size.height), clientX: event.clientX, clientY: event.clientY };
    setDragging(true);
    const element = event.currentTarget;
    if (element instanceof HTMLElement) element.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent): void {
    const size = natural();
    if (!drag || !size) return;
    setCrop(
      panAvatarCrop(
        drag.crop,
        size.width,
        size.height,
        STAGE_SIZE,
        event.clientX - drag.clientX,
        event.clientY - drag.clientY,
      ),
    );
  }

  function endDrag(event: PointerEvent): void {
    drag = null;
    setDragging(false);
    const element = event.currentTarget;
    if (element instanceof HTMLElement && element.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }
  }

  function changeZoom(value: number): void {
    const size = natural();
    if (!size) return;
    setCrop(zoomAvatarCropAtPoint(crop(), size.width, size.height, 0, 0, value));
  }

  function reset(): void {
    setCrop(DEFAULT_AVATAR_CROP);
  }

  function apply(): void {
    const size = natural();
    if (!size || props.busy) return;
    void props.onApply({ crop: clampAvatarCrop(crop(), size.width, size.height), frame: frame() });
  }

  function changeOpen(open: boolean): void {
    if (!open && !props.busy) props.onCancel();
  }

  return (
    <Dialog.Root open={props.file !== null} onOpenChange={changeOpen}>
      <Dialog.Portal>
        <Dialog.Overlay class="avatar-crop-backdrop">
          <Dialog.Content as="section" class="avatar-crop-dialog" aria-busy={props.busy ? "true" : undefined}>
            <Dialog.Title class="avatar-crop-title">{t("agentSettings.avatar.cropTitle")}</Dialog.Title>
            <Dialog.Description class="avatar-crop-description">
              {t("agentSettings.avatar.cropDescription")}
            </Dialog.Description>
            <div class="avatar-crop-body">
              <div
                ref={stage}
                class="avatar-crop-stage"
                data-dragging={dragging() ? "true" : undefined}
                onPointerDown={startDrag}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <Show when={url()} keyed>
                  {(source) => (
                    <img
                      class="avatar-crop-source"
                      src={source}
                      alt=""
                      draggable={false}
                      style={
                        transform()
                          ? {
                              width: `${transform()?.width}px`,
                              height: `${transform()?.height}px`,
                              transform: `translate(${transform()?.translateX}px, ${transform()?.translateY}px)`,
                            }
                          : undefined
                      }
                      onLoad={(event) =>
                        setNatural({
                          width: event.currentTarget.naturalWidth,
                          height: event.currentTarget.naturalHeight,
                        })
                      }
                    />
                  )}
                </Show>
                <div class="avatar-crop-cutout" data-frame={frame()} aria-hidden="true" />
                <div class="avatar-crop-guides" aria-hidden="true">
                  <span class="avatar-crop-guide avatar-crop-guide-v1" />
                  <span class="avatar-crop-guide avatar-crop-guide-v2" />
                  <span class="avatar-crop-guide avatar-crop-guide-h1" />
                  <span class="avatar-crop-guide avatar-crop-guide-h2" />
                </div>
              </div>
              <SliderField
                label={t("agentSettings.avatar.cropZoom")}
                value={clamped()?.zoom ?? MIN_AVATAR_ZOOM}
                minValue={MIN_AVATAR_ZOOM}
                maxValue={MAX_AVATAR_ZOOM}
                step={SLIDER_STEP}
                disabled={!natural() || props.busy === true}
                formatValue={(value) => format.number(value, { style: "percent" })}
                onChange={changeZoom}
              />
              <Show when={props.allowFrameChoice}>
                <SlidingTabs.Root
                  value={frame()}
                  onChange={(value) => {
                    if (value === "circle" || value === "square") setFrame(value);
                  }}
                >
                  <SlidingTabs.List class="avatar-crop-frame-tabs" aria-label={t("agentSettings.avatar.frame")}>
                    <SlidingTabs.Trigger value="circle">{t("agentSettings.avatar.frameCircle")}</SlidingTabs.Trigger>
                    <SlidingTabs.Trigger value="square">{t("agentSettings.avatar.frameSquare")}</SlidingTabs.Trigger>
                  </SlidingTabs.List>
                </SlidingTabs.Root>
              </Show>
            </div>
            <div class="avatar-crop-actions">
              <IconButton
                variant="outline"
                type="button"
                label={t("agentSettings.avatar.cropReset")}
                disabled={!natural() || props.busy === true}
                onClick={reset}
              >
                <RotateCcw aria-hidden="true" />
              </IconButton>
              <div class="avatar-crop-actions-end">
                <Button variant="ghost" type="button" disabled={props.busy === true} onClick={props.onCancel}>
                  {t("common.cancel")}
                </Button>
                <Button
                  variant="default"
                  type="button"
                  aria-disabled={!natural() || props.busy === true ? "true" : undefined}
                  onClick={apply}
                >
                  {props.busy ? t("agentSettings.avatar.cropSaving") : t("agentSettings.avatar.cropApply")}
                </Button>
              </div>
            </div>
            <IconButton
              variant="ghost"
              type="button"
              class="avatar-crop-close"
              label={t("common.close")}
              disabled={props.busy === true}
              onClick={props.onCancel}
            >
              <X aria-hidden="true" />
            </IconButton>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
