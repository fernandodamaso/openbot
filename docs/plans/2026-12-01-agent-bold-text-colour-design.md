# Bold Text Colour in Agent Bubbles — Design

Date: 2026-12-01

## Intent

Bold text in an agent's reply is emphasis. Today it differs from the body text only by weight. The owner wants it to carry a colour, so that emphasis is visible at a glance, and that colour must stay legible on the bubble behind it. The bubble colour is not fixed: each agent has its own chat colour, and the backdrop can supply its own.

## Goals

- Bold inside an agent bubble uses a colour derived from that bubble's own tint.
- The contrast against the bubble is at least 4.5:1 (WCAG AA) in both themes, with no reading of the DOM.
- No new setting, no new token and no JavaScript.

## Non-goals

- Bold in the owner's own bubbles, in a member's bubbles, and in solid bubbles (a 100% tint, where the text colour is already chosen by luminance at `own-bubble.ts:43`).
- Italics and headings keep their current colour.
- No change to the font weight.
- Glass mode keeps the plain bold colour.

## Constraints

- `check:ui` allows zero colour literals in stylesheets, so the rule uses tokens only.
- The fork keeps the difference from upstream small: one rule, one commit.
- Component rules live in `packages/ui/src/features/conversation/styles/`, imported by `conversation.css`.
- No code comments.

## Approaches

| # | Approach | Trade-off |
| --- | --- | --- |
| A | Mix a share of `--message-bubble-tint` into `--openbot-text-primary` | Pure CSS, keeps the agent's hue, measured 6.15-9.22:1. A near-neutral tint gives weak distinction, not weak contrast. **Chosen.** |
| B | Use `--openbot-accent-text` for every agent | Highest contrast, but every agent looks the same and bold resembles a link. |
| C | Measure each bubble with `getComputedStyle` and pick a passing colour | Exact, but adds a style read per bubble in a virtualised list and listeners for theme and backdrop changes. |

## The decision

One rule in `message-content.css`, beside the existing `strong` rule:

```css
:is(
    .message-entry-agent .ui-bubble-variant-muted.message-bubble-colored,
    .agent-dock-bubble.ui-bubble-variant-muted.message-bubble-colored
  )
  .message-markdown strong {
  color: color-mix(in oklch, var(--message-bubble-tint) 45%, var(--openbot-text-primary));
}
```

The selector follows the fill: `.message-entry-agent .ui-bubble-variant-muted.message-bubble-colored > .ui-bubble-content` (`messages.css:322`) is the only agent rule that paints the tint. A `ghost` bubble carries `--message-bubble-tint` too, but has no fill, so it is excluded.

`:root:not([data-openbot-window-glass])` gates the rule out of glass mode. There the bubble is the tint at 35% opacity over the wallpaper (`window-glass.css:264-278`), so its effective background is not a token. Measured with the wallpaper forced: 8.75:1 on black, 2.75:1 on mid grey, 1.07:1 on white, against 5.8:1 for the body text on mid grey. A tint-derived accent can be less legible than the plain text there, so bold keeps the normal colour in glass mode.

`oklch` mixing beats `srgb` here because it keeps more chroma, so the pastel still reads as the agent's colour.

## What is left to the builder

- The exact tint share (45%) may move if the measured contrast is below 4.5. Do not go below 40%.
- The measurement method in the real app.
