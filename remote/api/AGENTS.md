# Signal (`remote/api`) guidance

- Never send grants in URLs, send Team data on control sockets, or log/persist relay grants, keys, or frames.
- Keep Slack, Telegram, and GitHub signature/secret checks; read only routing metadata (never message text) and queue only host-sealed bodies in memory (<= 10 min, never disk).
- Never expose Telegram bot tokens in frames, logs, or errors; allow `telegram-call` only for chats/callbacks routed to that socket.
- Cloud MCP relay (`/v1/mcp/<route ID>`) is transit-only (never log, queue, or store path, key, body, or reply) and must refuse any request with an `Origin` header.
- Scope Discord API calls to guilds/channels routed to the host socket; never log bot/session/interaction tokens, message content, or Discord error text.
- Restrict Google OAuth proxy (`/v1/google/oauth/token`) to code exchange/refresh for host loopback `/mcp-auth`; never log or store codes, tokens, secrets, or responses.
- Use constant-time comparison (`sameSecret`/`timingSafeEqual`) for all token, secret, and signature checks. Never run `remote/scripts/update.ts` as a check (recreates live `coturn`).
