# Mobile guidance

- Never run native builds, EAS commands, simulators, or `mobile:ota:{publish,rollout,rollback}` without explicit user request.
- Follow [apps/mobile/DESIGN.md](DESIGN.md) for HeroUI Native content, native chrome, and `formSheet`/`SheetScrollView`/`SheetSaveAction` sheets. Report which real-device visual checks actually ran; typecheck does not prove sheet layout.
- Verify status badges, warnings, and connectivity copy against actual app state before rendering.
- Check `https://docs.expo.dev/versions/v<major>.0.0/` (from `apps/mobile/package.json`) instead of memory for Expo/RN/EAS APIs.
- Always install mobile packages with `bunx expo install <pkg>` (never `bun add` or `npm install`). Prefer built-in Expo SDK modules; stop and ask if a new native dev build is needed.
- Changes to native inputs (`app.json`, `eas.json`, `fingerprint.config.js`, `plugins/`, `modules/`, `certs/`) or `apps/mobile/package.json` `scripts` bump `runtimeVersion` and block OTA; put new scripts in root `package.json`.
- Never change `updates.{url,codeSigningCertificate,codeSigningMetadata}` without developer approval. Keep new persisted state backward-readable by the store binary for OTA rollback.
