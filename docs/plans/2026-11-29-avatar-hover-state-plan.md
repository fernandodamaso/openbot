# Hover State for Custom Avatars — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A custom avatar can carry a fifth state image that shows while the pointer is over it or it is keyboard-focused, matching the reaction generated avatars already have.

**Architecture:** `"hover"` is appended to the contract's `AVATAR_STATE_SLOTS`, so the store, URL scheme, duplication, reload repair, mock and renderer comparison all pick it up from the array. The UI adds one small pure selector (`showAvatarHover`) that the E2E can test without a DOM, and `AgentAvatar` uses it in the custom-image branch plus a shared pointer/focus watcher.

**Tech Stack:** TypeScript, SolidJS, Kobalte, Bun scripts, Electron IPC, `bun:test` is not used — E2E scripts under `scripts/` only.

**Spec:** `/home/admin/Projects/openbot/docs/plans/avatar-hover-state.md`

## Global Constraints

- Branch `custom` only. Commit message form: `Fork: <what> (<why>)`.
- No code comments anywhere.
- Every user-visible string goes through `@openbot/i18n`; no literal copy in JSX.
- New files under `packages/ui/src` need an `exports` entry in `packages/ui/package.json` and `bun run build` must pass.
- E2E only. Do not add Vitest or `bun:test` files.
- The E2E report is written to `/home/admin/Projects/openbot/.openbot-build/avatar-hover-state/report.json`.
- `hover` stays local-desktop: no Team API, no remote-server acceptance, no channel change.
- Never `pkill`. Install with `openbot-fork-update --rebuild`, then `openbot-restart`.
- Keep the diff minimal: no renames, no reformatting of untouched code.

## Review Focus

- A custom avatar at `working`/`waiting`/`failed` is hovered: its status image must stay. Tested in Task 2 step 3.
- An unread agent is hovered: `responded` must keep winning. Tested in Task 2 step 3 (`hasStatusSlot` covers unread).
- `prefers-reduced-motion` user hovers: no image swap, so no animated WebP starts playing. Tested in Task 2 step 3.
- Hover image removed or failing to load while displayed: falls back to the idle image, never a broken frame. Covered by Task 2 step 5 and the live check in Task 3.
- Duplicate and restart: the hover URL must point at the right agent id and slot. Tested in Task 1 steps 4-5.

---

### Task 1: The `hover` slot end to end in data

**Files:**
- Modify: `packages/contracts/src/avatar-images.ts:18`
- Modify: `packages/i18n/src/messages/en/agentSettings.ts:129-132`
- Modify: `packages/i18n/untranslated.json` (generated)
- Modify: `packages/ui/src/features/conversation/AgentSettingsPanel.tsx:147-152`
- Modify: `scripts/agent-state-avatars-e2e.ts:71`
- Create: `scripts/avatar-hover-state-e2e.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `AVATAR_STATE_SLOTS = ["working", "waiting", "failed", "responded", "hover"]`; `isAvatarStateSlot("hover") === true`; i18n key `agentSettings.avatar.stateHover`; `STATE_SLOT_LABELS.hover`.

- [ ] **Step 1: Write the failing E2E**

Create `scripts/avatar-hover-state-e2e.ts` modelled on `scripts/agent-state-avatars-e2e.ts` (same `step`, `required`, `PNG`, temp-dir and report pattern; report path `.openbot-build/avatar-hover-state/report.json`). Five steps:

1. `contracts accept the hover slot`: `AVATAR_STATE_SLOTS` ends with `"hover"`; `isAvatarStateSlot("hover")` true; `parseSetAgentAvatar({ agentId, image: null, slot: "hover" }).slot === "hover"`; `isAgentSummary({ ...agent, avatarStateUrls: { hover: idleUrl } })` true; `isAgentSummary({ ...agent, avatarStateUrls: { hovering: idleUrl } })` false.
2. `set writes hover-<version>.png and keeps the idle image`: after `store.setAvatar(agent.id, image, "hover")`, `updated.avatarUrl === idle.avatarUrl`, URL matches `/slot=hover/u`, and the agent's avatar directory contains `` `hover-${versionOf(url)}.png` ``.
3. `remove deletes the file and the field`: `setAvatar(agent.id, null, "hover")` leaves `avatarStateUrls` absent and the file gone.
4. `a reload keeps a valid hover url and drops a malformed one`: write `hover: <valid>`, `waiting: <another agent id>` through `database.replaceAgents`, reopen `AgentStore`, assert `hover` survives and `waiting` is dropped.
5. `duplicateAgent rebinds the hover url to the copy`: set `hover`, `duplicateAgent`, assert the copy's `hover` URL matches `/agent/${copy.id}\?/u` and `slot=hover`, and `store.resolveAvatar(copy.id, "hover")` ends with `` `hover-${versionOf(url)}.png` ``.

- [ ] **Step 2: Run it to confirm it fails**

Run: `bun scripts/avatar-hover-state-e2e.ts`
Expected: FAIL at step 1 — `hover` is not in `AVATAR_STATE_SLOTS` and the IPC parse throws.

- [ ] **Step 3: Add the slot and the label**

In `packages/contracts/src/avatar-images.ts`, append `"hover"` to `AVATAR_STATE_SLOTS`.

In `packages/ui/src/features/conversation/AgentSettingsPanel.tsx`, add `hover: "agentSettings.avatar.stateHover"` to `STATE_SLOT_LABELS` (the `Record<AvatarStateSlot, AppTextKey>` type makes this mandatory).

In `packages/i18n/src/messages/en/agentSettings.ts`, add `"agentSettings.avatar.stateHover": "Hover"` next to the other `state*` keys. Then run `bun run i18n:check --fix` to record the missing translations, and `bun run i18n:check` again to confirm it passes.

- [ ] **Step 4: Update the existing slot assertion**

In `scripts/agent-state-avatars-e2e.ts:71`, change the expected array to `["working", "waiting", "failed", "responded", "hover"]`.

- [ ] **Step 5: Run both E2E scripts and the typechecks**

Run: `bun scripts/avatar-hover-state-e2e.ts && bun scripts/agent-state-avatars-e2e.ts && bun run typecheck:node && bun run typecheck:renderer && bun run typecheck:api`
Expected: both reports print `"passed": true`; typechecks print nothing but the command line.

- [ ] **Step 6: Commit**

```bash
git add packages/contracts/src/avatar-images.ts packages/i18n packages/ui/src/features/conversation/AgentSettingsPanel.tsx scripts/agent-state-avatars-e2e.ts scripts/avatar-hover-state-e2e.ts
git commit -m "Fork: add a hover state slot for custom avatars (lets a picture avatar react while hovered)"
```

---

### Task 2: Show the hover image while hovered

**Files:**
- Create: `packages/ui/src/avatar-hover.ts`
- Modify: `packages/ui/package.json` (add `"./avatar-hover": "./src/avatar-hover.ts"`)
- Modify: `packages/ui/src/features/agents/AgentAvatar.tsx` (watcher at ~328-363, custom branch at ~199-211, `shownUrl` at ~142-149)
- Modify: `packages/ui/src/features/conversation/AgentSettingsPanel.tsx:1234-1242` (tile preview)
- Modify: `scripts/avatar-hover-state-e2e.ts` (one more step)

**Interfaces:**
- Consumes: `AVATAR_STATE_SLOTS` containing `"hover"` (Task 1), `stateSlot()` and `shownUrl()` internals of `AgentAvatar`.
- Produces: `showAvatarHover(input: { hovered: boolean; reducedMotion: boolean; hasStatusSlot: boolean }): boolean`; `AgentAvatar` renders `data-hover="true"` on `.agent-avatar-custom` while the hover image is shown.

- [ ] **Step 1: Extend the E2E with the rule**

Add step 6 to `scripts/avatar-hover-state-e2e.ts`, importing `showAvatarHover` from `@openbot/ui/avatar-hover`:

```ts
assert.equal(showAvatarHover({ hovered: true, reducedMotion: false, hasStatusSlot: false }), true);
assert.equal(showAvatarHover({ hovered: false, reducedMotion: false, hasStatusSlot: false }), false);
assert.equal(showAvatarHover({ hovered: true, reducedMotion: true, hasStatusSlot: false }), false);
assert.equal(showAvatarHover({ hovered: true, reducedMotion: false, hasStatusSlot: true }), false);
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `bun scripts/avatar-hover-state-e2e.ts`
Expected: FAIL — cannot resolve `@openbot/ui/avatar-hover`.

- [ ] **Step 3: Write the selector**

Create `packages/ui/src/avatar-hover.ts`:

```ts
export interface AvatarHoverInput {
  hovered: boolean;
  reducedMotion: boolean;
  hasStatusSlot: boolean;
}

export function showAvatarHover(input: AvatarHoverInput): boolean {
  return input.hovered && !input.reducedMotion && !input.hasStatusSlot;
}
```

Add the export entry to `packages/ui/package.json` under the other one-word entries.

- [ ] **Step 4: Wire the watcher and the custom branch**

In `AgentAvatar.tsx`, extract the listener block from `GeneratedAvatar`'s `onSettled` (lines ~335-362) into a module-level helper that takes the element getter and `enter`/`leave` callbacks, attaches `pointerenter`, `pointerleave`, `focusin` (only when `event.target` is `:focus-visible`) and `focusout` (only when the related target left the group) on `element.closest(HOVER_GROUP) ?? element` when that element matches `HOVER_GROUP`, and returns its own cleanup through `createEffect`. Call it from `GeneratedAvatar` with the existing hover-face logic unchanged.

In `AgentAvatar`, add:

```ts
const [customElement, setCustomElement] = createSignal<HTMLSpanElement>();
const [customHovered, setCustomHovered] = createSignal(false);
```

call the same watcher with `() => customElement()` and `enter`/`leave` toggling `customHovered`, and set `ref={setCustomElement}` on the custom `<span>`. Compute:

```ts
const hoverUrl = createMemo(() => {
  const active = showAvatarHover({
    hovered: customHovered(),
    reducedMotion: prefersReducedMotion() || documentStillFaces(),
    hasStatusSlot: stateSlot() !== null,
  });
  return active ? (stateUrls()?.hover ?? null) : null;
});
```

In `shownUrl`, prefer a non-failed `hoverUrl()` before `stateUrl()`. Add `data-hover={hoverUrl() ? "true" : undefined}` to the custom span.

- [ ] **Step 5: Settings tile preview**

In `AgentSettingsPanel.tsx`, inside the `For each={AVATAR_STATE_SLOTS}` tile, render the hover slot with `url={props.agent.avatarStateUrls?.hover ?? avatarUrl()}`, `mood="idle"` and no `stateUrls` prop; every other slot keeps the current `mood={slot}` and `stateUrls` props. A failed hover image therefore falls back to the idle image through the existing `onError` path.

- [ ] **Step 6: Run the checks**

Run: `bunx biome check --write --max-diagnostics=none packages/ui/src/avatar-hover.ts packages/ui/src/features/agents/AgentAvatar.tsx packages/ui/src/features/conversation/AgentSettingsPanel.tsx && bun run typecheck:renderer && bun run typecheck:node && bun scripts/avatar-hover-state-e2e.ts && bun run build`
Expected: biome reports no remaining fixes, both typechecks pass, the E2E report prints `"passed": true` with six steps, build succeeds.

- [ ] **Step 7: Commit**

```bash
git add packages/ui/package.json packages/ui/src/avatar-hover.ts packages/ui/src/features/agents/AgentAvatar.tsx packages/ui/src/features/conversation/AgentSettingsPanel.tsx scripts/avatar-hover-state-e2e.ts
git commit -m "Fork: swap a custom avatar to its hover image while hovered (gives picture avatars the reaction generated faces already have)"
```

---

### Task 3: Prove it in the installed app

**Files:**
- Create: `/home/admin/Projects/openbot/.openbot-build/avatar-hover-state/live/*.png`
- Create: `/home/admin/Projects/openbot/.openbot-build/avatar-hover-state/report.json` (extend with `live` section)

**Interfaces:**
- Consumes: everything above, installed through `openbot-fork-update --rebuild`.
- Produces: a live report and screenshots the owner can open.

- [ ] **Step 1: Rebuild and restart with a debug port**

Run: `/home/admin/.local/bin/openbot-fork-update --rebuild && TMPDIR=/tmp /home/admin/.local/bin/openbot-restart --remote-debugging-port=9333`
If `curl -s -m 2 http://127.0.0.1:9333/json/version` is empty after 8 s, run the restart once more. Port 9222 belongs to the owner's Chrome; never touch it.

- [ ] **Step 2: Drive the app over CDP**

With `playwright-core` (`chromium.connectOverCDP("http://127.0.0.1:9333")`, main page is the one whose URL contains `/index.html`), using a throwaway script in `/tmp/opencode`:

1. Create a temp agent whose idle avatar is one solid colour and whose `hover` slot is a second solid colour, via `window.openbot.agent` (create, then `setAvatar` with `slot: "hover"`).
2. Find its sidebar row by name, hover it, wait for the custom avatar's `src` to contain `slot=hover` and `data-hover="true"`; screenshot.
3. Move the pointer off the row, wait for the `src` to stop containing `slot=hover` and `data-hover` to disappear; screenshot.
4. Hover again, then remove the `hover` slot through `window.openbot.agent.setAvatar` with `image: null` while the pointer is still on the row, and assert the `src` falls back to the idle URL with no broken frame; screenshot.
5. Open Agent settings, assert the States grid has five tiles and the fifth label reads `Hover`, and that its preview `img` is the hover URL; screenshot.
6. Delete the temp agent and confirm its avatar directory is gone.

- [ ] **Step 3: Record the live result**

Write the assertions, timings and screenshot paths into `/home/admin/Projects/openbot/.openbot-build/avatar-hover-state/report.json` next to the E2E steps, and confirm that file still reports `"passed": true` for all six headless steps.

- [ ] **Step 4: Restart without the debug port**

Run: `/home/admin/.local/bin/openbot-restart`
Expected: `OpenBot restarted (pid …)` and the app stays up. No commit here; `.openbot-build` is not tracked.
