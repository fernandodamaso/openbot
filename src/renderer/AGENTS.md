# Renderer guidance

- Solid 2.x: read `node_modules/solid-js/CHEATSHEET.md` for reactive APIs. Read props in `createEffect`'s compute function (first arg), never inside the callback, and always give the callback a block body (an expression return is treated as cleanup).
- Put an inline conditional component prop in a named function (`const mood = () => (busy() ? "working" : "idle")`, then `mood={mood()}`); reading an inline conditional prop in a tracked effect halts the UI. Native element attributes are safe.
- Keep `Select` option arrays as module constants and skip no-op store writes in `onChange`.
- Hold `<Show>`/`<Match>` narrowed values in `createMemo((prev) => source() ?? prev)` when the child outlives the condition.
- If the UI freezes, inspect the renderer console (CDP or `bun run dev:automation`) for `REACTIVITY_HALTED`.
- Verify UI only in `bun run dev` or Storybook — never in `dist/`, packaged `.app`, or ad-hoc previews.
- Keep multi-domain helpers flat; do not import sideways across features; add a folder only for a single-feature cluster.
- Prefer one `createStore` per concern over parallel signals; keep setters private on exported stores, write inline in components.
- Render stories inside real `App`, `PrototypeApp`, or real containers (never hand-built shells); delete prototype stories once decided.
- Add semantic tokens only in `packages/brand/src/tokens.css` (with `tokens-light.css` parity); use `paper-*` for always-light surfaces.
- Avoid drop shadows on dialogs, popovers, headers, and demos; use neutral focus tokens (`--openbot-border-focus`, `--openbot-focus-ring`), never accent halos; do not size OpenBot icons inside text `Button`s with feature CSS or `size`.
- Fix shared primitive styling in `packages/ui/src/styles/` rather than local overrides. Omit muted captions that repeat visible labels or disabled state.
- Scale agent lists to 100 agents via a summary row and searchable dialog (`MANY_AGENTS` in stories). Inspect computed `box-shadow`, `outline`, `border`, and button icon sizes before sharing screenshots.
