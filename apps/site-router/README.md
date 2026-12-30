# OpenBot site hosting deployment

This Worker is the public application path for `*.openbot.site`. The Auth API is the only application component that writes or deletes site objects. The router reads the site bucket, and keeps the live data of shared App Studio apps in its own Durable Objects. Do not enable an R2 public development URL or a custom R2 domain.

## One-time Cloudflare setup

1. Use the same Cloudflare account as `openbot.site`.
2. Create the private Standard bucket with `bun run sites:bucket:create`.
3. Create `openbot-sites-test` for preview and test deployments.
4. Add a proxied wildcard `AAAA` record. Use name `*` and placeholder value `100::`. Keep the record of the bare `openbot.site` proxied too: the router route `openbot.site/*` answers it with a `302` to `ACCOUNT_ORIGIN`, before the launch switches, so it does not wait for an origin.
5. Confirm that Universal SSL covers `*.openbot.site`.
6. Clear any bucket auto-delete rule with `bun run sites:lifecycle`. The Auth API cleanup cron deletes expired and removed site deployments; `r2-lifecycle.json` keeps `"rules": []` so active sites are never auto-deleted by R2 age.
7. Add `openbot.site` to the Public Suffix List and confirm the deployed list contains it. This is a launch requirement because tenant JavaScript can otherwise set cookies for sibling sites.

R2 bindings do not have a per-binding read-only mode. The router code only calls `get` on the bucket. Limit the deployment credentials for the router to the minimum Worker deployment permissions. Keep Auth API deployment credentials separate from public request handling.

## Release order

1. Keep `SITE_PUBLISH_ENABLED`, `SITE_COOKIE_ISOLATION_READY`, and `SITE_SERVE_ENABLED` absent or set to `false`.
2. Deploy the router with `bun run sites:deploy`.
3. Run `bun run sites:lifecycle` once on an existing bucket to remove the old `delete-orphaned-site-deployments` auto-delete rule. CI does not run this command.
4. Deploy the Auth API. Its deployment command applies D1 migration `0016_hosted_sites.sql` before the Worker update.
5. Confirm that `openbot.site` is present in the Public Suffix List.
6. Set all three launch flags to `true` and deploy the router and Auth API again.
7. Check three generated hostnames over HTTPS.
8. Publish one vanilla site and one Astro static site.
9. Replace one site and confirm that its hostname stays the same.
10. Delete one site and confirm `410 Gone` and `X-Robots-Tag: noindex, nofollow`.

`ACCOUNT_ORIGIN` in `wrangler.jsonc` is the account service origin. `/_openbot/report` redirects to `<ACCOUNT_ORIGIN>/report-site?hostname=<hostname>`, and error pages link to it. For local `wrangler dev`, set your own origin in `.dev.vars`. Without a valid value, the report route returns `503`. Error responses are plain text. A request whose `Accept` header lists `text/html` gets a small HTML page with the same status and cache headers and a strict `Content-Security-Policy`.

## Live data of shared apps

`/_openbot/live/v1/*` serves survey answers, shared values, leaderboards and game rooms. See [Live App Studio apps](../../docs/architecture/computer-use.md#live-app-studio-apps). `src/worker.ts` exports three Durable Object classes: `LiveSite` (one for each host name), `LiveRoom` (one for each room) and `LiveBudget` (one for the service, with the spending). The migration `live-v1` in `wrangler.jsonc` creates them at the first deployment. Do not remove or rename a class: that deletes its data.

Do not roll the router back to a version from before live credits (`live-budget.ts` with `paid_credits`). An earlier version reads `expiresAt: null` as an ended site, so sites with no end stop. Fix forward, or set `LIVE_ENABLED` to another value to stop only the live part.

`LIVE_ENABLED` is `true` in `wrangler.jsonc`. With another value, each live call gets `503`, and the pages still load. Deploy the router before a desktop version that has live apps.

The deployment token must have permission to deploy a Worker with Durable Objects. The token "OpenBot site router production deploy" has **Workers Scripts: Edit** (checked on 2026-12-28).

In development, the account service serves the shared apps on `*.openbot.localhost`. Its Vite configuration runs this router as an auxiliary Worker, so live data also works there. Run `bun run test:live-apps` to check the live calls.

### Cost limits

| Setting in `wrangler.jsonc` | Value | Meaning |
| --- | --- | --- |
| `LIVE_BUDGET_ACCOUNT` | `0.01/0.01` | Free US dollars each day and month for all apps of one account (`10,000 µ$`). Paid credits continue past this cap up to each app's `liveCreditCap` (`1 credit = $0.01`). |
| `LIVE_BUDGET_ALL` | `20/200` | US dollars each day and month across all apps of the service |
| `LIVE_CREDITS_SECRET` | secret | Shared bearer token used to charge `POST /v1/internal/live-credits` on Auth API when an app uses credits |
| `limits.cpu_ms` | `2000` | CPU time of one request |
| `SITE_VISITOR_RATE` | 3000 each 60 s | Page and file requests of one network |
| `LIVE_VISITOR_RATE` | 600 each 60 s | Live calls of one network to one app |
| `LIVE_APP_RATE` | 6000 each 60 s | Live calls to one app |

The dollars are the price of the Durable Objects, not of the customer. The router writes a `live_budget` event to the Worker log at 80% and at 100% of a limit. An account that is over its limit stops only its own apps.

The rate limits are approximate: Cloudflare counts them in each location, and some requests above the limit pass. The dollar limits are exact.

Known limits of this design:

- One visitor can use the free allowance of an account or the monthly credit limit of one site, or many places in an app. The room places are not limited for each network on purpose, because a class or a family shares one address. The app opens again the next month, or when the owner sets a higher limit. The apps of other accounts continue.
- The router keeps the state of a site for up to 20 seconds. An answer that a visitor sends in the 20 seconds after **Stop sharing** can be lost.
- About 2,000 accounts that use their full free allowance on one day, or $20 of paid credits, use the daily budget of the service. Then the live part of all apps stops until the next day. The pages still open. Watch the `live_budget` event at 80%, and block a site with the admin endpoint.

These limits do not cap the price of the Worker requests ($0.30 for each million): Cloudflare counts a request before the code can refuse it. Two settings in the Cloudflare account can do that:

- **WAF rate limiting rule (active since 2026-12-24).** The `openbot.site` zone blocks an address for 10 seconds when it sends more than 1000 requests in 10 seconds to one Cloudflare location. The visitor gets status 429 with `error code: 1015`. The Worker does not run, so the request has no Worker price. One address at the limit all day costs at most about $2.60 for each location. The rule does not stop an attack from many addresses. The zone is on the Free plan, which permits one rule, a period of 10 seconds and a block of 10 seconds. To change it, open **Security > Security rules** of the zone. It is not in `wrangler.jsonc`, and a deployment does not change it.
- **Spend limit (not set).** It stops all Workers of the account, the account service also, so it is not a good stop for this Worker while both use one Cloudflare account.

### Deployment and rollback

The first deployment with live apps makes the Durable Object classes (`migrations` tag `live-v1`). `CLOUDFLARE_SITE_ROUTER_DEPLOY_TOKEN` must have **Workers Scripts: Edit** for the account. Deploy the router before the Auth API, as the production workflow does. Both routers can read the old and the new route objects. A live app that is published before the new router is active opens, but its live calls do not work until then.

Cloudflare cannot roll a Worker back to a version from before its Durable Object migration. To stop only the live part, set `LIVE_ENABLED` to `false` in `wrangler.jsonc` and deploy. The pages still open, and the hosts keep their keys and try again later. Do not remove the classes or the tag: that deletes answers that hosts have not collected.

## Game engine files

Shared App Studio games made with Godot load the engine from `/_openbot/game-engine/<version>/` on each host name. The router reads the files from `engine/<version>/` in the site bucket, where each file is stored with Brotli (6.7 MB in total) and with gzip (9.6 MB, for a browser without Brotli). The edge cache keeps the engine and the files of each site, pages included, so a repeated view does not read the bucket. A file key contains the deployment, so a new version of a site never gets an old file. The route and block checks run before the cache.

Before you release a desktop version with **Share with friends**:

1. Deploy the router.
2. Upload the engine with `bun run sites:engine --bucket=openbot-sites --remote`. Do this again for each new engine version, before the app release that uses it. Keep the older versions: published games use them.
3. Open `https://play.openbot.site/_openbot/game-engine/4.8/boot.js` and confirm that it loads.
4. Deploy the Auth API, which accepts sites of up to 25 MB.

For a local account service, add `--bucket=openbot-sites-test --persist="$PWD/apps/auth-api/.wrangler/state"` in place of `--remote`.

Set the three launch switches as protected production Worker variables in Cloudflare. Production deploys use `--keep-vars`, so later releases do not overwrite these values with repository defaults. An absent value remains disabled. Set `SITE_PUBLISH_ENABLED` to `false` on the Auth API to stop new uploads and activations. Set `SITE_SERVE_ENABLED` to `false` on the router to stop public serving. The admin endpoint `POST /v1/sites/admin/:siteId/block` blocks one site. `DELETE` on the same endpoint removes the block when the deployment is still valid. A block writes the route object and the block marker at once. If that write fails, the Auth API cron repairs it, and that cron runs each 5 minutes.

Create a dedicated GitHub production-environment secret named `CLOUDFLARE_SITE_ROUTER_DEPLOY_TOKEN`. Restrict it to deployment of the public router Worker and its binding configuration. Do not reuse the Auth API token. Set the protected production-environment variable `SITE_HOSTING_EXPECTED_ENABLED` to `false` before launch and to `true` when public serving is enabled. Production verification fails when this variable is absent or when the router response does not match the expected state.

Set a dedicated `SITE_OPERATIONS_ADMIN_TOKEN` secret before using the block endpoint. If the secret is absent, the endpoint stays closed. Do not reuse `SKILLS_ADMIN_TOKEN`.
