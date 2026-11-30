# Implementation Plan: Interactive Avatar Cropper & Circle / Rounded-Square Frame

## Summary

Add an interactive crop dialog (drag to pan, zoom slider + scroll-wheel zoom, circle vs. rounded-square preview, and Reset) for uploading **agent avatars** (idle + all 4 state images) and **channel pictures**, working identically for **still images (PNG, JPEG, WebP)** and **animated images (GIF, animated WebP)**.

Store each agent's chosen custom avatar frame (`circle` or `square` — rendered as a rounded square) on the agent so it applies to its idle and state images and can also be switched anytime in the avatar popover without re-uploading.

## Fork Rules and Constraints

- **Branch:** `custom` only. Commit messages follow `Fork: <what> (<why>)`.
- **Code rules (`AGENTS.md`):** No comments in code or config files. All user-visible text and formatted values via `@openbot/i18n` (`useText()`). Keep upstream diffs small; prefer new files over large edits. Keep `OPENBOT_FORK_SELF_UPDATE` in `src/main/update-service.ts`.
- **Rule set aside on purpose:** **Joined servers** (`AGENTS.md`). `avatarFrame` persistence is local desktop only so the fork does not alter the Team API wire protocol. The crop dialog itself works on both local and remote uploads (with the frame toggle hidden on remote agents and channels).
- **UI foundation check (`scripts/ui-foundation-check.ts`):** Budget is `0` for raw `<button>`/`<input>`/`<textarea>`/`<select>`, raw color literals, untokenized `font-size`, untokenized `border-radius` (must be `var(...)`, `0`, or `inherit`), untokenized `transition` durations, `data-testid`, and unreachable CSS classes. Use `@openbot/ui` primitives (`Dialog`, `SliderField`, `SlidingTabs`, `Button`, `IconButton`) and existing tokens (`var(--openbot-radius-logo)` = `20%`, `var(--openbot-radius-pill)`).
- **Package exports (`AGENTS.md`):** Add every new file under `packages/ui` imported by other code to `packages/ui/package.json` `exports` and verify with `bun run build`.
- **`typecheck:api` guard:** `AgentAvatar.tsx` is imported by `apps/auth-api` (Cloudflare Workers types). Never import from the `@openbot/ui` barrel in `AgentAvatar.tsx` — use type-only imports from `@openbot/contracts/*` and local subpath imports only.
- **Legacy name collision guard:** `LegacyStoredAgent` (`src/backend/agent-store.ts:132`) already uses `avatarShape`. Use `avatarFrame` (`"circle" | "square"`).
- **Tests (`AGENTS.md` -> Tests):** Use one E2E script `scripts/avatar-crop-shape-e2e.ts` writing `.openbot-build/avatar-crop-shape/report.json`. Do not add Vitest unit tests.
- **Unaffected callers (intentional):** `ServerGeneralSection.tsx` and `profile-store.ts` continue calling `normalizeAvatarFile(file)` with no crop argument (default center-square crop). `instance-transfer-manifest.ts` does not transfer `avatarFrame`.

---

## Finalized Design Decisions

| Topic | Decision |
| :--- | :--- |
| Surfaces | Agent idle avatar, all 4 agent state avatar slots (`AgentSettingsPanel.tsx`), and channel pictures (`ChannelPictureEditor.tsx`). |
| Shape scope | Per-agent `avatarFrame?: "circle" \| "square"` (default `"circle"`, omitted in JSON when `"circle"`). Applies to the agent's idle and state images. Editable in the crop dialog AND directly in the avatar popover without re-uploading. Channels keep their fixed rounded-square frame (`allowShapeChoice={false}`). |
| How shape renders | Save full square WebP pixels (`<= 512 KB`, `<= 512 px`); clip with CSS `border-radius: var(--openbot-radius-logo)` (`20%`) when `data-frame="square"`. Preserves the 512 KB animated WebP byte budget, stays sharp at every size (18 px to 62 px), and allows instant toggling without re-uploading. |
| Crop lifecycle | Crop on upload only. No original source files stored on disk. |
| Crop dialog controls | Drag to pan (pointer capture from start crop + total delta), zoom slider (`100%`–`400%` via `SliderField` + `format.number`) + non-passive mouse-wheel zoom around cursor, Circle / Rounded square toggle (`SlidingTabs`, when `allowShapeChoice`), and Reset button. |
| Still + animated parity | Preview renders live `<img>` from `URL.createObjectURL(file)` (animated GIF/WebP plays at 60 FPS while dragging/zooming). On Apply, `normalizeAvatarFile(file, crop)` passes the exact crop rect to `renderAvatar`, shared by both `createImageBitmap(file, { imageOrientation: "from-image" })` (still) and `ImageDecoder` (animated GIF/WebP). |

---

## Crop Geometry Spec (`packages/ui/src/avatar-crop.ts`)

Store viewport-independent crop state:
- `AvatarCrop = { centerX: number; centerY: number; zoom: number }`
  - `centerX`, `centerY` in `[0, 1]` (normalized source image center; default `0.5, 0.5`).
  - `zoom` in `[1, 4]` (default `1`, where `1` fits the shorter source edge to the square crop box).
- Given natural dimensions `(width, height)` (`> 0`):
  - `sourceSize = Math.min(width, height) / clampedZoom`
  - `halfX = sourceSize / (2 * width)`, `halfY = sourceSize / (2 * height)`
  - `clampedCenterX = clamp(centerX, halfX, 1 - halfX)`
  - `clampedCenterY = clamp(centerY, halfY, 1 - halfY)`
  - `sourceX = clampedCenterX * width - sourceSize / 2`
  - `sourceY = clampedCenterY * height - sourceSize / 2`
- Exact CSS transform for a `viewportSize × viewportSize` square preview box:
  - `scale = viewportSize / sourceSize`
  - `widthPx = width * scale`, `heightPx = height * scale`
  - `translateX = -sourceX * scale`, `translateY = -sourceY * scale`
- Pointer drag: record `dragStartCrop` and `(startClientX, startClientY)` on `pointerdown`, then compute `panAvatarCrop(dragStartCrop, naturalW, naturalH, viewportSize, clientX - startClientX, clientY - startClientY)` and store the clamped result (avoids dead zones past edges).
- Wheel zoom at cursor offset `(relX, relY)` in `[-0.5, 0.5]` from viewport center: keep the source point under the cursor fixed when solving the new center for `nextZoom`, then clamp.
- Omitting `crop` in `normalizeAvatarFile(file)` defaults to `{ centerX: 0.5, centerY: 0.5, zoom: 1 }`, matching existing center-square output identically.

---

## Stage 1: Contracts, IPC, Backend Store (`avatarFrame`)

Target commit: `Fork: persist per-agent custom avatar frame (supports circle or rounded-square framing for local agents)`

### 1.1 Contracts
- [ ] `packages/contracts/src/avatar-images.ts`
  - Export `AVATAR_FRAMES = ["circle", "square"] as const`, `type AvatarFrame = (typeof AVATAR_FRAMES)[number]`, and `isAvatarFrame(value: unknown): value is AvatarFrame`.
- [ ] `packages/contracts/src/ipc-agents.ts`
  - Re-export `AVATAR_FRAMES`, `type AvatarFrame`, `isAvatarFrame` from `./avatar-images`.
  - Add `avatarFrame?: AvatarFrame` to `AgentSummary` (after `avatarStateUrls`, line ~259).
  - Update `hasAgentSummaryFields` (line ~319): allow `value.avatarFrame === undefined || isAvatarFrame(value.avatarFrame)`.
  - Add `avatarFrame?: AvatarFrame | null` to `UpdateAgentInput` (line ~374).

### 1.2 IPC input parsing, remote guard, and error key
- [ ] `packages/i18n/src/messages/en/error/agent.ts`
  - Add `error.agent.avatarFrameLocalOnly`: `"Avatar frame shape can only be changed on the computer that runs the agent."` (unique English text matching only its own key in `i18n:check`).
- [ ] `src/main/ipc/agent-inputs.ts` (`parseUpdateAgent`, line ~875)
  - Read `value.avatarFrame`. If defined, require `value.avatarFrame === null || isAvatarFrame(value.avatarFrame)` or throw `new Error("Invalid avatar frame.")`.
- [ ] `src/main/ipc/agent-handlers.ts` (`updateAgent` remote branch, lines ~940-966)
  - Add right at the top of `remote` alongside the other `error.agent.*LocalOnly` checks (BEFORE `leaveUsageLimit` and `runtimeChange`):
    ```ts
    if (input.avatarFrame !== undefined) {
      throw new Error(sourceText("error.agent.avatarFrameLocalOnly"));
    }
    ```

### 1.3 Backend store
- [ ] `src/backend/agent-store.ts`
  - `updateAgent` (lines ~872, ~917-956):
    - If `input.avatarFrame === null || input.avatarFrame === "circle"`, `delete next.avatarFrame`; else if `input.avatarFrame !== undefined`, validate `isAvatarFrame(input.avatarFrame)` and set `next.avatarFrame = input.avatarFrame`.
    - After `Object.assign(agent, next)` (line ~934): add `if (next.avatarFrame === undefined) delete agent.avatarFrame;`.
    - Inside `catch` rollback after `Object.assign(agent, previous)` (line ~955): add `if (previous.avatarFrame === undefined) delete agent.avatarFrame;`.
  - `duplicateAgent` (line ~433): `if (source.avatarFrame) record.avatarFrame = source.avatarFrame;`.
  - `isStoredAgent` (line ~2055): allow `record.avatarFrame === undefined || isAvatarFrame(record.avatarFrame)` (accepts any valid frame so a stray `"circle"` does not trigger repeated repair writes).
  - `readStoredAgent` (lines ~2165, ~2205): validate `value.avatarFrame` (or `reset("avatarFrame", undefined)`) and include `...(avatarFrame === "square" ? { avatarFrame } : {})`.
  - `normalizeStoredAgent` (line ~2315): preserve `avatarFrame: "square"` only when `agent.avatarFrame === "square"`; drop `"circle"` or invalid values. (Do not touch `LegacyStoredAgent.avatarShape`.)

### 1.4 Stage 1 checks
- [ ] `bunx biome check --write --max-diagnostics=none <stage-1 paths>`
- [ ] `bun run typecheck:node`

---

## Stage 2: Crop Math, `normalizeAvatarFile`, `AvatarCropDialog`, Rendering, Popover & Channel Wiring

Target commit: `Fork: add interactive still and animated avatar cropper with circle or rounded-square framing (allows panning, zooming and framing agent and channel images)`

### 2.1 Crop math and image encoder
- [ ] Create `packages/ui/src/avatar-crop.ts`:
  - Export `AvatarCrop`, `AvatarCropRect`, `AvatarCropTransform`, `DEFAULT_AVATAR_CROP`, `MIN_AVATAR_ZOOM = 1`, `MAX_AVATAR_ZOOM = 4`, `clampAvatarCrop`, `avatarCropSourceRect`, `avatarCropImageTransform`, `panAvatarCrop`, `zoomAvatarCropAtPoint`.
- [ ] `packages/ui/src/avatar-image.ts`:
  - Export `validateAvatarSourceFile(file: File): void` (checks MIME type against `AVATAR_SOURCE_TYPES` and `file.size <= AVATAR_IMAGE_LIMITS.sourceBytes`, throwing `app.avatar.type` / `app.avatar.size`).
  - Extend `normalizeAvatarFile(file: File, crop?: AvatarCrop): Promise<AvatarImageInput>`.
  - Call `createImageBitmap(file, { imageOrientation: "from-image" })` explicitly so rotated JPEGs match `<img naturalWidth/Height>`.
  - Forward `crop` to `renderAnimatedAvatar` and `renderAvatar`.
  - Replace the private `avatarCrop()` helper with `avatarCropSourceRect(width, height, crop ?? DEFAULT_AVATAR_CROP)`.
- [ ] `packages/ui/package.json`:
  - Add `exports` entries next to `./avatar-image` and `./features/agents/avatar-editor.css`:
    - `"./avatar-crop": "./src/avatar-crop.ts"`
    - `"./features/agents/AvatarCropDialog": "./src/features/agents/AvatarCropDialog.tsx"`
    - `"./features/agents/avatar-crop-dialog.css": "./src/features/agents/avatar-crop-dialog.css"`

### 2.2 Renderer data flow and rounded-square rendering
- [ ] `packages/ui/src/data.ts`:
  - Add `avatarFrame?: AvatarFrame | undefined` to `AgentProfile` (line ~275) and include `"avatarFrame"` in `ComposerAgent` `Pick` (line ~283).
- [ ] `packages/ui/src/features/agents/agent-profile.ts` (`toAgentProfile`, line ~42):
  - Copy `...(stored.avatarFrame === undefined ? {} : { avatarFrame: stored.avatarFrame })`.
- [ ] `src/renderer/src/app-message-projection.ts` (`agentProfilesEqual`, line ~276):
  - Compare `(left.avatarFrame ?? "circle") === (right.avatarFrame ?? "circle")`.
- [ ] `src/renderer/src/preview/mock-openbot.ts` (`updateAgent`, lines ~2743-2775):
  - Destructure `avatarFrame` out of `input` BEFORE `{ ...current, ...updates }` (prevents `null` violating `exactOptionalPropertyTypes`).
  - If `avatarFrame === null || avatarFrame === "circle"`, `delete updated.avatarFrame`; else if `avatarFrame === "square"`, `updated.avatarFrame = "square"`.
- [ ] `packages/ui/src/features/agents/AgentAvatar.tsx`:
  - Import `type AvatarFrame` from `@openbot/contracts/avatar-images` (never `@openbot/ui` barrel).
  - Add `"avatarFrame"` to `AgentAvatarProps["agent"]` `Pick` and add optional `frame?: AvatarFrame | null | undefined` prop.
  - Compute `frame = () => (props.frame !== undefined ? props.frame : (props.agent?.avatarFrame ?? "circle"))`.
  - Add `data-frame={frame() === "square" ? "square" : undefined}` on `.agent-avatar-custom`.
- [ ] `packages/ui/src/features/sidebar/SidebarAgentIndicator.tsx` (`SidebarPinnedAvatar`, line ~338):
  - Add `"avatarFrame"` to the `agent` `Pick`.
- [ ] `src/renderer/src/styles/app-shell.css` (after `.agent-avatar-custom`, line ~2727):
  - Use specificity `(0,3,0)` so it wins over `.channel-avatar .agent-avatar` `(0,2,0)`:
    ```css
    .agent-avatar.agent-avatar-custom[data-frame="square"] {
      border-radius: var(--openbot-radius-logo);
    }
    ```
- [ ] `packages/ui/src/features/agents/avatar-editor.css`:
  - Add `.avatar-image-upload-preview:has(.agent-avatar-custom[data-frame="square"]) { border-radius: var(--openbot-radius-logo); }`.

### 2.3 Shared `AvatarCropDialog` component and styles
- [ ] Create `packages/ui/src/features/agents/AvatarCropDialog.tsx`:
  - Uses `@openbot/ui` `Dialog`, `SliderField`, `SlidingTabs`, `Button`, `IconButton`, `RotateCcw`, `X`.
  - Props:
    - `file: File | null`
    - `frame: AvatarFrame`
    - `allowFrameChoice?: boolean | undefined`
    - `busy?: boolean | undefined`
    - `onCancel: () => void`
    - `onApply: (result: { crop: AvatarCrop; frame: AvatarFrame }) => Promise<void> | void`
  - Lifecycle and interaction:
    - Create `URL.createObjectURL(file)` when `props.file` opens; revoke in `onCleanup`.
    - Read `naturalWidth` / `naturalHeight` on `<img>` `onLoad`; reset `crop` to `DEFAULT_AVATAR_CROP` and `frame` to `props.frame`.
    - Interactive 280 × 280 crop stage:
      - Renders live `<img>` positioned via `avatarCropImageTransform` (animated GIF/WebP plays smoothly).
      - Cutout mask uses `border-radius: var(--openbot-radius-pill)` for `circle` and `border-radius: var(--openbot-radius-logo)` for `square`, plus subtle 3×3 guide lines while `data-dragging` is set.
      - Pointer drag via `setPointerCapture` computed from `dragStartCrop` + total delta `(clientX - startX, clientY - startY)`.
      - Attach `wheel` event listener via `addEventListener("wheel", handler, { passive: false })` in an effect (with `onCleanup`) calling `event.preventDefault()` and `zoomAvatarCropAtPoint`.
      - `SliderField` (`minValue={1}`, `maxValue={4}`, `step={0.05}`, `label={t("agentSettings.avatar.cropZoom")}`, `formatValue={(value) => format.number(value, { style: "percent" })}`).
      - Optional `SlidingTabs` (when `props.allowFrameChoice`) with `agentSettings.avatar.frameCircle` / `agentSettings.avatar.frameSquare`.
      - Footer actions: Reset (`RotateCcw`), Cancel, Apply (disabled while `props.busy` or before image loads).
- [ ] Create `packages/ui/src/features/agents/avatar-crop-dialog.css`:
  - Use ONLY CSS tokens (`--openbot-*`, `--ui-*`) for colors, `font-size`, `border-radius`, and `transition` durations so `check:ui` passes with 0 debt.
  - Import `@openbot/ui/features/agents/avatar-crop-dialog.css` in `src/renderer/src/styles.css` and `apps/browser-extension/src/extension.css`.

### 2.4 Wire `AgentSettingsPanel` and `ChannelPictureEditor`
- [ ] `src/renderer/src/features/conversation/AgentSettingsPanel.tsx` (line ~480):
  - Pass `avatarFrameEditable={props.localHost === true}` to `<SharedAgentSettingsPanel>` (1-line change; `localHost` is already `props.server?.kind === "local"` from `ConversationPanels.tsx:846`, so remote desktop servers and `WebWorkspace` automatically get `false`).
- [ ] `packages/ui/src/features/conversation/AgentSettingsPanel.tsx`:
  - Add optional `avatarFrameEditable?: boolean | undefined` to `AgentSettingsPanelProps`.
  - Add signal `pendingCrop: { file: File; slot?: AvatarStateSlot } | null`.
  - On `avatarFileInput` / `stateFileInput` `onChange` (exact order so unmounting `Popover.Content` never loses refs):
    1. Copy `file` and `slot = pendingStateSlot`, clear `pendingStateSlot = null`.
    2. Reset `input.value = ""`.
    3. Validate with `validateAvatarSourceFile(file)` (catch and call `reportSaveError` on failure).
    4. Set `draft.avatar.pickerOpen = false`.
    5. Set `pendingCrop({ file, ...(slot ? { slot } : {}) })` to open `AvatarCropDialog` rendered **outside** `Popover.Root`.
  - On `AvatarCropDialog` `onApply({ crop, frame })`:
    - Set `draft.avatar.uploadBusy = true`, encode via `normalizeAvatarFile(file, crop)`, call `props.onSetAgentAvatar` (idle) or `props.onSetAgentAvatarState` (slot).
    - If `props.avatarFrameEditable` and `frame !== (props.agent.avatarFrame ?? "circle")`, also call `saveAgentPatch({ avatarFrame: frame })`.
    - Report errors via `reportSaveError`; close dialog on success.
  - In the avatar popover `IMAGE` section (when `props.avatarFrameEditable` AND `(Boolean(avatarUrl()) || Boolean(props.agent.avatarStateUrls))`):
    - Add a compact `SlidingTabs` (`agentSettings.avatar.frame` label + Circle / Rounded square triggers) that calls `saveAgentPatch({ avatarFrame: nextFrame })` so existing avatars switch frame immediately without re-uploading.
  - Pass `frame={props.agent.avatarFrame}` to all 3 URL-based `AgentAvatar` previews in `AgentSettingsPanel.tsx` (trigger `:1103`, idle preview `:1155`, state tiles `:1199`).
- [ ] `packages/ui/src/features/channels/ChannelPictureEditor.tsx`:
  - On `fileInput` `onChange`: copy `file`, reset `fileInput.value = ""`, validate with `validateAvatarSourceFile(file)` (toast error on failure), close popover (`setOpen(false)`), and open `AvatarCropDialog` (rendered outside `Popover.Root`) with `frame="square"` and `allowFrameChoice={false}`.
  - On `onApply({ crop })`: encode via `normalizeAvatarFile(file, crop)` and call `props.onSetImage(image)`.

### 2.5 i18n and Storybook
- [ ] `packages/i18n/src/messages/en/agentSettings.ts` (all referenced as literals):
  - `agentSettings.avatar.frame`: `"Frame"`
  - `agentSettings.avatar.frameCircle`: `"Circle"`
  - `agentSettings.avatar.frameSquare`: `"Rounded square"`
  - `agentSettings.avatar.cropTitle`: `"Crop image"`
  - `agentSettings.avatar.cropDescription`: `"Drag to center and zoom before saving."`
  - `agentSettings.avatar.cropZoom`: `"Zoom"`
  - `agentSettings.avatar.cropReset`: `"Reset"`
  - `agentSettings.avatar.cropApply`: `"Apply"`
  - `agentSettings.avatar.cropSaving`: `"Saving…"`
- [ ] `packages/i18n/untranslated.json`:
  - Insert `error.agent.avatarFrameLocalOnly` and the 9 `agentSettings.avatar.*` keys with all 14 locales `["ar", "de", "es", "fr", "he", "it", "ja", "ko", "nl", "pl", "pt", "ru", "tr", "zh"]`, format with Biome, and run `bun run i18n:check` once (must exit 0).
- [ ] `src/renderer/stories/Avatars.stories.tsx`:
  - Add a story showing custom idle + state images in both `circle` and `square` frames.

---

## Stage 3: E2E Script, Checks, Build, and Live Verification

Target commit: `Fork: add E2E verification script for avatar cropping and framing (checks crop math, frame persistence, reload and duplication)`

### 3.1 E2E script
- [ ] Create `scripts/avatar-crop-shape-e2e.ts` writing `.openbot-build/avatar-crop-shape/report.json`:
  1. `clampAvatarCrop` & `avatarCropSourceRect`: portrait (`800×1200`), landscape (`1600×900`), square (`512×512`), `zoom = 1` vs. `zoom = 4`, extreme pan clamping (never exceeds image bounds).
  2. `panAvatarCrop` & `zoomAvatarCropAtPoint`: dragging moves center opposite to delta without dead zones; zooming at an off-center cursor keeps the source point fixed.
  3. `avatarCropImageTransform`: verifies preview pixel origin matches `-sourceX * scale`, `-sourceY * scale`.
  4. Contracts & IPC: `isAvatarFrame`, `isAgentSummary` / `isClientAgentSummary`, and `parseUpdateAgent` accept `"circle"`, `"square"`, `null`/`undefined` and reject invalid values.
  5. `AgentStore`: `avatarFrame: "square"` persists and survives reload; `duplicateAgent` copies `avatarFrame`; switching back `square -> circle` deletes `avatarFrame` on the live agent AND survives reload; persist rollback restores previous `avatarFrame`; malformed stored `avatarFrame` resets cleanly on load.

### 3.2 Narrow checks (one at a time)
- [ ] `bunx biome check --write --max-diagnostics=none <all changed and new files>`
- [ ] `bun run i18n:check`
- [ ] `bun run typecheck:node`
- [ ] `bun run typecheck:renderer`
- [ ] `bun run typecheck:api`
- [ ] `bun scripts/avatar-crop-shape-e2e.ts` (report `"passed": true`)
- [ ] `bun run build` (verifies `packages/ui/package.json` exports)

### 3.3 Install and verify live in the real OpenBot AppImage
- [ ] Commit Stage 1, Stage 2, and Stage 3 on `custom` (no `--no-verify`).
- [ ] Run `/home/admin/.local/bin/openbot-fork-update --rebuild`.
- [ ] Restart with `TMPDIR=/tmp /home/admin/.local/bin/openbot-restart --remote-debugging-port=9333` (prevents the 5-second scratchpad focus loop).
- [ ] Verify live on a temporary local test agent (and delete it afterwards):
  - Upload a non-square still portrait with an off-center marker -> pan + zoom onto the marker -> pick **Rounded square** -> Apply -> confirm cropped image centers on the marker and renders with `data-frame="square"` (`border-radius: 20%`) in sidebar, header, settings trigger, and popover preview.
  - Upload a non-square **animated WebP** into `working` -> pan + zoom -> Apply -> confirm it stays animated WebP (`VP8X` + `ANIM`), shows the cropped region, and renders as a rounded square.
  - Toggle **Circle / Rounded square** directly in the avatar popover -> confirm live switch and persistence after restart (including **square → circle → restart**).
  - Duplicate the agent -> confirm copy keeps `avatarFrame`.
  - Test channel picture upload -> confirm crop dialog opens in rounded-square mode with no frame toggle.
  - Capture screenshots of each step, delete temporary test data, and run `/home/admin/.local/bin/openbot-restart` without the debug port.
