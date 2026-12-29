# Connect an app or another OpenBot host

The MCP server is off by default. The host that owns the data runs the tools. Update both
the app and the host to manage incoming access on a joined server.

**Use only trusted clients.** Each connection can use the actions and resources you select.
A connection can use each agent that is not hidden, also an agent with **Full access**,
**Computer Use** or extra folders. For less risk, give the client a dedicated agent with
**Workspace only** selected, no extra folders and **Computer Use** off. Workspace access limits writes. The provider can still read files,
run commands and use the network. Keep private data away from the agent. Use a separate
OS account or host when you need isolation. An app that can already read your OpenBot
profile can also read local credentials.

## Use Server Settings

1. On desktop or web, open **Server Settings → MCP access → New connection** as the owner or an admin.
   Give each client a different name. All eligible agents start selected. Clear **Select all**
   to choose individual agents. If more than 100 agents qualify, select up to 100 manually.
   Agents added later need separate access. Choose permissions. **Channels, routines and
   more** shows the other permissions, and the OAuth redirect field when you set up your own HTTPS
   origin. Selected permissions stay visible when you collapse the list.
2. Select the workflows, routines, channels, Library folders or dashboard cards to share. Each list
   shows after you select its permission, such as **Channels**.
   Select all agents that the resource uses. When the resource ID field appears, enter exact IDs,
   separated by commas. Use table names for tables, customer IDs for CRM and member IDs for
   team administration. A blank list gives no access to resources that require an ID.
3. In **Where the app runs**, select **On another computer or in the cloud** for a client that is not
   on the computer of the server. The client then gets a public HTTPS address
   ([limits](openbot-mcp-remote.md#public-address-of-openbot)). The choice shows when the server is
   signed in to OpenBot, or when you set up your own HTTPS origin.
   Leave the OAuth redirect blank for API keys. Select **Create**.
4. Copy the URL and API key now. In a Streamable HTTP client, set the URL and use the key as
   the bearer token (`Authorization: Bearer <key>`). The key is available in settings only
   when you create the connection. If you lose it, revoke the connection and create another.
   For a local stdio client, use **Copy stdio configuration** instead. Node reads the private
   token file on the host. A local URL or path refers to the host, even on a joined client.
5. Connect from the client and check the available tools. API keys stay valid until you
   revoke them. Use **MCP access** to check activity or revoke access. To change permissions,
   revoke the key and create a new connection.

### How scopes work

Each key can use only its selected actions, agents and resources. A permitted call runs
immediately. The owner does not have to confirm each change. For example, **Agent settings**
lets the app create agents and edit the profiles, models and instructions of shared agents.
A new agent starts with workspace-only access. Share it separately to let the app use it.
A key with only task permissions cannot create agents.

If the default provider cannot run a new agent with **Workspace only**, the host selects
another available provider. The host skips Claude when Claude cannot start its sandbox on
that computer. Check the provider and model in the `create_agent` result
before you share the agent. The host default stays the same. If no model can run,
the tool returns `workspace_model_unavailable` and creates no agent. Connect a compatible
provider in **Server Settings → Providers** and retry the request with the same ID.

Use a separate key for each client. Review the most recent 200 events in **MCP access**.
A task can still stop to ask a person a question or request permission in the agent's chat.
The MCP key cannot answer those requests.

### What clients can do

- **Tasks.** Search the permitted agents. Start work, recover receipts, wait for an answer
  and follow up. Task controls, files and named agent tools have separate switches.
- **Routines and workflows.** Create schedules, change or pause a routine, start or stop runs,
  pause or resume a workflow, and read run results. A selected workflow also has its own
  `run_workflow_…` tool. Call `list_workflows` for tool names and revisions.
- **Chats and memory.** Search or continue the main chat of each shared agent. Read, add,
  change and remove its memories. Chat access exposes earlier decisions and private content.
- **Channels.** Read and post on the host's channel, reply to messages and assign tasks.
  Give a peer a grant for that channel to share one history. The other server accesses
  the channel through MCP. It does not get a local copy in its sidebar.
- **Agent settings.** Read and edit profiles and instructions, select a model from the same
  provider or create a workspace-only agent. Share a new agent separately.
- **Library and records.** List and rename folders. Read shared tables and update one cell
  in an agent-owned table with a unique key and an expected value. If either value contains
  a redaction marker, the tool returns `redacted_value` and leaves the row unchanged. Read and rename CRM
  customers. Read dashboard cards, resize them or change text on a static text card.
- **Administration.** List shared members, change a non-owner role, check versions and request
  or cancel installation of a staged update when remote updates are allowed. Installation
  waits for the host to be idle.

### Delegate to one more host

On the intermediate server, enable the paired connection for the agent. On the incoming
grant, select **Delegate work to one more server**, one enabled `peer-…` connection and the
specialist's exact `agent-…` ID under resource IDs. Get that ID from the peer's `list_agents`.
Give the outgoing connection its own limits on the specialist's host.

For an incoming task the OpenBot tool router normally refuses calls to other tools. This
option lets the agent list the selected specialist and send one text assignment per task
message. A retry uses the same ID. The router waits up to 20 seconds for the reply. A
delegated task cannot use this route to delegate again. A refused call tells the agent that
OpenBot tools are off in the task and that it must give its answer as text.

OpenBot also gives an incoming task no MCP servers, with every provider and also after its session opens
again. So **Computer Use** and the agent's apps are not available in it, also when they are on and ready
for the agent and when you write in the task yourself. Use the agent's own chat for them. The agent's
instructions say this and do not send the user to Settings. In such a task, `test_mcp_server` also says
it when the server works.

## Link your own servers

When one account owns two or more servers, the owner or an admin of those servers can link them in
**Server settings → MCP access → Server links**. Turn on the switch for a pair of servers. The app links both servers. With
6 or more servers, each row is one other server, and **Link all** links this server with all of them.

- A link works both ways. The agents on each server get an MCP server for the other server and can
  use all of its MCP tools, for all agents that are not hidden, also agents added later. This includes
  agents with **Full access** or **Computer Use**. Delegation to a third server is off.
- No API key, invitation or public address is necessary. The servers connect through Signal, as the
  apps do. Both servers must have this update, and the server must be published to the account.
- Admin access alone is not sufficient: one account must own both servers. OpenBot checks this before it
  saves a link. The panel shows which saved links fail the check. You can always turn them off.
- When a server was removed from the account, it cannot link until you publish it again. The panel names that
  server. On its computer, open **Server settings → Members** and turn on **Publish this server**.
- When the app cannot read one of the servers, the row says which server has the link and which server
  cannot be checked now. The link can still work: the app and the link use different connections. In the
  desktop and phone apps, the row changes when the app can read that server again. The web client can
  read only the server that is open, so it shows this text for each saved link. It cannot change the
  other server: use the desktop or phone app to link or unlink both.
- With 3 or 4 servers, the panel shows a row for each pair. A pair has no row while the app can read
  neither of its two servers.
- When a server is offline while you turn on the switch, only the other server saves the link. When it is
  online again and the row shows **Not linked**, turn on the switch again.
- In `list_mcp_servers`, the field `serverLink` tells agents that an entry is a linked server.
- Turn off the switch to unlink. Calls stop at once on each server that is online.
- When a tool call fails, the error says if the call did not run or if its answer did not arrive. In the
  second case, check the result before you repeat the call, and use the same `requestId`.

## Use the local command instead

1. Open the agent's workspace. The folder name under `~/OpenBot/Agents/` is the agent ID.
   Use the ID, including `agent-`, even if you have renamed the agent.
2. Run the following command as the user who runs OpenBot. Use Node 18 or later. Replace
   `agent-EXAMPLE` with that ID. You can give more IDs after the first.

   ```sh
   node resources/cli/openbot-mcp.mjs grant editor agent-EXAMPLE
   ```

   Add `--max-concurrent 2` to allow up to two active tasks. Use `--budget-usd 5` to stop
   new tasks once the estimated spend reaches USD 5. A budget limits the key to one active
   task even if you set a higher concurrency limit.

   On an installed Mac, use
   `/Applications/OpenBot.app/Contents/Resources/cli/openbot-mcp.mjs`.
   On Linux and Windows use `resources/cli/openbot-mcp.mjs` in the installation.
   Give each client a different name. Use up to 48 letters, digits or hyphens.
3. Restart the receiving OpenBot after the first grant. Copy the printed stdio configuration
   into the client. If the client has separate command and argument fields, use the values
   from the configuration. The command keeps the token out of the configuration.
4. Ask the client to call `list_agents`. Check the returned names before you start work.
   If the list is empty, check the IDs, profile and visibility.

The helper uses the `mcp` directory in the OpenBot profile. This is
`~/Library/Application Support/OpenBot/mcp` on macOS, `%APPDATA%\OpenBot\mcp` on Windows
and `$XDG_CONFIG_HOME/OpenBot/mcp` (usually `~/.config/OpenBot/mcp`) on Linux. For a custom
profile, set `OPENBOT_MCP_DIR` to its absolute `mcp` directory when you run the helper.

## Other connections

On the receiving host B, create a grant named `peer-a` for the agent you want to share.
On the sending host A, add a custom MCP server named `review-team` and restrict it to the
agents that need it. OpenBot reserves the name `openbot` for its built-in tools.

- **Same computer.** Use the stdio command and arguments from B's grant.
- **Two computers.** If the hosts already have a trusted SSH connection, use a dedicated
  SSH key on A. Restrict its use on B to the fixed command
  `node /absolute/path/to/openbot-mcp.mjs serve peer-a` as B's OpenBot user. Disable
  forwarding and interactive access for this key. Verify B's host key. On A use the stdio
  command `ssh` and arguments `-T`, `-o`, `BatchMode=yes`, and the configured SSH host alias.
  The remote command must write only MCP messages to stdout. B keeps its token.
- **Streamable HTTP.** A client on B can use `http://127.0.0.1:28418/mcp`. Configure its
  secret store to supply the contents of `mcp/clients/peer-a` as a bearer token in the
  Authorization header. The endpoint accepts POST with the exact loopback host and port.
  It rejects browser Origin headers. Set `OPENBOT_MCP_PORT` before the first grant to choose
  another port. The helper keeps the port in `mcp/port`.

Test the connection on A. A can ask B for work and collect the reply with the same grant.
To let B start work on A, create a separate grant on A. No public port, account session
or Team API token is needed. This version uses the SDK's handshake protocol through
`2025-11-25`. Use a client that supports that handshake.

## Use the tools

| Tool | Input | Result |
| --- | --- | --- |
| `list_agents` | Optional `query` | Agent IDs, names, descriptions, skills and availability; `deleting: true` while OpenBot deletes the agent |
| `list_tasks` | Optional `query`, `offset`, `limit` | Your task messages and references |
| `get_usage` | `{}` | Estimated cost, quota and active work |
| `wait_for_task` | `receipt`, optional `seconds` | Answer, request for help or state after up to 25 seconds |
| `read_task_file` | `receipt`, `fileId` | Reply file as base64, up to 4 MiB |
| `start_task` | `agentId`, `text`, `requestId` | A new task reference, receipt and state |
| `get_task_result` | `receipt` | State and the final text answer, when available |
| `send_task_message` | `taskRef`, `text`, `requestId` | A new receipt on the same task |
| `stop_task` | `taskRef` | Stop current work and cancel queued messages in the task |
| `close_task` | `taskRef` | Stop and close the task |
| `reopen_task` | `taskRef` | Reopen the task for follow-up messages |

With file access, add `files` to a task message. Each object has `name`, `mimeType` and base64
`data`. Use plain text, CSV, PDF, PNG, JPEG or WebP. The entire request must fit in 512 KiB.
Named tools use `ask_<name>_<hash>` and accept the same message fields as `start_task` without
`agentId`. Use `tools/list` to discover the exact schemas.

Keep each `taskRef` and `receipt`. Call `wait_for_task` with an MCP progress token to receive a
progress notification and the result. Repeat the wait if the state is still `queued`,
`starting` or `running`. For `waiting_for_person`, open the task in OpenBot. The final states
are `completed`, `interrupted`, `cancelled` and `failed`. Closing the client leaves work running.

Use a new request ID for each message. On a lost reply, retry with the same ID, target and
body. The stdio helper retries a dropped connection for up to 20 seconds for calls with
a request ID. The host saves request fingerprints and task receipts across restarts. If it
returns `outcome_unknown`, check the history before starting new work. A completed change
can return `alreadyApplied` on retry.
If the agent's provider cannot start, for example because it is signed out, a new task or message returns
`provider_unavailable` and the reason, with secrets masked. Nothing is saved. Repair the provider on the
computer that runs the agent, then retry with the same request ID. `operation_failed` means that OpenBot
has no reason to show; the log on that computer has the details.
A different grant cannot recover your receipts. Do not retry control actions after new work
starts. They act on the whole task, including messages a person added in OpenBot.

## Revoke access

```sh
node resources/cli/openbot-mcp.mjs revoke editor
```

Revocation blocks subsequent calls and queued starts. Stop active work in OpenBot.
Keys created in Settings or with the CLI do not expire. Revoke before reusing a name.
The default limit is 30 new task messages per rolling hour. The host counts retained deliveries
after a restart.
A USD limit checks estimated task cost before the next submission. With this limit only one
task message runs at a time. An unknown cost blocks another start. A running turn can exceed
the estimate. Task limits do not cap separate workflows, routines, channel actions or charges
on a peer. Check these costs before giving the client access. To disable the listener completely, revoke the grants, move `mcp/port` out of the
profile and restart OpenBot.

See the [design proposal](architecture/openbot-mcp.md) for future work.
