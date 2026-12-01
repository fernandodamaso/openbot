# Bold Text Colour in Agent Bubbles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bold text in an agent's chat bubble uses a colour derived from that bubble's own tint, with at least 4.5:1 contrast against the bubble in both themes.

**Architecture:** One CSS rule in the existing `message-content.css` fragment. The bubble already publishes its tint as `--message-bubble-tint` on each row, so the rule mixes 45% of that tint into `--openbot-text-primary`. The result is a pastel in dark theme and a deep shade in light theme from one declaration, with no JavaScript, no theme query and no colour literal. The selector stops at the bubbles that actually have a tinted fill: muted coloured agent bubbles in the chat and in the agent dock.

**Tech Stack:** CSS custom properties, `color-mix()`, CSS relative colour values. No TypeScript change.

**Spec:** `/home/admin/Projects/openbot/docs/plans/2026-12-01-agent-bold-text-colour-design.md`

## Global Constraints

- Branch `custom` only. Commit message form: `Fork: <what> (<why>)`.
- No code comments anywhere.
- `check:ui` allows zero colour literals in stylesheets. Use `--openbot-*` tokens only.
- Keep component rules in `packages/ui/src/features/conversation/styles/`. Do not add an import to `conversation.css`.
- E2E only. Do not add Vitest or `bun:test` files. A CSS colour needs no test file.
- Do not run `bun run lint`, `bun run typecheck`, `bun run check:ui` or `bun run build` by hand. The pre-commit hook runs the checks it needs.
- Never `pkill` the app. Install with `/home/admin/.local/bin/openbot-fork-update --rebuild`, then `/home/admin/.local/bin/openbot-restart`.
- Keep the diff minimal: no renames, no reformatting of untouched code.

## Review Focus

- A chat colour that is close to neutral: bold must still differ from the body text. Checked in Task 2, step 3.
- A muted agent bubble with no chat colour set: bold stays the normal text colour, never a broken or transparent colour. Checked in Task 2, step 4.
- A `ghost` agent bubble (image or video reply): bold must not take the tint, because that bubble has no tinted fill. Checked in Task 2, step 5.
- Glass mode over a light and a dark wallpaper: the effective bubble moves with the wallpaper. Checked in Task 2, step 6.
- Bold inside a link, inline code or struck text: inline code keeps its own colour, and struck bold stays muted. A bold link takes the tint, because `.message-link` inherits its colour. Checked in Task 2, step 7.

---

### Task 1: The bold colour rule

**Files:**
- Modify: `packages/ui/src/features/conversation/styles/message-content.css:58-60`

**Interfaces:**
- Consumes: `--message-bubble-tint` (set by `.message-bubble-colored` at `messages.css:289` from the inline `--message-chat-color` at `ChatMessageRow.tsx:96`) and `--openbot-text-primary` (white in dark, `#141414` in light).
- Produces: nothing that other tasks call. Task 2 checks the rendered result.

- [ ] **Step 1: Add the rule directly after the existing `strong` rule**

The rule mirrors the selector shape that already paints the tinted fill at `messages.css:321-323`, so it applies exactly where that fill exists.

```css
.message-markdown strong {
  font-weight: var(--openbot-weight-semibold);
}

:root:not([data-openbot-window-glass])
  :is(
    .message-entry-agent .ui-bubble-variant-muted.message-bubble-colored,
    .agent-dock-bubble.ui-bubble-variant-muted.message-bubble-colored
  )
  .message-markdown
  strong:not(del *) {
  color: color-mix(in oklch, var(--message-bubble-tint) 45%, var(--openbot-text-primary));
}
```

Do not add `currentColor` as a fallback: the selector requires `.message-bubble-colored`, which always sets the tint.

`:root:not([data-openbot-window-glass])` is Task 1b, added after the measurement in Task 2. `strong:not(del *)` is Task 1c: without it, bold inside `~~struck~~` text would take the tint and stop being muted.

- [ ] **Step 2: Check the cascade position by reading the file**

Run: `grep -n "message-bubble-colored" packages/ui/src/features/conversation/styles/message-content.css`

Expected: no earlier match that sets a `strong` colour. `message-content.css` loads after `messages.css` (`conversation.css:26` and `:32`), and no other conversation stylesheet sets a `strong` colour.

- [ ] **Step 3: Read the computed contrast for the preset colours**

Run this one-off calculation in `/tmp/opencode/` (do not commit it). It mixes the presets from `packages/brand/src/chat-colors.ts` at the ratios the app uses and prints the contrast ratio of bold against the bubble.

```js
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, p) => a.map((v, i) => v * p + b[i] * (1 - p));
const lin = (v) => ((v /= 255), v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const L = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => {
  const x = L(a);
  const y = L(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const presets = ["#f75d59","#eb7007","#e5a50a","#07b655","#0eafa2","#06a8d3","#4699fe","#8688ff","#b474f4","#dc63c6","#f05b93"];
for (const value of presets) {
  const tint = hex(value);
  const dark = mix(tint, hex("#212121"), 0.3);
  const light = mix(tint, hex("#ffffff"), 0.22);
  const boldDark = mix(tint, hex("#ffffff"), 0.45);
  const boldLight = mix(tint, hex("#141414"), 0.45);
  console.log(value, ratio(dark, boldDark).toFixed(2), ratio(light, boldLight).toFixed(2));
}
```

Expected: every printed dark ratio between 5.9 and 6.1, every light ratio between 5.7 and 6.8. A value below 4.5 means the tint share of 45% is wrong; stop and report it.

This is an sRGB approximation. `oklch` mixing keeps more chroma, so the real numbers can differ; Task 2 measures the real ones.

- [ ] **Step 4: Format the file**

Run: `bunx biome check --write --max-diagnostics=none packages/ui/src/features/conversation/styles/message-content.css`

Expected: no error. `:is()` with a nested multi-line selector is already used elsewhere in this file, so no reformat.

- [ ] **Step 5: Commit**

```bash
git add packages/ui/src/features/conversation/styles/message-content.css
git commit -m "Fork: tint bold text in agent bubbles (contrast with the chat colour)"
```

The pre-commit hook runs `check:ui`; the new rule uses tokens only, so the colour-literal budget stays at zero.

---

### Task 2: Measured contrast in the running app

**Files:**
- Modify: `docs/plans/2026-12-01-agent-bold-text-colour-plan.md` (record the measured ratios)

**Interfaces:**
- Consumes: the rule from Task 1, installed by `openbot-fork-update --rebuild`.
- Produces: measured ratios written into this plan, and a screenshot for the owner.

- [ ] **Step 1: Install the committed branch into the real app**

Run: `/home/admin/.local/bin/openbot-fork-update --rebuild`

Expected: the build finishes and `/home/admin/Applications/OpenBot.AppImage` is replaced. Uncommitted changes are not included.

- [ ] **Step 2: Restart the app and open a chat with bold text**

Run: `/home/admin/.local/bin/openbot-restart`, then open the app window from the Hyprland scratchpad and select a conversation whose reply contains `**bold**`.

Use `tools["hypruse"]` for the screenshot. Do not move the owner's windows.

- [ ] **Step 3: Sample the bubble and the bold pixels in dark theme**

Take a screenshot of the app window, then read two pixels with `magick`:

```bash
magick <shot>.png -format "%[pixel:p{X,Y}]" info:
```

Sample a pixel on a bold glyph stroke and a pixel on the bubble background near it, avoiding the glyph. Compute the ratio with the `L` and `ratio` functions from Task 1, step 3.

Expected: at least 4.5:1, and visibly different from the body text colour on the same screenshot.

- [ ] **Step 4: Repeat for an agent with no chat colour**

Find an agent with no chat colour set (its bubble has no tint). Its bold text must be the same colour as its body text.

Expected: identical pixels. No transparent or fallback colour.

- [ ] **Step 5: Repeat for a ghost bubble**

Open a reply that is only an image or a video. Its bubble has no tinted fill.

Expected: bold text in that reply, if any, keeps the normal text colour.

- [ ] **Step 6: Repeat in light theme, and in glass mode if it is on**

Switch the theme in Settings, take the screenshot, and sample again. Then switch on window glass, set a light wallpaper and a dark wallpaper, and repeat.

Expected: at least 4.5:1 in light theme. In glass mode, report the measured value even if it is below 4.5, and state the wallpaper used.

- [ ] **Step 7: Check the children of bold**

Open a reply that contains a bold link, bold `` `code` `` and bold `~~struck~~` text. Sample each.

Expected: inline code keeps its own colour, struck text stays muted, and a bold link takes the tint, because `.message-link` inherits its colour.

- [ ] **Step 8: Record the result and commit**

Add the measured ratios to a `## Measured` section at the end of this plan, then:

```bash
git add docs/plans/2026-12-01-agent-bold-text-colour-plan.md
git commit -m "Fork: record measured bold contrast (verify the chat bubble rule)"
```

---

## Measured

Measured in the installed app (`/home/admin/Applications/OpenBot.AppImage`, v0.81.3) over the DevTools
protocol: `getComputedStyle` on the `strong` and on `.ui-bubble-content` behind it, then the WCAG
ratio.

| Case | Bold | Bubble | Ratio |
| --- | --- | --- | --- |
| Dark theme, agent tint `#07b655` (green) | `#a9e0b3` | `#194e31` | 6.44:1 |
| Dark theme, agent tint `#7335b2` (violet) | `#bda6e0` | `#3a274d` | 6.15:1 |
| Light theme, agent tint `#07b655` (green) | `#245731` | `#c8efda` | 6.77:1 |
| Light theme, agent tint `#7335b2` (violet) | `#3b2656` | `#e0d3ee` | 9.22:1 |

Body text is `#ffffff` in dark and `#141414` in light, so the bold differs from it in every case and
keeps the agent's hue.

Selector probes: real elements with the real classes, attached to the page body so
`getComputedStyle` resolves, then removed:

| Case | Bold colour | Result |
| --- | --- | --- |
| `ghost` agent bubble with a tint | `rgb(255, 255, 255)` | unchanged |
| `muted` agent bubble with no chat colour | `rgb(255, 255, 255)` | unchanged |
| Own solid bubble | `rgb(255, 255, 255)` | unchanged |
| Member bubble with a tint | `rgb(255, 255, 255)` | unchanged |
| Agent dock bubble (`muted`, tinted) | `oklch(0.8561 0.0764 255.05)` | takes the colour |
| `strong` inside `del` in an agent bubble | `rgb(255, 255, 255)` | unchanged, stays muted |

Bold text inside a link takes the tint, because `.message-link` sets `color: inherit`
(`message-content.css:1051`). Bold inside inline code keeps the code colour
(`message-content.css:130`). Bold inside a quote or a table header takes the tint, like the rest of the
bubble.

A chat colour near neutral is the one weak case. A `#808080` tint keeps the contrast but loses the
distinction: the mix of a grey tint into `--openbot-text-primary` is a grey close to the body text.
Computed, not measured in the app: about 5.3:1 against the bubble for the worst case, a black tint.
Those tints come from the backdrop scene (`chat-colors.ts:52` caps a dark-scheme colour at chroma 0.05),
not from the 11 presets.

Glass mode, with `data-openbot-window-glass` forced on and the bubble composited over the wallpaper:

| Bold before the gate | Bubble | On black | On mid grey | On white |
| --- | --- | --- | --- | --- |
| `oklch(0.7648 0.0848 302.43)` (tint-derived) | 35% opacity | 8.75:1 | 2.75:1 | 1.07:1 |

The plain body text scores about 5.8:1 on mid grey there, so the tint-derived bold was less legible
than the text around it. The gate turns bold back into `rgb(255, 255, 255)` in glass mode.

Reset: the theme attribute was set to `light` only inside one synchronous evaluate and restored
before it returned; the restart at the end drops `--remote-debugging-port`.
