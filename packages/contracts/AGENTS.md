# Contracts guidance

- Never use app SemVer as a wire protocol version (diagnostic metadata only).
- Keep frozen codecs, adapters, and fixtures for every protocol inside the 60-day support window, and never serialize live IPC types across the wire.
- Never change `TEAM_CAPABILITY_REGISTRY` placement for any released capability, never remove a capability with `since <= 9`, and append new capabilities at the end with `V10`. Put single-side capabilities in `TEAM_CLIENT_ONLY_CAPABILITIES` or `TEAM_HOST_ONLY_CAPABILITIES` only after confirming no release in the window reads them on the other side.
- When retiring a protocol outside the 60-day window, remove its codec, adapter, fixtures, and implied capabilities together, keep update-required errors, and add changelog + bidirectional E2E coverage.
- Fail closed with `protocol_error` on malformed known payloads; ignore unknown optional events.
- Bump `WORKFLOW_FORMAT` + `WORKFLOW_FORMAT_RULES` and add a `workflow-format-e2e.ts` fixture for new workflow capabilities; put new step data in `fields`.
- Keep `src/renderer/src/preview/mock-openbot.ts` realistic (never empty stubs), because preview and Storybook run against it.
