# Repository structure

## Workspace map

| Path | Ownership |
| --- | --- |
| `src/main` | Electron main process, trust boundary, IPC handlers, Team API host routes |
| `src/backend` | SQLite database, migrations, providers, agents, workflows, attachments, isolated `agent-database-host` |
| `src/preload` | Sandboxed preload bridge (`window.openbot`), `FromMain` decoders, browser page preloads |
| `src/renderer` | SolidJS desktop & web-client application, stores, feature views, Storybook preview mocks |
| `packages/contracts` | Platform-neutral IPC endpoints, frozen Team API v1–v10 codecs, Signal & watch protocols, shared schemas |
| `packages/ui` | Shared SolidJS controls and feature components (props/slots only, no desktop preload) |
| `packages/brand` | Brand design tokens (`tokens.css`, `tokens-light.css`, `tokens-native.css`) and icons |
| `packages/i18n` | English source catalogs, locale translations, `useText()` / `sourceText()` |
| `packages/team-client` | Platform-neutral WebRTC/HTTP team client and framing |
| `packages/logging`, `packages/telemetry`, `packages/user-errors`, `packages/charts`, `packages/whatsapp` | Shared logging/redaction, telemetry, typed user errors, charts, WhatsApp clean-room protocol |
| `apps/auth-api` | Cloudflare Worker account control plane, D1 databases, Durable Objects (`objects-entry.ts`), and shared route sources |
| `apps/landing` | Public marketing and documentation site Worker |
| `apps/web` | Hosted browser client Worker at `/app` |
| `apps/mobile` | Native Expo iOS/Android app, widgets, Apple Watch, Wear OS |
| `apps/site-router`, `apps/mobile-updates`, `apps/browser-extension`, `apps/obsidian-plugin`, `apps/status` | Hosted sites/App Studio live DOs, signed mobile OTA bundles, Chrome extension, Obsidian plugin, status page |
| `remote/api` | Signal relay and TURN credential service |
| `scripts`, `tools` | E2E/smoke test scripts, CI checks, Biome anti-slop GritQL rules, UI foundation checks |

## State ownership

- **Host SQLite (`openbot.db`)**: source of truth for agents, threads, messages, channels, routines, workflows, permissions, and server settings.
- **Host filesystem (`userData` & workspaces)**: attachments, provider transcripts, versioned JSON stores, custom widget assets, and isolated `agent-data.db`.
- **Cloudflare D1 & Durable Objects (`apps/auth-api`)**: accounts, memberships, invitations, host metadata, billing/credits, logical sessions — never chats, files, or commands.
- **Client caches (desktop/web/mobile/watch/widgets)**: read-only or pending-outbox mirrors cleared on sign-out, session expiry, or server removal (desktop pending sends survive session expiry until the same account signs in again and stay for each saved account).

Import dependency direction (`renderer -> contracts`, `main -> backend -> contracts`, `preload -> contracts`, `auth-api -> contracts`, `team-client -> contracts`, `ui -> brand/i18n/contracts`) is enforced mechanically in `biome.json`.
