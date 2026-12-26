# Plugin distribution and sharing

The Account Worker serves the catalog. See
[Plugin distribution](architecture/skills-and-plugins.md#plugin-distribution) for how the clients and
the host load it. This document records the decisions.

The catalog has no GitHub plugin. The built-in GitHub connector is the GitHub app, in
Marketplace › Apps. An MCP row that the retired plugin saved stays,
and the Marketplace shows it as a server that the user added. While that row is named `github`, it
hides the connector's MCP server from agents (`src/backend/agent/mcp-gateway.ts`), so the user must
remove it.

## Decisions already made

| Decision | Value |
| --- | --- |
| Catalog source | A static catalog on `openbot.run`. The app loads it and keeps its bundled list for offline use. |
| Not used | The Worker and D1 route that the skills and agents marketplaces use. |
| Submissions | Out of scope in this round. A plugin is added in the repository. |
| Install target | The app (the MCP server) is host-global. The skills go to the agent whose chat is open, else to the first agent. |
| Scope | Catalog delivery and the public share link. |

`projection_mcp_servers` does not change. No migration is necessary for this work.

## 1. What a plugin is

A plugin is one developer's bundle. It contains:

- one **app**: an MCP server;
- the **skills** that tell an agent how to use that app;
- the listing text: name, tagline, description, example prompts, icon, category, version, and the
  developer's website, privacy policy and terms links.

The types in `packages/ui/src/features/settings/marketplace-plugins.ts` are the start shape.
`@openbot/ui` owns them today, and the renderer imports them from there. They are not in
`packages/contracts`.

## 2. Catalog delivery

### 2.1 Source in the repository

The source mirrors `marketplace/production-catalog/`, which the skills catalog already uses:

```
marketplace/plugin-catalog/
  README.md
  catalog.json                      # the order of the slugs, and the featured flags
  plugins/<slug>/plugin.json        # listing text, links, prompts, the app, the skill pins
  plugins/<slug>/icon.svg
  plugins/<slug>/creator.png        # optional
```

### 2.2 The detail shape

The detail gives the shape of the MCP server. It never gives a secret value.

```jsonc
{
  "schemaVersion": 1,
  "slug": "linear",
  "version": "1.4.0",
  "prompts": [{ "id": "p1", "text": "What is assigned to me this week?" }],
  "apps": [
    {
      "id": "linear-mcp",
      "name": "linear",
      "description": "Linear's MCP server.",
      "server": {
        "transport": "http",
        "url": "https://mcp.linear.app/mcp",
        "auth": [
          {
            "id": "api-key",
            "kind": "key",
            "label": "API key",
            "docsUrl": "https://linear.app/settings/api",
            "fields": [
              {
                "id": "token",
                "label": "Linear API key",
                "header": "Authorization",
                "prefix": "Bearer "
              }
            ]
          }
        ]
      }
    }
  ],
  "skills": [
    {
      "id": "skill-linear-triage",
      "versionId": "skill-linear-triage-3-8f14e45f",
      "slug": "linear-triage",
      "description": "Triage and update Linear issues."
    }
  ]
}
```

`auth` lists the ways into the server, as `McpConnectFlow[]` in
`packages/contracts/src/mcp-connect-flows.ts` declares them: a `"link"` flow signs in
through the browser, a `"key"` flow names each field and where its value goes, and a `"local"` flow
lists the steps that turn on a server that another app runs on this computer. Only a `"local"` flow
can use a plain `http` address, and only on a loopback host. It is the only flow of its server. The user types the value in the
existing MCP server form. A secret is never in a public file, in a log, or in an export.

The skills are pins into the skills marketplace. They are `marketplace_skills` identifiers and
version identifiers. Thus the install reuses `installVersion` in
`src/main/skill-marketplace-service.ts`. The catalog carries no bundle bytes.

### 2.3 How the catalog is published

A new `scripts/build-plugin-catalog.ts` reads `marketplace/plugin-catalog/`. It follows
`scripts/build-production-catalog.ts`. It hashes the icons and the details, and it writes:

- a generated module in `apps/auth-api`, which the routes import. The module is committed;
- the offline snapshot in `resources/plugin-catalog/`.

The existing `scripts/deploy-auth-api.ts` then ships the catalog with the Worker. There is no D1
step, no R2 step and no admin token. This is the reason for the static route.

The build script refuses:

| Condition | Reason |
| --- | --- |
| A value that looks like a secret | A public file must hold no secret. |
| `workingDirectory` in a server | ACP drops a server that has one (`src/backend/mcp-provider-shapes.ts`). |
| A name in `RESERVED_MCP_SERVER_NAMES` | The machine keeps those names. |
| A config that `mcpConfigErrors(normalizeMcpConfig(config))` rejects | The catalog must not describe a server that the settings form refuses. |
| A skill `versionId` that is not published | The install would fail for all users. |
| More than one app in a plugin | Version 1 keeps the install simple. The array stays for later. |

CI runs `bun run marketplace:build:plugins -- --check`. It fails when the generated module is not the
same as a fresh build.

Publish order: publish the skills first with `scripts/publish-production-catalog.ts`, then deploy the
Worker. The build script tests that each pinned skill version exists.

### 2.4 Integrity

HTTPS to `openbot.run`, which is a Cloudflare custom domain, protects the catalog.

There is **no signature**. The party that holds a signing key would also be the party that deploys
the Worker that serves the file. Thus a signature would protect against nothing new. Add a signature
only if the catalog moves to a host that OpenBot does not control.

## 3. What "Install plugin" does

The app is host-global. The skills are per agent. They go to the agent whose chat is open, else to
the first agent. The app page has no agent picker.

1. Read the detail.
2. Check before any write: build the `McpServerConfig`, run `mcpConfigErrors`, and refuse a reserved
   name or a name that another plugin uses.
3. Install each pinned skill into the chosen agent with
   `installVersion({ agentId, skillId, versionId })` in `src/main/skill-marketplace-service.ts`.
4. Save the MCP server with `saveMcpServer` in `src/backend/agent-service.ts`, which writes through
   `src/backend/mcp-server-store.ts` and then refreshes each agent runtime. The server is saved with
   `enabled: false` when it needs credentials. A server that cannot connect must not go to each agent
   on the machine.
5. If the app needs credentials, send the user to the MCP server form. The form is filled from the
   record and shows the `helpUrl`. Only the user types the secret.

The skills are installed before the app. Thus a failure leaves no server that has no skills.

### 3.1 Failure

A failure removes the skills that this attempt installed, and does not write the MCP record.
`src/main/agent-marketplace-service.ts` already works in this way. A skill that the agent had before
the attempt stays.

### 3.2 Uninstall

Uninstall removes the plugin's skills from that agent, and the plugin's apps from the
host. Nothing is silent: the app page shows `Disconnect` in the Connect button's place, and a
confirmation names every app row and every skill slug that is about to go before any of them does.
While only part of a plugin is here - one app saved before a later one failed, or one removal that
failed - the page offers both: the install can finish the job, and what is here can still go.

Built, in `src/renderer/src/features/settings/marketplace-controller.ts`:

- the plan is read from this computer, not from the listing. An app the host does not hold and a
  skill the agent does not hold are not named and not removed;
- a row is the plugin's only when its name and its address - or its command and words - are the
  listing's. Names are unique on a host, so a server the user wrote by hand can hold a catalog name
  while pointing elsewhere; that row is neither counted as installed nor removed;
- the apps go first and the skills after, the reverse of the install order. The server stops
  answering before the instructions that drive it are taken away;
- every step is attempted even after one fails. What could be removed is removed, and the failures
  are reported by name, so a partial cleanup is never silent;
- an app row takes its sign-in with it. `AgentService.removeMcpServer` forgets the OAuth grant for
  that URL, unless another row still names the same account.

There is no per-agent record of which agent an app was installed for, so "remove the app only when
no other agent uses the plugin" from the first design is not what ships. The host-global removal is
stated in the confirmation instead.

### 3.3 Known limits

| Limit | Effect |
| --- | --- |
| Codex accepts `stdio` only | An `http` app does nothing on a Codex agent, and gives no error. Show this on the listing. |
| `mcp-servers-v1` is frozen | The install writes local records only. A team server is out of scope. |
| A skill download needs a session | A plugin that has skills needs a signed-in account. A plugin that has an app only installs when the user is not signed in. |

## 4. The public share link

### 4.1 The page

`apps/auth-api/src/routes/plugins/$slug.tsx` shows one plugin. `apps/auth-api/src/routes/plugins/index.tsx`
lists them. Both read the same generated module as the JSON routes, so there is one source.

The page follows `apps/auth-api/src/routes/guides/$slug.tsx`:

- the `loader` finds the plugin and throws `notFound()` when the slug is unknown, so the status is a
  true 404. The page for a missing plugin gives a next step: the plugin list, and the download link;
- the head tags follow `articleHead` in `apps/auth-api/src/lib/content-metadata.ts`. The canonical
  URL comes from the site URL of the server that answers, so a preview does not name production;
- `SoftwareApplication` structured data gives the name, the description and the version. When the
  plugin has a written guide, `FAQPage` structured data gives the guide's questions;
- `contentSitemapXml()` in `apps/auth-api/src/server/content-feed.ts` gets `/plugins` and one entry
  for each plugin. The JSON URLs stay out of the sitemap, because they are data and not pages.

The page is indexable and cacheable. `/join` is neither, because an invite URL holds a token. A
plugin link holds no secret.

The page shows the listing text, the example prompts as text, the apps, the skills, the developer,
the version, and the developer's links. It does not show install counts, account state, or the MCP
server address. A reader must not learn how to add the server by hand and miss the app's checks.

Two sections come between the listing text and the example prompts. "What an agent can do" comes
from the written guide. "How to connect" is built from the catalog's `auth` entries only, by
`pluginConnectSteps` in `apps/auth-api/src/lib/plugins.ts`. It never reads the server address. The
guide's questions and sources come after the information table.

The written guide for a plugin is `apps/auth-api/src/content/plugins/<slug>.ts`, listed in `index.ts`
there. Add one when you add a listing. Each statement in it needs a vendor page in `sources`. A
listing with no guide still gets the generated "How to connect" section, but no uses, questions or
sources, and nothing warns about it.

The page has one main button, `Open in OpenBot`, and a second button, `Download OpenBot`.

### 4.2 The link shapes

```
https://openbot.run/plugins/<slug>    the link a person shares and the app copies
openbot://plugins/<slug>              the link the page button opens
```

A new `packages/contracts/src/plugin-links.ts` holds these. `packages/contracts/src/invite-links.ts`
does not change, so no invite rule becomes weaker.

The host gives the kind and the path gives the argument. `parseInviteUrl` already uses this rule
(`hostname === "join"`). An invite needs four fields and thus needs a query. A plugin needs one
identifier, so a path segment is sufficient. A query form would invite growth, such as
`?install=1`, which this design refuses.

The parser accepts a URL only when:

- the protocol is `openbot:` with the host `plugins`, or the origin is exactly
  `https://openbot.run` with the path prefix `/plugins/`;
- there is exactly one path segment after the prefix;
- the search, the hash, the port, the user name and the password are empty;
- the slug matches `^[a-z0-9][a-z0-9-]{0,62}$`. Thus a slug cannot contain a dot, and cannot hide
  the `catalog.json` route.

### 4.3 The main process

A new `src/main/deep-link-router.ts` holds the kinds:

```ts
export type DeepLink = { kind: "invite"; url: string } | { kind: "plugin"; slug: string };
```

| Kind | Custom scheme | Effect |
| --- | --- | --- |
| `invite` | `openbot://join?…` | Opens the join dialog, as today. |
| `plugin` | `openbot://plugins/<slug>` | Opens the marketplace listing. |
| `agent-template` | `openbot://agents/<id>` | Opens the agent template preview. See [architecture/agents.md](architecture/agents.md#agent-templates). |
| `mcp-auth`, `slack-workspace`, `discord-guild` | `openbot://mcp-auth?…`, `openbot://slack-workspace?…`, `openbot://discord-guild?…` | Returns an MCP sign-in or a Slack or Discord grant to the app. |
| other | — | The URL is dropped without a message, as today. |

The invite parser runs first, so an invite URL never reaches the plugin parser. `src/main/index.ts`
keeps one pending link and one ready flag. The existing "take pending invite" request gives a value
only when the kind is `invite`.

Universal links stay with the invite. `/plugins/*` is not added to the Apple app site association
file, so a share page stays readable for a reader who has no app.

### 4.4 In the app

The link raises and focuses the window, and then opens the Marketplace on the Apps tab, at that
app's page. The transport copies the invite mechanism: an event `plugins:open-listing` and a
request `plugins:take-pending-listing`, read in `src/renderer/src/app-bootstrap.tsx`. The pending
value is necessary, because a message to a window that still loads is lost.

**The link never installs.** No path from the router reaches the install action. The user must press
the install button and choose an agent.

When the slug is not in the copy of the catalog, the main process reads it. The renderer does not
fetch, so the `connect-src` policy does not change. Two states follow:

- `missing`: "This plugin is not in the OpenBot catalog." This is final, and gives a button back to
  the plugin list;
- `offline`: "OpenBot cannot reach openbot.run. Check your connection." This gives "Try again".

### 4.5 Copy link

`shareUrl` leaves the plugin type. The app builds the link from the slug with
`createPluginShareUrl(slug)`. Thus catalog data cannot put a foreign URL behind a button that the
user trusts. The clipboard gets exactly `https://openbot.run/plugins/<slug>`, with no query and no
tracking field.

The button becomes the existing `CopyButton` in `packages/ui/src/button.tsx`, which
holds the copied state and announces "Link copied".

### 4.6 External links

Each external URL goes through `safeBrowserUrl`, which accepts `http:` and `https:` only, and then
through `openUrl`, which opens the system browser. The renderer never navigates to a remote page and
never opens a window. This design adds nothing to the navigation policy.

## 5. Security

| Attack | Control |
| --- | --- |
| A link installs a plugin without agreement | The link opens the listing only. The install is a separate press with an agent choice. A test enforces this. |
| A path attack, such as `openbot://plugins/../join?…` | One path segment, and the slug pattern. The invite parser owns `join`. |
| Extra fields in the link, such as `?install=1` | The search and the hash must be empty. |
| A similar host, such as `openbot.app` or `openbot.run.example.com` | The origin is compared as a whole string. No `endsWith` and no expression on the host name. |
| A `javascript:` or `file:` URL in catalog data | `safeBrowserUrl` accepts `http:` and `https:` only, and the share URL is built and not read. |
| The slug used as a file path | The slug is checked at the IPC boundary, and it never builds a path. |
| Many links raise the window | One pending link is kept. A second link replaces the first. |
| The page learns that the app is installed | The page has no timer, no automatic redirect and no hidden frame. |
| A secret in a URL | A plugin link has no secret. This is the reason that the page, unlike `/join`, is indexable. |

Degraded conditions:

| Condition | Result |
| --- | --- |
| `openbot.run` is not available, and the plugin is in the loaded or bundled catalog | The listing opens from that catalog. |
| `openbot.run` is not available, and the plugin is not in the loaded or bundled catalog | The `offline` state, with "Try again". |
| The plugin is no longer in the catalog | The `missing` state. |
| The reader has no app | The page stays readable, and offers the download. |
| The app is older than the link kind | The URL is dropped without a message, as today. |

## 6. Open questions

Ordered by cost.

1. The split between a host-global app and per-agent skills must be stated in the interface. If it
   is not, a user disables an app and stops another agent from working.
2. A plugin that has skills needs an account, but browse does not. A public route for a skill
   version would remove this difference. That is a separate decision.
3. An MCP server that uses OAuth does not fit the header and environment credential model.
4. The plugin catalog and the skills catalog can differ for one deploy. The build check and the
   publish order reduce this, but do not remove it.
5. `installs` counts are fixed numbers in the source files. Nothing increases them. Hide that sort
   order, or keep the numbers by hand and say so.
6. One index file is sufficient for now. A larger catalog needs a split by category, which the
   `schemaVersion` permits.
7. A version in the deep link (`openbot://plugins/<slug>@1.2.0`) is deferred. It needs an answer for
   a version that is no longer published.
