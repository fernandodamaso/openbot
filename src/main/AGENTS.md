# Main process, IPC, and preload guidance

- Main owns the trust boundary; evaluate compromised-renderer impact and read [main process design notes](../../docs/main-process-design-notes.md) before moving module ownership.
- Treat changes to `trusted-renderer.ts`, `renderer-permissions.ts`, and `content-security-policy.ts` as security-boundary changes requiring tests.
- IPC (`src/main/ipc/`): use `authorizedHandler` when only specific windows may call an endpoint (all app windows share one origin); use `eventPayloadHandler` only when any app window may call it.
- Preload (`src/preload/`): keep `index.ts` thin (channel mapping only, no business logic) and place `FromMain` decoders in `*-decoding.ts`. Do not pass bridged zero-arg methods directly as DOM event handlers.
- macOS Unix socket paths cannot exceed 103 characters; check length or place sockets under a short `tmpdir()` folder.
- Use `sourceText(key, params)` for user-facing main errors/status (never edit released English text); use `language.translate` for native dialogs and menus.
- Register `SERVICE_PROTOCOLS` before the early page load commits. Keep `createApplicationServices` construction-only and register each teardown beside construction with an explicit ordinal.
- Pre-`app.whenReady()` module-scope dependencies must be getters; late callbacks must re-read `getMainWindow()`.
- Team API (`src/main/team-api/`): preserve gate order (`compatibility` -> remote-screen -> protocol -> path-independent 401); return `"unmatched"` (404, never 405) for unsupported paths/methods, and let only the dispatcher catch errors.
