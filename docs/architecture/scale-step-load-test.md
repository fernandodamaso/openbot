# Scale step load test

The 10x step test of the account Worker (`apps/auth-api/scripts/scale-step-load-e2e.ts`). Run it
after each production switch of a mode var. It runs on this computer only (local workerd, local D1,
and local Durable Objects) and does not call or change a Cloudflare Worker or remote D1.

## Commands

```sh
node_modules/.bin/tsx apps/auth-api/scripts/scale-step-load-e2e.ts run
node_modules/.bin/tsx apps/auth-api/scripts/scale-step-load-e2e.ts run --set SESSION_TRUTH_SOURCE=object --set HOST_TRUTH_SOURCE=object
node_modules/.bin/tsx apps/auth-api/scripts/scale-step-load-e2e.ts run --steps=10,20,40 --step-seconds=15 --users=200
node_modules/.bin/tsx apps/auth-api/scripts/scale-step-load-e2e.ts run --replica-primary-share=0.13
node_modules/.bin/tsx apps/auth-api/scripts/scale-step-load-e2e.ts cleanup
```

Use Node through `tsx`, not Bun. Under Bun, Wrangler cannot send requests to the local Worker and
every request gets 503. Plain `node` cannot load `scale-step-stack.ts`.

| Option | Default | Meaning |
| --- | --- | --- |
| `--set KEY=VALUE` | none | Changes one var of the `candidate` profile. Repeat for more vars. |
| `--steps=<rps,...>` | `10,20,40` | Request rate of each step. |
| `--step-seconds=<n>` | `15` | Length of each step. |
| `--users=<n>` | `200` | Synthetic users. Hosts are users / 5; each user has up to 3 memberships. |
| `--replica-primary-share=<0..1>` | `0.13` | Part of `replica` reads served by the primary in production. |

The report writes to `.openbot-build/scale-step-load/report.json`. Exit code is 1 when a projection
criterion fails, or when the `peak` or `candidate` run gets an error response or Worker error log.

## Baseline updates

The `peak` profile replaces mode vars with `PEAK_VARS` in `scale-step-load-e2e.ts`, while
`candidate` starts from `apps/auth-api/wrangler.jsonc` plus `--set` overrides. When measuring a new
production peak, update `WEIGHTS`, `TAIL_EVENTS`, `PRODUCTION_PEAK`, and `PEAK_VARS` in the script
together so the covered routes and remainder stay aligned.
