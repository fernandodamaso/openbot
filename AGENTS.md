# Repository guidance

## Personal fork: read this first

This checkout is a personal fork of `nightly-labs/openbot`, not the upstream repository. The owner
uses it for their own UI/UX changes. Where these fork rules conflict with the upstream rules below,
the fork rules win. The full guide for people is `FORK.md`.

- Work on the `custom` branch only. `main` is an exact copy of upstream: never commit to it. Push
  only to `origin` (`fernandodamaso/openbot`). Pushes to `upstream` are disabled.
- Make each change one small commit with a message in the form `Fork: <what> (<why>)`. The
  unattended update agent reads these messages to keep each change working when it merges a new
  upstream release.
- Keep the difference from upstream small. Change as few upstream lines as you can. Do not reformat,
  rename or move upstream files. Prefer new files over large edits to upstream files.
- A new file under `packages/ui` that other code imports also needs an entry in the `exports` map of
  `packages/ui/package.json`. Typechecks don't catch a missing entry; `bun run build` does, so run it
  before committing.
- **Non-negotiable:** keep the line with `OPENBOT_FORK_SELF_UPDATE` in `src/main/update-service.ts`.
  Without it, the installed app replaces itself with the upstream build and loses the fork's
  changes. The update script refuses to install a build without it.
- This checkout has no team secrets (`.env.keys`). Do not run release, deploy, publish or
  `remote:*` scripts. Do not open pull requests to upstream unless the owner asks.
- Try a change with `bun run dev`. It uses a separate dev profile, so the owner's real OpenBot data
  is safe. Stop it with `bun run dev:stop`. The dev profile has none of the owner's agents or
  chats, so it cannot show most UI changes; the real check is the installed app (below).
- To put committed work into the owner's real app, run
  `/home/admin/.local/bin/openbot-fork-update --rebuild`. It builds `custom` as committed, so
  uncommitted changes are not included. It then installs `/home/admin/Applications/OpenBot.AppImage`.
- **Always finish by showing the change working in the owner's real OpenBot.** The owner asked for
  it, so they want to see it. Never stop at "installed, restart to see it" and never ask whether to
  restart. After installing:
  1. Restart it with `/home/admin/.local/bin/openbot-restart`. Never kill `openbot` or the AppImage by
     a pattern (`pkill -f`); that crashes the app or kills your own shell.
  2. Check the change in the running app: screenshot its window (it lives in the Hyprland
     scratchpad), and for state or animation, restart with
     `openbot-restart --remote-debugging-port=9333` and inspect the DOM over CDP. Restart once more
     without the port when done.
  3. Report what you saw, with the screenshot, not what you expect.
- Do not edit `/home/admin/SSD/build/openbot-update`. The update script owns that worktree. The only
  exception: when the script starts you as its unattended agent, it tells you to work there.
- Keep bun at exactly the `packageManager` version in `package.json`. Dev mode refuses any other
  version.

## Talking to OpenBot agents (openbot-cli)

To send a task to an OpenBot agent (Chief, Nyx, Omarchy, ...) and wait for the reply, use
`openbot-cli`. It is on PATH on this machine (wrapper in `~/.local/bin/openbot-cli`, added
2026-12-11), so the short name works from any folder:

    openbot-cli list
    openbot-cli run "Chief" "<task>" --wait
    openbot-cli run "Nyx" - --wait < task.md

Only agents with Local scripts on are found. If the short name ever fails, call the file
directly: `node /home/admin/Projects/openbot/resources/cli/openbot-cli.mjs run "Chief" "<task>" --wait`.
Full reference: `docs/automation.md`.

## Communication

Use ASD-STE100 Simplified Technical English for all text you write. Be concise. Keep quotations, code, commands, paths, identifiers, and technical terms unchanged.

Continue without asking when a step needs no developer input. Put status notes in the same message as the next action. Stop and ask before destructive actions: deleting user data, force-pushing, or changing anything outside this repository.

For multi-step work, keep a checklist in `TASKS.md` at the worktree root (git-ignored). For an audit or migration with independent areas, delegate each area to a subagent, verify its evidence, and finish with one table. Mark unconfirmed claims and state where you looked.

**Non-negotiable** rules protect user data, released contracts, and security. Change them only on an explicit developer decision.

## Non-negotiable

- **Irreversible migrations:** No backup of `openbot.db` is made before an upgrade. Preserve all user data and support every shipped source schema.
- **60-day Team API support window:** Hosts and clients support releases from the last 60 days (mobile >= 60 days). Never change the meaning of a wire protocol inside that window. Peers outside the window get "update required", and their adapters/fixtures can be deleted when a PR raises the minimum version (`bun run check:app-minimum-version`).
- **Renderer-to-main trust boundary:** Preserve Electron sandboxing, context isolation, navigation policy, IPC sender validation, and their tests. Coding agents have full access by default.
- **Secret redaction:** Redact secrets on every log, export, diagnostic, analytics, and send path. Approved exceptions live in code and tests (`redactPostText`, `mcpShownServerOrigins`, `wholeTokenMask`, `MIN_SHORT_SECRET_LENGTH`, `NUMBER_LABEL`, `VaultService` fill-triggered login passwords, `MemoryToolReferences`, `readAgentText`); keep them aligned with their tests. A workflow email with a saved secret is not sent: OpenBot saves a masked draft (`redactBeforeSend`, #45174). Codex starts local MCP servers itself, so their replies reach the Codex model unmasked; logs, exports, diagnostics, analytics and saved tool output still mask them (checked in `scripts/mcp-pagination-transports-e2e.ts`). Decided by the automation under the maintainer's delegation of 2026-12-21 (#46274).
- **License:** Keep PolyForm Noncommercial 1.0.0. Do not add incompatible dependencies or relicense files.

Read [CONTRIBUTING.md](CONTRIBUTING.md#security-sensitive-changes) for security boundary changes and [change rules](docs/architecture/change-rules.md#change-rules) when moving module ownership.

## Product constraints

- **Local-first storage:** Workspaces, conversations, attachments, browser data, and team data stay on the host computer. Approved encrypted/scoped device caches (mobile workspace/backdrop/media/notification-inbox/share-extension/watch/widget caches and desktop/web remote pictures, pending outbox, last-online, first-morning, startup window) must keep the host as source of truth and clear on sign-out, session expiry, and server removal — except desktop pending sends (`pending-send-storage.ts`), which survive session expiry until the same account signs in again and stay for each saved account (`keepSavedSendsOf`, developer decision 2026-12-24).
- **Runner copies:** A runner (`src/backend/runners/`), another computer of the same owner, keeps a copy of the workspace of each agent that runs on it and of the `Shared` folder, without `Shared/Data` and `Shared/Transfers`, in `~/OpenBot/Runner/<home ID>`. The files go over the encrypted host connection and the home computer stays the source of truth. The messages and output of a running provider process stay in `.launch/` there until a few minutes after the process ends, or 24 hours when the home did not read them (developer decision 2026-12-28).
- **Cloudflare control plane only:** Cloudflare stores accounts, avatars, host config, memberships, invitations, logical sessions, and signed mobile OTA JS bundles — never chats, files, or commands. Approved transit-only paths (`/v1/media/*` via private `openbot-media-gateway`, `/mcp-sign-in/*`, `/v1/near/*`) and share-link App Studio Durable Objects must not persist or log private payloads beyond their documented hold/link lifetimes.
- **Agent continuity:** SQLite is the source of truth. Preserve an agent's workspace, thread, and identity across provider switches and restarts.

## Joined servers

Features for agents, chats, channels, routines, or server settings must work on joined servers (VPS, hosted, or team host) as well as locally. Make a part local-only solely when it requires this computer itself (local files/folders, windows, OS dialogs, native notifications), and explain why in the PR.

- Ship the remote path in the same change: host route in `src/main/team-api/`, optional capability in `packages/contracts/src/team-protocol/`, `remote` IPC branch, desktop joined-server client, web client, and mobile when it fits a phone.
- Gate client actions on the host capability so hosts in the 60-day window keep working without failing actions.
- Test the host route through the Team API (as `scripts/team-api-routes-e2e.ts` does), not only local IPC.

## Effect

- Use catalog-pinned Effect 4.x for migrated server and desktop domain services, schemas, typed errors, and external I/O. Do not use v3 compatibility aliases.
- Expose one Effect-returning operation per async service method (no paired Promise methods or Promise-in-Effect wrappers). Run Effects at framework boundaries; keep routing, rendering, and callbacks native.
- Reuse process-owned managed runtimes and await disposal in existing shutdown paths with preserved teardown ordinals. Keep Worker bindings request-scoped with `waitUntil`. Tie owned resources to finalizers; do not add generic retry/fallback policies.

## Shared UI and phone screens

- Reuse `@openbot/ui` primitives and explicit feature subpaths; never copy them into an app. Keep shared UI free of desktop storage, host connections, and `window.openbot`.
- Desktop renderer, web client, and `packages/ui` target computer screens only (minimum narrow width 380 px; single-pane switch below 721 px). Put phone features in `apps/mobile`; do not report phone gaps for desktop/web. Keep the public site (`apps/auth-api` outside `/app`) responsive.

## Comments and interface text

- Never add comments to code or configuration files (line, block, JSDoc/TSDoc, JSX, HTML, CSS, SQL, YAML, shell). Delete comments on lines you change. Only tool-read directives (`/// <reference>`, `@vitest-environment`, `@ts-expect-error`, `biome-ignore`, `#__PURE__`, `# shellcheck`, `# syntax=`, shebangs, license headers, `// scope:`, `// flag`, `# openbot-boat-pre-stop:`) and frozen/vendored/mobile-native files keep comments.
- User-facing text uses `@openbot/i18n` keys (`useText()` / `sourceText(key)`). Read [docs/i18n.md](docs/i18n.md) before adding keys or locales.

## Checks

Do not run broad checks locally (`bun run lint`, `bun run typecheck`, `bun run format`, `bun run typecheck:mobile`, or parallel checks). Leave broad validation to CI.

1. In a fresh worktree, run `bun install --frozen-lockfile` first.
2. Run focused tests one at a time on one worker: `bun run test:changed`, `bun run test:related -- <source>`, or `bun run test:desktop -- <path>`. Waiting for a [work slot](docs/development-checks.md#work-slots) is normal.
3. Run one matching typecheck project (`bun run typecheck:node`, `bun run typecheck:renderer`, or the changed workspace's `typecheck`).
4. Lint changed files only with `biome check --write --max-diagnostics=none <paths>`.
5. Never bypass `.githooks/pre-commit` with `--no-verify`.

## Surfaces, secrets, and local processes

- Check all touched surfaces (desktop, web client, mobile, `apps/auth-api`, `apps/site-router`, `apps/mobile-updates`, `remote/api`), `src/renderer/src/preview/mock-openbot.ts`, reverse actions (snooze/unsnooze, pause/resume, revoke/reconnect, mute/unmute), migrations, and `PRIVACY.md` when outbound data changes.
- Shared env files are encrypted `apps/auth-api/.env.dev` and `.env.production` decrypted only with root `.env.keys` (`bunx dotenvx run -f apps/auth-api/.env.production -fk <root>/.env.keys -- <command>`). A worktree has no `.env.keys`; use the one in the main checkout. Never create new key pairs, `.env.local`, or `.env.generated`, and never print secrets. Ask before any live funds move or production data change.
- Take only Leaseweb VPSs with an empty reference; never touch `internal-store-review` or remove the Zstandard pool archive restore path (`restoreZstd`) while `.tar.zst.age` archives exist.
- Search with `rg -n -j1` (or `git grep -n`), quote globs, avoid `sleep` poll loops (use `bun run dev:wait`), never kill by process pattern (use `bun run dev:stop`), never drive another worktree's app (use `bun run dev:automation`), and reuse running worktree dev instances. Read [docs/development-environment.md](docs/development-environment.md) when dev commands misbehave.

## Terms and task instructions

- Do not use **bot** in new product code (keep released compatibility names). Never use **teammate** or **group** as types. See [docs/glossary.md](docs/glossary.md).
- Read the directory `AGENTS.md` for each area you change (see [workspace map](docs/architecture/structure.md#workspace-map)):
  `src/renderer/AGENTS.md`, `src/main/AGENTS.md`, `src/backend/AGENTS.md`, `packages/contracts/AGENTS.md`, `packages/ui/AGENTS.md`, `apps/auth-api/AGENTS.md`, `apps/mobile/AGENTS.md`, `remote/api/AGENTS.md`.
- Write release notes in `changelog.d/<branch>.md` (or `apps/mobile/changelog.d/<branch>.md` for iPhone). See [docs/RELEASING.md](docs/RELEASING.md#release-notes). Before a version bump or tag, run [release-upgrade-safety](.agents/skills/release-upgrade-safety/SKILL.md).

## Tests

- Prefer E2E scripts (`scripts/*-e2e.ts`) over unit tests. Commit a new E2E script only for a protected area (user data, money, access, secret redaction, released wire contracts) or an uncovered core flow; otherwise extend an existing script. Do not add E2E scripts to `.github/workflows/ci.yml` unless asked.
- Vitest files are allowed only for database migrations, the renderer-to-main trust boundary, secret redaction, and lint/check rule fixtures.
- Do not assert what TypeScript, Biome, or `check:ui` enforce. Wait for observable state, assert behavior/data, and use Storybook for visuals only (no `play` functions, no `data-testid`).
- Fix lint errors; never add `biome-ignore` without a named reason. GritQL rules in `tools/biome/anti-slop/rules` need positive/negative fixtures verified by `scripts/anti-slop-rules.test.ts`. UI checks need `renderer`/`renderer-clean` fixtures verified by `scripts/ui-foundation-check.test.ts`.

## Pull requests

- Open a PR only when asked. Write `gh` comments as the developer (never mention AI/agents/skills or unmade decisions). Use `.github/PULL_REQUEST_TEMPLATE.md`. Never sign or send the CLA for an author.
- A PR that fixes a reported bug closes its issue: write `Closes #<number>`, not `Refs`, also when it fixes only the part that was reproduced or the reporter's cause is not confirmed. Say in the PR what it does not fix. If the rest still occurs, someone opens a new issue. A planned stage of a larger feature can keep its issue open.
- For UI changes, include before/after and state model and harness; never commit review screenshots. Report focused checks only.
- Any PR adding `biome-ignore`, `@ts-expect-error`, `@ts-ignore`, rule overrides, boundary widening to `any`/`unknown`, or type assertions requires a named reason and is not auto-approvable.
