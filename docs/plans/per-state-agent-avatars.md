# Implementation Plan: Per-State Images for Custom Agent Avatars

## Summary

Allow each custom agent avatar on the local fork (`custom`, based on `v0.81.1` / `2efc1f070`) to display a distinct uploaded image (PNG, JPEG, or WebP, including animated WebP) for each live agent state: `working`, `waiting`, `failed`, and `responded`. Keep the current `avatarUrl` as the `idle` image.

This plan is for the personal fork only (tracked upstream in `nightly-labs/openbot#14786`).

---

## Fork Rules and Scope

- **Branch:** `custom` only. Commit messages follow `Fork: <what> (<why>)`.
- **Code rules (`AGENTS.md`):** No comments in code or config files. All user-visible strings come from `@openbot/i18n`. Keep upstream diffs small. Never touch `OPENBOT_FORK_SELF_UPDATE` in `src/main/update-service.ts`.
- **Rule set aside on purpose:** **Joined servers** (`AGENTS.md`). Phase 1 is local desktop only so the fork does not alter the frozen Team API wire protocol (`packages/contracts/src/team-protocol/`).
- **Testing rule (`AGENTS.md` -> Tests):** Use an E2E script under `scripts/` writing `.openbot-build/agent-state-avatars/report.json`. Do not add Vitest unit tests outside protected areas.

---

## Finalized Design Decisions

| Topic | Decision |
| :--- | :--- |
| Slots | `working`, `waiting`, `failed`, `responded`. Idle stays `avatarUrl`. |
| Mood-to-slot mapping | `working`, `connecting` -> `working`; `waiting` -> `waiting`; `failed` -> `failed`; `responded` -> `responded`; `idle`, `asleep` -> `null`. |
| Unread replies -> `responded` | Keep `computeAgentAvatarMoods` unchanged so generated faces and the Agent Dock stay identical to upstream. Pass `unread` to `AgentAvatar` from sidebar rows and pinned avatars so unread replies select `avatarStateUrls.responded` only when that slot exists. Priority stays `failed` > `waiting` > `working` > `responded` > `idle`. |
| Chat header avatar | Pass live `mood` to `ConversationHeader` only when the active agent has `avatarStateUrls`. Generated faces keep their idle hover expressions in the header. |
| Fallback & idle removal | Fallback order: `stateUrl` -> idle `avatarUrl` -> `GeneratedAvatar`. Removing or replacing the idle image, picking a generated face (`selectGeneratedAvatar`), or accepting a generated profile (`saveReviewedProfile`) leaves all slot images untouched. Each slot has its own Remove button. |
| Data model & files | Add `avatarStateUrls?: Partial<Record<AvatarStateSlot, string>>` on `AgentSummary`. Stored in existing `projection_agents` JSON (no SQL migration). Files saved at `<userData>/avatars/agents/<agentId>/<slot>-<uuid>.<ext>`. URL: `openbot-avatar://agent/<agentId>?v=<uuid>&type=<mime>&slot=<slot>`. |
| Limits & formats | Reuse `isValidAvatarImage`, `AVATAR_IMAGE_LIMITS.storedBytes` (512 KB per image, max 5 images per agent), and `normalizeAvatarFile` (preserves animated WebP). |
| IPC | Extend `SetAgentAvatarInput` on `agent:set-avatar` with `slot?: AvatarStateSlot`. Reject `slot !== undefined` on remote servers. |
| UI gating | Show state-image controls in `AgentSettingsPanel` only when `onSetAgentAvatarState` is passed, and pass it only when `props.server?.kind === "local"` on desktop. |
| Editor layout | Compact 2x2 grid for the 4 slots inside the avatar popover above `.avatar-editor-divider`. |
| Locales | Add English keys in `packages/i18n/src/messages/en/agentSettings.ts` and `packages/i18n/src/messages/en/error/team.ts`; record non-English gaps in `packages/i18n/untranslated.json` via `bun run i18n:check --accept=<locale>`. |
| Duplication & Phase 2 | Copy state images in `AgentStore.duplicateAgent` now. Defer Agent Dock, Dynamic Island, joined-server Team API, and export/backup/transfer (`maintenance-service.ts`, instance transfer, templates, marketplace drop `avatarStateUrls`). |

---

## Stage 1: Contracts, IPC, Backend Store, Protocol

Target commit: `Fork: store and serve per-state agent avatar images (allows custom images for working, waiting, failed and replied states)`

### 1.1 Contracts
- [ ] `packages/contracts/src/avatar-images.ts`
  - Export `AVATAR_STATE_SLOTS = ["working", "waiting", "failed", "responded"] as const`.
  - Export `type AvatarStateSlot = (typeof AVATAR_STATE_SLOTS)[number]`.
  - Export `isAvatarStateSlot(value: unknown): value is AvatarStateSlot`.
- [ ] `packages/contracts/src/ipc-agents.ts`
  - Re-export `AVATAR_STATE_SLOTS`, `type AvatarStateSlot`, and `isAvatarStateSlot` from `./avatar-images`.
  - Add `avatarStateUrls?: Partial<Record<AvatarStateSlot, string>>` to `AgentSummary` after `avatarUrl` (line ~257).
  - Add `isAvatarStateUrls(value: unknown)`: validates `isDynamicRecord(value)`, every key passes `isAvatarStateSlot`, and every value passes `isBoundedString(entry, INPUT_LIMITS.avatarUrl)`.
  - Update `hasAgentSummaryFields` (line ~316): require `value.avatarStateUrls === undefined || isAvatarStateUrls(value.avatarStateUrls)`.
  - Add `slot?: AvatarStateSlot` to `SetAgentAvatarInput` (line ~373).

### 1.2 IPC input parsing and handler
- [ ] `src/main/ipc/agent-inputs.ts` (`parseSetAgentAvatar`, line ~879)
  - Read `value.slot`. If `undefined`, omit it from the returned object.
  - Otherwise require `isAvatarStateSlot(value.slot)` or throw `new Error("Invalid agent avatar slot.")`.
- [ ] `src/main/ipc/agent-handlers.ts` (`setAvatar`, line ~1070)
  - `local`: `runCauseEffect(service.setAvatar(parsed.agentId, parsed.image, parsed.slot))`.
  - `remote`: if `parsed.slot !== undefined`, throw `new Error(sourceText("error.team.avatarStateLocalOnly"))`; otherwise call `remoteServers.setAgentAvatar(parsed.agentId, parsed.image, serverId)`.
- [ ] `packages/i18n/src/messages/en/error/team.ts`
  - Add `error.team.avatarStateLocalOnly` with unique English text (for example: `"State avatar images are only supported on this computer."`) so `matchingSourceKeys` in `scripts/i18n-check.ts` matches only this key.

### 1.3 Backend store and service
- [ ] `src/backend/agent-store.ts`
  - `agentAvatarUrl(agentId, version, mimeType, slot?)` (line ~2212): set `url.searchParams.set("slot", slot)` when `slot` is defined.
  - `parseAgentAvatarUrl(value, expectedAgentId)` (line ~2219):
    - If `url.searchParams.has("slot")`, require `isAvatarStateSlot(url.searchParams.get("slot"))` (reject empty or invalid string with `null`) and return `{ version, mimeType, slot }`.
    - Otherwise return `{ version, mimeType }`.
  - `resolveAvatar(agentId, slot?)` (line ~1006):
    - Select `slot ? agent.avatarStateUrls?.[slot] : agent.avatarUrl`.
    - Parse with `parseAgentAvatarUrl(rawUrl, agent.id)` and require `parsed.slot === slot`.
    - Resolve path to `join(this.#avatarsRoot, agent.id, slot ? `${slot}-${parsed.version}.${extension}` : `${parsed.version}.${extension}`)`.
  - `setAvatar(agentId, image, slot?)` and `#setAvatar` (line ~951):
    - If `slot === undefined`: keep existing idle behavior unchanged.
    - If `slot !== undefined`:
      - If `image === null` and `!agent.avatarStateUrls?.[slot]`: return `{ ...agent }` immediately without calling `#persist`.
      - Save `previous = this.resolveAvatar(agentId, slot)`, `previousStateUrls = agent.avatarStateUrls`, and `previousUpdatedAt = agent.updatedAt`.
      - Never mutate `agent.avatarStateUrls` in place: construct a new object when setting a slot, or omit the slot when removing; `delete agent.avatarStateUrls` when no slots remain.
      - Write `<slot>-<version>.<ext>` with `writeFileAtomically`, assign `agent.avatarStateUrls`, update `agent.updatedAt`, and call `#persist(image ? "agent.avatar-state-updated" : "agent.avatar-state-removed")`.
      - On `#persist` failure: restore `previousStateUrls` (or `delete agent.avatarStateUrls` when `previousStateUrls === undefined`) and `previousUpdatedAt`, remove the newly written file, and rethrow.
      - On success: delete `previous.path` if present.
      - Leave `list()` and `get()` unchanged (immutability + IPC structured clone protect store state).
  - Load and repair path:
    - `isStoredAgent` (line ~1898): allow `record.avatarStateUrls === undefined || isAvatarStateUrls(record.avatarStateUrls)`.
    - `readStoredAgent` (line ~2055): validate `value.avatarStateUrls` and include it on `PersistedStoredAgent`, or call `reset("avatarStateUrls", undefined)` if malformed.
    - `normalizeStoredAgent` (line ~2179):
      - Idle `avatarUrl` (line ~2185): also check `parsed.slot === undefined`.
      - `avatarStateUrls`: validate each `[slot, rawUrl]` with `parseAgentAvatarUrl(rawUrl, agent.id)` and `parsed.slot === slot`; keep only valid entries and delete/omit `avatarStateUrls` when empty.
  - `duplicateAgent` (lines ~398-505):
    - Collect resolved state avatars across `AVATAR_STATE_SLOTS` and fingerprint each file alongside `sourceAvatar`.
    - Create `stagedAvatarDirectory` when `sourceAvatar` or any state avatar exists; copy each state file to `<slot>-<version>.<ext>` and populate `record.avatarStateUrls[slot] = agentAvatarUrl(record.id, item.version, item.mimeType, slot)`.
    - Verify every staged and source state avatar fingerprint before moving `stagedAvatarDirectory` to `avatarDirectory` (rename when `sourceAvatar` or any state avatar exists).
    - `duplicationProfileSignature` (line ~1656) already captures `avatarStateUrls` via object spread.
- [ ] `src/backend/agent-service.ts`
  - Forward optional `slot?: AvatarStateSlot` in `setAvatar` (line ~4905) and `resolveAvatar` (line ~5317).
- [ ] `src/main/local-servers/local-servers.ts` (line ~120)
  - In `parseWorkingLine`, strip `avatarStateUrls` alongside `avatarUrl: null`.

### 1.4 Protocol handler
- [ ] `src/main/session-configuration.ts` (`openbot-avatar`, lines ~179-198)
  - Read `const hasSlot = url.searchParams.has("slot")`.
  - If `url.hostname === "channel"` and `hasSlot`: return `404`.
  - If `url.hostname === "agent"` and `hasSlot`: validate `rawSlot = url.searchParams.get("slot")` with `isAvatarStateSlot`; return `404` on invalid or empty string.
  - Call `agents.resolveAvatar(id, slot)`. Keep the `v` check and immutable cache headers.

### 1.5 Stage 1 checks
- [ ] Run `biome check --write --max-diagnostics=none <stage-1 changed paths>`.
- [ ] Run `bun run typecheck:node`.

---

## Stage 2: Renderer Data Flow, `AgentAvatar`, Header, Editor UI, i18n

Target commit: `Fork: render and edit per-state agent avatar images (shows state images in sidebar and header and adds a 2x2 slot editor in agent settings)`

### 2.1 Renderer data flow
- [ ] `packages/ui/src/data.ts` (`AgentProfile`, line ~273)
  - Add `avatarStateUrls?: Partial<Record<AvatarStateSlot, string>> | undefined`.
- [ ] `packages/ui/src/features/agents/agent-profile.ts` (`toAgentProfile`, line ~41)
  - Copy `...(stored.avatarStateUrls === undefined ? {} : { avatarStateUrls: { ...stored.avatarStateUrls } })`.
- [ ] `src/renderer/src/app-message-projection.ts` (`agentProfilesEqual`, line ~276)
  - Compare `avatarStateUrls` across `AVATAR_STATE_SLOTS` with a small `avatarStateUrlsEqual` helper.
- [ ] `src/renderer/src/features/agents/agents-context.tsx` (`setAgentAvatar`, line ~287)
  - Add optional `slot?: AvatarStateSlot` parameter and pass `{ agentId, image, ...(slot ? { slot } : {}) }` to `agentsPort().agent.setAvatar`.
  - Keep `changed_fields: ["avatar"]` (matches `CHANGED_FIELDS` in `src/renderer/src/analytics.ts:709-722`).
- [ ] `src/renderer/src/preview/mock-openbot.ts` (`setAvatar`, line ~2780)
  - Handle `input.slot`: update or remove `avatarStateUrls[slot]` (delete `avatarStateUrls` when empty) with a distinct per-slot URL (e.g., data URL or `mock-avatar://${input.agentId}?slot=${input.slot}&v=${crypto.randomUUID()}`), without modifying idle `avatarUrl`.

### 2.2 Slot selection, `AgentAvatar`, sidebar unread, and chat header
- [ ] `packages/ui/src/features/agents/agent-avatar-mood.ts`
  - Keep `computeAgentAvatarMoods` unchanged.
  - Export `avatarStateSlotForMood(mood: AvatarMood): AvatarStateSlot | null`.
- [ ] `packages/ui/src/features/agents/AgentAvatar.tsx`
  - Extend `AgentAvatarProps`:
    - Add `"avatarStateUrls"` to `agent` `Pick` (line ~82).
    - Add `stateUrls?: Partial<Record<AvatarStateSlot, string>> | null | undefined`.
    - Add `unread?: boolean | undefined`.
  - Resolve `stateUrls()` from `props.stateUrls !== undefined ? props.stateUrls : (props.agent?.avatarStateUrls ?? null)`.
  - Compute `slot = () => avatarStateSlotForMood(mood()) ?? (props.unread ? "responded" : null)` and `stateUrl = createMemo(() => { const s = slot(); return s ? (stateUrls()?.[s] ?? null) : null; })`.
  - Preload present slot URLs (`new Image().src = src`) in a `createEffect` when `stateUrls()` changes to prevent a blank frame on first animated WebP switch.
  - Track failed URLs in a `ReadonlySet<string>` signal (`failedUrls`), pruning entries that are neither `stateUrl()` nor `url()` when those change.
  - Compute `shownUrl()`:
    - `stateUrl()` if non-null and not in `failedUrls()`;
    - else `url()` if non-null and not in `failedUrls()`;
    - else `null`.
  - Use `<Show when={shownUrl()}>` (not `url()`) and pass `url={shownUrl()}` to `AvatarImage`. On error, add the failed URL to `failedUrls`.
  - `breathe()`: return `undefined` whenever `shownUrl() === stateUrl()` (state image carries its own motion); keep existing breathe when falling back to idle `url()` while busy.
- [ ] Sidebar unread wiring:
  - `packages/ui/src/features/sidebar/SidebarAgentRow.tsx` (line ~100): pass `unread={state()?.kind === "unread"}` to `<AgentAvatar>`.
  - `packages/ui/src/features/sidebar/SidebarAgentIndicator.tsx` (`SidebarPinnedAvatar`, lines ~338-345): add `"avatarStateUrls"` to the `agent` `Pick` and pass `unread={props.agentState()?.kind === "unread"}` to `<AgentAvatar>`.
- [ ] Chat header mood wiring:
  - `packages/ui/src/features/conversation/ConversationHeader.tsx` (lines ~14, ~141): add `mood?: AvatarMood | undefined` to `ConversationHeaderProps` and pass `mood={props.mood}` to `<AgentAvatar>`.
  - `src/renderer/src/features/conversation/conversation-types.ts`: add optional `agentMood?: AvatarMood | undefined` to `ConversationProps`.
  - `src/renderer/src/features/conversation/WorkspaceConversation.tsx`: call `createAgentActivity()` once and pass `agentMood={activeAgent()?.avatarStateUrls ? agentMoods()[activeAgent()!.id] : undefined}` to `<Conversation>`.
  - `src/renderer/src/features/conversation/ConversationHeader.tsx` (line ~128): pass `mood={props.agentMood}` to `<SharedConversationHeader>`.

### 2.3 Editor UI, CSS, i18n, and Storybook
- [ ] Wiring desktop local-only prop:
  - `packages/ui/src/features/conversation/AgentSettingsPanel.tsx` (line ~198): add optional `onSetAgentAvatarState?: ((agentId: string, slot: AvatarStateSlot, image: AvatarImageInput | null) => Promise<void>) | undefined`.
  - `src/renderer/src/features/conversation/conversation-types.ts` (line ~202): add optional `onSetAgentAvatarState` so `WebWorkspace.tsx` compiles unchanged.
  - `src/renderer/src/features/conversation/ConversationPanels.tsx` (line ~959): pass `onSetAgentAvatarState={props.server?.kind === "local" ? props.onSetAgentAvatarState : undefined}` to `<AgentSettingsPanel>` (the wrapper in `src/renderer/src/features/conversation/AgentSettingsPanel.tsx:481` spreads `{...props}` automatically).
  - `src/renderer/src/features/conversation/WorkspaceConversation.tsx` (line ~620) and `src/renderer/src/features/channels/WorkspaceChannelConversation.tsx` (line ~190): pass `onSetAgentAvatarState={(agentId, slot, image) => setAgentAvatar(agentId, image, slot)}`.
- [ ] `packages/ui/src/features/conversation/AgentSettingsPanel.tsx` (avatar popover, after line ~1102 and before `.avatar-editor-divider`):
  - Add a separate hidden file input ref (`stateFileInput`) and local `pendingStateSlot: AvatarStateSlot | null`.
  - Add `uploadAgentAvatarState(file)` and `removeAgentAvatarState(slot)`:
    - Guard `if (draft.avatar.uploadBusy) return;` at the start of both handlers.
    - Read and clear `pendingStateSlot` before awaiting `normalizeAvatarFile(file)`.
    - Toggle `draft.avatar.uploadBusy`, report errors via `reportSaveError`, and clear `stateFileInput.value = ""` in `finally`.
  - Render `<Show when={props.onSetAgentAvatarState}>` with section heading (`t("agentSettings.avatar.states")`) and a 2x2 grid over `AVATAR_STATE_SLOTS`.
  - Each grid cell renders two **sibling** buttons inside a wrapper `<div>` (no nested buttons):
    1. Upload tile button: `<AgentAvatar seed={draft.avatar.seed} hue={draft.avatar.hue} color={draft.avatar.color} url={avatarUrl()} stateUrls={props.agent.avatarStateUrls} mood={slot} />` + literal-mapped label (`STATE_SLOT_LABELS[slot]`).
    2. Compact Remove `<IconButton>` (or `<Button>`) shown when `Boolean(props.agent.avatarStateUrls?.[slot])`, with `aria-label={t("agentSettings.avatar.removeState", { state: t(STATE_SLOT_LABELS[slot]) })}`.
  - Disable all tiles and Remove buttons while `draft.avatar.uploadBusy` is true.
- [ ] `packages/ui/src/features/agents/avatar-editor.css`
  - Add compact 2x2 grid tile styles (`.avatar-state-grid`, `.avatar-state-cell`, `.avatar-state-tile`, `.avatar-state-remove`) reusing existing border, hover, radius, and disabled tokens.
- [ ] `packages/i18n/src/messages/en/agentSettings.ts`
  - Add:
    - `agentSettings.avatar.states`
    - `agentSettings.avatar.stateWorking`
    - `agentSettings.avatar.stateWaiting`
    - `agentSettings.avatar.stateFailed`
    - `agentSettings.avatar.stateReplied`
    - `agentSettings.avatar.removeState`
  - Reference every key as a literal via `const STATE_SLOT_LABELS: Record<AvatarStateSlot, AppTextKey>`.
  - Register missing non-English translations in `packages/i18n/untranslated.json`:
    ```bash
    for locale in ar de es fr he it ja ko nl pl pt ru tr zh; do
      bun run i18n:check --accept="$locale"
    done
    bun run i18n:check
    ```
- [ ] `src/renderer/stories/Avatars.stories.tsx`
  - Add a story demonstrating per-state custom avatars across `idle`, `working`, `waiting`, `failed`, `responded`, and fallback when a slot is unset.

---

## Stage 3: E2E Script, Verification, and Live Install

Target commit: `Fork: add E2E verification script for per-state agent avatars (checks storage, reload, duplication and cleanup)`

### 3.1 E2E script
- [ ] Create `scripts/agent-state-avatars-e2e.ts` writing `.openbot-build/agent-state-avatars/report.json`.
  - Exercise against a temporary directory and real `OpenBotDatabase` + `AgentStore`:
    1. `isAgentSummary` / `isClientAgentSummary` and `parseSetAgentAvatar` accept valid `avatarStateUrls` / slots and reject invalid keys, values, or slots.
    2. Set a state slot -> writes `<slot>-<uuid>.<ext>`, sets `avatarStateUrls[slot]`, keeps idle `avatarUrl` untouched.
    3. Replace a state slot -> writes new file and removes old file for that slot.
    4. Remove an unset slot -> returns without writing a new roster event.
    5. Remove the last set slot -> removes file and deletes `avatarStateUrls`.
    6. Persist failure -> restores previous `avatarStateUrls` and removes the new file.
    7. `resolveAvatar(id, slot)` -> resolves slot file, rejects mismatched slot or idle URL carrying `slot=`.
    8. Restart reload (new `AgentStore` on the same DB) -> preserves valid `avatarStateUrls` and drops malformed entries.
    9. `duplicateAgent` -> copies state files and rewrites `avatarStateUrls` for the new agent ID.
    10. `deleteAgent` -> deletes all slot files with the agent avatar directory.

### 3.2 Narrow checks (run one at a time)
- [ ] `biome check --write --max-diagnostics=none <all changed files>`
- [ ] `bun run typecheck:node`
- [ ] `bun run typecheck:renderer`
- [ ] `bun run i18n:check`
- [ ] `bun scripts/agent-state-avatars-e2e.ts`
- [ ] `bun run build`

### 3.3 Install and verify in the real OpenBot app
- [ ] Commit all changes on `custom` with `Fork: <what> (<why>)` messages (no `--no-verify`).
- [ ] Run `/home/admin/.local/bin/openbot-fork-update --rebuild`.
- [ ] Run `/home/admin/.local/bin/openbot-restart`.
- [ ] Verify live in the real OpenBot window and capture screenshots:
  - Open Agent Settings -> avatar popover -> confirm the 2x2 state grid renders cleanly.
  - Upload images for `working`, `waiting`, `failed`, and `responded` (including an animated WebP if available).
  - Trigger states and check sidebar row, pinned avatar, chat header, and `AgentActivity` row.
  - Remove one slot and confirm fallback to idle image / generated face.
  - Restart OpenBot and confirm persistence.
  - Duplicate the agent and confirm the copy keeps the state images.
