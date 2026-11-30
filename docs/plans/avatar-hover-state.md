# Hover state for custom avatars

Design, 2026-11-29. Small change: one new avatar state slot plus a hover rule in `AgentAvatar`.

## Intent

A generated avatar reacts when the pointer enters it: the face changes to a random hover expression and the animation speeds up (`AgentAvatar.tsx`, `startInteraction`). A custom (uploaded) avatar is a plain `<img>` and does nothing, so the two kinds of avatar feel different in every list, header and tile.

Give a custom avatar the same kind of reaction, chosen by the owner: a fifth state slot, `hover`, holding the image shown while the avatar is hovered. Animated WebP is allowed, so the reaction can be a clip.

## Goals

- Upload, replace and remove a `hover` image from Settings -> Avatar -> States, exactly like the four existing slots.
- While the pointer is over the avatar (or it is keyboard-focused), show the hover image instead of the idle one.
- Keep status readable: only substitute at idle mood, matching the generated rule (`props.mood === "idle"`).
- Work everywhere a custom avatar is drawn: sidebar, header, dock, settings tiles, marketplace, search.
- Survive restart, duplication and closed/reopened settings.

## Non-goals

- Channel pictures: they have no state slots and no hover reaction today; unchanged.
- Remote agents and the Team API: state slots stay local-desktop only; `hover` inherits the existing rejection.
- Generated avatars: hover behaviour unchanged.
- No new animation system, no CSS motion on custom images.

## Anti-goals

- A hover image that hides a working/waiting/failed badge. Hence the idle-only rule.
- A second upload path: the hover image goes through the same crop dialog, limit checks and file layout as the other slots.

## Approaches considered

1. **New `hover` state slot (chosen).** One value in `AVATAR_STATE_SLOTS`; the store, URL scheme, duplication, validation, mock and renderer comparison loops are all data-driven over that array, so the backend work is nearly free. UI work is the tile, its label, and the hover rule in `AgentAvatar`.
2. **Built-in hover motion** (scale/lift the existing image). No upload and no data model, but not authorable and a still portrait cannot "react". Rejected: the owner asked for a state.
3. **Both.** Hover image plus a motion fallback when empty. Rejected as scope: it adds a second visual language for the same gesture.

## Decisions

- **Slot name** `hover`, appended last in `AVATAR_STATE_SLOTS` so existing ordered uses and tests keep their meaning.
- **Priority**: hover image wins over the mood slot image while hovered, but only when `mood === "idle"` and no `unread` responded slot is active. Unread is part of the idle presentation today, so a hovered row with unread replies keeps showing `responded`; the hover image shows on the next hover after the unread is cleared. Rationale: status outranks decoration.
- **Reduced motion**: no substitution when `prefers-reduced-motion: reduce` matches. An animated WebP cannot be paused inside an `<img>`, so obeying the setting means not triggering it. The idle image stays.
- **Focus**: `:focus-visible` on the interactive group counts as hovered, same as generated avatars.
- **Reaction scope**: the listener targets the nearest `button, a, [role=button]` (existing `HOVER_GROUP`), so hovering the whole row counts, not just the 20px circle.
- **Shared listener**: extract the pointer/focus wiring into one small helper used by both the generated and the custom branch, instead of a third copy. No wrapper element is added; the custom span keeps its own class and data attributes.
- **Settings tile**: the hover tile renders `avatarStateUrls.hover ?? avatarUrl` directly, because `hover` is not a mood and `MOOD_STATE_SLOTS` must not learn it.
- **Grid**: keep two columns; the fifth tile sits alone on the last row. A 3-column grid would shrink the existing four.
- **Crop**: hover uploads reuse the crop dialog. Cropping an animation keeps its frames (verified in the previous task), at the cost that a fixed crop rect also crops the motion; owners who want full-frame motion can upload a square source.
- **Storage**: `avatars/agents/<agentId>/hover-<uuid>.<ext>`, URL `openbot-avatar://agent/<id>?v=<uuid>&type=<mime>&slot=hover`. No migration: `avatarStateUrls` is JSON on `projection_agents`.

## What this touches

| Area | Change |
| --- | --- |
| `packages/contracts/src/avatar-images.ts` | `"hover"` in `AVATAR_STATE_SLOTS` (the type, guard, `isAvatarStateUrls`, IPC parse follow). |
| `src/backend/agent-store.ts` | none expected: loops over `AVATAR_STATE_SLOTS` (write, remove, duplicate, reload repair, resolve). Verify each path accepts `hover`. |
| `packages/ui/src/features/agents/AgentAvatar.tsx` | shared interaction helper; custom branch shows `stateUrls.hover` while hovered at idle; `data-hover` for CSS/tests. |
| `packages/ui/src/features/conversation/AgentSettingsPanel.tsx` | `STATE_SLOT_LABELS.hover`, tile URL rule. |
| `packages/i18n/src/messages/en/agentSettings.ts`, `packages/i18n/untranslated.json` | `agentSettings.avatar.stateHover` = "Hover". |
| `scripts/agent-state-avatars-e2e.ts` (or a new small e2e) | hover slot set/remove/persist/duplicate checks. |

## Verification

1. `bun run typecheck:node`, `typecheck:renderer`, `typecheck:api`, `bun run i18n:check`, `bun run build`.
2. E2E: contract accepts `hover` and rejects a bogus slot; set writes `hover-<uuid>.<ext>` and sets only that key; remove deletes file and key; restart keeps it; duplicate rewrites the URL for the new id.
3. Live, in the installed app over the debug port: hover a custom-avatar agent -> hover image appears (`data-hover="true"`, `src` contains `slot=hover`), unhover -> idle image returns; hover while working -> unchanged; unread -> responded stays; screenshot before/after.
4. Rebuild and restart, then confirm the tile and the hover reaction by hand.
