# Change rules

Automated checks (`biome.json`, `biome.full.json`, `scripts/ui-foundation-check.ts`, `scripts/check-frozen-migrations.ts`, `scripts/check-app-minimum-version.ts`, `src/main/ipc-channel-coverage.test.ts`, and `scripts/architecture-guardrails.test.ts`) enforce module import boundaries, frozen migrations, Biome/Electron version pins, `noConsole`, `noImportCycles`, and UI foundation rules. The rules below cover remaining architectural judgment calls.

## Rules

1. **Contract boundary:** Put a type in `packages/contracts` only when it crosses a process or app boundary. Keep validation beside the contract when both sides share it.
2. **Provider isolation:** Keep provider-specific payloads and SDK quirks inside provider clients (`src/backend/*-client.ts`, `src/backend/provider-drivers.ts`, and `src/backend/agent/provider-*.ts`).
3. **Thin entry points:** Keep Electron entry points (`src/main/index.ts`) small; delegate business logic to services and IPC modules.
4. **Renderer state and ports:** Keep per-server state inside the keyed server scope in `src/renderer/src/app-providers.tsx`, and read contexts only downward in the provider tree. Prefer one `createStore` per concern and keep `window.openbot` reads in domain ports rather than views.
5. **Effect lifetimes:** Keep Worker service dependencies request-scoped (never retain invocation bindings in a global runtime). Expose one Effect operation per async service method without paired Promise facades; keep synchronous SQLite operations synchronous.
6. **Dev stack lock hygiene:** `devRuntimeDirectory` uses atomic exclusive-create generation locks. Never delete a stack record from a reader path; stop commands resolve process identity before removing records.
